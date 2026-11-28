import { assertNetwork, isBackendError, type DogeNetwork } from '@dogejs/backends/lite';
import type { Network } from './config.js';
import { serverFailure } from './servers.js';
import { pausedText } from '../shared/public-service.js';
import { matchSale, partialFor, type SeenTx } from './match.js';
import { expiresAt, isOpen, type Sale, type SaleEvent } from './sale.js';

/** The small part of a backend that payment detection uses. EsploraLiteBackend fits, and so does the demo backend. */
export interface Source {
  readonly name: string;
  getAddressTransactions(address: string, opts?: { limit?: number; signal?: AbortSignal }): Promise<SeenTx[]>;
  getTipHeight(opts?: { signal?: AbortSignal }): Promise<number>;
  getNetwork?(opts?: { signal?: AbortSignal }): Promise<DogeNetwork>;
}

export interface SaleUpdate {
  saleId: string;
  event: SaleEvent;
}

export interface PollResult {
  updates: SaleUpdate[];
  /** Set when the server could not be read this time. */
  error?: string;
}

/** Transactions already used by another sale never pay a second one. */
function claimedTxids(sales: readonly Sale[]): Set<string> {
  const s = new Set<string>();
  for (const x of sales) {
    if (x.status !== 'paid' && x.status !== 'waiting' && x.status !== 'expired') continue;
    if (x.txid) s.add(x.txid);
    if (x.status !== 'paid') continue;
    for (const t of x.txids ?? []) s.add(t);
  }
  return s;
}

export interface PollOptions {
  /**
   * The transactions already on each address when the till first looked for a sale, by sale id. pollSales
   * fills it in on a sale's first poll; only later transactions count as payments in parts. Keep one per page.
   */
  baseline?: Map<string, Set<string>>;
  /** Expired sales to look for too ("Check now" on an expired sale). */
  include?: ReadonlySet<string>;
  /** Most transactions to read per address (default 50). */
  limit?: number;
}

/** Large stand-in tip used to rank matches before the real tip is known (only order matters then). */
const NO_TIP = 2 ** 40;

/**
 * One round of payment detection. Expires waiting sales whose time ran out with nothing seen, reads each
 * address's recent transactions once, and reports which sales have been paid (with the confirmations seen),
 * seen, or paid in part. The chain tip is asked for only when a matching transaction is confirmed, so a
 * round usually costs one request. Nothing is changed here: the caller applies the updates with `transition`.
 */
export async function pollSales(source: Source, sales: readonly Sale[], now: number, network: Network, opts: PollOptions = {}): Promise<PollResult> {
  const updates: SaleUpdate[] = [];
  const watch: Sale[] = [];
  for (const s of sales) {
    const included = s.status === 'expired' && opts.include?.has(s.id);
    if (!isOpen(s) && !included) continue;
    if (isOpen(s) && !s.txid && now >= expiresAt(s)) {
      updates.push({ saleId: s.id, event: { type: 'expire' } });
      if (!opts.include?.has(s.id)) continue;
    }
    if (s.network === network) watch.push(s);
  }
  if (watch.length === 0) return { updates };
  const claimed = claimedTxids(sales);
  const byAddress = new Map<string, Sale[]>();
  for (const s of watch) byAddress.set(s.address, [...(byAddress.get(s.address) ?? []), s]);
  let tip: number | undefined;
  const getTip = async (): Promise<number> => (tip ??= await source.getTipHeight());
  try {
    for (const [address, list] of byAddress) {
      const txs = await source.getAddressTransactions(address, { limit: opts.limit ?? 50 });
      const solo = list.length === 1 && sales.filter((x) => x.address === address && (isOpen(x) || opts.include?.has(x.id))).length === 1;
      for (const s of list) {
        const others = new Set([...claimed].filter((t) => t !== s.txid && !(s.txids ?? []).includes(t)));
        let m = matchSale(s, txs, NO_TIP, others);
        if (m && m.confirmations > 0) m = matchSale(s, txs, await getTip(), others);
        let first = false;
        if (opts.baseline && !opts.baseline.has(s.id)) {
          first = true;
          opts.baseline.set(s.id, new Set(txs.filter((t) => t.txid !== m?.txid).map((t) => t.txid)));
        }
        if (m) {
          claimed.add(m.txid);
          if (s.txid !== m.txid || s.confirmations !== m.confirmations || s.status === 'expired') updates.push({ saleId: s.id, event: { type: 'seen', txid: m.txid, confirmations: m.confirmations, at: now } });
          continue;
        }
        if (!solo || first || !opts.baseline) continue;
        const before = opts.baseline.get(s.id) ?? new Set<string>();
        let p = partialFor(s, txs, null, others, before);
        if (!p) continue;
        if (p.confirmations > 0) p = partialFor(s, txs, await getTip(), others, before) ?? p;
        const want = BigInt(s.koinu);
        if (p.received === want) {
          for (const t of p.txids) claimed.add(t);
          const last = p.txids[p.txids.length - 1] as string;
          updates.push({ saleId: s.id, event: { type: 'seen', txid: last, confirmations: p.confirmations, at: now, txids: p.txids } });
        } else if (s.receivedKoinu !== p.received.toString()) {
          updates.push({ saleId: s.id, event: { type: 'partial', receivedKoinu: p.received.toString(), txids: p.txids } });
        }
      }
    }
  } catch (e) {
    return { updates, error: explainError(e) };
  }
  return { updates };
}

export function explainError(e: unknown): string {
  if (isBackendError(e)) {
    if (e.code === 'WRONG_NETWORK') return 'The server is on a different Dogecoin network than your address.';
    if (e.code === 'TIMEOUT') return 'The server did not answer in time.';
    if (e.code === 'RATE_LIMITED') return `${pausedText(e.retryAt)} Tap Mark as paid when you see the payment.`;
  }
  return 'Cannot reach the server.';
}

export type ServerCheck = { ok: true; network: Network } | { ok: false; reason: string; wrongNetwork?: boolean };

/** Asks a server which network it serves and refuses it when that is not the address's network. */
export async function checkServer(source: Source, expected: Network): Promise<ServerCheck> {
  try {
    await assertNetwork(source, expected);
    await source.getTipHeight();
    return { ok: true, network: expected };
  } catch (e) {
    if (isBackendError(e) && e.code === 'RATE_LIMITED') return { ok: false, reason: pausedText(e.retryAt) };
    if (isBackendError(e)) return { ok: false, wrongNetwork: e.code === 'WRONG_NETWORK', reason: serverFailure(e.code, e.actualNetwork, expected) };
    return { ok: false, reason: serverFailure(undefined) };
  }
}

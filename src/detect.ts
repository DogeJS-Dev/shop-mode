import { assertNetwork, isBackendError, type DogeNetwork } from '@dogejs/backends/lite';
import type { Network } from './config.js';
import { serverFailure } from './servers.js';
import { pausedText } from '../shared/public-service.js';
import { matchSale, type SeenTx } from './match.js';
import { isOpen, SALE_EXPIRES_MS, type Sale, type SaleEvent } from './sale.js';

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
  for (const x of sales) if (x.txid && (x.status === 'paid' || x.status === 'waiting')) s.add(x.txid);
  return s;
}

/**
 * One round of payment detection. Expires old waiting sales, reads each address's recent transactions once,
 * and reports which waiting sales have been paid (with the confirmations seen). Nothing is changed here:
 * the caller applies the updates with `transition`.
 */
export async function pollSales(source: Source, sales: readonly Sale[], now: number, network: Network): Promise<PollResult> {
  const updates: SaleUpdate[] = [];
  const waiting: Sale[] = [];
  for (const s of sales) {
    if (!isOpen(s)) continue;
    if (now - s.createdAt >= SALE_EXPIRES_MS) updates.push({ saleId: s.id, event: { type: 'expire' } });
    else if (s.network === network) waiting.push(s);
  }
  if (waiting.length === 0) return { updates };
  const claimed = claimedTxids(sales);
  const byAddress = new Map<string, Sale[]>();
  for (const s of waiting) byAddress.set(s.address, [...(byAddress.get(s.address) ?? []), s]);
  try {
    const tip = await source.getTipHeight();
    for (const [address, list] of byAddress) {
      const txs = await source.getAddressTransactions(address, { limit: 50 });
      for (const s of list) {
        const m = matchSale(s, txs, tip, new Set([...claimed].filter((t) => t !== s.txid)));
        if (!m) continue;
        claimed.add(m.txid);
        if (s.txid !== m.txid || s.confirmations !== m.confirmations) updates.push({ saleId: s.id, event: { type: 'seen', txid: m.txid, confirmations: m.confirmations, at: now } });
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

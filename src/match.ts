import type { Sale } from './sale.js';

/** What matching needs to know about a transaction (a subset of the backends' Transaction). */
export interface SeenTx {
  txid: string;
  outputs: ReadonlyArray<{ address?: string; valueKoinu: bigint }>;
  status: { confirmed: boolean; blockHeight?: number; blockTime?: number };
}

export interface Match {
  txid: string;
  confirmations: number;
}

/** Confirmed block times older than the sale by more than this are not this sale's payment (clock slack). */
export const TIME_SLACK_S = 5 * 60;

export function confirmationsOf(tx: SeenTx, tipHeight: number): number {
  if (!tx.status.confirmed || tx.status.blockHeight === undefined) return 0;
  return Math.max(1, tipHeight - tx.status.blockHeight + 1);
}

/**
 * Finds the transaction that pays this sale: one output to the sale's address of EXACTLY the sale's amount
 * (the tag makes the amount unique), in a transaction no other sale has claimed, and not older than the sale.
 * With several candidates the one with the most confirmations wins.
 */
export function matchSale(sale: Pick<Sale, 'address' | 'koinu' | 'createdAt'>, txs: readonly SeenTx[], tipHeight: number, claimed: ReadonlySet<string> = new Set()): Match | null {
  const want = BigInt(sale.koinu);
  let best: Match | null = null;
  for (const tx of txs) {
    if (claimed.has(tx.txid)) continue;
    if (tx.status.confirmed && tx.status.blockTime !== undefined && tx.status.blockTime < Math.floor(sale.createdAt / 1000) - TIME_SLACK_S) continue;
    if (!tx.outputs.some((o) => o.address === sale.address && o.valueKoinu === want)) continue;
    const confirmations = confirmationsOf(tx, tipHeight);
    if (!best || confirmations > best.confirmations) best = { txid: tx.txid, confirmations };
  }
  return best;
}

/** True when a transaction can belong to a sale made at `createdAt` (unconfirmed, or confirmed after it, with clock slack). */
export function freshFor(tx: SeenTx, createdAt: number): boolean {
  return !(tx.status.confirmed && tx.status.blockTime !== undefined && tx.status.blockTime < Math.floor(createdAt / 1000) - TIME_SLACK_S);
}

export interface Partial {
  /** Koinu paid to the address by the counted transactions. */
  received: bigint;
  txids: string[];
  /** Fewest confirmations among them. */
  confirmations: number;
}

/**
 * Payments in parts, for a sale that is the ONLY open sale on its address: every unclaimed, fresh transaction
 * paying the address that was not already there when the till first looked (`before`) counts towards it.
 * The caller treats an exact sum as paid, less as "Underpaid", more as "More than asked". Null when nothing counts.
 */
export function partialFor(sale: Pick<Sale, 'address' | 'createdAt'>, txs: readonly SeenTx[], tipHeight: number | null, claimed: ReadonlySet<string>, before: ReadonlySet<string>): Partial | null {
  let received = 0n;
  const txids: string[] = [];
  let confirmations = Infinity;
  for (const tx of txs) {
    if (claimed.has(tx.txid) || before.has(tx.txid) || !freshFor(tx, sale.createdAt)) continue;
    let v = 0n;
    for (const o of tx.outputs) if (o.address === sale.address) v += o.valueKoinu;
    if (v <= 0n) continue;
    received += v;
    txids.push(tx.txid);
    confirmations = Math.min(confirmations, tipHeight === null ? (tx.status.confirmed ? 1 : 0) : confirmationsOf(tx, tipHeight));
  }
  return txids.length ? { received, txids, confirmations: confirmations === Infinity ? 0 : confirmations } : null;
}

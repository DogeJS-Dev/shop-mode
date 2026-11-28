import type { Currency } from './money.js';
import type { Network } from './config.js';

export type SaleStatus = 'waiting' | 'paid' | 'marked' | 'cancelled' | 'expired';

export const STATUS_LABEL: Record<SaleStatus, string> = {
  waiting: 'Waiting',
  paid: 'Paid',
  marked: 'Marked paid',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

/** A waiting sale older than this is shown as expired (it can still be marked as paid or cancelled). */
export const SALE_EXPIRES_MS = 24 * 60 * 60 * 1000;

export interface Sale {
  id: string;
  /** ms since epoch */
  createdAt: number;
  status: SaleStatus;
  address: string;
  network: Network;
  /** The unit the till was in when the sale was made. */
  currency: Currency;
  /** Fiat minor units as a decimal string, for fiat sales. */
  fiatMinor?: string;
  /** Frozen rate for this sale, priceE8 as a decimal string, for fiat sales. */
  rateE8?: string;
  rateSource?: string;
  rateTime?: number;
  /** Koinu before the identifying tag, and the tag. */
  baseKoinu: string;
  tag: number;
  /** Exact koinu to pay (base + tag). */
  koinu: string;
  note: string;
  /** Confirmations required when the sale was made. */
  needConfirmations: number;
  txid?: string;
  confirmations?: number;
  paidAt?: number;
  demo?: boolean;
}

export type SaleEvent =
  | { type: 'seen'; txid: string; confirmations: number; at: number }
  | { type: 'mark'; at: number }
  | { type: 'cancel'; at: number }
  | { type: 'expire' };

/**
 * The life of one sale. Waiting is the only open state; Paid, Marked paid and Cancelled are final.
 * Expired is a waiting sale that nobody has paid for a day: it can still be marked as paid or cancelled.
 * Returns the same object when the event changes nothing.
 */
export function transition(sale: Sale, ev: SaleEvent): Sale {
  const open = sale.status === 'waiting' || sale.status === 'expired';
  if (!open) return sale;
  switch (ev.type) {
    case 'seen': {
      if (sale.status === 'expired') return sale;
      const confirmations = Math.max(0, Math.floor(ev.confirmations));
      if (confirmations >= sale.needConfirmations) {
        return { ...sale, status: 'paid', txid: ev.txid, confirmations, paidAt: ev.at };
      }
      if (sale.txid === ev.txid && sale.confirmations === confirmations) return sale;
      return { ...sale, txid: ev.txid, confirmations };
    }
    case 'mark':
      return { ...sale, status: 'marked', paidAt: ev.at };
    case 'cancel':
      return { ...sale, status: 'cancelled' };
    case 'expire':
      return sale.status === 'waiting' ? { ...sale, status: 'expired' } : sale;
  }
}

export function isOpen(sale: Sale): boolean {
  return sale.status === 'waiting';
}

export function newSaleId(now: number, random: () => number = Math.random): string {
  return now.toString(36) + random().toString(36).slice(2, 7);
}

/** Start of the local day containing `t`. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

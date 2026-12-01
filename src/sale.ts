import type { Currency } from './money.js';
import type { Network } from './config.js';
import { formatDogeText } from './money.js';
import { t } from './i18n.js';

export type SaleStatus = 'waiting' | 'paid' | 'marked' | 'cancelled' | 'expired';

export const STATUS_LABEL: Record<SaleStatus, string> = {
  waiting: t('sale.waiting'),
  paid: t('till.paid'),
  marked: t('till.markedPaid'),
  cancelled: t('receipt.cancelled'),
  expired: t('sale.expired'),
};

/** Default time a sale waits for its payment (the till's setting, 10 to 60 minutes). */
export const SALE_TIMEOUT_MS = 15 * 60 * 1000;
/** A sale whose payment was seen keeps being checked for confirmations up to this age. */
export const CONFIRMING_MAX_MS = 60 * 60 * 1000;
/** Kept for 0.2 callers: the longest a sale can stay open. */
export const SALE_EXPIRES_MS = 24 * 60 * 60 * 1000;

/** One line of a sale, as sold (amounts in minor units of the sale's currency, decimal strings). */
export interface SaleLine {
  name: string;
  qty: number;
  /** Price of one, with its options. */
  unit: string;
  /** 0.8: the item (and size) sold, "item" or "item:size" (stock counts, reports by category). */
  ref?: string;
  /** 0.8: options chosen for each item of the line ("Oat milk" +0.50). */
  opts?: { name: string; price: string }[];
}

/**
 * 0.8: a refund paid from the shop's own wallet (the till holds no keys, so it cannot send coins): the amount in
 * the sale's currency, the DOGE that goes back, and the customer's address. "open" while the shop's wallet is
 * being asked to pay it, "sent" once staff mark it sent, "seen" when the checking service saw it arrive,
 * "dropped" when it was not paid after all. Entries are never removed; only their state moves on.
 */
export interface RefundEntry {
  id: string;
  at: number;
  /** Minor units of the sale's currency (koinu for a DOGE sale). */
  amount: string;
  koinu: string;
  to: string;
  state: 'open' | 'sent' | 'seen' | 'dropped';
  sentAt?: number;
  txid?: string;
  by?: string;
  note?: string;
}
export const MAX_REFUNDS = 20;

export interface Sale {
  id: string;
  /** ms since epoch */
  createdAt: number;
  status: SaleStatus;
  address: string;
  network: Network;
  /** The unit the till was in when the sale was made. */
  currency: Currency;
  /** Fiat minor units as a decimal string, for fiat sales: what the customer pays (with tax added and tip). */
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
  /* 0.3.0 */
  /** Items sold; absent for a plain typed amount from Shop 0.2. */
  lines?: SaleLine[];
  /** Minor units of `currency`: before tax and tip, the tax (added or included), and the tip. */
  subtotal?: string;
  tax?: string;
  taxBp?: number;
  taxIncluded?: boolean;
  tip?: string;
  /** When the sale stops waiting (ms). Absent: createdAt + 15 minutes. */
  expiresAt?: number;
  /** Koinu received so far when it was less (or more) than the exact amount, from one or more payments. */
  receivedKoinu?: string;
  /** Every transaction counted towards this sale when it came in parts. */
  txids?: string[];
  /** A refund made by hand and noted by the shop (the sale leaves the day's totals). */
  refund?: { at: number; note: string };
  /** How the sale was paid when marked by hand while offline or without a server. */
  offline?: boolean;
  /* 0.5.0 */
  /** Discount taken off the subtotal (minor units), and how it was given ("10%" or "$2.00"). */
  discount?: string;
  discountLabel?: string;
  /** Price buffer applied to the DOGE amount (basis points; the stored rate already includes it). */
  bufferBp?: number;
  /* 0.6.0 */
  /** Who served (staff names on). */
  staff?: string;
  /** Every change after the sale was made, oldest first: never rewritten, only added to. */
  log?: SaleLogEntry[];
  /** When the sale last changed (ms). */
  updatedAt?: number;
  /* 0.8.0 */
  /** Refunds paid back from the shop's wallet, full or in part (the sale stays in the takings; reports show them apart). */
  refunds?: RefundEntry[];
  /** It was parked as a tab under this name before it was charged. */
  tab?: string;
}

/** One change to a sale: what happened, when, and who was serving. */
export interface SaleLogEntry {
  at: number;
  /** made, seen, partial, paid, mark, cancel, refund, expire, restore, staff */
  ev: string;
  by?: string;
  note?: string;
}
export const MAX_LOG = 40;

/** The sale with `entry` added to its history (the oldest entries after MAX_LOG are kept, the middle dropped). */
export function logged(s: Sale, entry: SaleLogEntry): Sale {
  const log = [...(s.log ?? []), entry];
  const trimmed = log.length > MAX_LOG ? [...log.slice(0, 5), ...log.slice(-(MAX_LOG - 5))] : log;
  return { ...s, log: trimmed, updatedAt: entry.at };
}

export type SaleEvent =
  | { type: 'seen'; txid: string; confirmations: number; at: number; txids?: string[] }
  | { type: 'partial'; receivedKoinu: string; txids: string[] }
  | { type: 'mark'; at: number; offline?: boolean }
  | { type: 'cancel'; at: number }
  | { type: 'refund'; at: number; note: string }
  | { type: 'expire' }
  | { type: 'refundStart'; entry: RefundEntry }
  | { type: 'refundState'; id: string; state: 'sent' | 'seen' | 'dropped'; at: number; txid?: string };

export function expiresAt(s: Pick<Sale, 'createdAt' | 'expiresAt'>): number {
  return s.expiresAt ?? s.createdAt + SALE_TIMEOUT_MS;
}

/**
 * The life of one sale. Waiting is the only open state; Paid, Marked paid and Cancelled are final.
 * Expired is a waiting sale whose time ran out with no payment seen: it can still be marked as paid or
 * cancelled, and a "Check now" that finds its payment still completes it. A sale whose payment was seen
 * never expires; it waits for its confirmations. Returns the same object when the event changes nothing.
 */
export function transition(sale: Sale, ev: SaleEvent): Sale {
  if (ev.type === 'refundStart') {
    if ((sale.status !== 'paid' && sale.status !== 'marked') || sale.refund) return sale;
    const list = sale.refunds ?? [];
    if (list.length >= MAX_REFUNDS || list.some((r) => r.id === ev.entry.id)) return sale;
    const amt = BigInt(ev.entry.amount);
    if (amt <= 0n || amt > refundableOf(sale)) return sale;
    return { ...sale, refunds: [...list, { ...ev.entry, state: 'open' }] };
  }
  if (ev.type === 'refundState') {
    const list = sale.refunds ?? [];
    const r = list.find((x) => x.id === ev.id);
    // Only forward: open -> sent -> seen; open -> dropped. Nothing goes back.
    const order = { open: 0, sent: 1, seen: 2, dropped: 3 } as const;
    if (!r || r.state === 'dropped' || r.state === 'seen' || order[ev.state] <= order[r.state] || (ev.state === 'dropped' && r.state !== 'open')) return sale;
    const next: RefundEntry = { ...r, state: ev.state, ...(ev.state === 'sent' ? { sentAt: ev.at } : {}), ...(ev.txid ? { txid: ev.txid } : {}) };
    return { ...sale, refunds: list.map((x) => (x === r ? next : x)) };
  }
  if (ev.type === 'refund') {
    if (sale.status !== 'paid' && sale.status !== 'marked') return sale;
    const note = ev.note.trim().slice(0, 200);
    return { ...sale, refund: { at: ev.at, note } };
  }
  const open = sale.status === 'waiting' || sale.status === 'expired';
  if (!open) return sale;
  switch (ev.type) {
    case 'seen': {
      const confirmations = Math.max(0, Math.floor(ev.confirmations));
      const parts = ev.txids && ev.txids.length > 1 ? { txids: ev.txids.slice(0, 20) } : {};
      if (confirmations >= sale.needConfirmations) {
        const { receivedKoinu: _r, ...rest } = sale;
        return { ...rest, ...parts, status: 'paid', txid: ev.txid, confirmations, paidAt: ev.at };
      }
      if (sale.status === 'waiting' && sale.txid === ev.txid && sale.confirmations === confirmations) return sale;
      const { receivedKoinu: _r, ...rest } = sale;
      return { ...rest, ...parts, status: 'waiting', txid: ev.txid, confirmations };
    }
    case 'partial': {
      if (sale.txid) return sale;
      if (!/^\d{1,20}$/.test(ev.receivedKoinu) || ev.receivedKoinu === '0') return sale;
      if (sale.receivedKoinu === ev.receivedKoinu) return sale;
      return { ...sale, receivedKoinu: ev.receivedKoinu, txids: ev.txids.slice(0, 20) };
    }
    case 'mark':
      return { ...sale, status: 'marked', paidAt: ev.at, ...(ev.offline ? { offline: true } : {}) };
    case 'cancel':
      return { ...sale, status: 'cancelled' };
    case 'expire':
      return sale.status === 'waiting' && !sale.txid ? { ...sale, status: 'expired' } : sale;
  }
}

/**
 * Koinu the customer still has to send: the whole amount, or, when part of it has arrived (underpaid), only the
 * rest. The QR codes and payment links ask for this, so a customer who scans again never pays twice. Payments in
 * parts add up (see `partialFor`), so the rest completes the sale.
 */
export function dueKoinu(s: Pick<Sale, 'koinu' | 'receivedKoinu' | 'txid'>): bigint {
  const want = BigInt(s.koinu);
  if (s.txid || !s.receivedKoinu) return want;
  const got = BigInt(s.receivedKoinu);
  return got > 0n && got < want ? want - got : want;
}

/** What the sale took, in its currency's minor units (cents, or koinu for a DOGE sale). */
export function paidAmountOf(s: Pick<Sale, 'currency' | 'fiatMinor' | 'koinu'>): bigint {
  return s.currency !== 'DOGE' && s.fiatMinor !== undefined ? BigInt(s.fiatMinor) : BigInt(s.koinu);
}
/** Refunded so far (sent or seen), in the sale's currency. */
export function refundedOf(s: Pick<Sale, 'refunds'>): bigint {
  return (s.refunds ?? []).filter((r) => r.state === 'sent' || r.state === 'seen').reduce((a, r) => a + BigInt(r.amount), 0n);
}
/** What can still be refunded: the amount paid less every refund not dropped (open ones too, so nothing is paid twice). */
export function refundableOf(s: Pick<Sale, 'currency' | 'fiatMinor' | 'koinu' | 'refunds' | 'refund'>): bigint {
  if (s.refund) return 0n;
  const taken = (s.refunds ?? []).filter((r) => r.state !== 'dropped').reduce((a, r) => a + BigInt(r.amount), 0n);
  const left = paidAmountOf(s) - taken;
  return left > 0n ? left : 0n;
}
/** "full" when every bit was paid back, "part" when some was, '' when none. */
export function refundKind(s: Pick<Sale, 'currency' | 'fiatMinor' | 'koinu' | 'refunds' | 'refund'>): 'full' | 'part' | '' {
  if (s.refund) return 'full';
  const r = refundedOf(s);
  if (r <= 0n) return '';
  return r >= paidAmountOf(s) ? 'full' : 'part';
}

export function isOpen(sale: Sale): boolean {
  return sale.status === 'waiting';
}

/** Paid or marked paid, and not refunded: counts in the day's takings. */
export function counts(sale: Sale): boolean {
  return (sale.status === 'paid' || sale.status === 'marked') && !sale.refund;
}

export type SaleStateKind = 'waiting' | 'seen' | 'confirming' | 'underpaid' | 'overpaid' | 'paid' | 'marked' | 'expired' | 'cancelled';

export interface SaleState {
  kind: SaleStateKind;
  /** Short label for chips: "Waiting", "Seen", "Confirming 1 of 3", "Underpaid", ... */
  label: string;
  /** The sentence for the sale screen. */
  text: string;
}

/** What to show for a sale right now. */
export function saleState(s: Sale): SaleState {
  if (s.status === 'cancelled') return { kind: 'cancelled', label: t('receipt.cancelled'), text: t('receipt.cancelled') };
  if (s.status === 'paid') return { kind: 'paid', label: t('till.paid'), text: t('till.paid') };
  if (s.status === 'marked') return { kind: 'marked', label: t('till.markedPaid'), text: t('sale.markedPaidByHand') };
  const need = s.needConfirmations;
  if (s.txid) {
    const n = s.confirmations ?? 0;
    if (n === 0) return { kind: 'seen', label: t('sale.seen'), text: need === 1 ? t('sale.paymentSeenWaitingOne') : t('sale.paymentSeenWaitingFor', { v: need + '' }) };
    return { kind: 'confirming', label: t('sale.confirmingOf', { n, need }), text: t('sale.paymentSeenConfirmingOf', { n, need }) };
  }
  if (s.receivedKoinu) {
    const got = BigInt(s.receivedKoinu);
    const want = BigInt(s.koinu);
    if (got < want) return { kind: 'underpaid', label: t('sale.underpaid'), text: t('sale.partPaidDogeStill', { amount: formatDogeText(want - got, true) }) };
    if (got > want) return { kind: 'overpaid', label: t('sale.moreThanAsked'), text: t('sale.receivedDogeMoreThan', { amount: formatDogeText(got - want, true) }) };
  }
  if (s.status === 'expired') return { kind: 'expired', label: t('sale.expired'), text: t('sale.expiredNoPaymentWas') };
  return { kind: 'waiting', label: t('sale.waiting'), text: t('sale.waitingForPayment') };
}

export function newSaleId(now: number, random: () => number = Math.random): string {
  return now.toString(36) + random().toString(36).slice(2, 7);
}

/** Start of the local day containing `t`. */
export function startOfDay(tv: number): number {
  const d = new Date(tv);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Start of the local day after the one containing `t` (handles daylight saving changes). */
export function startOfNextDay(tv: number): number {
  const d = new Date(startOfDay(tv));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

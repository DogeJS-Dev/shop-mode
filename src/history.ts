/** A day's takings: totals in both currencies, count, average, tips, tax and a by-hour breakdown. Integers only. */
import { moneyText } from './cart.js';
import { formatDogeText, isFiat, type Currency, type FiatCurrency } from './money.js';
import { counts, startOfDay, startOfNextDay, type Sale } from './sale.js';

export interface DayReport {
  dayStart: number;
  dayEnd: number;
  /** Sales that count (paid or marked paid, not refunded). */
  count: number;
  koinu: bigint;
  /** Totals by fiat currency (minor units), for fiat sales. */
  fiat: Partial<Record<FiatCurrency, bigint>>;
  tips: Partial<Record<Currency, bigint>>;
  tax: Partial<Record<Currency, bigint>>;
  /** The currency the headline is in: the only fiat currency of the day, else DOGE. */
  main: Currency;
  /** Headline total in `main` (minor units: cents, or koinu). */
  mainTotal: bigint;
  /** Average sale in `main`, rounded half up (0 without sales). */
  average: bigint;
  /** By local hour 0-23: amount in `main` and count. */
  byHour: { amount: bigint; count: number }[];
  /** Sales started that day that did not count, by kind. */
  cancelled: number;
  expired: number;
  waiting: number;
  refunded: number;
  markedByHand: number;
  first?: number;
  last?: number;
}

function add<K extends string>(m: Partial<Record<K, bigint>>, k: K, v: bigint): void {
  m[k] = (m[k] ?? 0n) + v;
}

/** The report for the local day containing `day`. */
export function dayReport(sales: readonly Sale[], day: number): DayReport {
  const dayStart = startOfDay(day);
  const dayEnd = startOfNextDay(day);
  const inDay = sales.filter((s) => s.createdAt >= dayStart && s.createdAt < dayEnd);
  const good = inDay.filter(counts);
  const fiats = new Set<FiatCurrency>();
  let dogeOnly = false;
  for (const s of good) {
    if (isFiat(s.currency) && s.fiatMinor !== undefined) fiats.add(s.currency);
    else dogeOnly = true;
  }
  const main: Currency = fiats.size === 1 && !dogeOnly ? ([...fiats][0] as FiatCurrency) : 'DOGE';
  const amountIn = (s: Sale): bigint => (main === 'DOGE' ? BigInt(s.koinu) : BigInt(s.fiatMinor ?? '0'));
  const r: DayReport = {
    dayStart,
    dayEnd,
    count: good.length,
    koinu: 0n,
    fiat: {},
    tips: {},
    tax: {},
    main,
    mainTotal: 0n,
    average: 0n,
    byHour: Array.from({ length: 24 }, () => ({ amount: 0n, count: 0 })),
    cancelled: inDay.filter((s) => s.status === 'cancelled').length,
    expired: inDay.filter((s) => s.status === 'expired').length,
    waiting: inDay.filter((s) => s.status === 'waiting').length,
    refunded: inDay.filter((s) => s.refund).length,
    markedByHand: good.filter((s) => s.status === 'marked').length,
  };
  for (const s of good) {
    r.koinu += BigInt(s.koinu);
    if (isFiat(s.currency) && s.fiatMinor !== undefined) add(r.fiat, s.currency, BigInt(s.fiatMinor));
    if (s.tip) add(r.tips, s.currency, BigInt(s.tip));
    if (s.tax) add(r.tax, s.currency, BigInt(s.tax));
    const a = amountIn(s);
    r.mainTotal += a;
    const h = r.byHour[new Date(s.createdAt).getHours()] as { amount: bigint; count: number };
    h.amount += a;
    h.count += 1;
    r.first = Math.min(r.first ?? Infinity, s.createdAt);
    r.last = Math.max(r.last ?? 0, s.createdAt);
  }
  if (r.count) r.average = (r.mainTotal * 2n + BigInt(r.count)) / (2n * BigInt(r.count));
  return r;
}

/** "$120.50 + CA$10.00", or "" when nothing was sold in fiat. */
export function fiatText(m: Partial<Record<FiatCurrency, bigint>>): string {
  return (Object.keys(m) as FiatCurrency[]).map((c) => moneyText(m[c] as bigint, c)).join(' + ');
}

export function perCurrencyText(m: Partial<Record<Currency, bigint>>): string {
  return (Object.keys(m) as Currency[]).map((c) => moneyText(m[c] as bigint, c)).join(' + ');
}

/** Hours worth drawing: from the first to the last hour with sales, at least 9:00 to 17:00 when the day is quiet. */
export function hourRange(r: DayReport): [number, number] {
  let lo = 24;
  let hi = -1;
  r.byHour.forEach((h, i) => {
    if (h.count) {
      lo = Math.min(lo, i);
      hi = Math.max(hi, i);
    }
  });
  if (hi < 0) return [9, 17];
  lo = Math.min(lo, 9);
  hi = Math.max(hi, 17);
  return [lo, hi];
}

/** The "Close the day" summary as plain lines (printed and shared). */
export function closeDayLines(r: DayReport, shopName: string, fmtTime: (t: number) => string, fmtDate: (t: number) => string): string[] {
  const out: string[] = [];
  out.push(shopName || 'Shop', `Day summary, ${fmtDate(r.dayStart)}`, '');
  out.push(`Sales: ${r.count}`);
  const f = fiatText(r.fiat);
  if (f) out.push(`Total: ${f}`);
  out.push(`Total in DOGE: ${formatDogeText(r.koinu)} DOGE`);
  if (r.count) out.push(`Average sale: ${moneyText(r.average, r.main)}`);
  const tips = perCurrencyText(r.tips);
  if (tips) out.push(`Tips: ${tips}`);
  const tax = perCurrencyText(r.tax);
  if (tax) out.push(`Tax: ${tax}`);
  if (r.markedByHand) out.push(`Marked paid by hand: ${r.markedByHand}`);
  if (r.refunded) out.push(`Refunded (not in the totals): ${r.refunded}`);
  if (r.cancelled) out.push(`Cancelled: ${r.cancelled}`);
  if (r.expired) out.push(`Expired unpaid: ${r.expired}`);
  if (r.waiting) out.push(`Still waiting: ${r.waiting}`);
  if (r.first !== undefined && r.last !== undefined) out.push(`First sale ${fmtTime(r.first)}, last sale ${fmtTime(r.last)}`);
  return out;
}

/** Local days that have sales, newest first (as day starts). */
export function salesDays(sales: readonly Sale[]): number[] {
  const set = new Set<number>();
  for (const s of sales) set.add(startOfDay(s.createdAt));
  return [...set].sort((a, b) => b - a);
}

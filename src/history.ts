/** A day's takings: totals in both currencies, count, average, tips, tax and a by-hour breakdown. Integers only. */
import { moneyText } from './cart.js';
import { formatDogeText, isFiat, type Currency, type FiatCurrency } from './money.js';
import { counts, startOfDay, startOfNextDay, type Sale } from './sale.js';
import { doneRefunds } from './refund.js';
import type { RefundEntry } from './sale.js';
import { t } from './i18n.js';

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
  /** Discounts given, by currency (0.5). */
  discounts: Partial<Record<Currency, bigint>>;
  /** Takings by who served (staff names on), in `main`, most first. */
  staff: { name: string; count: number; amount: bigint }[];
  /** What sold, by item name, most sold first: quantity, and the amount (line totals before discounts) in `main` when the sale was in it. */
  items: { name: string; qty: number; amount: bigint }[];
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
  /* 0.8 */
  /** Refunds paid back from the shop's wallet in the period (by the day they were sent), by currency, and how many. */
  refunds: Partial<Record<Currency, bigint>>;
  refundCount: number;
  /** Those refunds in `main` (0 when none), and the takings less them. */
  refundMain: bigint;
  net: bigint;
  /** Options sold ("Oat milk"), most first: how many items had them, and what they added in `main`. */
  options: { name: string; qty: number; amount: bigint }[];
}

function add<K extends string>(m: Partial<Record<K, bigint>>, k: K, v: bigint): void {
  m[k] = (m[k] ?? 0n) + v;
}

/** The report for the local day containing `day`. */
export function dayReport(sales: readonly Sale[], day: number): DayReport {
  return rangeReport(sales, startOfDay(day), startOfNextDay(day));
}

/** The report for sales with from <= createdAt < to (a day, a month). `byHour` is by hour of day. */
export function rangeReport(sales: readonly Sale[], dayStart: number, dayEnd: number, refundSales?: readonly Sale[]): DayReport {
  const inDay = sales.filter((s) => s.createdAt >= dayStart && s.createdAt < dayEnd);
  const good = inDay.filter(counts);
  // 0.8: refunds sent in the period (by the day they were sent, also for sales of earlier days), each once.
  const refundList: { s: Sale; e: RefundEntry }[] = [];
  const seenIds = new Set<string>();
  for (const s of [...sales, ...(refundSales ?? [])]) {
    if (seenIds.has(s.id)) continue;
    seenIds.add(s.id);
    for (const e of doneRefunds(s)) {
      const at = e.sentAt ?? e.at;
      if (at >= dayStart && at < dayEnd) refundList.push({ s, e });
    }
  }
  const fiats = new Set<FiatCurrency>();
  let dogeOnly = false;
  for (const s of [...good, ...refundList.map((x) => x.s)]) {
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
    discounts: {},
    items: [],
    staff: [],
    main,
    mainTotal: 0n,
    average: 0n,
    byHour: Array.from({ length: 24 }, () => ({ amount: 0n, count: 0 })),
    cancelled: inDay.filter((s) => s.status === 'cancelled').length,
    expired: inDay.filter((s) => s.status === 'expired').length,
    waiting: inDay.filter((s) => s.status === 'waiting').length,
    refunded: inDay.filter((s) => s.refund).length,
    markedByHand: good.filter((s) => s.status === 'marked').length,
    refunds: {},
    refundCount: 0,
    refundMain: 0n,
    net: 0n,
    options: [],
  };
  const byOpt = new Map<string, { name: string; qty: number; amount: bigint }>();
  const byItem = new Map<string, { name: string; qty: number; amount: bigint }>();
  const byStaff = new Map<string, { name: string; count: number; amount: bigint }>();
  for (const s of good) {
    if (s.staff) {
      const p = byStaff.get(s.staff) ?? { name: s.staff, count: 0, amount: 0n };
      p.count += 1;
      p.amount += amountIn(s);
      byStaff.set(s.staff, p);
    }
    r.koinu += BigInt(s.koinu);
    if (isFiat(s.currency) && s.fiatMinor !== undefined) add(r.fiat, s.currency, BigInt(s.fiatMinor));
    if (s.tip) add(r.tips, s.currency, BigInt(s.tip));
    if (s.tax) add(r.tax, s.currency, BigInt(s.tax));
    if (s.discount) add(r.discounts, s.currency, BigInt(s.discount));
    for (const l of s.lines ?? []) {
      const k = l.name;
      const it = byItem.get(k) ?? { name: k, qty: 0, amount: 0n };
      it.qty += l.qty;
      if (s.currency === main) it.amount += BigInt(l.unit) * BigInt(l.qty);
      byItem.set(k, it);
      for (const o of l.opts ?? []) {
        const e = byOpt.get(o.name) ?? { name: o.name, qty: 0, amount: 0n };
        e.qty += l.qty;
        if (s.currency === main) e.amount += BigInt(o.price) * BigInt(l.qty);
        byOpt.set(o.name, e);
      }
    }
    const a = amountIn(s);
    r.mainTotal += a;
    const h = r.byHour[new Date(s.createdAt).getHours()] as { amount: bigint; count: number };
    h.amount += a;
    h.count += 1;
    r.first = Math.min(r.first ?? Infinity, s.createdAt);
    r.last = Math.max(r.last ?? 0, s.createdAt);
  }
  r.items = [...byItem.values()].sort((a, b) => b.qty - a.qty || (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0) || a.name.localeCompare(b.name));
  r.staff = [...byStaff.values()].sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : a.name.localeCompare(b.name)));
  r.options = [...byOpt.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
  if (r.count) r.average = (r.mainTotal * 2n + BigInt(r.count)) / (2n * BigInt(r.count));
  // Refunds are apart from the takings: the net is the takings less them.
  for (const { s, e } of refundList) {
    r.refundCount++;
    add(r.refunds, s.currency, BigInt(e.amount));
    if (main === 'DOGE') r.refundMain += BigInt(e.koinu);
    else if (s.currency === main) r.refundMain += BigInt(e.amount);
  }
  r.net = r.mainTotal - r.refundMain;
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

/**
 * 0.7: takings by category. Sale lines keep the item's name, not its category, so each name is looked up in
 * the catalogue as it is now; names it does not have (typed amounts, renamed or removed items) count as Other.
 */
export function categoryTotals(rows: readonly { name: string; qty: number; amount: bigint }[], items: readonly { name: string; category?: string }[], categories: readonly { id: string; name: string }[]): { name: string; qty: number; amount: bigint }[] {
  if (!categories.length) return [];
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const of = new Map<string, string>();
  for (const i of items) if (i.category && catName.has(i.category) && !of.has(i.name)) of.set(i.name, catName.get(i.category) as string);
  const out = new Map<string, { name: string; qty: number; amount: bigint }>();
  const other = t('cat.other');
  for (const r of rows) {
    // a size is sold as "Latte (Large)": its item is "Latte"
    const k = of.get(r.name) ?? of.get(r.name.replace(/ \([^()]*\)$/, '')) ?? other;
    const e = out.get(k) ?? { name: k, qty: 0, amount: 0n };
    e.qty += r.qty;
    e.amount += r.amount;
    out.set(k, e);
  }
  return [...out.values()].sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : b.qty - a.qty || a.name.localeCompare(b.name)));
}

/** The "Close the day" summary as plain lines (printed and shared). `cats`: takings by category (0.7). */
export function closeDayLines(r: DayReport, shopName: string, fmtTime: (tv: number) => string, fmtDate: (tv: number) => string, title?: string, cats: readonly { name: string; qty: number; amount: bigint }[] = [], ranOut: readonly string[] = []): string[] {
  const out: string[] = [];
  out.push(shopName || t('till.shop'), title ?? t('report.daySummary', { amount: fmtDate(r.dayStart) }), '');
  out.push(t('report.sales', { count: r.count }));
  const f = fiatText(r.fiat);
  if (f) out.push(t('report.total', { f }));
  out.push(t('report.totalInDogeDoge', { amount: formatDogeText(r.koinu) }));
  if (r.refundCount) {
    out.push(t('report.refunds', { n: r.refundCount, amount: perCurrencyText(r.refunds) }));
    out.push(t('report.net', { amount: moneyText(r.net, r.main) }));
  }
  if (r.count) out.push(t('report.averageSale', { amount: moneyText(r.average, r.main) }));
  const tips = perCurrencyText(r.tips);
  if (tips) out.push(t('report.tips', { tips }));
  const tax = perCurrencyText(r.tax);
  if (tax) out.push(t('report.tax', { tax }));
  const disc = perCurrencyText(r.discounts);
  if (disc) out.push(t('report.discounts', { disc }));
  if (r.count) out.push(t('report.paidSeenOnThe', { v: r.count - r.markedByHand }));
  if (r.markedByHand) out.push(t('report.markedPaidByHand', { markedByHand: r.markedByHand }));
  if (r.refunded) out.push(t('report.refundedNotInThe', { refunded: r.refunded }));
  if (r.cancelled) out.push(t('report.cancelled', { cancelled: r.cancelled }));
  if (r.expired) out.push(t('report.expiredUnpaid', { expired: r.expired }));
  if (r.waiting) out.push(t('report.stillWaiting', { waiting: r.waiting }));
  if (r.first !== undefined && r.last !== undefined) out.push(t('report.firstSaleLastSale', { amount: fmtTime(r.first), amount2: fmtTime(r.last) }));
  if (cats.length > 1) {
    out.push('', t('report.byCategory'));
    for (const c of cats) out.push(`${c.name}: ${moneyText(c.amount, r.main)}`);
  }
  if (r.items.length) {
    out.push('', t('report.byItem'));
    for (const i of r.items) out.push(`${i.qty} × ${i.name}${i.amount > 0n ? ': ' + moneyText(i.amount, r.main) : ''}`);
  }
  if (r.options.length) {
    out.push('', t('report.byOption'));
    for (const o of r.options) out.push(`${o.qty} × ${o.name}${o.amount > 0n ? ': ' + moneyText(o.amount, r.main) : ''}`);
  }
  if (ranOut.length) out.push('', t('report.ranOut', { names: ranOut.join(', ') }));
  if (r.staff.length) {
    out.push('', t('report.byStaff'));
    for (const p of r.staff) out.push(t('report.staffLine', { name: p.name, n: p.count, amount: moneyText(p.amount, r.main) }));
  }
  return out;
}

/** Local days that have sales, newest first (as day starts). */
export function salesDays(sales: readonly Sale[]): number[] {
  const set = new Set<number>();
  for (const s of sales) set.add(startOfDay(s.createdAt));
  return [...set].sort((a, b) => b - a);
}

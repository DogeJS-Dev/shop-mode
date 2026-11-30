import { formatDogeText, formatFiat, isFiat, type FiatCurrency } from './money.js';
import { counts, type Sale } from './sale.js';

export interface Totals {
  count: number;
  koinu: bigint;
  fiat: Partial<Record<FiatCurrency, bigint>>;
}

/** Paid and Marked paid sales created at or after `since` (refunded ones left out). */
export function totalsSince(sales: readonly Sale[], since: number): Totals {
  const tv: Totals = { count: 0, koinu: 0n, fiat: {} };
  for (const s of sales) {
    if (s.createdAt < since) continue;
    if (!counts(s)) continue;
    tv.count += 1;
    tv.koinu += BigInt(s.koinu);
    if (isFiat(s.currency) && s.fiatMinor !== undefined) tv.fiat[s.currency] = (tv.fiat[s.currency] ?? 0n) + BigInt(s.fiatMinor);
  }
  return tv;
}

/** "$120.50" or "$120.50 + CA$10.00"; empty when nothing was sold in a currency. */
export function fiatTotalText(tv: Totals): string {
  return (Object.keys(tv.fiat) as FiatCurrency[]).map((c) => formatFiat(tv.fiat[c] as bigint, c)).join(' + ');
}

export function dogeTotalText(tv: Totals): string {
  return formatDogeText(tv.koinu) + ' DOGE';
}

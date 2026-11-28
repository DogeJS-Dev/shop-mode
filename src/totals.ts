import { formatDogeText, formatFiat, isFiat, type FiatCurrency } from './money.js';
import type { Sale } from './sale.js';

export interface Totals {
  count: number;
  koinu: bigint;
  fiat: Partial<Record<FiatCurrency, bigint>>;
}

/** Paid and Marked paid sales created at or after `since`. */
export function totalsSince(sales: readonly Sale[], since: number): Totals {
  const t: Totals = { count: 0, koinu: 0n, fiat: {} };
  for (const s of sales) {
    if (s.createdAt < since) continue;
    if (s.status !== 'paid' && s.status !== 'marked') continue;
    t.count += 1;
    t.koinu += BigInt(s.koinu);
    if (isFiat(s.currency) && s.fiatMinor !== undefined) t.fiat[s.currency] = (t.fiat[s.currency] ?? 0n) + BigInt(s.fiatMinor);
  }
  return t;
}

/** "$120.50" or "$120.50 + CA$10.00"; empty when nothing was sold in a currency. */
export function fiatTotalText(t: Totals): string {
  return (Object.keys(t.fiat) as FiatCurrency[]).map((c) => formatFiat(t.fiat[c] as bigint, c)).join(' + ');
}

export function dogeTotalText(t: Totals): string {
  return formatDogeText(t.koinu) + ' DOGE';
}

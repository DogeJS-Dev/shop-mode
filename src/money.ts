/**
 * Money math in integers. Fiat amounts are bigint minor units (cents), DOGE amounts are bigint koinu
 * (1 DOGE = 100_000_000 koinu), and a rate is the fiat price of ONE DOGE as a bigint scaled by 1e8
 * ("price E8"). No floating point touches money anywhere in this package.
 */
import { isFiat, type FiatCurrency } from '../shared/rate.js';
import { t } from './i18n.js';
export { FIAT_CURRENCIES, RATE_SCALE, isFiat, parsePriceE8, type FiatCurrency } from '../shared/rate.js';

export const KOINU_PER_DOGE = 100_000_000n;
/** Everything below 0.01 DOGE is refused as a sale (below the network's dust level). */
export const MIN_SALE_KOINU = 1_000_000n;
/** Largest amount accepted at the till (keeps every intermediate number well inside bigint and the 10 billion DOGE network limit). */
export const MAX_SALE_KOINU = 1_000_000_000n * KOINU_PER_DOGE;

export type Currency = FiatCurrency | 'DOGE';

export function isCurrency(v: unknown): v is Currency {
  return v === 'DOGE' || isFiat(v);
}

export const CURRENCY_LABEL: Record<Currency, string> = {
  USD: t('currency.usDollarUsd'),
  CAD: t('currency.canadianDollarCad'),
  EUR: t('currency.euroEur'),
  GBP: t('currency.britishPoundGbp'),
  AUD: t('currency.australianDollarAud'),
  DOGE: t('till.dogeOnly'),
};
export const CURRENCY_SYMBOL: Record<FiatCurrency, string> = { USD: '$', CAD: 'CA$', EUR: '€', GBP: '£', AUD: 'A$' };

/** Parses a plain decimal string ("12", "12.5", "0.05") into an integer scaled by 10^decimals. Returns null if not exact. */
export function parseScaled(input: string, decimals: number): bigint | null {
  if (typeof input !== 'string') return null;
  const m = /^(\d+)(?:\.(\d*))?$/.exec(input.trim());
  if (!m) return null;
  const whole = m[1] as string;
  const frac = m[2] ?? '';
  if (frac.length > decimals) return null;
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

/** Formats an integer scaled by 10^decimals, always with exactly `decimals` digits (or trimmed to `min`). */
export function formatScaled(value: bigint, decimals: number, min = decimals): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toString();
  let frac = (abs % base).toString().padStart(decimals, '0');
  while (frac.length > min && frac.endsWith('0')) frac = frac.slice(0, -1);
  return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
}

/** Inserts thousands separators into an integer string. */
export function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "1,234.50" for 123450n minor units. */
export function formatMinor(minor: bigint, decimals = 2): string {
  const s = formatScaled(minor, decimals);
  const [w, f] = s.split('.') as [string, string | undefined];
  const neg = w.startsWith('-');
  const g = groupThousands(neg ? w.slice(1) : w);
  return (neg ? '-' : '') + g + (f ? '.' + f : '');
}

/** "CA$12.50" for a fiat amount in minor units. */
export function formatFiat(minor: bigint, currency: FiatCurrency): string {
  return CURRENCY_SYMBOL[currency] + formatMinor(minor, 2);
}

/** DOGE text for koinu: grouped whole part; 8 decimals when `exact`, otherwise rounded to 2 decimals. */
export function formatDogeText(koinu: bigint, exact = false): string {
  // Not exact: rounded half up to 2 decimals (for totals and conversions); exact: all 8 decimals.
  const v = exact ? koinu : ((koinu + 500_000n) / 1_000_000n) * 1_000_000n;
  const s = formatScaled(v, 8, exact ? 8 : 2);
  const [w, f] = s.split('.') as [string, string | undefined];
  return groupThousands(w) + (f ? '.' + f : '');
}

/** Fiat minor units (cents) to koinu at a rate, rounded half up. */
export function fiatToKoinu(minor: bigint, priceE8: bigint): bigint {
  if (priceE8 <= 0n) throw new RangeError('rate must be positive');
  // koinu = cents * 1e8 (koinu per DOGE) / (cents per DOGE), and cents per DOGE = priceE8 * 100 / 1e8, so koinu = cents * 1e16 / (priceE8 * 100) = cents * 1e14 / priceE8.
  const num = minor * 100_000_000_000_000n;
  return (num * 2n + priceE8) / (priceE8 * 2n);
}

/** Koinu to fiat minor units (cents) at a rate, rounded half up. */
export function koinuToFiat(koinu: bigint, priceE8: bigint): bigint {
  const den = 100_000_000_000_000n;
  return (koinu * priceE8 * 2n + den) / (den * 2n);
}

export const TAG_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Picks a tiny unique offset (1 to 99 koinu, then up to 9999) so that the exact amount differs from every
 * amount in `taken`. Sales are told apart by exact amount, so two open sales must never share one.
 */
export function pickTag(baseKoinu: bigint, taken: ReadonlySet<bigint>): number {
  for (let tag = 1; tag <= 99; tag++) if (!taken.has(baseKoinu + BigInt(tag))) return tag;
  for (let tag = 100; tag <= 9999; tag++) if (!taken.has(baseKoinu + BigInt(tag))) return tag;
  throw new RangeError('no free tag');
}

/** Number of trailing digits of the exact DOGE amount that belong to the tag (for highlighting). */
export function tagDigits(tag: number): number {
  return tag <= 99 ? 2 : 4;
}

/** Keypad entry rules. Returns the new entry string after pressing a key, or the same string if the key is refused. */
export function pressKey(entry: string, key: string, maxDecimals = 2, maxWhole = 9): string {
  if (key === 'back') return entry.slice(0, -1);
  if (key === 'clear') return '';
  if (key === '.') {
    if (entry.includes('.')) return entry;
    return entry === '' ? '0.' : entry + '.';
  }
  if (!/^\d$/.test(key)) return entry;
  const dot = entry.indexOf('.');
  if (dot >= 0) return entry.length - dot - 1 >= maxDecimals ? entry : entry + key;
  if (entry === '0') return key === '0' ? entry : key;
  return entry.length >= maxWhole ? entry : entry + key;
}

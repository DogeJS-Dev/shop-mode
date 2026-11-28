import type { Config } from './config.js';
import type { CartTotals } from './cart.js';
import { fiatToKoinu, isFiat, MAX_SALE_KOINU, MIN_SALE_KOINU, parseScaled, pickTag, TAG_WINDOW_MS, type Currency } from './money.js';
import { newSaleId, SALE_TIMEOUT_MS, type Sale, type SaleLine } from './sale.js';

export interface NewSaleInput {
  config: Pick<Config, 'address' | 'network' | 'confirmations'> & { saleTimeoutMin?: number };
  /** The unit the number was typed in. */
  currency: Currency;
  /** What was typed on the keypad (ignored when `totals` is given). */
  entry: string;
  /** A whole cart: lines and totals in minor units of `currency` (cents, or koinu for DOGE). */
  totals?: CartTotals;
  lines?: SaleLine[];
  taxBp?: number;
  /** Rate to freeze, for fiat sales. */
  rate?: { priceE8: string; source: string; time?: number };
  note: string;
  existing: readonly Sale[];
  now: number;
  demo?: boolean;
  random?: () => number;
}

export type NewSaleResult = { ok: true; sale: Sale } | { ok: false; reason: string };

/** Turns what was typed (or a cart) into a sale: integer conversion at the frozen rate, then the identifying tag. */
export function createSale(input: NewSaleInput): NewSaleResult {
  const { currency, entry, now } = input;
  const fiat = isFiat(currency);
  let minor: bigint | null;
  if (input.totals) minor = input.totals.total;
  else minor = parseScaled(entry, fiat ? 2 : 8);
  if (minor === null || minor <= 0n) return { ok: false, reason: 'Enter an amount.' };
  let base: bigint;
  if (fiat) {
    if (!input.rate) return { ok: false, reason: 'No exchange rate.' };
    base = fiatToKoinu(minor, BigInt(input.rate.priceE8));
  } else base = minor;
  if (base < MIN_SALE_KOINU) return { ok: false, reason: 'That is below 0.01 DOGE, too small to send.' };
  if (base > MAX_SALE_KOINU) return { ok: false, reason: 'That amount is too large.' };
  const taken = new Set<bigint>();
  for (const s of input.existing) if (now - s.createdAt < TAG_WINDOW_MS && s.address === input.config.address) taken.add(BigInt(s.koinu));
  const tag = pickTag(base, taken);
  const total = base + BigInt(tag);
  const timeout = input.config.saleTimeoutMin ? input.config.saleTimeoutMin * 60_000 : SALE_TIMEOUT_MS;
  const sale: Sale = {
    id: newSaleId(now, input.random),
    createdAt: now,
    status: 'waiting',
    address: input.config.address,
    network: input.config.network,
    currency,
    baseKoinu: base.toString(),
    tag,
    koinu: total.toString(),
    note: input.note.trim().slice(0, 120),
    needConfirmations: input.config.confirmations,
    expiresAt: now + timeout,
  };
  if (fiat && input.rate) {
    sale.fiatMinor = minor.toString();
    sale.rateE8 = input.rate.priceE8;
    sale.rateSource = input.rate.source;
    if (input.rate.time !== undefined) sale.rateTime = input.rate.time;
  }
  const t = input.totals;
  if (t) {
    if (input.lines && input.lines.length) sale.lines = input.lines.map((l) => ({ name: l.name.slice(0, 40), qty: l.qty, unit: l.unit }));
    sale.subtotal = t.subtotal.toString();
    if (t.tax > 0n) {
      sale.tax = t.tax.toString();
      sale.taxIncluded = t.taxIncluded;
      if (input.taxBp) sale.taxBp = input.taxBp;
    }
    if (t.tip > 0n) sale.tip = t.tip.toString();
  }
  if (input.demo) sale.demo = true;
  return { ok: true, sale };
}

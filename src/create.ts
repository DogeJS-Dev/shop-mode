import type { Config } from './config.js';
import { fiatToKoinu, isFiat, MAX_SALE_KOINU, MIN_SALE_KOINU, parseScaled, pickTag, TAG_WINDOW_MS, type Currency } from './money.js';
import { newSaleId, type Sale } from './sale.js';

export interface NewSaleInput {
  config: Pick<Config, 'address' | 'network' | 'confirmations'>;
  /** The unit the number was typed in. */
  currency: Currency;
  /** What was typed on the keypad. */
  entry: string;
  /** Rate to freeze, for fiat entries. */
  rate?: { priceE8: string; source: string; time?: number };
  note: string;
  existing: readonly Sale[];
  now: number;
  demo?: boolean;
  random?: () => number;
}

export type NewSaleResult = { ok: true; sale: Sale } | { ok: false; reason: string };

/** Turns what was typed into a sale: integer conversion at the frozen rate, then the identifying tag. */
export function createSale(input: NewSaleInput): NewSaleResult {
  const { currency, entry, now } = input;
  const fiat = isFiat(currency);
  let fiatMinor: bigint | undefined;
  let base: bigint;
  if (fiat) {
    if (!input.rate) return { ok: false, reason: 'No exchange rate.' };
    const m = parseScaled(entry, 2);
    if (m === null || m <= 0n) return { ok: false, reason: 'Enter an amount.' };
    fiatMinor = m;
    base = fiatToKoinu(m, BigInt(input.rate.priceE8));
  } else {
    const k = parseScaled(entry, 8);
    if (k === null || k <= 0n) return { ok: false, reason: 'Enter an amount.' };
    base = k; // parseScaled(entry, 8) is already koinu
  }
  if (base < MIN_SALE_KOINU) return { ok: false, reason: 'That is below 0.01 DOGE, too small to send.' };
  if (base > MAX_SALE_KOINU) return { ok: false, reason: 'That amount is too large.' };
  const taken = new Set<bigint>();
  for (const s of input.existing) if (now - s.createdAt < TAG_WINDOW_MS && s.address === input.config.address) taken.add(BigInt(s.koinu));
  const tag = pickTag(base, taken);
  const total = base + BigInt(tag);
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
  };
  if (fiat && fiatMinor !== undefined && input.rate) {
    sale.fiatMinor = fiatMinor.toString();
    sale.rateE8 = input.rate.priceE8;
    sale.rateSource = input.rate.source;
    if (input.rate.time !== undefined) sale.rateTime = input.rate.time;
  }
  if (input.demo) sale.demo = true;
  return { ok: true, sale };
}

import type { Config } from './config.js';
import type { CartTotals } from './cart.js';
import { fiatToKoinu, isFiat, MAX_SALE_KOINU, MIN_SALE_KOINU, parseScaled, pickTag, TAG_WINDOW_MS, type Currency } from './money.js';
import { newSaleId, SALE_TIMEOUT_MS, type Sale, type SaleLine } from './sale.js';
import { t } from './i18n.js';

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
  /** How the discount in `totals` was given ("10%"), for receipts. */
  discountLabel?: string;
  /**
   * Price buffer in basis points (0.5.0, off by default): the DOGE amount is raised by this much to cover price
   * moves while the customer pays. The frozen rate stored on the sale is the buffered one, so receipts add up.
   */
  bufferBp?: number;
  /** Rate to freeze, for fiat sales. */
  rate?: { priceE8: string; source: string; time?: number };
  note: string;
  existing: readonly Sale[];
  now: number;
  demo?: boolean;
  random?: () => number;
}

/**
 * The rate a sale is priced at with a buffer: the price of 1 DOGE lowered by `bp` (so the customer sends that much
 * more DOGE). priceE8 * 10000 / (10000 + bp), rounded half up; the plain rate when bp is 0 or out of range.
 */
export function bufferedRate(priceE8: string, bp: number): string {
  if (!Number.isInteger(bp) || bp <= 0 || bp > 500) return priceE8;
  const p = BigInt(priceE8);
  const d = 10_000n + BigInt(bp);
  const r = (p * 10_000n * 2n + d) / (d * 2n);
  return (r > 0n ? r : 1n).toString();
}

export type NewSaleResult = { ok: true; sale: Sale } | { ok: false; reason: string };

/** Turns what was typed (or a cart) into a sale: integer conversion at the frozen rate, then the identifying tag. */
export function createSale(input: NewSaleInput): NewSaleResult {
  const { currency, entry, now } = input;
  const fiat = isFiat(currency);
  let minor: bigint | null;
  if (input.totals) minor = input.totals.total;
  else minor = parseScaled(entry, fiat ? 2 : 8);
  if (minor === null || minor <= 0n) return { ok: false, reason: t('till.enterAnAmount') };
  let base: bigint;
  if (fiat) {
    if (!input.rate) return { ok: false, reason: t('charge.noExchangeRate') };
    base = fiatToKoinu(minor, BigInt(bufferedRate(input.rate.priceE8, input.bufferBp ?? 0)));
  } else base = minor;
  if (base < MIN_SALE_KOINU) return { ok: false, reason: t('charge.thatIsBelow0') };
  if (base > MAX_SALE_KOINU) return { ok: false, reason: t('charge.thatAmountIsToo') };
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
    sale.rateE8 = bufferedRate(input.rate.priceE8, input.bufferBp ?? 0);
    if (input.bufferBp) sale.bufferBp = input.bufferBp;
    sale.rateSource = input.rate.source;
    if (input.rate.time !== undefined) sale.rateTime = input.rate.time;
  }
  const tv = input.totals;
  if (tv) {
    if (input.lines && input.lines.length) sale.lines = input.lines.map((l) => ({ name: l.name.slice(0, 40), qty: l.qty, unit: l.unit, ...(l.ref ? { ref: l.ref.slice(0, 90) } : {}), ...(l.opts?.length ? { opts: l.opts.slice(0, 20).map((o) => ({ name: o.name.slice(0, 40), price: o.price })) } : {}) }));
    sale.subtotal = tv.subtotal.toString();
    if (tv.tax > 0n) {
      sale.tax = tv.tax.toString();
      sale.taxIncluded = tv.taxIncluded;
      if (input.taxBp) sale.taxBp = input.taxBp;
    }
    if (tv.tip > 0n) sale.tip = tv.tip.toString();
    if (tv.discount > 0n) {
      sale.discount = tv.discount.toString();
      if (input.discountLabel) sale.discountLabel = input.discountLabel.slice(0, 20);
    }
  }
  if (input.demo) sale.demo = true;
  return { ok: true, sale };
}

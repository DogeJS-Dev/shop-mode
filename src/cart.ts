/**
 * Quick items and the running cart. Every amount is an integer in the minor unit of the cart's currency:
 * cents for fiat, koinu for DOGE. Percentages are basis points (1% = 100). Rounding is half up, in integers.
 */
import { formatDogeText, formatFiat, isCurrency, isFiat, parseScaled, type Currency } from './money.js';
import { t } from './i18n.js';

/** Items in the catalogue (0.6: a whole catalogue with categories; 0.5 had 24 quick items). */
export const MAX_ITEMS = 2000;
export const MAX_QTY = 999;
export const MAX_LINES = 60;
/** Calm button colours for quick items (names, the page maps them to its palette). */
export const ITEM_COLOURS = ['', 'yellow', 'green', 'blue', 'red', 'purple', 'grey'] as const;
export type ItemColour = (typeof ITEM_COLOURS)[number];

export interface QuickItem {
  id: string;
  name: string;
  /** Price in minor units of `currency`, as a decimal string. */
  price: string;
  currency: Currency;
  colour: ItemColour;
  /* 0.6.0: the catalogue (all optional, so 0.5 items read as they are) */
  /** Category id (none: "Other"). */
  category?: string;
  /** A short code staff can type in the search ("FW", "123"), or a barcode a scanner types (0.7: up to 24 characters). */
  code?: string;
  /** Sizes or variants, each with its own price; tapping the item then asks which one. */
  variants?: Variant[];
  /** Open price: the till asks for the price each time (the price above is only a suggestion, may be 0). */
  askPrice?: boolean;
  /** On the Favourites tab. */
  favourite?: boolean;
  /** Kept in the catalogue but not shown on the till. */
  hidden?: boolean;
  /* 0.7.0 */
  /** Added by a starter catalogue and not changed since ("Remove sample items" takes it away). */
  sample?: boolean;
  /* 0.8.0 */
  /** "Sold out today": the start of the local day it was marked (ms); it counts only on that day. */
  soldOut?: number;
  /** When it last ran out (marked sold out, or its stock count reached 0), for "What ran out" on the day report. */
  outAt?: number;
  /** Stock count (stock counts on); absent = not counted. Below 0 only when overselling is allowed. */
  stock?: number;
  /** Option groups (catalogue.groups ids), in the order the chooser shows them. */
  groups?: string[];
  /** A photo is kept for this item on this device (photos.ts; the picture itself is in the database). */
  photo?: boolean;
}

/** A size or variant of an item, with its own price (minor units). */
export interface Variant {
  id: string;
  name: string;
  price: string;
  /** 0.8: stock count of this size (stock counts on); absent = not counted. */
  stock?: number;
}

/** 0.8: an option chosen for one item on a line ("Oat milk", +0.50 each). */
export interface LineOption {
  name: string;
  /** Price of the option for one item, minor units (may be 0). */
  price: string;
}

/** Largest and smallest stock count kept. */
export const MAX_STOCK = 99_999;
export const MIN_STOCK = -9_999;

export interface CartLine {
  /** Unique within the cart. */
  key: string;
  /** Set for lines that came from a quick item (tapping it again adds to the quantity). */
  itemId?: string;
  name: string;
  /** Price of one, minor units (with its options). */
  unit: bigint;
  qty: number;
  /** 0.8: the item (and size) it came from, "item" or "item:size" (stock counts, reports). */
  ref?: string;
  /** 0.8: the options chosen (each item of the line has them). */
  opts?: LineOption[];
}

export interface Cart {
  currency: Currency;
  lines: CartLine[];
}

/** Decimal places of a currency's minor unit: 2 for fiat, 8 (koinu) for DOGE. */
export function decimalsOf(c: Currency): number {
  return isFiat(c) ? 2 : 8;
}

/** "$3.50" or "12.50 DOGE" for an amount in minor units. */
export function moneyText(minor: bigint, c: Currency): string {
  return isFiat(c) ? formatFiat(minor, c) : formatDogeText(minor) + ' DOGE';
}

/** Parses a typed price ("3.5", "3,50") into minor units of `c`; null when not a positive amount with at most 2 decimals. */
export function parsePrice(text: string, c: Currency): bigint | null {
  const tv = text.trim().replace(',', '.');
  const two = parseScaled(tv, 2);
  if (two === null || two <= 0n) return null;
  const v = parseScaled(tv, decimalsOf(c));
  if (v === null || v > 10n ** 17n) return null;
  return v;
}

let seq = 0;
export function newKey(prefix = 'l'): string {
  seq = (seq + 1) % 1e9;
  return prefix + Date.now().toString(36) + seq.toString(36);
}

export function emptyCart(currency: Currency): Cart {
  return { currency, lines: [] };
}

/**
 * Adds one of a quick item (or one more, when it is already in the cart). Items in another currency are refused.
 * With a variant, the line is "Latte (Large)" at the variant's price, counted apart from the other sizes.
 */
export function addItem(cart: Cart, item: QuickItem, variant?: Variant, opts: readonly (LineOption & { id: string })[] = []): Cart {
  if (item.currency !== cart.currency) return cart;
  const ref = variant ? item.id + ':' + variant.id : item.id;
  if (variant) item = { ...item, id: ref, name: item.name + ' (' + variant.name + ')', price: variant.price };
  if (BigInt(item.price) <= 0n) return cart;
  // 0.8: options make their own line ("Latte (Large)" with oat milk is not the same as without).
  const extra = opts.reduce((a, o) => a + BigInt(o.price), 0n);
  const lineId = opts.length ? item.id + '+' + opts.map((o) => o.id).join(',') : item.id;
  const unit = BigInt(item.price) + extra;
  const i = cart.lines.findIndex((l) => l.itemId === lineId);
  if (i >= 0) {
    const l = cart.lines[i] as CartLine;
    if (l.qty >= MAX_QTY) return cart;
    const lines = cart.lines.slice();
    lines[i] = { ...l, qty: l.qty + 1 };
    return { ...cart, lines };
  }
  if (cart.lines.length >= MAX_LINES) return cart;
  const line: CartLine = { key: newKey(), itemId: lineId, name: item.name, unit, qty: 1, ref };
  if (opts.length) line.opts = opts.map((o) => ({ name: o.name, price: o.price }));
  return { ...cart, lines: [...cart.lines, line] };
}

/** 0.8: a line's options: up to 20 of { name, price }. */
export function isOpts(v: unknown): v is LineOption[] {
  return Array.isArray(v) && v.length <= 20 && v.every((x) => { const o = x as Record<string, unknown> | null; return !!o && typeof o.name === 'string' && o.name.length <= 40 && typeof o.price === 'string' && /^\d{1,18}$/.test(o.price); });
}

/** "Oat milk, Extra shot" for a line's options ('' without). */
export function optsText(opts: readonly LineOption[] | undefined): string {
  return (opts ?? []).map((o) => o.name).join(', ');
}

/** Adds a typed amount as its own line. */
export function addCustom(cart: Cart, unit: bigint, name = t('till.amount2')): Cart {
  if (unit <= 0n || cart.lines.length >= MAX_LINES) return cart;
  return { ...cart, lines: [...cart.lines, { key: newKey(), name, unit, qty: 1 }] };
}

/** Sets a line's quantity; 0 removes the line. */
export function setQty(cart: Cart, key: string, qty: number): Cart {
  const q = Math.max(0, Math.min(MAX_QTY, Math.floor(qty)));
  if (q === 0) return { ...cart, lines: cart.lines.filter((l) => l.key !== key) };
  return { ...cart, lines: cart.lines.map((l) => (l.key === key ? { ...l, qty: q } : l)) };
}

export function lineTotal(l: Pick<CartLine, 'unit' | 'qty'>): bigint {
  return l.unit * BigInt(l.qty);
}

export function subtotalOf(lines: readonly Pick<CartLine, 'unit' | 'qty'>[]): bigint {
  let tv = 0n;
  for (const l of lines) tv += lineTotal(l);
  return tv;
}

export function itemCount(cart: Cart): number {
  return cart.lines.reduce((n, l) => n + l.qty, 0);
}

/** a * num / den, rounded half up (all non-negative). */
export function mulDivRound(a: bigint, num: bigint, den: bigint): bigint {
  return (a * num * 2n + den) / (den * 2n);
}

export interface Tax {
  /** Basis points, 0 = no tax line. */
  bp: number;
  /** Prices already include the tax (it is shown, not added). */
  included: boolean;
}

/** A discount on one sale: a percentage (basis points, 1000 = 10%) or a fixed amount (minor units). */
export type Discount = { kind: 'pct'; bp: number } | { kind: 'amt'; minor: bigint };

/** Largest percentage discount: 100%. */
export const MAX_DISCOUNT_BP = 10_000;

/** The discount on a subtotal, rounded half up, never more than the subtotal (0 for none or a bad value). */
export function discountOf(subtotal: bigint, d: Discount | null | undefined): bigint {
  if (!d || subtotal <= 0n) return 0n;
  if (d.kind === 'pct') {
    if (!Number.isInteger(d.bp) || d.bp <= 0) return 0n;
    return mulDivRound(subtotal, BigInt(Math.min(d.bp, MAX_DISCOUNT_BP)), 10_000n);
  }
  if (d.minor <= 0n) return 0n;
  return d.minor > subtotal ? subtotal : d.minor;
}

/** "10%" or "$2.00" for a discount. */
export function discountLabel(d: Discount, c: Currency): string {
  if (d.kind === 'pct') {
    const whole = Math.floor(d.bp / 100);
    const frac = String(d.bp % 100).padStart(2, '0').replace(/0+$/, '');
    return (frac ? `${whole}.${frac}` : String(whole)) + '%';
  }
  return moneyText(d.minor, c);
}

export interface CartTotals {
  subtotal: bigint;
  /** Taken off the subtotal before tax and tip (0 = none). */
  discount: bigint;
  /** Tax amount: added on top, or the part of the subtotal that is tax when `included`. */
  tax: bigint;
  taxIncluded: boolean;
  tip: bigint;
  /** What the customer pays. */
  total: bigint;
}

/** Tax on a subtotal: added = subtotal * rate; included = subtotal - subtotal / (1 + rate). */
export function taxOf(subtotal: bigint, tax: Tax): bigint {
  if (tax.bp <= 0 || subtotal <= 0n) return 0n;
  const bp = BigInt(tax.bp);
  if (!tax.included) return mulDivRound(subtotal, bp, 10_000n);
  return subtotal - mulDivRound(subtotal, 10_000n, 10_000n + bp);
}

/** A tip of `percent` (whole percent) of the subtotal before tax, rounded half up. */
export function tipFromPercent(subtotal: bigint, percent: number): bigint {
  if (!Number.isInteger(percent) || percent <= 0 || percent > 100) return 0n;
  return mulDivRound(subtotal, BigInt(percent), 100n);
}

/**
 * Totals of a sale. A discount comes off the subtotal first; tax is worked out on what is left (added, or the
 * part of it that is tax when prices include it); the tip is added last.
 */
export function totalsOf(subtotal: bigint, tax: Tax, tip = 0n, discount: Discount | null = null): CartTotals {
  const off = discountOf(subtotal, discount);
  const net = subtotal - off;
  const tv = taxOf(net, tax);
  const safeTip = tip > 0n ? tip : 0n;
  return { subtotal, discount: off, tax: tv, taxIncluded: tax.included, tip: safeTip, total: net + (tax.included ? 0n : tv) + safeTip };
}

/** Tip choices offered on the customer screen. */
export const TIP_PERCENTS = [10, 15, 20] as const;

/* ---------- quick items: validation ---------- */

export function cleanName(v: string, max = 40): string {
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export const isStock = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= MIN_STOCK && v <= MAX_STOCK;

/** Reads stored items back, dropping anything malformed, at most MAX_ITEMS. */
export function sanitizeItems(raw: unknown): QuickItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QuickItem[] = [];
  const ids = new Set<string>();
  const money = (v: unknown, zeroOk: boolean) => typeof v === 'string' && /^\d{1,18}$/.test(v) && (zeroOk || BigInt(v) > 0n);
  for (const r of raw) {
    if (out.length >= MAX_ITEMS) break;
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || ids.has(o.id)) continue;
    if (typeof o.name !== 'string' || !cleanName(o.name)) continue;
    const ask = o.askPrice === true;
    if (!money(o.price, ask)) continue;
    if (!isCurrency(o.currency)) continue;
    const colour = ITEM_COLOURS.includes(o.colour as ItemColour) ? (o.colour as ItemColour) : '';
    ids.add(o.id);
    const it: QuickItem = { id: o.id, name: cleanName(o.name), price: o.price as string, currency: o.currency, colour };
    if (typeof o.category === 'string' && /^[\w-]{1,40}$/.test(o.category)) it.category = o.category;
    if (typeof o.code === 'string' && cleanName(o.code, 24)) it.code = cleanName(o.code, 24);
    if (Array.isArray(o.variants)) {
      const vs: Variant[] = [];
      for (const v of o.variants.slice(0, 12)) {
        const x = v as Record<string, unknown> | null;
        if (x && typeof x.id === 'string' && /^[\w-]{1,40}$/.test(x.id) && typeof x.name === 'string' && cleanName(x.name, 24) && money(x.price, false) && !vs.some((y) => y.id === x.id)) {
          const v: Variant = { id: x.id, name: cleanName(x.name, 24), price: x.price as string };
          if (isStock(x.stock)) v.stock = x.stock;
          vs.push(v);
        }
      }
      if (vs.length) it.variants = vs;
    }
    if (ask) it.askPrice = true;
    if (o.favourite === true) it.favourite = true;
    if (o.hidden === true) it.hidden = true;
    if (o.sample === true) it.sample = true;
    if (isTime(o.soldOut)) it.soldOut = o.soldOut;
    if (isTime(o.outAt)) it.outAt = o.outAt;
    if (isStock(o.stock)) it.stock = o.stock;
    if (Array.isArray(o.groups)) {
      const g = [...new Set(o.groups.filter((x): x is string => typeof x === 'string' && /^[\w-]{1,40}$/.test(x)))].slice(0, 8);
      if (g.length) it.groups = g;
    }
    if (o.photo === true) it.photo = true;
    out.push(it);
  }
  return out;
}

/** The demo's quick items (a small cafe), in US dollars. */
export const DEMO_ITEMS: QuickItem[] = [
  { id: 'd1', name: 'Espresso', price: '300', currency: 'USD', colour: 'yellow' }, // i18n-ignore (demo data)
  { id: 'd2', name: 'Flat white', price: '450', currency: 'USD', colour: 'yellow' }, // i18n-ignore (demo data)
  { id: 'd3', name: 'Tea', price: '325', currency: 'USD', colour: 'green' }, // i18n-ignore (demo data)
  { id: 'd4', name: 'Croissant', price: '375', currency: 'USD', colour: 'red' }, // i18n-ignore (demo data)
  { id: 'd5', name: 'Muffin', price: '350', currency: 'USD', colour: 'red' }, // i18n-ignore (demo data)
  { id: 'd6', name: 'Sandwich', price: '895', currency: 'USD', colour: 'blue' }, // i18n-ignore (demo data)
  { id: 'd7', name: 'Orange juice', price: '400', currency: 'USD', colour: 'purple' }, // i18n-ignore (demo data)
  { id: 'd8', name: 'Cookie', price: '225', currency: 'USD', colour: 'grey' }, // i18n-ignore (demo data)
];

/**
 * A cart with the lines of an earlier sale ("Repeat"): lines that match a current item (same name and currency)
 * become that item at today's price, so tapping it again adds to them; the rest come back as they were sold.
 * Null when the sale was in another currency than `currency` or had no lines.
 */
export function repeatCart(lines: readonly { name: string; qty: number; unit: string; opts?: LineOption[] }[] | undefined, saleCurrency: Currency, items: readonly QuickItem[], currency: Currency): Cart | null {
  if (!lines || lines.length === 0 || saleCurrency !== currency) return null;
  let cart = emptyCart(currency);
  for (const l of lines.slice(0, MAX_LINES)) {
    // Lines with options come back as they were sold (at that price, with the same options).
    const it = l.opts?.length ? undefined : items.find((i) => i.name === l.name && i.currency === currency);
    const qty = Math.max(1, Math.min(MAX_QTY, Math.floor(l.qty)));
    if (it) {
      cart = addItem(cart, it);
      const line = cart.lines.find((x) => x.itemId === it.id);
      if (line) cart = setQty(cart, line.key, line.qty - 1 + qty);
    } else if (/^\d{1,18}$/.test(l.unit) && BigInt(l.unit) > 0n) {
      cart = addCustom(cart, BigInt(l.unit), cleanName(l.name) || t('till.amount2'));
      const last = cart.lines[cart.lines.length - 1];
      if (last && l.opts?.length) cart = { ...cart, lines: cart.lines.map((x) => (x === last ? { ...x, opts: l.opts?.map((o) => ({ name: o.name, price: o.price })) } : x)) };
      if (last) cart = setQty(cart, last.key, qty);
    }
  }
  return cart.lines.length ? cart : null;
}

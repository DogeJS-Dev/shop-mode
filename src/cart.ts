/**
 * Quick items and the running cart. Every amount is an integer in the minor unit of the cart's currency:
 * cents for fiat, koinu for DOGE. Percentages are basis points (1% = 100). Rounding is half up, in integers.
 */
import { formatDogeText, formatFiat, isCurrency, isFiat, parseScaled, type Currency } from './money.js';

export const MAX_ITEMS = 24;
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
}

export interface CartLine {
  /** Unique within the cart. */
  key: string;
  /** Set for lines that came from a quick item (tapping it again adds to the quantity). */
  itemId?: string;
  name: string;
  /** Price of one, minor units. */
  unit: bigint;
  qty: number;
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
  const t = text.trim().replace(',', '.');
  const two = parseScaled(t, 2);
  if (two === null || two <= 0n) return null;
  const v = parseScaled(t, decimalsOf(c));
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

/** Adds one of a quick item (or one more, when it is already in the cart). Items in another currency are refused. */
export function addItem(cart: Cart, item: QuickItem): Cart {
  if (item.currency !== cart.currency) return cart;
  const i = cart.lines.findIndex((l) => l.itemId === item.id);
  if (i >= 0) {
    const l = cart.lines[i] as CartLine;
    if (l.qty >= MAX_QTY) return cart;
    const lines = cart.lines.slice();
    lines[i] = { ...l, qty: l.qty + 1 };
    return { ...cart, lines };
  }
  if (cart.lines.length >= MAX_LINES) return cart;
  return { ...cart, lines: [...cart.lines, { key: newKey(), itemId: item.id, name: item.name, unit: BigInt(item.price), qty: 1 }] };
}

/** Adds a typed amount as its own line. */
export function addCustom(cart: Cart, unit: bigint, name = 'Amount'): Cart {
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
  let t = 0n;
  for (const l of lines) t += lineTotal(l);
  return t;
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

export interface CartTotals {
  subtotal: bigint;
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

export function totalsOf(subtotal: bigint, tax: Tax, tip = 0n): CartTotals {
  const t = taxOf(subtotal, tax);
  const safeTip = tip > 0n ? tip : 0n;
  return { subtotal, tax: t, taxIncluded: tax.included, tip: safeTip, total: subtotal + (tax.included ? 0n : t) + safeTip };
}

/** Tip choices offered on the customer screen. */
export const TIP_PERCENTS = [10, 15, 20] as const;

/* ---------- quick items: validation ---------- */

export function cleanName(v: string, max = 40): string {
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Reads stored items back, dropping anything malformed, at most MAX_ITEMS. */
export function sanitizeItems(raw: unknown): QuickItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QuickItem[] = [];
  const ids = new Set<string>();
  for (const r of raw) {
    if (out.length >= MAX_ITEMS) break;
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || ids.has(o.id)) continue;
    if (typeof o.name !== 'string' || !cleanName(o.name)) continue;
    if (typeof o.price !== 'string' || !/^\d{1,18}$/.test(o.price) || BigInt(o.price) <= 0n) continue;
    if (!isCurrency(o.currency)) continue;
    const colour = ITEM_COLOURS.includes(o.colour as ItemColour) ? (o.colour as ItemColour) : '';
    ids.add(o.id);
    out.push({ id: o.id, name: cleanName(o.name), price: o.price, currency: o.currency, colour });
  }
  return out;
}

/** The demo's quick items (a small cafe), in US dollars. */
export const DEMO_ITEMS: QuickItem[] = [
  { id: 'd1', name: 'Espresso', price: '300', currency: 'USD', colour: 'yellow' },
  { id: 'd2', name: 'Flat white', price: '450', currency: 'USD', colour: 'yellow' },
  { id: 'd3', name: 'Tea', price: '325', currency: 'USD', colour: 'green' },
  { id: 'd4', name: 'Croissant', price: '375', currency: 'USD', colour: 'red' },
  { id: 'd5', name: 'Muffin', price: '350', currency: 'USD', colour: 'red' },
  { id: 'd6', name: 'Sandwich', price: '895', currency: 'USD', colour: 'blue' },
  { id: 'd7', name: 'Orange juice', price: '400', currency: 'USD', colour: 'purple' },
  { id: 'd8', name: 'Cookie', price: '225', currency: 'USD', colour: 'grey' },
];

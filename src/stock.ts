/**
 * Sold out and simple stock (0.8).
 *
 * "Sold out today" works on any item with one tap (press and hold the tile, or Edit): the tile turns grey with a
 * label and cannot be added; it counts only on the day it was set, so it ends by itself at midnight, and Close
 * the day ends it at once. Stock counts are off until the owner turns them on (Settings > Selling): an item, or
 * each of its sizes, can then have a count that goes down when a sale is made (and back up when that sale is
 * cancelled), says "3 left" from the low level down, and stops the item at 0 unless overselling is allowed.
 */
import type { CartLine, QuickItem, Variant } from './cart.js';
import { MAX_STOCK, MIN_STOCK } from './cart.js';
import { startOfDay } from './sale.js';

export interface StockRules {
  /** Stock counts are on. */
  on: boolean;
  /** "Only n left" from this many down. */
  low: number;
  /** Items at 0 can still be sold. */
  oversell: boolean;
}

/** Marked sold out today (by hand). */
export function soldOutToday(it: Pick<QuickItem, 'soldOut'>, now: number): boolean {
  return it.soldOut !== undefined && it.soldOut === startOfDay(now);
}

/** The count that applies to a tap: the size's own count, else the item's (undefined = not counted). */
export function countOf(it: QuickItem, v?: Variant | null): number | undefined {
  if (v && v.stock !== undefined) return v.stock;
  return it.stock;
}

/** Counted sizes, or the item itself: every count is at 0 or less. */
function allCountsGone(it: QuickItem): boolean {
  const vs = it.variants ?? [];
  if (vs.length && vs.some((v) => v.stock !== undefined)) return vs.every((v) => (v.stock ?? it.stock ?? 1) <= 0);
  return it.stock !== undefined && it.stock <= 0;
}

export type TileStock = { kind: 'out'; label: 'today' | 'none' } | { kind: 'low'; left: number } | { kind: 'ok' };

/** What a tile shows: sold out (today, or nothing left), a few left, or nothing. */
export function tileStock(it: QuickItem, now: number, r: StockRules): TileStock {
  if (soldOutToday(it, now)) return { kind: 'out', label: 'today' };
  if (!r.on) return { kind: 'ok' };
  if (allCountsGone(it)) return r.oversell ? { kind: 'low', left: Math.min(0, it.stock ?? 0) } : { kind: 'out', label: 'none' };
  const vs = it.variants ?? [];
  const counts = vs.length && vs.some((v) => v.stock !== undefined) ? vs.map((v) => v.stock ?? it.stock).filter((x): x is number => x !== undefined) : it.stock !== undefined ? [it.stock] : [];
  if (!counts.length) return { kind: 'ok' };
  const left = counts.reduce((a, b) => a + Math.max(0, b), 0);
  return left <= r.low ? { kind: 'low', left } : { kind: 'ok' };
}

/** How many of this item (and size) are in the cart already. */
export function inCart(lines: readonly CartLine[], ref: string): number {
  return lines.filter((l) => l.ref === ref).reduce((a, l) => a + l.qty, 0);
}

export type AddCheck = { ok: true; left?: number } | { ok: false; why: 'soldout' | 'none' | 'only'; left: number };

/** Whether one more can be added to the sale now. `left` is what remains after it (when counted). */
export function canAdd(it: QuickItem, v: Variant | null | undefined, lines: readonly CartLine[], now: number, r: StockRules): AddCheck {
  if (soldOutToday(it, now)) return { ok: false, why: 'soldout', left: 0 };
  if (!r.on) return { ok: true };
  const c = countOf(it, v);
  if (c === undefined) return { ok: true };
  const ref = v ? it.id + ':' + v.id : it.id;
  // A count kept on the item (not on its sizes) is shared by all of them.
  const used = v && v.stock === undefined ? lines.filter((l) => l.ref === it.id || l.ref?.startsWith(it.id + ':')).reduce((a, l) => a + l.qty, 0) : inCart(lines, ref);
  const left = c - used - 1;
  if (left >= 0 || r.oversell) return { ok: true, left };
  // "none": nothing left at all; "only": the sale already holds all there is (left = how many that is).
  return used > 0 ? { ok: false, why: 'only', left: Math.max(0, c) } : { ok: false, why: 'none', left: 0 };
}

/**
 * The catalogue after a sale of `lines` (sign -1) or after that sale was cancelled (+1): counted items and sizes
 * go down or up; an item that reaches 0 gets `outAt` (for "What ran out"). Lines without a ref (typed amounts,
 * sales from before 0.8) change nothing. Returns the same array when nothing is counted.
 */
export function applyStock(items: readonly QuickItem[], lines: readonly { ref?: string; qty: number }[], sign: -1 | 1, now: number): QuickItem[] {
  const delta = new Map<string, number>();
  for (const l of lines) if (l.ref) delta.set(l.ref, (delta.get(l.ref) ?? 0) + l.qty * sign);
  if (!delta.size) return items as QuickItem[];
  let changed = false;
  const clamp = (n: number) => Math.max(MIN_STOCK, Math.min(MAX_STOCK, n));
  const out = items.map((it) => {
    let next = it;
    for (const [ref, d] of delta) {
      const [id, vid] = ref.split(':');
      if (id !== it.id) continue;
      const v = vid ? next.variants?.find((x) => x.id === vid) : undefined;
      if (v && v.stock !== undefined) {
        next = { ...next, variants: (next.variants ?? []).map((x) => (x.id === vid ? { ...x, stock: clamp((x.stock as number) + d) } : x)) };
        changed = true;
      } else if (next.stock !== undefined) {
        next = { ...next, stock: clamp(next.stock + d) };
        changed = true;
      }
    }
    if (next !== it && sign < 0 && allCountsGone(next) && !allCountsGone(it)) next = { ...next, outAt: now };
    return next;
  });
  return changed ? out : (items as QuickItem[]);
}

/** Sets or clears "Sold out today" (setting it also notes the time for "What ran out"). */
export function setSoldOut(it: QuickItem, on: boolean, now: number): QuickItem {
  if (on) return { ...it, soldOut: startOfDay(now), outAt: now };
  const { soldOut: _s, ...rest } = it;
  return rest;
}

/** Close the day: every "Sold out today" ends (stock counts stay). */
export function endSoldOut(items: readonly QuickItem[]): QuickItem[] {
  return items.some((i) => i.soldOut !== undefined) ? items.map((i) => (i.soldOut !== undefined ? (({ soldOut: _s, ...r }) => r)(i) : i)) : (items as QuickItem[]);
}

/** Names of the items that ran out during [from, to): "What ran out" on the day report. */
export function ranOut(items: readonly QuickItem[], from: number, to: number): string[] {
  return items.filter((i) => i.outAt !== undefined && i.outAt >= from && i.outAt < to).sort((a, b) => (a.outAt as number) - (b.outAt as number)).map((i) => i.name);
}

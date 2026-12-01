/**
 * The catalogue (0.6): categories (name, colour, order) and items (cart.ts QuickItem with category, short code,
 * variants, open price, favourite, hidden; the array order is the sort order). What the till shows on each tab,
 * search, bulk changes, and the CSV file for people with many products.
 *
 * CSV columns (header row required, any order, extra columns ignored):
 *   name        required, up to 40 characters
 *   price       in the shop's currency, such as 3.50 (may be empty or 0 when ask_price is yes)
 *   category    a category name; new names become new categories
 *   colour      plain, yellow, green, blue, red, purple or grey (default plain)
 *   code        optional short code or barcode, up to 24 characters
 *   variants    optional sizes with their own prices: Small=3.00|Large=4.50
 *   ask_price   yes/no: the till asks for the price each time
 *   favourite   yes/no: on the Favourites tab
 *   hidden      yes/no: kept, not shown on the till
 *   options     0.8: option groups by name, such as Milk|Extras (groups the catalogue does not have are skipped)
 *   stock       0.8: a stock count (empty = not counted)
 * On import a row updates the item with the same code (or, without a code, the same name); otherwise it is added.
 */
import { cleanName, ITEM_COLOURS, MAX_ITEMS, newKey, parsePrice, type ItemColour, type QuickItem, type Variant } from './cart.js';
import { formatScaled, type Currency } from './money.js';
import { decimalsOf } from './cart.js';
import { t } from './i18n.js';
import type { OptionGroup } from './options.js';

export const MAX_CATEGORIES = 40;

export interface Category {
  id: string;
  name: string;
  colour: ItemColour;
  /** 0.7: added by a starter catalogue. */
  sample?: boolean;
}

export interface Catalogue {
  categories: Category[];
  items: QuickItem[];
  /** 0.8: option groups shared by items. */
  groups?: OptionGroup[];
}

export function sanitizeCategories(raw: unknown): Category[] {
  if (!Array.isArray(raw)) return [];
  const out: Category[] = [];
  for (const r of raw) {
    if (out.length >= MAX_CATEGORIES) break;
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || out.some((c) => c.id === o.id)) continue;
    if (typeof o.name !== 'string' || !cleanName(o.name, 24)) continue;
    out.push({ id: o.id, name: cleanName(o.name, 24), colour: ITEM_COLOURS.includes(o.colour as ItemColour) ? (o.colour as ItemColour) : '', ...(o.sample === true ? { sample: true } : {}) });
  }
  return out;
}

/** Items whose category is gone fall back to none ("Other"). */
export function tidyCatalogue(c: Catalogue): Catalogue {
  const ids = new Set(c.categories.map((x) => x.id));
  return { categories: c.categories, items: c.items.map((i) => (i.category && !ids.has(i.category) ? (({ category: _c, ...rest }) => rest)(i) : i)) };
}

export const TAB_FAV = '*fav';
export const TAB_ALL = '*all';
export const TAB_OTHER = '*other';

export interface Tab {
  id: string;
  label: string;
  colour: ItemColour;
  count: number;
}

/**
 * The tabs above the items on the till: Favourites first (when any item is a favourite), then each category with
 * something to sell, "Other" for items without a category, and "All". No categories and no favourites: no tabs.
 */
export function tillTabs(c: Catalogue, unit: Currency): Tab[] {
  const sell = c.items.filter((i) => !i.hidden && i.currency === unit);
  const favs = sell.filter((i) => i.favourite).length;
  const tabs: Tab[] = [];
  if (favs) tabs.push({ id: TAB_FAV, label: t('cat.favourites'), colour: '', count: favs });
  for (const cat of c.categories) {
    const n = sell.filter((i) => i.category === cat.id).length;
    if (n) tabs.push({ id: cat.id, label: cat.name, colour: cat.colour, count: n });
  }
  const known = new Set(c.categories.map((x) => x.id));
  const other = sell.filter((i) => !i.category || !known.has(i.category)).length;
  if (tabs.length === 0) return [];
  if (other && tabs.some((x) => x.id !== TAB_FAV)) tabs.push({ id: TAB_OTHER, label: t('cat.other'), colour: '', count: other });
  tabs.push({ id: TAB_ALL, label: t('cat.all'), colour: '', count: sell.length });
  return tabs;
}

/** The items of one tab, in catalogue order. */
export function itemsOfTab(c: Catalogue, unit: Currency, tab: string): QuickItem[] {
  const sell = c.items.filter((i) => !i.hidden && i.currency === unit);
  if (tab === TAB_ALL || !tab) return sell;
  if (tab === TAB_FAV) return sell.filter((i) => i.favourite);
  const known = new Set(c.categories.map((x) => x.id));
  if (tab === TAB_OTHER) return sell.filter((i) => !i.category || !known.has(i.category));
  return sell.filter((i) => i.category === tab);
}

/** Search by name, variant name or code: a code typed exactly comes first. */
export function searchItems(items: readonly QuickItem[], q: string): QuickItem[] {
  const s = q.trim().toLowerCase();
  if (!s) return items.slice();
  const words = s.split(/\s+/);
  const exact = items.filter((i) => i.code && i.code.toLowerCase() === s);
  const hits = items.filter((i) => {
    const hay = [i.name, i.code ?? '', ...(i.variants ?? []).map((v) => v.name)].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  return [...exact, ...hits.filter((i) => !exact.includes(i))];
}

/** Moves an item one place earlier or later within the items that share its tab (`peers`), in the full list. */
export function moveItem(list: readonly QuickItem[], id: string, d: -1 | 1, peers?: readonly QuickItem[]): QuickItem[] {
  const order = (peers ?? list).map((i) => i.id);
  const k = order.indexOf(id);
  const other = order[k + d];
  if (k < 0 || other === undefined) return list.slice();
  const out = list.slice();
  const a = out.findIndex((i) => i.id === id);
  const b = out.findIndex((i) => i.id === other);
  [out[a], out[b]] = [out[b] as QuickItem, out[a] as QuickItem];
  return out;
}

/**
 * 0.8 (drag to reorder): moves an item so it lands at position `to` among `peers` (the items shown together: a
 * tab, a category, a search), keeping every other item where it was in the full list.
 */
export function reorderItem(list: readonly QuickItem[], id: string, to: number, peers?: readonly QuickItem[]): QuickItem[] {
  const order = (peers ?? list).map((i) => i.id);
  const from = order.indexOf(id);
  if (from < 0) return list.slice();
  const target = Math.max(0, Math.min(order.length - 1, to));
  if (target === from) return list.slice();
  const moved = reorderList(order, from, target);
  // The peers keep the slots they had in the full list; only their order among themselves changes.
  const slots = list.map((x, i) => (order.includes(x.id) ? i : -1)).filter((i) => i >= 0);
  const byId = new Map(list.map((x) => [x.id, x]));
  const out = list.slice();
  slots.forEach((slot, k) => (out[slot] = byId.get(moved[k] as string) as QuickItem));
  return out;
}
/** A list with the entry at `from` moved to `to`. */
export function reorderList<T>(list: readonly T[], from: number, to: number): T[] {
  const out = list.slice();
  if (from < 0 || from >= out.length) return out;
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x as T);
  return out;
}

/** A copy of an item, named "… (copy)", placed right after it. */
export function duplicateItem(list: readonly QuickItem[], id: string): QuickItem[] {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || list.length >= MAX_ITEMS) return list.slice();
  const src = list[i] as QuickItem;
  const { code: _code, ...rest } = src;
  const copy: QuickItem = { ...rest, id: newKey('i'), name: cleanName(t('cat.copyName', { name: src.name })), ...(src.variants ? { variants: src.variants.map((v) => ({ ...v, id: newKey('v') })) } : {}) };
  const out = list.slice();
  out.splice(i + 1, 0, copy);
  return out;
}

/**
 * Prices changed by a percentage (basis points, -5000 to +10000), rounded half up to the smallest step of the
 * currency (a cent; whole hundredths of a DOGE for DOGE prices). Variants change too. Open-price items keep 0.
 */
export function changePrices(list: readonly QuickItem[], ids: ReadonlySet<string>, bp: number): QuickItem[] {
  if (!Number.isInteger(bp) || bp < -5000 || bp > 10000) return list.slice();
  const f = (price: string, c: Currency): string => {
    const p = BigInt(price);
    if (p <= 0n) return price;
    const step = c === 'DOGE' ? 1_000_000n : 1n;
    const v = (p * BigInt(10000 + bp) * 2n + 10000n) / 20000n;
    const r = ((v + step / 2n) / step) * step;
    return (r > 0n ? r : step).toString();
  };
  return list.map((i) => (ids.has(i.id) ? { ...i, price: f(i.price, i.currency), ...(i.variants ? { variants: i.variants.map((v) => ({ ...v, price: f(v.price, i.currency) })) } : {}) } : i));
}

/** "+10" / "-5.5" / "12,5" typed as a percentage -> basis points, or null. */
export function parsePercentChange(text: string): number | null {
  const m = /^\s*([+-]?)(\d{1,3})(?:[.,](\d{1,2}))?\s*%?\s*$/.exec(text);
  if (!m) return null;
  const bp = (Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'))) * (m[1] === '-' ? -1 : 1);
  return bp >= -5000 && bp <= 10000 && bp !== 0 ? bp : null;
}

/* ---------------- CSV ---------------- */

export const CSV_COLUMNS = ['name', 'price', 'category', 'colour', 'code', 'variants', 'ask_price', 'favourite', 'hidden', 'options', 'stock'] as const;

function csvCell(v: string): string {
  // Cells that a spreadsheet would run as a formula start with a quote mark (CSV injection).
  const safe = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

export function catalogueToCsv(c: Catalogue): string {
  const cat = new Map(c.categories.map((x) => [x.id, x.name]));
  const grp = new Map((c.groups ?? []).map((x) => [x.id, x.name]));
  const price = (p: string, cur: Currency) => formatScaled(BigInt(p), decimalsOf(cur), 2);
  const rows = [CSV_COLUMNS.join(',')];
  for (const i of c.items) {
    rows.push([
      i.name,
      i.askPrice && BigInt(i.price) === 0n ? '' : price(i.price, i.currency),
      (i.category && cat.get(i.category)) || '',
      i.colour || 'plain',
      i.code ?? '',
      (i.variants ?? []).map((v) => `${v.name}=${price(v.price, i.currency)}`).join('|'),
      i.askPrice ? 'yes' : 'no',
      i.favourite ? 'yes' : 'no',
      i.hidden ? 'yes' : 'no',
      (i.groups ?? []).map((g) => grp.get(g)).filter(Boolean).join('|'),
      i.stock === undefined ? '' : String(i.stock),
    ].map(csvCell).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

/** Splits CSV text into rows of cells (RFC 4180: quotes, doubled quotes, commas and line breaks in quotes; ; or tab as separator when the header uses it). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = !first.includes(',') && first.includes(';') ? ';' : !first.includes(',') && first.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface ImportPlan {
  /** The catalogue after the import. */
  result: Catalogue;
  added: number;
  updated: number;
  newCategories: number;
  /** Rows that were not used, with the reason (1-based line numbers, the header is line 1). */
  skipped: { line: number; reason: string }[];
}

const yes = (v: string | undefined) => /^(y|yes|true|1|x|ja|oui|si|sí)$/i.test((v ?? '').trim());

/**
 * Reads a catalogue CSV into a plan (nothing is saved until the person confirms). `replace`: the file becomes the
 * whole catalogue; otherwise rows update matching items (same code, or same name without a code) and add the rest.
 */
export function importCsv(text: string, current: Catalogue, currency: Currency, replace = false): ImportPlan | { error: string } {
  const rows = parseCsv(text);
  if (rows.length === 0) return { error: t('cat.csvEmpty') };
  const head = (rows[0] as string[]).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const col = (name: string) => head.indexOf(name === 'colour' && !head.includes('colour') ? 'color' : name);
  if (col('name') < 0) return { error: t('cat.csvNoName') };
  const categories: Category[] = replace ? [] : current.categories.map((c) => ({ ...c }));
  let items: QuickItem[] = replace ? [] : current.items.map((i) => ({ ...i }));
  const groups = current.groups ?? [];
  const plan: ImportPlan = { result: { categories, items, groups }, added: 0, updated: 0, newCategories: 0, skipped: [] };
  const catByName = (name: string): string | undefined => {
    const n = cleanName(name, 24);
    if (!n) return undefined;
    const hit = categories.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (hit) return hit.id;
    if (categories.length >= MAX_CATEGORIES) return undefined;
    const c: Category = { id: newKey('c'), name: n, colour: '' };
    categories.push(c);
    plan.newCategories++;
    return c.id;
  };
  const unq = (v: string) => (v.startsWith("'") && /^'[=+\-@]/.test(v) ? v.slice(1) : v);
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r] as string[];
    const get = (name: string) => {
      const i = col(name);
      return i >= 0 ? unq((cells[i] ?? '').trim()) : '';
    };
    const line = r + 1;
    const name = cleanName(get('name'));
    if (!name) {
      plan.skipped.push({ line, reason: t('cat.csvNoNameRow') });
      continue;
    }
    const ask = yes(get('ask_price'));
    const priceText = get('price');
    const price = priceText === '' || /^0+([.,]0*)?$/.test(priceText) ? (ask ? 0n : null) : parsePrice(priceText.replace(/[^\d.,]/g, ''), currency);
    const variants: Variant[] = [];
    let bad = '';
    for (const part of get('variants').split('|').map((x) => x.trim()).filter(Boolean)) {
      const [vn = '', vp = ''] = part.split('=');
      const p = parsePrice(vp.trim().replace(/[^\d.,]/g, ''), currency);
      if (!cleanName(vn, 24) || p === null) {
        bad = t('cat.csvBadVariant', { v: part });
        break;
      }
      variants.push({ id: newKey('v'), name: cleanName(vn, 24), price: p.toString() });
    }
    if (bad) {
      plan.skipped.push({ line, reason: bad });
      continue;
    }
    const basePrice = price ?? (variants[0] ? BigInt(variants[0].price) : null);
    if (basePrice === null) {
      plan.skipped.push({ line, reason: t('cat.csvNoPrice') });
      continue;
    }
    const colourText = get('colour').toLowerCase();
    const colour = (ITEM_COLOURS as readonly string[]).includes(colourText) ? (colourText as ItemColour) : colourText === 'gray' ? 'grey' : '';
    const code = cleanName(get('code'), 24);
    const catName = get('category');
    const category = catName ? catByName(catName) : undefined;
    const gids = get('options').split('|').map((x) => x.trim().toLowerCase()).filter(Boolean).map((n) => groups.find((g) => g.name.toLowerCase() === n)?.id).filter((x): x is string => !!x);
    const stockText = get('stock');
    const stock = /^-?\d{1,5}$/.test(stockText) ? Number(stockText) : undefined;
    const fields: QuickItem = {
      id: newKey('i'),
      name,
      price: basePrice.toString(),
      currency,
      colour,
      ...(category ? { category } : {}),
      ...(code ? { code } : {}),
      ...(variants.length ? { variants: variants.slice(0, 12) } : {}),
      ...(ask ? { askPrice: true } : {}),
      ...(yes(get('favourite')) || yes(get('favorite')) ? { favourite: true } : {}),
      ...(yes(get('hidden')) ? { hidden: true } : {}),
      ...(gids.length ? { groups: [...new Set(gids)] } : {}),
      ...(stock !== undefined ? { stock } : {}),
    };
    const at = items.findIndex((i) => (code ? i.code?.toLowerCase() === code.toLowerCase() : !i.code && i.name.toLowerCase() === name.toLowerCase()));
    if (at >= 0) {
      const old = items[at] as QuickItem;
      fields.id = old.id;
      // What a CSV cannot say stays as it was (a photo, sold out today); columns the file lacks keep their value.
      if (old.photo) fields.photo = true;
      if (old.soldOut) fields.soldOut = old.soldOut;
      if (old.outAt) fields.outAt = old.outAt;
      if (col('options') < 0 && old.groups) fields.groups = old.groups;
      if (col('stock') < 0 && old.stock !== undefined) fields.stock = old.stock;
      items[at] = fields;
      plan.updated++;
    } else {
      if (items.length >= MAX_ITEMS) {
        plan.skipped.push({ line, reason: t('cat.csvFull', { n: MAX_ITEMS }) });
        continue;
      }
      items.push(fields);
      plan.added++;
    }
  }
  items = items.slice(0, MAX_ITEMS);
  plan.result = { categories, items, groups };
  return plan;
}

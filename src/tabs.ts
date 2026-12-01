/**
 * Open tabs and parked sales (0.8, off until "Tables and tabs" is turned on in Settings). A sale being built can
 * be parked under a name or a table number; the till is then free for the next customer. Open tabs are listed
 * with their totals and how long they have been open; one tap brings a tab back to the till. Two tabs can be
 * merged; part of a tab can be paid on its own (split by items). Tabs are kept in the shop's database (and in
 * localStorage without one), so they survive a reload, and they are in backups.
 */
import { MAX_LINES, MAX_QTY, cleanName, isOpts, newKey, subtotalOf, type CartLine } from './cart.js';
import { isCurrency, type Currency } from './money.js';

export const MAX_TABS = 60;

/** A line as kept on a tab (amounts as decimal strings). */
export interface TabLine {
  key: string;
  itemId?: string;
  ref?: string;
  name: string;
  unit: string;
  qty: number;
  opts?: { name: string; price: string }[];
}

export interface OpenTab {
  id: string;
  /** "Table 4", "Sam", "Window". */
  name: string;
  currency: Currency;
  lines: TabLine[];
  note: string;
  /** Who parked it (staff names on). */
  staff?: string;
  createdAt: number;
  updatedAt: number;
}

export function toTabLines(lines: readonly CartLine[]): TabLine[] {
  return lines.map((l) => ({ key: l.key, ...(l.itemId ? { itemId: l.itemId } : {}), ...(l.ref ? { ref: l.ref } : {}), name: l.name, unit: l.unit.toString(), qty: l.qty, ...(l.opts?.length ? { opts: l.opts } : {}) }));
}
export function toCartLines(lines: readonly TabLine[]): CartLine[] {
  return lines.map((l) => ({ key: l.key, ...(l.itemId ? { itemId: l.itemId } : {}), ...(l.ref ? { ref: l.ref } : {}), name: l.name, unit: BigInt(l.unit), qty: l.qty, ...(l.opts?.length ? { opts: l.opts } : {}) }));
}

export function tabTotal(tab: Pick<OpenTab, 'lines'>): bigint {
  return subtotalOf(tab.lines.map((l) => ({ unit: BigInt(l.unit), qty: l.qty })));
}
export function tabCount(tab: Pick<OpenTab, 'lines'>): number {
  return tab.lines.reduce((a, l) => a + l.qty, 0);
}

function isTabLine(v: unknown): v is TabLine {
  const o = v as Record<string, unknown> | null;
  return !!o && typeof o.key === 'string' && o.key.length <= 40 && typeof o.name === 'string' && o.name.length <= 60 && typeof o.unit === 'string' && /^\d{1,18}$/.test(o.unit) && BigInt(o.unit) > 0n &&
    typeof o.qty === 'number' && Number.isInteger(o.qty) && o.qty >= 1 && o.qty <= MAX_QTY &&
    (o.itemId === undefined || (typeof o.itemId === 'string' && o.itemId.length <= 200)) && (o.ref === undefined || (typeof o.ref === 'string' && o.ref.length <= 90)) && (o.opts === undefined || isOpts(o.opts));
}

/** Reads stored tabs back, dropping anything malformed, at most MAX_TABS, oldest first. */
export function sanitizeTabs(raw: unknown): OpenTab[] {
  if (!Array.isArray(raw)) return [];
  const out: OpenTab[] = [];
  for (const r of raw) {
    if (out.length >= MAX_TABS) break;
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || out.some((x) => x.id === o.id)) continue;
    if (typeof o.name !== 'string' || !cleanName(o.name, 40) || !isCurrency(o.currency)) continue;
    if (!Array.isArray(o.lines) || !o.lines.length || o.lines.length > MAX_LINES || !o.lines.every(isTabLine)) continue;
    if (typeof o.createdAt !== 'number' || !Number.isFinite(o.createdAt) || typeof o.updatedAt !== 'number' || !Number.isFinite(o.updatedAt)) continue;
    const tab: OpenTab = { id: o.id, name: cleanName(o.name, 40), currency: o.currency, lines: (o.lines as TabLine[]).map((l) => ({ ...l })), note: typeof o.note === 'string' ? o.note.slice(0, 120) : '', createdAt: o.createdAt, updatedAt: o.updatedAt };
    if (typeof o.staff === 'string' && o.staff.length <= 40) tab.staff = o.staff;
    out.push(tab);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Parks lines under a name: a new tab, or (same id) the tab updated. Lines with the same item add up. */
export function park(tabs: readonly OpenTab[], p: { id?: string; name: string; currency: Currency; lines: readonly CartLine[]; note: string; staff?: string; now: number }): OpenTab[] {
  const name = cleanName(p.name, 40);
  if (!name || !p.lines.length) return tabs.slice();
  const old = p.id ? tabs.find((x) => x.id === p.id) : undefined;
  const tab: OpenTab = { id: old?.id ?? newKey('t'), name, currency: p.currency, lines: toTabLines(p.lines), note: p.note.slice(0, 120), createdAt: old?.createdAt ?? p.now, updatedAt: p.now, ...(p.staff ? { staff: p.staff } : old?.staff ? { staff: old.staff } : {}) };
  if (old) return tabs.map((x) => (x.id === old.id ? tab : x));
  if (tabs.length >= MAX_TABS) return tabs.slice();
  return [...tabs, tab];
}

/** Lines of `b` added to `a` (same item and options: quantities add up). */
export function joinLines(a: readonly TabLine[], b: readonly TabLine[]): TabLine[] {
  const out = a.map((l) => ({ ...l }));
  for (const l of b) {
    const same = l.itemId ? out.find((x) => x.itemId === l.itemId && x.unit === l.unit && x.name === l.name) : undefined;
    if (same) same.qty = Math.min(MAX_QTY, same.qty + l.qty);
    else if (out.length < MAX_LINES) out.push({ ...l, key: newKey() });
  }
  return out;
}

/** Tab `from` merged into tab `into` (same currency): one tab with both lists, named as `into`. */
export function mergeTabs(tabs: readonly OpenTab[], from: string, into: string, now: number): OpenTab[] {
  const a = tabs.find((x) => x.id === into);
  const b = tabs.find((x) => x.id === from);
  if (!a || !b || a === b || a.currency !== b.currency) return tabs.slice();
  const merged: OpenTab = { ...a, lines: joinLines(a.lines, b.lines), note: [a.note, b.note].filter(Boolean).join(' · ').slice(0, 120), createdAt: Math.min(a.createdAt, b.createdAt), updatedAt: now };
  return tabs.filter((x) => x.id !== from).map((x) => (x.id === into ? merged : x));
}

/**
 * Split by items: `take` (line key -> how many) leaves the tab to be paid now. Returns the lines to pay and the
 * tab with what is left (removed when nothing is left).
 */
export function splitTab(tabs: readonly OpenTab[], id: string, take: ReadonlyMap<string, number>, now: number): { pay: TabLine[]; tabs: OpenTab[] } {
  const tab = tabs.find((x) => x.id === id);
  if (!tab) return { pay: [], tabs: tabs.slice() };
  const pay: TabLine[] = [];
  const keep: TabLine[] = [];
  for (const l of tab.lines) {
    const n = Math.max(0, Math.min(l.qty, Math.floor(take.get(l.key) ?? 0)));
    if (n > 0) pay.push({ ...l, key: newKey(), qty: n });
    if (l.qty - n > 0) keep.push({ ...l, qty: l.qty - n });
  }
  if (!pay.length) return { pay, tabs: tabs.slice() };
  const rest = keep.length ? tabs.map((x) => (x.id === id ? { ...x, lines: keep, updatedAt: now } : x)) : tabs.filter((x) => x.id !== id);
  return { pay, tabs: rest };
}

/** "12 min", "1 h 5 min": how long a tab has been open. */
export function ageMinutes(tab: Pick<OpenTab, 'createdAt'>, now: number): number {
  return Math.max(0, Math.floor((now - tab.createdAt) / 60_000));
}

/** A name for a sale parked without one ("Sale 14:05"), not the same as an open tab's. */
export function uniqueName(tabs: readonly OpenTab[], base: string): string {
  const names = new Set(tabs.map((x) => x.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let k = 2; k < 100; k++) if (!names.has(`${base} (${k})`.toLowerCase())) return `${base} (${k})`;
  return base;
}

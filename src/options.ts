/**
 * Options (0.8): reusable option groups on items, such as "Milk" (oat +0.50, soy +0.50) or "Extras" (extra shot
 * +1.00). A group is required or optional, and takes one choice or several; many items can share one group.
 * The catalogue keeps the groups (`Catalogue.groups`); an item lists the ids of its groups (`QuickItem.groups`).
 * When such an item is tapped, the chooser asks (see ui-options.ts); the chosen options go on the cart line, the
 * sale line (`SaleLine.opts`), the receipt, the reports and the CSV.
 */
import { cleanName, newKey, type LineOption, type QuickItem } from './cart.js';
import { t } from './i18n.js';

export const MAX_GROUPS = 60;
export const MAX_OPTIONS = 20;

export interface Option {
  id: string;
  name: string;
  /** Price added for one item, minor units of the shop's currency (0 = no charge). */
  price: string;
}

export interface OptionGroup {
  id: string;
  name: string;
  /** One of them must be chosen (otherwise the group can be skipped). */
  required: boolean;
  /** Several can be chosen (otherwise one). */
  multi: boolean;
  options: Option[];
}

/** A choice made in the chooser: the option and the group it belongs to. */
export type OptionPick = LineOption & { id: string; group: string };

export function sanitizeGroups(raw: unknown): OptionGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: OptionGroup[] = [];
  for (const r of raw) {
    if (out.length >= MAX_GROUPS) break;
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || out.some((g) => g.id === o.id)) continue;
    if (typeof o.name !== 'string' || !cleanName(o.name, 24)) continue;
    const opts: Option[] = [];
    for (const x of Array.isArray(o.options) ? o.options : []) {
      const p = x as Record<string, unknown> | null;
      if (opts.length >= MAX_OPTIONS) break;
      if (!p || typeof p.id !== 'string' || !/^[\w-]{1,40}$/.test(p.id) || opts.some((y) => y.id === p.id)) continue;
      if (typeof p.name !== 'string' || !cleanName(p.name, 24) || typeof p.price !== 'string' || !/^\d{1,18}$/.test(p.price)) continue;
      opts.push({ id: p.id, name: cleanName(p.name, 24), price: p.price });
    }
    if (!opts.length) continue;
    out.push({ id: o.id, name: cleanName(o.name, 24), required: o.required === true, multi: o.multi === true, options: opts });
  }
  return out;
}

/** The groups of an item, in its order (groups that no longer exist are skipped). */
export function groupsOf(item: { groups?: string[] }, groups: readonly OptionGroup[]): OptionGroup[] {
  const by = new Map(groups.map((g) => [g.id, g]));
  return (item.groups ?? []).map((id) => by.get(id)).filter((g): g is OptionGroup => !!g);
}

/** Whether the choices are enough to add the item: every required group has one; single groups have at most one. */
export function choiceProblem(groups: readonly OptionGroup[], picks: readonly OptionPick[]): string {
  for (const g of groups) {
    const n = picks.filter((p) => p.group === g.id).length;
    if (g.required && n === 0) return t('opt.chooseOne', { group: g.name });
    if (!g.multi && n > 1) return t('opt.onlyOne', { group: g.name });
  }
  return '';
}

/** Choices in the groups' order (so the same choices always make the same line). */
export function orderPicks(groups: readonly OptionGroup[], picks: readonly OptionPick[]): OptionPick[] {
  const out: OptionPick[] = [];
  for (const g of groups) for (const o of g.options) {
    const p = picks.find((x) => x.group === g.id && x.id === o.id);
    if (p) out.push(p);
  }
  return out;
}

/** The sum the options add to one item. */
export function picksPrice(picks: readonly { price: string }[]): bigint {
  return picks.reduce((a, p) => a + BigInt(p.price), 0n);
}

/** Every group of the item is optional (the chooser can be skipped with one tap on Add). */
export function allOptional(groups: readonly OptionGroup[]): boolean {
  return groups.every((g) => !g.required);
}

/** A new, empty group (for the editor). */
export function newGroup(name = ''): OptionGroup {
  return { id: newKey('g'), name, required: false, multi: false, options: [] };
}

/** Items that use a group (to say "Used by 4 items" and to clean up after a delete). */
export function itemsUsing(items: readonly QuickItem[], gid: string): QuickItem[] {
  return items.filter((i) => i.groups?.includes(gid));
}
/** The items without the group (after it is deleted). */
export function withoutGroup(items: readonly QuickItem[], gid: string): QuickItem[] {
  return items.map((i) => {
    if (!i.groups?.includes(gid)) return i;
    const g = i.groups.filter((x) => x !== gid);
    const { groups: _g, ...rest } = i;
    return g.length ? { ...rest, groups: g } : rest;
  });
}

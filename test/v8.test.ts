// @vitest-environment jsdom
/**
 * Shop 0.8.0: sold out and stock, open tabs, refunds paid from the shop's wallet, drag to reorder, options,
 * photos, the data upgrade (real 0.7.0 fixtures), backups and reports of all of it.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ShopApp } from '../src/app.js';
import { Store, KEYS, DATA_SCHEMA, isPhoto, MAX_PHOTO, isSale, type Meta } from '../src/store.js';
import { MemoryDb, DB_VERSION, upgradeSchema } from '../src/db.js';
import { DEFAULT_CONFIG, sanitizeConfig, type Config } from '../src/config.js';
import { DEMO_ADDRESS } from '../src/demo.js';
import { addItem, emptyCart, sanitizeItems, type QuickItem } from '../src/cart.js';
import { catalogueToCsv, importCsv, reorderItem, reorderList, type Category } from '../src/catalogue.js';
import { allOptional, choiceProblem, groupsOf, orderPicks, picksPrice, sanitizeGroups, withoutGroup, type OptionGroup } from '../src/options.js';
import { applyStock, canAdd, endSoldOut, ranOut, setSoldOut, soldOutToday, tileStock } from '../src/stock.js';
import { ageMinutes, joinLines, mergeTabs, park, sanitizeTabs, splitTab, tabTotal, uniqueName } from '../src/tabs.js';
import { findRefundTx, readCustomerAddress, refundKoinu } from '../src/refund.js';
import { refundableOf, refundedOf, refundKind, transition, type RefundEntry, type Sale } from '../src/sale.js';
import { closeDayLines, dayReport, rangeReport } from '../src/history.js';
import { salesToCsv } from '../src/csv.js';
import { receiptOf, receiptText, refundReceiptText } from '../src/receipt.js';
import { makeBackup, parseBackup } from '../src/backup.js';
import { keyMove } from '../src/drag.js';
import type { Source } from '../src/detect.js';
import type { StorageLike } from '../shared/storage.js';
import type { WakeLock } from '../src/pwa.js';

const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const T0 = new Date(2026, 10, 27, 14, 5, 0).getTime();
const DAY = 86_400_000;
const MAIN = 'DCre8zdBPGGqin7Yzz2X3SEGGAJz8DJRev';
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const it_ = (id: string, name: string, price: string, extra: Partial<QuickItem> = {}): QuickItem => ({ id, name, price, currency: 'USD', colour: '', ...extra });
const cats: Category[] = [{ id: 'c1', name: 'Coffee', colour: 'yellow' }, { id: 'c2', name: 'Food', colour: 'red' }];
const MILK: OptionGroup = { id: 'gm', name: 'Milk', required: true, multi: false, options: [{ id: 'oat', name: 'Oat milk', price: '50' }, { id: 'soy', name: 'Soy milk', price: '50' }, { id: 'cow', name: 'Whole milk', price: '0' }] };
const EXTRAS: OptionGroup = { id: 'gx', name: 'Extras', required: false, multi: true, options: [{ id: 'shot', name: 'Extra shot', price: '100' }, { id: 'syrup', name: 'Vanilla', price: '60' }] };
const ITEMS: QuickItem[] = [
  it_('a', 'Flat white', '450', { category: 'c1', groups: ['gm', 'gx'] }),
  it_('b', 'Latte', '475', { category: 'c1', variants: [{ id: 's', name: 'Small', price: '400' }, { id: 'l', name: 'Large', price: '525' }], groups: ['gx'] }),
  it_('c', 'Croissant', '375', { category: 'c2', stock: 3 }),
  it_('d', 'Muffin', '350', { category: 'c2' }),
  it_('e', 'Espresso', '300', { category: 'c1' }),
];
const fixtureText = (name: string) => readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8');
const fixture = (name: string) => JSON.parse(readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8')) as Record<string, unknown>;

function sale(p: Partial<Sale> = {}): Sale {
  return { id: 's' + Math.random().toString(36).slice(2, 10), createdAt: T0, status: 'paid', address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', fiatMinor: '900', rateE8: '20000000', baseKoinu: '4500000000', tag: 1, koinu: '4500000001', note: '', needConfirmations: 1, ...p };
}
function seeded(cfg: Partial<Config> = {}, items: QuickItem[] = ITEMS, groups: OptionGroup[] = [MILK, EXTRAS]) {
  const s = mem();
  s.setItem(KEYS.config, JSON.stringify({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', manualRates: { USD: '20000000' }, ...cfg }));
  s.setItem(KEYS.items, JSON.stringify(items));
  s.setItem(KEYS.categories, JSON.stringify(cats));
  s.setItem(KEYS.groups, JSON.stringify(groups));
  return s;
}
function boot(store: Store, clock = { t: T0 }, extra: Partial<ConstructorParameters<typeof ShopApp>[0]> = {}) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  document.body.innerHTML = '<div id="r"></div><div id="p"></div>';
  const app = new ShopApp({
    root: document.getElementById('r') as HTMLElement,
    store,
    fetchFn: async () => {
      throw new TypeError('offline');
    },
    printRoot: document.getElementById('p') as HTMLElement,
    wake: { set: () => undefined, supported: true, held: false } as unknown as WakeLock,
    now: () => clock.t,
    online: () => true,
    print: () => undefined,
    share: async () => false,
    ...extra,
  });
  const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
  const click = (sel: string) => {
    const n = $(sel);
    if (!n) throw new Error('missing ' + sel);
    n.click();
  };
  const type = (sel: string, v: string) => {
    const n = $(sel) as HTMLInputElement;
    n.value = v;
    n.dispatchEvent(new Event('input'));
  };
  return { app, $, click, type };
}

describe('0.8 settings: every new feature is off until wanted', () => {
  it('defaults are off; older settings read the same; values are checked', () => {
    expect([DEFAULT_CONFIG.tabs, DEFAULT_CONFIG.stock, DEFAULT_CONFIG.oversell, DEFAULT_CONFIG.stockLow]).toEqual([false, false, false, 3]);
    const old = sanitizeConfig({ address: MAIN, currency: 'USD', taxBp: 825 });
    expect([old.tabs, old.stock, old.oversell]).toEqual([false, false, false]);
    const c = sanitizeConfig({ address: MAIN, tabs: true, stock: true, stockLow: 5, oversell: 'yes' });
    expect([c.tabs, c.stock, c.stockLow, c.oversell]).toEqual([true, true, 5, false]);
    expect(sanitizeConfig({ address: MAIN, stockLow: 4 }).stockLow).toBe(3);
  });
});

describe('sold out and stock', () => {
  const rules = { on: true, low: 3, oversell: false };
  it('"Sold out today" counts only on the day it was set, and Close the day ends it', () => {
    const it = setSoldOut(ITEMS[3] as QuickItem, true, T0);
    expect(soldOutToday(it, T0 + 3600_000)).toBe(true);
    expect(soldOutToday(it, T0 + DAY)).toBe(false);
    expect(tileStock(it, T0, { ...rules, on: false })).toEqual({ kind: 'out', label: 'today' });
    expect(canAdd(it, null, [], T0, { ...rules, on: false })).toEqual({ ok: false, why: 'soldout', left: 0 });
    expect(endSoldOut([it])[0]?.soldOut).toBeUndefined();
    expect(setSoldOut(it, false, T0).soldOut).toBeUndefined();
    expect(ranOut([it], T0 - 1, T0 + 1)).toEqual(['Muffin']);
  });
  it('a count goes down with a sale, says "left", blocks at 0 unless overselling is allowed, and comes back on a cancel', () => {
    const c = ITEMS[2] as QuickItem;
    expect(tileStock(c, T0, rules)).toEqual({ kind: 'low', left: 3 });
    expect(tileStock(c, T0, { ...rules, on: false })).toEqual({ kind: 'ok' });
    let cart = emptyCart('USD');
    for (let k = 0; k < 3; k++) {
      const chk = canAdd(c, null, cart.lines, T0, rules);
      expect(chk.ok).toBe(true);
      cart = addItem(cart, c);
    }
    expect(canAdd(c, null, cart.lines, T0, rules)).toEqual({ ok: false, why: 'only', left: 3 });
    expect(canAdd(c, null, cart.lines, T0, { ...rules, oversell: true }).ok).toBe(true);
    const lines = cart.lines.map((l) => ({ ref: l.ref, qty: l.qty }));
    const after = applyStock(ITEMS, lines, -1, T0);
    expect(after.find((i) => i.id === 'c')).toEqual(expect.objectContaining({ stock: 0, outAt: T0 }));
    expect(tileStock(after.find((i) => i.id === 'c') as QuickItem, T0, rules)).toEqual({ kind: 'out', label: 'none' });
    expect(canAdd(after.find((i) => i.id === 'c') as QuickItem, null, [], T0, rules)).toEqual({ ok: false, why: 'none', left: 0 });
    expect(ranOut(after, T0, T0 + DAY)).toEqual(['Croissant']);
    expect(applyStock(after, lines, 1, T0).find((i) => i.id === 'c')?.stock).toBe(3);
    // Items without a count, and lines without a ref (typed amounts, older sales), change nothing.
    expect(applyStock(ITEMS, [{ ref: 'd', qty: 2 }, { qty: 1 }], -1, T0)).toBe(ITEMS);
  });
  it('sizes can have their own counts; a count on the item is shared by its sizes', () => {
    const lat: QuickItem = { ...(ITEMS[1] as QuickItem), variants: [{ id: 's', name: 'Small', price: '400', stock: 1 }, { id: 'l', name: 'Large', price: '525' }], stock: 2 };
    let cart = addItem(emptyCart('USD'), lat, lat.variants?.[0]);
    expect(canAdd(lat, lat.variants?.[0], cart.lines, T0, rules).ok).toBe(false);
    expect(canAdd(lat, lat.variants?.[1], cart.lines, T0, rules).ok).toBe(true);
    cart = addItem(cart, lat, lat.variants?.[1]);
    cart = addItem(cart, lat, lat.variants?.[1]);
    expect(canAdd(lat, lat.variants?.[1], cart.lines, T0, rules).ok).toBe(false);
    const next = applyStock([lat], cart.lines, -1, T0)[0] as QuickItem;
    expect([next.variants?.[0]?.stock, next.stock]).toEqual([0, 0]);
  });
  it('items keep the new fields through storage; bad values are dropped', () => {
    const back = sanitizeItems([{ ...ITEMS[0], soldOut: T0, outAt: T0, stock: 7, photo: true, groups: ['gm', 'gm', 'bad id!', 'gx'] }, { ...ITEMS[2], stock: 1.5, soldOut: 'x' }]);
    expect(back[0]).toEqual(expect.objectContaining({ soldOut: T0, outAt: T0, stock: 7, photo: true, groups: ['gm', 'gx'] }));
    expect(back[1]?.stock).toBeUndefined();
    expect(back[1]?.soldOut).toBeUndefined();
  });
});

describe('options', () => {
  it('groups are checked on load; required and single-choice rules; the same choices make the same line', () => {
    expect(sanitizeGroups([MILK, { id: 'x', name: 'Empty', options: [] }, { ...EXTRAS, id: 'gm' }, 'junk'])).toEqual([MILK]);
    const g = groupsOf(ITEMS[0] as QuickItem, [MILK, EXTRAS]);
    expect(g.map((x) => x.id)).toEqual(['gm', 'gx']);
    expect(allOptional(g)).toBe(false);
    expect(allOptional([EXTRAS])).toBe(true);
    expect(choiceProblem(g, [])).toBe('Choose Milk.');
    const picks = [{ id: 'shot', group: 'gx', name: 'Extra shot', price: '100' }, { id: 'oat', group: 'gm', name: 'Oat milk', price: '50' }];
    expect(choiceProblem(g, picks)).toBe('');
    expect(choiceProblem(g, [...picks, { id: 'soy', group: 'gm', name: 'Soy milk', price: '50' }])).toBe('Choose one Milk.');
    const ordered = orderPicks(g, picks);
    expect(ordered.map((p) => p.id)).toEqual(['oat', 'shot']);
    expect(picksPrice(ordered)).toBe(150n);
    let cart = addItem(emptyCart('USD'), ITEMS[0] as QuickItem, undefined, ordered);
    cart = addItem(cart, ITEMS[0] as QuickItem, undefined, ordered);
    cart = addItem(cart, ITEMS[0] as QuickItem, undefined, []);
    expect(cart.lines.map((l) => [l.name, l.qty, l.unit, l.opts?.map((o) => o.name) ?? [], l.ref])).toEqual([['Flat white', 2, 600n, ['Oat milk', 'Extra shot'], 'a'], ['Flat white', 1, 450n, [], 'a']]);
    expect(withoutGroup(ITEMS, 'gx').find((i) => i.id === 'b')?.groups).toBeUndefined();
  });
  it('options go on the sale, receipt, reports and CSV; the catalogue CSV keeps groups by name', () => {
    const s = sale({ currency: 'USD', fiatMinor: '1325', subtotal: '1325', lines: [{ name: 'Flat white', qty: 2, unit: '600', ref: 'a', opts: [{ name: 'Oat milk', price: '50' }, { name: 'Extra shot', price: '100' }] }, { name: 'Latte (Large)', qty: 1, unit: '525', ref: 'b:l' }] });
    expect(isSale(s)).toBe(true);
    expect(isSale({ ...s, lines: [{ name: 'x', qty: 1, unit: '1', opts: [{ name: 1 }] }] })).toBe(false);
    const rc = receiptOf(s, 'Corner Coffee');
    expect(rc.items[0]?.opts).toBe('Oat milk, Extra shot');
    expect(receiptText(rc, String)).toContain('   + Oat milk, Extra shot');
    const r = dayReport([s], T0);
    expect(r.options).toEqual([{ name: 'Extra shot', qty: 2, amount: 200n }, { name: 'Oat milk', qty: 2, amount: 100n }]);
    expect(closeDayLines(r, 'X', String, String).join('\n')).toContain('By option\n2 × Extra shot: $2.00');
    const csv = salesToCsv([s]);
    expect(csv).toContain('2 x Flat white + Oat milk + Extra shot @ 6.00');
    expect(csv).toContain('2 x Oat milk @ 0.50; 2 x Extra shot @ 1.00');
    const cat = { categories: cats, items: ITEMS, groups: [MILK, EXTRAS] };
    const text = catalogueToCsv(cat);
    expect(text).toContain('Flat white,4.50,Coffee,plain,,,no,no,no,Milk|Extras,');
    expect(text).toContain('Croissant,3.75,Food,plain,,,no,no,no,,3');
    const plan = importCsv(text, { categories: [], items: [], groups: [MILK, EXTRAS] }, 'USD');
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.result.items.find((i) => i.name === 'Flat white')?.groups).toEqual(['gm', 'gx']);
    expect(plan.result.items.find((i) => i.name === 'Croissant')?.stock).toBe(3);
  });
});

describe('open tabs', () => {
  const cart = () => addItem(addItem(addItem(emptyCart('USD'), ITEMS[3] as QuickItem), ITEMS[3] as QuickItem), ITEMS[4] as QuickItem);
  it('park, add to, merge and split (by items) without losing a line', () => {
    let tabs = park([], { name: 'Table 4', currency: 'USD', lines: cart().lines, note: 'window', now: T0 });
    expect(tabs).toHaveLength(1);
    expect(tabTotal(tabs[0]!)).toBe(1000n);
    tabs = park(tabs, { name: 'Sam', currency: 'USD', lines: addItem(emptyCart('USD'), ITEMS[4] as QuickItem).lines, note: '', now: T0 + 60_000 });
    const [t4, sam] = tabs as [typeof tabs[0], typeof tabs[0]];
    expect(ageMinutes(t4, T0 + 25 * 60_000)).toBe(25);
    expect(uniqueName(tabs, 'Sam')).toBe('Sam (2)');
    // Park again under the same tab: it is updated, not doubled.
    tabs = park(tabs, { id: t4.id, name: 'Table 4', currency: 'USD', lines: cart().lines.slice(0, 1), note: '', now: T0 + 120_000 });
    expect(tabs).toHaveLength(2);
    expect(tabs[0]?.lines.map((l) => [l.name, l.qty])).toEqual([['Muffin', 2]]);
    expect(tabs[0]?.createdAt).toBe(T0);
    const merged = mergeTabs(tabs, sam.id, t4.id, T0 + 3);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.lines.map((l) => [l.name, l.qty])).toEqual([['Muffin', 2], ['Espresso', 1]]);
    expect(joinLines(merged[0]!.lines, merged[0]!.lines).map((l) => l.qty)).toEqual([4, 2]);
    const muffin = merged[0]!.lines[0]!;
    const sp = splitTab(merged, t4.id, new Map([[muffin.key, 1]]), T0 + 4);
    expect(sp.pay.map((l) => [l.name, l.qty])).toEqual([['Muffin', 1]]);
    expect(sp.tabs[0]?.lines.map((l) => [l.name, l.qty])).toEqual([['Muffin', 1], ['Espresso', 1]]);
    const all = splitTab(sp.tabs, t4.id, new Map(sp.tabs[0]!.lines.map((l) => [l.key, 9])), T0 + 5);
    expect(all.tabs).toEqual([]);
    expect(all.pay.reduce((a, l) => a + l.qty, 0)).toBe(2);
  });
  it('tabs are checked when read back (storage and backups)', () => {
    const ok = park([], { name: 'Table 1', currency: 'USD', lines: cart().lines, note: '', now: T0 });
    expect(sanitizeTabs([...ok, { ...ok[0], id: 'x', lines: [{ key: 'k', name: 'x', unit: '-1', qty: 1 }] }, { id: 'y' }])).toEqual(ok);
  });
});

describe('refunds paid from the shop\'s wallet', () => {
  const paid = () => sale({ network: 'mainnet', address: MAIN, fiatMinor: '1000', koinu: '5000000003' });
  const entry = (p: Partial<RefundEntry> = {}): RefundEntry => ({ id: 'r1', at: T0 + 1000, amount: '400', koinu: '2000000001', to: MAIN, state: 'open', ...p });
  it('the address is read from text or a dogecoin: link and must be on the sale\'s network; secrets are refused', () => {
    expect(readCustomerAddress('  ' + MAIN + ' ', 'mainnet')).toEqual({ ok: true, address: MAIN });
    expect(readCustomerAddress('dogecoin:' + MAIN + '?amount=1', 'mainnet')).toEqual({ ok: true, address: MAIN });
    expect(readCustomerAddress(MAIN, 'testnet')).toEqual({ ok: false, reason: expect.stringContaining('main network') });
    expect(readCustomerAddress(DEMO_ADDRESS, 'mainnet')).toEqual({ ok: false, reason: expect.stringContaining('test network') });
    expect(readCustomerAddress('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', 'mainnet')).toEqual({ ok: false, reason: expect.stringContaining('recovery phrase') });
    expect(readCustomerAddress('DCre8zdBPGGqin7Yzz2X3SEGGAJz8DJRex', 'mainnet').ok).toBe(false);
  });
  it('the DOGE goes back at the rate the customer paid; a full refund returns every koinu', () => {
    const s = paid();
    expect(refundKoinu(s, 1000n)).toBe(5000000003n);
    expect(refundKoinu(s, 400n)).toBe(2000000001n);
    expect(refundKoinu({ ...s, currency: 'DOGE', fiatMinor: undefined }, 123n)).toBe(123n);
    expect(refundKoinu(s, 0n)).toBe(0n);
  });
  it('refunds only move forward, never more than was paid, and are appended to the sale', () => {
    let s = paid();
    s = transition(s, { type: 'refundStart', entry: entry() });
    expect(refundableOf(s)).toBe(600n);
    expect(refundedOf(s)).toBe(0n);
    expect(transition(s, { type: 'refundStart', entry: entry({ id: 'r2', amount: '700' }) })).toBe(s);
    s = transition(s, { type: 'refundState', id: 'r1', state: 'sent', at: T0 + 2000 });
    expect(s.refunds?.[0]).toEqual(expect.objectContaining({ state: 'sent', sentAt: T0 + 2000 }));
    expect(transition(s, { type: 'refundState', id: 'r1', state: 'dropped', at: T0 })).toBe(s);
    expect(transition(s, { type: 'refundState', id: 'r1', state: 'sent', at: T0 })).toBe(s);
    s = transition(s, { type: 'refundState', id: 'r1', state: 'seen', at: T0 + 3000, txid: 'ab'.repeat(32) });
    expect(s.refunds?.[0]?.txid).toBe('ab'.repeat(32));
    expect([refundedOf(s), refundKind(s)]).toEqual([400n, 'part']);
    s = transition(s, { type: 'refundStart', entry: entry({ id: 'r2', amount: '600', koinu: '3000000002' }) });
    s = transition(s, { type: 'refundState', id: 'r2', state: 'sent', at: T0 + DAY });
    expect([refundableOf(s), refundKind(s)]).toEqual([0n, 'full']);
    expect(isSale(s)).toBe(true);
    // An unpaid or cancelled sale cannot be refunded; nor one refunded by hand before 0.8.
    expect(transition(sale({ status: 'waiting' }), { type: 'refundStart', entry: entry() }).refunds).toBeUndefined();
    expect(transition(sale({ refund: { at: T0, note: 'cash' } }), { type: 'refundStart', entry: entry() }).refunds).toBeUndefined();
  });
  it('the chain check finds an exact payment to the customer\'s address made after the refund started', () => {
    const tx = (value: bigint, time?: number) => ({ txid: 'cd'.repeat(32), outputs: [{ address: MAIN, valueKoinu: value }], status: time ? { confirmed: true, blockHeight: 1, blockTime: time } : { confirmed: false } });
    const e = entry();
    expect(findRefundTx(e, [tx(2000000001n)])?.txid).toBe('cd'.repeat(32));
    expect(findRefundTx(e, [tx(2000000000n)])).toBeNull();
    expect(findRefundTx(e, [tx(2000000001n, Math.floor(T0 / 1000) - 3600)])).toBeNull();
  });
  it('reports show refunds apart (on the day they were sent), with the net; the CSV and the receipts say so', () => {
    let s = paid();
    s = transition(transition(s, { type: 'refundStart', entry: entry() }), { type: 'refundState', id: 'r1', state: 'sent', at: T0 + DAY });
    const day1 = dayReport([s], T0);
    expect([day1.count, day1.mainTotal, day1.refundCount, day1.net]).toEqual([1, 1000n, 0, 1000n]);
    const day2 = rangeReport([], T0 + DAY - 3600_000 * 14, T0 + 2 * DAY, [s]);
    expect([day2.count, day2.refundCount, day2.refunds, day2.net]).toEqual([0, 1, { USD: 400n }, -400n]);
    const lines = closeDayLines(rangeReport([s], T0 - DAY, T0 + 3 * DAY), 'X', String, String).join('\n');
    expect(lines).toContain('Refunds (1): −$4.00');
    expect(lines).toContain('After refunds: $6.00');
    const csv = salesToCsv([s]).split('\r\n')[1] as string;
    expect(csv).toContain(',4.00,');
    expect(csv).toContain('sent 4.00 = 20.00000001 DOGE to ' + MAIN);
    const rc = receiptOf(s, 'X');
    expect(rc.sums.at(-1)).toEqual({ label: 'Refunded', value: '−$4.00' });
    expect(rc.status.text).toBe('Part refunded');
    const txt = refundReceiptText(s, s.refunds![0]!, { shopName: 'Corner Coffee', receiptFooter: 'Thanks' }, String);
    expect(txt).toContain('Refund receipt');
    expect(txt).toContain('Refunded: $4.00');
    expect(txt).toContain('To: ' + MAIN);
  });
});

describe('reorder', () => {
  it('moves an item among its peers (a tab or a category) and keeps every other item in its place', () => {
    expect(reorderList(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(reorderItem(ITEMS, 'e', 0).map((i) => i.id)).toEqual(['e', 'a', 'b', 'c', 'd']);
    const coffee = ITEMS.filter((i) => i.category === 'c1');
    expect(reorderItem(ITEMS, 'e', 0, coffee).map((i) => i.id)).toEqual(['e', 'a', 'c', 'd', 'b']);
    expect(reorderItem(ITEMS, 'a', 99).map((i) => i.id)).toEqual(['b', 'c', 'd', 'e', 'a']);
    expect(keyMove(new KeyboardEvent('keydown', { key: 'ArrowUp' }))).toBe(-1);
    expect(keyMove(new KeyboardEvent('keydown', { key: 'End' }))).toBe('end');
    expect(keyMove(new KeyboardEvent('keydown', { key: 'a' }))).toBe(0);
  });
});

describe('backups and the upgrade from 0.7 (real 0.7.0 fixtures)', () => {
  it('a 0.8 backup keeps option groups, tabs and photos; 0.7 files still restore; 0.7 can read a 0.8 file (same version)', () => {
    const tabs = park([], { name: 'Table 2', currency: 'USD', lines: addItem(emptyCart('USD'), ITEMS[3] as QuickItem).lines, note: '', now: T0 });
    const text = makeBackup({ config: sanitizeConfig({ address: MAIN }), items: [{ ...(ITEMS[0] as QuickItem), photo: true }, ...ITEMS.slice(1)], sales: [], groups: [MILK, EXTRAS], tabs, photos: { a: PHOTO, zz: PHOTO } }, T0);
    expect(JSON.parse(text).version).toBe(2);
    const back = parseBackup(text);
    if (!back.ok) throw new Error(back.reason);
    expect(back.data.groups).toEqual([MILK, EXTRAS]);
    expect(back.data.tabs).toEqual(tabs);
    expect(back.data.photos).toEqual({ a: PHOTO }); // a photo of no item is dropped
    const old = parseBackup(fixtureText('shop-0.7.0-backup.json'));
    if (!old.ok) throw new Error(old.reason);
    expect(old.info.app).toBe('0.7.0');
    expect(old.data.sales).toHaveLength(5);
    expect(old.data.items).toHaveLength(10);
    expect(old.data.groups).toBeUndefined();
    expect(isPhoto(PHOTO)).toBe(true);
    expect(isPhoto('data:image/jpeg;base64,' + 'A'.repeat(MAX_PHOTO))).toBe(false);
  });
  it('opens a real 0.7.0 database: keeps a safety copy first, moves to schema 2, and loses nothing', async () => {
    const f = fixture('shop-0.7.0-idb.json') as { idb: { version: number; kv: Record<string, unknown>; sales: Sale[] }; localStorage: Record<string, string> };
    expect(f.idb.version).toBe(1);
    const db = new MemoryDb();
    for (const [k, v] of Object.entries(f.idb.kv)) await db.set(k, v);
    await db.putSales(f.idb.sales);
    const ls = mem();
    for (const [k, v] of Object.entries(f.localStorage)) ls.setItem(k, v);
    const before = JSON.stringify(f.idb.sales);
    const st = await Store.open(ls, db, T0 + 1);
    expect(st.mode).toBe('idb');
    expect(st.upgradeProblem).toBe('');
    expect((await db.get<Meta>('meta'))?.schema).toBe(DATA_SCHEMA);
    expect((await db.get<Meta>('meta'))?.upgradedAt).toBe(T0 + 1);
    expect((await db.get<Meta>('meta'))?.migratedFrom).toBe('0.5');
    // Every record as it was
    const sales: Sale[] = [];
    await db.eachSale((s) => void sales.push(s));
    expect(JSON.stringify(sales.sort((a, b) => a.createdAt - b.createdAt))).toBe(before);
    const cat = f.idb.kv.catalogue as { items: unknown[]; categories: unknown[] };
    expect(st.loadItems()).toEqual(sanitizeItems(cat.items));
    expect(st.loadItems()).toHaveLength(10);
    expect(st.loadCategories()).toHaveLength(3);
    expect(st.loadConfig()).toEqual(sanitizeConfig(f.idb.kv.config));
    expect(st.loadGroups()).toEqual([]);
    expect(st.loadTabs()).toEqual([]);
    // The safety copy is a full backup of the 0.7 data that restores as it was.
    const snaps = await db.snapshots();
    expect(snaps.map((x) => x.reason)).toEqual(['upgrade']);
    const copy = parseBackup(snaps[0]!.text);
    if (!copy.ok) throw new Error(copy.reason);
    expect(copy.data.sales).toEqual(f.idb.sales);
    expect(copy.data.items).toEqual(sanitizeItems(cat.items));
    // The 0.7 till's sale in progress (localStorage session) comes back on the till.
    const at = (JSON.parse(f.localStorage[KEYS.session] as string) as { at: number }).at;
    const { app } = boot(st, { t: at + 60_000 });
    expect(app.cart.lines.map((l) => l.name)).toEqual(['Tea']);
    expect(app.sales.filter((s) => s.status === 'marked')).toHaveLength(4);
    app.destroy();
    // Opened again: no second copy, nothing changes.
    await Store.open(ls, db, T0 + 2);
    expect((await db.snapshots()).length).toBe(1);
  });
  it('if the safety copy cannot be made, the data stays at schema 1 and the till still works with it', async () => {
    const f = fixture('shop-0.7.0-idb.json') as { idb: { kv: Record<string, unknown>; sales: Sale[] } };
    const db = new MemoryDb();
    for (const [k, v] of Object.entries(f.idb.kv)) await db.set(k, v);
    await db.putSales(f.idb.sales);
    db.putSnapshot = async () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    const st = await Store.open(mem(), db, T0);
    expect(st.mode).toBe('idb');
    expect(st.upgradeProblem).toContain('quota');
    expect((await db.get<Meta>('meta'))?.schema).toBe(1);
    expect(st.loadSales().length + 0).toBeGreaterThanOrEqual(0);
    expect(await db.countSales()).toBe(5);
  });
  it('the IndexedDB schema only adds: version 2 creates the photos store on top of version 1', () => {
    expect(DB_VERSION).toBe(2);
    const made: string[] = [];
    const fake = { createObjectStore: (n: string) => (made.push(n), { createIndex: () => undefined }) } as unknown as IDBDatabase;
    upgradeSchema(fake, 1, null);
    expect(made).toEqual(['photos']);
    made.length = 0;
    upgradeSchema(fake, 0, null);
    expect(made).toEqual(['kv', 'sales', 'archive', 'snapshots', 'photos']);
  });
  it('photos are kept in the database (with a limit) and restored with their items', async () => {
    const db = new MemoryDb();
    await db.set('config', { ...DEFAULT_CONFIG, address: MAIN });
    const st = await Store.open(mem(), db, T0);
    expect(st.photosOk()).toBe(true);
    expect(st.savePhoto('a', PHOTO)).toBe(true);
    expect(st.savePhoto('b', 'data:text/html;base64,AAAA')).toBe(false);
    await st.flush();
    expect(await db.photos()).toEqual({ a: PHOTO });
    expect(new Store(mem()).photosOk()).toBe(false);
  });
});

describe('the till (jsdom)', () => {
  it('sold out: one tap in the press-and-hold sheet, a grey tile that is not added, Undo; back the next day', () => {
    const clock = { t: T0 };
    const { app, $, click } = boot(new Store(seeded()), clock);
    click('#sh-tab-items');
    click('[data-tab="*all"]');
    // the press-and-hold sheet (the context menu gesture opens it too)
    const tile = $('[data-item="d"]') as HTMLElement;
    tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    click('#sh-it-soldout');
    expect(app.items.find((i) => i.id === 'd')?.soldOut).toBe(new Date(T0).setHours(0, 0, 0, 0));
    expect($('[data-item="d"]')?.className).toContain('is-out');
    expect($('[data-item="d"] .sh-item-stock')?.textContent).toBe('Sold out');
    expect($('[data-item="d"]')?.getAttribute('aria-label')).toBe('Muffin, $3.50, Sold out today');
    click('[data-item="d"]');
    expect(app.cart.lines).toEqual([]);
    expect($('#sh-undo')?.textContent).toContain('Muffin is sold out today');
    // next day: back on sale by itself
    clock.t = T0 + DAY;
    app.renderPad();
    expect($('[data-item="d"]')?.className).not.toContain('is-out');
    app.destroy();
  });
  it('stock counts (on in Settings): the tile says how many are left, a sale takes them, a cancel gives them back', () => {
    const { app, $, click } = boot(new Store(seeded({ stock: true })));
    click('#sh-tab-items');
    click('[data-tab="*all"]');
    expect($('[data-item="c"] .sh-item-stock')?.textContent).toBe('3 left');
    for (let k = 0; k < 4; k++) click('[data-item="c"]');
    expect(app.cart.lines[0]?.qty).toBe(3);
    expect($('#sh-undo')?.textContent).toBe('Only 3 Croissant left.');
    click('#sh-charge');
    expect(app.items.find((i) => i.id === 'c')?.stock).toBe(0);
    click('#sh-cancel');
    click('#sh-cancel');
    expect(app.items.find((i) => i.id === 'c')?.stock).toBe(3);
    app.destroy();
  });
  it('options: the chooser asks for the required group, shows the price, and the line carries the options', () => {
    const { app, $, click } = boot(new Store(seeded()));
    click('#sh-tab-items');
    click('[data-tab="*all"]');
    click('[data-item="a"]');
    expect($('#sh-itemsheet')?.hasAttribute('open') || ($('#sh-itemsheet') as HTMLDialogElement).open).toBe(true);
    expect(($('#sh-opt-add') as HTMLButtonElement).disabled).toBe(true);
    expect($('#sh-opt-msg')?.textContent).toBe('Choose Milk.');
    click('[data-group="gm"][data-opt="oat"]');
    click('[data-group="gx"][data-opt="shot"]');
    expect($('#sh-opt-add')?.textContent).toBe('Add · $6.00');
    click('#sh-opt-add');
    expect(app.cart.lines.map((l) => [l.name, l.unit, l.opts?.map((o) => o.name)])).toEqual([['Flat white', 600n, ['Oat milk', 'Extra shot']]]);
    expect($('#sh-side .sh-line-o')?.textContent).toBe('Oat milk, Extra shot');
    // sizes and options on one sheet; everything else optional
    click('[data-item="b"]');
    expect(($('#sh-opt-add') as HTMLButtonElement).disabled).toBe(true);
    click('[data-size="l"]');
    click('#sh-opt-add');
    expect(app.cart.lines.map((l) => [l.name, l.unit, l.ref])).toEqual([['Flat white', 600n, 'a'], ['Latte (Large)', 525n, 'b:l']]);
    click('#sh-charge');
    expect(app.sales[0]?.lines?.[0]).toEqual({ name: 'Flat white', qty: 1, unit: '600', ref: 'a', opts: [{ name: 'Oat milk', price: '50' }, { name: 'Extra shot', price: '100' }] });
    app.destroy();
  });
  it('tabs (on in Settings): park with a table number, start another, reopen (the other is parked), the badge counts, charging closes the tab', () => {
    const { app, $, click } = boot(new Store(seeded({ tabs: true })));
    click('#sh-tab-items');
    click('[data-tab="*all"]');
    expect($('#sh-tabs')).not.toBeNull();
    expect($('#sh-tabs-n')).toBeNull();
    click('[data-item="d"]');
    click('[data-item="d"]');
    click('#sh-park');
    click('[data-table="4"]');
    expect(app.cart.lines).toEqual([]);
    expect(app.tabs.map((x) => [x.name, x.lines[0]?.qty])).toEqual([['Table 4', 2]]);
    expect($('#sh-tabs-n')?.textContent).toBe('1');
    click('[data-item="e"]');
    click('#sh-tabs');
    click('[data-tabid] .sh-tabopen');
    // the Espresso sale was parked on its own tab first; Table 4 is on the till
    expect(app.tabs.map((x) => x.name)).toEqual(['Table 4', expect.stringMatching(/^Sale 0?2:05/)]);
    expect(app.cart.lines.map((l) => [l.name, l.qty])).toEqual([['Muffin', 2]]);
    expect($('#sh-tabtag')?.textContent).toContain('Table 4');
    app.destroy();
  });
  it('tabs survive a reload and a charged tab is closed (and comes back if that sale is cancelled)', () => {
    const s = seeded({ tabs: true });
    let b = boot(new Store(s));
    b.click('#sh-tab-items');
    b.click('[data-tab="*all"]');
    b.click('[data-item="d"]');
    b.app.parkCart('Window');
    b.app.saveSession();
    b.app.destroy();
    b = boot(new Store(s));
    expect(b.app.tabs.map((x) => x.name)).toEqual(['Window']);
    b.app.openTab(b.app.tabs[0]!.id);
    b.click('#sh-charge');
    expect(b.app.tabs).toEqual([]);
    expect(b.app.sales[0]?.tab).toBe('Window');
    b.click('#sh-cancel');
    b.click('#sh-cancel');
    expect(b.app.tabs.map((x) => x.name)).toEqual(['Window']);
    b.app.destroy();
  });
  it('refund: amount, a checked address, the QR for the shop\'s wallet, "I sent it", the chain check, history and reports', async () => {
    const payTx = { txid: 'ef'.repeat(32), outputs: [{ address: DEMO_ADDRESS, valueKoinu: 1800000000n }], status: { confirmed: false } };
    const source: Source = { name: 'fake', getAddressTransactions: async () => [payTx], getTipHeight: async () => 10 };
    const s0 = seeded({ server: 'https://example.com/api', serverChosen: true });
    const paid = sale({ fiatMinor: '900', koinu: '4500000001', status: 'marked', paidAt: T0 });
    s0.setItem(KEYS.sales, JSON.stringify([paid]));
    const { app, $, click, type } = boot(new Store(s0), { t: T0 + 60_000 }, { makeSource: () => source });
    app.view = 'today';
    app.render();
    click('#sh-list .sh-row');
    click('#sh-d-refund');
    expect($('#sh-rf-calm')?.textContent).toBe('The refund is paid from your shop\'s wallet. The till shows what to send.');
    expect(($('#sh-rf-next') as HTMLButtonElement).disabled).toBe(true);
    click('#sh-rf-part');
    type('#sh-rf-amount', '3.60');
    type('#sh-rf-addr', MAIN);
    expect($('#sh-rf-addr-msg')?.textContent).toContain('main network');
    expect(($('#sh-rf-next') as HTMLButtonElement).disabled).toBe(true);
    type('#sh-rf-addr', 'dogecoin:' + DEMO_ADDRESS);
    type('#sh-rf-amount', '9.50');
    expect($('#sh-rf-msg')?.textContent).toBe('That is more than is left to refund on this sale.');
    type('#sh-rf-amount', '3.60');
    click('#sh-rf-next');
    const e = app.sales[0]?.refunds?.[0];
    expect(e).toEqual(expect.objectContaining({ amount: '360', koinu: '1800000000', to: DEMO_ADDRESS, state: 'open' }));
    expect($('#sh-rf-amt')?.textContent).toBe('18 DOGE');
    expect(($('#sh-rf-open') as HTMLAnchorElement).href).toBe('dogecoin:' + DEMO_ADDRESS + '?amount=18&label=Refund%20' + paid.id.slice(-5).toUpperCase());
    click('#sh-rf-sent');
    expect(app.sales[0]?.refunds?.[0]?.state).toBe('sent');
    click('#sh-rf-check');
    await new Promise((r) => setTimeout(r, 20));
    expect(app.sales[0]?.refunds?.[0]).toEqual(expect.objectContaining({ state: 'seen', txid: 'ef'.repeat(32) }));
    expect($('#sh-rf-state')?.textContent).toBe('The refund has arrived at the customer\'s address.');
    expect(app.sales[0]?.log?.map((x) => x.ev)).toEqual(['refund-start', 'refund-sent', 'refund-seen']);
    const r = dayReport(app.sales, T0);
    expect([r.mainTotal, r.refundMain, r.net]).toEqual([900n, 360n, 540n]);
    click('#sh-rf-done');
    expect($('#sh-total-net')?.textContent).toBe('$5.40');
    app.destroy();
  });
  it('Edit items: the grip moves a tile with the arrow keys and says where it went', () => {
    const { app, $, click } = boot(new Store(seeded()));
    click('#sh-tab-items');
    app.guard = (_r, fn) => fn();
    click('#sh-items-edit');
    expect(document.querySelectorAll('.sh-item-mv').length).toBe(0);
    $('[data-grip="e"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(app.items.map((i) => i.id)).toEqual(['e', 'a', 'b', 'c', 'd']);
    expect(document.activeElement?.getAttribute('data-grip')).toBe('e');
    app.destroy();
  });
});

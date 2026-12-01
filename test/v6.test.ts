// @vitest-environment jsdom
/** Shop 0.6.0: the catalogue, full-screen items, sizes, open prices, staff, the string table, IndexedDB with the 0.5 move, backups, long use. */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ShopApp } from '../src/app.js';
import { Store, KEYS, isSale, windowStart, type Meta } from '../src/store.js';
import { MemoryDb } from '../src/db.js';
import { DEFAULT_CONFIG, sanitizeConfig, type Config } from '../src/config.js';
import { DEMO_ADDRESS } from '../src/demo.js';
import { addItem, emptyCart, sanitizeItems, MAX_ITEMS, type QuickItem } from '../src/cart.js';
import { catalogueToCsv, changePrices, duplicateItem, importCsv, itemsOfTab, moveItem, parseCsv, parsePercentChange, searchItems, tillTabs, TAB_ALL, TAB_FAV, TAB_OTHER, type Category } from '../src/catalogue.js';
import { sanitizeStaff, staffForBackup } from '../src/people.js';
import { hashPin } from '../src/pin.js';
import { makeBackup, mergeSales, parseBackup } from '../src/backup.js';
import { DataCare, monthKey, monthRange } from '../src/care.js';
import { EN } from '../src/strings/en.js';
import { t, setLocale, fmtNum } from '../src/i18n.js';
import { dayReport, closeDayLines } from '../src/history.js';
import { logged, startOfDay, type Sale } from '../src/sale.js';
import { receiptOf } from '../src/receipt.js';
import type { StorageLike } from '../shared/storage.js';
import type { WakeLock } from '../src/pwa.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const T0 = new Date(2026, 10, 27, 14, 5, 0).getTime();
const it_ = (id: string, name: string, price: string, extra: Partial<QuickItem> = {}): QuickItem => ({ id, name, price, currency: 'USD', colour: '', ...extra });
const cats: Category[] = [{ id: 'c1', name: 'Coffee', colour: 'yellow' }, { id: 'c2', name: 'Food', colour: 'red' }];
const ITEMS: QuickItem[] = [
  it_('a', 'Flat white', '450', { category: 'c1', favourite: true, code: 'FW' }),
  it_('b', 'Latte', '475', { category: 'c1', variants: [{ id: 's', name: 'Small', price: '400' }, { id: 'l', name: 'Large', price: '525' }] }),
  it_('c', 'Croissant', '375', { category: 'c2' }),
  it_('d', 'Cake of the day', '0', { category: 'c2', askPrice: true }),
  it_('e', 'Gift card', '1000'),
  it_('f', 'Old muffin', '300', { category: 'c2', hidden: true }),
];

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
  const downloads: { name: string; text: string }[] = [];
  const app = new ShopApp({
    root: document.getElementById('r') as HTMLElement,
    store,
    fetchFn: async () => { throw new TypeError('offline'); },
    printRoot: document.getElementById('p') as HTMLElement,
    wake: { set: () => undefined, supported: true, held: false } as unknown as WakeLock,
    now: () => clock.t,
    online: () => true,
    download: (name, text) => void downloads.push({ name, text }),
    print: () => undefined,
    share: async () => false,
    ...extra,
  });
  const click = (sel: string) => {
    const n = document.querySelector(sel) as HTMLElement | null;
    if (!n) throw new Error('missing ' + sel);
    n.click();
  };
  const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
  return { app, downloads, click, $, clock };
}
function seeded(cfg: Partial<Config> = {}, items: QuickItem[] = ITEMS, categories: Category[] = cats) {
  const s = mem();
  s.setItem(KEYS.config, JSON.stringify({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', manualRates: { USD: '8000000' }, ...cfg }));
  s.setItem(KEYS.items, JSON.stringify(items));
  s.setItem(KEYS.categories, JSON.stringify(categories));
  return s;
}
function sale(p: Partial<Sale> = {}): Sale {
  return { id: 's' + Math.random().toString(36).slice(2, 10), createdAt: T0, status: 'paid', address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', fiatMinor: '900', rateE8: '20000000', baseKoinu: '4500000000', tag: 1, koinu: '4500000001', note: '', needConfirmations: 1, ...p };
}
const fixture = (name: string) => JSON.parse(readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8')) as { localStorage: Record<string, string> };
const lsFrom = (data: Record<string, string>) => {
  const s = mem();
  for (const [k, v] of Object.entries(data)) s.setItem(k, v);
  return s;
};

describe('the string table and t()', () => {
  it('fills names, picks plurals with Intl.PluralRules, formats counts', () => {
    expect(t('till.added', { name: 'Tea' })).toBe('Tea added');
    expect(t('cat.itemCount', { n: 1 })).toBe('1 item');
    expect(t('cat.itemCount', { n: 2 })).toBe('2 items');
    expect(t('cat.itemCount', { n: 0 })).toBe('0 items');
    expect(t('data.countLine', { n: 12345 })).toBe(`${fmtNum(12345)} sales kept on this device.`);
    // an unknown name stays visible rather than vanishing
    expect(t('till.added')).toBe('{name} added');
    expect(setLocale('xx')).toBe(false);
  });
  it('every entry is a string or has an "other" form, and plural entries use {n}', () => {
    for (const [k, v] of Object.entries(EN)) {
      if (typeof v === 'string') continue;
      expect(typeof (v as { other: string }).other, k).toBe('string');
      expect((v as { other: string }).other, k).toContain('{n}');
    }
  });
});

describe('catalogue', () => {
  const c = { categories: cats, items: ITEMS };
  it('tabs: Favourites first, then categories with something to sell, Other, All; nothing to group: no tabs', () => {
    const tabs = tillTabs(c, 'USD');
    expect(tabs.map((x) => x.id)).toEqual([TAB_FAV, 'c1', 'c2', TAB_OTHER, TAB_ALL]);
    expect(tabs.find((x) => x.id === 'c2')?.count).toBe(2); // hidden muffin not counted
    expect(tillTabs({ categories: [], items: ITEMS.map(({ favourite: _f, category: _c, ...r }) => r) }, 'USD')).toEqual([]);
    expect(itemsOfTab(c, 'USD', TAB_FAV).map((i) => i.id)).toEqual(['a']);
    expect(itemsOfTab(c, 'USD', TAB_OTHER).map((i) => i.id)).toEqual(['e']);
    expect(itemsOfTab(c, 'USD', TAB_ALL).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(itemsOfTab(c, 'EUR', TAB_ALL)).toEqual([]);
  });
  it('search: by name, size and code; an exact code comes first', () => {
    expect(searchItems(ITEMS, 'fw').map((i) => i.id)[0]).toBe('a');
    expect(searchItems(ITEMS, 'large').map((i) => i.id)).toEqual(['b']);
    expect(searchItems(ITEMS, 'cake day').map((i) => i.id)).toEqual(['d']);
  });
  it('reorder within a tab, duplicate, bulk price change rounded to the cent (sizes too, open prices kept)', () => {
    const coffee = ITEMS.filter((i) => i.category === 'c1');
    expect(moveItem(ITEMS, 'b', -1, coffee).map((i) => i.id)).toEqual(['b', 'a', 'c', 'd', 'e', 'f']);
    const d = duplicateItem(ITEMS, 'b');
    expect(d[2]?.name).toBe('Latte (copy)');
    expect(d[2]?.code).toBeUndefined();
    expect(d[2]?.variants?.[0]?.id).not.toBe('s');
    const up = changePrices(ITEMS, new Set(['a', 'b', 'd']), 1000);
    expect(up[0]?.price).toBe('495');
    expect(up[1]?.variants?.map((v) => v.price)).toEqual(['440', '578']); // 577.5 -> 578
    expect(up[3]?.price).toBe('0');
    expect(changePrices(ITEMS, new Set(['c']), -333)[2]?.price).toBe('363'); // 362.5125 -> 363
    expect(parsePercentChange('+10')).toBe(1000);
    expect(parsePercentChange('-5,5%')).toBe(-550);
    expect(parsePercentChange('200')).toBeNull();
  });
  it('items keep the new fields through storage; 2000 at most', () => {
    const back = sanitizeItems(JSON.parse(JSON.stringify(ITEMS)));
    expect(back).toEqual(ITEMS);
    expect(sanitizeItems([{ ...ITEMS[3], askPrice: false }])).toEqual([]); // price 0 only for open prices
    expect(MAX_ITEMS).toBe(2000);
  });
  it('a size is its own line at its own price; open prices are typed', () => {
    let cart = addItem(emptyCart('USD'), ITEMS[1] as QuickItem, ITEMS[1]?.variants?.[1]);
    cart = addItem(cart, ITEMS[1] as QuickItem, ITEMS[1]?.variants?.[1]);
    cart = addItem(cart, ITEMS[1] as QuickItem, ITEMS[1]?.variants?.[0]);
    expect(cart.lines.map((l) => [l.name, l.qty, l.unit])).toEqual([['Latte (Large)', 2, 525n], ['Latte (Small)', 1, 400n]]);
    expect(addItem(emptyCart('USD'), ITEMS[3] as QuickItem).lines).toEqual([]); // no price: nothing added
  });
  it('CSV: export and import round trip; update by code or name; new categories; skipped rows say why; formulas are defused', () => {
    const csv = catalogueToCsv(c);
    expect(csv.split('\r\n')[0]).toBe('name,price,category,colour,code,variants,ask_price,favourite,hidden,options,stock'); // 0.8: options, stock
    expect(csv).toContain('Latte,4.75,Coffee,plain,,Small=4.00|Large=5.25,no,no,no,,');
    const back = importCsv(csv, { categories: [], items: [] }, 'USD');
    if ('error' in back) throw new Error(back.error);
    expect(back.added).toBe(6);
    expect(back.newCategories).toBe(2);
    expect(back.result.items.map((i) => [i.name, i.price, i.askPrice ?? false, i.hidden ?? false])).toEqual(ITEMS.map((i) => [i.name, i.price, i.askPrice ?? false, i.hidden ?? false]));
    const upd = importCsv('Name;Price;Code\nFlat white XL;5,00;fw\nTea;2.50;\n;3\nBun;\n=cmd|x;1', c, 'USD');
    if ('error' in upd) throw new Error(upd.error);
    expect(upd.updated).toBe(1);
    expect(upd.added).toBe(2);
    expect(upd.result.items.find((i) => i.id === 'a')?.name).toBe('Flat white XL');
    expect(upd.skipped.map((s) => s.line)).toEqual([4, 5]);
    expect(catalogueToCsv({ categories: [], items: [it_('z', '=SUM(A1)', '100')] })).toContain("'=SUM(A1)");
    expect(importCsv('price\n1', c, 'USD')).toHaveProperty('error');
    expect(parseCsv('a,"b ""q"", c"\r\n1,2')).toEqual([['a', 'b "q", c'], ['1', '2']]);
    const rep = importCsv('name,price\nOnly,1', c, 'USD', true);
    if ('error' in rep) throw new Error(rep.error);
    expect(rep.result.items.map((i) => i.name)).toEqual(['Only']);
  });
});

describe('the till with a catalogue (jsdom)', () => {
  it('tabs, favourites first, search with Enter, badges count all sizes, sizes and open prices ask first', () => {
    const { app, click, $ } = boot(new Store(seeded()));
    expect(app.view).toBe('till');
    expect([...document.querySelectorAll('[data-tab]')].map((b) => (b as HTMLElement).dataset.tab)).toEqual([TAB_FAV, 'c1', 'c2', TAB_OTHER, TAB_ALL]);
    expect(document.querySelectorAll('#sh-itemgrid [data-item]').length).toBe(1);
    click('[data-tab="c1"]');
    click('[data-item="b"]');
    expect($('#sh-itemsheet')?.textContent).toContain('Large');
    click('[data-variant="l"]');
    click('[data-item="b"]');
    click('[data-variant="s"]');
    expect($('[data-item="b"] .sh-item-q')?.textContent).toBe('2');
    click('[data-tab="c2"]');
    click('[data-item="d"]');
    ($('#sh-ask-price') as HTMLInputElement).value = '6.20';
    click('#sh-ask-add');
    expect(app.cart.lines.map((l) => [l.name, l.unit])).toEqual([['Latte (Large)', 525n], ['Latte (Small)', 400n], ['Cake of the day', 620n]]);
    expect(document.querySelector('[data-item="f"]')).toBeNull(); // hidden
    click('#sh-item-search-btn');
    const s = $('#sh-item-search') as HTMLInputElement;
    s.value = 'fw';
    s.dispatchEvent(new Event('input'));
    s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(app.cart.lines.some((l) => l.name === 'Flat white')).toBe(true);
    app.destroy();
  });
  it('full screen items: the slim bar counts and charges; the sale takes the room; full screen comes back for the next sale', () => {
    const { app, click, $ } = boot(new Store(seeded()));
    click('#sh-full');
    expect($('#sh-till')?.classList.contains('is-full')).toBe(true);
    expect($('#sh-fullbar')?.hidden).toBe(false);
    click('[data-item="a"]');
    click('[data-item="a"]');
    expect($('#sh-fullbar-n')?.textContent).toBe('2 items');
    expect($('#sh-fullbar-charge')?.textContent).toBe('Charge $9.00');
    click('#sh-fullbar-charge');
    expect(app.fullItems).toBe(false);
    click('#sh-mark');
    click('#sh-new');
    expect(app.fullItems).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(app.fullItems).toBe(false);
    app.destroy();
  });
  it('Catalogue manager: add a category, bulk move and price change, delete two-tap, CSV export', async () => {
    const { app, click, $, downloads } = boot(new Store(seeded()));
    app.openCatalogue(null);
    expect(app.view).toBe('catalogue');
    ($('#sh-cat-new') as HTMLInputElement).value = 'Drinks';
    click('#sh-cat-add');
    expect(app.categories.map((c) => c.name)).toEqual(['Coffee', 'Food', 'Drinks']);
    click('[data-cat="*all"]');
    (document.querySelector('[data-item="e"] .sh-tick') as HTMLInputElement).click();
    (document.querySelector('[data-item="c"] .sh-tick') as HTMLInputElement).click();
    expect($('#sh-bulk')?.textContent).toContain('2 selected');
    const mv = $('#sh-bulk-move') as HTMLSelectElement;
    mv.value = app.categories[2]!.id;
    mv.dispatchEvent(new Event('change'));
    expect(app.items.find((i) => i.id === 'e')?.category).toBe(app.categories[2]!.id);
    ($('#sh-bulk-pct') as HTMLInputElement).value = '+10';
    click('#sh-bulk-pct-go');
    expect(app.items.find((i) => i.id === 'c')?.price).toBe('413');
    click('#sh-bulk-del');
    expect(app.items.length).toBe(6);
    click('#sh-bulk-del');
    expect(app.items.length).toBe(4);
    click('#sh-cat-export');
    expect(downloads[0]?.name).toMatch(/catalogue\.csv$/);
    click('#sh-cat-back');
    expect(app.view).toBe('till');
    app.destroy();
  });
});

describe('staff', () => {
  it('off by default; names need a manager with a PIN before roles turn on; backups carry no PIN hashes', async () => {
    expect(DEFAULT_CONFIG.staff.on).toBe(false);
    const pin = await hashPin('1234', 1000);
    expect(sanitizeStaff({ on: true, roles: true, people: [{ id: 'p1', name: 'Sam', role: 'staff', pin }] }).roles).toBe(false);
    const st = sanitizeStaff({ on: true, roles: true, people: [{ id: 'p1', name: 'Ana', role: 'manager', pin }, { id: 'p2', name: ' Sam ', role: 'x', pin: null }] });
    expect(st).toMatchObject({ on: true, roles: true });
    expect(st.people.map((p) => [p.name, p.role])).toEqual([['Ana', 'manager'], ['Sam', 'staff']]);
    expect(staffForBackup(st).people.every((p) => p.pin === null)).toBe(true);
    const text = makeBackup({ config: { ...sanitizeConfig({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS }), staff: st }, items: [], sales: [] }, T0);
    expect(text).not.toContain(pin.hash);
  });
  it('the name goes on the sale, the receipt, the day report; roles: Settings needs a manager PIN', async () => {
    const pin = await hashPin('1234', 1000);
    const staff = { on: true, roles: true, people: [{ id: 'p1', name: 'Ana', role: 'manager', pin }, { id: 'p2', name: 'Sam', role: 'staff', pin: null }] };
    const { app, click, $ } = boot(new Store(seeded({ staff } as unknown as Partial<Config>)));
    expect($('#sh-serving')?.textContent).toContain('Who is serving?');
    click('#sh-serving');
    click('[data-person="p2"]');
    expect(app.serving()?.name).toBe('Sam');
    click('[data-item="a"]');
    click('#sh-charge');
    click('#sh-mark');
    const s = app.sales[0]!;
    expect(s.staff).toBe('Sam');
    expect(s.log?.map((e) => [e.ev, e.by])).toEqual([['mark', 'Sam']]);
    expect(receiptOf(s, app.cfg).facts.some((f) => f.value === 'Sam')).toBe(true);
    const r = dayReport(app.sales, T0);
    expect(r.staff).toEqual([{ name: 'Sam', count: 1, amount: BigInt(s.fiatMinor!) }]);
    expect(closeDayLines(r, 'X', String, String).join('\n')).toContain('By staff');
    app.openSettings(document.body);
    expect($('#sh-pin')?.textContent).toContain("A manager's PIN is needed");
    app.destroy();
  });
});

describe('IndexedDB store and the move from 0.5 (real 0.5.0 fixtures)', () => {
  it('moves settings, items and every sale, reads them back, keeps the old copy, and does it once', async () => {
    const f = fixture('shop-0.5.0-small.json');
    const ls = lsFrom(f.localStorage);
    const db = new MemoryDb();
    const st = await Store.open(ls, db, T0);
    expect(st.mode).toBe('idb');
    const old = JSON.parse(f.localStorage[KEYS.sales]!) as Sale[];
    expect(await db.countSales()).toBe(old.length);
    for (const s of old) expect(await db.getSale(s.id)).toEqual(s);
    expect(st.loadConfig().shopName).toBe('Corner Coffee');
    expect(st.loadItems().length).toBe(8);
    expect(ls.getItem(KEYS.sales)).toBe(f.localStorage[KEYS.sales]); // old copy kept
    const meta = (await db.get<Meta>('meta'))!;
    expect(meta).toMatchObject({ schema: 2, migratedFrom: '0.5', legacySales: 3 }); // 0.8: a moved 0.5 shop starts at schema 2
    // A second open does not move again (a sale deleted from the database stays deleted).
    await db.deleteSales([old[0]!.id]);
    await Store.open(ls, db, T0 + 1000);
    expect(await db.countSales()).toBe(old.length - 1);
  });
  it('a full 0.5 store (2000 sales): all moved, and the till opens on the last 7 days', async () => {
    const f = fixture('shop-0.5.0-full.json');
    const db = new MemoryDb();
    const old = JSON.parse(f.localStorage[KEYS.sales]!) as Sale[];
    const now = old[old.length - 1]!.createdAt + 3600_000;
    const st = await Store.open(lsFrom(f.localStorage), db, now);
    expect(await db.countSales()).toBe(2000);
    expect(st.salesCount()).toBe(2000);
    const from = windowStart(now);
    expect(st.loadSales().length).toBe(old.filter((s) => s.createdAt >= from || s.status === 'waiting' || s.status === 'expired').length);
  });
  it('if anything does not read back the same, nothing is recorded and the till keeps localStorage', async () => {
    const f = fixture('shop-0.5.0-small.json');
    const db = new MemoryDb();
    const orig = db.getSale.bind(db);
    db.getSale = async (id) => {
      const s = await orig(id);
      return s ? { ...s, note: 'changed' } : s;
    };
    const st = await Store.open(lsFrom(f.localStorage), db, T0);
    expect(st.mode).toBe('local');
    expect(st.dbProblem).toContain('did not read back');
    expect(await db.get('meta')).toBeUndefined();
    expect(st.loadSales().length).toBe(3);
  });
  it('sales an old 0.5 tab adds after the move are brought over at the next open', async () => {
    const f = fixture('shop-0.5.0-small.json');
    const ls = lsFrom(f.localStorage);
    const db = new MemoryDb();
    await Store.open(ls, db, T0);
    const late = sale({ id: 'late1', createdAt: T0 + 5000 });
    ls.setItem(KEYS.sales, JSON.stringify([...JSON.parse(ls.getItem(KEYS.sales)!), late]));
    await Store.open(ls, db, T0 + 10_000);
    expect(await db.getSale('late1')).toEqual(late);
  });
  it('the old copy is removed only 30 days after the move and after a backup', async () => {
    const ls = lsFrom(fixture('shop-0.5.0-small.json').localStorage);
    const db = new MemoryDb();
    await Store.open(ls, db, T0);
    await Store.open(ls, db, T0 + 31 * 86_400_000);
    expect(ls.getItem(KEYS.sales)).not.toBeNull();
    ls.setItem(KEYS.ui, JSON.stringify({ backupAt: T0 + 32 * 86_400_000 }));
    const st = await Store.open(ls, db, T0 + 33 * 86_400_000);
    await st.flush();
    expect(ls.getItem(KEYS.sales)).toBeNull();
    expect(await db.countSales()).toBe(3);
    expect((await db.get<Meta>('meta'))?.legacyRemovedAt).toBe(T0 + 33 * 86_400_000);
  });
  it('a damaged record is counted, not shown; the till says to restore', async () => {
    const db = new MemoryDb();
    await db.set('meta', { schema: 1, createdAt: T0 });
    await db.set('config', { ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet' });
    await db.putSales([sale(), { id: 'bad', createdAt: T0 } as unknown as Sale]);
    const st = await Store.open(mem(), db, T0);
    expect(st.damaged).toBe(1);
    expect(st.loadSales().length).toBe(1);
    const { $ } = boot(st);
    expect($('#sh-damaged')?.textContent).toContain('could not be read');
  });
  it('writes only what changed, in order; a full disk shows a notice and the till keeps going', async () => {
    const db = new MemoryDb();
    const st = await Store.open(seeded(), db, T0);
    const { app, click, $ } = boot(st);
    const put = vi.spyOn(db, 'putSales');
    click('[data-item="a"]');
    click('#sh-charge');
    click('#sh-mark');
    await st.flush();
    expect(put.mock.calls.map((c) => c[0].length)).toEqual([1, 1]);
    db.failWrites = true;
    click('#sh-new');
    click('[data-item="a"]');
    click('#sh-charge');
    await st.flush();
    expect(st.full).toBe(true);
    expect($('#sh-store-note')?.textContent).toContain('out of storage space');
    db.failWrites = false;
    click('#sh-mark');
    await st.flush();
    expect(st.full).toBe(false);
    expect(await db.countSales()).toBe(2);
    app.destroy();
  });
});

describe('backups, restore, transfer code, archive', () => {
  it('a full backup has every sale (also the archive and days not in memory) and no PIN', async () => {
    const db = new MemoryDb();
    const st = await Store.open(seeded({ pin: await hashPin('1111', 1000) }), db, T0);
    const old = Array.from({ length: 30 }, (_, i) => sale({ id: 'o' + i, createdAt: T0 - (200 + i) * 86_400_000 }));
    await db.putSales(old);
    const { app, downloads } = boot(st);
    await app.care.backupDownload();
    const r = parseBackup(downloads[0]!.text);
    if (!r.ok) throw new Error(r.reason);
    expect(r.info.version).toBe(2);
    expect(r.data.sales.length).toBe(30);
    expect(r.data.categories?.length).toBe(2);
    expect(downloads[0]!.text).not.toContain('"pin":{');
    // archive the old months: still in the backup and in searches
    const ms = await app.care.archivableMonths();
    expect(ms.length).toBeGreaterThan(0);
    for (const m of ms) await app.care.archiveMonth(m);
    expect(await db.countSales()).toBe(0);
    const again = parseBackup((await app.care.backupText()).text);
    expect(again.ok && again.data.sales.length).toBe(30);
    expect((await app.care.search((s) => s.id === 'o7')).hits.length).toBe(1);
    const chk = await app.care.selfCheck();
    expect(chk).toMatchObject({ bad: 0, archived: 30, badArchive: 0, config: true });
    app.destroy();
  });
  it('restore: a preview, Merge keeps both and the further-along copy, a safety copy first, Undo puts it back', async () => {
    const db = new MemoryDb();
    const st = await Store.open(seeded(), db, T0);
    const mine = sale({ id: 'x1', status: 'waiting' });
    await db.putSales([mine, sale({ id: 'x2' })]);
    await st.reload(T0);
    const { app, click, $ } = boot(st);
    const file = makeBackup({ config: { ...app.cfg, shopName: 'From file' }, items: [ITEMS[0]!], categories: [], sales: [{ ...mine, status: 'paid' }, sale({ id: 'y1' })] }, T0);
    const { openRestore } = await import('../src/ui-data.js');
    openRestore(app, file, null);
    expect($('#sh-rs-table')?.textContent).toContain('From file');
    click('#sh-rs-merge');
    click('#sh-rs-go');
    await sleep(30);
    expect(await db.countSales()).toBe(3);
    expect((await db.getSale('x1'))?.status).toBe('paid');
    expect(app.cfg.shopName).toBe('From file');
    expect((await db.snapshots()).length).toBe(1);
    // undo
    openRestore(app, (await db.snapshots())[0]!.text, null, true);
    click('#sh-rs-go');
    await sleep(30);
    expect(await db.countSales()).toBe(2);
    expect(app.items.length).toBe(6);
    app.destroy();
  });
  it('mergeSales keeps the copy that is further along (paid beats waiting; a refund note beats none)', () => {
    const a = sale({ id: 'm', status: 'waiting' });
    const b = logged({ ...a, status: 'paid' }, { at: T0 + 1, ev: 'paid' });
    expect(mergeSales([b], [a])[0]?.status).toBe('paid');
    expect(mergeSales([a], [b])[0]?.status).toBe('paid');
  });
  it('transfer code: settings and catalogue, no PIN; a broken code is refused', async () => {
    const { app } = boot(new Store(seeded({ pin: await hashPin('1111', 1000) })));
    const code = await app.care.transferCode();
    expect(code.startsWith('DOGESHOP1.')).toBe(true);
    expect(code.length).toBeLessThan(6000);
    const r = await DataCare.readTransferCode(code);
    expect(r?.items.length).toBe(6);
    expect(r?.config.pin).toBeNull();
    expect(r?.categories.length).toBe(2);
    expect(await DataCare.readTransferCode(code.slice(0, -10))).toBeNull();
    app.destroy();
  });
  it('months: keys, ranges across daylight saving, monthly CSV export', async () => {
    const [a, b] = monthRange(new Date(2026, 2, 15).getTime());
    expect(new Date(a).getDate()).toBe(1);
    expect(new Date(b).getMonth()).toBe(3);
    expect(monthKey(new Date(2026, 10, 30, 23, 59).getTime())).toBe('2026-11');
    const db = new MemoryDb();
    const st = await Store.open(seeded(), db, T0);
    await db.putSales([sale({ id: 'n1' }), sale({ id: 'o1', createdAt: new Date(2026, 9, 3).getTime() })]);
    const { app, downloads } = boot(st);
    expect(await app.care.months()).toEqual(['2026-11', '2026-10']);
    const { monthExport } = await import('../src/ui-data.js');
    await monthExport(app, '2026-10', 'csv');
    expect(downloads[0]?.name).toBe('dogecoin-sales-2026-10.csv');
    expect(downloads[0]?.text.trim().split('\n').length).toBe(2);
    app.destroy();
  });
});

describe('weeks of use', () => {
  it('hours on the customer view with fake time: timers do not pile up, the DOM does not grow, midnight rolls over', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const clock = { t: new Date(2026, 10, 27, 21, 0).getTime() };
      const db = new MemoryDb();
      const st = await Store.open(seeded(), db, clock.t);
      const { app, click } = boot(st, clock);
      click('[data-item="a"]');
      click('#sh-charge');
      app.showCustomer(true);
      const timers0 = vi.getTimerCount();
      const nodes0 = document.getElementsByTagName('*').length;
      for (let i = 0; i < 6 * 3600; i++) {
        clock.t += 1000;
        vi.advanceTimersByTime(1000);
      }
      expect(vi.getTimerCount()).toBeLessThanOrEqual(timers0 + 3);
      expect(document.getElementsByTagName('*').length).toBeLessThan(nodes0 + 50);
      // past midnight: today's numbers start again
      expect(app.todayDay).toBe(startOfDay(clock.t));
      expect(app.activeSale()?.status).toBe('expired');
      app.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
  it('a new version waits while a sale is open and starts after 20 idle seconds', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const clock = { t: T0 };
      const { app, click } = boot(new Store(seeded()), clock);
      const apply = vi.fn();
      click('[data-item="a"]');
      app.updateReady = apply;
      for (let i = 0; i < 60; i++) {
        clock.t += 1000;
        vi.advanceTimersByTime(1000);
      }
      expect(apply).not.toHaveBeenCalled();
      app.clearSale();
      for (let i = 0; i < 25; i++) {
        clock.t += 1000;
        vi.advanceTimersByTime(1000);
      }
      expect(apply).toHaveBeenCalledTimes(1);
      app.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
  it('the rate: every 5 minutes when idle, every minute while selling (inside the free budget)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const clock = { t: T0 };
      let calls = 0;
      const fetchFn = async () => {
        calls++;
        return new Response(JSON.stringify({ dogecoin: { usd: 0.2, last_updated_at: Math.floor(clock.t / 1000) } }), { status: 200 });
      };
      const { app, click } = boot(new Store(seeded({ manualRates: {} })), clock, { fetchFn: fetchFn as never });
      await vi.advanceTimersByTimeAsync(10);
      calls = 0;
      for (let i = 0; i < 60; i++) {
        clock.t += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
      }
      expect(calls).toBe(12); // an idle hour
      calls = 0;
      click('[data-tab="*all"]');
      click('[data-item="a"]');
      for (let i = 0; i < 60; i++) {
        clock.t += 60_000;
        await vi.advanceTimersByTimeAsync(60_000);
      }
      expect(calls).toBeGreaterThanOrEqual(59); // a busy hour: once a minute
      expect(calls).toBeLessThanOrEqual(61);
      app.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
  it('hundreds of sales in a day: Today and the day report stay correct', async () => {
    const db = new MemoryDb();
    const st = await Store.open(seeded(), db, T0);
    const day = startOfDay(T0);
    const list = Array.from({ length: 600 }, (_, i) => sale({ id: 'd' + i, createdAt: day + 8 * 3600_000 + i * 50_000, fiatMinor: '450' }));
    await db.putSales(list);
    await st.reload(day + 17 * 3600_000);
    const clock = { t: day + 17 * 3600_000 };
    const { app, click, $ } = boot(st, clock);
    click('#sh-sales');
    expect($('#sh-total-count')?.textContent).toBe('600');
    expect(document.querySelectorAll('#sh-list li').length).toBe(600);
    app.destroy();
  });
  it('a second tab of the same till is noticed', () => {
    const posted: unknown[] = [];
    class FakeBC {
      onmessage: ((e: MessageEvent) => void) | null = null;
      static all: FakeBC[] = [];
      constructor() {
        FakeBC.all.push(this);
      }
      postMessage(d: unknown) {
        posted.push(d);
        for (const o of FakeBC.all) if (o !== this) o.onmessage?.({ data: d } as MessageEvent);
      }
      close() {}
    }
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeBC;
    try {
      const a = boot(new Store(seeded()));
      const other = new FakeBC();
      other.postMessage({ type: 'hello', id: 'other' });
      expect(document.getElementById('sh-twotabs')?.textContent).toContain('another tab');
      a.app.destroy();
    } finally {
      delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    }
  });
  it('isSale accepts the 0.6 fields and refuses bad ones', () => {
    expect(isSale(sale({ staff: 'Sam', log: [{ at: 1, ev: 'mark', by: 'Sam' }], updatedAt: 2 }))).toBe(true);
    expect(isSale(sale({ log: [{ at: 1 } as never] }))).toBe(false);
  });
});

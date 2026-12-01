// @vitest-environment jsdom
/** Shop 0.7.0: full screen pages, starter catalogues, undo, barcode scanners, the customer display, logo, receipts, reports, calm "checking paused". */
import { describe, expect, it, vi } from 'vitest';
import { ShopApp } from '../src/app.js';
import { Store, KEYS, isLogo, MAX_LOGO } from '../src/store.js';
import { DEFAULT_CONFIG, sanitizeConfig, type Config } from '../src/config.js';
import { DEMO_ADDRESS } from '../src/demo.js';
import { sanitizeItems, type QuickItem } from '../src/cart.js';
import { sanitizeCategories, type Category } from '../src/catalogue.js';
import { fullCols, fullLayout, fullMinH, pageAt, FULL_MAX_H } from '../src/full.js';
import { itemByCode, ScanReader, SCAN_GAP_MS } from '../src/scan.js';
import { sampleCount, SHOP_KINDS, starterCatalogue, starterSize, withoutSamples } from '../src/starter.js';
import { categoryTotals, closeDayLines, dayReport } from '../src/history.js';
import { makeBackup, parseBackup } from '../src/backup.js';
import { receiptOf, receiptText } from '../src/receipt.js';
import { isDisplayUrl, drawDisplay, type DisplaySnapshot } from '../src/display.js';
import { weekRange } from '../src/ui-data.js';
import type { Sale } from '../src/sale.js';
import type { StorageLike } from '../shared/storage.js';
import type { WakeLock } from '../src/pwa.js';

const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const T0 = new Date(2026, 10, 27, 14, 5, 0).getTime();
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const it_ = (id: string, name: string, price: string, extra: Partial<QuickItem> = {}): QuickItem => ({ id, name, price, currency: 'USD', colour: '', ...extra });
const cats: Category[] = [{ id: 'c1', name: 'Coffee', colour: 'yellow' }, { id: 'c2', name: 'Food', colour: 'red' }];
const ITEMS: QuickItem[] = [it_('a', 'Flat white', '450', { category: 'c1', code: 'FW' }), it_('b', 'Croissant', '375', { category: 'c2', code: '4006381333931' }), it_('c', 'Gift card', '1000')];
const many = (n: number): QuickItem[] => Array.from({ length: n }, (_, k) => it_('m' + k, 'Item ' + k, String(100 + k)));

function sale(p: Partial<Sale> = {}): Sale {
  return { id: 's' + Math.random().toString(36).slice(2, 10), createdAt: T0, status: 'paid', address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', fiatMinor: '900', rateE8: '20000000', baseKoinu: '4500000000', tag: 1, koinu: '4500000001', note: '', needConfirmations: 1, ...p };
}
function seeded(cfg: Partial<Config> = {}, items: QuickItem[] = ITEMS, categories: Category[] = cats) {
  const s = mem();
  s.setItem(KEYS.config, JSON.stringify({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', manualRates: { USD: '20000000' }, ...cfg }));
  s.setItem(KEYS.items, JSON.stringify(items));
  s.setItem(KEYS.categories, JSON.stringify(categories));
  return s;
}
function boot(storage: StorageLike, extra: Partial<ConstructorParameters<typeof ShopApp>[0]> = {}) {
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
    store: new Store(storage),
    fetchFn: async () => {
      throw new TypeError('offline');
    },
    printRoot: document.getElementById('p') as HTMLElement,
    wake: { set: () => undefined, supported: true, held: false } as unknown as WakeLock,
    now: () => T0,
    online: () => true,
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
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  return { app, click, $, key };
}

describe('full screen items: tiles sized to the screen', () => {
  it('3 to 6 columns by width (2 only on very narrow screens), one fewer with Larger text', () => {
    expect([280, 393, 600, 820, 1180, 1440].map((w) => fullCols(w))).toEqual([2, 3, 4, 5, 6, 6]);
    expect(fullCols(393, true)).toBe(2);
    expect(fullCols(1180, true)).toBe(5);
    expect(fullMinH(393)).toBe(92);
    expect(fullMinH(1180, true)).toBe(128);
  });
  it('rows fill the height; a short catalogue gets tall tiles (never over the maximum)', () => {
    const ipad = fullLayout(1160, 540, 24);
    expect(ipad).toMatchObject({ cols: 6, rows: 4, per: 24, pages: 1 });
    expect(ipad.tileH).toBeGreaterThanOrEqual(112);
    expect(4 * ipad.tileH + 3 * 10).toBeLessThanOrEqual(540);
    const few = fullLayout(1160, 540, 8);
    expect(few.tileH).toBe(FULL_MAX_H);
    expect(fullLayout(1160, 540, 1).tileH).toBe(FULL_MAX_H);
  });
  it('more items than fit: pages of the same size (tiles never shrink as the catalogue grows)', () => {
    const a = fullLayout(1160, 540, 24);
    const b = fullLayout(1160, 540, 200);
    expect(b.pages).toBe(Math.ceil(200 / b.per));
    expect(b.tileH).toBe(a.tileH);
    expect(pageAt(0, 1000, 3)).toBe(0);
    expect(pageAt(1490, 1000, 3)).toBe(1);
    expect(pageAt(9000, 1000, 3)).toBe(2);
    expect(pageAt(10, 0, 3)).toBe(0);
  });
  it('the till draws pages, dots and arrows; the bar lists the sale with "−"; full screen is remembered', () => {
    const storage = seeded({}, many(60), []);
    const { app, click, $ } = boot(storage);
    click('#sh-full');
    expect(app.fullItems).toBe(true);
    expect(new Store(storage).loadUi().fullItems).toBe(true);
    const pages = document.querySelectorAll('#sh-itemgrid .sh-page');
    expect(pages.length).toBeGreaterThan(1);
    expect(document.querySelectorAll('#sh-itemgrid [data-item]').length).toBe(60);
    expect(($('#sh-pagenav') as HTMLElement).hidden).toBe(false);
    expect(($('#sh-page-prev') as HTMLButtonElement).disabled).toBe(true);
    click('#sh-page-next');
    expect(app.fullPage).toBe(1);
    click('[data-item="m0"]');
    click('[data-item="m0"]');
    click('[data-item="m1"]');
    const chips = Array.from(document.querySelectorAll('#sh-fstrip .sh-fchip')).map((n) => n.textContent);
    expect(chips).toEqual(['×Item 1', '−2× Item 0']);
    click('[data-minus]');
    expect(app.cart.lines.map((l) => l.name)).toEqual(['Item 0']);
    expect($('#sh-undo')?.textContent).toContain('Item 1 removed');
    click('#sh-undo-act');
    expect(app.cart.lines.map((l) => `${l.qty} ${l.name}`)).toEqual(['2 Item 0', '1 Item 1']);
    app.destroy();
    // a new start on this device opens in full screen
    const again = boot(storage);
    expect(again.app.fullItems).toBe(true);
    expect(again.$('#sh-fullbar')?.hidden).toBe(false);
    again.click('#sh-full');
    expect(new Store(storage).loadUi().fullItems).toBe(false);
    again.app.destroy();
  });
});

describe('starter catalogues', () => {
  it('six shop kinds, each with categories, favourites and prices in the shop currency', () => {
    expect(SHOP_KINDS.length).toBe(6);
    for (const k of SHOP_KINDS) {
      const c = starterCatalogue(k, 'EUR', 'x');
      expect(c.items.length).toBe(starterSize(k));
      expect(c.items.length).toBeGreaterThanOrEqual(10);
      expect(c.items.every((i) => i.sample && i.currency === 'EUR' && c.categories.some((x) => x.id === i.category))).toBe(true);
      expect(c.items.some((i) => i.favourite)).toBe(true);
      // what is stored reads back the same (flags kept)
      expect(sanitizeItems(JSON.parse(JSON.stringify(c.items)))).toEqual(c.items);
      expect(sanitizeCategories(JSON.parse(JSON.stringify(c.categories)))).toEqual(c.categories);
    }
    const doge = starterCatalogue('cafe', 'DOGE', 'y');
    expect(doge.items[0]?.price).toBe('3000000000'); // a $3.00 espresso is 30 DOGE
    expect(starterCatalogue('bar', 'USD', 'z').items[0]?.variants?.map((v) => `${v.name} ${v.price}`)).toEqual(['Half 400', 'Pint 600']);
  });
  it('"Remove sample items" keeps the owner\'s own and edited items, and categories still in use', () => {
    const st = starterCatalogue('bakery', 'USD', 'b');
    const mine = it_('own', 'Wedding cake', '9000');
    const edited = { ...(st.items[0] as QuickItem), name: 'Our sourdough' };
    delete edited.sample;
    const items = [edited, ...st.items.slice(1), mine];
    expect(sampleCount(items)).toBe(st.items.length - 1);
    const r = withoutSamples(items, st.categories);
    expect(r.items.map((i) => i.name)).toEqual(['Our sourdough', 'Wedding cake']);
    expect(r.categories.map((c) => c.name)).toEqual(['Bread']);
    expect(r.removed).toBe(st.items.length - 1);
  });
});

describe('full screen: repeat and samples after the first sale', () => {
  it('the empty bar offers "Repeat last sale"; the sample line moves into Edit items once the shop has sold', () => {
    const st = starterCatalogue('cafe', 'USD', 'q');
    const storage = seeded({ tips: false }, st.items, st.categories);
    const { app, click, $ } = boot(storage);
    expect($('#sh-samples')).not.toBeNull();
    click('#sh-full');
    click('[data-tab="*all"]');
    click(`[data-item="${st.items[0]?.id}"]`);
    app.charge();
    app.markPaid(app.activeId as string);
    app.newSale();
    expect(app.fullItems).toBe(true);
    expect($('#sh-samples')).toBeNull();
    expect($('#sh-full-repeat')?.textContent).toMatch(/^Repeat last sale · \$3\.\d\d$/);
    click('#sh-full-repeat');
    expect(app.cart.lines.map((l) => l.name)).toEqual(['Espresso']);
    app.setFullItems(false);
    click('#sh-items-edit');
    expect($('#sh-samples-remove')?.textContent).toBe('Remove sample items');
    app.destroy();
  });
});

describe('undo', () => {
  it('Clear brings the whole sale back with Undo (items, typed amount, note, discount)', () => {
    const { app, click } = boot(seeded());
    click('#sh-tab-items');
    click('[data-tab="*all"]');
    click('[data-item="a"]');
    click('[data-item="b"]');
    app.note = 'table 4';
    app.setDiscount({ kind: 'pct', bp: 1000 });
    click('#sh-clear-sale');
    expect(app.cart.lines.length).toBe(0);
    click('#sh-undo-act');
    expect(app.cart.lines.map((l) => l.name)).toEqual(['Flat white', 'Croissant']);
    expect(app.note).toBe('table 4');
    expect(app.discount).toEqual({ kind: 'pct', bp: 1000 });
    app.destroy();
  });
  it('the line put back keeps its place', () => {
    const { app, click } = boot(seeded());
    click('#sh-tab-items');
    click('[data-tab="*all"]');
    for (const i of ['a', 'b', 'c']) click(`[data-item="${i}"]`);
    const key = app.cart.lines[1]?.key as string;
    app.setLineQty(key, 0);
    click('#sh-undo-act');
    expect(app.cart.lines.map((l) => l.name)).toEqual(['Flat white', 'Croissant', 'Gift card']);
    app.destroy();
  });
});

describe('barcode scanners', () => {
  it('fast keys ending with Enter are a code; a person typing is not', () => {
    const r = new ScanReader();
    let tm = 1000;
    for (const k of '4006381333931') expect(r.feed(k, (tm += 8), '')).toBeNull();
    expect(r.feed('Enter', (tm += 8), '')).toEqual({ code: '4006381333931', entryBefore: '' });
    // typed by hand: 150 ms apart
    for (const k of '1234') r.feed(k, (tm += 150), '');
    expect(r.feed('Enter', (tm += 150), '')).toBeNull();
    // too short
    for (const k of '12') r.feed(k, (tm += 5), '');
    expect(r.feed('Enter', (tm += 5), '')).toBeNull();
    // a slow key in the middle starts again
    r.feed('9', (tm += 5), '7');
    r.feed('9', (tm += SCAN_GAP_MS + 30), '79');
    for (const k of 'FW01') r.feed(k, (tm += 5), '');
    expect(r.feed('Enter', (tm += 5), '')?.code).toBe('9FW01');
    expect(itemByCode(ITEMS, 'fw')?.name).toBe('Flat white');
    expect(itemByCode(ITEMS, '4006 3813 33931')?.name).toBe('Croissant');
    expect(itemByCode(ITEMS, 'nope')).toBeUndefined();
  });
  it('on the till a scan adds the item; the scanned digits never end up in the amount', () => {
    let clock = 1000;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const { app, key } = boot(seeded());
    key('5');
    expect(app.entry).toBe('5');
    clock += 900;
    for (const k of '4006381333931') {
      clock += 7;
      key(k);
    }
    key('Enter');
    // as with a tapped tile, the amount typed before becomes its own line; the scanned digits are not in it
    expect(app.cart.lines.map((l) => `${l.name} ${l.unit}`)).toEqual(['Amount 500', 'Croissant 375']);
    expect(app.entry).toBe('');
    key('7');
    clock += 900;
    for (const k of '99999999') {
      clock += 7;
      key(k);
    }
    key('Enter');
    expect(app.entry).toBe('7');
    expect(document.getElementById('sh-undo')?.textContent).toContain('No item has the code 99999999');
    app.destroy();
    spy.mockRestore();
  });
  it('codes up to 24 characters are kept (EAN-13, UPC, own codes)', () => {
    expect(sanitizeItems([{ ...ITEMS[0], code: '0123456789012345678901234567' }])[0]?.code).toBe('012345678901234567890123');
  });
});

describe('the customer screen and the display window', () => {
  it('the display window is only ?display; it draws what the till sends', () => {
    expect(isDisplayUrl('?display')).toBe(true);
    expect(isDisplayUrl('?display=1')).toBe(true);
    expect(isDisplayUrl('')).toBe(false);
    const host = document.createElement('div');
    const base: DisplaySnapshot = { v: 1, kind: 'idle', shop: 'Corner Coffee', line: '', logo: LOGO, theme: 'light', lines: [], total: '', doge: '', link: '', step: 0, note: '', thanks: '' };
    drawDisplay(host, base);
    expect(host.textContent).toContain('Welcome');
    expect(host.querySelector('.sh-d-logo')?.getAttribute('src')).toBe(LOGO);
    drawDisplay(host, { ...base, kind: 'pay', total: '$13.80', doge: '69.00000001', link: 'dogecoin:D?amount=69.00000001', step: 1 });
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.querySelector('[aria-current="step"]')?.textContent).toContain('Payment seen');
    drawDisplay(host, { ...base, kind: 'paid', total: '$13.80', thanks: 'See you tomorrow!' });
    expect(host.textContent).toContain('Paid, thank you');
    expect(host.textContent).toContain('See you tomorrow!');
    drawDisplay(host, null);
    expect(host.textContent).toContain('Customer display');
  });
  it('the till\'s snapshot follows the sale: idle, cart (with tax), pay, paid', () => {
    const { app, click } = boot(seeded({ taxBp: 1000, receiptFooter: 'See you tomorrow!' }));
    expect(app.displaySnapshot().kind).toBe('idle');
    click('#sh-tab-items');
    click('[data-item="a"]');
    const c = app.displaySnapshot();
    expect(c.kind).toBe('cart');
    expect(c.lines.map((l) => `${l.n} ${l.t}`)).toEqual(['Flat white $4.50', 'Tax $0.45']);
    expect(c.total).toBe('$4.95');
    app.charge();
    const p = app.displaySnapshot();
    expect(p.kind).toBe('pay');
    expect(p.link).toMatch(/^dogecoin:/);
    expect(p.step).toBe(0);
    app.markPaid(app.activeId as string);
    const d = app.displaySnapshot();
    expect(d.kind).toBe('paid');
    expect(d.thanks).toBe('See you tomorrow!');
    app.destroy();
  });
  it('the customer screen shows the logo, the steps and the shop\'s thank-you line', () => {
    const storage = seeded({ receiptFooter: 'See you tomorrow!', tips: false });
    storage.setItem(KEYS.logo, LOGO);
    const { app, click, $ } = boot(storage, { online: () => true });
    click('#sh-tab-items');
    click('[data-item="a"]');
    app.charge();
    app.showCustomer(true);
    expect($('.sh-c-logo')?.getAttribute('src')).toBe(LOGO);
    app.markPaid(app.activeId as string);
    expect($('#sh-c-msg')?.textContent).toBe('See you tomorrow!');
    app.destroy();
  });
});

describe('logo, receipts, backups', () => {
  it('a logo is a small PNG/JPEG/WebP data URL, kept on the device and in backups', () => {
    expect(isLogo(LOGO)).toBe(true);
    expect(isLogo('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isLogo('https://example.com/logo.png')).toBe(false);
    expect(isLogo('data:image/png;base64,' + 'A'.repeat(MAX_LOGO))).toBe(false);
    const s = new Store(mem());
    expect(s.saveLogo(LOGO)).toBe(true);
    expect(s.loadLogo()).toBe(LOGO);
    s.saveLogo('');
    expect(s.loadLogo()).toBe('');
    const cfg = sanitizeConfig({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS });
    const b = parseBackup(makeBackup({ config: cfg, items: [], sales: [], logo: LOGO }, T0));
    expect(b.ok && b.data.logo).toBe(LOGO);
    const none = parseBackup(makeBackup({ config: cfg, items: [], sales: [] }, T0));
    expect(none.ok && 'logo' in none.data).toBe(false);
  });
  it('receipts carry the logo and the tax number; the text has the tax number', () => {
    const r = receiptOf(sale({ lines: [{ name: 'Latte', qty: 1, unit: '900' }] }), { shopName: 'Corner Coffee', receiptLine: '12 High Street', taxNumber: 'VAT 123', logo: LOGO });
    expect(r.logo).toBe(LOGO);
    expect(r.taxNumber).toBe('VAT 123');
    expect(receiptText(r, () => 'now').split('\n').slice(0, 3)).toEqual(['Corner Coffee', '12 High Street', 'VAT 123']);
    expect(receiptOf(sale(), 'Shop').logo).toBe('');
  });
  it('settings: tax number, left-handed and vibrate read back safely (0.6 settings get the defaults)', () => {
    const c = sanitizeConfig({ ...DEFAULT_CONFIG, taxNumber: '  VAT\u0007 9 ', leftHand: true, buzz: false });
    expect([c.taxNumber, c.leftHand, c.buzz]).toEqual(['VAT  9', true, false]);
    const old = sanitizeConfig({ version: 2, address: DEMO_ADDRESS });
    expect([old.taxNumber, old.leftHand, old.buzz]).toEqual(['', false, true]);
    expect(sanitizeConfig({ taxNumber: 'x'.repeat(80) }).taxNumber.length).toBe(40);
  });
  it('left-handed layout is a class on the app; Vibrate when paid can be turned off', () => {
    const buzz: unknown[] = [];
    const { app } = boot(seeded({ leftHand: true, buzz: false }), { vibrate: (p) => void buzz.push(p) });
    expect(app.app.classList.contains('is-left')).toBe(true);
    app.entry = '3';
    app.charge();
    app.applyUpdates([{ saleId: app.activeId as string, event: { type: 'mark', at: T0 } }]);
    expect(buzz).toEqual([]);
    app.destroy();
  });
});

describe('reports', () => {
  it('by category: names looked up in the catalogue, the rest as Other, most first', () => {
    const rows = [{ name: 'Flat white', qty: 3, amount: 1350n }, { name: 'Croissant', qty: 1, amount: 375n }, { name: 'Amount', qty: 1, amount: 500n }];
    expect(categoryTotals(rows, ITEMS, cats)).toEqual([{ name: 'Coffee', qty: 3, amount: 1350n }, { name: 'Other', qty: 1, amount: 500n }, { name: 'Food', qty: 1, amount: 375n }]);
    expect(categoryTotals(rows, ITEMS, [])).toEqual([]);
    expect(categoryTotals([{ name: 'Flat white (Large)', qty: 1, amount: 500n }], ITEMS, cats)).toEqual([{ name: 'Coffee', qty: 1, amount: 500n }]);
  });
  it('Close the day lists By category (when there is more than one), tips and By staff', () => {
    const sales = [sale({ lines: [{ name: 'Flat white', qty: 2, unit: '450' }], tip: '100', staff: 'Sam' }), sale({ lines: [{ name: 'Croissant', qty: 1, unit: '375' }], fiatMinor: '375', staff: 'Ana' })];
    const r = dayReport(sales, T0);
    const lines = closeDayLines(r, 'Corner Coffee', () => '', () => 'Friday', undefined, categoryTotals(r.items, ITEMS, cats));
    const i = lines.indexOf('By category');
    expect(lines.slice(i, i + 3)).toEqual(['By category', 'Coffee: $9.00', 'Food: $3.75']);
    expect(lines).toContain('Tips: $1.00');
    expect(lines).toContain('By staff');
  });
  it('the week runs Monday to Monday', () => {
    const [a, b] = weekRange(T0); // Friday 27 Nov 2026
    expect(new Date(a).getDay()).toBe(1);
    expect(new Date(a).getDate()).toBe(23);
    expect((b - a) / 86400000).toBeCloseTo(7, 1);
    expect(weekRange(new Date(2026, 10, 29, 23).getTime())[0]).toBe(a); // Sunday belongs to the same week
  });
  it('Today has This week and This month; Delete all sales offers a backup first', () => {
    const storage = seeded();
    storage.setItem(KEYS.sales, JSON.stringify([sale()]));
    const { app, click, $ } = boot(storage);
    app.view = 'today';
    app.render();
    expect($('#sh-week')?.textContent).toBe('This week');
    click('#sh-month');
    expect(document.getElementById('sh-day')?.textContent).toContain('November 2026');
    (document.getElementById('sh-day') as HTMLDialogElement).close();
    click('#sh-clear');
    expect($('#sh-clear-backupnow')?.textContent).toBe('Back up first');
    app.destroy();
  });
});

describe('calm when payment checking is paused', () => {
  it('the pill says Checking paused (not a red error), the line says what staff do', () => {
    const { app, $ } = boot(seeded({ network: 'mainnet', address: 'DCre8zdBPGGqin7Yzz2X3SEGGAJz8DJRev', server: 'https://example.org/api', serverChosen: true } as Partial<Config>));
    app.server = { state: 'bad', message: 'No answer from this server.' };
    app.updateStatus();
    expect($('#sh-server')?.textContent).toBe('Checking paused');
    expect($('#sh-server')?.className).not.toContain('is-bad');
    expect($('#sh-checkline')?.textContent).toContain('Mark as paid');
    expect($('#sh-checkline')?.getAttribute('title')).toBe('No answer from this server.');
    app.destroy();
  });
  it('Settings: the everyday part first; own server, exchange rate and language under Advanced, opened by a link into it', () => {
    const { app, $ } = boot(seeded());
    app.openSettings(document.body, 'sh-s-ownserver');
    return new Promise<void>((done) => setTimeout(() => {
      const adv = $('#sh-s-adv') as HTMLDetailsElement;
      expect(adv.open).toBe(true);
      expect(adv.querySelector('#sh-s-ownserver')).not.toBeNull();
      expect(adv.querySelector('#sh-s-rate')).not.toBeNull();
      expect(adv.querySelector('#sh-s-lang')).not.toBeNull();
      expect(adv.querySelector('#sh-s-name')).toBeNull();
      expect($('#sh-s-left')).not.toBeNull();
      expect($('#sh-s-taxno')).not.toBeNull();
      app.destroy();
      done();
    }, 60));
  });
});

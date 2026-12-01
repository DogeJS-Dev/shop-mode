// @vitest-environment jsdom
/** Shop 0.5.0: discounts, the next sale by itself, part payments, repeat, the day report by item, search, backups, buffer. */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
import { describe, expect, it } from 'vitest';
import { ShopApp, discountFrom, discountJson } from '../src/app.js';
import { Store, KEYS, isSale } from '../src/store.js';
import { DEFAULT_CONFIG, sanitizeConfig, type Config } from '../src/config.js';
import { DEMO_ADDRESS } from '../src/demo.js';
import { discountLabel, discountOf, repeatCart, totalsOf, type QuickItem } from '../src/cart.js';
import { bufferedRate, createSale } from '../src/create.js';
import { dueKoinu, saleState, transition, type Sale } from '../src/sale.js';
import { closeDayLines, dayReport } from '../src/history.js';
import { receiptOf } from '../src/receipt.js';
import { salesToCsv } from '../src/csv.js';
import { backupDue } from '../src/backup.js';
import { parsePercent } from '../src/ui-discount.js';
import { matchesQuery } from '../src/ui-today.js';
import { fiatToKoinu } from '../src/money.js';
import type { StorageLike } from '../shared/storage.js';
import type { WakeLock } from '../src/pwa.js';

const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const T0 = new Date(2026, 10, 27, 14, 5, 0).getTime();
const items: QuickItem[] = [
  { id: 'a', name: 'Flat white', price: '450', currency: 'USD', colour: 'yellow' },
  { id: 'b', name: 'Croissant', price: '375', currency: 'USD', colour: 'red' },
];

function setup(cfg: Partial<Config> = {}, opts: { storage?: ReturnType<typeof mem> } = {}) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const storage = opts.storage ?? mem();
  if (!opts.storage) {
    storage.setItem(KEYS.config, JSON.stringify({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', manualRates: { USD: '8000000' }, ...cfg }));
    storage.setItem(KEYS.items, JSON.stringify(items));
  }
  document.body.innerHTML = '<div id="r"></div><div id="p"></div>';
  const root = document.getElementById('r') as HTMLElement;
  const clock = { t: T0 };
  const downloads: { name: string; text: string }[] = [];
  const wake = { set: () => undefined, supported: true, held: false } as unknown as WakeLock;
  const app = new ShopApp({
    root,
    store: new Store(storage),
    fetchFn: async () => { throw new TypeError('offline'); },
    printRoot: document.getElementById('p') as HTMLElement,
    wake,
    now: () => clock.t,
    online: () => true,
    download: (name, text) => void downloads.push({ name, text }),
    print: () => undefined,
    share: async () => false,
  });
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
  const click = (sel: string) => {
    const n = document.querySelector(sel) as HTMLElement | null;
    if (!n) throw new Error('missing ' + sel);
    n.click();
  };
  const tick = () => (app as unknown as { autoNewTick(): void }).autoNewTick();
  return { app, storage, clock, downloads, $, click, tick };
}

function sale(p: Partial<Sale> = {}): Sale {
  return { id: 's' + Math.random().toString(36).slice(2, 8), createdAt: T0, status: 'paid', address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', fiatMinor: '900', rateE8: '20000000', baseKoinu: '4500000000', tag: 1, koinu: '4500000001', note: '', needConfirmations: 1, ...p };
}

describe('discounts (integer math)', () => {
  it('percent and amount, never more than the subtotal; tax on what is left; tip last', () => {
    expect(discountOf(1000n, { kind: 'pct', bp: 1000 })).toBe(100n);
    expect(discountOf(999n, { kind: 'pct', bp: 1250 })).toBe(125n); // 124.875 -> 125
    expect(discountOf(1000n, { kind: 'amt', minor: 250n })).toBe(250n);
    expect(discountOf(1000n, { kind: 'amt', minor: 5000n })).toBe(1000n);
    expect(discountOf(1000n, { kind: 'pct', bp: 0 })).toBe(0n);
    expect(discountOf(1000n, null)).toBe(0n);
    const t = totalsOf(1000n, { bp: 1000, included: false }, 50n, { kind: 'pct', bp: 2000 });
    expect(t).toEqual({ subtotal: 1000n, discount: 200n, tax: 80n, taxIncluded: false, tip: 50n, total: 930n });
    const inc = totalsOf(1100n, { bp: 1000, included: true }, 0n, { kind: 'amt', minor: 110n });
    expect(inc.total).toBe(990n);
    expect(inc.tax).toBe(90n);
    expect(totalsOf(500n, { bp: 0, included: false }, 0n, { kind: 'pct', bp: 10_000 }).total).toBe(0n);
  });
  it('labels and typed percentages', () => {
    expect(discountLabel({ kind: 'pct', bp: 1250 }, 'USD')).toBe('12.5%');
    expect(discountLabel({ kind: 'pct', bp: 1000 }, 'USD')).toBe('10%');
    expect(discountLabel({ kind: 'amt', minor: 250n }, 'USD')).toBe('$2.50');
    expect(parsePercent('12.5')).toBe(1250);
    expect(parsePercent('10 %')).toBe(1000);
    expect(parsePercent('0')).toBeNull();
    expect(parsePercent('101')).toBeNull();
    expect(parsePercent('abc')).toBeNull();
    expect(discountFrom(discountJson({ kind: 'pct', bp: 1500 }))).toEqual({ kind: 'pct', bp: 1500 });
    expect(discountFrom(discountJson({ kind: 'amt', minor: 99n }))).toEqual({ kind: 'amt', minor: 99n });
    expect(discountFrom({ kind: 'pct', value: '20000' })).toBeNull();
    expect(discountFrom({ kind: 'x', value: '1' })).toBeNull();
  });
  it('a sale keeps its discount; receipts, CSV and the day report show it', () => {
    const totals = totalsOf(1000n, { bp: 0, included: false }, 0n, { kind: 'pct', bp: 1000 });
    const r = createSale({ config: { address: DEMO_ADDRESS, network: 'testnet', confirmations: 1 }, currency: 'USD', entry: '', totals, lines: [{ name: 'Cake', qty: 2, unit: '500' }], discountLabel: '10%', rate: { priceE8: '20000000', source: 'x' }, note: '', existing: [], now: T0 });
    expect(r.ok).toBe(true);
    const s = (r as { sale: Sale }).sale;
    expect(s.fiatMinor).toBe('900');
    expect(s.subtotal).toBe('1000');
    expect(s.discount).toBe('100');
    expect(s.discountLabel).toBe('10%');
    expect(isSale(s)).toBe(true);
    const paid = transition(s, { type: 'mark', at: T0 });
    const rc = receiptOf(paid, 'Shop');
    expect(rc.sums.map((x) => x.label)).toEqual(['Subtotal', 'Discount 10%', 'Total']);
    expect(rc.sums[1]!.value).toBe('−$1.00');
    // 0.8 adds four columns after Discount (options, refunded amount, refunds, tab): empty here.
    expect(salesToCsv([paid]).split('\r\n')[1]!.endsWith(',1.00 (10%),,,,')).toBe(true);
    const day = dayReport([paid], T0);
    expect(day.discounts).toEqual({ USD: 100n });
    expect(closeDayLines(day, 'Shop', String, String)).toContain('Discounts: $1.00');
    expect(isSale({ ...s, discount: 'x' })).toBe(false);
    expect(isSale({ ...s, bufferBp: 9999 })).toBe(false);
  });
});

describe('price buffer (off by default)', () => {
  it('raises the DOGE amount by the buffer and stores the buffered rate, so the receipt adds up', () => {
    expect(bufferedRate('20000000', 0)).toBe('20000000');
    expect(bufferedRate('20000000', 100)).toBe('19801980'); // 0.2 / 1.01
    expect(bufferedRate('20000000', 9999)).toBe('20000000');
    const base = { config: { address: DEMO_ADDRESS, network: 'testnet' as const, confirmations: 1 as const }, currency: 'USD' as const, entry: '10', rate: { priceE8: '20000000', source: 'x' }, note: '', existing: [], now: T0, random: () => 0.5 };
    const plain = createSale(base) as { sale: Sale };
    const buf = createSale({ ...base, bufferBp: 100 }) as { sale: Sale };
    expect(plain.sale.baseKoinu).toBe('5000000000'); // $10 at $0.20
    expect(BigInt(buf.sale.baseKoinu)).toBe(fiatToKoinu(1000n, 19801980n));
    expect(Number(buf.sale.baseKoinu) / Number(plain.sale.baseKoinu)).toBeCloseTo(1.01, 4);
    expect(buf.sale.rateE8).toBe('19801980');
    expect(buf.sale.bufferBp).toBe(100);
    expect(plain.sale.bufferBp).toBeUndefined();
    expect(sanitizeConfig({}).bufferBp).toBe(0);
    expect(sanitizeConfig({ bufferBp: 77 }).bufferBp).toBe(0);
    expect(sanitizeConfig({ bufferBp: 50 }).bufferBp).toBe(50);
  });
});

describe('part payments: the QR asks only for the rest', () => {
  it('dueKoinu', () => {
    const s = sale({ status: 'waiting', koinu: '1000' });
    expect(dueKoinu(s)).toBe(1000n);
    expect(dueKoinu({ ...s, receivedKoinu: '400' })).toBe(600n);
    expect(dueKoinu({ ...s, receivedKoinu: '1500' })).toBe(1000n); // overpaid: nothing more to ask; the full amount stays shown
    expect(dueKoinu({ ...s, receivedKoinu: '400', txid: 'ab' })).toBe(1000n);
    expect(saleState({ ...s, receivedKoinu: '1500' }).text).toContain('more than asked');
  });
});

describe('repeat the last sale', () => {
  it('matches current items by name, keeps other lines as sold, refuses another currency', () => {
    const c = repeatCart([{ name: 'Flat white', qty: 2, unit: '400' }, { name: 'Amount', qty: 1, unit: '125' }], 'USD', items, 'USD')!;
    expect(c.lines.map((l) => [l.name, l.qty, l.unit, l.itemId ?? ''])).toEqual([['Flat white', 2, 450n, 'a'], ['Amount', 1, 125n, '']]);
    expect(repeatCart([{ name: 'Tea', qty: 1, unit: '100' }], 'EUR', items, 'USD')).toBeNull();
    expect(repeatCart([], 'USD', items, 'USD')).toBeNull();
    expect(repeatCart(undefined, 'USD', items, 'USD')).toBeNull();
  });
});

describe('the day report', () => {
  it('totals by item, most sold first, and prints them', () => {
    const a = sale({ lines: [{ name: 'Latte', qty: 2, unit: '475' }, { name: 'Tea', qty: 1, unit: '325' }] });
    const b = sale({ lines: [{ name: 'Tea', qty: 3, unit: '325' }] });
    const c = sale({ status: 'cancelled', lines: [{ name: 'Cake', qty: 9, unit: '100' }] });
    const r = dayReport([a, b, c], T0);
    expect(r.items).toEqual([{ name: 'Tea', qty: 4, amount: 1300n }, { name: 'Latte', qty: 2, amount: 950n }]);
    const lines = closeDayLines(r, 'Shop', String, String);
    expect(lines.slice(-3)).toEqual(['By item', '4 × Tea: $13.00', '2 × Latte: $9.50']);
  });
  it('search matches items, notes, amounts and the sale number', () => {
    const app = { amountText: (s: Sale) => '$' + (Number(s.fiatMinor) / 100).toFixed(2) };
    const s = sale({ id: 'abcdeXYZ12', note: 'table 4', lines: [{ name: 'Flat white', qty: 1, unit: '450' }] });
    expect(matchesQuery(app, s, 'flat')).toBe(true);
    expect(matchesQuery(app, s, 'table 4')).toBe(true);
    expect(matchesQuery(app, s, '9.00')).toBe(true);
    expect(matchesQuery(app, s, '$9')).toBe(true);
    expect(matchesQuery(app, s, 'xyz12')).toBe(true);
    expect(matchesQuery(app, s, 'muffin')).toBe(false);
  });
});

describe('backups', () => {
  it('reminds after a day without any backup, then weekly when there are new sales', () => {
    const day = 86_400_000;
    expect(backupDue({}, [], T0).due).toBe(false);
    expect(backupDue({}, [{ createdAt: T0 }], T0 + 1000).due).toBe(false);
    expect(backupDue({}, [{ createdAt: T0 }], T0 + day + 1).due).toBe(true);
    expect(backupDue({ backupAt: T0, backupSales: 1 }, [{ createdAt: T0 - 5 }], T0 + 8 * day).due).toBe(false); // nothing new
    expect(backupDue({ backupAt: T0, backupSales: 1 }, [{ createdAt: T0 - 5 }, { createdAt: T0 + day }], T0 + 3 * day).due).toBe(false);
    expect(backupDue({ backupAt: T0, backupSales: 1 }, [{ createdAt: T0 - 5 }, { createdAt: T0 + day }], T0 + 8 * day).due).toBe(true);
  });
});

describe('the till (jsdom), 0.5', () => {
  it('after Paid the till clears itself after the set seconds; the receipt and Repeat stay one tap away', () => {
    const t = setup({ autoNewSec: 5 });
    t.click('[data-item="a"]');
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-mark');
    expect(t.$('#sh-paid-title').textContent).toBe('Marked paid');
    t.tick();
    expect(t.$('.sh-autonew-t').textContent).toBe('Next sale in 5 s');
    t.clock.t += 3000;
    t.tick();
    expect(t.$('.sh-autonew-t').textContent).toBe('Next sale in 2 s');
    t.clock.t += 2100;
    t.tick();
    expect(t.app.activeSale()).toBeNull();
    expect(t.$('#sh-paid-title')).toBeNull();
    expect(t.$('#sh-lastbar').hidden).toBe(false);
    expect(t.$('#sh-lastbar').textContent).toContain('Last sale $9.00');
    t.click('#sh-last-receipt');
    expect((t.$('#sh-receiptsheet') as HTMLDialogElement).open).toBe(true);
    t.app.modals.receipt.close();
    t.click('#sh-last-repeat');
    expect(t.app.cart.lines.map((l) => [l.name, l.qty])).toEqual([['Flat white', 2]]);
    expect(t.$('#sh-charge').textContent).toBe('Charge $9.00');
    expect(t.$('[data-item="a"] .sh-item-q').textContent).toBe('2');
    expect(t.$('#sh-lastbar').hidden).toBe(true);
    t.app.destroy();
  });
  it('Stay, an open dialog and "When I tap New sale" keep the paid sale on screen', () => {
    const t = setup({ autoNewSec: 5 });
    t.click('[data-item="b"]');
    t.click('#sh-charge');
    t.click('#sh-mark');
    t.click('#sh-autonew-stay');
    t.clock.t += 60_000;
    t.tick();
    expect(t.$('#sh-paid-title')).not.toBeNull();
    t.click('#sh-new');
    t.click('[data-item="b"]');
    t.click('#sh-charge');
    t.click('#sh-mark');
    t.click('button#sh-receipt');
    t.clock.t += 60_000;
    t.tick();
    expect(t.$('#sh-paid-title')).not.toBeNull(); // the receipt is open: wait
    t.app.destroy();
    const u = setup({ autoNewSec: 0 });
    u.click('[data-item="b"]');
    u.click('#sh-charge');
    u.click('#sh-mark');
    u.clock.t += 60_000;
    u.tick();
    expect(u.$('#sh-paid-title')).not.toBeNull();
    u.app.destroy();
  });
  it('discount from the cart: 10% in one tap, tax on what is left, kept on the sale and across a reload', () => {
    const t = setup({ taxBp: 1000, tips: true });
    t.click('[data-item="a"]');
    t.click('[data-item="a"]'); // $9.00
    t.click('#sh-disc');
    t.click('[data-disc="10"]');
    expect(t.$('#sh-charge').textContent).toBe('Charge $8.91'); // 9.00 - 0.90 = 8.10, + 10% tax 0.81
    const t2 = setup({}, { storage: t.storage }); // reload: same discount
    expect(t2.app.discount).toEqual({ kind: 'pct', bp: 1000 });
    t2.click('#sh-charge'); // tips on: the customer screen asks
    expect(document.querySelector('.sh-tipbtn[data-tip="10"] span')!.textContent).toBe('$0.81'); // 10% of 8.10
    t2.click('#sh-tip-none');
    const s = t2.app.allSales()[0]!;
    expect([s.subtotal, s.discount, s.discountLabel, s.tax, s.fiatMinor]).toEqual(['900', '90', '10%', '81', '891']);
    expect(t2.app.discount).toBeNull();
    t2.app.destroy();
    t.app.destroy();
  });
  it('a discount by amount, and removing it', () => {
    const t = setup();
    t.click('[data-item="a"]');
    t.click('#sh-disc');
    (t.$('#sh-disc-kind') as HTMLSelectElement).value = 'amt';
    t.$('#sh-disc-kind').dispatchEvent(new Event('change'));
    (t.$('#sh-disc-v') as HTMLInputElement).value = '1.5';
    t.click('#sh-disc-apply');
    expect(t.$('#sh-charge').textContent).toBe('Charge $3.00');
    t.click('.sh-sum.is-disc .sh-x');
    expect(t.$('#sh-charge').textContent).toBe('Charge $4.50');
    t.app.destroy();
  });
  it('with a staff PIN, a discount asks for it', async () => {
    const { hashPin } = await import('../src/pin.js');
    const pin = await hashPin('2580', 2000);
    const t = setup({ pin });
    t.click('[data-item="a"]');
    t.click('#sh-disc');
    expect((t.$('#sh-pin') as HTMLDialogElement).open).toBe(true);
    expect((t.$('#sh-discount') as HTMLDialogElement).open).toBe(false);
    t.app.destroy();
  });
  it('Today: search and filters, by item, and the backup reminder that downloads a backup', async () => {
    const storage = mem();
    storage.setItem(KEYS.config, JSON.stringify({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', manualRates: { USD: '8000000' } }));
    const list = [
      sale({ id: 'x1', createdAt: T0 - 3600_000, lines: [{ name: 'Tea', qty: 1, unit: '325' }], fiatMinor: '325' }),
      sale({ id: 'x2', createdAt: T0 - 3000_000, lines: [{ name: 'Latte', qty: 2, unit: '475' }], fiatMinor: '950', note: 'table 4' }),
      sale({ id: 'x3', createdAt: T0 - 2000_000, status: 'cancelled', lines: [{ name: 'Tea', qty: 1, unit: '325' }] }),
      sale({ id: 'x4', createdAt: T0 - 1000_000, lines: [{ name: 'Tea', qty: 2, unit: '325' }], fiatMinor: '650', refund: { at: T0, note: 'cash' } }),
      sale({ id: 'x5', createdAt: T0 - 25 * 3600_000, lines: [{ name: 'Tea', qty: 1, unit: '325' }], fiatMinor: '325' }),
    ];
    storage.setItem(KEYS.sales, JSON.stringify(list));
    const t = setup({}, { storage });
    t.click('#sh-sales');
    expect(t.$('#sh-byitem').textContent).toContain('2 × Latte');
    const rows = () => document.querySelectorAll('#sh-list li').length;
    expect(rows()).toBe(4);
    const q = t.$('#sh-search') as HTMLInputElement;
    q.value = 'table';
    q.dispatchEvent(new Event('input'));
    expect(rows()).toBe(1);
    q.value = '';
    q.dispatchEvent(new Event('input'));
    t.click('[data-filter="refunded"]');
    expect(rows()).toBe(1);
    t.click('[data-filter="open"]');
    expect(rows()).toBe(1);
    t.click('[data-filter="all"]');
    expect(t.$('#sh-backup-note').textContent).toContain('Last backup: never');
    t.click('#sh-backup-now');
    await sleep(20);
    expect(t.downloads[0]!.name).toMatch(/shop-backup-/);
    expect(JSON.parse(t.storage.getItem(KEYS.ui)!).backupAt).toBe(T0);
    expect(t.$('#sh-backup-note')).toBeNull();
    t.app.destroy();
  });
  it('larger text and high contrast are set on the app; new settings have safe defaults', () => {
    const t = setup({ bigText: true, contrast: true });
    expect(t.app.app.dataset.big).toBe('1');
    expect(t.app.app.dataset.contrast).toBe('1');
    const d = sanitizeConfig({});
    expect([d.autoNewSec, d.bufferBp, d.bigText, d.contrast]).toEqual([8, 0, false, false]);
    expect(sanitizeConfig({ autoNewSec: 7 }).autoNewSec).toBe(8);
    expect(sanitizeConfig({ autoNewSec: 0 }).autoNewSec).toBe(0);
    t.app.destroy();
  });
  it('the phone cart chip counts items only (no second, different total)', () => {
    const t = setup({ taxBp: 1000 });
    t.click('[data-item="a"]');
    t.click('[data-item="b"]');
    expect(t.$('#sh-cartchip').textContent).toBe('2 items ›');
    t.app.destroy();
  });
});

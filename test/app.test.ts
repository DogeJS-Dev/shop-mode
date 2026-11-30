// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ShopApp } from '../src/app.js';
import { Store, KEYS } from '../src/store.js';
import { DEFAULT_CONFIG, type Config } from '../src/config.js';
import { DEMO_ADDRESS } from '../src/demo.js';
import { hashPin } from '../src/pin.js';
import type { StorageLike } from '../shared/storage.js';
import type { Source } from '../src/detect.js';
import type { WakeLock } from '../src/pwa.js';

const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(cfg: Partial<Config> = {}, opts: { online?: boolean; source?: Source; storage?: ReturnType<typeof mem>; items?: unknown[] } = {}) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const storage = opts.storage ?? mem();
  if (!opts.storage) storage.setItem(KEYS.config, JSON.stringify({ ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: 'testnet', currency: 'USD', manualRates: { USD: '8000000' }, ...cfg }));
  if (opts.items) storage.setItem(KEYS.items, JSON.stringify(opts.items));
  document.body.innerHTML = '<div id="r"></div><div id="p"></div>';
  const root = document.getElementById('r') as HTMLElement;
  const wakes: boolean[] = [];
  const wake = { set: (v: boolean) => wakes.push(v), supported: true, held: false } as unknown as WakeLock;
  const downloads: { name: string; text: string }[] = [];
  const prints: string[] = [];
  let online = opts.online ?? true;
  const app = new ShopApp({
    root,
    store: new Store(storage),
    fetchFn: async () => { throw new TypeError('offline'); },
    printRoot: document.getElementById('p') as HTMLElement,
    wake,
    online: () => online,
    ...(opts.source ? { makeSource: () => opts.source as Source } : {}),
    download: (name, text) => void downloads.push({ name, text }),
    print: () => void prints.push((document.getElementById('sh-page') as HTMLStyleElement).textContent ?? ''),
    share: async () => false,
  });
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const click = (sel: string) => {
    const n = document.querySelector(sel) as HTMLElement | null;
    if (!n) throw new Error('missing ' + sel);
    n.click();
  };
  return { app, root, storage, wakes, downloads, prints, $, click, goOffline: (v: boolean) => (online = !v) };
}
const items = [
  { id: 'a', name: 'Flat white', price: '450', currency: 'USD', colour: 'yellow' },
  { id: 'b', name: 'Croissant', price: '375', currency: 'USD', colour: 'red' },
];

describe('the till (jsdom)', () => {
  it('quick items build a cart with quantities, tax is added, and Charge makes the sale', () => {
    const t = setup({ taxBp: 1000 }, { items });
    t.click('[data-item="a"]');
    t.click('[data-item="a"]');
    t.click('[data-item="b"]');
    expect(t.$('#sh-charge').textContent).toBe('Charge $14.03'); // 12.75 + 10% = 14.025 -> 14.03
    t.app.entry = '1';
    t.app.addEntry();
    expect(t.app.cart.lines.map((l) => `${l.qty}x${l.name}`)).toEqual(['2xFlat white', '1xCroissant', '1xAmount']);
    t.click('#sh-charge');
    const s = t.app.allSales()[0]!;
    expect(s.fiatMinor).toBe('1513'); // 13.75 + 1.375 -> 1.38
    expect(s.tax).toBe('138');
    expect(s.lines?.length).toBe(3);
    expect(t.$('#sh-salepane').hidden).toBe(false);
    expect(t.$('#sh-state-text').textContent).toBe('Check your wallet, then tap Mark as paid.');
    expect(t.$('#sh-mark').className).toContain('primary'); // no server: Mark as paid is the one primary action
    expect(t.wakes.at(-1)).toBe(true);
    t.click('#sh-mark');
    expect(t.$('#sh-paid-title').textContent).toBe('Marked paid');
    t.click('#sh-new');
    expect(t.wakes.at(-1)).toBe(false);
    expect(t.app.cart.lines).toEqual([]);
    t.app.destroy();
  });

  it('asks for a tip on the customer screen, then shows the QR, then Paid, thank you', () => {
    const t = setup({ tips: true }, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    const cust = document.getElementById('sh-customer') as HTMLElement;
    expect(cust.hidden).toBe(false);
    expect(cust.textContent).toContain('Add a tip?');
    expect(cust.querySelector('[data-tip="15"]')?.textContent).toBe('15%$0.68'); // 67.5 -> 68
    (cust.querySelector('[data-tip="15"]') as HTMLElement).click();
    const s = t.app.allSales()[0]!;
    expect(s.tip).toBe('68');
    expect(s.fiatMinor).toBe('518');
    expect(cust.querySelector('.sh-c-qr svg')).not.toBeNull();
    expect(cust.textContent).toContain('Scan with your Dogecoin wallet');
    t.app.markPaid(s.id);
    expect(cust.textContent).toContain('Paid, thank you');
    t.app.destroy();
  });

  it('a custom tip and No tip work; nothing is charged until the customer chooses', () => {
    const t = setup({ tips: true }, { items });
    t.click('[data-item="b"]');
    t.click('#sh-charge');
    expect(t.app.allSales()).toEqual([]);
    t.click('#sh-tip-custom');
    (document.getElementById('sh-tip-amount') as HTMLInputElement).value = 'abc';
    t.click('#sh-tip-add');
    expect(document.getElementById('sh-customer')?.textContent).toContain('Enter an amount');
    (document.getElementById('sh-tip-amount') as HTMLInputElement).value = '1,25';
    t.click('#sh-tip-add');
    expect(t.app.allSales()[0]?.tip).toBe('125');
    t.app.destroy();
  });

  it('the customer screen needs a press and hold to return; a tap does nothing', async () => {
    const t = setup({}, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-custview');
    const hold = document.getElementById('sh-hold') as HTMLElement;
    const cust = document.getElementById('sh-customer') as HTMLElement;
    hold.dispatchEvent(new Event('pointerdown'));
    hold.dispatchEvent(new Event('pointerup'));
    await sleep(1100);
    expect(cust.hidden).toBe(false);
    hold.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await sleep(1100);
    expect(cust.hidden).toBe(true);
    t.app.destroy();
  });

  it('Settings, deleting sales and refund notes ask for the staff PIN', async () => {
    const pin = await hashPin('2468', 2000);
    const t = setup({ pin }, { items });
    t.click('#sh-settings-btn');
    expect((document.getElementById('sh-settings') as HTMLDialogElement).open).toBe(false);
    expect((document.getElementById('sh-pin') as HTMLDialogElement).open).toBe(true);
    for (const d of ['1', '1', '1', '1']) (document.querySelector(`#sh-pin .sh-pinkey[aria-label="${d}"]`) as HTMLElement).click();
    await sleep(400);
    expect(document.getElementById('sh-pin')?.textContent).toContain('Wrong PIN');
    for (const d of ['2', '4', '6', '8']) (document.querySelector(`#sh-pin .sh-pinkey[aria-label="${d}"]`) as HTMLElement).click();
    await sleep(400);
    expect((document.getElementById('sh-settings') as HTMLDialogElement).open).toBe(true);
    expect(document.getElementById('sh-settings')?.textContent).toContain('not protection against someone with the unlocked device and developer tools');
    t.app.destroy();
  });

  it('offline: the sale still works with the last known rate and is marked paid by hand', () => {
    const calls: string[] = [];
    const src: Source = { name: 's', getTipHeight: async () => (calls.push('tip'), 1), getAddressTransactions: async () => (calls.push('txs'), []), getNetwork: async () => 'testnet' };
    const t = setup({ server: 'https://example.com' }, { items, online: false, source: src });
    expect(t.root.querySelector('#sh-offline')?.textContent).toBe('Offline');
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    expect(t.$('#sh-state-text').textContent).toBe('Offline: check your wallet, then tap Mark as paid.');
    expect(t.$('#sh-mark').className).toContain('primary');
    t.click('#sh-mark');
    expect(t.app.allSales()[0]).toMatchObject({ status: 'marked', offline: true });
    expect(calls).toEqual([]);
    t.app.destroy();
  });

  it('a server finds the payment: Waiting, then Paid with the transaction', async () => {
    let paid = false;
    let koinu = 0n;
    const src: Source = {
      name: 's',
      getNetwork: async () => 'testnet',
      getTipHeight: async () => 100,
      getAddressTransactions: async () => (paid ? [{ txid: 'f'.repeat(64), outputs: [{ address: DEMO_ADDRESS, valueKoinu: koinu }], status: { confirmed: true, blockHeight: 100, blockTime: Math.floor(Date.now() / 1000) } }] : []),
    };
    const t = setup({ server: 'https://example.com' }, { items, source: src });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    const s = t.app.allSales()[0]!;
    koinu = BigInt(s.koinu);
    await t.app.poll();
    expect(t.$('#sh-state-text').textContent).toBe('Waiting for payment');
    paid = true;
    await t.app.poll();
    expect(t.app.allSales()[0]?.status).toBe('paid');
    expect(t.$('#sh-paid-title').textContent).toBe('Paid');
    t.click('#sh-receipt');
    expect(document.getElementById('sh-receiptsheet')?.textContent).toContain('Flat white');
    t.click('#sh-rc-print');
    expect(t.prints[0]).toMatch(/^@page\{size:80mm \d+mm/);
    t.app.destroy();
  });

  it('Underpaid shows how much more is needed', async () => {
    let txs: { txid: string; outputs: { address: string; valueKoinu: bigint }[]; status: { confirmed: boolean } }[] = [];
    const src: Source = { name: 's', getNetwork: async () => 'testnet', getTipHeight: async () => 100, getAddressTransactions: async () => txs };
    const t = setup({ server: 'https://example.com' }, { items, source: src });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    await t.app.poll(); // the first look notes what was already there
    const s = t.app.allSales()[0]!;
    txs = [{ txid: 'p1', outputs: [{ address: DEMO_ADDRESS, valueKoinu: BigInt(s.koinu) - 100_000_000n }], status: { confirmed: false } }];
    await t.app.poll();
    expect(t.$('#sh-state-text').textContent).toBe('Part paid: 1.00000000 DOGE still to come. The QR code now asks only for the rest.');
    // 0.5: both QR codes now ask only for the missing 1 DOGE (a second scan never pays the whole amount again)
    expect(t.app.paymentLink(t.app.allSales()[0]!)).toMatch(/amount=1(&|$)/);
    expect(t.$('#sh-mark').textContent).toBe('Accept as paid');
    t.app.destroy();
  });

  it('Today: totals, by hour, CSV with items, close the day', () => {
    const t = setup({}, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-mark');
    t.click('#sh-new');
    t.click('#sh-sales');
    expect(t.$('#sh-total').textContent).toBe('$4.50');
    expect(t.$('#sh-total-count').textContent).toBe('1');
    expect(t.root.querySelectorAll('.sh-hbar:not(.is-zero)').length).toBe(1);
    t.click('#sh-csv');
    expect(t.downloads[0]?.text).toContain('1 x Flat white @ 4.50');
    t.click('#sh-closeday');
    expect(document.getElementById('sh-day')?.textContent).toContain('Sales1');
    t.app.destroy();
  });

  it('backs up and restores items and sales (no PIN in the file)', async () => {
    const t = setup({ shopName: 'Corner' }, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-mark');
    t.app.openSettings(t.root);
    t.click('#sh-s-backup');
    await sleep(20);
    const file = t.downloads[0]!;
    expect(file.name).toMatch(/^corner-shop-backup-\d{4}-\d\d-\d\d\.json$/);
    const t2 = setup({}, {});
    expect(t2.app.items).toEqual([]);
    t2.app.openSettings(t2.root);
    const input = document.getElementById('sh-s-restore-file') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [{ text: async () => file.text }], configurable: true });
    input.dispatchEvent(new Event('change'));
    await sleep(20);
    // 0.6: a preview first (what the file holds next to this till), then Restore.
    expect(document.getElementById('sh-rs-table')?.textContent).toContain('Corner');
    (document.getElementById('sh-rs-go') as HTMLButtonElement).click();
    await sleep(30);
    expect(t2.app.items.map((i) => i.name)).toEqual(['Flat white', 'Croissant']);
    expect(t2.app.sales.length).toBe(1);
    expect(t2.app.cfg.shopName).toBe('Corner');
    t.app.destroy();
    t2.app.destroy();
  });

  it('opens on the data a 0.2 till left in this browser', () => {
    const st = mem();
    st.setItem(KEYS.config, '{"version":1,"address":"nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt","network":"testnet","currency":"DOGE","shopName":"Old Shop","server":"","confirmations":1,"manualRates":{},"theme":"light"}');
    st.setItem(KEYS.sales, JSON.stringify([{ id: 'x1', createdAt: Date.now() - 60_000, status: 'paid', address: DEMO_ADDRESS, network: 'testnet', currency: 'DOGE', baseKoinu: '500000000', tag: 1, koinu: '500000001', note: '', needConfirmations: 1 }]));
    const t = setup({}, { storage: st });
    expect(t.app.view).toBe('till');
    expect(t.root.querySelector('.sh-shop')?.textContent).toBe('Old Shop');
    expect(t.$('#sh-today-total').textContent).toBe('5.00 DOGE');
    t.app.destroy();
  });

  it('storage blocked or full: the till works and says so once', () => {
    const throwing: StorageLike = { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => undefined };
    document.body.innerHTML = '<div id="r"></div>';
    const app = new ShopApp({ root: document.getElementById('r') as HTMLElement, store: new Store(throwing), fetchFn: async () => { throw new Error('x'); }, wake: { set() {} } as unknown as WakeLock });
    app.startDemo();
    app.stopDemo();
    (document.getElementById('sh-addr') as HTMLInputElement).value = DEMO_ADDRESS;
    document.getElementById('sh-addr')?.dispatchEvent(new Event('input'));
    (document.getElementById('sh-start') as HTMLButtonElement).click();
    // 0.4: setup ends with "Add your first items" (skippable)
    expect(app.view).toBe('start');
    (document.getElementById('sh-start-done') as HTMLButtonElement).click();
    expect(app.view).toBe('till');
    // 0.6: a full store says so (back up, free some space)
    expect(document.getElementById('sh-store-note')?.textContent).toMatch(/not saving|out of storage space/);
    app.destroy();
  });

  it('long names and very large amounts stay inside their boxes (classes for the long sizes)', () => {
    const t = setup({ shopName: 'The Extremely Long Named Neighbourhood Coffee and Bicycle Repair Shop' }, { items });
    for (const k of '123456789'.split('')) t.click(`[data-key="${k}"]`);
    expect(t.$('#sh-amount').className).toContain('is-long');
    t.click('[data-key="1"]'); // the 10th digit is refused
    expect(t.app.entry).toBe('123456789');
    expect(t.root.querySelector('.sh-shop')?.getAttribute('title')).toContain('Bicycle');
    t.app.destroy();
  });

  it('Check now is limited to one tap every few seconds', async () => {
    const calls: string[] = [];
    const src: Source = { name: 's', getNetwork: async () => 'testnet', getTipHeight: async () => 1, getAddressTransactions: async () => (calls.push('txs'), []) };
    const t = setup({ server: 'https://example.com' }, { items, source: src });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    const id = t.app.allSales()[0]!.id;
    await t.app.checkNow(id);
    await t.app.checkNow(id);
    expect(calls.length).toBe(1);
    expect(t.$('#sh-state-text').textContent).toContain('Try again in a few seconds');
    t.app.destroy();
  });
});

describe('wake lock helper', () => {
  it('asks for the screen lock while wanted and releases it', async () => {
    const { WakeLock: WL } = await import('../src/pwa.js');
    const released: number[] = [];
    const nav = { wakeLock: { request: vi.fn(async () => ({ released: false, release: async () => void released.push(1), addEventListener() {} })) } } as unknown as Navigator;
    const w = new WL(nav, document);
    w.set(true);
    await sleep(5);
    expect(nav.wakeLock.request).toHaveBeenCalledWith('screen');
    expect(w.held).toBe(true);
    w.set(false);
    await sleep(5);
    expect(released.length).toBe(1);
  });
});

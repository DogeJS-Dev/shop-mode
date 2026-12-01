// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { StaffGesture } from '../src/staff.js';
import { ShopApp, KEY_ASPECT, KEY_MAX } from '../src/app.js';
import { Store, KEYS } from '../src/store.js';
import { DEFAULT_CONFIG, DEFAULT_EXPLORER, effectiveServer, explorerLink, sanitizeConfig, validExplorer, type Config } from '../src/config.js';
import { DEMO_ADDRESS } from '../src/demo.js';
import { hashPin } from '../src/pin.js';
import { receiptOf, receiptText } from '../src/receipt.js';
import { receiptNode } from '../src/ui-print.js';
import { installTarget, artFind } from '../src/ui-install.js';
import { Installer } from '../src/pwa.js';
import type { Sale } from '../src/sale.js';
import type { StorageLike } from '../shared/storage.js';
import type { WakeLock } from '../src/pwa.js';
import { PUBLIC_SERVICE_URL } from '../shared/public-service.js';

/* ---------- helpers ---------- */

const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ev = (type: string, init: Record<string, unknown> = {}) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, init);
  return e;
};

/** A fake clock and timer queue for the gesture. */
function clock() {
  let t = 1_000_000;
  let id = 0;
  const q = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      q.set(++id, { at: t + ms, fn });
      return id;
    },
    clearTimer: (i: number) => void q.delete(i),
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const due = [...q.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        q.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
      }
      t = end;
    },
  };
}

function gesture(pointer = true) {
  const btn = document.createElement('button');
  document.body.append(btn);
  const c = clock();
  let done = 0;
  const progress: { holding: boolean; taps: number }[] = [];
  const g = new StaffGesture(btn, { pointer, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, onDone: () => void done++, onProgress: (s) => void progress.push(s) });
  return { btn, c, g, done: () => done, progress };
}

describe('the Staff control gesture (customer screen -> till)', () => {
  it('press and hold for one second returns, even with small finger movement', () => {
    const t = gesture();
    t.btn.dispatchEvent(ev('pointerdown', { pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 100, button: 0 }));
    t.c.advance(300);
    t.btn.dispatchEvent(ev('pointermove', { pointerId: 7, clientX: 108, clientY: 95 })); // a resting finger rolls a little
    t.c.advance(300);
    t.btn.dispatchEvent(ev('pointermove', { pointerId: 7, clientX: 112, clientY: 110 }));
    expect(t.done()).toBe(0);
    t.c.advance(450);
    expect(t.done()).toBe(1);
    expect(t.progress.some((p) => p.holding)).toBe(true);
  });

  it('lifting early or sliding far away cancels the hold; nothing happens', () => {
    const t = gesture();
    t.btn.dispatchEvent(ev('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0, button: 0 }));
    t.c.advance(500);
    t.btn.dispatchEvent(ev('pointerup', { pointerId: 1 }));
    t.c.advance(3000);
    expect(t.done()).toBe(0);
    t.btn.dispatchEvent(ev('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 0, clientY: 0, button: 0 }));
    t.btn.dispatchEvent(ev('pointermove', { pointerId: 2, clientX: 60, clientY: 0 }));
    t.c.advance(3000);
    expect(t.done()).toBe(0);
  });

  it('three taps in a row return; slow taps start counting again', () => {
    const t = gesture();
    const tap = (id: number) => {
      t.btn.dispatchEvent(ev('pointerdown', { pointerId: id, pointerType: 'touch', clientX: 5, clientY: 5, button: 0 }));
      t.c.advance(80);
      t.btn.dispatchEvent(ev('pointerup', { pointerId: id }));
    };
    tap(1);
    t.c.advance(2000); // too slow: starts again
    tap(2);
    t.c.advance(300);
    tap(3);
    expect(t.done()).toBe(0);
    t.c.advance(300);
    tap(4);
    t.c.advance(1);
    expect(t.done()).toBe(1);
  });

  it('pointercancel in the middle of a hold (the system took the touch) does not get stuck: two more taps return', () => {
    const t = gesture();
    t.btn.dispatchEvent(ev('pointerdown', { pointerId: 3, pointerType: 'touch', clientX: 5, clientY: 5, button: 0 }));
    t.c.advance(400);
    t.btn.dispatchEvent(ev('pointercancel', { pointerId: 3 }));
    t.c.advance(2000 - 1600); // the hold was cancelled
    expect(t.done()).toBe(0);
    for (const id of [4, 5]) {
      t.btn.dispatchEvent(ev('pointerdown', { pointerId: id, pointerType: 'touch', clientX: 5, clientY: 5, button: 0 }));
      t.btn.dispatchEvent(ev('pointerup', { pointerId: id }));
      t.c.advance(200);
    }
    expect(t.done()).toBe(1);
  });

  it('a right click or a second finger does not count; the context menu is suppressed', () => {
    const t = gesture();
    t.btn.dispatchEvent(ev('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 2 }));
    const cm = ev('contextmenu');
    t.btn.dispatchEvent(cm);
    expect(cm.defaultPrevented).toBe(true);
    expect(t.g.taps).toBe(0);
  });

  it('touch events work where Pointer Events do not exist; touchstart is cancelled (no callout, no ghost click)', () => {
    const t = gesture(false);
    const start = ev('touchstart', { changedTouches: [{ identifier: 9, clientX: 1, clientY: 1 }] });
    t.btn.dispatchEvent(start);
    expect(start.defaultPrevented).toBe(true);
    t.c.advance(1000);
    expect(t.done()).toBe(1);
    t.g.reset();
    for (let i = 0; i < 3; i++) {
      t.btn.dispatchEvent(ev('touchstart', { changedTouches: [{ identifier: i, clientX: 1, clientY: 1 }] }));
      t.btn.dispatchEvent(ev('touchend', { changedTouches: [{ identifier: i, clientX: 1, clientY: 1 }] }));
    }
    t.c.advance(1);
    expect(t.done()).toBe(2);
  });

  it('keyboard: hold Enter for a second, or a click with no press before it (screen readers) counts as a tap', () => {
    const t = gesture();
    t.btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    t.c.advance(1000);
    expect(t.done()).toBe(1);
    t.g.reset();
    t.c.advance(1000);
    for (let i = 0; i < 3; i++) {
      t.btn.dispatchEvent(ev('click'));
      t.c.advance(300);
    }
    expect(t.done()).toBe(2);
  });
});

/* ---------- the till ---------- */

function till(cfg: Partial<Config> = {}, opts: { storage?: ReturnType<typeof mem>; items?: unknown[] } = {}) {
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
  const app = new ShopApp({
    root,
    store: new Store(storage),
    fetchFn: async () => { throw new TypeError('offline'); },
    printRoot: document.getElementById('p') as HTMLElement,
    wake: { set() {}, supported: false, held: false } as unknown as WakeLock,
    online: () => true,
    download: () => undefined,
    print: () => undefined,
    share: async () => false,
  });
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
  const click = (sel: string) => {
    const n = $(sel);
    if (!n) throw new Error('missing ' + sel);
    n.click();
  };
  const type = (sel: string, v: string) => {
    const n = $<HTMLInputElement>(sel);
    n.value = v;
    n.dispatchEvent(new Event('input'));
  };
  return { app, root, storage, $, click, type };
}
const items = [
  { id: 'a', name: 'Flat white', price: '450', currency: 'USD', colour: 'yellow' },
  { id: 'b', name: 'Croissant', price: '375', currency: 'USD', colour: 'red' },
];

describe('0.4 till: the way back from the customer screen', () => {
  it('without a PIN the Staff control says "Hold, or tap 3 times" and three taps (clicks without a press) return', async () => {
    const t = till({}, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-custview');
    const cust = t.$('#sh-customer');
    expect(cust.hidden).toBe(false);
    const staff = t.$('#sh-hold');
    expect(staff.textContent).toContain('Staff');
    expect(staff.textContent).toContain('Hold, or tap 3 times');
    staff.click();
    await sleep(250);
    staff.click();
    expect(cust.hidden).toBe(false);
    await sleep(250);
    staff.click();
    await sleep(20);
    expect(cust.hidden).toBe(true);
    expect(t.app.activeSale()?.status).toBe('waiting');
    t.app.destroy();
  });

  it('with a PIN, tapping Staff asks for it; the wrong PIN keeps the customer screen, the right one returns', async () => {
    const pin = await hashPin('2468', 1000);
    const t = till({ pin }, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-custview');
    const staff = t.$('#sh-hold');
    expect(staff.textContent).toContain('PIN');
    staff.click();
    expect((document.getElementById('sh-pin') as HTMLDialogElement).open).toBe(true);
    const field = document.getElementById('sh-pin-input') as HTMLInputElement;
    field.value = '1111';
    field.dispatchEvent(new Event('input'));
    await sleep(50);
    expect(t.$('#sh-customer').hidden).toBe(false);
    field.value = '2468';
    field.dispatchEvent(new Event('input'));
    await sleep(50);
    expect(t.$('#sh-customer').hidden).toBe(true);
    t.app.destroy();
  });

  it('the back gesture returns to the till with the sale intact', async () => {
    const t = till({}, { items });
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    t.click('#sh-custview');
    expect(history.state).toEqual({ shopCustomer: 1 });
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(t.$('#sh-customer').hidden).toBe(true);
    expect(t.app.activeSale()?.status).toBe('waiting');
    expect(t.$('#sh-salepane').hidden).toBe(false);
    t.app.destroy();
  });

  it('a reload opens the staff view on the same sale (and keeps a cart that was being built)', () => {
    const t = till({}, { items });
    t.click('[data-item="a"]');
    t.click('[data-item="b"]');
    t.app.note = 'table 4';
    t.click('#sh-charge');
    t.click('#sh-custview');
    const id = t.app.activeSale()?.id;
    t.app.destroy();
    const again = till({}, { storage: t.storage });
    expect(again.app.customer).toBe(false);
    expect(again.app.activeSale()?.id).toBe(id);
    expect(again.$('#sh-salepane').hidden).toBe(false);
    again.click('#sh-mark');
    again.click('#sh-new');
    again.click('[data-item="b"]');
    again.click('[data-key="2"]');
    again.app.destroy();
    const third = till({}, { storage: t.storage });
    expect(third.app.activeSale()).toBeNull();
    expect(third.app.cart.lines.map((l) => `${l.qty}x${l.name}`)).toEqual(['1xCroissant']);
    expect(third.app.entry).toBe('2');
    third.app.destroy();
  });
});

describe('0.4 till: items are obvious', () => {
  it('the first tile is "+ Add item"; adding asks for name, price and a colour from large swatches', () => {
    const t = till({}, { items: [] });
    t.click('#sh-tab-items');
    expect(t.$('#sh-items-empty').textContent).toBe('No items yet: add what you sell, then tap it to build a sale.');
    const first = t.root.querySelector('.sh-items > *') as HTMLElement;
    expect(first.id).toBe('sh-item-add');
    expect(first.textContent).toContain('Add item');
    first.click();
    expect((document.getElementById('sh-itemsheet') as HTMLDialogElement).open).toBe(true);
    const sw = document.querySelectorAll('#sh-itemsheet .sh-swatch');
    expect(sw.length).toBe(7);
    t.click('#sh-it-save');
    expect(t.$('#sh-it-msg').textContent).toBe('Give the item a name.');
    t.type('#sh-it-name', 'Latte');
    t.type('#sh-it-price', '4,25');
    t.click('#sh-itemsheet [data-colour="green"]');
    expect(t.$('#sh-itemsheet [data-colour="green"]').getAttribute('aria-checked')).toBe('true');
    t.click('#sh-it-save');
    expect(t.app.items).toEqual([expect.objectContaining({ name: 'Latte', price: '425', currency: 'USD', colour: 'green' })]);
    const tile = t.root.querySelector('[data-item]') as HTMLElement;
    expect(tile.className).toContain('c-green');
    tile.click();
    expect(t.app.cart.lines[0]?.name).toBe('Latte');
    t.app.destroy();
  });

  it('Edit items: tap a tile to rename, re-price, recolour; reorder with the grip\'s arrow keys; delete takes two taps', () => {
    const t = till({}, { items });
    t.click('#sh-tab-items');
    t.click('#sh-items-edit');
    expect(t.$('#sh-items-h').textContent).toBe('Edit items');
    t.click('[data-item="b"]');
    expect(t.$<HTMLInputElement>('#sh-it-name').value).toBe('Croissant');
    expect(t.$<HTMLInputElement>('#sh-it-price').value).toBe('3.75');
    t.type('#sh-it-name', 'Almond croissant');
    t.type('#sh-it-price', '4');
    t.click('#sh-itemsheet [data-colour="purple"]');
    t.click('#sh-it-save');
    expect(t.app.items[1]).toEqual(expect.objectContaining({ name: 'Almond croissant', price: '400', colour: 'purple' }));
    // 0.8: the arrows under each tile became one grip (drag, or the arrow keys)
    t.$('[data-grip="b"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(t.app.items.map((i) => i.id)).toEqual(['b', 'a']);
    t.click('[data-item="a"]');
    t.click('#sh-it-delete');
    expect(t.app.items.length).toBe(2);
    expect(t.$('#sh-it-delete').textContent).toBe('Tap again to delete');
    t.click('#sh-it-delete');
    expect(t.app.items.map((i) => i.id)).toEqual(['b']);
    t.click('#sh-items-done');
    expect(t.$('#sh-items-h').textContent).toBe('Items');
    t.app.destroy();
  });

  it('press and hold (or the context menu) on a tile opens its editor; with a PIN it asks first', async () => {
    const pin = await hashPin('1357', 1000);
    const t = till({}, { items });
    t.click('#sh-tab-items');
    t.$('[data-item="a"]').dispatchEvent(ev('contextmenu'));
    expect((document.getElementById('sh-itemsheet') as HTMLDialogElement).open).toBe(true);
    expect(t.$<HTMLInputElement>('#sh-it-name').value).toBe('Flat white');
    t.app.destroy();
    const p = till({ pin }, { items });
    p.click('#sh-tab-items');
    p.$('[data-item="a"]').dispatchEvent(ev('contextmenu'));
    expect((document.getElementById('sh-pin') as HTMLDialogElement).open).toBe(true);
    p.app.destroy();
  });

  it('0.7: first run ends with "What do you sell?": one tap puts a starter catalogue on the till, removable in one tap', () => {
    const storage = mem();
    const t = till({}, { storage });
    t.type('#sh-addr', DEMO_ADDRESS);
    t.click('[data-cur="EUR"]');
    t.click('#sh-start');
    expect(t.app.view).toBe('start');
    expect(t.root.textContent).toContain('What do you sell?');
    const kinds = Array.from(document.querySelectorAll('[data-kind]')).map((n) => (n as HTMLElement).dataset.kind);
    expect(kinds).toEqual(['cafe', 'bakery', 'market', 'barber', 'bar', 'retail']);
    expect(t.$('#sh-start-done').textContent).toBe('Start with no items');
    t.click('[data-kind="cafe"]');
    expect(t.app.view).toBe('till');
    expect(t.app.items.length).toBe(13);
    expect(t.app.items.every((i) => i.sample && i.currency === 'EUR')).toBe(true);
    expect(t.app.categories.map((c) => c.name)).toEqual(['Coffee', 'Tea & more', 'Bakery', 'Food']);
    expect(t.app.items[0]).toMatchObject({ name: 'Espresso', price: '300', favourite: true });
    expect(t.$('#sh-samples').textContent).toContain('13 sample items');
    // an item the owner edits stops being a sample and stays
    t.app.saveItems(t.app.items.map((i, k) => (k === 0 ? { id: i.id, name: 'House espresso', price: '280', currency: 'EUR' as const, colour: '' as const, category: i.category } : i)));
    t.app.afterItems();
    t.click('#sh-samples-remove');
    expect(t.app.items.map((i) => i.name)).toEqual(['House espresso']);
    expect(t.app.categories.map((c) => c.name)).toEqual(['Coffee']);
    expect(t.$('#sh-samples')).toBeNull();
    // Undo brings them back
    t.click('#sh-undo-act');
    expect(t.app.items.length).toBe(13);
    t.app.destroy();
  });
});

describe('0.4 till: the keypad is a tidy block', () => {
  it('keys keep one shape and a maximum size, whatever space they get', () => {
    const t = till({}, { items });
    t.click('#sh-tab-keys');
    const kb = t.root.querySelector('.sh-keysblock') as HTMLElement;
    const cases: [number, number][] = [[900, 400], [560, 700], [355, 420], [300, 180], [1200, 1200]];
    for (const [w, h] of cases) {
      kb.getBoundingClientRect = () => ({ width: w, height: h, x: 0, y: 0, top: 0, left: 0, right: w, bottom: h, toJSON() {} }) as DOMRect;
      t.app.layoutKeys();
      const st = (t.root.querySelector('.sh-till') as HTMLElement).style;
      const kw = parseFloat(st.getPropertyValue('--kw'));
      const kh = parseFloat(st.getPropertyValue('--kh'));
      const g = parseFloat(st.getPropertyValue('--kg'));
      expect(kw).toBeLessThanOrEqual(KEY_MAX);
      expect(Math.abs(kw / kh - KEY_ASPECT)).toBeLessThan(0.05);
      expect(3 * kw + 2 * g).toBeLessThanOrEqual(w);
      expect(4 * kh + 3 * g).toBeLessThanOrEqual(h);
    }
    t.app.destroy();
  });
});

describe('0.4 payment checking is on by default for a main network shop', () => {
  it('effectiveServer: the free service until the owner chooses; old tills migrate', () => {
    const main = { address: 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', network: 'mainnet' as const };
    expect(effectiveServer({ ...main, server: '', serverChosen: false })).toBe(PUBLIC_SERVICE_URL);
    expect(effectiveServer({ ...main, server: '', serverChosen: true })).toBe('');
    expect(effectiveServer({ ...main, server: 'https://my.example', serverChosen: true })).toBe('https://my.example');
    expect(effectiveServer({ address: DEMO_ADDRESS, network: 'testnet', server: '', serverChosen: false })).toBe('');
    expect(effectiveServer({ address: '', network: 'mainnet', server: '', serverChosen: false })).toBe('');
    // a 0.3 config: no serverChosen field
    expect(sanitizeConfig({ address: main.address, server: '' }).serverChosen).toBe(false);
    expect(sanitizeConfig({ address: main.address, server: 'https://my.example' }).serverChosen).toBe(true);
    expect(sanitizeConfig({ serverChosen: true }).serverChosen).toBe(true);
    const d = sanitizeConfig({});
    expect([d.chime, d.explorer, d.receiptFooter, d.confirmations]).toEqual([false, DEFAULT_EXPLORER, 'Thank you!', 1]);
    expect(sanitizeConfig({ explorer: 'http://bad.example/{txid}' }).explorer).toBe(DEFAULT_EXPLORER);
    expect(sanitizeConfig({ explorer: '' }).explorer).toBe('');
  });
});

describe('0.4 receipts', () => {
  const sale: Sale = {
    id: 'mxk2a1b2c3', createdAt: new Date(2026, 10, 28, 9, 5).getTime(), status: 'paid', address: 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', network: 'mainnet', currency: 'USD',
    fiatMinor: '1233', rateE8: '8000000', baseKoinu: '15412500000', tag: 1, koinu: '15412500001', note: 'table 4', needConfirmations: 1,
    txid: 'a'.repeat(60) + 'b2c3', confirmations: 1, paidAt: 0, lines: [{ name: 'Tea', qty: 2, unit: '500' }], subtotal: '1000', tax: '83', taxBp: 825, tip: '150',
  };
  it('lists items, sums, the total in both currencies with the rate, the status, the short transaction and its explorer link', () => {
    const r = receiptOf(sale, { shopName: 'Corner Cafe', receiptLine: '12 High Street', receiptFooter: 'See you soon!', explorer: DEFAULT_EXPLORER });
    expect(r.items).toEqual([{ name: 'Tea', qty: 2, each: '$5.00', amount: '$10.00' }]);
    expect(r.sums.map((s) => `${s.label}=${s.value}`)).toEqual(['Subtotal=$10.00', 'Tax 8.25%=$0.83', 'Tip=$1.50', 'Total=$12.33']);
    expect([r.total, r.doge, r.rate, r.ref]).toEqual(['$12.33', '154.12500001 DOGE', '1 DOGE = $0.08', '1B2C3']);
    expect(r.status).toEqual({ kind: 'paid', text: 'Paid with Dogecoin' });
    expect(r.txShort).toBe('aaaaaaaa…aab2c3');
    expect(r.explorer).toBe('https://dogechain.com/tx/' + sale.txid);
    const text = receiptText(r, () => '28 Nov 2026, 09:05');
    expect(text.split('\n')).toEqual([
      'Corner Cafe', '12 High Street', '28 Nov 2026, 09:05 · Sale 1B2C3', '',
      '2 x Tea  $10.00', '',
      'Subtotal: $10.00', 'Tax 8.25%: $0.83', 'Tip: $1.50', 'TOTAL: $12.33', 'Paid in DOGE: 154.12500001 DOGE', 'Rate: 1 DOGE = $0.08', '',
      '✓ Paid with Dogecoin', 'Transaction: ' + sale.txid, 'https://dogechain.com/tx/' + sale.txid, 'Note: table 4', '', 'See you soon!',
    ]);
    const node = receiptNode(r, { screen: true });
    expect(node.querySelector('.rc-qr svg')).not.toBeNull();
    expect(node.querySelector('.rc-copy')).not.toBeNull();
    expect(node.querySelector('.rc-status')?.textContent).toBe('Paid with Dogecoin');
    expect(node.querySelector('.rc-line')?.textContent).toBe('12 High Street');
    expect(receiptNode(r).querySelector('.rc-copy')).toBeNull(); // print: no button
  });
  it('no explorer link (and so no QR) for the test network, demo sales, an empty or bad template', () => {
    expect(explorerLink(DEFAULT_EXPLORER, sale.txid, 'testnet')).toBe('');
    expect(explorerLink('', sale.txid, 'mainnet')).toBe('');
    expect(explorerLink('https://x.example/tx', sale.txid, 'mainnet')).toBe('');
    expect(explorerLink(DEFAULT_EXPLORER, 'de1' + '0'.repeat(61), 'mainnet')).toBe('https://dogechain.com/tx/de1' + '0'.repeat(61));
    expect(validExplorer('https://blockchair.com/dogecoin/transaction/{txid}')).toBe(true);
    expect(validExplorer('javascript:alert({txid})')).toBe(false);
    const r = receiptOf({ ...sale, demo: true }, { shopName: 'Demo', explorer: DEFAULT_EXPLORER });
    expect(r.explorer).toBe('');
    expect(receiptNode(r).querySelector('.rc-qr')).toBeNull();
    const m = receiptOf({ ...sale, status: 'marked', txid: undefined }, 'Shop');
    expect(m.status.text).toBe('Paid with Dogecoin (checked by the shop)');
    expect(m.footer).toBe('Thank you!');
  });
});

describe('0.4 install', () => {
  it('knows the device and Safari layout from the user agent', () => {
    expect(installTarget('Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1', 5)).toBe('ipad');
    expect(installTarget('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 5)).toBe('ipad');
    expect(installTarget('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 0)).toBe('other');
    expect(installTarget('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 5)).toBe('iphone-26');
    expect(installTarget('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 5)).toBe('iphone');
    expect(installTarget('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1', 5)).toBe('ios-chrome');
    expect(installTarget('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', 5)).toBe('android');
    expect(artFind('ipad')).toContain('top right');
    expect(artFind('iphone-26')).toContain('bottom right');
  });

  it('the sheet shows the real icon and the steps for this device; the bar button says Install Shop', () => {
    const t = till({}, { items });
    t.app.installer.kind = () => 'ios';
    t.app.refreshChrome();
    const btn = t.$('#sh-install');
    expect(btn.getAttribute('aria-label')).toBe('Install Shop');
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1', configurable: true });
    btn.click();
    const sheet = document.getElementById('sh-installsheet') as HTMLDialogElement;
    expect(sheet.open).toBe(true);
    expect(sheet.querySelector('.sh-ihero-ic')?.getAttribute('src')).toBe('icons/icon-180.png');
    const steps = Array.from(sheet.querySelectorAll('#sh-isteps li')).map((l) => l.textContent);
    expect(steps[0]).toContain('Share at the top right of Safari');
    expect(steps[1]).toContain('Add to Home Screen');
    expect(steps[2]).toContain('Add');
    expect(sheet.querySelectorAll('#sh-isteps svg').length).toBe(3);
    t.app.destroy();
  });

  it('Android browsers without a prompt get the menu steps; installed apps offer nothing', () => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile', configurable: true });
    const i = new Installer(() => undefined);
    expect(i.kind()).toBe('manual');
    i.installed = true;
    expect(i.kind()).toBeNull();
  });

  it('the first time it opens from the home screen it says Installed, once', () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /standalone/.test(q), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    const t = till({}, { items });
    expect(t.$('#sh-installed')?.textContent).toContain('Installed.');
    expect(t.$('#sh-install')).toBeNull();
    t.app.destroy();
    const again = till({}, { storage: t.storage });
    expect(again.$('#sh-installed')).toBeNull();
    again.app.destroy();
    window.matchMedia = mm;
  });
});

describe('0.4 links and ids (for the product page)', () => {
  it('?go=install opens the install sheet and cleans the address; a browser prompt gets its own button', async () => {
    const { openLink } = await import('../src/links.js');
    const t = till({}, { items });
    let replaced = '';
    openLink(t.app, { search: '?go=install', hash: '', pathname: '/shop/app/' }, { replaceState: (_a: unknown, _b: string, url?: string | URL | null) => void (replaced = String(url)) });
    const sheet = document.getElementById('sh-installsheet') as HTMLDialogElement;
    expect(sheet.open).toBe(true);
    expect(sheet.querySelectorAll('#sh-isteps li').length).toBe(3);
    expect(replaced).toBe('/shop/app/');
    // the browser offers its prompt (beforeinstallprompt) after the page loaded: the open sheet gains the button
    let prompted = 0;
    const e = new Event('beforeinstallprompt') as Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
    e.prompt = async () => void prompted++;
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
    const btn = document.getElementById('sh-install-prompt') as HTMLButtonElement;
    expect(btn.textContent).toBe('Install Shop');
    btn.click();
    await sleep(10);
    expect(prompted).toBe(1);
    t.app.destroy();
  });

  it('?go=install does nothing when Shop is already installed; ?go=today and #demo still work', async () => {
    const { openLink } = await import('../src/links.js');
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /standalone/.test(q), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    const t = till({}, { items });
    openLink(t.app, { search: '?go=install', hash: '', pathname: '/shop/app/' }, { replaceState: () => undefined });
    expect((document.getElementById('sh-installsheet') as HTMLDialogElement).open).toBe(false);
    window.matchMedia = mm;
    openLink(t.app, { search: '?go=today', hash: '', pathname: '/shop/app/' }, { replaceState: () => undefined });
    expect(t.app.view).toBe('today');
    openLink(t.app, { search: '', hash: '#demo', pathname: '/shop/app/' }, { replaceState: () => undefined });
    expect(t.app.demo).not.toBeNull();
    t.app.destroy();
  });

  it('no id is used twice, on any screen (till, sale, paid, receipt, customer view, settings, sheets)', () => {
    const dupes = () => {
      const seen = new Map<string, number>();
      for (const n of Array.from(document.querySelectorAll('[id]'))) seen.set(n.id, (seen.get(n.id) ?? 0) + 1);
      return [...seen].filter(([, k]) => k > 1).map(([id]) => id);
    };
    const t = till({ tips: true }, { items });
    const found: string[] = [];
    const look = () => found.push(...dupes());
    look();
    t.click('[data-item="a"]');
    t.click('#sh-charge');
    look();
    t.click('#sh-tip-none');
    t.click('#sh-custview');
    look();
    t.app.markPaid(t.app.activeSale()!.id);
    look();
    t.app.showCustomer(false);
    t.click('#sh-receipt');
    expect((document.getElementById('sh-receiptsheet') as HTMLDialogElement).open).toBe(true);
    look();
    t.app.openSettings(t.$('#sh-settings-btn'));
    look();
    t.app.install(t.$('#sh-settings-btn'));
    look();
    expect([...new Set(found)]).toEqual([]);
    t.app.destroy();
  });
});

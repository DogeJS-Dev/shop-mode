// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ShopApp } from '../src/app.js';
import { Store } from '../src/store.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { BUDGET_KEYS, PUBLIC_SERVICE_URL } from '../shared/public-service.js';
import type { StorageLike } from '../shared/storage.js';
// @ts-expect-error plain JavaScript test helper without types
import { createFakePublic, fakePubkey, p2pkhAddressOfPubkey } from './vendor/fake-public.mjs';

const mem = (): StorageLike => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

function setup(server: string, budget?: string, extra: Partial<ConstructorParameters<typeof ShopApp>[0]> = {}, cfg: Record<string, unknown> = {}) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  const fake = createFakePublic({ time: Math.floor(Date.now() / 1000) + 30 });
  const address = p2pkhAddressOfPubkey(fakePubkey('shop'));
  const store = new Store(mem());
  store.saveConfig({ ...DEFAULT_CONFIG, address, network: 'mainnet', currency: 'DOGE', server, manualRates: {}, ...cfg });
  const budgetStorage = mem();
  if (budget) budgetStorage.setItem(BUDGET_KEYS.blockcypher, budget);
  document.body.innerHTML = '<div id="r"></div>';
  const root = document.getElementById('r') as HTMLElement;
  const app = new ShopApp({ root, store, fetchFn: async () => { throw new TypeError('offline'); }, publicHooks: { fetch: fake.fetch() }, budgetStorage, ...extra });
  return { app, fake, address, root, store };
}
type Internals = { entry: string; charge(): void; poll(): Promise<void>; allSales(): { status: string; koinu: string; txid?: string }[]; destroy(): void };

describe('Shop with the free public service', () => {
  it('0.4: is ON by default for a main network till, says so in one line, and "Stop using it" is remembered', async () => {
    const { app, fake, root, store } = setup('');
    expect(app.serverUrl()).toBe(PUBLIC_SERVICE_URL);
    expect(app.usesFree()).toBe(true);
    const line = root.querySelector('#sh-checkline') as HTMLElement;
    expect(line.textContent).toBe('Payments are checked with a free public service. Change');
    expect(line.querySelector('#sh-check-change')).not.toBeNull();
    // Nothing is sent before a sale exists
    expect(fake.state.log.length).toBe(0);
    app.openSettings(root);
    expect(document.getElementById('sh-s-detect-state')?.textContent).toContain('On: payments are checked with a free public service');
    expect(document.getElementById('sh-s-free-stop')?.hidden).toBe(false);
    (document.getElementById('sh-s-free-stop') as HTMLButtonElement).click();
    expect(app.serverUrl()).toBe('');
    expect(store.loadConfig().serverChosen).toBe(true);
    expect(store.loadConfig().server).toBe('');
    expect(document.getElementById('sh-s-detect-state')?.textContent).toContain('Automatic checking is off');
    (document.getElementById('sh-s-free-use') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 30));
    expect(store.loadConfig().server).toBe(PUBLIC_SERVICE_URL);
    (app as unknown as Internals).destroy();
  });

  it('0.4: a payment found by the free service turns the customer screen and the till green together, with the optional chime', async () => {
    let chimes = 0;
    const buzz: (number | number[])[] = [];
    const { app: t, fake, address } = setup('', undefined, { chime: () => void chimes++, vibrate: (ms: number | number[]) => void buzz.push(ms) }, { chime: true });
    const a = t as unknown as Internals;
    a.entry = '12.5';
    a.charge();
    t.showCustomer(true);
    const cust = document.getElementById('sh-customer') as HTMLElement;
    expect(cust.querySelector('#sh-c-state')?.textContent).toBe('Waiting for payment…');
    expect(cust.querySelector('#sh-c-auto')?.textContent).toBe('This screen turns green by itself when your payment arrives.');
    await a.poll();
    const sale = a.allSales()[0] as { koinu: string };
    fake.fund(address, BigInt(sale.koinu), { height: fake.state.height });
    (t as unknown as { publicBackend: { blockcypher: { http: { clearCache(): void } } } }).publicBackend.blockcypher.http.clearCache();
    await a.poll();
    expect(a.allSales()[0]?.status).toBe('paid');
    expect(cust.textContent).toContain('Paid, thank you');
    expect(document.getElementById('sh-paid-title')?.textContent).toBe('Paid');
    expect(chimes).toBe(1);
    expect(buzz).toEqual([[120, 60, 120]]); // 0.7: a double buzz, and "Vibrate when paid" can turn it off
    a.destroy();
  });

  it('0.4: when checking is unavailable the till says so before the sale, and Mark as paid is the main button', async () => {
    const now = Date.now();
    const used = JSON.stringify({ v: 1, t: Array.from({ length: 100 }, (_, k) => now - 100_000 + k) });
    const { app, root } = setup('', used);
    const a = app as unknown as Internals;
    a.entry = '3';
    a.charge();
    await a.poll();
    app.newSale();
    // 0.7: calm, and what staff do; the reason is one tap away (Why?) and in the line's title.
    expect(root.querySelector('#sh-checkline')?.textContent).toBe('Checking paused. Ask to see "Sent" on the customer\'s phone, then tap Mark as paid. Why?');
    expect(root.querySelector('#sh-checkline')?.className).toContain('is-paused');
    expect(root.querySelector('#sh-checkline')?.getAttribute('title')).toMatch(/^the free service's (hourly )?allowance is used up until .+/);
    a.entry = '4';
    a.charge();
    expect(root.querySelector('#sh-mark')?.className).toContain('primary');
    a.destroy();
  });

  it('marks a sale paid from what the service reports, with one request per poll', async () => {
    const { app, fake, address } = setup(PUBLIC_SERVICE_URL);
    const a = app as unknown as Internals;
    a.entry = '12.5';
    a.charge();
    const sale = a.allSales()[0] as { koinu: string };
    await a.poll(); // network check + first poll
    const before = fake.state.counts.blockcypher;
    fake.fund(address, BigInt(sale.koinu), { height: fake.state.height });
    // the history cache is 20 s: a real poll comes 60 s later
    (app as unknown as { publicBackend: { blockcypher: { http: { clearCache(): void } } } }).publicBackend.blockcypher.http.clearCache();
    await a.poll();
    expect(fake.state.counts.blockcypher - before).toBe(1);
    expect(a.allSales()[0]?.status).toBe('paid');
    a.destroy();
  });

  it('when the allowance is used up it says when it resumes, and Mark as paid still works', async () => {
    const now = Date.now();
    const used = JSON.stringify({ v: 1, t: Array.from({ length: 100 }, (_, k) => now - 100_000 + k) });
    const { app, fake, root } = setup(PUBLIC_SERVICE_URL, used);
    const a = app as unknown as Internals;
    a.entry = '3';
    a.charge();
    await a.poll();
    expect(fake.state.counts.blockcypher).toBe(0);
    expect(root.textContent).toMatch(/Paused to stay within the free service's limits\. Resumes at/);
    (root.querySelector('#sh-mark') as HTMLButtonElement).click();
    expect(a.allSales()[0]?.status).toBe('marked');
    a.destroy();
  });

  it('the test network has no free service, and the till says checking is off', () => {
    const { app, root, store } = setup('');
    store.saveConfig({ ...DEFAULT_CONFIG, address: 'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt', network: 'testnet', manualRates: {} });
    const t = new ShopApp({ root, store, fetchFn: async () => { throw new TypeError('offline'); } });
    expect(t.app.querySelector('#sh-checkline')?.textContent).toBe('You confirm each payment: check your wallet, then tap Mark as paid. Change');
    t.openSettings(root);
    expect(document.getElementById('sh-free-none')?.textContent).toContain('no free public service for the test network');
    (app as unknown as Internals).destroy();
    t.destroy();
  });
});

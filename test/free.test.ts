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

function setup(server: string, budget?: string) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  const fake = createFakePublic({ time: Math.floor(Date.now() / 1000) + 30 });
  const address = p2pkhAddressOfPubkey(fakePubkey('shop'));
  const store = new Store(mem());
  store.saveConfig({ ...DEFAULT_CONFIG, address, network: 'mainnet', currency: 'DOGE', server, manualRates: {} });
  const budgetStorage = mem();
  if (budget) budgetStorage.setItem(BUDGET_KEYS.blockcypher, budget);
  document.body.innerHTML = '<div id="r"></div>';
  const root = document.getElementById('r') as HTMLElement;
  const app = new ShopApp({ root, store, fetchFn: async () => { throw new TypeError('offline'); }, publicHooks: { fetch: fake.fetch() }, budgetStorage });
  return { app, fake, address, root, store };
}
type Internals = { entry: string; charge(): void; poll(): Promise<void>; allSales(): { status: string; koinu: string; txid?: string }[]; destroy(): void };

describe('Shop with the free public service', () => {
  it('is offered on the main network but not used until "Use this"', async () => {
    const { app, fake, root } = setup('');
    app.openSettings(root);
    expect(document.getElementById('sh-s-free')?.textContent).toContain('Free public service (BlockCypher)');
    expect(document.getElementById('sh-s-free-use')?.hidden).toBe(false);
    await new Promise((r) => setTimeout(r, 30));
    // The row was checked (an address is set): network and tip only, no address sent.
    expect(fake.state.log.every((l: string) => !l.includes('/addrs/'))).toBe(true);
    (document.getElementById('sh-s-free-use') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 30));
    expect((app as unknown as { cfg: { server: string } }).cfg.server).toBe(PUBLIC_SERVICE_URL);
    (app as unknown as Internals).destroy();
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

  it('the test network has no free service', () => {
    const { app, root, store } = setup('');
    store.saveConfig({ ...DEFAULT_CONFIG, address: 'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt', network: 'testnet', manualRates: {} });
    const t = new ShopApp({ root, store, fetchFn: async () => { throw new TypeError('offline'); } });
    t.openSettings(root);
    expect(document.getElementById('sh-free-none')?.textContent).toContain('no free public service for the test network');
    (app as unknown as Internals).destroy();
    t.destroy();
  });
});

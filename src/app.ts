import { EsploraLiteBackend } from '@dogejs/backends/lite';
import { addressHint, addressNetwork, DEFAULT_CONFIG, effectiveServer, type Config } from './config.js';
import { createSale } from './create.js';
import { DEMO_ADDRESS, DEMO_NETWORK, DEMO_RATE_E8, DEMO_RATE_SOURCE, DemoSource } from './demo.js';
import { checkServer, pollSales, type Source } from './detect.js';
import { clear, copyWithFlash, downloadText, el, makeModal, put, type Modal } from './dom.js';
import { CURRENCY_SYMBOL, FIAT_CURRENCIES, formatDogeText, formatFiat, formatScaled, groupThousands, isFiat, pressKey, tagDigits, type Currency, type FiatCurrency } from './money.js';
import { qrSvg } from './qr.js';
import { RATE_OLD_MS, RateFeed, type FetchFn } from './rate.js';
import { expiresAt, isOpen, saleState, startOfDay, transition, type Sale, type SaleEvent, type SaleLine } from './sale.js';
import { looksSecret } from './secrets.js';
import { netLabel } from './servers.js';
import { isPublicService, makePublicService, type PublicServiceTestHooks } from '../shared/public-service.js';
import type { StorageLike } from '../shared/storage.js';
import { Store } from './store.js';
import { buildPaymentLink } from './uri.js';
import { addCustom, addItem, DEMO_ITEMS, emptyCart, itemCount, lineTotal, moneyText, setQty, subtotalOf, tipFromPercent, TIP_PERCENTS, totalsOf, parsePrice, type Cart, type CartTotals, type QuickItem } from './cart.js';
import { checkNowAt, DEMO_PLAN, FREE_PLAN, HOUR_MS, nextCheckAt, PollLedger, SERVER_PLAN, stillChecking, type PollPlan } from './poll-plan.js';
import { dayReport, fiatText } from './history.js';
import { PinLock } from './pin.js';
import { Installer, isIos, isStandalone, WakeLock } from './pwa.js';
import { openInstallSheet, promptButton } from './ui-install.js';
import { openSettings } from './ui-settings.js';
import { renderToday, openDetails } from './ui-today.js';
import { askPin } from './ui-pin.js';
import { openReceipt } from './ui-print.js';
import { StaffGesture } from './staff.js';
import { itemSuggestions, longPress, openItemSheet } from './ui-items.js';
import { chime, vibrate } from './sound.js';
import type { CartLine } from './cart.js';

export interface AppDeps {
  root: HTMLElement;
  store: Store;
  fetchFn: FetchFn;
  makeSource?: (url: string) => Source;
  now?: () => number;
  /** Schedules (tests may shorten them). */
  plans?: { free?: PollPlan; server?: PollPlan; demo?: PollPlan };
  /** Tests: where the free public service is (a local fake). */
  publicHooks?: PublicServiceTestHooks;
  /** Storage for the free service's request budget (shared by every DogeJS page). Default: localStorage. */
  budgetStorage?: StorageLike | null;
  /** Where receipts, day summaries and the counter sign are drawn for printing. */
  printRoot?: HTMLElement;
  /** Called when the theme changes, so the page can restyle itself. */
  onTheme?: (t: 'light' | 'dark') => void;
  print?: () => void;
  download?: (name: string, text: string, type?: string) => void;
  /** Web Share; resolves false when not available or refused. */
  share?: (text: string, title: string) => Promise<boolean>;
  installer?: Installer;
  wake?: WakeLock;
  /** Whether the browser is online (default navigator.onLine). */
  online?: () => boolean;
  /** Base path of site images (default '../../images/'). */
  images?: string;
  /** Plays the payment chime (default: a short tone with Web Audio). */
  chime?: () => void;
  /** Vibrates where supported (default: navigator.vibrate). */
  vibrate?: (ms: number) => void;
}

export interface Rate {
  priceE8: string;
  source: string;
  time?: number;
  manual: boolean;
}

export type View = 'setup' | 'start' | 'till' | 'today';

/** A charge waiting for the customer to choose a tip. */
interface PendingCharge {
  currency: Currency;
  lines: SaleLine[];
  subtotal: bigint;
  note: string;
}

export function hhmm(t: number): string {
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
export function fullTime(t: number): string {
  return new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
export function dayName(t: number): string {
  return new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
export function shortTx(txid: string): string {
  return txid.slice(0, 8) + '…' + txid.slice(-6);
}

const ICON = {
  settings: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  today: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  del: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7 6-7Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 9l6 6M18 9l-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  customer: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 21h8M12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  share: '<svg viewBox="0 0 50 50" aria-hidden="true" focusable="false"><path d="M25 6v26M16 15l9-9 9 9" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 21h-6v23h28V21h-6" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/></svg>',
  install: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v12M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 17v3h14v-3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 52 52" aria-hidden="true" focusable="false"><circle class="c" cx="26" cy="26" r="24"/><path class="t" d="M14 27l8 8 16-17"/></svg>',
};
export function icon(name: keyof typeof ICON, cls = 'sh-ic'): HTMLElement {
  const s = el('span', { class: cls, 'aria-hidden': 'true' });
  s.innerHTML = ICON[name];
  return s;
}

/** Keypad keys: width to height, and the largest width (px). */
export const KEY_ASPECT = 1.36;
export const KEY_MAX = 128;

export class ShopApp {
  cfg: Config;
  sales: Sale[];
  items: QuickItem[];
  demoSales: Sale[] = [];
  demo: { source: DemoSource; saved: Config; timers: number[] } | null = null;
  view: View = 'setup';
  cart: Cart;
  entry = '';
  note = '';
  activeId: string | null = null;
  /** The customer-facing screen is showing. */
  customer = false;
  pending: PendingCharge | null = null;
  padTab: 'keys' | 'items' = 'keys';
  /** The items grid is in Edit mode (tap a tile to change it). */
  editItems = false;
  /** First-run suggestions still on offer (ids). */
  suggestions: string[] = [];
  private staff: StaffGesture | null = null;
  private ro: ResizeObserver | null = null;
  private custPushed = false;
  todayDay: number;
  readonly feed: RateFeed;
  readonly now: () => number;
  readonly lock: PinLock;
  readonly installer: Installer;
  readonly wake: WakeLock;
  readonly online: () => boolean;
  readonly ledger: PollLedger;
  readonly images: string;

  private source: Source | null = null;
  private sourceKey = '';
  private verified = '';
  server: { state: 'none' | 'ok' | 'bad' | 'paused'; message: string } = { state: 'none', message: '' };
  private timer = 0;
  private rateTimer = 0;
  private lastUnit: Currency = 'DOGE';
  private cancelArmed = 0;
  private polling = false;
  private lastCheckAt = 0;
  private lastManualAt = 0;
  private checked = new Set<string>();
  private baseline = new Map<string, Set<string>>();
  private wasOnline = true;

  readonly app: HTMLElement;
  private live: HTMLElement;
  private notices: HTMLElement;
  readonly hostBody: HTMLElement;
  private custHost: HTMLElement;
  readonly modals: { settings: Modal; details: Modal; confirm: Modal; cart: Modal; receipt: Modal; pin: Modal; items: Modal; item: Modal; install: Modal; day: Modal };

  constructor(readonly deps: AppDeps) {
    this.now = deps.now ?? Date.now;
    this.cfg = deps.store.loadConfig();
    this.sales = deps.store.loadSales();
    this.items = deps.store.loadItems();
    this.feed = new RateFeed(deps.fetchFn, this.now);
    this.feed.seed(deps.store.loadRates() as never);
    this.lock = new PinLock(this.now);
    this.installer = deps.installer ?? new Installer(() => this.refreshChrome());
    this.wake = deps.wake ?? new WakeLock();
    this.online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
    this.ledger = new PollLedger(deps.store.ledgerStore(), this.now);
    this.images = deps.images ?? '../../images/';
    this.todayDay = startOfDay(this.now());
    this.cart = emptyCart(this.cfg.currency);
    this.modals = {
      settings: makeModal('sh-settings', 'Settings', true),
      details: makeModal('sh-details', 'Sale'),
      confirm: makeModal('sh-confirm', 'Are you sure?'),
      cart: makeModal('sh-cartsheet', 'Current sale'),
      receipt: makeModal('sh-receiptsheet', 'Receipt'),
      pin: makeModal('sh-pin', 'Staff PIN'),
      items: makeModal('sh-items', 'Items', true),
      item: makeModal('sh-itemsheet', 'Add an item'),
      install: makeModal('sh-installsheet', 'Install Shop', true),
      day: makeModal('sh-day', 'Close the day'),
    };
    this.app = el('div', { class: 'sh-app', id: 'sh-app' });
    this.live = el('div', { class: 'ap-offscreen', role: 'status', 'aria-live': 'polite' });
    this.notices = el('div', { class: 'sh-notices' });
    this.hostBody = el('div', { class: 'sh-host' });
    this.custHost = el('div', { class: 'sh-customer', id: 'sh-customer', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Customer screen' });
    this.app.append(this.notices, this.hostBody, this.custHost, this.live, ...Object.values(this.modals).map((m) => m.dialog));
    deps.root.append(this.app);
    this.view = this.cfg.address ? 'till' : 'setup';
    this.lastUnit = this.unit();
    this.cart = emptyCart(this.lastUnit);
    this.padTab = this.tillItems().length ? 'items' : 'keys';
    this.wasOnline = this.online();
    if (this.view === 'till') this.restoreSession();
    this.render();
    // The back gesture (or button) while the customer screen shows returns to the till; the sale stays.
    window.addEventListener('popstate', () => {
      if (this.custPushed) {
        this.custPushed = false;
        if (this.customer) this.showCustomer(false);
      }
    });
    window.addEventListener('pagehide', () => this.saveSession());
    // Rotation, Split View, Stage Manager, browser bars coming and going: the keypad is sized again.
    let raf = 0;
    const relayout = () => {
      if (raf) return;
      raf = window.requestAnimationFrame?.(() => {
        raf = 0;
        this.layoutKeys();
      }) ?? 0;
    };
    window.addEventListener('resize', relayout);
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(relayout);
      this.ro.observe(this.app);
    }
    this.installedNote();
    this.applyTheme();
    this.timer = window.setInterval(() => void this.tick(), 1000);
    this.rateTimer = window.setInterval(() => void this.refreshRate(), 60_000);
    window.addEventListener('online', () => this.onOnline(true));
    window.addEventListener('offline', () => this.onOnline(false));
    document.addEventListener('keydown', (e) => this.onKey(e));
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());
    } catch {
      /* old browser */
    }
    void this.refreshRate();
  }

  destroy(): void {
    clearInterval(this.timer);
    clearInterval(this.rateTimer);
    this.demo?.timers.forEach((t) => clearTimeout(t));
    this.wake.set(false);
  }

  /* ---------- state helpers ---------- */

  allSales(): Sale[] {
    return this.demo ? this.demoSales : this.sales;
  }
  setSales(list: Sale[]): void {
    if (this.demo) this.demoSales = list;
    else {
      this.sales = list;
      this.deps.store.saveSales(list);
    }
    this.updateNotices();
  }
  saveConfig(): void {
    if (this.demo) return;
    this.deps.store.saveConfig(this.cfg);
    this.updateNotices();
  }
  saveItems(items: QuickItem[]): void {
    this.items = items;
    if (!this.demo) this.deps.store.saveItems(items);
    this.updateNotices();
  }
  announce(text: string): void {
    this.live.textContent = '';
    window.setTimeout(() => (this.live.textContent = text), 30);
  }
  /** Runs `fn` when no PIN is set or the right PIN is entered. */
  guard(reason: string, fn: () => void, opener?: Element | null): void {
    if (this.lock.isOpen(this.cfg.pin)) return fn();
    askPin(this, reason, fn, opener ?? null);
  }
  theme(): 'light' | 'dark' {
    if (this.cfg.theme !== 'auto') return this.cfg.theme;
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }
  applyTheme(): void {
    const t = this.theme();
    this.app.dataset.theme = t;
    this.deps.onTheme?.(t);
  }

  currentRate(): Rate | null {
    if (this.demo) return { priceE8: DEMO_RATE_E8, source: DEMO_RATE_SOURCE, manual: false };
    const c = this.cfg.currency;
    if (!isFiat(c)) return null;
    const m = this.cfg.manualRates[c];
    if (m) return { priceE8: m, source: 'Set by hand', manual: true };
    const q = this.feed.get(c);
    if (!q) return null;
    const r: Rate = { priceE8: q.priceE8, source: q.source, manual: false };
    r.time = q.sourceTime ?? q.fetchedAt;
    return r;
  }
  /** What the till sells in: the shop currency when a rate is known, otherwise DOGE. */
  unit(): Currency {
    const c = this.cfg.currency;
    if (!isFiat(c)) return 'DOGE';
    return this.currentRate() ? c : 'DOGE';
  }
  /** Quick items usable now (priced in the till's unit). */
  tillItems(): QuickItem[] {
    const u = this.unit();
    return this.items.filter((i) => i.currency === u);
  }

  async refreshRate(): Promise<void> {
    if (this.demo || !isFiat(this.cfg.currency) || document.hidden || !this.online()) return;
    const ok = await this.feed.refresh();
    if (ok) this.deps.store.saveRates(this.feed.all());
    this.afterRate();
  }
  afterRate(): void {
    const u = this.unit();
    if (u !== this.lastUnit) {
      this.lastUnit = u;
      this.entry = '';
      this.cart = emptyCart(u);
    }
    if (this.view === 'till') this.updateTill();
    this.updateSettingsRate?.();
  }
  updateSettingsRate?: () => void;

  /* ---------- payment detection ---------- */

  private publicBackend: ReturnType<typeof makePublicService> | undefined;
  publicSource(): ReturnType<typeof makePublicService> {
    if (!this.publicBackend) {
      let storage = this.deps.budgetStorage;
      if (storage === undefined) {
        try {
          storage = globalThis.localStorage ?? null;
        } catch {
          storage = null;
        }
      }
      // 10 s cache: checks 15 s apart always ask the service again; a double tap shares one request.
      this.publicBackend = makePublicService(storage, this.deps.publicHooks, { cacheMs: 10_000 });
    }
    return this.publicBackend;
  }
  makeSourceFor(url: string, timeoutMs: number): Source {
    if (isPublicService(url)) return this.publicSource() as unknown as Source;
    return this.deps.makeSource ? this.deps.makeSource(url) : new EsploraLiteBackend({ baseUrl: url, timeoutMs });
  }
  resetSource(): void {
    this.source = null;
    this.sourceKey = '';
    this.verified = '';
  }
  private source_(): Source | null {
    if (this.demo) return this.demo.source;
    const key = this.serverUrl();
    if (!key) return null;
    if (this.source && this.sourceKey === key) return this.source;
    try {
      this.source = this.makeSourceFor(key, 10_000);
    } catch {
      this.source = null;
    }
    this.sourceKey = key;
    this.verified = '';
    return this.source;
  }
  /** The server payments are checked with ('' = none): the owner's choice or the free service by default. */
  serverUrl(): string {
    return this.demo ? '' : effectiveServer(this.cfg);
  }
  usesFree(): boolean {
    return !this.demo && isPublicService(this.serverUrl());
  }
  /**
   * Whether payments will be detected by themselves right now, and if not, why (shown on the staff side before
   * a sale starts, so nobody waits for a green screen that cannot come).
   */
  autoCheck(): { on: boolean; why: string } {
    if (this.demo) return { on: true, why: '' };
    const url = this.serverUrl();
    if (!url) return { on: false, why: this.cfg.network === 'testnet' ? 'no server for the test network' : 'turned off in Settings' };
    if (!this.online()) return { on: false, why: 'offline' };
    if (this.server.state === 'paused' && this.pausedUntil > this.now()) return { on: false, why: 'the free service\'s hourly allowance is used up until ' + hhmm(this.pausedUntil) };
    if (this.server.state === 'bad') return { on: false, why: this.server.message || 'the server is not answering' };
    if (this.usesFree()) {
      const p = this.plan();
      const at = this.ledger.fitsAt(1, p.hourCap ?? 80, p.dayCap ?? 800, this.now());
      if (at > this.now() + 60_000) return { on: false, why: 'the free service\'s allowance is used up' + (Number.isFinite(at) ? ' until ' + hhmm(at) : '') };
      try {
        const b = this.publicSource().budget().blockcypher;
        if (b.nextAt > this.now() + 2000) return { on: false, why: 'the free service\'s hourly allowance is used up until ' + hhmm(b.nextAt) };
      } catch {
        /* no budget store */
      }
    }
    return { on: true, why: '' };
  }
  plan(): PollPlan {
    if (this.demo) return this.deps.plans?.demo ?? DEMO_PLAN;
    return this.usesFree() ? this.deps.plans?.free ?? FREE_PLAN : this.deps.plans?.server ?? SERVER_PLAN;
  }
  private freeUsed(): number {
    try {
      return this.publicSource().budget().blockcypher.windows.find((w) => w.label === 'hour')?.used ?? 0;
    } catch {
      return 0;
    }
  }
  /** Checks left this hour for the till's own count (free service only). */
  checksLeft(): number | null {
    if (!this.usesFree()) return null;
    const p = this.plan();
    return Math.max(0, (p.hourCap ?? 0) - this.ledger.used(HOUR_MS, this.now()));
  }

  /** Expires waiting sales whose time ran out (no request needed). */
  private expireLocal(): void {
    const t = this.now();
    const ups = this.allSales().filter((s) => isOpen(s) && !s.txid && t >= expiresAt(s)).map((s) => ({ saleId: s.id, event: { type: 'expire' } as SaleEvent }));
    if (ups.length) this.applyUpdates(ups);
  }

  private async tick(): Promise<void> {
    this.expireLocal();
    if (this.polling) return;
    const src = this.demo ? this.demo.source : this.serverUrl() ? 1 : null;
    if (!src || !this.online()) return;
    if (this.server.state === 'paused' && this.pausedUntil > this.now()) return;
    const sales = this.allSales().filter((s) => s.network === this.cfg.network);
    const due = nextCheckAt({ sales, lastCheckAt: this.lastCheckAt, checked: this.checked, now: this.now(), plan: this.plan(), ...(this.usesFree() ? { ledger: this.ledger } : {}), cost: sales.some((s) => isOpen(s) && s.txid) ? 2 : 1 });
    if (due === null || due > this.now()) return;
    await this.poll();
  }
  private pausedUntil = 0;

  /** One round of checking. `include`: an expired sale to look for too (Check now). */
  async poll(include?: string): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.pollOnce(include);
    } finally {
      this.polling = false;
    }
  }
  private async pollOnce(include?: string): Promise<void> {
    const src = this.source_();
    if (!src) return;
    const free = this.usesFree();
    const t0 = this.now();
    this.lastCheckAt = t0;
    const before = free ? this.freeUsed() : 0;
    try {
      if (this.verified !== this.sourceKey && !this.demo) {
        const c = await checkServer(src, this.cfg.network);
        if (!c.ok) {
          this.setServer(/Paused/.test(c.reason) ? 'paused' : 'bad', c.reason);
          return;
        }
        this.verified = this.sourceKey;
      }
      const watched = this.allSales().filter((s) => (isOpen(s) && stillChecking(s, t0)) || s.id === include);
      const res = await pollSales(src, this.allSales(), this.now(), this.cfg.network, { baseline: this.baseline, ...(include ? { include: new Set([include]) } : {}) });
      for (const s of watched) this.checked.add(s.id);
      if (res.error) this.setServer(/Paused/.test(res.error) ? 'paused' : 'bad', res.error);
      else this.setServer('ok', '');
      this.applyUpdates(res.updates);
    } finally {
      if (free) this.ledger.record(Math.max(1, this.freeUsed() - before), t0);
    }
  }
  private setServer(state: 'ok' | 'bad' | 'paused' | 'none', message: string): void {
    if (state === 'paused') {
      const b = this.usesFree() ? this.publicSource().budget().blockcypher : null;
      this.pausedUntil = Math.max(this.now() + 60_000, b?.pausedUntil ?? 0, b?.nextAt ?? 0);
    }
    this.server = { state, message };
    this.updateStatus();
  }

  /** "Check now": one check right away, within the allowance. */
  async checkNow(saleId: string): Promise<void> {
    const at = checkNowAt({ now: this.now(), lastManualAt: this.lastManualAt, plan: this.plan(), ...(this.usesFree() ? { ledger: this.ledger } : {}) });
    if (!this.online()) return this.announce('Offline. Checking resumes when the connection is back.');
    if (at > this.now()) {
      const wait = at - this.now();
      this.flashState(wait > 60_000 ? `Checked enough for now. Next check at ${hhmm(at)}.` : 'Checked a moment ago. Try again in a few seconds.');
      return;
    }
    this.lastManualAt = this.now();
    this.pausedUntil = 0;
    this.flashState('Checking…');
    await this.poll(saleId);
    const s = this.allSales().find((x) => x.id === saleId);
    if (s) this.flashState(this.server.state === 'ok' ? saleState(s).text : this.server.message);
  }
  private flashState(text: string): void {
    const n = document.getElementById('sh-state-text');
    if (n) n.textContent = text;
    this.announce(text);
  }

  applyUpdates(updates: { saleId: string; event: SaleEvent }[]): void {
    if (updates.length === 0) return;
    let changed = false;
    const next = this.allSales().map((s) => {
      let cur = s;
      for (const u of updates) if (u.saleId === s.id) cur = transition(cur, u.event);
      if (cur !== s) changed = true;
      return cur;
    });
    if (!changed) return;
    const wasActive = this.activeSale();
    const before = new Map(this.allSales().map((x) => [x.id, x.status]));
    this.setSales(next);
    // A payment found by the checks (not one marked by hand): the optional chime and a short buzz.
    if (next.some((x) => x.status === 'paid' && before.get(x.id) !== 'paid')) this.paidFeedback();
    const now = this.activeSale();
    if (now && wasActive && (now.status !== wasActive.status || saleState(now).label !== saleState(wasActive).label)) {
      const st = saleState(now);
      this.announce(st.kind === 'paid' ? `Paid. ${this.amountText(now)}` : st.text);
    }
    this.refreshSale();
  }

  private paidFeedback(): void {
    if (this.cfg.chime) (this.deps.chime ?? chime)();
    (this.deps.vibrate ?? vibrate)(180);
  }

  /* ---------- the sale in progress survives a reload ---------- */

  saveSession(): void {
    if (this.demo || this.view === 'setup') return;
    this.deps.store.saveSession({
      activeId: this.activeId,
      entry: this.entry,
      note: this.note,
      cart: { currency: this.cart.currency, lines: this.cart.lines.map((l) => ({ key: l.key, ...(l.itemId ? { itemId: l.itemId } : {}), name: l.name, unit: l.unit.toString(), qty: l.qty })) },
      pending: this.pending ? { currency: this.pending.currency, lines: this.pending.lines, subtotal: this.pending.subtotal.toString(), note: this.pending.note } : null,
      at: this.now(),
    });
  }
  private restoreSession(): void {
    const ss = this.deps.store.loadSession(this.now());
    if (!ss) return;
    const u = this.unit();
    if (ss.cart.currency === u) this.cart = { currency: u, lines: ss.cart.lines.map((l): CartLine => ({ key: l.key, ...(l.itemId ? { itemId: l.itemId } : {}), name: l.name, unit: BigInt(l.unit), qty: l.qty })) };
    if (ss.cart.currency === u || ss.entry === '') this.entry = ss.entry;
    this.note = ss.note.slice(0, 120);
    const a = ss.activeId ? this.sales.find((x) => x.id === ss.activeId) : undefined;
    if (a && a.status !== 'cancelled') this.activeId = a.id;
    else if (ss.pending && ss.pending.currency === u) this.pending = { currency: u, lines: ss.pending.lines, subtotal: BigInt(ss.pending.subtotal), note: ss.pending.note };
  }

  activeSale(): Sale | null {
    return this.activeId ? this.allSales().find((s) => s.id === this.activeId) ?? null : null;
  }
  amountText(s: Sale): string {
    if (isFiat(s.currency) && s.fiatMinor !== undefined) return formatFiat(BigInt(s.fiatMinor), s.currency);
    return formatDogeText(BigInt(s.koinu), true) + ' DOGE';
  }

  /* ---------- online / offline ---------- */

  private onOnline(on: boolean): void {
    if (on === this.wasOnline) return;
    this.wasOnline = on;
    if (on) {
      this.announce('Back online');
      this.lastCheckAt = 0;
      void this.refreshRate();
    } else this.announce('Offline. The till still works: confirm payments in your wallet and tap Mark as paid.');
    this.refreshChrome();
  }

  /** Redraws the bar and the sale screen after something outside the till changed (online, install). */
  refreshChrome(): void {
    const bar = this.hostBody.querySelector('.sh-bar');
    if (bar && this.view !== 'setup') bar.replaceWith(this.bar());
    this.updateNotices();
    this.updateStatus();
    promptButton(this);
    if (this.view === 'till') this.refreshSale();
    if (this.view === 'setup') this.render();
  }

  /* ---------- rendering ---------- */

  render(): void {
    this.app.dataset.demo = this.demo ? '1' : '0';
    this.app.dataset.view = this.view;
    clear(this.hostBody);
    this.tillEls = null;
    this.updateNotices();
    if (this.view === 'setup') this.renderSetup();
    else if (this.view === 'start') this.renderStart();
    else if (this.view === 'today') renderToday(this);
    else this.renderTill();
    this.renderCustomer();
    this.wake.set(this.wantsWake());
  }

  private wantsWake(): boolean {
    const a = this.activeSale();
    return this.customer || !!this.pending || (!!a && a.status === 'waiting');
  }

  updateNotices(): void {
    clear(this.notices);
    if (!this.deps.store.ok && !this.demo) {
      this.notices.append(el('p', { class: 'ap-notice is-warn', id: 'sh-store-note' }, 'This browser is not saving your settings or sales (private mode or storage full). The till still works until you close it.'));
    }
  }

  /* --- top bar --- */

  bar(): HTMLElement {
    const left = el('div', { class: 'sh-brand' }, el('img', { class: 'sh-logo', src: 'icons/icon-192.png', alt: '', width: '28', height: '28' }), el('span', { class: 'sh-shop', title: this.cfg.shopName || 'Shop' }, this.cfg.shopName || 'Shop'));
    const pills = el('div', { class: 'sh-pills', id: 'sh-pills' });
    const right = el('div', { class: 'sh-bar-btns' });
    const inst = this.installer.kind();
    if (inst && !this.deps.store.loadUi().installHidden) right.append(el('button', { type: 'button', class: 'sh-iconbtn sh-install', id: 'sh-install', 'aria-label': 'Install Shop', onclick: (e) => this.install(e.currentTarget as Element) }, icon('install'), el('span', { class: 'sh-lbl' }, 'Install Shop')));
    if (this.view === 'today') {
      left.prepend(el('button', { type: 'button', class: 'sh-iconbtn sh-back', id: 'sh-back', 'aria-label': 'Back to the till', onclick: () => { this.view = 'till'; this.render(); } }, icon('back'), el('span', {}, 'Till')));
    } else {
      right.append(el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-sales', onclick: () => { this.view = 'today'; this.todayDay = startOfDay(this.now()); this.render(); } }, icon('today'), el('span', { class: 'sh-lbl' }, 'Today')));
    }
    right.append(el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-settings-btn', 'aria-label': 'Settings', onclick: (e) => this.openSettings(e.currentTarget as Element) }, icon('settings'), el('span', { class: 'sh-lbl' }, 'Settings')));
    if (this.demo) right.append(el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-demo-exit', onclick: () => this.stopDemo() }, 'Exit demo'));
    const bar = el('header', { class: 'sh-bar' }, left, pills, right);
    window.setTimeout(() => this.updateStatus(), 0);
    return bar;
  }

  /** The pills in the bar: Demo, Offline, and the payment-check state. */
  updateStatus(): void {
    const pills = document.getElementById('sh-pills');
    if (pills) {
      clear(pills);
      if (this.demo) {
        pills.append(el('span', { class: 'ap-demo sh-demo-pill' }, 'Demo'));
        // Narrow screens: the Demo pill itself is the way out (there is no room for an Exit demo button).
        pills.append(el('button', { type: 'button', class: 'sh-demo-x', id: 'sh-demo-x', 'aria-label': 'Exit demo', onclick: () => this.stopDemo() }, el('span', { class: 'ap-demo' }, 'Demo ✕')));
      }
      if (!this.online()) pills.append(el('span', { class: 'sh-pill is-off', id: 'sh-offline' }, 'Offline'));
      else if (this.view !== 'setup') {
        const [text, cls, title] = this.serverPill();
        pills.append(el('span', { class: 'sh-pill ' + cls, id: 'sh-server', title }, text));
      }
    }
    const a = this.activeSale();
    const s = document.getElementById('sh-state-text');
    if (s && a) s.textContent = this.stateLine(a);
    this.drawCheckLine();
  }
  private serverPill(): [string, string, string] {
    if (this.demo) return ['Simulated checks', 'is-ok', 'Payments are simulated in the demo'];
    if (!this.serverUrl()) return ['You confirm payments', '', 'No automatic checking: check your wallet and tap Mark as paid'];
    if (this.server.state === 'paused') return ['Checks paused', 'is-warn', this.server.message];
    if (this.server.state === 'bad') return ['Server problem', 'is-bad', this.server.message];
    return [this.usesFree() ? 'Free service' : 'Server', this.server.state === 'ok' ? 'is-ok' : '', this.usesFree() ? 'Payments are checked with the free public service' : 'Payments are checked with your server'];
  }

  /** The sentence under the QR: the sale's state, or why it cannot be checked. */
  stateLine(s: Sale): string {
    const st = saleState(s);
    if (st.kind !== 'waiting' && st.kind !== 'expired') return st.text;
    if (this.demo) return st.text;
    if (!this.online()) return 'Offline: check your wallet, then tap Mark as paid.';
    if (!this.serverUrl()) return st.kind === 'expired' ? st.text : 'Check your wallet, then tap Mark as paid.';
    if (this.server.state === 'paused' || this.server.state === 'bad') return this.server.message;
    return st.text;
  }

  /* --- first run --- */

  private renderSetup(): void {
    let addr = '';
    let cur: Currency = this.cfg.currency;
    const intro = 'Payments go straight to this address. Never a private key or recovery phrase.';
    const state = el('p', { class: 'sh-help', id: 'sh-addr-state', role: 'status', 'aria-live': 'polite' }, intro);
    const input = el('input', { type: 'text', id: 'sh-addr', class: 'sh-big', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'D…', 'aria-describedby': 'sh-addr-state' });
    const name = el('input', { type: 'text', id: 'sh-name', autocomplete: 'organization', maxlength: '60', placeholder: 'Corner Cafe' });
    const go = el('button', { type: 'button', class: 'sh-charge', id: 'sh-start', disabled: true }, 'Open the till');
    const chips = el('div', { class: 'sh-chips', role: 'radiogroup', 'aria-label': 'Currency' });
    const cs: Currency[] = [...FIAT_CURRENCIES, 'DOGE'];
    const paint = () => {
      for (const b of Array.from(chips.children)) {
        const on = (b as HTMLElement).dataset.cur === cur;
        b.setAttribute('aria-checked', String(on));
        b.setAttribute('tabindex', on ? '0' : '-1');
      }
    };
    for (const c of cs) {
      chips.append(el('button', { type: 'button', role: 'radio', class: 'sh-chip', 'data-cur': c, 'aria-checked': String(c === cur), tabindex: c === cur ? '0' : '-1', onclick: () => { cur = c; paint(); } }, c === 'DOGE' ? 'DOGE only' : `${CURRENCY_SYMBOL[c as FiatCurrency]} ${c}`));
    }
    chips.addEventListener('keydown', (e) => {
      const i = cs.indexOf(cur);
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      cur = cs[(i + d + cs.length) % cs.length] as Currency;
      paint();
      (chips.querySelector(`[data-cur="${cur}"]`) as HTMLElement | null)?.focus();
    });
    const setState = (text: string, kind: '' | 'ok' | 'bad') => {
      state.textContent = text;
      state.className = 'sh-help' + (kind ? ' is-' + kind : '');
    };
    input.addEventListener('input', () => {
      const v = input.value.trim();
      addr = '';
      go.disabled = true;
      if (looksSecret(v)) {
        input.value = '';
        setState('That looks like a private key or recovery phrase, so it was cleared. Paste your receiving address instead. It starts with D.', 'bad');
        return;
      }
      if (!v) return setState(intro, '');
      const net = addressNetwork(v);
      if (!net) return setState(addressHint(v), 'bad');
      addr = v;
      go.disabled = false;
      setState(`Valid address on the ${netLabel(net)}.`, 'ok');
    });
    const finish = () => {
      if (!addr) return;
      this.cfg = { ...this.cfg, address: addr, network: addressNetwork(addr) ?? 'mainnet', currency: cur, shopName: name.value.trim().slice(0, 60) };
      this.saveConfig();
      this.lastUnit = this.unit();
      this.cart = emptyCart(this.lastUnit);
      // Next: "Add your first items" (skippable), unless items exist already (a restored or older till).
      this.view = this.items.length ? 'till' : 'start';
      this.suggestions = itemSuggestions(this.cfg.currency).map((i) => i.id);
      this.render();
      void this.refreshRate();
    };
    go.addEventListener('click', finish);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish();
    });
    const inst = this.installer.kind();
    this.hostBody.append(
      el(
        'div',
        { class: 'sh-setup', id: 'sh-setup' },
        inst ? this.installCard('sh-install-setup') : null,
        el('img', { class: 'sh-setup-coin', src: 'icons/icon-192.png', alt: '', width: '56', height: '56' }),
        el('h1', { class: 'sh-h' }, 'Take Dogecoin at your counter'),
        el('p', { class: 'sh-sub' }, 'Set up once. Everything stays in this browser.'),
        el('label', { for: 'sh-addr' }, 'Your Dogecoin address'),
        input,
        state,
        el('p', { class: 'sh-label', id: 'sh-cur-l' }, 'Prices in'),
        chips,
        el('label', { for: 'sh-name' }, 'Shop name ', el('span', { class: 'sh-opt' }, 'optional')),
        name,
        el('div', { class: 'sh-setup-go' }, go),
        el('p', { class: 'sh-setup-alt' }, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-demo-in', onclick: () => this.startDemo() }, 'Try the demo'), ' ', el('span', {}, 'No address needed. Test network, nothing real.')),
      ),
    );
    if (!isIos() && window.matchMedia?.('(pointer: fine)').matches) setTimeout(() => input.focus(), 0);
  }

  /** The big "Install Shop" card: the real icon, one line, one button. */
  installCard(id: string): HTMLElement {
    return el(
      'div',
      { class: 'sh-installcard', id: id + '-card' },
      el('img', { class: 'sh-installcard-ic', src: 'icons/icon-180.png', alt: '', width: '56', height: '56' }),
      el('div', { class: 'sh-installcard-t' }, el('b', {}, 'Put Shop on your Home Screen'), el('span', {}, 'It opens full screen, like an app, and works offline.')),
      el('button', { type: 'button', class: 'sh-btn primary sh-installcard-go', id, onclick: (e) => this.install(e.currentTarget as Element) }, 'Install Shop'),
    );
  }

  /* --- after setup: "Add your first items" --- */

  private renderStart(): void {
    const sug = itemSuggestions(this.cfg.currency).filter((i) => this.suggestions.includes(i.id));
    const list = el('ul', { class: 'sh-sugs', id: 'sh-sugs' });
    for (const it of sug) {
      list.append(
        el(
          'li',
          { class: 'sh-sug' },
          el('span', { class: 'sh-item sh-sug-tile' + (it.colour ? ' c-' + it.colour : ''), 'aria-hidden': 'true' }, el('span', { class: 'sh-item-n' }, it.name), el('span', { class: 'sh-item-p' }, moneyText(BigInt(it.price), it.currency))),
          el('span', { class: 'sh-sug-t' }, el('b', {}, it.name), el('small', {}, moneyText(BigInt(it.price), it.currency))),
          el('button', { type: 'button', class: 'sh-btn primary sh-sug-add', 'data-sug': it.id, 'aria-label': `Add ${it.name}`, onclick: () => {
            this.saveItems([...this.items, { ...it, id: 'i' + it.id.slice(4) + Date.now().toString(36) }]);
            this.suggestions = this.suggestions.filter((x) => x !== it.id);
            this.announce(`${it.name} added`);
            this.render();
            (this.hostBody.querySelector('.sh-sug-add') as HTMLElement | null ?? document.getElementById('sh-start-done'))?.focus({ preventScroll: true });
          } }, 'Add'),
          el('button', { type: 'button', class: 'sh-iconbtn sh-sug-x', 'data-sug-x': it.id, 'aria-label': `No ${it.name}`, onclick: () => {
            this.suggestions = this.suggestions.filter((x) => x !== it.id);
            this.render();
            (this.hostBody.querySelector('.sh-sug-add') as HTMLElement | null ?? document.getElementById('sh-start-done'))?.focus({ preventScroll: true });
          } }, '✕'),
        ),
      );
    }
    const mine = el('ul', { class: 'sh-mine', id: 'sh-mine' });
    for (const it of this.items) mine.append(el('li', { class: 'sh-item' + (it.colour ? ' c-' + it.colour : '') }, el('span', { class: 'sh-item-n' }, it.name), el('span', { class: 'sh-item-p' }, moneyText(BigInt(it.price), it.currency))));
    const done = () => {
      this.view = 'till';
      this.padTab = this.tillItems().length ? 'items' : 'keys';
      this.render();
    };
    this.hostBody.append(
      el(
        'div',
        { class: 'sh-setup sh-start', id: 'sh-start-items' },
        el('p', { class: 'sh-eyebrow' }, 'Step 2 of 2'),
        el('h1', { class: 'sh-h' }, 'Add your first items'),
        el('p', { class: 'sh-sub' }, 'Items are buttons on the till: tap one to add it to a sale. You can change them any time.'),
        this.items.length ? mine : null,
        sug.length ? el('p', { class: 'sh-label' }, 'Suggestions') : null,
        sug.length ? list : null,
        el('div', { class: 'u-row sh-start-own' }, el('button', { type: 'button', class: 'sh-btn', id: 'sh-start-add', onclick: (e) => openItemSheet(this, null, e.currentTarget as Element) }, '+ Add your own item')),
        el('div', { class: 'sh-setup-go' }, el('button', { type: 'button', class: 'sh-charge', id: 'sh-start-done', onclick: done }, this.items.length ? 'Open the till' : 'Skip for now')),
        el('p', { class: 'sh-setup-alt' }, 'You can also type any amount on the keypad.'),
      ),
    );
  }

  afterItems(): void {
    if (this.view === 'till') {
      this.renderPad();
      this.updateTill();
    } else if (this.view === 'start') this.render();
  }

  /* --- the till --- */

  tillEls: {
    amount: HTMLElement;
    amountLabel: HTMLElement;
    conv: HTMLElement;
    cartChip: HTMLElement;
    charge: HTMLButtonElement;
    add: HTMLButtonElement;
    rateLine: HTMLElement;
    checkLine: HTMLElement;
    help: HTMLElement;
    side: HTMLElement;
    pad: HTMLElement;
    till: HTMLElement;
    sale: HTMLElement;
    summary: HTMLElement;
  } | null = null;

  private renderTill(): void {
    const amount = el('div', { class: 'sh-amount', id: 'sh-amount' });
    const amountLabel = el('span', { class: 'sh-amount-l', id: 'sh-amount-l' });
    const conv = el('div', { class: 'sh-conv', id: 'sh-conv' });
    const cartChip = el('button', { type: 'button', class: 'sh-cartchip', id: 'sh-cartchip', hidden: true, onclick: (e) => this.openCartSheet(e.currentTarget as Element) });
    const display = el('div', { class: 'sh-display', role: 'group', 'aria-label': 'Amount' }, el('div', { class: 'sh-display-top' }, amountLabel, cartChip), amount, conv);
    const help = el('p', { class: 'sh-help sh-padhelp', id: 'sh-help', role: 'status', 'aria-live': 'polite' });
    const rateLine = el('p', { class: 'sh-rate', id: 'sh-rate' });
    const checkLine = el('p', { class: 'sh-checkline', id: 'sh-checkline' });
    const charge = el('button', { type: 'button', class: 'sh-charge', id: 'sh-charge', disabled: true, onclick: () => this.charge() }, 'Charge');
    const add = el('button', { type: 'button', class: 'sh-btn sh-addbtn', id: 'sh-add', hidden: true, onclick: () => this.addEntry() }, '+ Add');

    const tabs = el('div', { class: 'sh-tabs', role: 'tablist', 'aria-label': 'Enter the sale' });
    const mkTab = (id: 'keys' | 'items', label: string) => {
      const b = el('button', { type: 'button', role: 'tab', class: 'sh-tab', id: 'sh-tab-' + id, 'aria-selected': String(this.padTab === id), 'aria-controls': 'sh-padbody', tabindex: this.padTab === id ? '0' : '-1', onclick: () => { this.padTab = id; this.renderPad(); } }, label);
      b.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          this.padTab = this.padTab === 'keys' ? 'items' : 'keys';
          this.renderPad();
          document.getElementById('sh-tab-' + this.padTab)?.focus();
        }
      });
      return b;
    };
    tabs.append(mkTab('keys', 'Keypad'), mkTab('items', 'Items'));
    const pad = el('div', { class: 'sh-padbody', id: 'sh-padbody', role: 'tabpanel' });
    const side = el('section', { class: 'sh-side', id: 'sh-side', 'aria-label': 'Current sale' });
    const chargebar = el('div', { class: 'sh-chargebar' }, help, checkLine, el('div', { class: 'sh-chargerow' }, add, charge), rateLine);
    const sale = el('section', { class: 'sh-salepane', id: 'sh-salepane', 'aria-label': 'Sale', hidden: true });
    const summary = el('section', { class: 'sh-salesum', id: 'sh-salesum', 'aria-label': 'This sale', hidden: true });
    const till = el('div', { class: 'sh-till', id: 'sh-till' }, display, tabs, pad, side, chargebar, summary, sale);
    this.hostBody.append(this.bar(), till);
    this.tillEls = { amount, amountLabel, conv, cartChip, charge, add, rateLine, checkLine, help, side, pad, till, sale, summary };
    this.ro?.observe(pad);
    this.renderPad();
    this.refreshSale();
  }

  renderPad(): void {
    const t = this.tillEls;
    if (!t) return;
    for (const id of ['keys', 'items'] as const) {
      const b = document.getElementById('sh-tab-' + id);
      b?.setAttribute('aria-selected', String(this.padTab === id));
      b?.setAttribute('tabindex', this.padTab === id ? '0' : '-1');
    }
    t.pad.setAttribute('aria-labelledby', 'sh-tab-' + this.padTab);
    clear(t.pad);
    const items = this.tillItems();
    t.pad.className = 'sh-padbody show-' + this.padTab + (items.length || this.editItems ? ' has-items' : ' no-items');
    // Items (phones: under the Items tab; tall tablets: above the keypad). The first tile adds an item.
    const ib = el('div', { class: 'sh-itemsblock' + (this.editItems ? ' is-editing' : '') });
    const guarded = (fn: (opener: Element) => void) => (e: Event) => {
      const o = e.currentTarget as Element;
      this.guard('Enter the staff PIN to change items.', () => fn(o), o);
    };
    const head = el(
      'div',
      { class: 'sh-items-head' },
      el('h2', { class: 'sh-eyebrow', id: 'sh-items-h' }, this.editItems ? 'Edit items' : 'Items'),
      this.editItems
        ? el('button', { type: 'button', class: 'sh-btn primary sh-items-done', id: 'sh-items-done', onclick: () => { this.editItems = false; this.renderPad(); document.getElementById('sh-items-edit')?.focus({ preventScroll: true }); } }, 'Done')
        : this.items.length
          ? el('button', { type: 'button', class: 'sh-btn sh-items-editbtn', id: 'sh-items-edit', onclick: guarded(() => { this.editItems = true; this.renderPad(); document.getElementById('sh-items-done')?.focus({ preventScroll: true }); }) }, 'Edit items')
          : null,
    );
    const grid = el('div', { class: 'sh-items', role: 'group', 'aria-labelledby': 'sh-items-h' });
    const full = this.items.length >= 24;
    grid.append(el('button', { type: 'button', class: 'sh-item sh-additem', id: 'sh-item-add', disabled: full, onclick: guarded((o) => openItemSheet(this, null, o)) }, el('span', { class: 'sh-additem-plus', 'aria-hidden': 'true' }, '+'), el('span', { class: 'sh-item-n' }, full ? '24 items (full)' : 'Add item')));
    const shown = this.editItems ? this.items : items;
    shown.forEach((it, idx) => {
      const inCart = this.cart.lines.find((l) => l.itemId === it.id)?.qty ?? 0;
      const other = it.currency !== this.unit();
      const tile = el(
        'button',
        {
          type: 'button',
          class: 'sh-item' + (it.colour ? ' c-' + it.colour : '') + (other ? ' is-other' : ''),
          'data-item': it.id,
          'aria-label': this.editItems ? `Edit ${it.name}, ${moneyText(BigInt(it.price), it.currency)}` : `${it.name}, ${moneyText(BigInt(it.price), it.currency)}${inCart ? `, ${inCart} in the sale` : ''}`,
          onclick: (e: Event) => (this.editItems ? openItemSheet(this, it, e.currentTarget as Element) : this.tapItem(it)),
        },
        el('span', { class: 'sh-item-n' }, it.name),
        el('span', { class: 'sh-item-p' }, moneyText(BigInt(it.price), it.currency)),
        inCart && !this.editItems ? el('span', { class: 'sh-item-q', 'aria-hidden': 'true' }, String(inCart)) : null,
        this.editItems ? el('span', { class: 'sh-item-pen', 'aria-hidden': 'true' }, '✎') : null,
      );
      if (!this.editItems) longPress(tile, () => this.guard('Enter the staff PIN to change items.', () => openItemSheet(this, it, tile), tile));
      if (this.editItems) {
        const move = (d: number) => {
          const list = this.items.slice();
          const j = idx + d;
          if (j < 0 || j >= list.length) return;
          [list[idx], list[j]] = [list[j] as QuickItem, list[idx] as QuickItem];
          this.saveItems(list);
          this.renderPad();
          this.announce(`${it.name} moved ${d < 0 ? 'earlier' : 'later'}`);
          (this.tillEls?.pad.querySelector(`[data-move="${it.id}:${d}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
        };
        grid.append(el(
          'div',
          { class: 'sh-item-wrap' },
          tile,
          el(
            'span',
            { class: 'sh-item-move' },
            el('button', { type: 'button', class: 'sh-item-mv', 'data-move': `${it.id}:-1`, 'aria-label': `Move ${it.name} earlier`, disabled: idx === 0, onclick: () => move(-1) }, '‹'),
            el('button', { type: 'button', class: 'sh-item-mv', 'data-move': `${it.id}:1`, 'aria-label': `Move ${it.name} later`, disabled: idx === this.items.length - 1, onclick: () => move(1) }, '›'),
          ),
        ));
      } else grid.append(tile);
    });
    ib.append(head, grid);
    if (!this.editItems && items.length === 0) {
      const other = this.items.length > 0;
      ib.append(el('p', { class: 'sh-items-empty', id: 'sh-items-empty' }, other ? `Your items are priced in another currency than the till (${this.unit()}). Tap Edit items to change them.` : 'No items yet: add what you sell, then tap it to build a sale.'));
    } else if (this.editItems) ib.append(el('p', { class: 'sh-items-empty' }, 'Tap an item to rename, re-price, recolour or delete it. Use ‹ › to reorder.'));
    else ib.append(el('p', { class: 'sh-items-empty is-tip' }, 'Tip: press and hold an item to change it.'));
    // Keypad
    const keys = el('div', { class: 'sh-keys' });
    const mk = (label: string | Node, key: string, aria?: string) =>
      el('button', { type: 'button', class: 'sh-key' + (key === 'back' ? ' is-aux' : ''), 'data-key': key, 'aria-label': aria ?? (typeof label === 'string' ? label : key), onclick: () => this.key(key) }, label);
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9']) keys.append(mk(k, k));
    keys.append(mk('.', '.', 'Decimal point'), mk('0', '0'), mk(icon('del'), 'back', 'Delete'));
    t.pad.append(ib, el('div', { class: 'sh-keysblock' }, keys));
    this.layoutKeys();
  }

  /**
   * Sizes the keypad to the space it has: keys keep one shape (KEY_ASPECT wide to 1 high), equal gaps, at most
   * KEY_MAX px wide; the block is centred. Sets --kw, --kh and --kg on the till (the amount display uses them
   * to line up with the keypad). Runs after every redraw and on every resize or rotation.
   */
  layoutKeys(): void {
    const t = this.tillEls;
    if (!t) return;
    const kb = t.pad.querySelector<HTMLElement>('.sh-keysblock');
    if (!kb) return;
    const r = kb.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    const g = r.height < 260 ? 6 : r.width < 380 || r.height < 300 ? 8 : 10;
    let kw = Math.min((r.width - 2 * g) / 3, ((r.height - 3 * g) / 4) * KEY_ASPECT, KEY_MAX);
    kw = Math.max(36, Math.floor(kw));
    const kh = Math.floor(kw / KEY_ASPECT);
    const st = t.till.style;
    if (st.getPropertyValue('--kw') !== kw + 'px' || st.getPropertyValue('--kh') !== kh + 'px') {
      st.setProperty('--kw', kw + 'px');
      st.setProperty('--kh', kh + 'px');
      st.setProperty('--kg', g + 'px');
    }
  }

  private key(k: string): void {
    if (this.activeSale() || this.pending) return;
    const before = this.entry;
    this.entry = pressKey(this.entry, k, 2);
    if (before === this.entry && k !== 'back' && k !== 'clear') this.nudge();
    this.updateTill();
  }
  private nudge(): void {
    const a = this.tillEls?.amount;
    if (!a || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    a.classList.remove('is-nudge');
    void a.offsetWidth;
    a.classList.add('is-nudge');
  }
  private onKey(e: KeyboardEvent): void {
    if (this.view !== 'till' || this.customer || e.metaKey || e.ctrlKey || e.altKey) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.closest('input, textarea, select, dialog[open]') || document.querySelector('dialog[open]'))) return;
    if (this.activeSale() || this.pending) return;
    if (/^[0-9]$/.test(e.key)) this.key(e.key);
    else if (e.key === '.' || e.key === ',') this.key('.');
    else if (e.key === 'Backspace') this.key('back');
    else if (e.key === 'Escape' && this.entry) {
      this.entry = '';
      this.updateTill();
    } else if (e.key === 'Enter' && !(tgt && tgt.closest('button'))) this.charge();
    else return;
    e.preventDefault();
  }

  /** The typed amount in minor units of the till's unit, or null. */
  private entryMinor(): bigint | null {
    if (this.entry === '') return null;
    return parsePrice(this.entry, this.unit());
  }
  private ensureCartUnit(): void {
    const u = this.unit();
    if (this.cart.currency !== u) this.cart = emptyCart(u);
  }
  addEntry(): void {
    const m = this.entryMinor();
    if (m === null) return;
    this.ensureCartUnit();
    this.cart = addCustom(this.cart, m, 'Amount');
    this.entry = '';
    this.updateTill();
  }
  tapItem(it: QuickItem): void {
    if (this.activeSale() || this.pending) return;
    this.ensureCartUnit();
    if (this.entry) this.addEntry();
    this.cart = addItem(this.cart, it);
    this.updateTill();
    this.renderPad();
    const btn = this.tillEls?.pad.querySelector<HTMLElement>(`[data-item="${it.id}"]`);
    btn?.focus({ preventScroll: true });
    this.announce(`${it.name} added`);
  }
  setLineQty(key: string, qty: number): void {
    this.cart = setQty(this.cart, key, qty);
    this.updateTill();
    if (this.padTab === 'items') this.renderPad();
  }
  clearSale(): void {
    this.cart = emptyCart(this.unit());
    this.entry = '';
    this.note = '';
    this.updateTill();
    if (this.padTab === 'items') this.renderPad();
  }

  /** Lines of the cart plus what is typed (not yet added). */
  private draftLines(): { lines: SaleLine[]; subtotal: bigint } {
    const lines: SaleLine[] = this.cart.lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit.toString() }));
    const m = this.entryMinor();
    if (m !== null) lines.push({ name: 'Amount', qty: 1, unit: m.toString() });
    return { lines, subtotal: subtotalOf(lines.map((l) => ({ unit: BigInt(l.unit), qty: l.qty }))) };
  }
  private draftTotals(tip = 0n): CartTotals {
    const { subtotal } = this.draftLines();
    return totalsOf(subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }, tip);
  }

  /** Updates the pad (amount, conversion, side pane, Charge). */
  updateTill(): void {
    const t = this.tillEls;
    if (!t) return;
    const unit = this.unit();
    const rate = this.currentRate();
    const fiat = isFiat(unit);
    const sym = fiat ? CURRENCY_SYMBOL[unit as FiatCurrency] : '';
    const lines = this.cart.lines.length;
    const typing = this.entry !== '';
    const totals = this.draftTotals();
    clear(t.amount);
    let shown: string;
    if (typing || lines === 0) {
      const [w = '', f] = this.entry.split('.');
      shown = (w === '' ? '0' : groupThousands(w)) + (this.entry.includes('.') ? '.' + (f ?? '') : '');
      t.amountLabel.textContent = lines ? 'Add an amount' : 'Amount';
    } else {
      shown = fiat ? moneyText(totals.total, unit).slice(sym.length) : formatDogeText(totals.total);
      t.amountLabel.textContent = 'Sale total';
    }
    t.amount.className = 'sh-amount' + (!typing && lines === 0 ? ' is-empty' : '') + (shown.length > 9 ? ' is-long' : '') + (shown.length > 13 ? ' is-xlong' : '');
    put(t.amount, fiat ? el('span', { class: 'sh-sym' }, sym) : null, el('span', { class: 'sh-num' }, shown), fiat ? null : el('span', { class: 'sh-unit' }, 'DOGE'));
    t.amount.setAttribute('aria-label', `${t.amountLabel.textContent}: ${fiat ? sym : ''}${shown}${fiat ? '' : ' DOGE'}`);
    const n = itemCount(this.cart);
    t.cartChip.hidden = n === 0;
    t.cartChip.textContent = n ? `${n} ${n === 1 ? 'item' : 'items'} · ${moneyText(subtotalOf(this.cart.lines), this.cart.currency)}` : '';
    t.cartChip.setAttribute('aria-label', n ? `Current sale: ${t.cartChip.textContent}. Show the sale` : '');

    // Conversion, help and Charge
    let helpText = '';
    clear(t.conv);
    const ready = totals.total > 0n;
    let ok = ready;
    if (ready) {
      const probe = createSale({ config: this.cfg, currency: unit, entry: '', totals, ...(rate && fiat ? { rate: { priceE8: rate.priceE8, source: rate.source } } : {}), note: '', existing: [], now: this.now() });
      if (probe.ok) t.conv.append(fiat ? el('span', {}, '≈ ', el('b', {}, formatDogeText(BigInt(probe.sale.baseKoinu))), ' DOGE') : el('span', {}, 'A few koinu are added to tell sales apart'));
      else {
        helpText = probe.reason;
        ok = false;
      }
    } else if (fiat) t.conv.append('≈ 0 DOGE');
    if (typing && this.entryMinor() === null && this.entry !== '0.' && !/^0\.?0?$/.test(this.entry)) helpText = helpText || 'Enter an amount.';
    t.help.textContent = helpText;
    t.help.className = 'sh-help sh-padhelp' + (helpText ? ' is-bad' : '');
    t.charge.disabled = !ok || !!this.activeSale() || !!this.pending;
    clear(t.charge);
    t.charge.append(ok ? `Charge ${moneyText(totals.total, unit)}` : 'Charge');
    t.add.hidden = !(typing && this.entryMinor() !== null);

    // Rate line
    clear(t.rateLine);
    if (this.demo) t.rateLine.append('Demo rate: 1 DOGE = $' + formatScaled(BigInt(DEMO_RATE_E8), 8, 2));
    else if (isFiat(this.cfg.currency) && rate) {
      const c = this.cfg.currency;
      const old = !rate.manual && rate.time !== undefined && this.now() - rate.time > RATE_OLD_MS;
      t.rateLine.append(
        `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(rate.priceE8), 8, 2)}`,
        rate.manual ? ' · set by hand' : ` · ${rate.source}${rate.time ? ' ' + hhmm(rate.time) : ''}`,
        old ? el('span', { class: 'sh-old' }, ' (last known)') : '',
      );
    } else if (isFiat(this.cfg.currency)) {
      t.rateLine.append(
        el('span', { class: 'sh-old' }, 'No exchange rate yet, so the till is in DOGE. '),
        el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-setrate', onclick: (e) => this.openSettings(e.currentTarget as Element, 'sh-s-rate') }, 'Set a rate'),
      );
    }
    this.drawCheckLine();
    this.renderSide();
    this.saveSession();
  }

  /**
   * One line above Charge: payments are checked by themselves (with a way to change it), or, plainly, that
   * they are not and why, before the sale starts.
   */
  drawCheckLine(): void {
    const n = this.tillEls?.checkLine;
    if (!n) return;
    clear(n);
    if (this.demo) {
      n.className = 'sh-checkline is-on';
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), 'Demo: payments are simulated.');
      return;
    }
    const a = this.autoCheck();
    const change = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-check-change', onclick: (e) => this.openSettings(e.currentTarget as Element, 'sh-s-detect') }, 'Change');
    if (a.on) {
      n.className = 'sh-checkline is-on';
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), this.usesFree() ? 'Payments are checked with a free public service. ' : 'Payments are checked with your server. ', change);
    } else {
      n.className = 'sh-checkline is-off';
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), el('b', {}, 'Automatic checking is off'), `: you will confirm payments yourself (${a.why}). `, change);
    }
  }

  /** Right pane (tablet) / cart sheet (phone): the current sale, or today's summary. */
  renderSide(): void {
    const t = this.tillEls;
    if (!t) return;
    clear(t.side);
    const has = this.cart.lines.length > 0 || this.entryMinor() !== null;
    t.till.classList.toggle('has-cart', has);
    if (!has) {
      t.side.append(this.todayCard());
      return;
    }
    t.side.append(this.cartView('side'));
    if (this.modals.cart.dialog.open) {
      clear(this.modals.cart.body);
      this.modals.cart.body.append(this.cartView('sheet'));
    }
  }

  cartView(where: 'side' | 'sheet' | 'pending'): HTMLElement {
    const unit = this.cart.currency;
    const box = el('div', { class: 'sh-cart' });
    if (where === 'side') {
      box.append(el('div', { class: 'sh-cart-head' }, el('h2', { class: 'sh-eyebrow' }, 'Current sale'), el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-clear-sale', onclick: () => this.clearSale() }, 'Clear')));
    }
    const ul = el('ul', { class: 'sh-lines', 'aria-label': 'Items in this sale' });
    for (const l of this.cart.lines) {
      const minus = el('button', { type: 'button', class: 'sh-step', 'aria-label': `One less ${l.name}`, onclick: () => this.setLineQty(l.key, l.qty - 1) }, '−');
      const plus = el('button', { type: 'button', class: 'sh-step', 'aria-label': `One more ${l.name}`, onclick: () => this.setLineQty(l.key, l.qty + 1) }, '+');
      ul.append(
        el(
          'li',
          { class: 'sh-line' },
          el('span', { class: 'sh-line-n' }, el('b', {}, l.name), el('small', {}, l.qty > 1 ? `${l.qty} × ${moneyText(l.unit, unit)}` : moneyText(l.unit, unit))),
          el('span', { class: 'sh-qty', role: 'group', 'aria-label': `Quantity of ${l.name}` }, minus, el('span', { class: 'sh-qty-n', 'aria-live': 'polite' }, String(l.qty)), plus),
          el('span', { class: 'sh-line-t' }, moneyText(lineTotal(l), unit)),
        ),
      );
    }
    const m = this.entryMinor();
    if (m !== null) ul.append(el('li', { class: 'sh-line is-typing' }, el('span', { class: 'sh-line-n' }, el('b', {}, 'Amount'), el('small', {}, 'being typed')), el('span'), el('span', { class: 'sh-line-t' }, moneyText(m, unit))));
    box.append(ul);
    const tot = this.draftTotals();
    const rows = el('dl', { class: 'sh-sums' });
    const row = (k: string, v: string, cls = '') => rows.append(el('div', { class: 'sh-sum' + cls }, el('dt', {}, k), el('dd', {}, v)));
    if (tot.tax > 0n) {
      row('Subtotal', moneyText(tot.subtotal, unit));
      row(tot.taxIncluded ? 'Includes tax' : 'Tax', moneyText(tot.tax, unit));
    }
    row('Total', moneyText(tot.total, unit), ' is-total');
    box.append(rows);
    const note = el('input', { type: 'text', class: 'sh-noteinput', id: where === 'side' ? 'sh-note' : 'sh-note-sheet', autocomplete: 'off', maxlength: '120', placeholder: 'Note (optional), such as table 4', 'aria-label': 'Note for this sale' });
    note.value = this.note;
    note.addEventListener('input', () => (this.note = note.value));
    box.append(note);
    return box;
  }

  private openCartSheet(opener: Element): void {
    const m = this.modals.cart;
    clear(m.body);
    clear(m.foot);
    m.body.append(this.cartView('sheet'));
    m.foot.append(
      el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { this.clearSale(); m.close(); } }, 'Clear sale'),
      el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, 'Done'),
    );
    m.open(opener);
  }

  private todayCard(): HTMLElement {
    const r = dayReport(this.allSales(), this.now());
    const card = el('div', { class: 'sh-today-card' }, el('h2', { class: 'sh-eyebrow' }, 'Today'));
    const f = fiatText(r.fiat);
    const big = f || (r.count ? formatDogeText(r.koinu) + ' DOGE' : isFiat(this.cfg.currency) ? formatFiat(0n, this.cfg.currency) : '0 DOGE');
    card.append(el('p', { class: 'sh-bigtotal', id: 'sh-today-total' }, big), el('p', { class: 'sh-sub' }, `${r.count} ${r.count === 1 ? 'sale' : 'sales'}${f ? ' · ' + formatDogeText(r.koinu) + ' DOGE' : ''}`));
    const recent = this.allSales().filter((s) => s.createdAt >= r.dayStart && s.status !== 'cancelled').slice(-4).reverse();
    if (recent.length) {
      const ul = el('ul', { class: 'sh-mini' });
      for (const s of recent) ul.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => openDetails(this, s.id, e.currentTarget as Element) }, ...this.rowContent(s))));
      card.append(ul, el('p', { class: 'sh-more' }, el('button', { type: 'button', class: 'ap-textbtn', onclick: () => { this.view = 'today'; this.todayDay = startOfDay(this.now()); this.render(); } }, 'All of today')));
    } else card.append(el('p', { class: 'sh-sub sh-empty' }, this.tillItems().length ? 'Tap items or type an amount, then Charge. The QR code for the customer appears here.' : 'Type an amount and tap Charge. The QR code for the customer appears here.'));
    return card;
  }

  rowContent(s: Sale): Node[] {
    const main = isFiat(s.currency) && s.fiatMinor !== undefined ? formatFiat(BigInt(s.fiatMinor), s.currency) : formatDogeText(BigInt(s.koinu)) + ' DOGE';
    const what = s.lines && s.lines.length ? s.lines.map((l) => (l.qty > 1 ? `${l.qty} ${l.name}` : l.name)).join(', ') : '';
    const sub = [isFiat(s.currency) ? formatDogeText(BigInt(s.koinu)) + ' DOGE' : '', what, s.note].filter(Boolean).join(' · ');
    const st = saleState(s);
    return [
      el('span', { class: 'sh-row-time' }, hhmm(s.createdAt)),
      el('span', { class: 'sh-row-main' }, el('b', {}, main), sub ? el('small', {}, sub) : null),
      el('span', { class: 'sh-status-chip is-' + (s.refund ? 'refunded' : st.kind) }, s.refund ? 'Refunded' : st.label),
    ];
  }

  /* --- the sale (staff side) --- */

  /** Redraws whatever shows the active sale: the sale pane and the customer screen. */
  refreshSale(): void {
    const t = this.tillEls;
    let a = this.activeSale();
    if (a && a.status === 'cancelled') {
      this.activeId = null;
      a = null;
    }
    if (t) {
      const busy = !!a || !!this.pending;
      t.till.classList.toggle('has-sale', busy);
      t.sale.hidden = !busy;
      for (const n of [t.pad, t.side]) n.toggleAttribute('inert', busy);
      clear(t.sale);
      clear(t.summary);
      t.summary.hidden = !a;
      if (a) t.summary.append(this.saleSummary(a));
      if (a) t.sale.append(a.status === 'paid' || a.status === 'marked' ? this.paidPanel(a) : this.qrPanel(a));
      else if (this.pending) t.sale.append(this.pendingPanel());
      this.updateTill();
      this.updateStatus();
      if (busy) t.sale.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    }
    this.renderCustomer();
    this.wake.set(this.wantsWake());
  }

  /** The left pane during a sale on wide screens: what is being paid for. */
  private saleSummary(s: Sale): HTMLElement {
    const c = s.currency;
    const box = el('div', { class: 'sh-sumbox' }, el('h2', { class: 'sh-eyebrow' }, 'This sale'));
    const ul = el('ul', { class: 'sh-lines' });
    for (const l of s.lines ?? []) ul.append(el('li', { class: 'sh-line is-ro' }, el('span', { class: 'sh-line-n' }, el('b', {}, l.name), el('small', {}, l.qty > 1 ? `${l.qty} × ${moneyText(BigInt(l.unit), c)}` : moneyText(BigInt(l.unit), c))), el('span', { class: 'sh-line-t' }, moneyText(BigInt(l.unit) * BigInt(l.qty), c))));
    if (ul.childNodes.length) box.append(ul);
    const rows = el('dl', { class: 'sh-sums' });
    const row = (k: string, v: string, cls = '') => rows.append(el('div', { class: 'sh-sum' + cls }, el('dt', {}, k), el('dd', {}, v)));
    if (s.subtotal !== undefined && (s.tax || s.tip)) row('Subtotal', moneyText(BigInt(s.subtotal), c));
    if (s.tax) row(s.taxIncluded ? 'Includes tax' : 'Tax', moneyText(BigInt(s.tax), c));
    if (s.tip) row('Tip', moneyText(BigInt(s.tip), c));
    row('Total', this.amountText(s), ' is-total');
    box.append(rows);
    if (s.note) box.append(el('p', { class: 'sh-sub' }, 'Note: ' + s.note));
    box.append(el('p', { class: 'sh-sub sh-sumhint' }, s.status === 'waiting' || s.status === 'expired' ? 'The keypad comes back when this sale is paid or cancelled.' : 'Tap New sale for the next customer.'));
    return box;
  }

  doge8(s: Sale): HTMLElement {
    const text = formatScaled(BigInt(s.koinu), 8);
    const n = tagDigits(s.tag);
    const [w = '', f = ''] = text.split('.');
    return el('span', { class: 'sh-dogeexact' }, groupThousands(w) + '.' + f.slice(0, f.length - n), el('mark', { title: 'These last digits identify this sale' }, f.slice(f.length - n)));
  }

  private amountBlock(s: Sale, cls = ''): HTMLElement[] {
    const fiat = isFiat(s.currency) && s.fiatMinor !== undefined;
    return [
      el('p', { class: 'sh-cust-main' + (fiat ? '' : ' is-doge') + cls, id: cls ? undefined : 'sh-sale-amount' }, fiat ? formatFiat(BigInt(s.fiatMinor as string), s.currency as FiatCurrency) : el('span', {}, this.doge8(s), ' DOGE')),
      fiat ? el('p', { class: 'sh-cust-doge' + cls }, this.doge8(s), ' DOGE') : el('span'),
    ];
  }
  paymentLink(s: Sale): string {
    return buildPaymentLink({ address: s.address, koinu: BigInt(s.koinu), ...(this.cfg.shopName ? { label: this.cfg.shopName } : {}) });
  }
  qrBox(s: Sale, cls: string): HTMLElement {
    const box = el('div', { class: cls + ' ap-qr' });
    box.innerHTML = qrSvg(this.paymentLink(s), 'QR code to pay ' + this.amountText(s));
    return box;
  }

  private qrPanel(s: Sale): HTMLElement {
    const st = saleState(s);
    const manual = this.demo ? false : !this.autoCheck().on;
    const canCheck = !!this.serverUrl() && !this.demo && this.online();
    const cancelBtn = el('button', { type: 'button', class: 'sh-btn ghost', id: 'sh-cancel' }, 'Cancel sale');
    cancelBtn.addEventListener('click', () => {
      if (this.cancelArmed && this.now() - this.cancelArmed < 4000) {
        this.cancelArmed = 0;
        this.applyUpdates([{ saleId: s.id, event: { type: 'cancel', at: this.now() } }]);
        this.activeId = null;
        this.customer = false;
        this.refreshSale();
        this.announce('Sale cancelled');
        this.tillEls?.charge.focus({ preventScroll: true });
      } else {
        this.cancelArmed = this.now();
        cancelBtn.textContent = 'Tap again to cancel';
        window.setTimeout(() => {
          this.cancelArmed = 0;
          if (cancelBtn.isConnected) cancelBtn.textContent = 'Cancel sale';
        }, 4000);
      }
    });
    const mark = el('button', { type: 'button', class: 'sh-btn' + (manual || st.kind === 'expired' || st.kind === 'overpaid' ? ' primary' : ''), id: 'sh-mark', onclick: () => this.markPaid(s.id) }, 'Mark as paid');
    const left = this.checksLeft();
    return el(
      'div',
      { class: 'sh-cust sh-qrpanel is-' + st.kind },
      el('div', { class: 'sh-qrcol' }, this.qrBox(s, 'sh-qr')),
      el(
        'div',
        { class: 'sh-infocol' },
        el('p', { class: 'sh-eyebrow' }, 'Scan to pay', this.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null),
        ...this.amountBlock(s),
        el('p', { class: 'sh-tagline' }, 'Send the exact amount. The marked digits identify this sale.'),
        s.note ? el('p', { class: 'sh-cust-note' }, s.note) : null,
        el('p', { class: 'sh-status is-' + st.kind, role: 'status', 'aria-live': 'polite' }, el('span', { class: 'sh-pulse', 'aria-hidden': 'true' }), el('span', { id: 'sh-state-text' }, this.stateLine(s))),
        el(
          'div',
          { class: 'sh-actions' },
          el('button', { type: 'button', class: 'sh-btn', id: 'sh-custview', 'data-autofocus': '1', onclick: () => this.showCustomer(true) }, icon('customer'), 'Customer view'),
          mark,
          cancelBtn,
        ),
        el(
          'p',
          { class: 'sh-links' },
          canCheck ? el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-checknow', onclick: () => void this.checkNow(s.id) }, 'Check now') : null,
          canCheck && left !== null ? el('span', { class: 'sh-left' }, `${left} checks left this hour`) : null,
          el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-copy-link', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, this.paymentLink(s)) }, 'Copy payment link'),
          this.demo && !s.txid ? el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-simulate', onclick: () => this.simulate(s) }, 'Simulate payment now') : null,
        ),
      ),
    );
  }

  markPaid(id: string): void {
    this.applyUpdates([{ saleId: id, event: { type: 'mark', at: this.now(), ...(!this.online() || !this.serverUrl() ? { offline: !this.online() } : {}) } }]);
  }

  private paidPanel(s: Sale): HTMLElement {
    const check = el('div', { class: 'sh-check' });
    check.innerHTML = ICON.check;
    return el(
      'div',
      { class: 'sh-paid' },
      check,
      el('h2', { class: 'sh-paid-title', id: 'sh-paid-title' }, s.status === 'marked' ? 'Marked paid' : 'Paid'),
      ...this.amountBlock(s),
      s.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null,
      s.txid ? el('p', { class: 'sh-sub sh-mono' }, 'Transaction ' + shortTx(s.txid)) : null,
      el(
        'div',
        { class: 'sh-actions sh-paid-actions' },
        el('button', { type: 'button', class: 'sh-btn', id: 'sh-receipt', onclick: (e) => openReceipt(this, s.id, e.currentTarget as Element) }, 'Receipt'),
        el('button', { type: 'button', class: 'sh-charge', id: 'sh-new', 'data-autofocus': '1', onclick: () => this.newSale() }, 'New sale'),
      ),
    );
  }

  private pendingPanel(): HTMLElement {
    return el(
      'div',
      { class: 'sh-cust sh-pending' },
      el('p', { class: 'sh-eyebrow' }, 'Tip'),
      el('p', { class: 'sh-sub' }, 'The customer screen is asking for a tip.'),
      el(
        'div',
        { class: 'sh-actions' },
        el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-pending-show', 'data-autofocus': '1', onclick: () => this.showCustomer(true) }, 'Customer view'),
        el('button', { type: 'button', class: 'sh-btn', id: 'sh-pending-skip', onclick: () => this.finishCharge(0n) }, 'No tip'),
        el('button', { type: 'button', class: 'sh-btn ghost', onclick: () => { this.pending = null; this.refreshSale(); } }, 'Back'),
      ),
    );
  }

  newSale(): void {
    this.activeId = null;
    this.customer = false;
    this.entry = '';
    this.note = '';
    this.cart = emptyCart(this.unit());
    this.refreshSale();
    if (this.padTab === 'items') this.renderPad();
    this.tillEls?.charge.focus({ preventScroll: true });
  }

  charge(): void {
    if (this.activeSale() || this.pending) return;
    const { lines, subtotal } = this.draftLines();
    if (subtotal <= 0n) return;
    if (this.cfg.tips) {
      this.pending = { currency: this.unit(), lines, subtotal, note: this.note };
      this.customer = true;
      this.refreshSale();
      return;
    }
    this.pending = { currency: this.unit(), lines, subtotal, note: this.note };
    this.finishCharge(0n);
  }

  /** Makes the sale from the pending charge with the chosen tip. */
  finishCharge(tip: bigint): void {
    const p = this.pending;
    if (!p) return;
    const unit = p.currency;
    const rate = this.currentRate();
    const totals = totalsOf(p.subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }, tip);
    const res = createSale({
      config: this.cfg,
      currency: unit,
      entry: '',
      totals,
      lines: p.lines,
      taxBp: this.cfg.taxBp,
      ...(rate && isFiat(unit) ? { rate: { priceE8: rate.priceE8, source: rate.source, ...(rate.time !== undefined ? { time: rate.time } : {}) } } : {}),
      note: p.note,
      existing: this.allSales(),
      now: this.now(),
      ...(this.demo ? { demo: true } : {}),
    });
    this.pending = null;
    if (!res.ok) {
      this.refreshSale();
      if (this.tillEls) {
        this.tillEls.help.textContent = res.reason;
        this.tillEls.help.className = 'sh-help sh-padhelp is-bad';
      }
      return;
    }
    const sale = this.demo ? { ...res.sale, needConfirmations: 1 } : res.sale;
    this.setSales([...this.allSales(), sale]);
    this.activeId = sale.id;
    this.entry = '';
    this.note = '';
    this.cart = emptyCart(this.unit());
    this.lastCheckAt = 0;
    this.refreshSale();
    if (this.demo) {
      const id = window.setTimeout(() => this.simulate(sale), 3500);
      this.demo.timers.push(id);
    }
    if (this.serverUrl() || this.demo) window.setTimeout(() => void this.tick(), 50);
  }

  simulate(sale: Sale): void {
    if (!this.demo) return;
    const cur = this.allSales().find((s) => s.id === sale.id);
    if (!cur || !isOpen(cur) || cur.txid) return;
    this.demo.source.pay(cur.address, BigInt(cur.koinu), 1800, (fn, ms) => void this.demo?.timers.push(window.setTimeout(fn, ms)));
    window.setTimeout(() => void this.tick(), 50);
  }

  /* --- customer view --- */

  showCustomer(on: boolean): void {
    this.customer = on;
    this.renderCustomer();
    this.wake.set(this.wantsWake());
    if (!on) this.refreshSale();
  }

  /** Back to the till from the customer screen (Staff control, PIN, back gesture). */
  backToStaff(): void {
    // The finger that held the Staff control lifts over the till: ignore taps for a moment so it presses nothing.
    const block = (e: Event) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('click', block, true);
    window.setTimeout(() => document.removeEventListener('click', block, true), 450);
    this.showCustomer(false);
    const t = document.getElementById('sh-custview') ?? document.getElementById('sh-pending-show') ?? document.getElementById('sh-new');
    t?.focus({ preventScroll: true });
    this.announce('Back to the till');
  }

  private custHead: HTMLElement | null = null;
  private custHeadKey = '';
  private custBody: HTMLElement | null = null;

  private renderCustomer(): void {
    const h = this.custHost;
    const a = this.activeSale();
    const show = this.customer && (!!a || !!this.pending) && this.view === 'till';
    h.hidden = !show;
    this.app.classList.toggle('is-customer', show);
    document.documentElement.classList.toggle('sh-cust-open', show);
    // One history entry while the customer screen shows: the back gesture returns to the till.
    if (show && !this.custPushed) {
      try {
        history.pushState({ shopCustomer: 1 }, '');
        this.custPushed = true;
      } catch {
        /* no history (sandboxed frame) */
      }
    } else if (!show && this.custPushed) {
      this.custPushed = false;
      try {
        history.back();
      } catch {
        /* ignore */
      }
    }
    if (!show) {
      this.staff?.destroy();
      this.staff = null;
      this.custHead = null;
      this.custHeadKey = '';
      clear(h);
      return;
    }
    // The head (with the Staff control) stays in place while the sale changes, so a hold in progress is never cut short.
    const key = [this.cfg.shopName, this.demo ? 'd' : '', this.cfg.pin ? 'p' : ''].join('|');
    if (!this.custHead || this.custHeadKey !== key || !h.contains(this.custHead)) {
      this.staff?.destroy();
      this.staff = null;
      clear(h);
      this.custHead = el('div', { class: 'sh-c-head' }, el('span', { class: 'sh-c-shop' }, this.cfg.shopName || 'Pay with Dogecoin'), this.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null, this.staffControl());
      this.custHeadKey = key;
      this.custBody = el('div', { class: 'sh-c-body' });
      h.append(this.custHead, this.custBody);
    }
    const bodyHost = this.custBody as HTMLElement;
    let body: HTMLElement;
    if (this.pending) body = this.tipView(this.pending);
    else if (a && (a.status === 'paid' || a.status === 'marked')) {
      const check = el('div', { class: 'sh-check is-big' });
      check.innerHTML = ICON.check;
      body = el('div', { class: 'sh-c-paid', 'data-state': 'paid' }, check, el('h1', { class: 'sh-c-thanks', id: 'sh-c-thanks' }, 'Paid, thank you'), ...this.amountBlock(a, ' is-c'));
    } else if (a && a.status === 'expired') {
      body = el('div', { class: 'sh-c-paid', 'data-state': 'expired' }, el('h1', { class: 'sh-c-thanks is-muted' }, 'This payment request has ended'), el('p', { class: 'sh-c-hint' }, 'Please ask at the counter.'));
    } else if (a) {
      const st = saleState(a);
      const auto = this.autoCheck().on;
      const line = st.kind === 'waiting' ? 'Waiting for payment…' : st.kind === 'seen' || st.kind === 'confirming' ? 'Payment seen, confirming…' : st.text;
      body = el(
        'div',
        { class: 'sh-c-pay', 'data-state': st.kind },
        el('div', { class: 'sh-c-qrcol' }, this.qrBox(a, 'sh-c-qr')),
        el(
          'div',
          { class: 'sh-c-info' },
          ...this.amountBlock(a, ' is-c'),
          el('p', { class: 'sh-c-hint' }, 'Scan with your Dogecoin wallet'),
          el('p', { class: 'sh-c-state is-' + st.kind, id: 'sh-c-state', role: 'status', 'aria-live': 'polite' }, el('span', { class: 'sh-pulse', 'aria-hidden': 'true' }), el('span', {}, line)),
          el('p', { class: 'sh-c-auto', id: 'sh-c-auto' }, auto ? 'This screen turns green by itself when your payment arrives.' : 'When you have paid, show your wallet at the counter.'),
        ),
      );
    } else body = el('div');
    clear(bodyHost);
    bodyHost.append(body);
    if (!h.contains(document.activeElement)) (h.querySelector<HTMLElement>('[data-autofocus]') ?? h.querySelector<HTMLElement>('#sh-hold'))?.focus({ preventScroll: true });
  }

  private tipView(p: PendingCharge): HTMLElement {
    const c = p.currency;
    const box = el('div', { class: 'sh-c-tip' }, el('h1', { class: 'sh-c-thanks', id: 'sh-tip-title' }, 'Add a tip?'), el('p', { class: 'sh-c-hint' }, 'Your total is ' + moneyText(totalsOf(p.subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }).total, c)));
    const grid = el('div', { class: 'sh-tipgrid', role: 'group', 'aria-labelledby': 'sh-tip-title' });
    for (const pct of TIP_PERCENTS) {
      const v = tipFromPercent(p.subtotal, pct);
      grid.append(el('button', { type: 'button', class: 'sh-tipbtn', 'data-tip': String(pct), onclick: () => this.finishCharge(v) }, el('b', {}, pct + '%'), el('span', {}, moneyText(v, c))));
    }
    const custom = el('div', { class: 'sh-tipcustom', hidden: true });
    const input = el('input', { type: 'text', inputmode: 'decimal', id: 'sh-tip-amount', autocomplete: 'off', placeholder: '0.00', 'aria-label': 'Tip amount' });
    const err = el('p', { class: 'sh-help', role: 'status' });
    const addTip = () => {
      const v = parsePrice(input.value, c);
      if (v === null) {
        err.textContent = 'Enter an amount, such as 2.50.';
        err.className = 'sh-help is-bad';
        return;
      }
      this.finishCharge(v);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addTip();
    });
    custom.append(el('label', { for: 'sh-tip-amount' }, 'Tip amount'), el('div', { class: 'sh-tiprow' }, input, el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-tip-add', onclick: addTip }, 'Add tip')), err);
    // "Other": the choices step aside so the field sits high on the screen, above a phone's keyboard.
    grid.append(el('button', { type: 'button', class: 'sh-tipbtn', id: 'sh-tip-custom', onclick: () => { custom.hidden = false; grid.hidden = true; box.classList.add('is-custom'); input.focus(); } }, el('b', {}, 'Other'), el('span', {}, 'amount')));
    custom.append(el('button', { type: 'button', class: 'ap-textbtn sh-tipback', onclick: () => { custom.hidden = true; grid.hidden = false; box.classList.remove('is-custom'); } }, 'Back to the choices'));
    box.append(grid, custom, el('button', { type: 'button', class: 'sh-btn sh-notip', id: 'sh-tip-none', 'data-autofocus': '1', onclick: () => this.finishCharge(0n) }, 'No tip'));
    return box;
  }

  /**
   * The Staff control in the top corner of the customer screen. With a PIN: tap, then the PIN. Without one:
   * press and hold (a ring fills in about a second) or tap 3 times. See staff.ts for why it cannot get stuck.
   */
  private staffControl(): HTMLElement {
    if (this.cfg.pin) {
      const btn = el('button', { type: 'button', class: 'sh-staff is-pin', id: 'sh-hold', 'aria-label': 'Staff: return to the till (asks for the PIN)' }, icon('lock'), el('span', { class: 'sh-staff-l' }, el('b', {}, 'Staff'), el('small', {}, 'PIN')));
      btn.addEventListener('click', () => askPin(this, 'Enter the staff PIN to return to the till.', () => this.backToStaff(), btn));
      return btn;
    }
    const ring = el('span', { class: 'sh-staff-ring', 'aria-hidden': 'true' });
    ring.innerHTML = '<svg viewBox="0 0 48 48" focusable="false"><circle class="bg" cx="24" cy="24" r="21"/><circle class="fg" cx="24" cy="24" r="21"/></svg>';
    const dots = el('span', { class: 'sh-staff-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    const btn = el(
      'button',
      { type: 'button', class: 'sh-staff is-hold', id: 'sh-hold', 'aria-label': 'Staff: press and hold, or tap 3 times, to return to the till', 'aria-describedby': 'sh-staff-hint' },
      el('span', { class: 'sh-staff-icon' }, ring, icon('lock')),
      el('span', { class: 'sh-staff-l' }, el('b', {}, 'Staff'), el('small', { id: 'sh-staff-hint' }, 'Hold, or tap 3 times'), dots),
    );
    this.staff = new StaffGesture(btn, {
      onProgress: ({ holding, taps }) => {
        btn.classList.toggle('is-holding', holding);
        btn.dataset.taps = String(taps);
        Array.from(dots.children).forEach((d, i) => d.classList.toggle('on', i < taps));
      },
      onDone: () => {
        btn.classList.add('is-done');
        this.backToStaff();
      },
    });
    return btn;
  }

  /* --- demo --- */

  startDemo(): void {
    if (this.demo) return;
    this.demo = { source: new DemoSource(this.now), saved: this.cfg, timers: [] };
    this.demoSales = demoHistory(this.now());
    this.cfg = { ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: DEMO_NETWORK, currency: 'USD', shopName: 'Demo Cafe', confirmations: 1, theme: this.cfg.theme, paper: this.cfg.paper };
    this.items = DEMO_ITEMS.slice();
    this.entry = '';
    this.note = '';
    this.activeId = null;
    this.pending = null;
    this.customer = false;
    this.view = 'till';
    this.lastUnit = 'USD';
    this.cart = emptyCart('USD');
    this.padTab = 'items';
    this.render();
    this.announce('Demo started');
  }

  stopDemo(): void {
    if (!this.demo) return;
    this.demo.timers.forEach((t) => clearTimeout(t));
    this.cfg = this.demo.saved;
    this.demo = null;
    this.demoSales = [];
    this.items = this.deps.store.loadItems();
    this.activeId = null;
    this.pending = null;
    this.customer = false;
    this.entry = '';
    this.view = this.cfg.address ? 'till' : 'setup';
    this.lastUnit = this.unit();
    this.cart = emptyCart(this.lastUnit);
    this.padTab = this.tillItems().length ? 'items' : 'keys';
    this.render();
  }

  /* --- install --- */

  install(opener: Element): void {
    const k = this.installer.kind();
    if (k === 'prompt') void this.installer.prompt().then(() => this.refreshChrome());
    else openInstallSheet(this, opener);
  }

  /**
   * The product page's "Install Shop" button opens the till with ?go=install: show the install sheet for this
   * device. Browsers that offer their own prompt only allow it after a tap, so the sheet then carries an
   * "Install Shop" button that triggers it (added as soon as the browser offers it). Installed already: nothing.
   */
  installFromLink(): void {
    if (isStandalone() || this.installer.installed) return;
    openInstallSheet(this, null);
  }

  /** The first time Shop opens from the home screen: a small "Installed" note. */
  private installedNote(): void {
    if (!isStandalone() || this.deps.store.loadUi().installedSeen) return;
    this.deps.store.saveUi({ ...this.deps.store.loadUi(), installedSeen: true });
    const note = el('div', { class: 'sh-toast', id: 'sh-installed', role: 'status' }, el('span', { class: 'sh-toast-ok', 'aria-hidden': 'true' }, '✓'), el('span', {}, el('b', {}, 'Installed. '), 'Shop now opens from your Home Screen.'), el('button', { type: 'button', class: 'sh-toast-x', 'aria-label': 'Close', onclick: () => note.remove() }, '×'));
    this.app.append(note);
    window.setTimeout(() => note.remove(), 7000);
  }

  /* --- settings --- */

  openSettings(opener: Element, focusId?: string): void {
    this.guard('Enter the staff PIN to open Settings.', () => openSettings(this, opener, focusId), opener);
  }

  download(name: string, text: string, type?: string): void {
    (this.deps.download ?? ((n: string, t: string, ty?: string) => downloadText(n, t, ty)))(name, text, type);
  }
  async share(text: string, title: string): Promise<boolean> {
    if (this.deps.share) return this.deps.share(text, title);
    const nav = navigator as Navigator & { share?: (d: { text: string; title: string }) => Promise<void> };
    if (!nav.share) return false;
    try {
      await nav.share({ text, title });
      return true;
    } catch {
      return false;
    }
  }
  isStandalone(): boolean {
    return isStandalone();
  }
}

/** A few paid sales earlier today for the demo's Today screen (testnet, labelled Demo). */
export function demoHistory(now: number): Sale[] {
  const day = startOfDay(now);
  const plan: [number, number, [string, number, number][]][] = [
    [8, 12, [['Flat white', 2, 450], ['Croissant', 1, 375]]],
    [8, 47, [['Espresso', 1, 300]]],
    [9, 20, [['Sandwich', 1, 895], ['Orange juice', 1, 400]]],
    [10, 5, [['Tea', 2, 325], ['Muffin', 2, 350]]],
    [11, 30, [['Flat white', 1, 450], ['Cookie', 3, 225]]],
    [12, 10, [['Sandwich', 2, 895], ['Tea', 1, 325]]],
    [12, 41, [['Espresso', 2, 300]]],
    [13, 15, [['Flat white', 1, 450], ['Muffin', 1, 350]]],
  ];
  const out: Sale[] = [];
  let k = 0;
  for (const [h, m, lines] of plan) {
    const at = day + (h * 60 + m) * 60_000;
    if (at > now - 5 * 60_000) continue;
    k++;
    const subtotal = lines.reduce((t, [, q, p]) => t + q * p, 0);
    const koinu = BigInt(subtotal) * 1_250_000_000n / 100n + BigInt(k);
    out.push({
      id: 'demo' + k,
      createdAt: at,
      status: k === 4 ? 'marked' : 'paid',
      address: DEMO_ADDRESS,
      network: DEMO_NETWORK,
      currency: 'USD',
      fiatMinor: String(subtotal),
      rateE8: DEMO_RATE_E8,
      rateSource: DEMO_RATE_SOURCE,
      baseKoinu: (koinu - BigInt(k)).toString(),
      tag: k,
      koinu: koinu.toString(),
      note: '',
      needConfirmations: 1,
      lines: lines.map(([name, qty, unit]) => ({ name, qty, unit: String(unit) })),
      subtotal: String(subtotal),
      ...(k === 4 ? {} : { txid: ('de' + k).padEnd(64, '0'), confirmations: 1 }),
      paidAt: at + 60_000,
      expiresAt: at + 15 * 60_000,
      demo: true,
    });
  }
  return out;
}

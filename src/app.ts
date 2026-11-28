import { EsploraLiteBackend } from '@dogejs/backends/lite';
import { addressHint, addressNetwork, DEFAULT_CONFIG, type Config } from './config.js';
import { createSale } from './create.js';
import { salesToCsv } from './csv.js';
import { DEMO_ADDRESS, DEMO_NETWORK, DEMO_RATE_E8, DEMO_RATE_SOURCE, DemoSource } from './demo.js';
import { checkServer, pollSales, type Source } from './detect.js';
import { clear, copyWithFlash, downloadText, el, makeModal, put } from './dom.js';
import {
  CURRENCY_LABEL,
  CURRENCY_SYMBOL,
  FIAT_CURRENCIES,
  formatDogeText,
  formatFiat,
  formatScaled,
  groupThousands,
  isFiat,
  pressKey,
  tagDigits,
  type Currency,
  type FiatCurrency,
} from './money.js';
import { qrSvg } from './qr.js';
import { RATE_OLD_MS, RateFeed, type FetchFn } from './rate.js';
import { isOpen, startOfDay, STATUS_LABEL, transition, type Sale, type SaleEvent } from './sale.js';
import { looksSecret } from './secrets.js';
import { communityFor, netLabel, validateServerUrl } from './servers.js';
import { publicServiceRow, renderCommunityRows } from '../shared/server-ui.js';
import { budgetLine, isPublicService, makePublicService, PUBLIC_SERVICE_URL, type PublicServiceTestHooks } from '../shared/public-service.js';
import { rateControls } from '../shared/rate-ui.js';
import { Store } from './store.js';
import { dogeTotalText, fiatTotalText, totalsSince, type Totals } from './totals.js';
import { buildPaymentLink } from './uri.js';

export interface AppDeps {
  root: HTMLElement;
  store: Store;
  fetchFn: FetchFn;
  makeSource?: (url: string) => Source;
  now?: () => number;
  /** Poll interval in ms for a real server. */
  pollMs?: number;
  /** Poll interval in ms with the free public service (default 60000: one open sale fits its hourly allowance). */
  freePollMs?: number;
  /** Tests: where the free public service is (a local fake). */
  publicHooks?: PublicServiceTestHooks;
  /** Storage for the free service's request budget (shared by every DogeJS page). Default: localStorage. */
  budgetStorage?: import('../shared/storage.js').StorageLike | null;
  /** Where the counter sign is drawn (a sibling of the app). */
  signRoot?: HTMLElement;
  /** Called when the theme changes, so the page can restyle itself. */
  onTheme?: (t: 'light' | 'dark') => void;
  /** Called when the app switches between setup and the till (the page head can shrink). */
  onMode?: (mode: 'setup' | 'till') => void;
  print?: () => void;
  download?: (name: string, text: string) => void;
}

interface Rate {
  priceE8: string;
  source: string;
  time?: number;
  manual: boolean;
}

type View = 'setup' | 'till' | 'sales';

const NET_NAME = { mainnet: 'Main network', testnet: 'Test network' } as const;

function hhmm(t: number): string {
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function fullTime(t: number): string {
  return new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
function shortTx(txid: string): string {
  return txid.slice(0, 8) + '…' + txid.slice(-6);
}

export class ShopApp {
  cfg: Config;
  private sales: Sale[];
  private demoSales: Sale[] = [];
  private demo: { source: DemoSource; saved: Config; timers: number[] } | null = null;
  private view: View = 'setup';
  private entry = '';
  private note = '';
  private activeId: string | null = null;
  private feed: RateFeed;
  private source: Source | null = null;
  private sourceKey = '';
  private verified = '';
  private server: { state: 'none' | 'ok' | 'bad'; message: string } = { state: 'none', message: '' };
  private now: () => number;
  private timer = 0;
  private rateTimer = 0;
  private showAll = false;
  private lastUnit: Currency = 'DOGE';
  private cancelArmed = 0;
  private installPrompt: { prompt(): Promise<unknown> } | null = null;
  private fullscreenOk = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;

  private app: HTMLElement;
  private live: HTMLElement;
  private storeNote: HTMLElement;
  private settings = makeModal('sh-settings', 'Settings', true);
  private details = makeModal('sh-details', 'Sale');
  private confirm = makeModal('sh-confirm', 'Clear the sales list?');
  private hostBody: HTMLElement;

  constructor(private readonly deps: AppDeps) {
    this.now = deps.now ?? Date.now;
    this.cfg = deps.store.loadConfig();
    this.sales = deps.store.loadSales();
    this.feed = new RateFeed(deps.fetchFn, this.now);
    this.feed.seed(deps.store.loadRates() as never);
    this.app = el('div', { class: 'sh-app', 'data-theme': this.cfg.theme });
    this.live = el('div', { class: 'ap-offscreen', role: 'status', 'aria-live': 'polite' });
    this.storeNote = el('p', { class: 'ap-notice is-warn', hidden: true });
    this.hostBody = el('div', { class: 'sh-host' });
    this.app.append(this.storeNote, this.hostBody, this.live, this.settings.dialog, this.details.dialog, this.confirm.dialog);
    deps.root.append(this.app);
    this.view = this.cfg.address ? 'till' : 'setup';
    this.lastUnit = this.unit();
    this.render();
    this.buildSign();
    deps.onTheme?.(this.cfg.theme);
    this.timer = window.setInterval(() => void this.tick(), 1000);
    this.rateTimer = window.setInterval(() => void this.refreshRate(), 60_000);
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.installPrompt = e as unknown as { prompt(): Promise<unknown> };
    });
    document.addEventListener('fullscreenchange', () => this.render());
    void this.refreshRate();
  }

  destroy(): void {
    clearInterval(this.timer);
    clearInterval(this.rateTimer);
    this.demo?.timers.forEach((t) => clearTimeout(t));
  }

  /* ---------- state helpers ---------- */

  private allSales(): Sale[] {
    return this.demo ? this.demoSales : this.sales;
  }
  private setSales(list: Sale[]): void {
    if (this.demo) this.demoSales = list;
    else {
      this.sales = list;
      this.deps.store.saveSales(list);
      this.updateStoreNote();
    }
  }
  private saveConfig(): void {
    if (this.demo) return;
    this.deps.store.saveConfig(this.cfg);
    this.updateStoreNote();
  }
  private updateStoreNote(): void {
    const bad = !this.deps.store.ok;
    this.storeNote.hidden = !bad;
    this.storeNote.textContent = bad ? 'This browser would not save your settings or sales, so they will be gone when you close this page. The till still works.' : '';
  }
  private announce(text: string): void {
    this.live.textContent = '';
    window.setTimeout(() => (this.live.textContent = text), 30);
  }

  private currentRate(): Rate | null {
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
  /** What the keypad is typing: the shop currency when a rate is known, otherwise DOGE. */
  private unit(): Currency {
    const c = this.cfg.currency;
    if (!isFiat(c)) return 'DOGE';
    return this.currentRate() ? c : 'DOGE';
  }

  private async refreshRate(): Promise<void> {
    if (this.demo || !isFiat(this.cfg.currency) || document.hidden) return;
    const ok = await this.feed.refresh();
    if (ok) this.deps.store.saveRates(this.feed.all());
    this.afterRate();
  }
  private afterRate(): void {
    const u = this.unit();
    if (u !== this.lastUnit) {
      this.lastUnit = u;
      this.entry = '';
    }
    if (this.view === 'till') this.updateTill();
    this.updateSettingsRate?.();
  }
  private updateSettingsRate?: () => void;

  private publicBackend: ReturnType<typeof makePublicService> | undefined;
  private publicSource(): ReturnType<typeof makePublicService> {
    if (!this.publicBackend) {
      let storage = this.deps.budgetStorage;
      if (storage === undefined) {
        try {
          storage = globalThis.localStorage ?? null;
        } catch {
          storage = null;
        }
      }
      this.publicBackend = makePublicService(storage, this.deps.publicHooks);
    }
    return this.publicBackend;
  }
  private makeSourceFor(url: string, timeoutMs: number): Source {
    if (isPublicService(url)) return this.publicSource() as unknown as Source;
    return this.deps.makeSource ? this.deps.makeSource(url) : new EsploraLiteBackend({ baseUrl: url, timeoutMs });
  }

  private source_(): Source | null {
    if (this.demo) return this.demo.source;
    if (!this.cfg.server) return null;
    const key = this.cfg.server;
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

  private polling = false;
  private lastPoll = 0;

  private async tick(): Promise<void> {
    const sales = this.allSales();
    if (this.polling || !sales.some(isOpen)) return;
    const gap = this.demo ? 800 : isPublicService(this.cfg.server) ? this.deps.freePollMs ?? 60_000 : this.deps.pollMs ?? 5000;
    if (this.now() - this.lastPoll < gap) return;
    this.lastPoll = this.now();
    this.polling = true;
    try {
      await this.poll();
    } finally {
      this.polling = false;
    }
  }

  private async poll(): Promise<void> {
    const sales = this.allSales();
    const src = this.source_();
    if (!src) {
      this.applyUpdates(sales.filter((s) => isOpen(s) && this.now() - s.createdAt >= 24 * 3600_000).map((s) => ({ saleId: s.id, event: { type: 'expire' } as SaleEvent })));
      return;
    }
    if (this.verified !== this.sourceKey && !this.demo) {
      const c = await checkServer(src, this.cfg.network);
      if (!c.ok) {
        this.server = { state: 'bad', message: c.reason };
        this.updateStatusLine();
        return;
      }
      this.verified = this.sourceKey;
    }
    const res = await pollSales(src, this.allSales(), this.now(), this.cfg.network);
    this.server = res.error ? { state: 'bad', message: res.error } : { state: 'ok', message: '' };
    this.applyUpdates(res.updates);
    this.updateStatusLine();
  }

  private applyUpdates(updates: { saleId: string; event: SaleEvent }[]): void {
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
    this.setSales(next);
    const now = this.activeSale();
    if (now && wasActive && now.status !== wasActive.status) {
      this.announce(now.status === 'paid' ? `Paid. ${this.amountText(now)}` : STATUS_LABEL[now.status]);
    }
    if (this.view === 'till') this.updateSide();
    else if (this.view === 'sales') this.renderSalesView();
  }

  private activeSale(): Sale | null {
    return this.activeId ? this.allSales().find((s) => s.id === this.activeId) ?? null : null;
  }
  private amountText(s: Sale): string {
    if (isFiat(s.currency) && s.fiatMinor !== undefined) return formatFiat(BigInt(s.fiatMinor), s.currency);
    return formatDogeText(BigInt(s.koinu), true) + ' DOGE';
  }

  /* ---------- rendering ---------- */

  render(): void {
    this.app.dataset.theme = this.cfg.theme;
    this.app.dataset.demo = this.demo ? '1' : '0';
    clear(this.hostBody);
    this.updateStoreNote();
    this.deps.onMode?.(this.view === 'setup' ? 'setup' : 'till');
    if (this.view === 'setup') this.renderSetup();
    else if (this.view === 'sales') this.renderSalesView();
    else this.renderTill();
  }

  /* --- first run --- */

  private renderSetup(): void {
    let addr = '';
    let cur: Currency = this.cfg.currency;
    const state = el('p', { class: 'sh-help', id: 'sh-addr-state', role: 'status', 'aria-live': 'polite' }, 'Payments go straight to this address. We never ask for keys.');
    const input = el('input', { type: 'text', id: 'sh-addr', class: 'sh-big', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'D…', 'aria-describedby': 'sh-addr-state' });
    const name = el('input', { type: 'text', id: 'sh-name', autocomplete: 'off', maxlength: '60', placeholder: 'Corner Cafe' });
    const go = el('button', { type: 'button', class: 'sh-charge', id: 'sh-start', disabled: true }, 'Start taking payments');
    const chips = el('div', { class: 'sh-chips', role: 'radiogroup', 'aria-label': 'Currency' });
    const cs: Currency[] = [...FIAT_CURRENCIES, 'DOGE'];
    const paint = () => {
      for (const b of Array.from(chips.children)) b.setAttribute('aria-checked', String((b as HTMLElement).dataset.cur === cur));
    };
    for (const c of cs) {
      chips.append(
        el('button', { type: 'button', role: 'radio', class: 'sh-chip', 'data-cur': c, 'aria-checked': String(c === cur), onclick: () => { cur = c; paint(); } }, c === 'DOGE' ? 'DOGE only' : c),
      );
    }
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
      if (!v) return setState('Payments go straight to this address. We never ask for keys.', '');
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
      this.view = 'till';
      this.lastUnit = this.unit();
      this.render();
      this.buildSign();
      void this.refreshRate();
    };
    go.addEventListener('click', finish);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish();
    });
    this.hostBody.append(
      el(
        'div',
        { class: 'sh-setup' },
        el('p', { class: 'sh-eyebrow' }, 'Set up'),
        el('h2', { class: 'sh-h' }, 'Take Dogecoin at your counter'),
        el('p', { class: 'sh-sub' }, 'Three answers, once. Saved in this browser only.'),
        el('label', { for: 'sh-addr' }, 'Your Dogecoin address'),
        input,
        state,
        el('p', { class: 'sh-label' }, 'Your currency'),
        chips,
        el('label', { for: 'sh-name' }, 'Shop name (optional)'),
        name,
        el('div', { class: 'sh-setup-go' }, go),
        el('p', { class: 'sh-help' }, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-demo-in', onclick: () => this.startDemo() }, 'Or try the demo first')),
      ),
    );
    setTimeout(() => input.focus(), 0);
  }

  /* --- the till --- */

  private tillEls: {
    amount: HTMLElement;
    conv: HTMLElement;
    charge: HTMLButtonElement;
    rateLine: HTMLElement;
    help: HTMLElement;
    noteInput: HTMLInputElement;
    side: HTMLElement;
    panes: HTMLElement;
    status: HTMLElement;
    serverChip: HTMLElement;
    pad: HTMLElement;
    salesBtn: HTMLElement;
  } | null = null;

  private renderTill(): void {
    this.tillEls = null;
    const amount = el('div', { class: 'sh-amount', id: 'sh-amount', role: 'status', 'aria-live': 'off' });
    const conv = el('div', { class: 'sh-conv', id: 'sh-conv' });
    const help = el('p', { class: 'sh-help', id: 'sh-help', role: 'status', 'aria-live': 'polite' });
    const rateLine = el('p', { class: 'sh-rate', id: 'sh-rate' });
    const charge = el('button', { type: 'button', class: 'sh-charge', id: 'sh-charge', disabled: true, onclick: () => this.charge() }, 'Charge');
    const noteInput = el('input', { type: 'text', id: 'sh-note', class: 'sh-noteinput', autocomplete: 'off', maxlength: '120', placeholder: 'Note (optional)', 'aria-label': 'Note for this sale' });
    noteInput.value = this.note;
    noteInput.addEventListener('input', () => (this.note = noteInput.value));
    const keys = el('div', { class: 'sh-keys' });
    const mk = (label: string, key: string, aria?: string) =>
      el('button', { type: 'button', class: 'sh-key' + (key === 'back' ? ' is-aux' : ''), 'data-key': key, 'aria-label': aria ?? label, onclick: () => this.key(key) }, label);
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9']) keys.append(mk(k, k));
    keys.append(mk('.', '.', 'Decimal point'), mk('0', '0'), mk('⌫', 'back', 'Delete'));
    const pad = el('div', { class: 'sh-pad', role: 'group', 'aria-label': 'Sale amount' }, el('div', { class: 'sh-display' }, amount, conv), keys, noteInput, help, charge, rateLine);

    const side = el('div', { class: 'sh-side', role: 'group', 'aria-label': 'Customer screen' });
    const panes = el('div', { class: 'sh-panes' }, pad, side);

    const serverChip = el('span', { class: 'sh-chipinfo', id: 'sh-server' });
    const nSales = this.allSales().filter((s) => s.createdAt >= startOfDay(this.now())).length;
    const salesBtn = el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-sales', onclick: () => { this.view = 'sales'; this.render(); } }, nSales ? `Sales (${nSales})` : 'Sales');
    const bar = el(
      'div',
      { class: 'sh-bar' },
      el('div', { class: 'sh-brand' }, el('span', { class: 'sh-shop' }, this.cfg.shopName || 'Till'), this.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null, serverChip),
      el(
        'div',
        { class: 'sh-bar-btns' },
        salesBtn,
        el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-settings-btn', onclick: (e) => this.openSettings(e.currentTarget as Element) }, 'Settings'),
        this.fullscreenOk ? el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-fs', onclick: () => this.toggleFullscreen() }, document.fullscreenElement ? 'Exit full screen' : 'Full screen') : null,
        this.demo ? el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-demo-exit', onclick: () => this.stopDemo() }, 'Exit demo') : null,
      ),
    );
    this.hostBody.append(bar, panes);
    const status = el('span');
    this.tillEls = { amount, conv, charge, rateLine, help, noteInput, side, panes, status, serverChip, pad, salesBtn };
    this.updateTill();
    this.updateSide();
    this.updateStatusLine();
  }

  private toggleFullscreen(): void {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void this.app.requestFullscreen();
    } catch {
      /* not available */
    }
  }

  private key(k: string): void {
    if (this.activeSale()) return;
    const decimals = this.unit() === 'DOGE' ? 2 : 2;
    this.entry = pressKey(this.entry, k, decimals);
    this.updateTill();
  }

  /** Updates the pad (amount, conversion, rate line, button). */
  private updateTill(): void {
    const t = this.tillEls;
    if (!t) return;
    const unit = this.unit();
    const rate = this.currentRate();
    const fiat = isFiat(unit);
    const sym = fiat ? CURRENCY_SYMBOL[unit as FiatCurrency] : '';
    const [w = '', f] = this.entry.split('.');
    const shown = (w === '' ? '0' : groupThousands(w)) + (this.entry.includes('.') ? '.' + (f ?? '') : '');
    clear(t.amount);
    t.amount.className = 'sh-amount' + (this.entry === '' ? ' is-empty' : '');
    put(t.amount, fiat ? el('span', { class: 'sh-sym' }, sym) : null, el('span', { class: 'sh-num' }, shown), fiat ? null : el('span', { class: 'sh-unit' }, 'DOGE'));
    t.amount.setAttribute('aria-label', `${fiat ? sym : ''}${shown}${fiat ? '' : ' DOGE'}`);

    let ready = false;
    let helpText = '';
    clear(t.conv);
    const probe = createSale({ config: this.cfg, currency: unit, entry: this.entry || '0', ...(rate && fiat ? { rate: { priceE8: rate.priceE8, source: rate.source } } : {}), note: '', existing: this.allSales(), now: this.now() });
    if (this.entry !== '' && probe.ok) {
      ready = true;
      const base = BigInt(probe.sale.baseKoinu);
      t.conv.append(fiat ? el('span', {}, '≈ ', el('b', {}, formatDogeText(base)), ' DOGE') : el('span', {}, 'Exact amount added at checkout'));
    } else if (this.entry !== '' && !probe.ok && probe.reason !== 'Enter an amount.') {
      helpText = probe.reason;
      t.conv.append(' ');
    } else {
      t.conv.append(fiat ? '≈ 0 DOGE' : ' ');
    }
    t.help.textContent = helpText;
    t.help.className = 'sh-help' + (helpText ? ' is-bad' : '');
    t.charge.disabled = !ready || !!this.activeSale();

    // Rate line
    clear(t.rateLine);
    if (this.demo) t.rateLine.append('Demo rate: 1 DOGE = ' + CURRENCY_SYMBOL.USD + formatScaled(BigInt(DEMO_RATE_E8), 8, 2));
    else if (isFiat(this.cfg.currency) && rate) {
      const c = this.cfg.currency;
      const old = !rate.manual && rate.time !== undefined && this.now() - rate.time > RATE_OLD_MS;
      t.rateLine.append(
        `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(rate.priceE8), 8, 2)}`,
        rate.manual ? ' · set by hand' : ` · ${rate.source}${rate.time ? ', ' + hhmm(rate.time) : ''}${old ? ' (old)' : ''}`,
        ' · ',
        el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => this.openSettings(e.currentTarget as Element) }, 'Change'),
      );
    } else if (isFiat(this.cfg.currency)) {
      t.rateLine.append('No exchange rate yet, so type the amount in DOGE. ', el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => this.openSettings(e.currentTarget as Element) }, 'Set a rate'));
    }
  }

  private updateStatusLine(): void {
    const t = this.tillEls;
    if (!t) return;
    t.serverChip.className = 'sh-chipinfo';
    let text = '';
    if (this.demo) text = 'Simulated server';
    else if (!this.cfg.server) text = 'No server: you confirm payments';
    else if (this.server.state === 'bad') {
      text = this.server.message || 'Server problem';
      t.serverChip.classList.add('is-bad');
    } else {
      text = isPublicService(this.cfg.server) ? 'Free service connected' : 'Server connected';
      if (this.server.state === 'ok') t.serverChip.classList.add('is-ok');
    }
    t.serverChip.textContent = text;
    // The status text inside a waiting sale
    const s = document.getElementById('sh-status-text');
    const a = this.activeSale();
    if (s && a) s.textContent = this.statusText(a);
  }

  private statusText(s: Sale): string {
    if (s.status === 'expired') return 'Expired';
    if (s.txid) {
      const need = s.needConfirmations;
      return `Payment seen. Waiting for ${need === 1 ? '1 confirmation' : need + ' confirmations'} (${s.confirmations ?? 0} of ${need})`;
    }
    return 'Waiting for payment';
  }

  /** The right-hand pane: today summary, customer QR, or the green check. */
  private updateSide(): void {
    const t = this.tillEls;
    if (!t) return;
    let a = this.activeSale();
    if (a && a.status === 'cancelled') {
      this.activeId = null;
      a = null;
    }
    clear(t.side);
    t.panes.className = 'sh-panes' + (a ? ' has-sale' : '');
    t.pad.toggleAttribute('inert', !!a);
    if (!a) {
      t.side.append(this.todayCard());
      this.updateTill();
      return;
    }
    if (a.status === 'paid' || a.status === 'marked') t.side.append(this.paidPanel(a));
    else t.side.append(this.customerPanel(a));
    this.updateTill();
    this.updateStatusLine();
    const focus = t.side.querySelector<HTMLElement>('[data-autofocus]');
    focus?.focus({ preventScroll: true });
  }

  private todayCard(): HTMLElement {
    const sales = this.allSales();
    const today = totalsSince(sales, startOfDay(this.now()));
    const recent = sales.filter((s) => s.createdAt >= startOfDay(this.now())).slice(-4).reverse();
    const card = el('div', { class: 'sh-today' }, el('p', { class: 'sh-eyebrow' }, 'Today'));
    const fiat = fiatTotalText(today);
    card.append(el('p', { class: 'sh-bigtotal' }, fiat || dogeTotalText(today)), el('p', { class: 'sh-sub' }, `${fiat ? dogeTotalText(today) + ' · ' : ''}${today.count} ${today.count === 1 ? 'sale' : 'sales'}`));
    if (recent.length) {
      const ul = el('ul', { class: 'sh-mini' });
      for (const s of recent) ul.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => this.openDetails(s.id, e.currentTarget as Element) }, ...this.rowContent(s))));
      card.append(ul);
    } else card.append(el('p', { class: 'sh-sub sh-empty' }, 'Type an amount and tap Charge. The customer screen with the QR code appears here.'));
    return card;
  }

  /** The big total: fiat totals, or a zero in the shop currency when nothing is sold yet. */
  private headline(t: Totals): string {
    const f = fiatTotalText(t);
    if (f) return f;
    return isFiat(this.cfg.currency) ? formatFiat(0n, this.cfg.currency) : '';
  }

  private doge8(s: Sale): HTMLElement {
    const text = formatScaled(BigInt(s.koinu), 8);
    const n = tagDigits(s.tag);
    const [w = '', f = ''] = text.split('.');
    return el('span', { class: 'sh-dogeexact' }, groupThousands(w) + '.' + f.slice(0, f.length - n), el('mark', {}, f.slice(f.length - n)));
  }

  private customerPanel(s: Sale): HTMLElement {
    const link = buildPaymentLink({ address: s.address, koinu: BigInt(s.koinu), ...(this.cfg.shopName ? { label: this.cfg.shopName } : {}) });
    const qrBox = el('div', { class: 'sh-qr ap-qr' });
    qrBox.innerHTML = qrSvg(link, 'QR code to pay ' + this.amountText(s));
    const fiat = isFiat(s.currency) && s.fiatMinor !== undefined;
    const noServer = !this.demo && !this.cfg.server;
    const cancelBtn = el('button', { type: 'button', class: 'sh-btn ghost', id: 'sh-cancel' }, 'Cancel sale');
    cancelBtn.addEventListener('click', () => {
      if (this.cancelArmed && this.now() - this.cancelArmed < 4000) {
        this.cancelArmed = 0;
        this.applyUpdates([{ saleId: s.id, event: { type: 'cancel', at: this.now() } }]);
        this.activeId = null;
        this.updateSide();
        this.announce('Sale cancelled');
      } else {
        this.cancelArmed = this.now();
        cancelBtn.textContent = 'Tap again to cancel';
        window.setTimeout(() => {
          this.cancelArmed = 0;
          if (cancelBtn.isConnected) cancelBtn.textContent = 'Cancel sale';
        }, 4000);
      }
    });
    return el(
      'div',
      { class: 'sh-cust' },
      el('p', { class: 'sh-eyebrow' }, 'Scan to pay', this.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null),
      qrBox,
      el('p', { class: 'sh-cust-main' + (fiat ? '' : ' is-doge') }, fiat ? formatFiat(BigInt(s.fiatMinor as string), s.currency as FiatCurrency) : el('span', {}, this.doge8(s), ' DOGE')),
      fiat ? el('p', { class: 'sh-cust-doge' }, this.doge8(s), ' DOGE') : null,
      el('p', { class: 'sh-tagline' }, 'Send the exact amount. The last digits identify this sale.'),
      s.note ? el('p', { class: 'sh-cust-note' }, s.note) : null,
      el('p', { class: 'sh-status', role: 'status', 'aria-live': 'polite' }, el('span', { class: 'sh-pulse', 'aria-hidden': 'true' }), el('span', { id: 'sh-status-text' }, this.statusText(s))),
      noServer ? el('p', { class: 'sh-help' }, 'No server is connected. Check the payment in your wallet, then tap Mark as paid.') : null,
      el(
        'div',
        { class: 'sh-actions' },
        el('button', { type: 'button', class: 'sh-btn' + (noServer ? ' primary' : ''), id: 'sh-mark', onclick: () => { this.applyUpdates([{ saleId: s.id, event: { type: 'mark', at: this.now() } }]); } }, 'Mark as paid'),
        cancelBtn,
      ),
      el(
        'p',
        { class: 'sh-addr' },
        el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-copy-link', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, link) }, 'Copy payment link'),
        this.demo ? el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-simulate', onclick: () => this.simulate(s) }, 'Simulate payment now') : null,
      ),
    );
  }

  private paidPanel(s: Sale): HTMLElement {
    const fiat = isFiat(s.currency) && s.fiatMinor !== undefined;
    const check = el('div', { class: 'sh-check', 'aria-hidden': 'true' });
    check.innerHTML = '<svg viewBox="0 0 52 52"><circle class="c" cx="26" cy="26" r="24"/><path class="t" d="M14 27l8 8 16-17"/></svg>';
    return el(
      'div',
      { class: 'sh-paid' },
      check,
      el('h2', { class: 'sh-paid-title' }, s.status === 'marked' ? 'Marked paid' : 'Paid'),
      el('p', { class: 'sh-cust-main' + (fiat ? '' : ' is-doge') }, fiat ? formatFiat(BigInt(s.fiatMinor as string), s.currency as FiatCurrency) : el('span', {}, this.doge8(s), ' DOGE')),
      fiat ? el('p', { class: 'sh-cust-doge' }, this.doge8(s), ' DOGE') : null,
      s.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null,
      s.txid ? el('p', { class: 'sh-sub sh-mono' }, 'Transaction ' + shortTx(s.txid)) : null,
      el('button', { type: 'button', class: 'sh-charge', id: 'sh-new', 'data-autofocus': '1', onclick: () => this.newSale() }, 'New sale'),
    );
  }

  private newSale(): void {
    this.activeId = null;
    this.entry = '';
    this.note = '';
    if (this.tillEls) this.tillEls.noteInput.value = '';
    this.updateSide();
  }

  private charge(): void {
    const unit = this.unit();
    const rate = this.currentRate();
    const res = createSale({
      config: this.cfg,
      currency: unit,
      entry: this.entry,
      ...(rate && isFiat(unit) ? { rate: { priceE8: rate.priceE8, source: rate.source, ...(rate.time !== undefined ? { time: rate.time } : {}) } } : {}),
      note: this.note,
      existing: this.allSales(),
      now: this.now(),
      ...(this.demo ? { demo: true } : {}),
    });
    if (!res.ok) {
      if (this.tillEls) this.tillEls.help.textContent = res.reason;
      return;
    }
    const sale = this.demo ? { ...res.sale, needConfirmations: 1 } : res.sale;
    this.setSales([...this.allSales(), sale]);
    this.activeId = sale.id;
    this.entry = '';
    this.note = '';
    if (this.tillEls) this.tillEls.noteInput.value = '';
    this.updateSide();
    if (this.demo) {
      const id = window.setTimeout(() => this.simulate(sale), 3500);
      this.demo.timers.push(id);
    }
  }

  private simulate(sale: Sale): void {
    if (!this.demo) return;
    const cur = this.allSales().find((s) => s.id === sale.id);
    if (!cur || !isOpen(cur) || cur.txid) return;
    this.demo.source.pay(cur.address, BigInt(cur.koinu), 1800, (fn, ms) => void this.demo?.timers.push(window.setTimeout(fn, ms)));
    window.setTimeout(() => void this.tick(), 50);
  }

  /* --- demo --- */

  startDemo(): void {
    if (this.demo) return;
    this.demo = { source: new DemoSource(this.now), saved: this.cfg, timers: [] };
    this.demoSales = [];
    this.cfg = { ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: DEMO_NETWORK, currency: 'USD', shopName: 'Demo Shop', confirmations: 1, theme: this.cfg.theme };
    this.entry = '';
    this.note = '';
    this.activeId = null;
    this.view = 'till';
    this.lastUnit = 'USD';
    this.render();
    this.buildSign();
    this.announce('Demo started');
  }

  stopDemo(): void {
    if (!this.demo) return;
    this.demo.timers.forEach((t) => clearTimeout(t));
    this.cfg = this.demo.saved;
    this.demo = null;
    this.demoSales = [];
    this.activeId = null;
    this.entry = '';
    this.view = this.cfg.address ? 'till' : 'setup';
    this.lastUnit = this.unit();
    this.render();
    this.buildSign();
  }

  /* --- sales list --- */

  private rowContent(s: Sale): Node[] {
    const main = isFiat(s.currency) && s.fiatMinor !== undefined ? formatFiat(BigInt(s.fiatMinor), s.currency) : formatDogeText(BigInt(s.koinu)) + ' DOGE';
    const sub = [isFiat(s.currency) ? formatDogeText(BigInt(s.koinu)) + ' DOGE' : '', s.note].filter(Boolean).join(' · ');
    return [
      el('span', { class: 'sh-row-time' }, hhmm(s.createdAt)),
      el('span', { class: 'sh-row-main' }, el('b', {}, main), sub ? el('small', {}, sub) : null),
      el('span', { class: 'sh-status-chip is-' + s.status }, STATUS_LABEL[s.status]),
    ];
  }

  private renderSalesView(): void {
    clear(this.hostBody);
    const all = this.allSales();
    const dayStart = startOfDay(this.now());
    const shown = (this.showAll ? all : all.filter((s) => s.createdAt >= dayStart)).slice().reverse();
    const today = totalsSince(all, dayStart);
    const list = el('ul', { class: 'sh-list' });
    let lastDay = '';
    for (const s of shown) {
      if (this.showAll) {
        const d = new Date(s.createdAt).toLocaleDateString([], { dateStyle: 'medium' });
        if (d !== lastDay) {
          lastDay = d;
          list.append(el('li', { class: 'sh-dayhead' }, d));
        }
      }
      list.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => this.openDetails(s.id, e.currentTarget as Element) }, ...this.rowContent(s))));
    }
    const fiat = this.headline(today);
    const csvBtn = el('button', { type: 'button', class: 'sh-btn', id: 'sh-csv', disabled: all.length === 0, onclick: () => this.exportCsv() }, 'Export CSV');
    const clearBtn = el('button', { type: 'button', class: 'sh-btn ghost', id: 'sh-clear', disabled: all.length === 0, onclick: (e) => this.askClear(e.currentTarget as Element) }, 'Clear list');
    const toggle = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-showall', onclick: () => { this.showAll = !this.showAll; this.renderSalesView(); } }, this.showAll ? 'Show today only' : 'Show earlier days');
    this.hostBody.append(
      el(
        'div',
        { class: 'sh-bar' },
        el('div', { class: 'sh-brand' }, el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-back', onclick: () => { this.view = 'till'; this.render(); } }, '← Till'), this.demo ? el('span', { class: 'ap-demo' }, 'Demo') : null),
        el('div', { class: 'sh-bar-btns' }, csvBtn, clearBtn),
      ),
      el(
        'div',
        { class: 'sh-sales' },
        el('div', { class: 'sh-summary' }, el('p', { class: 'sh-eyebrow' }, 'Today'), el('p', { class: 'sh-bigtotal', id: 'sh-total' }, fiat || dogeTotalText(today)), el('p', { class: 'sh-sub', id: 'sh-total-doge' }, `${fiat ? dogeTotalText(today) + ' · ' : ''}${today.count} ${today.count === 1 ? 'sale' : 'sales'}`)),
        shown.length ? list : el('p', { class: 'sh-sub sh-empty' }, this.showAll ? 'No sales yet.' : 'No sales today.'),
        el('p', { class: 'sh-help' }, toggle),
      ),
    );
  }

  private exportCsv(): void {
    const d = new Date(this.now());
    const name = `dogecoin-sales-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
    const text = salesToCsv(this.allSales());
    (this.deps.download ?? ((n: string, t: string) => downloadText(n, t)))(name, text);
    this.announce('Sales exported');
  }

  private askClear(opener: Element): void {
    const m = this.confirm;
    clear(m.body);
    clear(m.foot);
    const n = this.allSales().length;
    m.body.append(el('p', {}, `This removes ${n} ${n === 1 ? 'sale' : 'sales'} from this browser. Export a CSV first if you want to keep them.`));
    m.foot.append(
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-clear-no', onclick: () => m.close() }, 'Keep them'),
      el('button', { type: 'button', class: 'u-btn sm', id: 'sh-clear-yes', onclick: () => {
        this.activeId = null;
        if (this.demo) this.demoSales = [];
        else { this.sales = []; this.deps.store.clearSales(); }
        m.close();
        this.view === 'sales' ? this.renderSalesView() : this.render();
      } }, 'Clear list'),
    );
    m.open(opener);
  }

  private openDetails(id: string, opener: Element): void {
    const s = this.allSales().find((x) => x.id === id);
    if (!s) return;
    const m = this.details;
    clear(m.body);
    clear(m.foot);
    const h = m.head.querySelector('h3');
    if (h) h.textContent = this.amountText(s).replace(/(\.\d*?)0+ DOGE$/, '$1 DOGE');
    const row = (k: string, v: Node | string) => el('div', { class: 'sh-dl' }, el('dt', {}, k), el('dd', {}, v));
    const dl = el('dl', { class: 'sh-details' });
    dl.append(row('Status', el('span', { class: 'sh-status-chip is-' + s.status }, STATUS_LABEL[s.status] + (s.demo ? ' (demo)' : ''))), row('Time', fullTime(s.createdAt)));
    if (isFiat(s.currency) && s.fiatMinor !== undefined) dl.append(row('Amount', formatFiat(BigInt(s.fiatMinor), s.currency)));
    const exact = el('dd', { class: 'sh-mono' }, this.doge8(s), ' DOGE ');
    const copyExact = el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, formatScaled(BigInt(s.koinu), 8)) }, 'Copy');
    exact.append(copyExact);
    dl.append(el('div', { class: 'sh-dl' }, el('dt', {}, 'Exact DOGE'), exact));
    if (s.rateE8 && isFiat(s.currency)) dl.append(row('Rate for this sale', `1 DOGE = ${CURRENCY_SYMBOL[s.currency]}${formatScaled(BigInt(s.rateE8), 8, 2)} (${s.rateSource ?? 'rate'}${s.rateTime ? ', ' + hhmm(s.rateTime) : ''})`));
    if (s.note) dl.append(row('Note', s.note));
    if (s.txid) {
      const dd = el('dd', { class: 'sh-mono sh-wrap' }, s.txid + ' ');
      dd.append(el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, s.txid as string) }, 'Copy'));
      dl.append(el('div', { class: 'sh-dl' }, el('dt', {}, 'Transaction'), dd));
    } else dl.append(row('Transaction', s.status === 'marked' ? 'Not known (marked as paid by hand)' : 'Not known yet'));
    if (s.txid && s.confirmations !== undefined) dl.append(row('Confirmations', String(s.confirmations)));
    dl.append(row('Network', NET_NAME[s.network]));
    m.body.append(dl);
    if (s.status === 'waiting' || s.status === 'expired') {
      m.foot.append(
        el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { this.applyUpdates([{ saleId: s.id, event: { type: 'cancel', at: this.now() } }]); m.close(); } }, 'Cancel sale'),
        el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { this.applyUpdates([{ saleId: s.id, event: { type: 'mark', at: this.now() } }]); m.close(); } }, 'Mark as paid'),
      );
      if (s.status === 'waiting') {
        m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => { m.close(); this.activeId = s.id; this.view = 'till'; this.render(); } }, 'Show QR'));
      }
    } else m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, 'Close'));
    m.open(opener);
  }

  /* --- counter sign --- */

  private buildSign(): void {
    const host = this.deps.signRoot;
    if (!host) return;
    clear(host);
    if (!this.cfg.address) return;
    const link = buildPaymentLink({ address: this.cfg.address, koinu: 0n, ...(this.cfg.shopName ? { label: this.cfg.shopName } : {}) });
    const qr = el('div', { class: 'sg-qr' });
    qr.innerHTML = qrSvg(link, 'QR code for ' + (this.cfg.shopName || 'this shop'));
    put(
      host,
      el('img', { class: 'sg-coin', src: '../images/coin.png', alt: '', width: '120', height: '120' }),
      el('p', { class: 'sg-small' }, 'Pay with'),
      el('h2', { class: 'sg-title' }, 'Dogecoin accepted here'),
      this.cfg.shopName ? el('p', { class: 'sg-shop' }, this.cfg.shopName) : null,
      qr,
      el('p', { class: 'sg-how' }, 'Scan with any Dogecoin wallet, then ask us for the amount.'),
      el('p', { class: 'sg-addr' }, this.cfg.address),
    );
  }

  /* --- settings --- */

  openSettings(opener: Element): void {
    const m = this.settings;
    clear(m.body);
    clear(m.foot);
    const cfg = this.cfg;
    const demo = !!this.demo;
    const save = () => {
      this.saveConfig();
      this.buildSign();
      if (this.view === 'till') this.updateTill();
      this.updateStatusLine();
    };

    // Shop
    const nameIn = el('input', { type: 'text', id: 'sh-s-name', maxlength: '60', autocomplete: 'off' });
    nameIn.value = cfg.shopName;
    nameIn.addEventListener('input', () => {
      this.cfg = { ...this.cfg, shopName: nameIn.value.trim().slice(0, 60) };
      save();
      const shop = this.hostBody.querySelector('.sh-shop');
      if (shop) shop.textContent = this.cfg.shopName || 'Till';
    });
    const curSel = el('select', { id: 'sh-s-cur', 'aria-label': 'Currency' });
    for (const c of [...FIAT_CURRENCIES, 'DOGE'] as Currency[]) curSel.append(el('option', { value: c, selected: c === cfg.currency }, CURRENCY_LABEL[c]));
    curSel.addEventListener('change', () => {
      this.cfg = { ...this.cfg, currency: curSel.value as Currency };
      this.entry = '';
      save();
      this.lastUnit = this.unit();
      rateBlock();
      void this.refreshRate();
    });
    const addrIn = el('input', { type: 'text', id: 'sh-s-addr', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', class: 'sh-mono', 'aria-describedby': 'sh-s-addr-state' });
    addrIn.value = cfg.address;
    const addrState = el('p', { class: 'u-help', id: 'sh-s-addr-state', role: 'status', 'aria-live': 'polite' });
    if (cfg.address) addrState.append(el('span', { class: 'u-ok' }, `Valid address on the ${netLabel(cfg.network)}.`));
    addrIn.disabled = demo;
    addrIn.addEventListener('input', () => {
      const v = addrIn.value.trim();
      clear(addrState);
      if (looksSecret(v)) {
        addrIn.value = '';
        addrState.append(el('span', { class: 'u-bad' }, 'That looks like a private key or recovery phrase, so it was cleared. Paste your receiving address.'));
        return;
      }
      const net = addressNetwork(v);
      if (!net) {
        if (v) addrState.append(el('span', { class: 'u-bad' }, 'Not a valid Dogecoin address yet. The old address stays in use.'));
        return;
      }
      const changedNet = net !== this.cfg.network;
      this.cfg = { ...this.cfg, address: v, network: net };
      addrState.append(el('span', { class: 'u-ok' }, `Valid address on the ${netLabel(net)}.`));
      if (changedNet) {
        this.verified = '';
        this.server = { state: 'none', message: '' };
        if (this.cfg.server) {
          addrState.append(el('br'), 'Check the server again below: it must serve ' + net + '.');
        }
      }
      save();
      drawFree();
    });

    // Server
    const srvIn = el('input', { type: 'text', id: 'sh-s-server', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://your-server.example.com' });
    srvIn.value = isPublicService(cfg.server) ? '' : cfg.server;
    const srvState = el('p', { class: 'u-help', id: 'sh-s-server-state', role: 'status', 'aria-live': 'polite' });
    const comm = el('div', { class: 'sh-comm', id: 'sh-comm' });
    const makeSrc = (url: string): Source => this.makeSourceFor(url, 8_000);
    const check = async (url: string, apply: boolean): Promise<boolean> => {
      const v = validateServerUrl(url);
      if (!v.ok) {
        clear(srvState);
        srvState.append(el('span', { class: 'u-bad' }, v.reason));
        return false;
      }
      clear(srvState);
      srvState.append('Checking…');
      const r = await checkServer(makeSrc(v.url), this.cfg.network);
      clear(srvState);
      if (!r.ok) {
        srvState.append(el('span', { class: 'u-bad' }, r.reason));
        return false;
      }
      srvState.append(el('span', { class: 'u-ok' }, `Connected. This is a ${netLabel(r.network)} server.`));
      if (apply) {
        if (isPublicService(v.url)) srvIn.value = '';
        this.cfg = { ...this.cfg, server: v.url };
        this.source = null;
        this.sourceKey = '';
        this.verified = '';
        this.server = { state: 'ok', message: '' };
        save();
      }
      return true;
    };
    const srvBtn = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-check', onclick: async () => {
      if (srvIn.value.trim() === '') {
        this.cfg = { ...this.cfg, server: '' };
        this.source = null;
        this.server = { state: 'none', message: '' };
        save();
        clear(srvState);
        srvState.append('No server. You confirm each payment yourself.');
        return;
      }
      await check(srvIn.value, true);
    } }, 'Check and use');
    srvIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') srvBtn.click();
    });
    const commBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-community', onclick: () => {
      renderCommunityRows(comm, communityFor(this.cfg.network), (c) => checkServer(makeSrc(c.url), this.cfg.network), (c) => { srvIn.value = c.url; void check(c.url, true); });
    } }, 'Check community servers');
    // The free public service: main network only, used only after "Use this" (the till marks sales paid
    // from what it reports, so the shop owner chooses it knowingly).
    const freeHost = el('div', { id: 'sh-free' });
    const drawFree = () => {
      clear(freeHost);
      if (demo) return;
      if (this.cfg.network !== 'mainnet') {
        freeHost.append(el('p', { class: 'u-help', id: 'sh-free-none' }, 'There is no free public service for the test network. Add your own server.'));
        return;
      }
      freeHost.append(publicServiceRow({
        id: 'sh-s-free',
        inUse: isPublicService(this.cfg.server),
        probe: Boolean(this.cfg.address),
        check: async () => {
          const r = await checkServer(makeSrc(PUBLIC_SERVICE_URL), this.cfg.network);
          return r.ok ? { ok: true } : r;
        },
        use: () => void check(PUBLIC_SERVICE_URL, true).then(() => drawFree()),
        stop: () => {
          this.cfg = { ...this.cfg, server: '' };
          this.source = null;
          this.sourceKey = '';
          this.server = { state: 'none', message: '' };
          save();
          clear(srvState);
          srvState.append('No server. You confirm each payment yourself.');
          drawFree();
        },
        budget: () => budgetLine(this.publicSource().budget().blockcypher, this.now()),
      }));
    };
    drawFree();
    const confSel = el('select', { id: 'sh-s-conf', 'aria-label': 'Confirmations required' });
    for (const [v, label] of [[0, '0: as soon as it is seen'], [1, '1 confirmation'], [3, '3 confirmations']] as const) confSel.append(el('option', { value: String(v), selected: v === cfg.confirmations }, label));
    confSel.addEventListener('change', () => {
      this.cfg = { ...this.cfg, confirmations: Number(confSel.value) as 0 | 1 | 3 };
      save();
    });

    // Rate
    const rateWrap = el('div', { id: 'sh-s-rate' });
    const rateBlock = () => {
      clear(rateWrap);
      const c = this.cfg.currency;
      if (demo) {
        rateWrap.append(el('p', { class: 'u-help' }, 'The demo uses a fixed rate of 1 DOGE = $0.08.'));
        return;
      }
      if (!isFiat(c)) {
        rateWrap.append(el('p', { class: 'u-help' }, 'DOGE only: no exchange rate is needed.'));
        return;
      }
      const r = this.currentRate();
      const mval = this.cfg.manualRates[c];
      rateWrap.append(...rateControls({
        id: 'sh-s',
        currency: c,
        line: r ? `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(r.priceE8), 8, 2)} · ${r.manual ? 'set by hand' : r.source + (r.time ? ', ' + hhmm(r.time) : '')}` : 'No live rate yet.',
        manualText: mval ? formatScaled(BigInt(mval), 8, 2) : '',
        refresh: async () => {
          const ok = this.feed.canRefresh() ? await this.feed.refresh() : null;
          if (ok) this.deps.store.saveRates(this.feed.all());
          this.afterRate();
          return ok;
        },
        setManual: (p) => {
          const rest = { ...this.cfg.manualRates };
          if (p === null) delete rest[c];
          else rest[c] = p;
          this.cfg = { ...this.cfg, manualRates: rest };
          save();
          this.afterRate();
          rateBlock();
        },
      }));
    };
    this.updateSettingsRate = rateBlock;
    rateBlock();

    // Theme
    const theme = el('input', { type: 'checkbox', class: 'u-switch', id: 'sh-s-dark', role: 'switch', 'aria-labelledby': 'sh-s-dark-l' });
    theme.checked = cfg.theme === 'dark';
    theme.addEventListener('change', () => {
      this.cfg = { ...this.cfg, theme: theme.checked ? 'dark' : 'light' };
      this.saveConfig();
      this.app.dataset.theme = this.cfg.theme;
      this.deps.onTheme?.(this.cfg.theme);
    });

    const installBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-install', hidden: !this.installPrompt, onclick: () => void this.installPrompt?.prompt() }, 'Install');

    const group = (title: string, ...kids: (Node | null)[]) => el('div', { class: 'ap-sgroup' }, el('h4', {}, title), ...kids);
    m.body.append(
      group('Shop', el('label', { for: 'sh-s-name' }, 'Shop name'), nameIn, el('label', { for: 'sh-s-cur' }, 'Currency'), curSel, el('label', { for: 'sh-s-addr' }, 'Your Dogecoin address'), addrIn, addrState),
      group(
        'Payment detection',
        freeHost,
        el('label', { for: 'sh-s-server' }, 'Your server'),
        el('div', { class: 'u-row ap-nowrap' }, srvIn, srvBtn),
        srvState,
        el('p', { class: 'u-help' }, 'A server tells the till when a payment arrives. Without one, the till still works and you tap Mark as paid. A server must serve the same network as your address.'),
        el('div', { class: 'u-row' }, commBtn),
        comm,
        el('div', { class: 'u-set' }, el('div', {}, el('b', {}, 'Confirmations required'), el('small', {}, 'Used when a server is connected')), confSel),
        el('p', { class: 'u-help' }, 'Each sale adds a few koinu (the smallest part of a DOGE) to its amount, so two sales at the same time can be told apart. The exact amount is shown on the customer screen.'),
      ),
      group('Exchange rate', rateWrap),
      group('Appearance', el('div', { class: 'u-set' }, el('div', { id: 'sh-s-dark-l' }, el('b', {}, 'Dark theme'), el('small', {}, 'Easier on the eyes in a dim shop')), theme)),
      group(
        'On this device',
        el('p', { class: 'u-help' }, 'To keep the till on your home screen: in your browser menu choose Add to Home Screen (phone) or Install (computer). It opens full screen and keeps working when the connection drops.'),
        el('div', { class: 'u-row' }, installBtn),
      ),
      group(
        'Counter sign',
        el('p', { class: 'u-help' }, 'A printable A5 sign with your shop name and a QR code for your address.'),
        el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-print', onclick: () => (this.deps.print ?? (() => window.print()))() }, 'Print counter sign')),
      ),
      group('Not at a counter?', el('p', { class: 'u-help' }, 'To ask one person for money, ', el('a', { class: 'ap-textbtn', href: '../link/' }, 'make a payment link'), '.')),
    );
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-done', onclick: () => m.close() }, 'Done'));
    m.dialog.addEventListener('close', () => { this.updateSettingsRate = undefined; }, { once: true });
    m.open(opener);
  }
}

import { EsploraLiteBackend } from '@dogejs/backends/lite';
import { addressHint, addressNetwork, DEFAULT_CONFIG, effectiveServer, type Config } from './config.js';
import { createSale } from './create.js';
import { DEMO_ADDRESS, DEMO_NETWORK, DEMO_RATE_E8, DEMO_RATE_SOURCE, DemoSource } from './demo.js';
import { checkServer, pollSales, type Source } from './detect.js';
import { clear, copyWithFlash, downloadText, el, makeModal, put, type Modal } from './dom.js';
import { CURRENCY_SYMBOL, FIAT_CURRENCIES, formatDogeText, formatFiat, formatScaled, groupThousands, isFiat, pressKey, tagDigits, type Currency, type FiatCurrency } from './money.js';
import { qrSvg } from './qr.js';
import { RATE_OLD_MS, RateFeed, type FetchFn } from './rate.js';
import { dueKoinu, expiresAt, isOpen, refundKind, saleState, startOfDay, transition, type Sale, type SaleEvent, type SaleLine } from './sale.js';
import { looksSecret } from './secrets.js';
import { netLabel } from './servers.js';
import { isPublicService, makePublicService, type PublicServiceTestHooks } from '../shared/public-service.js';
import type { StorageLike } from '../shared/storage.js';
import { Store, windowStart } from './store.js';
import { buildPaymentLink } from './uri.js';
import { addCustom, addItem, DEMO_ITEMS, discountLabel, discountOf, emptyCart, itemCount, lineTotal, moneyText, repeatCart, setQty, subtotalOf, tipFromPercent, TIP_PERCENTS, totalsOf, parsePrice, type Cart, type CartTotals, type Discount, type QuickItem } from './cart.js';
import { openDiscount } from './ui-discount.js';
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
import { longPress, openItemSheet } from './ui-items.js';
import { kindLabel, sampleCount, SHOP_KINDS, starterCatalogue, starterPreview, starterSize, withoutSamples, type ShopKind } from './starter.js';
import { chime, vibrate } from './sound.js';
import type { CartLine } from './cart.js';
import { MAX_ITEMS, type Variant } from './cart.js';
import { fullLayout, pageAt } from './full.js';
import { itemByCode, ScanReader } from './scan.js';
import { itemsOfTab, searchItems, TAB_ALL, TAB_FAV, tillTabs, type Catalogue, type Category, type Tab } from './catalogue.js';
import { personById, managers, type Person } from './people.js';
import { logged } from './sale.js';
import type { PinHash } from './config.js';
import { fmtDateTime, fmtDay, fmtShortDate, fmtTime } from './i18n.js';
import { openVariantSheet, openAskPrice } from './ui-items.js';
import { openCatalogue, renderCatalogue } from './ui-catalogue.js';
import { openServing } from './ui-staff.js';
import { DataCare } from './care.js';
import { installFirst, restoreBlock } from './ui-data.js';
import { t } from './i18n.js';
import { DISPLAY_CHANNEL, stepsNode, type DisplaySnapshot } from './display.js';
import { DEFAULT_FOOTER } from './config.js';
import { groupsOf, type OptionGroup, type OptionPick } from './options.js';
import { applyStock, canAdd, endSoldOut, soldOutToday, tileStock, type StockRules } from './stock.js';
import { joinLines, park, toCartLines, uniqueName, type OpenTab, type TabLine } from './tabs.js';
import { openPark, openTabs, tabTag } from './ui-tabs.js';
import { openChooser } from './ui-options.js';
import { findRefundTx } from './refund.js';
import { dragSort, keyMove } from './drag.js';
import { reorderItem } from './catalogue.js';
import { isOpts, optsText } from './cart.js';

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
  onTheme?: (tv: 'light' | 'dark') => void;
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
  vibrate?: (ms: number | number[]) => void;
}

export interface Rate {
  priceE8: string;
  source: string;
  time?: number;
  manual: boolean;
}

export type View = 'setup' | 'start' | 'till' | 'today' | 'catalogue';

/** A charge waiting for the customer to choose a tip. */
interface PendingCharge {
  currency: Currency;
  lines: SaleLine[];
  subtotal: bigint;
  note: string;
  discount: Discount | null;
}

export function hhmm(time: number): string {
  return fmtTime(time);
}
export function fullTime(time: number): string {
  return fmtDateTime(time);
}
export function dayName(time: number): string {
  return fmtDay(time);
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
  search: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  expand: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shrink: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  person: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 52 52" aria-hidden="true" focusable="false"><circle class="c" cx="26" cy="26" r="24"/><path class="t" d="M14 27l8 8 16-17"/></svg>',
  tabs: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 8h6M9 12h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="currentColor"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></g></svg>',
  park: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 4h14v16H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 4v6l3-2 3 2V4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
};
export function icon(name: keyof typeof ICON, cls = 'sh-ic'): HTMLElement {
  const s = el('span', { class: cls, 'aria-hidden': 'true' });
  s.innerHTML = ICON[name];
  return s;
}

/** Keypad keys: width to height, and the largest width (px). */
export const KEY_ASPECT = 1.36;
/** How often the rate is refreshed while the till is idle (5 minutes). */
export const RATE_IDLE_MS = 5 * 60_000;
/** An update waits until the till has been idle this long (no sale, nothing typed, no dialog). */
export const UPDATE_IDLE_MS = 20_000;
export const KEY_MAX = 128;
/** Height of the page dots under full-screen items (CSS .sh-pagenav min-height + gap). */
const NAV_H = 54;

export class ShopApp {
  cfg: Config;
  sales: Sale[];
  items: QuickItem[];
  /** 0.6: the catalogue's categories, the tab and search on the till, full-screen items. */
  categories: Category[];
  /** 0.8: option groups shared by items, item photos (by item id), open tabs, and the tab the sale on the till came from. */
  groups: OptionGroup[];
  photos: Map<string, string>;
  tabs: OpenTab[];
  cartTab = '';
  /** A tab charged just now: put back if that sale is cancelled. */
  private chargedTab: { saleId: string; tab: OpenTab } | null = null;
  itemTab = '';
  itemQuery = '';
  searchOpen = false;
  fullItems = false;
  /** Full screen was on when Charge was tapped: it comes back with the next sale. */
  private fullReturn = false;
  /** Who is serving (staff names on). */
  servingId = '';
  /** Unlocks made with a manager's PIN (roles on). */
  readonly managerLock: PinLock;
  /** Unlocks made when a person with a PIN starts serving. */
  readonly staffLock: PinLock;
  /** Backups, storage, the database's health, other tabs (care.ts). */
  readonly care: DataCare;
  /** Sales of days outside memory, loaded from the database when shown (by day start). */
  dayCache = new Map<number, Sale[]>();
  /** The day the in-memory window was last trimmed for. */
  memDay = 0;
  demoSales: Sale[] = [];
  demo: { source: DemoSource; saved: Config; timers: number[] } | null = null;
  view: View = 'setup';
  cart: Cart;
  entry = '';
  note = '';
  /** The discount on the sale being built (0.5). */
  discount: Discount | null = null;
  /** When the till starts a fresh sale by itself after Paid (ms, 0 = not counting). */
  autoAt = 0;
  activeId: string | null = null;
  /** The customer-facing screen is showing. */
  customer = false;
  pending: PendingCharge | null = null;
  padTab: 'keys' | 'items' = 'keys';
  /** The items grid is in Edit mode (tap a tile to change it). */
  editItems = false;
  private staff: StaffGesture | null = null;
  /** The shop's logo (data URL, kept on this device), '' for none. */
  logo = '';
  private displayCh: BroadcastChannel | null = null;
  private displayKey = '';
  /** A history entry stands for full screen items (the back gesture leaves it), and back() calls of our own. */
  private fullPushed = false;
  private selfBack = 0;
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
  readonly modals: { settings: Modal; details: Modal; confirm: Modal; cart: Modal; receipt: Modal; pin: Modal; items: Modal; item: Modal; install: Modal; day: Modal; discount: Modal; staff: Modal; data: Modal; tabs: Modal; refund: Modal; group: Modal };

  constructor(readonly deps: AppDeps) {
    this.now = deps.now ?? Date.now;
    this.cfg = deps.store.loadConfig();
    this.sales = deps.store.loadSales();
    this.items = deps.store.loadItems();
    this.categories = deps.store.loadCategories();
    this.groups = deps.store.loadGroups();
    this.photos = deps.store.loadPhotos();
    this.tabs = deps.store.loadTabs();
    this.cartTab = deps.store.loadUi().cartTab ?? '';
    this.servingId = deps.store.loadUi().serving ?? '';
    this.logo = deps.store.loadLogo();
    this.feed = new RateFeed(deps.fetchFn, this.now);
    this.feed.seed(deps.store.loadRates() as never);
    this.lock = new PinLock(this.now);
    this.managerLock = new PinLock(this.now);
    this.staffLock = new PinLock(this.now);
    this.installer = deps.installer ?? new Installer(() => this.refreshChrome());
    this.wake = deps.wake ?? new WakeLock();
    this.online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
    this.ledger = new PollLedger(deps.store.ledgerStore(), this.now);
    this.images = deps.images ?? '../../images/';
    this.todayDay = startOfDay(this.now());
    this.memDay = this.todayDay;
    this.cart = emptyCart(this.cfg.currency);
    this.care = new DataCare(this);
    deps.store.onProblem = () => this.updateNotices();
    this.modals = {
      settings: makeModal('sh-settings', t('till.settings'), true),
      details: makeModal('sh-details', t('till.sale')),
      confirm: makeModal('sh-confirm', t('till.areYouSure')),
      cart: makeModal('sh-cartsheet', t('till.currentSale')),
      receipt: makeModal('sh-receiptsheet', t('till.receipt')),
      pin: makeModal('sh-pin', t('till.staffPin')),
      items: makeModal('sh-items', t('till.items3'), true),
      item: makeModal('sh-itemsheet', t('till.addAnItem')),
      install: makeModal('sh-installsheet', t('till.installShop'), true),
      day: makeModal('sh-day', t('till.closeTheDay')),
      discount: makeModal('sh-discount', t('till.discount')),
      staff: makeModal('sh-staffsheet', t('staff.whoIsServing')),
      data: makeModal('sh-datasheet', t('data.title'), true),
      tabs: makeModal('sh-tabsheet', t('tabs.title')),
      refund: makeModal('sh-refundsheet', t('refund.title')),
      group: makeModal('sh-groupsheet', t('opt.editGroup')),
    };
    this.app = el('div', { class: 'sh-app', id: 'sh-app' });
    this.live = el('div', { class: 'ap-offscreen', role: 'status', 'aria-live': 'polite' });
    this.notices = el('div', { class: 'sh-notices' });
    this.hostBody = el('div', { class: 'sh-host' });
    this.custHost = el('div', { class: 'sh-customer', id: 'sh-customer', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('till.customerScreen') });
    this.app.append(this.notices, this.hostBody, this.custHost, this.live, ...Object.values(this.modals).map((m) => m.dialog));
    deps.root.append(this.app);
    this.view = this.cfg.address ? 'till' : 'setup';
    this.lastUnit = this.unit();
    this.cart = emptyCart(this.lastUnit);
    this.padTab = this.tillItems().length ? 'items' : 'keys';
    // 0.7: full screen items, when this device used it last.
    if (this.padTab === 'items' && deps.store.loadUi().fullItems) this.fullItems = true;
    this.wasOnline = this.online();
    if (this.view === 'till') this.restoreSession();
    this.render();
    // The back gesture (or button) while the customer screen shows returns to the till; the sale stays.
    window.addEventListener('popstate', () => {
      if (this.selfBack > 0) {
        this.selfBack--;
        return;
      }
      if (this.custPushed) {
        this.custPushed = false;
        if (this.customer) this.showCustomer(false);
      } else if (this.fullPushed) {
        this.fullPushed = false;
        if (this.fullItems && this.view === 'till') this.setFullItems(false, true);
      }
    });
    if (this.fullItems) this.pushFull();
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
    void this.refreshRate(true);
    if (isStandalone() && this.cfg.address) this.care.maybeAskPersist();
    // 0.7: a customer display window on a second screen of this computer asks for the current state.
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.displayCh = new BroadcastChannel(DISPLAY_CHANNEL);
        this.displayCh.onmessage = (e: MessageEvent) => {
          if ((e.data as { hello?: number } | null)?.hello) {
            this.displayKey = '';
            this.postDisplay();
          }
        };
      } catch {
        this.displayCh = null;
      }
    }
  }

  /* ---------- the customer display window (0.7) ---------- */

  /** The shop's thank-you line for the customer (the receipt's last line, unless it only says thank you). */
  thanksLine(): string {
    const f = this.cfg.receiptFooter.trim();
    return f && f !== DEFAULT_FOOTER ? f : '';
  }
  /** What the customer display window shows now. */
  displaySnapshot(): DisplaySnapshot {
    const snap: DisplaySnapshot = { v: 1, kind: 'idle', shop: this.cfg.shopName, line: this.cfg.receiptLine, logo: this.logo, theme: this.theme(), lines: [], total: '', doge: '', link: '', step: 0, note: '', thanks: this.thanksLine() };
    const a = this.activeSale();
    if (a && a.status !== 'cancelled') {
      snap.total = this.amountText(a);
      if (a.status === 'paid' || a.status === 'marked') snap.kind = 'paid';
      else if (a.status === 'expired') snap.kind = 'expired';
      else {
        const st = saleState(a);
        snap.kind = 'pay';
        snap.link = this.paymentLink(a);
        const due = dueKoinu(a);
        snap.doge = groupThousands(formatScaled(due, 8).split('.')[0] ?? '0') + '.' + (formatScaled(due, 8).split('.')[1] ?? '');
        snap.step = st.kind === 'waiting' ? 0 : 1;
        if (due !== BigInt(a.koinu)) snap.note = t('till.stillToPayOf') + this.amountText(a);
        else if (st.kind === 'overpaid') snap.note = t('till.paymentReceivedMoreThan');
      }
      return snap;
    }
    const unit = this.unit();
    if (this.pending) {
      snap.kind = 'tip';
      snap.lines = this.pending.lines.map((l) => ({ n: (l.name === 'Amount' ? t('till.amount2') : l.name) + (l.opts?.length ? ' · ' + optsText(l.opts) : ''), q: l.qty, t: moneyText(BigInt(l.unit) * BigInt(l.qty), this.pending?.currency ?? unit) }));
      const pt = totalsOf(this.pending.subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }, 0n, this.pending.discount);
      if (pt.discount > 0n) snap.lines.push({ n: t('till.discount'), q: 1, t: '−' + moneyText(pt.discount, this.pending.currency) });
      if (pt.tax > 0n && !pt.taxIncluded) snap.lines.push({ n: t('till.tax'), q: 1, t: moneyText(pt.tax, this.pending.currency) });
      snap.total = moneyText(pt.total, this.pending.currency);
      return snap;
    }
    if (this.cart.lines.length || this.entryMinor() !== null) {
      snap.kind = 'cart';
      snap.lines = this.cart.lines.map((l) => ({ n: l.name + (l.opts?.length ? ' · ' + optsText(l.opts) : ''), q: l.qty, t: moneyText(lineTotal(l), unit) }));
      const m = this.entryMinor();
      if (m !== null) snap.lines.push({ n: t('till.amount2'), q: 1, t: moneyText(m, unit) });
      const tot = this.draftTotals();
      if (tot.discount > 0n) snap.lines.push({ n: t('till.discount'), q: 1, t: '−' + moneyText(tot.discount, unit) });
      if (tot.tax > 0n && !tot.taxIncluded) snap.lines.push({ n: t('till.tax'), q: 1, t: moneyText(tot.tax, unit) });
      snap.total = moneyText(tot.total, unit);
    }
    return snap;
  }
  /** Sends the state to a display window, when it changed. */
  postDisplay(): void {
    if (!this.displayCh) return;
    const snap = this.displaySnapshot();
    const key = JSON.stringify(snap);
    if (key === this.displayKey) return;
    this.displayKey = key;
    try {
      this.displayCh.postMessage(snap);
    } catch {
      /* closed */
    }
  }
  /** Opens the customer display window (a second screen of this computer). */
  openDisplay(): void {
    window.open('./?display', 'dogejs-shop-display', 'popup,width=1024,height=700');
    window.setTimeout(() => {
      this.displayKey = '';
      this.postDisplay();
    }, 800);
  }

  destroy(): void {
    clearInterval(this.timer);
    clearInterval(this.rateTimer);
    this.demo?.timers.forEach((tv) => clearTimeout(tv));
    this.wake.set(false);
  }

  /* ---------- state helpers ---------- */

  allSales(): Sale[] {
    return this.demo ? this.demoSales : this.sales;
  }
  /** Replaces the in-memory sales; only the sales that are new or changed (not the same object) are written. */
  setSales(list: Sale[]): void {
    if (this.demo) this.demoSales = list;
    else {
      const before = new Set(this.sales);
      const changed = list.filter((x) => !before.has(x));
      this.sales = list;
      this.deps.store.putSales(changed, list);
    }
    this.updateNotices();
  }
  /** Writes a sale that is not in memory (an older day shown on Today). */
  putOldSale(s: Sale): void {
    for (const [d, list] of this.dayCache) this.dayCache.set(d, list.map((x) => (x.id === s.id ? s : x)));
    if (!this.demo) this.deps.store.putSales([s]);
  }
  /** A sale by id: in memory, or in a day loaded from the database. */
  saleById(id: string): Sale | undefined {
    const m = this.allSales().find((x) => x.id === id);
    if (m) return m;
    for (const list of this.dayCache.values()) {
      const s = list.find((x) => x.id === id);
      if (s) return s;
    }
    return undefined;
  }
  /** The person serving now (staff names on), or null. */
  serving(): Person | null {
    return personById(this.cfg.staff, this.servingId);
  }
  setServing(id: string): void {
    this.servingId = id;
    this.deps.store.patchUi({ serving: id });
    const b = document.getElementById('sh-serving');
    if (b) b.replaceWith(this.servingButton());
    this.announce(t('staff.nowServing', { name: this.serving()?.name ?? '' }));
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
  saveCategories(c: Category[]): void {
    this.categories = c;
    if (!this.demo) this.deps.store.saveCategories(c);
  }
  saveGroups(g: OptionGroup[]): void {
    this.groups = g;
    if (!this.demo) this.deps.store.saveGroups(g);
  }
  saveTabs(list: OpenTab[]): void {
    this.tabs = list;
    if (!this.demo) this.deps.store.saveTabs(list);
    if (!list.some((x) => x.id === this.cartTab)) this.setCartTab('');
    this.drawTabsButton();
  }
  setCartTab(id: string): void {
    this.cartTab = id;
    if (!this.demo) this.deps.store.patchUi({ cartTab: id || undefined });
  }
  /** Keeps (or with '' removes) an item's photo on this device. False when it could not be kept. */
  savePhoto(id: string, data: string): boolean {
    if (this.demo) return false;
    if (!this.deps.store.savePhoto(id, data)) return false;
    if (data) this.photos.set(id, data);
    else this.photos.delete(id);
    return true;
  }
  /** 0.8: stock counts and sold out, as the settings say. */
  stockRules(): StockRules {
    return { on: this.cfg.stock, low: this.cfg.stockLow, oversell: this.cfg.oversell };
  }
  announce(text: string): void {
    this.live.textContent = '';
    window.setTimeout(() => (this.live.textContent = text), 30);
  }
  /**
   * Runs `fn` when allowed: with staff roles on, a manager is serving (and gave their PIN) or a manager's PIN is
   * entered now; otherwise when no shop PIN is set or the right PIN is entered.
   */
  guard(reason: string, fn: () => void, opener?: Element | null): void {
    const st = this.cfg.staff;
    if (st.on && st.roles && !this.demo) {
      const ms = managers(st);
      if (ms.length && this.managerLock.isOpen((ms[0] as Person).pin)) return fn();
      askPin(this, t('staff.managerPinNeeded', { why: reason }), fn, opener ?? null, { hashes: ms.map((m) => m.pin as PinHash), lock: this.managerLock, title: t('staff.managerPin') });
      return;
    }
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
    const tv = this.theme();
    this.app.dataset.theme = tv;
    this.app.dataset.big = this.cfg.bigText ? '1' : '0';
    this.app.dataset.contrast = this.cfg.contrast ? '1' : '0';
    this.app.classList.toggle('is-left', this.cfg.leftHand);
    this.deps.onTheme?.(tv);
  }

  currentRate(): Rate | null {
    if (this.demo) return { priceE8: DEMO_RATE_E8, source: DEMO_RATE_SOURCE, manual: false };
    const c = this.cfg.currency;
    if (!isFiat(c)) return null;
    const m = this.cfg.manualRates[c];
    if (m) return { priceE8: m, source: t('till.setByHand2'), manual: true };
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
  /** Items for sale now (priced in the till's unit, not hidden). */
  tillItems(): QuickItem[] {
    const u = this.unit();
    return this.items.filter((i) => i.currency === u && !i.hidden);
  }

  /**
   * The exchange rate: at most once a minute while a sale is being built or charged, otherwise once every
   * RATE_IDLE_MS (a till left open all day asks about 140 times instead of 1,440); never while hidden or offline.
   * `force`: at start and when the connection comes back.
   */
  async refreshRate(force = false): Promise<void> {
    if (this.demo || !isFiat(this.cfg.currency) || document.hidden || !this.online()) return;
    const busy = this.cart.lines.length > 0 || this.entry !== '' || !!this.pending || this.view === 'setup' || this.view === 'start';
    const last = this.feed.get(this.cfg.currency)?.fetchedAt ?? 0;
    if (!force && !busy && this.now() - last < RATE_IDLE_MS) return;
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
      // The items priced in the shop's currency can be sold now (or not any more): draw them again.
      if (this.view === 'till' && !this.activeSale() && !this.pending) {
        if (this.tillItems().length && !this.fullItems) this.padTab = 'items';
        this.renderPad();
      }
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
    if (!url) return { on: false, why: this.cfg.network === 'testnet' ? t('till.noServerForThe') : t('till.turnedOffInSettings') };
    if (!this.online()) return { on: false, why: 'offline' };
    if (this.server.state === 'paused' && this.pausedUntil > this.now()) return { on: false, why: t('till.theFreeServiceS') + hhmm(this.pausedUntil) };
    if (this.server.state === 'bad') return { on: false, why: this.server.message || t('till.theServerIsNot') };
    if (this.usesFree()) {
      const p = this.plan();
      const at = this.ledger.fitsAt(1, p.hourCap ?? 80, p.dayCap ?? 800, this.now());
      if (at > this.now() + 60_000) return { on: false, why: t('till.theFreeServiceS2') + (Number.isFinite(at) ? ' until ' + hhmm(at) : '') };
      try {
        const b = this.publicSource().budget().blockcypher;
        if (b.nextAt > this.now() + 2000) return { on: false, why: t('till.theFreeServiceS') + hhmm(b.nextAt) };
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
    const tv = this.now();
    const ups = this.allSales().filter((s) => isOpen(s) && !s.txid && tv >= expiresAt(s)).map((s) => ({ saleId: s.id, event: { type: 'expire' } as SaleEvent }));
    if (ups.length) this.applyUpdates(ups);
  }

  /** A new version is waiting (service worker): applied at the next idle moment, never during a sale. */
  updateReady: (() => void) | null = null;
  private idleSince = 0;
  private idle(): boolean {
    return !this.activeSale() && !this.pending && !this.customer && this.cart.lines.length === 0 && this.entry === '' && !document.querySelector('dialog[open]') && this.view !== 'catalogue' && !this.editItems;
  }
  private maybeUpdate(): void {
    if (!this.updateReady) return;
    if (!this.idle()) {
      this.idleSince = 0;
      return;
    }
    if (!this.idleSince) this.idleSince = this.now();
    if (this.now() - this.idleSince < UPDATE_IDLE_MS) return;
    const go = this.updateReady;
    this.updateReady = null;
    this.saveSession();
    go();
  }
  /** Past midnight: today's numbers start again, and days older than the window leave memory. */
  private rollover(): void {
    const day = startOfDay(this.now());
    if (day === this.memDay) return;
    const wasToday = this.todayDay === this.memDay;
    this.memDay = day;
    if (!this.demo && this.deps.store.mode === 'idb') {
      const from = windowStart(this.now());
      const keep = this.sales.filter((s) => s.createdAt >= from || s.status === 'waiting' || s.status === 'expired');
      if (keep.length !== this.sales.length) this.sales = keep;
    }
    this.dayCache.clear();
    if (wasToday) this.todayDay = day;
    if (this.view === 'today' && wasToday) this.render();
    else if (this.view === 'till' && !this.activeSale() && !this.pending) this.renderSide();
  }

  private async tick(): Promise<void> {
    this.expireLocal();
    this.autoNewTick();
    this.rollover();
    this.maybeUpdate();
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

  /**
   * After Paid (or Marked paid) the till starts a fresh sale by itself after `autoNewSec` seconds, so the next
   * customer can be served at once. The countdown pauses while a dialog (a receipt, Settings) is open; "Stay"
   * stops it. The last sale's receipt stays one tap away on the till.
   */
  private autoNewTick(): void {
    if (!this.autoAt) return;
    const a = this.activeSale();
    if (!a || (a.status !== 'paid' && a.status !== 'marked') || this.view !== 'till') {
      this.autoAt = 0;
      return;
    }
    const tv = this.now();
    if (document.querySelector('dialog[open]')) {
      this.autoAt = Math.max(this.autoAt, tv + 3000);
      this.drawAutoNew();
      return;
    }
    if (tv >= this.autoAt) {
      this.autoAt = 0;
      this.newSale(true);
      this.announce(t('till.readyForTheNext'));
      return;
    }
    this.drawAutoNew();
  }
  private startAutoNew(): void {
    const sec = this.cfg.autoNewSec;
    this.autoAt = sec > 0 ? this.now() + sec * 1000 : 0;
  }
  /** "Next sale in 6 s · Stay" on the staff side and the customer screen. */
  private drawAutoNew(): void {
    const left = this.autoAt ? Math.max(1, Math.ceil((this.autoAt - this.now()) / 1000)) : 0;
    for (const n of Array.from(document.querySelectorAll<HTMLElement>('.sh-autonew'))) {
      n.hidden = !left;
      const tv = n.querySelector('.sh-autonew-t');
      if (tv) tv.textContent = t('till.nextSaleInS', { left });
    }
  }
  autoNewNode(cust = false): HTMLElement {
    const n = el('p', { class: 'sh-autonew' + (cust ? ' is-c' : ''), hidden: !this.autoAt }, el('span', { class: 'sh-autonew-t', 'aria-hidden': 'true' }));
    if (!cust) n.append(' ', el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-autonew-stay', onclick: () => { this.autoAt = 0; this.drawAutoNew(); this.announce(t('till.theTillStaysOn')); } }, t('till.stayOnThisSale')));
    window.setTimeout(() => this.drawAutoNew(), 0);
    return n;
  }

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
    if (!this.online()) return this.announce(t('till.offlineCheckingResumesWhen'));
    if (at > this.now()) {
      const wait = at - this.now();
      this.flashState(wait > 60_000 ? t('till.checkedEnoughForNow', { amount: hhmm(at) }) : t('till.checkedAMomentAgo'));
      return;
    }
    this.lastManualAt = this.now();
    this.pausedUntil = 0;
    this.flashState(t('till.checking'));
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
    const by = this.serving()?.name;
    const step = (cur: Sale, ev: SaleEvent): Sale => {
      const next = transition(cur, ev);
      if (next === cur) return cur;
      // Each change is added to the sale's history; nothing earlier is rewritten.
      const kind = ev.type === 'seen' ? (next.status === 'paid' ? 'paid' : 'seen') : ev.type === 'refundStart' ? 'refund-start' : ev.type === 'refundState' ? 'refund-' + (ev.state === 'dropped' ? 'drop' : ev.state) : ev.type;
      const rf = ev.type === 'refundStart' ? ev.entry : ev.type === 'refundState' ? next.refunds?.find((x) => x.id === ev.id) : undefined;
      const note = ev.type === 'refund' ? ev.note.trim().slice(0, 200) : ev.type === 'seen' ? ev.txid.slice(0, 16) : rf ? moneyText(BigInt(rf.amount), next.currency) + (ev.type === 'refundState' && ev.txid ? ' · ' + ev.txid.slice(0, 16) : '') : undefined;
      return logged(next, { at: this.now(), ev: kind, ...(by && (ev.type === 'mark' || ev.type === 'cancel' || ev.type === 'refund' || ev.type === 'refundStart' || ev.type === 'refundState') ? { by } : {}), ...(note ? { note } : {}) });
    };
    const inMemory = new Set(this.allSales().map((x) => x.id));
    for (const u of updates) {
      if (inMemory.has(u.saleId)) continue;
      const old = this.saleById(u.saleId);
      if (old) {
        const next = step(old, u.event);
        if (next !== old) this.putOldSale(next);
      }
    }
    const next = this.allSales().map((s) => {
      let cur = s;
      for (const u of updates) if (u.saleId === s.id) cur = step(cur, u.event);
      if (cur !== s) changed = true;
      return cur;
    });
    if (!changed) return;
    const wasActive = this.activeSale();
    const before = new Map(this.allSales().map((x) => [x.id, x.status]));
    this.setSales(next);
    // 0.8: a cancelled sale gives its stock back, and a tab it was charged from comes back.
    for (const s of next) {
      if (s.status !== 'cancelled' || before.get(s.id) === 'cancelled' || before.get(s.id) === undefined) continue;
      if (!this.demo) {
        const back = applyStock(this.items, s.lines ?? [], 1, this.now());
        if (back !== this.items) this.saveItems(back);
      }
      if (this.chargedTab?.saleId === s.id) {
        const tb = this.chargedTab.tab;
        this.chargedTab = null;
        if (!this.tabs.some((x) => x.id === tb.id)) this.saveTabs([...this.tabs, tb]);
        this.toast(t('tabs.backOpen', { name: tb.name }));
      }
    }
    if (next.some((x) => x.id === this.chargedTab?.saleId && (x.status === 'paid' || x.status === 'marked'))) this.chargedTab = null;
    // A payment found by the checks (not one marked by hand): the optional chime and a short buzz.
    if (next.some((x) => x.status === 'paid' && before.get(x.id) !== 'paid')) this.paidFeedback();
    const now = this.activeSale();
    if (now && wasActive && (now.status === 'paid' || now.status === 'marked') && wasActive.status !== now.status) this.startAutoNew();
    if (now && wasActive && (now.status !== wasActive.status || saleState(now).label !== saleState(wasActive).label)) {
      const st = saleState(now);
      this.announce(st.kind === 'paid' ? t('till.paid2', { amount: this.amountText(now) }) : st.text);
    }
    this.refreshSale();
  }

  private paidFeedback(): void {
    if (this.cfg.chime) (this.deps.chime ?? chime)();
    if (this.cfg.buzz) (this.deps.vibrate ?? vibrate)([120, 60, 120]);
    // A good moment to ask the browser to keep the data: the shop is in real use.
    if (!this.demo) this.care.maybeAskPersist();
  }

  /* ---------- the sale in progress survives a reload ---------- */

  saveSession(): void {
    if (this.demo || this.view === 'setup') return;
    this.deps.store.saveSession({
      activeId: this.activeId,
      entry: this.entry,
      note: this.note,
      cart: { currency: this.cart.currency, lines: this.cart.lines.map((l) => ({ key: l.key, ...(l.itemId ? { itemId: l.itemId } : {}), ...(l.ref ? { ref: l.ref } : {}), ...(l.opts?.length ? { opts: l.opts } : {}), name: l.name, unit: l.unit.toString(), qty: l.qty })) },
      pending: this.pending ? { currency: this.pending.currency, lines: this.pending.lines, subtotal: this.pending.subtotal.toString(), note: this.pending.note, ...(this.pending.discount ? { discount: discountJson(this.pending.discount) } : {}) } : null,
      ...(this.discount ? { discount: discountJson(this.discount) } : {}),
      at: this.now(),
    });
  }
  private restoreSession(): void {
    const ss = this.deps.store.loadSession(this.now());
    if (!ss) return;
    const u = this.unit();
    if (ss.cart.currency === u) this.cart = { currency: u, lines: ss.cart.lines.map((l): CartLine => ({ key: l.key, ...(l.itemId ? { itemId: l.itemId } : {}), ...(typeof l.ref === 'string' && l.ref.length <= 90 ? { ref: l.ref } : {}), ...(isOpts(l.opts) && l.opts.length ? { opts: l.opts } : {}), name: l.name, unit: BigInt(l.unit), qty: l.qty })) };
    if (!this.cart.lines.length || !this.tabs.some((x) => x.id === this.cartTab)) this.cartTab = '';
    if (ss.cart.currency === u || ss.entry === '') this.entry = ss.entry;
    this.note = ss.note.slice(0, 120);
    if (ss.cart.currency === u) this.discount = discountFrom(ss.discount);
    const a = ss.activeId ? this.sales.find((x) => x.id === ss.activeId) : undefined;
    if (a && a.status !== 'cancelled') this.activeId = a.id;
    else if (ss.pending && ss.pending.currency === u) this.pending = { currency: u, lines: ss.pending.lines, subtotal: BigInt(ss.pending.subtotal), note: ss.pending.note, discount: discountFrom(ss.pending.discount) };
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
      this.announce(t('till.backOnline'));
      this.lastCheckAt = 0;
      void this.refreshRate(true);
    } else this.announce(t('till.offlineTheTillStill'));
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
    else if (this.view === 'catalogue') renderCatalogue(this);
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
    if (this.demo) return;
    const st = this.deps.store;
    if (st.full) this.notices.append(el('p', { class: 'ap-notice is-warn', id: 'sh-store-note' }, t('care.storageFull'), ' ', el('button', { type: 'button', class: 'ap-textbtn', onclick: () => this.backupNow() }, t('care.backUpNow'))));
    else if (!st.ok) this.notices.append(el('p', { class: 'ap-notice is-warn', id: 'sh-store-note' }, t('till.thisBrowserIsNot')));
    for (const n of this.care?.notices() ?? []) this.notices.append(n);
  }

  /* --- top bar --- */

  bar(): HTMLElement {
    const left = el('div', { class: 'sh-brand' }, el('img', { class: 'sh-logo', src: 'icons/icon-192.png', alt: '', width: '28', height: '28' }), el('span', { class: 'sh-shop', title: this.cfg.shopName || t('till.shop') }, this.cfg.shopName || t('till.shop')));
    const pills = el('div', { class: 'sh-pills', id: 'sh-pills' });
    const right = el('div', { class: 'sh-bar-btns' });
    if (this.cfg.staff.on && !this.demo && this.view !== 'setup') right.append(this.servingButton());
    const inst = this.installer.kind();
    if (inst && !this.deps.store.loadUi().installHidden) right.append(el('button', { type: 'button', class: 'sh-iconbtn sh-install', id: 'sh-install', 'aria-label': t('till.installShop'), onclick: (e) => this.install(e.currentTarget as Element) }, icon('install'), el('span', { class: 'sh-lbl' }, t('till.installShop'))));
    if (this.cfg.tabs && this.view === 'till') right.append(this.tabsButton());
    if (this.view === 'today') {
      left.prepend(el('button', { type: 'button', class: 'sh-iconbtn sh-back', id: 'sh-back', 'aria-label': t('till.backToTheTill'), onclick: () => { this.view = 'till'; this.render(); } }, icon('back'), el('span', {}, t('till.till'))));
    } else {
      right.append(el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-sales', onclick: () => { this.view = 'today'; this.todayDay = startOfDay(this.now()); this.render(); } }, icon('today'), el('span', { class: 'sh-lbl' }, t('till.today'))));
    }
    right.append(el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-settings-btn', 'aria-label': t('till.settings'), onclick: (e) => this.openSettings(e.currentTarget as Element) }, icon('settings'), el('span', { class: 'sh-lbl' }, t('till.settings'))));
    if (this.demo) right.append(el('button', { type: 'button', class: 'sh-iconbtn', id: 'sh-demo-exit', onclick: () => this.stopDemo() }, t('till.exitDemo')));
    const bar = el('header', { class: 'sh-bar' }, left, pills, right);
    window.setTimeout(() => this.updateStatus(), 0);
    return bar;
  }

  /** 0.8: "Tabs" with the number of open tabs (Tables and tabs on). */
  tabsButton(): HTMLElement {
    const n = this.tabs.length;
    return el('button', { type: 'button', class: 'sh-iconbtn sh-tabsbtn' + (n ? ' has-tabs' : ''), id: 'sh-tabs', 'aria-label': n ? t('tabs.buttonN', { n }) : t('tabs.title'), onclick: (e) => openTabs(this, e.currentTarget as Element) }, icon('tabs'), el('span', { class: 'sh-lbl' }, t('tabs.title')), n ? el('span', { class: 'sh-badge', id: 'sh-tabs-n', 'aria-hidden': 'true' }, String(n)) : null);
  }
  drawTabsButton(): void {
    for (const b of Array.from(document.querySelectorAll('#sh-tabs'))) b.replaceWith(this.tabsButton());
    const f = document.getElementById('sh-fulltabs');
    if (f) this.updateFullBar();
  }

  /** "Who is serving?": the name of the person at the till; a tap switches. */
  servingButton(): HTMLElement {
    const p = this.serving();
    return el('button', { type: 'button', class: 'sh-iconbtn sh-serving' + (p ? '' : ' is-none'), id: 'sh-serving', 'aria-label': p ? t('staff.servingSwitch', { name: p.name }) : t('staff.whoIsServing'), onclick: (e) => openServing(this, e.currentTarget as Element) }, icon('person'), el('span', { class: 'sh-lbl sh-serving-n' }, p ? p.name : t('staff.whoIsServing')));
  }

  /** The pills in the bar: Demo, Offline, and the payment-check state. */
  updateStatus(): void {
    const pills = document.getElementById('sh-pills');
    if (pills) {
      clear(pills);
      if (this.demo) {
        pills.append(el('span', { class: 'ap-demo sh-demo-pill' }, t('till.demo')));
        // Narrow screens: the Demo pill itself is the way out (there is no room for an Exit demo button).
        pills.append(el('button', { type: 'button', class: 'sh-demo-x', id: 'sh-demo-x', 'aria-label': t('till.exitDemo'), onclick: () => this.stopDemo() }, el('span', { class: 'ap-demo' }, t('till.demo2'))));
      }
      if (!this.online()) pills.append(el('span', { class: 'sh-pill is-off', id: 'sh-offline' }, t('till.offline')));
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
    if (this.demo) return [t('till.simulatedChecks'), 'is-ok', t('till.paymentsAreSimulatedIn')];
    if (!this.serverUrl()) return [t('till.youConfirmPayments'), '', t('till.noAutomaticCheckingCheck')];
    if (this.server.state === 'paused') return [t('till.checksPaused'), 'is-paused', this.server.message];
    if (this.server.state === 'bad') return [t('till.checksPaused'), 'is-paused', this.server.message];
    return [this.usesFree() ? t('till.freeService') : t('till.server'), this.server.state === 'ok' ? 'is-ok' : '', this.usesFree() ? t('till.paymentsAreCheckedWith4') : t('till.paymentsAreCheckedWith3')];
  }

  /** The sentence under the QR: the sale's state, or why it cannot be checked. */
  stateLine(s: Sale): string {
    const st = saleState(s);
    if (st.kind !== 'waiting' && st.kind !== 'expired') return st.text;
    if (this.demo) return st.text;
    if (!this.online()) return t('till.offlineCheckYourWallet');
    if (!this.serverUrl()) return st.kind === 'expired' ? st.text : t('till.checkYourWalletThen');
    if (this.server.state === 'paused' || this.server.state === 'bad') return this.server.message;
    return st.text;
  }

  /* --- first run --- */

  private renderSetup(): void {
    // iPhone/iPad in a Safari tab: install first (the Home Screen app keeps its own data).
    const lead = installFirst(this, () => this.render());
    if (lead) {
      this.hostBody.append(el('div', { class: 'sh-setup', id: 'sh-setup' }, lead, restoreBlock(this)));
      return;
    }
    let addr = '';
    let cur: Currency = this.cfg.currency;
    const intro = t('till.paymentsGoStraightTo');
    const state = el('p', { class: 'sh-help', id: 'sh-addr-state', role: 'status', 'aria-live': 'polite' }, intro);
    const input = el('input', { type: 'text', id: 'sh-addr', class: 'sh-big', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'D…', 'aria-describedby': 'sh-addr-state' });
    const name = el('input', { type: 'text', id: 'sh-name', autocomplete: 'organization', maxlength: '60', placeholder: t('till.cornerCafe') });
    const go = el('button', { type: 'button', class: 'sh-charge', id: 'sh-start', disabled: true }, t('till.openTheTill'));
    const chips = el('div', { class: 'sh-chips', role: 'radiogroup', 'aria-label': t('till.currency') });
    const cs: Currency[] = [...FIAT_CURRENCIES, 'DOGE'];
    const paint = () => {
      for (const b of Array.from(chips.children)) {
        const on = (b as HTMLElement).dataset.cur === cur;
        b.setAttribute('aria-checked', String(on));
        b.setAttribute('tabindex', on ? '0' : '-1');
      }
    };
    for (const c of cs) {
      chips.append(el('button', { type: 'button', role: 'radio', class: 'sh-chip', 'data-cur': c, 'aria-checked': String(c === cur), tabindex: c === cur ? '0' : '-1', onclick: () => { cur = c; paint(); } }, c === 'DOGE' ? t('till.dogeOnly') : `${CURRENCY_SYMBOL[c as FiatCurrency]} ${c}`));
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
        setState(t('till.thatLooksLikeA'), 'bad');
        return;
      }
      if (!v) return setState(intro, '');
      const net = addressNetwork(v);
      if (!net) return setState(addressHint(v), 'bad');
      addr = v;
      go.disabled = false;
      setState(t('till.validAddressOnThe', { netLabel: netLabel(net) }), 'ok');
    });
    const finish = () => {
      if (!addr) return;
      this.cfg = { ...this.cfg, address: addr, network: addressNetwork(addr) ?? 'mainnet', currency: cur, shopName: name.value.trim().slice(0, 60) };
      this.saveConfig();
      this.lastUnit = this.unit();
      this.cart = emptyCart(this.lastUnit);
      // Next: "Add your first items" (skippable), unless items exist already (a restored or older till).
      this.view = this.items.length ? 'till' : 'start';
      this.render();
      void this.refreshRate();
      this.care.maybeAskPersist();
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
        isStandalone() ? restoreBlock(this) : null,
        el('img', { class: 'sh-setup-coin', src: 'icons/icon-192.png', alt: '', width: '56', height: '56' }),
        el('h1', { class: 'sh-h' }, t('till.takeDogecoinAtYour')),
        el('p', { class: 'sh-sub' }, t('till.setUpOnceEverything')),
        el('label', { for: 'sh-addr' }, t('till.yourDogecoinAddress')),
        input,
        state,
        el('p', { class: 'sh-label', id: 'sh-cur-l' }, t('till.pricesIn')),
        chips,
        el('label', { for: 'sh-name' }, t('till.shopName'), el('span', { class: 'sh-opt' }, t('till.optional'))),
        name,
        el('div', { class: 'sh-setup-go' }, go),
        el('p', { class: 'sh-setup-alt' }, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-demo-in', onclick: () => this.startDemo() }, t('till.tryTheDemo')), ' ', el('span', {}, t('till.noAddressNeededTest'))),
        isStandalone() ? null : restoreBlock(this),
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
      el('div', { class: 'sh-installcard-t' }, el('b', {}, t('till.putShopOnYour')), el('span', {}, t('till.itOpensFullScreen'))),
      el('button', { type: 'button', class: 'sh-btn primary sh-installcard-go', id, onclick: (e) => this.install(e.currentTarget as Element) }, t('till.installShop')),
    );
  }

  /* --- after setup: "Add your first items" --- */

  private renderStart(): void {
    // 0.7: "What do you sell?" One tap puts a ready catalogue on the till (sample items, removable in one tap).
    const cards = el('div', { class: 'sh-kinds', id: 'sh-kinds', role: 'list' });
    for (const k of SHOP_KINDS) {
      cards.append(
        el(
          'button',
          { type: 'button', class: 'sh-kind', 'data-kind': k, role: 'listitem', onclick: () => this.useStarter(k) },
          el('b', { class: 'sh-kind-t' }, kindLabel(k)),
          el('span', { class: 'sh-kind-p' }, starterPreview(k, 3).join(', ') + '…'),
          el('small', { class: 'sh-kind-n' }, t('start.items', { n: starterSize(k) })),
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
        el('p', { class: 'sh-eyebrow' }, t('till.step2Of2')),
        el('h1', { class: 'sh-h' }, t('start.title')),
        el('p', { class: 'sh-sub' }, t('start.sub')),
        this.items.length ? mine : null,
        this.items.length ? null : cards,
        el('div', { class: 'u-row sh-start-own' }, el('button', { type: 'button', class: 'sh-btn', id: 'sh-start-add', onclick: (e) => openItemSheet(this, null, e.currentTarget as Element) }, t('till.addYourOwnItem'))),
        el('div', { class: 'sh-setup-go' }, el('button', { type: 'button', class: this.items.length ? 'sh-charge' : 'sh-btn sh-start-skip', id: 'sh-start-done', onclick: done }, this.items.length ? t('till.openTheTill') : t('start.none'))),
        el('p', { class: 'sh-setup-alt' }, t('till.youCanAlsoType')),
      ),
    );
  }

  /** Puts a starter catalogue on the till (marked as samples) and opens the till on the items. */
  useStarter(kind: ShopKind): void {
    const st = starterCatalogue(kind, this.cfg.currency, Date.now().toString(36));
    this.saveCategories([...this.categories, ...st.categories]);
    this.saveItems([...this.items, ...st.items].slice(0, MAX_ITEMS));
    this.view = 'till';
    this.padTab = 'items';
    this.itemTab = '';
    this.render();
    this.announce(t('start.added', { n: st.items.length }));
  }

  /** "Remove sample items": the starter's items (not the ones the owner changed) go, with Undo. */
  removeSamples(): void {
    const before = { items: this.items, categories: this.categories };
    const r = withoutSamples(this.items, this.categories);
    if (!r.removed) return;
    this.saveItems(r.items);
    this.saveCategories(r.categories);
    this.clearSale(false);
    this.afterItems();
    this.undoable(t('start.removed', { n: r.removed }), () => {
      this.saveCategories(before.categories);
      this.saveItems(before.items);
      this.afterItems();
    });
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
    lastBar: HTMLElement;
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
    fullBar: HTMLElement;
  } | null = null;

  private renderTill(): void {
    const amount = el('div', { class: 'sh-amount', id: 'sh-amount' });
    const amountLabel = el('span', { class: 'sh-amount-l', id: 'sh-amount-l' });
    const conv = el('div', { class: 'sh-conv', id: 'sh-conv' });
    const cartChip = el('button', { type: 'button', class: 'sh-cartchip', id: 'sh-cartchip', hidden: true, onclick: (e) => this.openCartSheet(e.currentTarget as Element) });
    const lastBar = el('div', { class: 'sh-lastbar', id: 'sh-lastbar', hidden: true });
    const display = el('div', { class: 'sh-display', role: 'group', 'aria-label': t('till.amount2') }, el('div', { class: 'sh-display-top' }, amountLabel, cartChip), amount, conv, lastBar);
    const help = el('p', { class: 'sh-help sh-padhelp', id: 'sh-help', role: 'status', 'aria-live': 'polite' });
    const rateLine = el('p', { class: 'sh-rate', id: 'sh-rate' });
    const checkLine = el('p', { class: 'sh-checkline', id: 'sh-checkline' });
    const charge = el('button', { type: 'button', class: 'sh-charge', id: 'sh-charge', disabled: true, onclick: () => this.charge() }, t('till.charge'));
    const add = el('button', { type: 'button', class: 'sh-btn sh-addbtn', id: 'sh-add', hidden: true, onclick: () => this.addEntry() }, t('till.add'));

    const tabs = el('div', { class: 'sh-tabs', role: 'tablist', 'aria-label': t('till.enterTheSale') });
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
    tabs.append(mkTab('keys', t('till.keypad')), mkTab('items', t('till.items3')));
    const pad = el('div', { class: 'sh-padbody', id: 'sh-padbody', role: 'tabpanel' });
    const side = el('section', { class: 'sh-side', id: 'sh-side', 'aria-label': t('till.currentSale') });
    const chargebar = el('div', { class: 'sh-chargebar' }, help, checkLine, el('div', { class: 'sh-chargerow' }, add, charge), rateLine);
    const sale = el('section', { class: 'sh-salepane', id: 'sh-salepane', 'aria-label': t('till.sale'), hidden: true });
    const summary = el('section', { class: 'sh-salesum', id: 'sh-salesum', 'aria-label': t('till.thisSale'), hidden: true });
    const fullBar = el('div', { class: 'sh-fullbar', id: 'sh-fullbar', hidden: true });
    const till = el('div', { class: 'sh-till' + (this.fullItems ? ' is-full' : ''), id: 'sh-till' }, display, tabs, pad, side, chargebar, fullBar, summary, sale);
    this.hostBody.append(this.bar(), till);
    this.tillEls = { amount, amountLabel, conv, cartChip, lastBar, charge, add, rateLine, checkLine, help, side, pad, till, sale, summary, fullBar };
    this.ro?.observe(pad);
    this.renderPad();
    this.refreshSale();
  }

  renderPad(): void {
    const tv = this.tillEls;
    if (!tv) return;
    for (const id of ['keys', 'items'] as const) {
      const b = document.getElementById('sh-tab-' + id);
      b?.setAttribute('aria-selected', String(this.padTab === id));
      b?.setAttribute('tabindex', this.padTab === id ? '0' : '-1');
    }
    tv.pad.setAttribute('aria-labelledby', 'sh-tab-' + this.padTab);
    tv.till.classList.toggle('is-full', this.fullItems);
    clear(tv.pad);
    const cat = this.catalogue();
    const unit = this.unit();
    const sellable = this.tillItems();
    const tabs = this.editItems ? [] : tillTabs(cat, unit);
    if (!tabs.some((x) => x.id === this.itemTab)) this.itemTab = tabs[0]?.id ?? TAB_ALL;
    const query = this.itemQuery.trim();
    const items = this.editItems ? this.items : query ? searchItems(sellable, query) : tabs.length ? itemsOfTab(cat, unit, this.itemTab) : sellable;
    tv.pad.className = 'sh-padbody show-' + (this.fullItems ? 'items' : this.padTab) + (sellable.length || this.editItems ? ' has-items' : ' no-items');
    // Items (phones: under the Items tab; tall tablets: above the keypad; full screen: everything). Many items: smaller tiles.
    const dense = items.length > 12;
    const ib = el('div', { class: 'sh-itemsblock' + (this.editItems ? ' is-editing' : '') + (dense ? ' is-dense' : '') + (tabs.length ? ' has-cats' : '') });
    const guarded = (fn: (opener: Element) => void) => (e: Event) => {
      const o = e.currentTarget as Element;
      this.guard(t('till.enterTheStaffPin4'), () => fn(o), o);
    };
    const tools = el('div', { class: 'sh-items-tools' });
    if (!this.editItems && sellable.length > 0) {
      tools.append(el('button', { type: 'button', class: 'sh-btn sh-ibtn' + (this.searchOpen || query ? ' is-on' : ''), id: 'sh-item-search-btn', 'aria-label': t('cat.searchItems'), 'aria-pressed': String(this.searchOpen || !!query), onclick: () => { this.searchOpen = !(this.searchOpen || !!query); if (!this.searchOpen) this.itemQuery = ''; this.renderPad(); if (this.searchOpen) document.getElementById('sh-item-search')?.focus(); } }, icon('search')));
      tools.append(el('button', { type: 'button', class: 'sh-btn sh-ibtn sh-fullbtn' + (this.fullItems ? ' is-on' : ''), id: 'sh-full', 'aria-label': this.fullItems ? t('cat.exitFullScreen') : t('cat.fullScreenItems'), 'aria-pressed': String(this.fullItems), onclick: () => this.setFullItems(!this.fullItems) }, icon(this.fullItems ? 'shrink' : 'expand'), el('span', { class: 'sh-ibtn-l' }, this.fullItems ? t('cat.exitFull') : t('cat.fullScreen'))));
    }
    if (this.editItems) {
      tools.append(
        el('button', { type: 'button', class: 'sh-btn sh-items-cat', id: 'sh-items-catalogue', onclick: () => this.openCatalogue() }, t('cat.manageCatalogue')),
        el('button', { type: 'button', class: 'sh-btn primary sh-items-done', id: 'sh-items-done', onclick: () => { this.editItems = false; this.renderPad(); document.getElementById('sh-items-edit')?.focus({ preventScroll: true }); } }, t('till.done')),
      );
    } else if (this.items.length && !this.fullItems) {
      tools.append(el('button', { type: 'button', class: 'sh-btn sh-items-editbtn', id: 'sh-items-edit', onclick: guarded(() => { this.editItems = true; this.renderPad(); document.getElementById('sh-items-done')?.focus({ preventScroll: true }); }) }, t('till.editItems')));
    }
    const head = el('div', { class: 'sh-items-head' }, el('h2', { class: 'sh-eyebrow', id: 'sh-items-h' }, this.editItems ? t('till.editItems') : t('till.items3')), tools);
    ib.append(head);
    // 0.7: a starter catalogue is on the till: one tap takes its sample items away again.
    // Shown until the first sale; after that the button lives in Edit items.
    const samples = sampleCount(this.items);
    if (samples && this.editItems) tools.prepend(el('button', { type: 'button', class: 'sh-btn sh-sample-x', id: 'sh-samples-remove', onclick: () => this.removeSamples() }, t('start.removeSamples')));
    else if (samples && this.allSales().length === 0) {
      ib.append(el('p', { class: 'sh-sampleline', id: 'sh-samples' }, el('span', {}, t('start.sampleLine', { n: samples })), el('button', { type: 'button', class: 'sh-btn sh-sample-x', id: 'sh-samples-remove', onclick: guarded(() => this.removeSamples()) }, t('start.removeSamples'))));
    }
    if (this.searchOpen || query) {
      const s = el('input', { type: 'search', id: 'sh-item-search', class: 'sh-itemsearch', autocomplete: 'off', enterkeyhint: 'search', placeholder: t('cat.searchPlaceholder'), 'aria-label': t('cat.searchItems') });
      s.value = this.itemQuery;
      s.addEventListener('input', () => {
        this.itemQuery = s.value;
        this.drawItemGrid();
      });
      s.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const first = searchItems(this.tillItems(), this.itemQuery)[0];
          if (first) this.tapItem(first);
          e.preventDefault();
        } else if (e.key === 'Escape') {
          this.itemQuery = '';
          this.searchOpen = false;
          this.renderPad();
          e.stopPropagation();
        }
      });
      ib.append(s);
    }
    if (tabs.length && !query) {
      const bar = el('div', { class: 'sh-cattabs', role: 'tablist', 'aria-label': t('cat.categories'), id: 'sh-cattabs' });
      for (const tb of tabs) {
        const on = tb.id === this.itemTab;
        const b = el('button', { type: 'button', role: 'tab', class: 'sh-cattab' + (tb.colour ? ' c-' + tb.colour : '') + (tb.id === TAB_FAV ? ' is-fav' : ''), 'data-tab': tb.id, 'aria-selected': String(on), tabindex: on ? '0' : '-1', 'aria-controls': 'sh-itemgrid', onclick: () => { this.itemTab = tb.id; this.renderPad(); document.querySelector<HTMLElement>(`[data-tab="${tb.id}"]`)?.focus({ preventScroll: true }); } }, tb.id === TAB_FAV ? el('span', { class: 'sh-star', 'aria-hidden': 'true' }, '★') : null, tb.label);
        b.addEventListener('keydown', (e) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          const i = tabs.findIndex((x) => x.id === this.itemTab);
          this.itemTab = (tabs[(i + d + tabs.length) % tabs.length] as Tab).id;
          this.renderPad();
          document.querySelector<HTMLElement>(`[data-tab="${this.itemTab}"]`)?.focus({ preventScroll: true });
        });
        bar.append(b);
      }
      ib.append(bar);
      window.setTimeout(() => bar.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }), 0);
    }
    const grid = el('div', { class: 'sh-items', id: 'sh-itemgrid', role: tabs.length && !query ? 'tabpanel' : 'group', 'aria-labelledby': 'sh-items-h' });
    ib.append(grid);
    this.itemGrid = grid;
    this.drawItemGrid(items);
    const note = el('p', { class: 'sh-items-empty', id: 'sh-items-note' });
    ib.append(note);
    if (!this.editItems && sellable.length === 0) {
      note.id = 'sh-items-empty';
      note.textContent = this.items.length > 0 ? t('till.yourItemsArePriced', { unit }) : t('till.noItemsYetAdd');
    } else if (this.editItems) note.textContent = t('drag.editHelp');
    else if (!dense) {
      note.className = 'sh-items-empty is-tip';
      note.textContent = t('till.tipPressAndHold');
    } else note.remove();
    // Keypad
    const keys = el('div', { class: 'sh-keys' });
    const mk = (label: string | Node, key: string, aria?: string) =>
      el('button', { type: 'button', class: 'sh-key' + (key === 'back' ? ' is-aux' : ''), 'data-key': key, 'aria-label': aria ?? (typeof label === 'string' ? label : key), onclick: () => this.key(key) }, label);
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9']) keys.append(mk(k, k));
    keys.append(mk('.', '.', t('till.decimalPoint')), mk('0', '0'), mk(icon('del'), 'back', t('till.delete')));
    tv.pad.append(ib, el('div', { class: 'sh-keysblock' }, keys));
    this.updateFullBar();
    this.layoutKeys();
  }

  private itemGrid: HTMLElement | null = null;
  /** The item tiles of the current tab or search (redrawn alone while typing a search). */
  drawItemGrid(list?: QuickItem[]): void {
    const grid = this.itemGrid;
    if (!grid) return;
    const query = this.itemQuery.trim();
    const items = list ?? (query ? searchItems(this.tillItems(), query) : itemsOfTab(this.catalogue(), this.unit(), tillTabs(this.catalogue(), this.unit()).length ? this.itemTab : TAB_ALL));
    clear(grid);
    const full = this.fullItems && !this.editItems;
    const nodes: HTMLElement[] = [];
    const guarded = (fn: (opener: Element) => void) => (e: Event) => {
      const o = e.currentTarget as Element;
      this.guard(t('till.enterTheStaffPin4'), () => fn(o), o);
    };
    // "+ Add item" leads while the catalogue is small; later it lives in Edit items and the catalogue.
    if (this.editItems || (this.items.length < 6 && !query)) {
      const isFull = this.items.length >= MAX_ITEMS;
      nodes.push(el('button', { type: 'button', class: 'sh-item sh-additem', id: 'sh-item-add', disabled: isFull, onclick: guarded((o) => openItemSheet(this, null, o)) }, el('span', { class: 'sh-additem-plus', 'aria-hidden': 'true' }, '+'), el('span', { class: 'sh-item-n' }, isFull ? t('cat.catalogueFull', { n: MAX_ITEMS }) : t('till.addItem'))));
    }
    if (query && items.length === 0) nodes.push(el('p', { class: 'sh-items-empty sh-nohits', id: 'sh-item-nohits' }, t('cat.noItemsMatch', { q: query })));
    items.forEach((it) => nodes.push(this.tile(it)));
    if (this.editItems) {
      // 0.8: drag a tile by its grip to reorder (touch, pen, mouse); the grip also moves it with the arrow keys.
      dragSort({ container: grid, items: '.sh-item-wrap', handle: '.sh-item-grip', onDrop: (from, to) => {
        const it = this.items[from];
        if (!it) return;
        this.saveItems(reorderItem(this.items, it.id, to));
        this.renderPad();
        this.announce(t('drag.moved', { name: it.name, n: to + 1, of: this.items.length }));
      } });
    }
    if (full) {
      // Full screen: the tiles go into pages sized to the screen (layoutFull, after the grid is on the page).
      const key = this.itemTab + '|' + query;
      if (key !== this.fullTabKey) this.fullPage = 0;
      this.fullTabKey = key;
      this.fullNodes = nodes;
      this.fullKey = '';
      grid.classList.add('sh-pager');
      this.layoutFull();
    } else {
      grid.classList.remove('sh-pager');
      this.fullNodes = [];
      grid.append(...nodes);
    }
  }

  /** One item tile (Edit mode: with its grip for reordering). 0.8: photo, sold out, a few left. */
  tile(it: QuickItem): HTMLElement {
    const n = this.qtyInCart(it.id);
    const other = it.currency !== this.unit();
    const cat = it.category ? this.categories.find((c) => c.id === it.category) : undefined;
    const colour = it.colour || cat?.colour || '';
    const st = tileStock(it, this.now(), this.stockRules());
    const photo = this.photos.get(it.id);
    // The tile says "Sold out" (short, never covers the name); its label for screen readers says "today".
    const stockText = st.kind === 'out' ? t('stock.soldOut') : st.kind === 'low' ? t('stock.left', { n: st.left }) : '';
    const stockSay = st.kind === 'out' && st.label === 'today' ? t('stock.soldOutToday') : stockText;
    const tile = el(
      'button',
      {
        type: 'button',
        class: 'sh-item' + (colour ? ' c-' + colour : '') + (other ? ' is-other' : '') + (it.hidden ? ' is-hidden' : '') + (photo ? ' has-photo' : '') + (st.kind === 'out' ? ' is-out' : st.kind === 'low' ? ' is-low' : ''),
        'data-item': it.id,
        'aria-label': this.editItems ? t('till.edit', { name: it.name, amount: this.priceText(it) }) + (stockSay ? ', ' + stockSay : '') : this.tileLabel(it, n) + (stockSay ? ', ' + stockSay : ''),
        ...(st.kind === 'out' && !this.editItems ? { 'aria-disabled': 'true' } : {}),
        onclick: (e: Event) => (this.editItems ? openItemSheet(this, it, e.currentTarget as Element) : this.tapItem(it, e.currentTarget as Element)),
      },
      photo ? el('img', { class: 'sh-item-img', src: photo, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) : null,
      el('span', { class: 'sh-item-n' }, it.name),
      el('span', { class: 'sh-item-p' }, this.priceText(it), it.hidden && this.editItems ? el('small', { class: 'sh-item-flag' }, ' · ' + t('cat.hidden')) : null),
      stockText ? el('span', { class: 'sh-item-stock', 'aria-hidden': 'true' }, stockText) : null,
      it.favourite && this.editItems ? el('span', { class: 'sh-item-fav', 'aria-hidden': 'true' }, '★') : null,
      n && !this.editItems ? el('span', { class: 'sh-item-q', 'aria-hidden': 'true' }, String(n)) : null,
      this.editItems ? el('span', { class: 'sh-item-pen', 'aria-hidden': 'true' }, '✎') : null,
    );
    if (!this.editItems) {
      longPress(tile, () => this.guard(t('till.enterTheStaffPin4'), () => openItemSheet(this, it, tile), tile));
      return tile;
    }
    const grip = el('button', { type: 'button', class: 'sh-item-grip', 'data-grip': it.id, 'aria-label': t('drag.handle', { name: it.name }), 'aria-describedby': 'sh-items-note' }, icon('grip', 'sh-gripic'));
    grip.addEventListener('keydown', (e) => {
      const d = keyMove(e);
      if (!d) return;
      e.preventDefault();
      const i = this.items.findIndex((x) => x.id === it.id);
      const to = d === 'start' ? 0 : d === 'end' ? this.items.length - 1 : i + d;
      if (to < 0 || to >= this.items.length || to === i) return;
      this.saveItems(reorderItem(this.items, it.id, to));
      this.renderPad();
      this.announce(t('drag.moved', { name: it.name, n: to + 1, of: this.items.length }));
      this.tillEls?.pad.querySelector<HTMLElement>(`[data-grip="${it.id}"]`)?.focus({ preventScroll: true });
    });
    return el('div', { class: 'sh-item-wrap' }, tile, grip);
  }

  /** Full screen tiles: what is drawn, the page shown, and the layout it was drawn for. */
  private fullNodes: HTMLElement[] = [];
  /** Barcode scanners (they type like a keyboard). */
  readonly scanner = new ScanReader();
  fullPage = 0;
  private fullTabKey = '';
  private fullKey = '';
  private fullPages = 1;
  /** Puts the full-screen tiles into pages that fill the grid (again when the size changes). */
  layoutFull(): void {
    const grid = this.itemGrid;
    if (!grid || !this.fullItems || this.editItems || !grid.classList.contains('sh-pager')) return;
    const r = grid.getBoundingClientRect();
    // jsdom and hidden grids measure 0: a sensible tablet size instead.
    // Measured as if the page dots were not there (they take NAV_H when there is more than one page).
    const navEl = grid.nextElementSibling as HTMLElement | null;
    const navShown = !!navEl && navEl.classList.contains('sh-pagenav') && !navEl.hidden;
    const w = r.width > 40 ? r.width - 10 : 800;
    const h = r.height > 40 ? r.height - 14 + (navShown ? NAV_H : 0) : 560;
    const n = this.fullNodes.length;
    let L = fullLayout(w, h, n, this.cfg.bigText);
    if (L.pages > 1) L = fullLayout(w, h - NAV_H, n, this.cfg.bigText);
    const key = [L.cols, L.rows, L.tileH, n, Math.round(w), Math.round(h)].join('x');
    if (key === this.fullKey) return;
    this.fullKey = key;
    this.fullPages = L.pages;
    this.fullPage = Math.min(this.fullPage, L.pages - 1);
    grid.style.setProperty('--fc', String(L.cols));
    grid.style.setProperty('--fh', L.tileH + 'px');
    clear(grid);
    for (let p = 0; p < L.pages; p++) {
      grid.append(el('div', { class: 'sh-page', 'data-page': String(p), ...(L.pages > 1 ? { role: 'group', 'aria-label': t('full.pageOf', { p: p + 1, n: L.pages }) } : {}) }, ...this.fullNodes.slice(p * L.per, (p + 1) * L.per)));
    }
    grid.scrollLeft = this.fullPage * grid.clientWidth;
    if (!grid.dataset.pagerOn) {
      grid.dataset.pagerOn = '1';
      let raf = 0;
      grid.addEventListener('scroll', () => {
        if (raf) return;
        raf = window.requestAnimationFrame?.(() => {
          raf = 0;
          const pg = pageAt(grid.scrollLeft, grid.clientWidth, this.fullPages);
          if (pg !== this.fullPage) {
            this.fullPage = pg;
            this.drawPageNav();
          }
        }) ?? 0;
      }, { passive: true });
    }
    this.drawPageNav();
  }
  /** Dots and arrows under the full-screen tiles when there is more than one page. */
  private drawPageNav(): void {
    const grid = this.itemGrid;
    if (!grid) return;
    let nav = grid.nextElementSibling as HTMLElement | null;
    if (!nav || !nav.classList.contains('sh-pagenav')) {
      nav = el('div', { class: 'sh-pagenav', id: 'sh-pagenav' });
      grid.after(nav);
    }
    clear(nav);
    nav.hidden = this.fullPages < 2;
    if (this.fullPages < 2) return;
    const go = (p: number) => {
      this.fullPage = Math.max(0, Math.min(this.fullPages - 1, p));
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (typeof grid.scrollTo === 'function') grid.scrollTo({ left: this.fullPage * grid.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
      else grid.scrollLeft = this.fullPage * grid.clientWidth;
      this.drawPageNav();
    };
    const dots = el('span', { class: 'sh-dots', 'aria-hidden': 'true' });
    for (let p = 0; p < this.fullPages; p++) dots.append(el('i', { class: p === this.fullPage ? 'on' : '' }));
    nav.append(
      el('button', { type: 'button', class: 'sh-pagebtn', id: 'sh-page-prev', 'aria-label': t('full.prevPage'), disabled: this.fullPage === 0, onclick: () => go(this.fullPage - 1) }, '‹'),
      dots,
      el('span', { class: 'ap-offscreen', 'aria-live': 'polite' }, t('full.pageOf', { p: this.fullPage + 1, n: this.fullPages })),
      el('button', { type: 'button', class: 'sh-pagebtn', id: 'sh-page-next', 'aria-label': t('full.nextPage'), disabled: this.fullPage >= this.fullPages - 1, onclick: () => go(this.fullPage + 1) }, '›'),
    );
  }

  /** "$3.50", "from $3.00" (sizes), "Ask price" (open price). */
  priceText(it: QuickItem): string {
    if (it.askPrice) return t('cat.askPrice');
    if (it.variants?.length) {
      let lo = BigInt((it.variants[0] as Variant).price);
      for (const v of it.variants) if (BigInt(v.price) < lo) lo = BigInt(v.price);
      return t('cat.fromPrice', { amount: moneyText(lo, it.currency) });
    }
    return moneyText(BigInt(it.price), it.currency);
  }
  private tileLabel(it: QuickItem, n: number): string {
    const base = it.name + ', ' + this.priceText(it);
    return n ? t('cat.tileInSale', { item: base, n }) : base;
  }
  /** How many of an item are in the sale (all its sizes together). */
  qtyInCart(id: string): number {
    let n = 0;
    for (const l of this.cart.lines) if (l.itemId === id || l.itemId?.startsWith(id + ':')) n += l.qty;
    return n;
  }
  /** The catalogue as the till uses it. */
  catalogue(): Catalogue {
    return { categories: this.categories, items: this.items };
  }

  /** Full screen items: the whole screen is the item picker, with a slim bar (count, total, Charge). */
  setFullItems(on: boolean, fromBack = false): void {
    this.fullItems = on;
    this.fullReturn = false;
    if (on) this.padTab = 'items';
    // 0.7: the till remembers full screen on this device; the back gesture (Android) leaves it.
    this.deps.store.patchUi({ fullItems: on });
    if (on) this.pushFull();
    else if (this.fullPushed && !fromBack) {
      this.fullPushed = false;
      this.selfBack++;
      try {
        history.back();
      } catch {
        this.selfBack--;
      }
    } else if (fromBack) this.fullPushed = false;
    this.renderPad();
    this.updateTill();
    this.announce(on ? t('cat.fullScreenOn') : t('cat.fullScreenOff'));
    const f = document.getElementById('sh-full');
    f?.focus({ preventScroll: true });
    window.requestAnimationFrame?.(() => this.layoutKeys());
  }
  private pushFull(): void {
    if (this.fullPushed) return;
    try {
      history.pushState({ shopFull: 1 }, '');
      this.fullPushed = true;
    } catch {
      /* no history (sandboxed frame) */
    }
  }
  /** The slim bar under the full-screen items. */
  updateFullBar(): void {
    const tv = this.tillEls;
    if (!tv) return;
    const bar = tv.fullBar;
    bar.hidden = !this.fullItems;
    if (!this.fullItems) return;
    const n = itemCount(this.cart);
    const tot = this.draftTotals();
    const unit = this.unit();
    const busy = !!this.activeSale() || !!this.pending;
    clear(bar);
    // The lines of the sale, newest first: "−" takes one off (the last one removes the line, with Undo).
    const strip = el('ul', { class: 'sh-fstrip', id: 'sh-fstrip', 'aria-label': t('till.itemsInThisSale') });
    for (const l of this.cart.lines.slice().reverse()) {
      strip.append(
        el(
          'li',
          { class: 'sh-fchip' },
          el('button', { type: 'button', class: 'sh-fchip-minus', 'data-minus': l.key, 'aria-label': l.qty > 1 ? t('till.oneLess', { name: l.name }) : t('full.remove', { name: l.name }), disabled: busy, onclick: () => this.setLineQty(l.key, l.qty - 1) }, l.qty > 1 ? '−' : '×'),
          el('button', { type: 'button', class: 'sh-fchip-t', onclick: (e) => this.openCartSheet(e.currentTarget as Element) }, l.qty > 1 ? el('b', {}, l.qty + '× ') : null, l.name),
        ),
      );
    }
    const last = !this.cart.lines.length && !busy ? this.lastSale() : null;
    if (last && repeatCart(last.lines, last.currency, this.items, unit)) {
      strip.append(el('li', { class: 'sh-fchip' }, el('button', { type: 'button', class: 'sh-fchip-t sh-fchip-repeat', id: 'sh-full-repeat', 'aria-label': t('till.repeatTheLastSale'), onclick: () => this.repeatSale(last) }, t('full.repeat', { amount: this.amountText(last) }))));
    } else if (!this.cart.lines.length) strip.append(el('li', { class: 'sh-fstrip-empty' }, t('full.tapToAdd')));
    // 0.8: Tables and tabs on: Park (a sale on the till) or the open tabs, in the bar as well.
    const tabBtn = !this.cfg.tabs || busy ? null : this.cart.lines.length
      ? el('button', { type: 'button', class: 'sh-btn sh-fullbar-tabs', id: 'sh-fulltabs', onclick: (e) => openPark(this, e.currentTarget as Element) }, icon('park'), el('span', { class: 'sh-ibtn-l' }, t('tabs.park')))
      : el('button', { type: 'button', class: 'sh-btn sh-fullbar-tabs', id: 'sh-fulltabs', 'aria-label': this.tabs.length ? t('tabs.buttonN', { n: this.tabs.length }) : t('tabs.title'), onclick: (e) => openTabs(this, e.currentTarget as Element) }, icon('tabs'), el('span', { class: 'sh-ibtn-l' }, t('tabs.title')), this.tabs.length ? el('span', { class: 'sh-badge', 'aria-hidden': 'true' }, String(this.tabs.length)) : null);
    bar.append(
      ...(tabBtn ? [tabBtn] : []),
      el('button', { type: 'button', class: 'sh-btn sh-fullbar-cart', id: 'sh-fullbar-cart', disabled: n === 0, hidden: n === 0, 'aria-label': n ? t('till.currentSaleItemsShow', { n }) : t('cat.noItemsYet'), onclick: (e) => this.openCartSheet(e.currentTarget as Element) }, el('b', { id: 'sh-fullbar-n' }, n ? t('cat.itemCount', { n }) : t('cat.noItemsYet'))),
      strip,
      el('span', { class: 'sh-fullbar-total', id: 'sh-fullbar-total' }, moneyText(tot.total, unit)),
      el('button', { type: 'button', class: 'sh-charge sh-fullbar-charge', id: 'sh-fullbar-charge', disabled: tot.total <= 0n || busy, onclick: () => this.charge() }, tot.total > 0n ? t('till.charge2', { amount: moneyText(tot.total, unit) }) : t('till.charge')),
    );
  }

  /**
   * Sizes the keypad to the space it has: keys keep one shape (KEY_ASPECT wide to 1 high), equal gaps, at most
   * KEY_MAX px wide; the block is centred. Sets --kw, --kh and --kg on the till (the amount display uses them
   * to line up with the keypad). Runs after every redraw and on every resize or rotation.
   */
  layoutKeys(): void {
    const tv = this.tillEls;
    if (!tv) return;
    if (this.fullItems) this.layoutFull();
    const kb = tv.pad.querySelector<HTMLElement>('.sh-keysblock');
    if (!kb) return;
    const r = kb.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    const g = r.height < 260 ? 6 : r.width < 380 || r.height < 300 ? 8 : 10;
    let kw = Math.min((r.width - 2 * g) / 3, ((r.height - 3 * g) / 4) * KEY_ASPECT, KEY_MAX);
    kw = Math.max(36, Math.floor(kw));
    const kh = Math.floor(kw / KEY_ASPECT);
    const st = tv.till.style;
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
    if ((tgt && typeof tgt.closest === 'function' && tgt.closest('input, textarea, select, dialog[open]')) || document.querySelector('dialog[open]')) return;
    if (this.activeSale() || this.pending) return;
    // 0.7: a barcode scanner types the code fast and ends with Enter: the item with that code is added.
    const sc = this.scanner.feed(e.key, typeof performance !== 'undefined' ? performance.now() : Date.now(), this.entry);
    if (sc) {
      e.preventDefault();
      const it = itemByCode(this.tillItems(), sc.code);
      this.entry = sc.entryBefore;
      if (it) this.tapItem(it);
      else {
        this.updateTill();
        this.toast(t('scan.noItem', { code: sc.code }));
      }
      return;
    }
    if (/^[0-9]$/.test(e.key)) this.key(e.key);
    else if (e.key === '.' || e.key === ',') this.key('.');
    else if (e.key === 'Backspace') this.key('back');
    else if (e.key === 'Escape' && this.fullItems && !this.entry) this.setFullItems(false);
    else if (e.key === 'Escape' && this.entry) {
      this.entry = '';
      this.updateTill();
    } else if (e.key === 'Enter' && !(tgt && typeof tgt.closest === 'function' && tgt.closest('button'))) this.charge();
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
    this.cart = addCustom(this.cart, m, t('till.amount2'));
    this.entry = '';
    this.updateTill();
  }
  tapItem(it: QuickItem, opener?: Element | null, variant?: Variant, price?: bigint, picks?: OptionPick[]): void {
    if (this.activeSale() || this.pending) return;
    // 0.8: sold out today: grey tile, not added (press and hold to change it).
    if (soldOutToday(it, this.now())) return this.toast(t('stock.isSoldOut', { name: it.name }));
    const groups = it.askPrice ? [] : groupsOf(it, this.groups);
    if (groups.length && picks === undefined) return openChooser(this, it, opener ?? null, variant);
    if (it.variants?.length && !variant) return openVariantSheet(this, it, opener ?? null);
    if (it.askPrice && price === undefined) return openAskPrice(this, it, opener ?? null);
    const chk = canAdd(it, variant, this.cart.lines, this.now(), this.stockRules());
    if (!chk.ok) return this.toast(chk.why === 'none' || chk.why === 'soldout' ? t('stock.noneLeft', { name: it.name }) : t('stock.onlyLeft', { name: it.name, n: chk.left }));
    if (this.cart.lines.length === 0) void this.refreshRate();
    this.ensureCartUnit();
    if (this.entry) this.addEntry();
    if (price !== undefined) {
      if (price <= 0n) return;
      this.cart = addCustom(this.cart, price, it.name);
      const last = this.cart.lines[this.cart.lines.length - 1];
      if (last) this.cart = { ...this.cart, lines: this.cart.lines.map((l) => (l === last ? { ...l, itemId: it.id + ':' + l.key, ref: it.id } : l)) };
    } else this.cart = addItem(this.cart, it, variant, picks ?? []);
    this.updateTill();
    this.updateBadges();
    const btn = this.tillEls?.pad.querySelector<HTMLElement>(`[data-item="${it.id}"]`);
    btn?.focus({ preventScroll: true });
    const name = (variant ? it.name + ' (' + variant.name + ')' : it.name) + (picks?.length ? ', ' + optsText(picks) : '');
    this.announce(chk.left !== undefined && chk.left <= this.cfg.stockLow ? t('stock.addedLeft', { name, n: Math.max(0, chk.left) }) : t('till.added', { name }));
  }
  /** The catalogue item (and size) a cart or sale line came from, by its ref. */
  itemOfRef(ref: string | undefined): { it: QuickItem; v?: Variant } | null {
    if (!ref) return null;
    const [id, vid] = ref.split(':');
    const it = this.items.find((x) => x.id === id);
    if (!it) return null;
    const v = vid ? it.variants?.find((x) => x.id === vid) : undefined;
    return v ? { it, v } : { it };
  }
  setLineQty(key: string, qty: number): void {
    const was = this.cart;
    const line = was.lines.find((l) => l.key === key);
    // 0.8: one more is checked against the stock count like a tap on the tile.
    if (line && qty > line.qty) {
      const src = this.itemOfRef(line.ref);
      if (src) {
        const chk = canAdd(src.it, src.v, was.lines, this.now(), this.stockRules());
        if (!chk.ok) return this.toast(chk.why === 'none' || chk.why === 'soldout' ? t('stock.noneLeft', { name: src.it.name }) : t('stock.onlyLeft', { name: src.it.name, n: chk.left }));
      }
    }
    if (line && qty <= 0) {
      this.undoable(t('undo.removed', { name: line.name }), () => {
        if (this.activeSale() || this.pending) return;
        if (this.cart.lines.some((l) => l.key === key)) return;
        const i = was.lines.indexOf(line);
        const lines = this.cart.lines.slice();
        lines.splice(Math.min(i, lines.length), 0, line);
        this.cart = { ...this.cart, lines };
        this.updateTill();
        this.updateBadges();
      });
    }
    this.cart = setQty(this.cart, key, qty);
    this.updateTill();
    this.updateBadges();
  }
  /** The quantity badges on the item tiles, updated in place (no redraw of the grid: taps stay quick). */
  updateBadges(): void {
    const pad = this.tillEls?.pad;
    if (!pad || this.editItems) return;
    for (const tile of Array.from(pad.querySelectorAll<HTMLElement>('[data-item]'))) {
      const it = this.items.find((x) => x.id === tile.dataset.item);
      if (!it) continue;
      const n = this.qtyInCart(it.id);
      let q = tile.querySelector<HTMLElement>('.sh-item-q');
      if (n && !q) {
        q = el('span', { class: 'sh-item-q', 'aria-hidden': 'true' });
        tile.append(q);
      }
      if (q) {
        if (n) q.textContent = String(n);
        else q.remove();
      }
      tile.setAttribute('aria-label', this.tileLabel(it, n));
    }
  }
  private toastTimer = 0;
  /** A short message at the bottom of the screen with an optional action (Undo), gone after `ms`. */
  toast(text: string, action?: { label: string; run: () => void }, ms = 6000): void {
    window.clearTimeout(this.toastTimer);
    this.app.querySelector('.sh-undo')?.remove();
    const box = el('div', { class: 'sh-undo', id: 'sh-undo', role: 'status' }, el('span', {}, text));
    if (action) {
      box.append(el('button', { type: 'button', class: 'sh-undo-btn', id: 'sh-undo-act', onclick: () => {
        box.remove();
        window.clearTimeout(this.toastTimer);
        action.run();
      } }, action.label));
    }
    this.app.append(box);
    this.toastTimer = window.setTimeout(() => box.remove(), ms);
  }
  /** "… · Undo" for a few seconds. */
  undoable(text: string, undo: () => void): void {
    this.toast(text, { label: t('undo.undo'), run: () => {
      undo();
      this.announce(t('undo.done'));
    } });
  }

  /* ---------- 0.8: tabs ---------- */

  /** The sale on the till before tax and discount (what a tab is worth). */
  cartTotal(): bigint {
    return subtotalOf(this.cart.lines);
  }
  /**
   * Parks the sale on the till under `name` (a tab). The sale it came from is updated; a name an open tab has
   * already (another round for Table 4) adds to that tab. The till is then free for the next customer.
   */
  parkCart(name: string, quiet = false): void {
    if (!this.cart.lines.length || this.activeSale() || this.pending) return;
    const now = this.now();
    const same = this.tabs.find((x) => x.name.toLowerCase() === name.trim().toLowerCase() && x.id !== this.cartTab && x.currency === this.cart.currency);
    let list: OpenTab[];
    if (same) {
      const mine: TabLine[] = park([], { name, currency: this.cart.currency, lines: this.cart.lines, note: '', now })[0]?.lines ?? [];
      list = this.tabs.filter((x) => x.id !== this.cartTab).map((x) => (x.id === same.id ? { ...x, lines: joinLines(x.lines, mine), updatedAt: now } : x));
    } else list = park(this.tabs, { ...(this.cartTab ? { id: this.cartTab } : {}), name, currency: this.cart.currency, lines: this.cart.lines, note: this.note, ...(this.serving() ? { staff: this.serving()?.name } : {}), now });
    if (list.length === this.tabs.length && !this.cartTab && !same) return this.toast(t('tabs.full'));
    this.saveTabs(list);
    this.setCartTab('');
    this.cart = emptyCart(this.unit());
    this.entry = '';
    this.note = '';
    this.discount = null;
    this.updateTill();
    this.renderPad();
    if (!quiet) this.toast(same ? t('tabs.addedTo', { name: same.name }) : t('tabs.parked', { name }));
  }
  /** A name for the sale on the till when it has to be parked by itself (its tab's, or "Sale 14:05"). */
  private autoParkName(): string {
    return this.tabs.find((x) => x.id === this.cartTab)?.name ?? uniqueName(this.tabs, t('tabs.saleAt', { time: hhmm(this.now()) }));
  }
  /** Brings a tab back to the till; the sale on the till (if any) is parked first, so nothing is lost. */
  openTab(id: string): void {
    if (this.activeSale() || this.pending) return this.toast(t('tabs.finishFirst'));
    const tab = this.tabs.find((x) => x.id === id);
    if (!tab || tab.id === this.cartTab) return;
    if (tab.currency !== this.unit()) return this.toast(t('tabs.otherUnit', { unit: tab.currency }));
    if (this.cart.lines.length) {
      const n = this.autoParkName();
      this.parkCart(n, true);
      this.toast(t('tabs.parkedFirst', { name: n }));
    }
    this.view = 'till';
    if (!this.tillEls) this.render();
    this.cart = { currency: tab.currency, lines: toCartLines(tab.lines) };
    this.entry = '';
    this.note = tab.note;
    this.setCartTab(tab.id);
    this.updateTill();
    this.renderPad();
    this.announce(t('tabs.opened', { name: tab.name }));
  }
  /** Split by items: these lines of a tab go on the till to be paid now; the rest stays on the tab. */
  payPart(tab: OpenTab, pay: TabLine[], rest: OpenTab[]): void {
    if (this.activeSale() || this.pending) return this.toast(t('tabs.finishFirst'));
    if (this.cart.lines.length) {
      const n = this.autoParkName();
      this.parkCart(n, true);
      this.toast(t('tabs.parkedFirst', { name: n }));
    }
    this.saveTabs(rest);
    this.cart = { currency: tab.currency, lines: toCartLines(pay) };
    this.entry = '';
    this.note = t('tabs.partOf', { name: tab.name });
    this.setCartTab('');
    this.updateTill();
    this.renderPad();
    this.tillEls?.charge.focus({ preventScroll: true });
  }

  /* ---------- 0.8: refunds ---------- */

  /** Whether the till can look on the chain for a refund (payments are checked and it is online). */
  canCheckRefunds(): boolean {
    return !this.demo && !!this.serverUrl() && this.online();
  }
  /** Looks once for the refund's payment to the customer's address: 'seen', 'none', or why it could not look. */
  async checkRefund(saleId: string, refundId: string): Promise<string> {
    const s = this.saleById(saleId);
    const e = s?.refunds?.find((x) => x.id === refundId);
    const url = this.serverUrl();
    if (!s || !e || !url) return t('refund.cannotCheck');
    try {
      const src = this.makeSourceFor(url, 10_000);
      const txs = await src.getAddressTransactions(e.to, { limit: 25 });
      if (this.usesFree()) this.ledger.record(1, this.now());
      const tx = findRefundTx(e, txs);
      if (!tx) return 'none';
      this.applyUpdates([{ saleId, event: { type: 'refundState', id: refundId, state: 'seen', at: this.now(), txid: tx.txid } }]);
      return 'seen';
    } catch (err) {
      return t('refund.checkFailed', { why: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Close the day: "Sold out today" ends for every item at once. */
  endSoldOut(): number {
    const n = this.items.filter((i) => soldOutToday(i, this.now())).length;
    const next = endSoldOut(this.items);
    if (next !== this.items) {
      this.saveItems(next);
      this.afterItems();
    }
    return n;
  }

  /** Starts a new cart with the lines of an earlier sale. */
  repeatSale(s: Sale): void {
    if (this.activeSale() || this.pending) return;
    const c = repeatCart(s.lines, s.currency, this.items, this.unit());
    if (!c) return;
    this.cart = c;
    this.entry = '';
    this.discount = null;
    this.updateTill();
    this.updateBadges();
    this.announce(t('till.lastSaleRepeated') + itemCount(c) + (itemCount(c) === 1 ? t('till.item') : t('till.items2')));
    this.tillEls?.charge.focus({ preventScroll: true });
  }
  /** The latest paid sale of today (for "Last sale · Receipt · Repeat"). */
  lastSale(): Sale | null {
    const day = startOfDay(this.now());
    const list = this.allSales();
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i] as Sale;
      if (s.createdAt < day) break;
      if ((s.status === 'paid' || s.status === 'marked') && !s.refund) return s;
    }
    return null;
  }
  setDiscount(d: Discount | null): void {
    this.discount = d;
    this.updateTill();
  }
  /** Empties the sale being built. `undo`: offer "Sale cleared · Undo" for a few seconds (0.7). */
  clearSale(undo = true): void {
    const before = { cart: this.cart, entry: this.entry, note: this.note, discount: this.discount };
    const tab = this.cartTab;
    if (undo && (before.cart.lines.length || before.entry)) {
      // A sale from a tab: the tab stays open (only the till is cleared).
      this.undoable(tab ? t('tabs.stillOpen') : t('undo.saleCleared'), () => {
        if (this.activeSale() || this.pending || this.cart.lines.length) return;
        Object.assign(this, before);
        if (tab && this.tabs.some((x) => x.id === tab)) this.setCartTab(tab);
        this.updateTill();
        this.updateBadges();
      });
    }
    if (tab) this.setCartTab('');
    this.cart = emptyCart(this.unit());
    this.entry = '';
    this.note = '';
    this.discount = null;
    this.updateTill();
    if (this.padTab === 'items') this.renderPad();
  }

  /** Lines of the cart plus what is typed (not yet added). */
  private draftLines(): { lines: SaleLine[]; subtotal: bigint } {
    const lines: SaleLine[] = this.cart.lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit.toString(), ...(l.ref ? { ref: l.ref } : {}), ...(l.opts?.length ? { opts: l.opts } : {}) }));
    const m = this.entryMinor();
    if (m !== null) lines.push({ name: 'Amount', qty: 1, unit: m.toString() });
    return { lines, subtotal: subtotalOf(lines.map((l) => ({ unit: BigInt(l.unit), qty: l.qty }))) };
  }
  private draftTotals(tip = 0n): CartTotals {
    const { subtotal } = this.draftLines();
    return totalsOf(subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }, tip, this.discount);
  }

  /** Updates the pad (amount, conversion, side pane, Charge). */
  updateTill(): void {
    const tv = this.tillEls;
    if (!tv) return;
    const unit = this.unit();
    const rate = this.currentRate();
    const fiat = isFiat(unit);
    const sym = fiat ? CURRENCY_SYMBOL[unit as FiatCurrency] : '';
    const lines = this.cart.lines.length;
    const typing = this.entry !== '';
    const totals = this.draftTotals();
    clear(tv.amount);
    let shown: string;
    if (typing || lines === 0) {
      const [w = '', f] = this.entry.split('.');
      shown = (w === '' ? '0' : groupThousands(w)) + (this.entry.includes('.') ? '.' + (f ?? '') : '');
      tv.amountLabel.textContent = lines ? t('till.addAnAmount') : t('till.amount2');
    } else {
      shown = fiat ? moneyText(totals.total, unit).slice(sym.length) : formatDogeText(totals.total);
      tv.amountLabel.textContent = t('till.saleTotal');
    }
    tv.amount.className = 'sh-amount' + (!typing && lines === 0 ? ' is-empty' : '') + (shown.length > 9 ? ' is-long' : '') + (shown.length > 13 ? ' is-xlong' : '');
    put(tv.amount, fiat ? el('span', { class: 'sh-sym' }, sym) : null, el('span', { class: 'sh-num' }, shown), fiat ? null : el('span', { class: 'sh-unit' }, 'DOGE'));
    tv.amount.setAttribute('aria-label', t('till.text', { textContent: tv.amountLabel.textContent, v: fiat ? sym : '', shown, v2: fiat ? '' : ' DOGE' }));
    const n = itemCount(this.cart);
    tv.cartChip.hidden = n === 0;
    tv.cartChip.textContent = n ? t('till.items', { n: n }) : '';
    tv.cartChip.setAttribute('aria-label', n ? t('till.currentSaleItemsShow', { n: n }) : '');
    this.drawLastBar(n === 0 && !typing);

    // Conversion, help and Charge
    let helpText = '';
    clear(tv.conv);
    const ready = totals.total > 0n;
    let ok = ready;
    if (ready) {
      const probe = createSale({ config: this.cfg, currency: unit, entry: '', totals, ...(rate && fiat ? { rate: { priceE8: rate.priceE8, source: rate.source } } : {}), ...(this.demo ? {} : { bufferBp: this.cfg.bufferBp }), note: '', existing: [], now: this.now() });
      if (probe.ok) tv.conv.append(fiat ? el('span', {}, '≈ ', el('b', {}, formatDogeText(BigInt(probe.sale.baseKoinu))), ' DOGE') : el('span', {}, t('till.aFewKoinuAre')));
      else {
        helpText = probe.reason;
        ok = false;
      }
    } else if (fiat) tv.conv.append('≈ 0 DOGE');
    if (typing && this.entryMinor() === null && this.entry !== '0.' && !/^0\.?0?$/.test(this.entry)) helpText = helpText || t('till.enterAnAmount');
    tv.help.textContent = helpText;
    tv.help.className = 'sh-help sh-padhelp' + (helpText ? ' is-bad' : '');
    tv.charge.disabled = !ok || !!this.activeSale() || !!this.pending;
    clear(tv.charge);
    tv.charge.append(ok ? t('till.charge2', { amount: moneyText(totals.total, unit) }) : t('till.charge'));
    tv.add.hidden = !(typing && this.entryMinor() !== null);

    // Rate line
    clear(tv.rateLine);
    if (this.demo) tv.rateLine.append('Demo rate: 1 DOGE = $' + formatScaled(BigInt(DEMO_RATE_E8), 8, 2));
    else if (isFiat(this.cfg.currency) && rate) {
      const c = this.cfg.currency;
      const old = !rate.manual && rate.time !== undefined && this.now() - rate.time > RATE_OLD_MS;
      tv.rateLine.append(
        `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(rate.priceE8), 8, 2)}`,
        rate.manual ? t('till.setByHand') : ` · ${rate.source}${rate.time ? ' ' + hhmm(rate.time) : ''}`,
        this.cfg.bufferBp ? t('till.buffer', { v: this.cfg.bufferBp / 100 }) : '',
        old ? el('span', { class: 'sh-old' }, t('till.lastKnown')) : '',
      );
    } else if (isFiat(this.cfg.currency)) {
      tv.rateLine.append(
        el('span', { class: 'sh-old' }, t('till.noExchangeRateYet')),
        el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-setrate', onclick: (e) => this.openSettings(e.currentTarget as Element, 'sh-s-rate') }, t('till.setARate')),
      );
    }
    this.drawCheckLine();
    this.renderSide();
    this.updateFullBar();
    this.saveSession();
    this.postDisplay();
  }

  /** "Last sale $15.71 · Receipt · Repeat" on an empty till: the receipt one tap away after the till moved on. */
  private drawLastBar(show: boolean): void {
    const tv = this.tillEls;
    if (!tv) return;
    clear(tv.lastBar);
    const s = show ? this.lastSale() : null;
    tv.lastBar.hidden = !s;
    if (!s) return;
    const canRepeat = !!repeatCart(s.lines, s.currency, this.items, this.unit());
    tv.lastBar.append(
      el('span', { class: 'sh-lastbar-t' }, t('till.lastSale'), el('b', {}, this.amountText(s))),
      el('button', { type: 'button', class: 'sh-lastbtn', id: 'sh-last-receipt', onclick: (e) => openReceipt(this, s.id, e.currentTarget as Element) }, t('till.receipt')),
    );
    if (canRepeat) tv.lastBar.append(el('button', { type: 'button', class: 'sh-lastbtn', id: 'sh-last-repeat', 'aria-label': t('till.repeatTheLastSale'), onclick: () => this.repeatSale(s) }, t('till.repeat')));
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
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), t('till.demoPaymentsAreSimulated'));
      return;
    }
    const a = this.autoCheck();
    const change = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-check-change', onclick: (e) => this.openSettings(e.currentTarget as Element, 'sh-s-detect') }, t('till.change'));
    if (a.on) {
      n.className = 'sh-checkline is-on';
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), this.usesFree() ? t('till.paymentsAreCheckedWith2') : t('till.paymentsAreCheckedWith'), change);
    } else if (a.why === 'offline') {
      n.className = 'sh-checkline is-paused is-offline';
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), el('b', {}, t('till.offline')), t('till.salesAreSavedOn'));
    } else if (!this.serverUrl()) {
      // The owner chose no automatic checking: a plain line, nothing is wrong.
      n.className = 'sh-checkline is-manual';
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), t('till.manualLine'), change);
    } else {
      // 0.7: paused (the free allowance, or the server not answering): calm, and what staff do now.
      n.className = 'sh-checkline is-paused';
      n.title = a.why;
      n.append(el('span', { class: 'sh-dot', 'aria-hidden': 'true' }), el('b', {}, t('till.pausedTitle')), ' ', t('till.pausedDo'), el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-check-change', onclick: (e) => this.openSettings(e.currentTarget as Element, 'sh-s-checking') }, t('till.pausedWhy')));
    }
  }

  /** Right pane (tablet) / cart sheet (phone): the current sale, or today's summary. */
  renderSide(): void {
    const tv = this.tillEls;
    if (!tv) return;
    clear(tv.side);
    const has = this.cart.lines.length > 0 || this.entryMinor() !== null;
    tv.till.classList.toggle('has-cart', has);
    if (!has) {
      tv.side.append(this.todayCard());
      return;
    }
    tv.side.append(this.cartView('side'));
    if (this.modals.cart.dialog.open) {
      clear(this.modals.cart.body);
      this.modals.cart.body.append(this.cartView('sheet'));
    }
  }

  cartView(where: 'side' | 'sheet' | 'pending'): HTMLElement {
    const unit = this.cart.currency;
    const box = el('div', { class: 'sh-cart' });
    if (where === 'side') {
      const head = el('div', { class: 'sh-cart-head' }, el('h2', { class: 'sh-eyebrow' }, t('till.currentSale')));
      // 0.8: park the sale on a tab (Tables and tabs on).
      if (this.cfg.tabs && this.cart.lines.length) head.append(el('button', { type: 'button', class: 'sh-btn sh-parkbtn', id: 'sh-park', onclick: (e) => openPark(this, e.currentTarget as Element) }, icon('park'), this.cartTab ? t('tabs.update') : t('tabs.park')));
      head.append(el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-clear-sale', onclick: () => this.clearSale() }, t('till.clear')));
      box.append(head);
    }
    const tag = tabTag(this);
    if (tag) box.append(tag);
    const ul = el('ul', { class: 'sh-lines', 'aria-label': t('till.itemsInThisSale') });
    for (const l of this.cart.lines) {
      const minus = el('button', { type: 'button', class: 'sh-step', 'aria-label': t('till.oneLess', { name: l.name }), onclick: () => this.setLineQty(l.key, l.qty - 1) }, '−');
      const plus = el('button', { type: 'button', class: 'sh-step', 'aria-label': t('till.oneMore', { name: l.name }), onclick: () => this.setLineQty(l.key, l.qty + 1) }, '+');
      ul.append(
        el(
          'li',
          { class: 'sh-line' },
          el('span', { class: 'sh-line-n' }, el('b', {}, l.name), l.opts?.length ? el('span', { class: 'sh-line-o' }, optsText(l.opts)) : null, el('small', {}, l.qty > 1 ? `${l.qty} × ${moneyText(l.unit, unit)}` : moneyText(l.unit, unit))),
          el('span', { class: 'sh-qty', role: 'group', 'aria-label': t('till.quantityOf', { name: l.name }) }, minus, el('span', { class: 'sh-qty-n', 'aria-live': 'polite' }, String(l.qty)), plus),
          el('span', { class: 'sh-line-t' }, moneyText(lineTotal(l), unit)),
        ),
      );
    }
    const m = this.entryMinor();
    if (m !== null) ul.append(el('li', { class: 'sh-line is-typing' }, el('span', { class: 'sh-line-n' }, el('b', {}, t('till.amount2')), el('small', {}, t('till.beingTyped'))), el('span'), el('span', { class: 'sh-line-t' }, moneyText(m, unit))));
    box.append(ul);
    const tot = this.draftTotals();
    const rows = el('dl', { class: 'sh-sums' });
    const row = (k: string | Node, v: string, cls = '') => rows.append(el('div', { class: 'sh-sum' + cls }, el('dt', {}, k), el('dd', {}, v)));
    if (tot.tax > 0n || tot.discount > 0n) row(t('till.subtotal'), moneyText(tot.subtotal, unit));
    if (tot.discount > 0n && this.discount) {
      const dl = discountLabel(this.discount, unit);
      row(el('span', {}, t('till.discount') + (this.discount.kind === 'pct' ? ' ' + dl : '') + ' ', el('button', { type: 'button', class: 'sh-x', 'aria-label': t('till.removeTheDiscount'), onclick: () => this.setDiscount(null) }, '×')), '−' + moneyText(tot.discount, unit), ' is-disc');
    }
    if (tot.tax > 0n) row(tot.taxIncluded ? t('till.includesTax') : t('till.tax'), moneyText(tot.tax, unit));
    row(t('till.total'), moneyText(tot.total, unit), ' is-total');
    box.append(rows);
    const note = el('input', { type: 'text', class: 'sh-noteinput', id: where === 'side' ? 'sh-note' : 'sh-note-sheet', autocomplete: 'off', maxlength: '120', placeholder: t('till.noteOptionalSuchAs'), 'aria-label': t('till.noteForThisSale') });
    note.value = this.note;
    note.addEventListener('input', () => (this.note = note.value));
    const discBtn = el('button', { type: 'button', class: 'sh-btn sh-discbtn', id: where === 'side' ? 'sh-disc' : 'sh-disc-sheet', disabled: tot.subtotal <= 0n, onclick: (e) => {
      const o = e.currentTarget as Element;
      this.guard(t('till.enterTheStaffPin3'), () => openDiscount(this, o), o);
    } }, this.discount ? t('till.changeDiscount') : t('till.discount'));
    box.append(el('div', { class: 'sh-cart-tools' }, note, discBtn));
    return box;
  }

  private openCartSheet(opener: Element): void {
    const m = this.modals.cart;
    clear(m.body);
    clear(m.foot);
    m.body.append(this.cartView('sheet'));
    m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { this.clearSale(); m.close(); } }, t('till.clearSale')));
    if (this.cfg.tabs && this.cart.lines.length) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-park-sheet', onclick: () => { m.close(); openPark(this, opener); } }, this.cartTab ? t('tabs.update') : t('tabs.park')));
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, t('till.done')));
    m.open(opener);
  }

  private todayCard(): HTMLElement {
    const r = dayReport(this.allSales(), this.now());
    const card = el('div', { class: 'sh-today-card' }, el('h2', { class: 'sh-eyebrow' }, t('till.today')));
    const f = fiatText(r.fiat);
    const big = f || (r.count ? formatDogeText(r.koinu) + ' DOGE' : isFiat(this.cfg.currency) ? formatFiat(0n, this.cfg.currency) : '0 DOGE');
    card.append(el('p', { class: 'sh-bigtotal', id: 'sh-today-total' }, big), el('p', { class: 'sh-sub' }, t('till.sales', { n: r.count, v: f ? ' · ' + formatDogeText(r.koinu) + ' DOGE' : '' })));
    const recent = this.allSales().filter((s) => s.createdAt >= r.dayStart && s.status !== 'cancelled').slice(-4).reverse();
    if (recent.length) {
      const ul = el('ul', { class: 'sh-mini' });
      for (const s of recent) ul.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => openDetails(this, s.id, e.currentTarget as Element) }, ...this.rowContent(s))));
      card.append(ul, el('p', { class: 'sh-more' }, el('button', { type: 'button', class: 'ap-textbtn', onclick: () => { this.view = 'today'; this.todayDay = startOfDay(this.now()); this.render(); } }, t('till.allOfToday'))));
    } else if (!r.count) {
      // 0.8: a friendly empty state instead of "$0.00 · 0 sales" and a paragraph.
      clear(card);
      card.classList.add('is-empty');
      // The total stays for screen readers (and scripts that read it): $0.00.
      card.append(el('h2', { class: 'sh-eyebrow' }, t('till.today')), el('p', { class: 'ap-offscreen', id: 'sh-today-total' }, big), el('div', { class: 'sh-emptyday', id: 'sh-today-empty' }, icon('today', 'sh-emptyday-ic'), el('b', {}, t('till.noSalesYet')), el('p', { class: 'sh-sub' }, this.tillItems().length ? t('till.firstSaleHint') : t('till.typeAnAmountAnd'))));
    } else card.append(el('p', { class: 'sh-sub sh-empty' }, this.tillItems().length ? t('till.tapItemsOrType') : t('till.typeAnAmountAnd')));
    return card;
  }

  rowContent(s: Sale, withDate = false): Node[] {
    const main = isFiat(s.currency) && s.fiatMinor !== undefined ? formatFiat(BigInt(s.fiatMinor), s.currency) : formatDogeText(BigInt(s.koinu)) + ' DOGE';
    const what = s.lines && s.lines.length ? s.lines.map((l) => (l.qty > 1 ? `${l.qty} ${l.name}` : l.name)).join(', ') : '';
    const sub = [isFiat(s.currency) ? formatDogeText(BigInt(s.koinu)) + ' DOGE' : '', s.tab ?? '', what, s.note, s.staff ?? ''].filter(Boolean).join(' · ');
    const st = saleState(s);
    // 0.8: refunded in full or in part from the shop's wallet; a refund still to be paid.
    const rk = refundKind(s);
    const open = s.refunds?.some((r) => r.state === 'open');
    const chip = s.refund || rk === 'full' ? ['refunded', t('till.refunded')] : rk === 'part' ? ['refunded', t('refund.partRefunded')] : open ? ['underpaid', t('refund.stateOpen')] : [st.kind, st.label];
    return [
      el('span', { class: 'sh-row-time' }, withDate ? fmtShortDate(s.createdAt) + ' ' + hhmm(s.createdAt) : hhmm(s.createdAt)),
      el('span', { class: 'sh-row-main' }, el('b', {}, main), sub ? el('small', {}, sub) : null),
      el('span', { class: 'sh-status-chip is-' + chip[0] }, chip[1] as string),
    ];
  }

  /* --- the sale (staff side) --- */

  /** Redraws whatever shows the active sale: the sale pane and the customer screen. */
  refreshSale(): void {
    const tv = this.tillEls;
    let a = this.activeSale();
    if (a && a.status === 'cancelled') {
      this.activeId = null;
      a = null;
    }
    if (tv) {
      const busy = !!a || !!this.pending;
      tv.till.classList.toggle('has-sale', busy);
      tv.sale.hidden = !busy;
      for (const n of [tv.pad, tv.side]) n.toggleAttribute('inert', busy);
      clear(tv.sale);
      clear(tv.summary);
      tv.summary.hidden = !a;
      if (a) tv.summary.append(this.saleSummary(a));
      if (a) tv.sale.append(a.status === 'paid' || a.status === 'marked' ? this.paidPanel(a) : this.qrPanel(a));
      else if (this.pending) tv.sale.append(this.pendingPanel());
      this.updateTill();
      this.updateStatus();
      if (busy) tv.sale.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    }
    this.renderCustomer();
    this.wake.set(this.wantsWake());
  }

  /** The left pane during a sale on wide screens: what is being paid for. */
  private saleSummary(s: Sale): HTMLElement {
    const c = s.currency;
    const box = el('div', { class: 'sh-sumbox' }, el('h2', { class: 'sh-eyebrow' }, t('till.thisSale')));
    const ul = el('ul', { class: 'sh-lines' });
    for (const l of s.lines ?? []) ul.append(el('li', { class: 'sh-line is-ro' }, el('span', { class: 'sh-line-n' }, el('b', {}, l.name), l.opts?.length ? el('span', { class: 'sh-line-o' }, optsText(l.opts)) : null, el('small', {}, l.qty > 1 ? `${l.qty} × ${moneyText(BigInt(l.unit), c)}` : moneyText(BigInt(l.unit), c))), el('span', { class: 'sh-line-t' }, moneyText(BigInt(l.unit) * BigInt(l.qty), c))));
    if (ul.childNodes.length) box.append(ul);
    const rows = el('dl', { class: 'sh-sums' });
    const row = (k: string, v: string, cls = '') => rows.append(el('div', { class: 'sh-sum' + cls }, el('dt', {}, k), el('dd', {}, v)));
    if (s.subtotal !== undefined && (s.tax || s.tip || s.discount)) row(t('till.subtotal'), moneyText(BigInt(s.subtotal), c));
    if (s.discount) row(t('till.discount') + (s.discountLabel?.endsWith('%') ? ' ' + s.discountLabel : ''), '−' + moneyText(BigInt(s.discount), c));
    if (s.tax) row(s.taxIncluded ? t('till.includesTax') : t('till.tax'), moneyText(BigInt(s.tax), c));
    if (s.tip) row(t('till.tip'), moneyText(BigInt(s.tip), c));
    row(t('till.total'), this.amountText(s), ' is-total');
    box.append(rows);
    if (s.note) box.append(el('p', { class: 'sh-sub' }, t('till.note') + s.note));
    box.append(el('p', { class: 'sh-sub sh-sumhint' }, s.status === 'waiting' || s.status === 'expired' ? t('till.theKeypadComesBack') : t('till.tapNewSaleFor')));
    return box;
  }

  doge8(s: Sale): HTMLElement {
    const text = formatScaled(BigInt(s.koinu), 8);
    const n = tagDigits(s.tag);
    const [w = '', f = ''] = text.split('.');
    return el('span', { class: 'sh-dogeexact' }, groupThousands(w) + '.' + f.slice(0, f.length - n), el('mark', { title: t('till.theseLastDigitsIdentify') }, f.slice(f.length - n)));
  }

  private amountBlock(s: Sale, cls = ''): HTMLElement[] {
    const due = dueKoinu(s);
    if (due !== BigInt(s.koinu) && s.status !== 'paid' && s.status !== 'marked') {
      // Part paid: the big number is what is still missing, in DOGE (exactly what the QR code asks for).
      return [
        el('p', { class: 'sh-cust-main is-doge is-rest' + cls, id: cls ? undefined : 'sh-sale-amount' }, el('span', {}, formatDogeText(due, true).replace(/\.?0+$/, ''), ' DOGE')),
        el('p', { class: 'sh-cust-of' + cls }, t('till.stillToPayOf') + this.amountText(s)),
      ];
    }
    const fiat = isFiat(s.currency) && s.fiatMinor !== undefined;
    return [
      el('p', { class: 'sh-cust-main' + (fiat ? '' : ' is-doge') + cls, id: cls ? undefined : 'sh-sale-amount' }, fiat ? formatFiat(BigInt(s.fiatMinor as string), s.currency as FiatCurrency) : el('span', {}, this.doge8(s), ' DOGE')),
      fiat ? el('p', { class: 'sh-cust-doge' + cls }, this.doge8(s), ' DOGE') : el('span'),
    ];
  }
  paymentLink(s: Sale): string {
    return buildPaymentLink({ address: s.address, koinu: dueKoinu(s), ...(this.cfg.shopName ? { label: this.cfg.shopName } : {}) });
  }
  qrBox(s: Sale, cls: string): HTMLElement {
    const box = el('div', { class: cls + ' ap-qr' });
    box.innerHTML = qrSvg(this.paymentLink(s), t('till.qrCodeToPay') + this.amountText(s));
    return box;
  }

  private qrPanel(s: Sale): HTMLElement {
    const st = saleState(s);
    const manual = this.demo ? false : !this.autoCheck().on;
    const canCheck = !!this.serverUrl() && !this.demo && this.online();
    const cancelBtn = el('button', { type: 'button', class: 'sh-btn ghost', id: 'sh-cancel' }, t('till.cancelSale'));
    cancelBtn.addEventListener('click', () => {
      if (this.cancelArmed && this.now() - this.cancelArmed < 4000) {
        this.cancelArmed = 0;
        this.applyUpdates([{ saleId: s.id, event: { type: 'cancel', at: this.now() } }]);
        this.activeId = null;
        this.customer = false;
        this.refreshSale();
        this.announce(t('till.saleCancelled'));
        this.tillEls?.charge.focus({ preventScroll: true });
      } else {
        this.cancelArmed = this.now();
        cancelBtn.textContent = t('till.tapAgainToCancel');
        window.setTimeout(() => {
          this.cancelArmed = 0;
          if (cancelBtn.isConnected) cancelBtn.textContent = t('till.cancelSale');
        }, 4000);
      }
    });
    const mark = el('button', { type: 'button', class: 'sh-btn' + (manual || st.kind === 'expired' || st.kind === 'overpaid' ? ' primary' : ''), id: 'sh-mark', onclick: () => this.markPaid(s.id) }, st.kind === 'underpaid' || st.kind === 'overpaid' ? t('till.acceptAsPaid') : t('till.markAsPaid'));
    const left = this.checksLeft();
    return el(
      'div',
      { class: 'sh-cust sh-qrpanel is-' + st.kind },
      el('div', { class: 'sh-qrcol' }, this.qrBox(s, 'sh-qr')),
      el(
        'div',
        { class: 'sh-infocol' },
        el('p', { class: 'sh-eyebrow' }, st.kind === 'underpaid' ? t('till.scanToPayThe') : t('till.scanToPay'), this.demo ? el('span', { class: 'ap-demo' }, t('till.demo')) : null),
        ...this.amountBlock(s),
        el('p', { class: 'sh-tagline' }, st.kind === 'underpaid' ? t('till.theCustomerSendsThe') : t('till.sendTheExactAmount')),
        s.note ? el('p', { class: 'sh-cust-note' }, s.note) : null,
        el('p', { class: 'sh-status is-' + st.kind, role: 'status', 'aria-live': 'polite' }, el('span', { class: 'sh-pulse', 'aria-hidden': 'true' }), el('span', { id: 'sh-state-text' }, this.stateLine(s))),
        el(
          'div',
          { class: 'sh-actions' },
          el('button', { type: 'button', class: 'sh-btn', id: 'sh-custview', 'data-autofocus': '1', onclick: () => this.showCustomer(true) }, icon('customer'), t('till.customerView')),
          mark,
          cancelBtn,
        ),
        el(
          'p',
          { class: 'sh-links' },
          canCheck ? el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-checknow', onclick: () => void this.checkNow(s.id) }, t('till.checkNow')) : null,
          canCheck && left !== null ? el('span', { class: 'sh-left' }, t('till.checksLeftThisHour', { left })) : null,
          el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-copy-link', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, this.paymentLink(s)) }, t('till.copyPaymentLink')),
          this.demo && !s.txid ? el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-simulate', onclick: () => this.simulate(s) }, t('till.simulatePaymentNow')) : null,
        ),
      ),
    );
  }

  markPaid(id: string): void {
    if (!this.demo) this.care.maybeAskPersist();
    this.applyUpdates([{ saleId: id, event: { type: 'mark', at: this.now(), ...(!this.online() || !this.serverUrl() ? { offline: !this.online() } : {}) } }]);
  }

  private paidPanel(s: Sale): HTMLElement {
    const check = el('div', { class: 'sh-check' });
    check.innerHTML = ICON.check;
    return el(
      'div',
      { class: 'sh-paid' },
      check,
      el('h2', { class: 'sh-paid-title', id: 'sh-paid-title' }, s.status === 'marked' ? t('till.markedPaid') : t('till.paid')),
      ...this.amountBlock(s),
      s.demo ? el('span', { class: 'ap-demo' }, t('till.demo')) : null,
      s.txid ? el('p', { class: 'sh-sub sh-mono' }, t('till.transaction') + shortTx(s.txid)) : null,
      el(
        'div',
        { class: 'sh-actions sh-paid-actions' },
        el('button', { type: 'button', class: 'sh-btn', id: 'sh-receipt', onclick: (e) => openReceipt(this, s.id, e.currentTarget as Element) }, t('till.receipt')),
        el('button', { type: 'button', class: 'sh-charge', id: 'sh-new', 'data-autofocus': '1', onclick: () => this.newSale() }, t('till.newSale')),
      ),
      this.autoNewNode(),
    );
  }

  private pendingPanel(): HTMLElement {
    return el(
      'div',
      { class: 'sh-cust sh-pending' },
      el('p', { class: 'sh-eyebrow' }, t('till.tip')),
      el('p', { class: 'sh-sub' }, t('till.theCustomerScreenIs')),
      el(
        'div',
        { class: 'sh-actions' },
        el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-pending-show', 'data-autofocus': '1', onclick: () => this.showCustomer(true) }, t('till.customerView')),
        el('button', { type: 'button', class: 'sh-btn', id: 'sh-pending-skip', onclick: () => this.finishCharge(0n) }, t('till.noTip')),
        el('button', { type: 'button', class: 'sh-btn ghost', onclick: () => { this.pending = null; this.refreshSale(); } }, t('till.back')),
      ),
    );
  }

  /** Clears the till for the next customer. `auto`: started by the countdown after Paid (the focus is not moved off a field). */
  newSale(auto = false): void {
    this.activeId = null;
    this.autoAt = 0;
    this.customer = false;
    this.entry = '';
    this.note = '';
    this.discount = null;
    this.cart = emptyCart(this.unit());
    if (this.fullReturn) {
      this.fullReturn = false;
      this.fullItems = true;
    }
    this.refreshSale();
    this.updateNotices();
    if (this.padTab === 'items' || this.fullItems) this.renderPad();
    const f = document.activeElement;
    if (!auto || !f || f === document.body || !f.isConnected) this.tillEls?.charge.focus({ preventScroll: true });
  }

  charge(): void {
    if (this.activeSale() || this.pending) return;
    const { lines, subtotal } = this.draftLines();
    if (subtotal <= 0n) return;
    if (this.fullItems) {
      // The sale screen needs the room: full screen comes back for the next sale.
      this.fullItems = false;
      this.fullReturn = true;
      this.tillEls?.till.classList.remove('is-full');
      this.renderPad();
    }
    if (this.cfg.tips) {
      this.pending = { currency: this.unit(), lines, subtotal, note: this.note, discount: this.discount };
      this.customer = true;
      this.refreshSale();
      return;
    }
    this.pending = { currency: this.unit(), lines, subtotal, note: this.note, discount: this.discount };
    this.finishCharge(0n);
  }

  /** Makes the sale from the pending charge with the chosen tip. */
  finishCharge(tip: bigint): void {
    const p = this.pending;
    if (!p) return;
    const unit = p.currency;
    const rate = this.currentRate();
    const totals = totalsOf(p.subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }, tip, p.discount);
    const res = createSale({
      config: this.cfg,
      currency: unit,
      entry: '',
      totals,
      lines: p.lines,
      taxBp: this.cfg.taxBp,
      ...(p.discount ? { discountLabel: discountLabel(p.discount, unit) } : {}),
      ...(this.demo ? {} : { bufferBp: this.cfg.bufferBp }),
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
    const who = this.serving();
    let sale: Sale = this.demo ? { ...res.sale, needConfirmations: 1 } : res.sale;
    if (who) sale = { ...sale, staff: who.name };
    // 0.8: the sale came from a tab: the tab is closed now (and comes back if this sale is cancelled).
    const tab = this.tabs.find((x) => x.id === this.cartTab);
    if (tab) {
      sale = { ...sale, tab: tab.name };
      this.chargedTab = { saleId: sale.id, tab };
      this.saveTabs(this.tabs.filter((x) => x.id !== tab.id));
    }
    this.setCartTab('');
    this.setSales([...this.allSales(), sale]);
    // 0.8: stock counts go down by what was sold.
    if (!this.demo) {
      const next = applyStock(this.items, p.lines, -1, this.now());
      if (next !== this.items) this.saveItems(next);
    }
    this.activeId = sale.id;
    this.entry = '';
    this.note = '';
    this.discount = null;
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
    const tv = document.getElementById('sh-custview') ?? document.getElementById('sh-pending-show') ?? document.getElementById('sh-new');
    tv?.focus({ preventScroll: true });
    this.announce(t('till.backToTheTill'));
  }

  private custHead: HTMLElement | null = null;
  private custHeadKey = '';
  private custBody: HTMLElement | null = null;

  private renderCustomer(): void {
    this.postDisplay();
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
      this.selfBack++;
      try {
        history.back();
      } catch {
        this.selfBack--;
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
    const key = [this.cfg.shopName, this.cfg.receiptLine, this.demo ? 'd' : '', this.cfg.pin ? 'p' : '', this.logo.length].join('|');
    if (!this.custHead || this.custHeadKey !== key || !h.contains(this.custHead)) {
      this.staff?.destroy();
      this.staff = null;
      clear(h);
      this.custHead = el('div', { class: 'sh-c-head' }, this.logo ? el('img', { class: 'sh-c-logo', src: this.logo, alt: '' }) : null, el('span', { class: 'sh-c-brand' }, el('span', { class: 'sh-c-shop' }, this.cfg.shopName || t('till.payWithDogecoin')), this.cfg.receiptLine && !this.demo ? el('small', { class: 'sh-c-line' }, this.cfg.receiptLine) : null), this.demo ? el('span', { class: 'ap-demo' }, t('till.demo')) : null, this.staffControl());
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
      const thanks = this.thanksLine();
      body = el('div', { class: 'sh-c-paid', 'data-state': 'paid' }, check, el('h1', { class: 'sh-c-thanks', id: 'sh-c-thanks' }, t('till.paidThankYou')), ...this.amountBlock(a, ' is-c'), thanks ? el('p', { class: 'sh-c-msg', id: 'sh-c-msg' }, thanks) : null, this.autoNewNode(true));
    } else if (a && a.status === 'expired') {
      body = el('div', { class: 'sh-c-paid', 'data-state': 'expired' }, el('h1', { class: 'sh-c-thanks is-muted' }, t('till.thisPaymentRequestHas')), el('p', { class: 'sh-c-hint' }, t('till.pleaseAskAtThe')));
    } else if (a) {
      const st = saleState(a);
      const auto = this.autoCheck().on;
      const line = st.kind === 'waiting' ? t('till.waitingForPayment') : st.kind === 'seen' || st.kind === 'confirming' ? t('till.paymentSeenConfirming') : st.kind === 'underpaid' ? t('till.partOfYourPayment') : st.kind === 'overpaid' ? t('till.paymentReceivedMoreThan') : st.text;
      body = el(
        'div',
        { class: 'sh-c-pay', 'data-state': st.kind },
        el('div', { class: 'sh-c-qrcol' }, this.qrBox(a, 'sh-c-qr')),
        el(
          'div',
          { class: 'sh-c-info' },
          ...this.amountBlock(a, ' is-c'),
          el('p', { class: 'sh-c-hint' }, t('till.scanWithYourDogecoin')),
          // With the steps on screen, "Waiting for payment" is said by them (the line stays for screen readers).
          el('p', { class: 'sh-c-state is-' + st.kind + (auto && st.kind === 'waiting' ? ' ap-offscreen' : ''), id: 'sh-c-state', role: 'status', 'aria-live': 'polite' }, el('span', { class: 'sh-pulse', 'aria-hidden': 'true' }), el('span', {}, line)),
          auto ? stepsNode(st.kind === 'waiting' ? 0 : 1) : null,
          auto ? el('p', { class: 'sh-c-auto', id: 'sh-c-auto' }, t('till.thisScreenTurnsGreen')) : null,
        ),
      );
    } else body = el('div');
    clear(bodyHost);
    bodyHost.append(body);
    if (!h.contains(document.activeElement)) (h.querySelector<HTMLElement>('[data-autofocus]') ?? h.querySelector<HTMLElement>('#sh-hold'))?.focus({ preventScroll: true });
  }

  private tipView(p: PendingCharge): HTMLElement {
    const c = p.currency;
    const box = el('div', { class: 'sh-c-tip' }, el('h1', { class: 'sh-c-thanks', id: 'sh-tip-title' }, t('till.addATip')), el('p', { class: 'sh-c-hint' }, t('till.yourTotalIs') + moneyText(totalsOf(p.subtotal, { bp: this.cfg.taxBp, included: this.cfg.taxIncluded }, 0n, p.discount).total, c)));
    const net = p.subtotal - discountOf(p.subtotal, p.discount);
    const grid = el('div', { class: 'sh-tipgrid', role: 'group', 'aria-labelledby': 'sh-tip-title' });
    for (const pct of TIP_PERCENTS) {
      const v = tipFromPercent(net, pct);
      grid.append(el('button', { type: 'button', class: 'sh-tipbtn', 'data-tip': String(pct), onclick: () => this.finishCharge(v) }, el('b', {}, pct + '%'), el('span', {}, moneyText(v, c))));
    }
    const custom = el('div', { class: 'sh-tipcustom', hidden: true });
    const input = el('input', { type: 'text', inputmode: 'decimal', id: 'sh-tip-amount', autocomplete: 'off', placeholder: '0.00', 'aria-label': t('till.tipAmount') });
    const err = el('p', { class: 'sh-help', role: 'status' });
    const addTip = () => {
      const v = parsePrice(input.value, c);
      if (v === null) {
        err.textContent = t('till.enterAnAmountSuch');
        err.className = 'sh-help is-bad';
        return;
      }
      this.finishCharge(v);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addTip();
    });
    custom.append(el('label', { for: 'sh-tip-amount' }, t('till.tipAmount')), el('div', { class: 'sh-tiprow' }, input, el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-tip-add', onclick: addTip }, t('till.addTip'))), err);
    // "Other": the choices step aside so the field sits high on the screen, above a phone's keyboard.
    grid.append(el('button', { type: 'button', class: 'sh-tipbtn', id: 'sh-tip-custom', onclick: () => { custom.hidden = false; grid.hidden = true; box.classList.add('is-custom'); input.focus(); } }, el('b', {}, t('till.other')), el('span', {}, t('till.amount'))));
    custom.append(el('button', { type: 'button', class: 'ap-textbtn sh-tipback', onclick: () => { custom.hidden = true; grid.hidden = false; box.classList.remove('is-custom'); } }, t('till.backToTheChoices')));
    box.append(grid, custom, el('button', { type: 'button', class: 'sh-btn sh-notip', id: 'sh-tip-none', 'data-autofocus': '1', onclick: () => this.finishCharge(0n) }, t('till.noTip')));
    return box;
  }

  /**
   * The Staff control in the top corner of the customer screen. With a PIN: tap, then the PIN. Without one:
   * press and hold (a ring fills in about a second) or tap 3 times. See staff.ts for why it cannot get stuck.
   */
  private staffControl(): HTMLElement {
    if (this.cfg.pin) {
      const btn = el('button', { type: 'button', class: 'sh-staff is-pin', id: 'sh-hold', 'aria-label': t('till.staffReturnToThe') }, icon('lock'), el('span', { class: 'sh-staff-l' }, el('b', {}, t('till.staff')), el('small', {}, 'PIN')));
      btn.addEventListener('click', () => askPin(this, t('till.enterTheStaffPin2'), () => this.backToStaff(), btn));
      return btn;
    }
    const ring = el('span', { class: 'sh-staff-ring', 'aria-hidden': 'true' });
    ring.innerHTML = '<svg viewBox="0 0 48 48" focusable="false"><circle class="bg" cx="24" cy="24" r="21"/><circle class="fg" cx="24" cy="24" r="21"/></svg>';
    const dots = el('span', { class: 'sh-staff-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    const btn = el(
      'button',
      { type: 'button', class: 'sh-staff is-hold', id: 'sh-hold', 'aria-label': t('till.staffPressAndHold'), 'aria-describedby': 'sh-staff-hint' },
      el('span', { class: 'sh-staff-icon' }, ring, icon('lock')),
      el('span', { class: 'sh-staff-l' }, el('b', {}, t('till.staff')), el('small', { id: 'sh-staff-hint' }, t('till.holdOrTap3')), dots),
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
    this.cfg = { ...DEFAULT_CONFIG, address: DEMO_ADDRESS, network: DEMO_NETWORK, currency: 'USD', shopName: 'Demo Cafe', confirmations: 1, theme: this.cfg.theme, paper: this.cfg.paper }; // i18n-ignore (demo data)
    this.items = DEMO_ITEMS.slice();
    this.categories = [];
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
    this.announce(t('till.demoStarted'));
  }

  stopDemo(): void {
    if (!this.demo) return;
    this.demo.timers.forEach((tv) => clearTimeout(tv));
    this.cfg = this.demo.saved;
    this.demo = null;
    this.demoSales = [];
    this.items = this.deps.store.loadItems();
    this.categories = this.deps.store.loadCategories();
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
    const note = el('div', { class: 'sh-toast', id: 'sh-installed', role: 'status' }, el('span', { class: 'sh-toast-ok', 'aria-hidden': 'true' }, '✓'), el('span', {}, el('b', {}, t('till.installed')), t('till.shopNowOpensFrom')), el('button', { type: 'button', class: 'sh-toast-x', 'aria-label': t('till.close'), onclick: () => note.remove() }, '×'));
    this.app.append(note);
    window.setTimeout(() => note.remove(), 7000);
  }

  /* --- settings --- */

  openSettings(opener: Element, focusId?: string): void {
    this.guard(t('till.enterTheStaffPin'), () => openSettings(this, opener, focusId), opener);
  }

  /** Downloads a full backup (settings, catalogue, staff without PINs, every sale and the archive). */
  backupNow(): void {
    if (this.demo) return;
    void this.care.backupDownload();
  }
  openCatalogue(opener?: Element | null): void {
    this.guard(t('till.enterTheStaffPin4'), () => openCatalogue(this, opener ?? null), opener ?? null);
  }

  download(name: string, text: string, type?: string): void {
    (this.deps.download ?? ((n: string, tv: string, ty?: string) => downloadText(n, tv, ty)))(name, text, type);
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
    [8, 12, [['Flat white', 2, 450], ['Croissant', 1, 375]]], // i18n-ignore (demo data)
    [8, 47, [['Espresso', 1, 300]]], // i18n-ignore (demo data)
    [9, 20, [['Sandwich', 1, 895], ['Orange juice', 1, 400]]], // i18n-ignore (demo data)
    [10, 5, [['Tea', 2, 325], ['Muffin', 2, 350]]], // i18n-ignore (demo data)
    [11, 30, [['Flat white', 1, 450], ['Cookie', 3, 225]]], // i18n-ignore (demo data)
    [12, 10, [['Sandwich', 2, 895], ['Tea', 1, 325]]], // i18n-ignore (demo data)
    [12, 41, [['Espresso', 2, 300]]], // i18n-ignore (demo data)
    [13, 15, [['Flat white', 1, 450], ['Muffin', 1, 350]]], // i18n-ignore (demo data)
  ];
  const out: Sale[] = [];
  let k = 0;
  for (const [h, m, lines] of plan) {
    const at = day + (h * 60 + m) * 60_000;
    if (at > now - 5 * 60_000) continue;
    k++;
    const subtotal = lines.reduce((tv, [, q, p]) => tv + q * p, 0);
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

/** A discount as stored in the session (amounts as decimal strings). */
export function discountJson(d: Discount): { kind: 'pct' | 'amt'; value: string } {
  return d.kind === 'pct' ? { kind: 'pct', value: String(d.bp) } : { kind: 'amt', value: d.minor.toString() };
}
export function discountFrom(v: unknown): Discount | null {
  const o = v as { kind?: unknown; value?: unknown } | null | undefined;
  if (!o || typeof o.value !== 'string' || !/^\d{1,18}$/.test(o.value)) return null;
  if (o.kind === 'pct') {
    const bp = Number(o.value);
    return bp > 0 && bp <= 10_000 ? { kind: 'pct', bp } : null;
  }
  if (o.kind === 'amt' && BigInt(o.value) > 0n) return { kind: 'amt', minor: BigInt(o.value) };
  return null;
}

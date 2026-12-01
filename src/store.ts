import { browserStorage as probeStorage, type StorageLike } from '../shared/storage.js';
export type { StorageLike };
/** The browser's localStorage, or null when it is blocked. */
export const browserStorage = (): StorageLike | null => probeStorage('dogejs.shop.probe');
import { sanitizeConfig, DEFAULT_CONFIG, type Config } from './config.js';
import { isOpts, sanitizeItems, type QuickItem } from './cart.js';
import type { RateQuote } from './rate.js';
import type { Sale } from './sale.js';
import { isCurrency } from './money.js';
import { sanitizeCategories, type Category } from './catalogue.js';
import { isQuotaError, type ShopDb } from './db.js';
import { startOfDay } from './sale.js';
import { sanitizeGroups, type OptionGroup } from './options.js';
import { sanitizeTabs, type OpenTab } from './tabs.js';
import { makeBackup } from './backup.js';

/**
 * Storage keys. These are the same as in Shop 0.1 and 0.2 (the till moved from /shop/ to /shop/app/ on the
 * same origin, so everything saved before is read as it is). New in 0.3: items, the request log and UI flags.
 */
export const KEYS = {
  config: 'dogejs.shop.config',
  sales: 'dogejs.shop.sales',
  rates: 'dogejs.shop.rates',
  items: 'dogejs.shop.items',
  polls: 'dogejs.shop.polls',
  ui: 'dogejs.shop.ui',
  /** 0.4: the sale in progress (cart, typed amount, the open sale), so a reload comes back to it. */
  session: 'dogejs.shop.session',
  /** 0.6 without a database: the catalogue's categories. */
  categories: 'dogejs.shop.categories',
  /** 0.7: the shop's logo (a small PNG/JPEG data URL), kept on this device only. */
  logo: 'dogejs.shop.logo',
  /** 0.8 without a database: option groups and open tabs. */
  groups: 'dogejs.shop.groups',
  tabs: 'dogejs.shop.tabs',
} as const;

/** 0.8: the data schema the database is at (meta.schema): 1 = 0.6/0.7, 2 = 0.8. */
export const DATA_SCHEMA = 2;
/** Largest item photo kept (characters of its data URL, about 36 KB of image), and how many photos. */
export const MAX_PHOTO = 48_000;
export const MAX_PHOTOS = 400;
/** An item photo: a JPEG, PNG or WebP data URL of a sensible size. */
export function isPhoto(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_PHOTO && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v);
}

/** Largest logo kept (characters of its data URL, about 90 KB of image). */
export const MAX_LOGO = 120_000;
/** A logo is a PNG, JPEG or WebP data URL of a sensible size; anything else is not shown. */
export function isLogo(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_LOGO && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v);
}

/** What a reload brings back: the cart, the typed amount and note, the open sale, a tip being chosen. */
export interface Session {
  activeId: string | null;
  entry: string;
  note: string;
  cart: { currency: string; lines: { key: string; itemId?: string; ref?: string; opts?: unknown; name: string; unit: string; qty: number }[] };
  pending: { currency: string; lines: { name: string; qty: number; unit: string }[]; subtotal: string; note: string; discount?: { kind: string; value: string } } | null;
  /** 0.5: the discount on the sale being built. */
  discount?: { kind: string; value: string };
  /** When it was saved (ms). Older than 12 hours: ignored. */
  at: number;
}

function isSession(v: unknown): v is Session {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  const lineOk = (l: unknown) => {
    const o = l as Record<string, unknown> | null;
    return !!o && typeof o.name === 'string' && o.name.length <= 60 && typeof o.qty === 'number' && Number.isInteger(o.qty) && o.qty >= 1 && o.qty <= 999 && typeof o.unit === 'string' && DIGITS.test(o.unit);
  };
  const cart = s.cart as Record<string, unknown> | null;
  if (!(s.activeId === null || (typeof s.activeId === 'string' && s.activeId.length <= 40))) return false;
  if (typeof s.entry !== 'string' || !/^[0-9.]{0,24}$/.test(s.entry) || typeof s.note !== 'string' || typeof s.at !== 'number') return false;
  if (!cart || !isCurrency(cart.currency) || !Array.isArray(cart.lines) || cart.lines.length > 60) return false;
  if (!(cart.lines as unknown[]).every((l) => lineOk(l) && typeof (l as Record<string, unknown>).key === 'string')) return false;
  const p = s.pending as Record<string, unknown> | null;
  if (p !== null) {
    if (!p || !isCurrency(p.currency) || !Array.isArray(p.lines) || !(p.lines as unknown[]).every(lineOk) || typeof p.subtotal !== 'string' || !DIGITS.test(p.subtotal) || typeof p.note !== 'string') return false;
  }
  return true;
}
/** 0.5 kept at most this many sales in localStorage. From 0.6 (IndexedDB) there is no limit; it stays for 0.5 backups. */
export const MAX_SALES = 2000;
/** Days of sales the till keeps in memory (older days are read from the database when shown). */
export const WINDOW_DAYS = 7;

const DIGITS = /^\d{1,20}$/;

const optDigits = (v: unknown) => v === undefined || (typeof v === 'string' && DIGITS.test(v));

/** True for a stored sale from any version (0.1 to 0.3). Extra 0.3 fields are checked when present. */
export function isSale(v: unknown): v is Sale {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  const base =
    typeof s.id === 'string' && s.id.length <= 40 &&
    typeof s.createdAt === 'number' && Number.isFinite(s.createdAt) &&
    typeof s.status === 'string' &&
    ['waiting', 'paid', 'marked', 'cancelled', 'expired'].includes(s.status) &&
    typeof s.address === 'string' &&
    (s.network === 'mainnet' || s.network === 'testnet') &&
    isCurrency(s.currency) &&
    typeof s.koinu === 'string' && DIGITS.test(s.koinu) &&
    typeof s.baseKoinu === 'string' && DIGITS.test(s.baseKoinu) &&
    typeof s.tag === 'number' &&
    typeof s.note === 'string' &&
    typeof s.needConfirmations === 'number' &&
    optDigits(s.fiatMinor) &&
    optDigits(s.rateE8);
  if (!base) return false;
  if (!optDigits(s.subtotal) || !optDigits(s.tax) || !optDigits(s.tip) || !optDigits(s.receivedKoinu) || !optDigits(s.discount)) return false;
  if (s.discountLabel !== undefined && (typeof s.discountLabel !== 'string' || s.discountLabel.length > 20)) return false;
  if (s.bufferBp !== undefined && (typeof s.bufferBp !== 'number' || !Number.isInteger(s.bufferBp) || s.bufferBp < 0 || s.bufferBp > 500)) return false;
  if (s.expiresAt !== undefined && (typeof s.expiresAt !== 'number' || !Number.isFinite(s.expiresAt))) return false;
  if (s.lines !== undefined) {
    if (!Array.isArray(s.lines) || s.lines.length > 200) return false;
    for (const l of s.lines as unknown[]) {
      const o = l as Record<string, unknown> | null;
      if (!o || typeof o.name !== 'string' || typeof o.qty !== 'number' || !Number.isInteger(o.qty) || o.qty < 1 || typeof o.unit !== 'string' || !DIGITS.test(o.unit)) return false;
      if (o.ref !== undefined && (typeof o.ref !== 'string' || o.ref.length > 90)) return false;
      if (o.opts !== undefined && !isOpts(o.opts)) return false;
    }
  }
  if (s.tab !== undefined && (typeof s.tab !== 'string' || s.tab.length > 40)) return false;
  if (s.refunds !== undefined) {
    if (!Array.isArray(s.refunds) || s.refunds.length > 20) return false;
    for (const r of s.refunds as unknown[]) {
      const o = r as Record<string, unknown> | null;
      if (!o || typeof o.id !== 'string' || o.id.length > 40 || typeof o.at !== 'number' || typeof o.amount !== 'string' || !DIGITS.test(o.amount) || typeof o.koinu !== 'string' || !DIGITS.test(o.koinu) || typeof o.to !== 'string' || o.to.length > 120) return false;
      if (!['open', 'sent', 'seen', 'dropped'].includes(o.state as string)) return false;
      if ((o.txid !== undefined && (typeof o.txid !== 'string' || !/^[0-9a-f]{64}$/.test(o.txid))) || (o.by !== undefined && typeof o.by !== 'string') || (o.note !== undefined && typeof o.note !== 'string') || (o.sentAt !== undefined && typeof o.sentAt !== 'number')) return false;
    }
  }
  if (s.txids !== undefined && (!Array.isArray(s.txids) || !s.txids.every((tv) => typeof tv === 'string'))) return false;
  if (s.staff !== undefined && (typeof s.staff !== 'string' || s.staff.length > 40)) return false;
  if (s.updatedAt !== undefined && (typeof s.updatedAt !== 'number' || !Number.isFinite(s.updatedAt))) return false;
  if (s.log !== undefined) {
    if (!Array.isArray(s.log) || s.log.length > 60) return false;
    for (const e of s.log as unknown[]) {
      const o = e as Record<string, unknown> | null;
      if (!o || typeof o.at !== 'number' || typeof o.ev !== 'string' || o.ev.length > 20 || (o.by !== undefined && typeof o.by !== 'string') || (o.note !== undefined && typeof o.note !== 'string')) return false;
    }
  }
  if (s.refund !== undefined) {
    const r = s.refund as Record<string, unknown> | null;
    if (!r || typeof r.at !== 'number' || typeof r.note !== 'string') return false;
  }
  return true;
}

export interface UiFlags {
  /** The person closed the install hint. */
  installHidden?: boolean;
  /** The "Installed" note was shown the first time Shop opened from the home screen. */
  installedSeen?: boolean;
  /** 0.5: when shop data was last backed up from this browser (ms), and how many sales there were then. */
  backupAt?: number;
  backupSales?: number;
  /** 0.6: who is serving (a staff id). */
  serving?: string;
  /** 0.6: the browser was asked to keep the data (persist()), and its answer. */
  persistAsked?: number;
  persisted?: boolean;
  /** 0.6: the last automatic backup into a folder (ms) and the folder's name. */
  folderAt?: number;
  folderName?: string;
  /** 0.6: the person skipped "Install Shop first". */
  installFirstSkipped?: boolean;
  /** 0.6: "Move this shop to the installed app" was put off (ms). */
  moveLater?: number;
  /** 0.7: this device sells from full screen items. */
  fullItems?: boolean;
  /** 0.7: Settings shows its Advanced part open. */
  advanced?: boolean;
  /** 0.8: the tab the sale on the till came from (it is updated when parked again, removed when charged). */
  cartTab?: string;
}

/** Bookkeeping kept in the database. */
export interface Meta {
  schema: number;
  createdAt: number;
  /** 0.6 moved the 0.5 data from localStorage: when, and what it found. */
  migratedFrom?: '0.5' | null;
  migratedAt?: number;
  legacySales?: number;
  legacyLen?: number;
  /** The old localStorage copy was removed (after a backup and 30 days). */
  legacyRemovedAt?: number;
  /** 0.8: when the data was brought to schema 2 (a safety copy was kept first). */
  upgradedAt?: number;
}

export type StoreMode = 'idb' | 'local' | 'memory';

/**
 * Everything this browser remembers. From 0.6 the shop's data (settings, catalogue, staff, every sale) lives in
 * IndexedDB (db.ts) and the till works from an in-memory copy of the settings, the catalogue and the last
 * WINDOW_DAYS days of sales; writes go to the database in order, in the background. Small, per-device things
 * stay in localStorage: UI flags, the sale in progress, the free service's request log and the last rates.
 *
 * Without a database (`new Store(storage)`, tests, or IndexedDB refused) it works as 0.5 did, from localStorage.
 * Every storage call is wrapped: when storage is missing, full or blocked (private mode), the till keeps working
 * from memory and `ok` turns false so the screen can say so.
 */
export class Store {
  ok = true;
  /** The last failure was a full disk or quota. */
  full = false;
  /** Records that could not be read (damaged), found when opening. */
  damaged = 0;
  /** Why the database is not used, when it is not ('' = it is, or never tried). */
  dbProblem = '';
  /** 0.8: why the data could not be brought to the new schema this time ('' = it was, or it already is). */
  upgradeProblem = '';
  /** Called after a background write fails (the till shows a notice). */
  onProblem: (() => void) | null = null;
  readonly mode: StoreMode;
  private mem = new Map<string, string>();
  private chain: Promise<void> = Promise.resolve();
  private cache: { config: Config; categories: Category[]; items: QuickItem[]; groups: OptionGroup[]; tabs: OpenTab[]; photos: Map<string, string>; sales: Sale[]; count: number; meta: Meta | null } | null = null;

  constructor(private readonly storage: StorageLike | null, readonly db: ShopDb | null = null) {
    if (!storage) this.ok = false;
    this.mode = db ? 'idb' : storage ? 'local' : 'memory';
  }

  /**
   * Opens the shop's database: moves 0.5 data over from localStorage the first time (keeping the old copy),
   * then loads the settings, catalogue and recent sales into memory. If the database cannot be used, the store
   * works from localStorage as 0.5 did and `dbProblem` says why.
   */
  static async open(storage: StorageLike | null, db: ShopDb | null, now: number): Promise<Store> {
    if (!db) return new Store(storage);
    const st = new Store(storage, db);
    try {
      let meta = await migrateLegacy(storage, db, now);
      try {
        meta = await upgradeData(db, meta, now);
      } catch (e) {
        // The data stays at its old schema and is used as it is (every 0.8 field is optional); tried again next time.
        st.upgradeProblem = e instanceof Error ? e.message : String(e);
      }
      await st.load(meta, now);
      st.cleanupLegacy(now);
      return st;
    } catch (e) {
      const legacy = new Store(storage);
      legacy.dbProblem = e instanceof Error ? e.message : String(e);
      try {
        db.close();
      } catch {
        /* closed */
      }
      return legacy;
    }
  }

  private async load(meta: Meta, now: number): Promise<void> {
    const db = this.db as ShopDb;
    const rawCfg = await db.get('config');
    const cat = (await db.get<{ categories?: unknown; items?: unknown; groups?: unknown }>('catalogue')) ?? {};
    const from = windowStart(now);
    const recent = await db.salesBetween(from, Number.MAX_SAFE_INTEGER);
    const open = await db.openSales();
    const byId = new Map<string, Sale>();
    let bad = 0;
    for (const s of [...open, ...recent]) {
      if (isSale(s)) byId.set(s.id, s);
      else bad++;
    }
    let config = sanitizeConfig(rawCfg ?? DEFAULT_CONFIG);
    let items = sanitizeItems(cat.items);
    // No shop in the database, but one in localStorage (set up by a 0.5 tab after the move, or by a tool):
    // that is the only shop there is, so it is used and written to the database.
    if (!config.address) {
      const legacy = sanitizeConfig(this.parse(KEYS.config) ?? DEFAULT_CONFIG);
      if (legacy.address) {
        config = legacy;
        await db.set('config', config);
        if (!items.length) {
          items = sanitizeItems(this.parse(KEYS.items));
          await db.set('catalogue', { categories: sanitizeCategories(cat.categories), items });
        }
      }
    }
    const count = await db.countSales();
    // Sales but no shop address: the settings record is damaged.
    if (count > 0 && !config.address) bad++;
    this.damaged = bad;
    let photos = new Map<string, string>();
    try {
      photos = new Map(Object.entries(await db.photos()).filter(([, v]) => isPhoto(v)));
    } catch {
      /* a database from before 0.8 that did not upgrade: no photos */
    }
    this.cache = {
      config,
      categories: sanitizeCategories(cat.categories),
      items,
      groups: sanitizeGroups(cat.groups),
      tabs: sanitizeTabs(await db.get('tabs')),
      photos,
      sales: [...byId.values()].sort((a, b) => a.createdAt - b.createdAt),
      count,
      meta,
    };
  }

  /** Reads everything from the database again (after a restore or the archive). */
  async reload(now: number): Promise<void> {
    if (!this.db) return;
    await this.flush();
    const meta = this.cache?.meta ?? (await this.db.get<Meta>('meta')) ?? { schema: 1, createdAt: now };
    await this.load(meta, now);
  }

  /** Waits until every write made so far has reached the database. */
  flush(): Promise<void> {
    return this.chain;
  }
  private enqueue(fn: (db: ShopDb) => Promise<void>): void {
    const db = this.db;
    if (!db) return;
    this.chain = this.chain.then(() => fn(db)).then(
      () => {
        if (!this.ok || this.full) {
          this.ok = true;
          this.full = false;
          this.onProblem?.();
        }
      },
      (e: unknown) => {
        this.ok = false;
        this.full = isQuotaError(e);
        this.onProblem?.();
      },
    );
  }

  private read(key: string): string | null {
    if (this.storage) {
      try {
        const v = this.storage.getItem(key);
        if (v !== null || !this.mem.has(key)) return v;
      } catch {
        if (!this.db) this.ok = false;
      }
    }
    return this.mem.get(key) ?? null;
  }
  private write(key: string, value: string): boolean {
    this.mem.set(key, value);
    if (!this.storage) return false;
    try {
      this.storage.setItem(key, value);
      return true;
    } catch (e) {
      if (!this.db) {
        this.ok = false;
        this.full = isQuotaError(e);
      }
      return false;
    }
  }
  private parse(key: string): unknown {
    const tx = this.read(key);
    if (tx === null) return null;
    try {
      return JSON.parse(tx);
    } catch {
      return null;
    }
  }

  loadConfig(): Config {
    if (this.cache) return this.cache.config;
    return sanitizeConfig(this.parse(KEYS.config) ?? DEFAULT_CONFIG);
  }
  saveConfig(c: Config): boolean {
    if (this.cache) {
      this.cache.config = c;
      this.enqueue((db) => db.set('config', c));
      // A copy stays in localStorage: the product page reads it to say "Open your till".
      this.write(KEYS.config, JSON.stringify(c));
      return this.ok;
    }
    return this.write(KEYS.config, JSON.stringify(c));
  }
  /** True when a till was set up in this browser (by any version). */
  hasShop(): boolean {
    return this.loadConfig().address !== '';
  }
  /** Sales in memory: all of them without a database; the last WINDOW_DAYS days and open ones with it. */
  loadSales(): Sale[] {
    if (this.cache) return this.cache.sales.slice();
    const v = this.parse(KEYS.sales);
    return Array.isArray(v) ? v.filter(isSale) : [];
  }
  /** Saves the whole list (0.5 behaviour; with a database: every sale in it is written). */
  saveSales(sales: readonly Sale[]): boolean {
    if (this.cache) {
      this.cache.sales = sales.slice();
      this.putSales(sales);
      return this.ok;
    }
    return this.write(KEYS.sales, JSON.stringify(sales.slice(-MAX_SALES)));
  }
  /** Writes these sales (new or changed). Without a database, `all` is the list saved to localStorage. */
  putSales(changed: readonly Sale[], all?: readonly Sale[]): boolean {
    if (!this.db) return all ? this.saveSales(all) : true;
    if (!changed.length) return this.ok;
    if (this.cache && all) this.cache.sales = all.slice();
    const list = changed.slice();
    this.enqueue(async (db) => {
      await db.putSales(list);
      if (this.cache) this.cache.count = await db.countSales();
    });
    return this.ok;
  }
  /** How many sales this browser keeps (all of them, also the ones not in memory). */
  salesCount(): number {
    return this.cache ? Math.max(this.cache.count, this.cache.sales.length) : this.loadSales().length;
  }
  loadItems(): QuickItem[] {
    if (this.cache) return this.cache.items.slice();
    return sanitizeItems(this.parse(KEYS.items));
  }
  saveItems(items: readonly QuickItem[]): boolean {
    if (this.cache) {
      this.cache.items = items.slice();
      this.saveCatalogue();
      return this.ok;
    }
    return this.write(KEYS.items, JSON.stringify(items));
  }
  loadCategories(): Category[] {
    if (this.cache) return this.cache.categories.slice();
    return sanitizeCategories(this.parse(KEYS.categories));
  }
  saveCategories(c: readonly Category[]): boolean {
    if (this.cache) {
      this.cache.categories = c.slice();
      this.saveCatalogue();
      return this.ok;
    }
    return this.write(KEYS.categories, JSON.stringify(c));
  }
  private saveCatalogue(): void {
    const c = this.cache;
    if (!c) return;
    const value = { categories: c.categories, items: c.items, groups: c.groups };
    this.enqueue((db) => db.set('catalogue', value));
  }
  /** 0.8: option groups shared by items. */
  loadGroups(): OptionGroup[] {
    if (this.cache) return this.cache.groups.slice();
    return sanitizeGroups(this.parse(KEYS.groups));
  }
  saveGroups(g: readonly OptionGroup[]): boolean {
    if (this.cache) {
      this.cache.groups = g.slice();
      this.saveCatalogue();
      return this.ok;
    }
    return this.write(KEYS.groups, JSON.stringify(g));
  }
  /** 0.8: open tabs (parked sales). */
  loadTabs(): OpenTab[] {
    if (this.cache) return this.cache.tabs.slice();
    return sanitizeTabs(this.parse(KEYS.tabs));
  }
  saveTabs(list: readonly OpenTab[]): boolean {
    if (this.cache) {
      this.cache.tabs = list.slice();
      const value = list.slice();
      this.enqueue((db) => db.set('tabs', value));
      return this.ok;
    }
    return this.write(KEYS.tabs, JSON.stringify(list));
  }
  /** 0.8: item photos are kept only with the database (they are too large for localStorage). */
  photosOk(): boolean {
    return !!this.cache;
  }
  loadPhotos(): Map<string, string> {
    return new Map(this.cache?.photos ?? []);
  }
  /** Keeps (or with '' removes) an item's photo. False when it is not a photo or there is no room for more. */
  savePhoto(id: string, data: string): boolean {
    const c = this.cache;
    if (!c) return false;
    if (!data) {
      c.photos.delete(id);
      this.enqueue((db) => db.delPhoto(id));
      return true;
    }
    if (!isPhoto(data) || (!c.photos.has(id) && c.photos.size >= MAX_PHOTOS)) return false;
    c.photos.set(id, data);
    this.enqueue((db) => db.putPhoto(id, data));
    return true;
  }
  loadUi(): UiFlags {
    const v = this.parse(KEYS.ui) as Record<string, unknown> | null;
    const f: UiFlags = {};
    if (v && typeof v === 'object') {
      if (v.installHidden === true) f.installHidden = true;
      if (v.installedSeen === true) f.installedSeen = true;
      if (typeof v.backupAt === 'number' && Number.isFinite(v.backupAt)) f.backupAt = v.backupAt;
      if (typeof v.backupSales === 'number' && Number.isInteger(v.backupSales) && v.backupSales >= 0) f.backupSales = v.backupSales;
      if (typeof v.serving === 'string' && v.serving.length <= 40) f.serving = v.serving;
      if (typeof v.persistAsked === 'number') f.persistAsked = v.persistAsked;
      if (typeof v.persisted === 'boolean') f.persisted = v.persisted;
      if (typeof v.folderAt === 'number') f.folderAt = v.folderAt;
      if (typeof v.folderName === 'string') f.folderName = v.folderName.slice(0, 80);
      if (v.installFirstSkipped === true) f.installFirstSkipped = true;
      if (typeof v.moveLater === 'number') f.moveLater = v.moveLater;
      if (typeof v.fullItems === 'boolean') f.fullItems = v.fullItems;
      if (typeof v.advanced === 'boolean') f.advanced = v.advanced;
      if (typeof v.cartTab === 'string' && v.cartTab.length <= 40) f.cartTab = v.cartTab;
    }
    return f;
  }
  saveUi(f: UiFlags): boolean {
    return this.write(KEYS.ui, JSON.stringify(f));
  }
  /** 0.7: the shop's logo, or '' (none). */
  loadLogo(): string {
    const v = this.read(KEYS.logo);
    return isLogo(v) ? v : '';
  }
  saveLogo(v: string): boolean {
    if (!v) {
      this.mem.delete(KEYS.logo);
      try {
        this.storage?.removeItem(KEYS.logo);
      } catch {
        /* blocked */
      }
      return true;
    }
    return isLogo(v) && this.write(KEYS.logo, v);
  }
  patchUi(p: Partial<UiFlags>): void {
    this.saveUi({ ...this.loadUi(), ...p });
  }
  loadSession(now: number): Session | null {
    const v = this.parse(KEYS.session);
    if (!isSession(v) || now - v.at > 12 * 3600_000 || v.at > now + 60_000) return null;
    return v;
  }
  saveSession(s: Session): boolean {
    return this.write(KEYS.session, JSON.stringify(s));
  }
  /** The request log of the free service's allowance (see poll-plan.ts). */
  ledgerStore(): { get(): string | null; set(v: string): void } {
    return { get: () => this.read(KEYS.polls), set: (v) => void this.write(KEYS.polls, v) };
  }
  loadRates(): Partial<Record<string, RateQuote>> {
    const v = this.parse(KEYS.rates);
    const out: Partial<Record<string, RateQuote>> = {};
    if (v && typeof v === 'object') {
      for (const [k, q] of Object.entries(v as Record<string, unknown>)) {
        const r = q as Partial<RateQuote> | null;
        if (r && typeof r.priceE8 === 'string' && DIGITS.test(r.priceE8) && typeof r.fetchedAt === 'number' && typeof r.source === 'string') out[k] = r as RateQuote;
      }
    }
    return out;
  }
  saveRates(rates: Partial<Record<string, RateQuote>>): boolean {
    return this.write(KEYS.rates, JSON.stringify(rates));
  }
  /** Deletes every sale (and the archive). */
  clearSales(): boolean {
    if (this.cache) {
      this.cache.sales = [];
      this.cache.count = 0;
      this.enqueue(async (db) => {
        await db.clearSales();
        await db.clearArchive();
      });
      return this.ok;
    }
    this.mem.delete(KEYS.sales);
    if (!this.storage) return false;
    try {
      this.storage.removeItem(KEYS.sales);
      return true;
    } catch {
      this.ok = false;
      return false;
    }
  }
  meta(): Meta | null {
    return this.cache?.meta ?? null;
  }

  /**
   * The 0.5 copy in localStorage is kept after the move until it is safe to drop: 30 days later and after a
   * backup made since the move. Then the sales and items keys are removed (the settings copy stays).
   */
  cleanupLegacy(now: number): void {
    const m = this.cache?.meta;
    if (!m || !m.migratedAt || m.legacyRemovedAt || !this.storage) return;
    const ui = this.loadUi();
    if (now - m.migratedAt < 30 * 86_400_000 || !ui.backupAt || ui.backupAt < m.migratedAt) return;
    try {
      this.storage.removeItem(KEYS.sales);
      this.storage.removeItem(KEYS.items);
    } catch {
      return;
    }
    const next: Meta = { ...m, legacyRemovedAt: now };
    if (this.cache) this.cache.meta = next;
    this.enqueue((db) => db.set('meta', next));
  }
}

/**
 * 0.8: brings the database's data to schema 2. The new fields (options, stock, sold out, tabs, refunds, photos)
 * are all optional, so no record has to be rewritten; but before the schema number moves on, a full safety
 * copy of everything (settings, catalogue, every sale and the archive, as a backup file) is kept in the
 * snapshots store, so the step can always be undone from Settings > Your data. Nothing is ever dropped.
 */
export async function upgradeData(db: ShopDb, meta: Meta, now: number): Promise<Meta> {
  if (meta.schema >= DATA_SCHEMA) return meta;
  const config = sanitizeConfig((await db.get('config')) ?? DEFAULT_CONFIG);
  const cat = (await db.get<{ categories?: unknown; items?: unknown; groups?: unknown }>('catalogue')) ?? {};
  const sales: Sale[] = [];
  await db.eachSale((s) => void sales.push(s));
  for (const m of await db.archiveMonths()) sales.push(...((await db.getArchive(m))?.sales ?? []));
  const count = (await db.countSales()) + 0;
  if (config.address || sales.length) {
    const text = makeBackup({ config, items: sanitizeItems(cat.items), categories: sanitizeCategories(cat.categories), sales: sales.filter(isSale) }, now, 'schema-' + meta.schema);
    await db.putSnapshot({ at: now, text, reason: 'upgrade' });
    // Read it back before going on: no copy, no upgrade (the till then keeps working at the old schema).
    const back = (await db.snapshots()).find((x) => x.at === now);
    if (!back || back.text !== text) throw new MigrationError('the safety copy did not read back the same');
  }
  if (!Array.isArray(cat.groups) && cat.items !== undefined) await db.set('catalogue', { ...cat, groups: [] });
  if ((await db.countSales()) !== count) throw new MigrationError('sales changed during the upgrade');
  const next: Meta = { ...meta, schema: DATA_SCHEMA, upgradedAt: now };
  await db.set('meta', next);
  return next;
}

/** Start of the first day kept in memory. */
export function windowStart(now: number): number {
  const d = new Date(startOfDay(now));
  d.setDate(d.getDate() - (WINDOW_DAYS - 1));
  return d.getTime();
}

export class MigrationError extends Error {}

/**
 * The first time 0.6 opens: the 0.5 data in localStorage (settings, items, every sale) is written to the
 * database, read back and compared record by record. Only then is the move recorded (meta). The localStorage
 * copy is left in place. Any difference throws, nothing is recorded, and the till keeps using localStorage.
 * Later opens: sales that an old 0.5 tab added to localStorage after the move are brought over too.
 */
export async function migrateLegacy(storage: StorageLike | null, db: ShopDb, now: number): Promise<Meta> {
  const read = (k: string) => {
    try {
      return storage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const parse = (t: string | null): unknown => {
    if (t === null) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  };
  const meta = await db.get<Meta>('meta');
  const salesText = read(KEYS.sales);
  if (meta && typeof meta.schema === 'number') {
    if (meta.migratedFrom === '0.5' && !meta.legacyRemovedAt && salesText && salesText.length !== meta.legacyLen) {
      const raw = parse(salesText);
      const late = Array.isArray(raw) ? raw.filter(isSale).filter((s) => s.createdAt >= (meta.migratedAt ?? 0) - 60_000) : [];
      const missing: Sale[] = [];
      for (const s of late) if (!(await db.getSale(s.id))) missing.push(s);
      if (missing.length) await db.putSales(missing);
      const next = { ...meta, legacyLen: salesText.length };
      await db.set('meta', next);
      return next;
    }
    return meta;
  }
  const cfgText = read(KEYS.config);
  const itemsText = read(KEYS.items);
  const rawSales = parse(salesText);
  const sales = Array.isArray(rawSales) ? rawSales.filter(isSale) : [];
  const has = cfgText !== null || itemsText !== null || sales.length > 0;
  // A new database (0.8) starts at the current schema; one moved from 0.5 too (its data is written now, in the new form).
  const next: Meta = { schema: DATA_SCHEMA, createdAt: now };
  if (has) {
    const config = sanitizeConfig(parse(cfgText) ?? DEFAULT_CONFIG);
    const items = sanitizeItems(parse(itemsText));
    const categories = sanitizeCategories(parse(read(KEYS.categories)));
    await db.set('config', config);
    await db.set('catalogue', { categories, items });
    await db.putSales(sales);
    // Read everything back before recording the move.
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    if (!same(await db.get('config'), config)) throw new MigrationError('settings did not read back the same');
    const cat = await db.get<{ items: unknown }>('catalogue');
    if (!same(cat?.items, items)) throw new MigrationError('items did not read back the same');
    for (const s of sales) if (!same(await db.getSale(s.id), s)) throw new MigrationError('a sale did not read back the same');
    if ((await db.countSales()) < new Set(sales.map((s) => s.id)).size) throw new MigrationError('fewer sales after the move');
    next.migratedFrom = '0.5';
    next.migratedAt = now;
    next.legacySales = sales.length;
    next.legacyLen = salesText?.length ?? 0;
  } else next.migratedFrom = null;
  await db.set('meta', next);
  return next;
}

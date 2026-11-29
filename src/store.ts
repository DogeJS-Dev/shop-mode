import { browserStorage as probeStorage, type StorageLike } from '../shared/storage.js';
export type { StorageLike };
/** The browser's localStorage, or null when it is blocked. */
export const browserStorage = (): StorageLike | null => probeStorage('dogejs.shop.probe');
import { sanitizeConfig, DEFAULT_CONFIG, type Config } from './config.js';
import { sanitizeItems, type QuickItem } from './cart.js';
import type { RateQuote } from './rate.js';
import type { Sale } from './sale.js';
import { isCurrency } from './money.js';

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
} as const;

/** What a reload brings back: the cart, the typed amount and note, the open sale, a tip being chosen. */
export interface Session {
  activeId: string | null;
  entry: string;
  note: string;
  cart: { currency: string; lines: { key: string; itemId?: string; name: string; unit: string; qty: number }[] };
  pending: { currency: string; lines: { name: string; qty: number; unit: string }[]; subtotal: string; note: string } | null;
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
export const MAX_SALES = 2000;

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
  if (!optDigits(s.subtotal) || !optDigits(s.tax) || !optDigits(s.tip) || !optDigits(s.receivedKoinu)) return false;
  if (s.expiresAt !== undefined && (typeof s.expiresAt !== 'number' || !Number.isFinite(s.expiresAt))) return false;
  if (s.lines !== undefined) {
    if (!Array.isArray(s.lines) || s.lines.length > 200) return false;
    for (const l of s.lines as unknown[]) {
      const o = l as Record<string, unknown> | null;
      if (!o || typeof o.name !== 'string' || typeof o.qty !== 'number' || !Number.isInteger(o.qty) || o.qty < 1 || typeof o.unit !== 'string' || !DIGITS.test(o.unit)) return false;
    }
  }
  if (s.txids !== undefined && (!Array.isArray(s.txids) || !s.txids.every((t) => typeof t === 'string'))) return false;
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
}

/**
 * Everything this browser remembers. Every storage call is wrapped: when storage is missing, full or
 * blocked (private mode), the till keeps working from memory and `ok` turns false so the screen can say so.
 */
export class Store {
  ok = true;
  private mem = new Map<string, string>();
  constructor(private readonly storage: StorageLike | null) {
    if (!storage) this.ok = false;
  }

  private read(key: string): string | null {
    if (this.storage) {
      try {
        const v = this.storage.getItem(key);
        if (v !== null || !this.mem.has(key)) return v;
      } catch {
        this.ok = false;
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
    } catch {
      this.ok = false;
      return false;
    }
  }
  private parse(key: string): unknown {
    const t = this.read(key);
    if (t === null) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }

  loadConfig(): Config {
    return sanitizeConfig(this.parse(KEYS.config) ?? DEFAULT_CONFIG);
  }
  saveConfig(c: Config): boolean {
    return this.write(KEYS.config, JSON.stringify(c));
  }
  /** True when a till was set up in this browser (by any version). */
  hasShop(): boolean {
    return this.loadConfig().address !== '';
  }
  loadSales(): Sale[] {
    const v = this.parse(KEYS.sales);
    return Array.isArray(v) ? v.filter(isSale) : [];
  }
  saveSales(sales: readonly Sale[]): boolean {
    return this.write(KEYS.sales, JSON.stringify(sales.slice(-MAX_SALES)));
  }
  loadItems(): QuickItem[] {
    return sanitizeItems(this.parse(KEYS.items));
  }
  saveItems(items: readonly QuickItem[]): boolean {
    return this.write(KEYS.items, JSON.stringify(items));
  }
  loadUi(): UiFlags {
    const v = this.parse(KEYS.ui) as Record<string, unknown> | null;
    const f: UiFlags = {};
    if (v && typeof v === 'object') {
      if (v.installHidden === true) f.installHidden = true;
      if (v.installedSeen === true) f.installedSeen = true;
    }
    return f;
  }
  saveUi(f: UiFlags): boolean {
    return this.write(KEYS.ui, JSON.stringify(f));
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
  clearSales(): boolean {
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
}

import { browserStorage as probeStorage, type StorageLike } from '../shared/storage.js';
export type { StorageLike };
/** The browser's localStorage, or null when it is blocked. */
export const browserStorage = (): StorageLike | null => probeStorage('dogejs.shop.probe');
import { sanitizeConfig, DEFAULT_CONFIG, type Config } from './config.js';
import type { RateQuote } from './rate.js';
import type { Sale } from './sale.js';
import { isCurrency } from './money.js';

const K_CONFIG = 'dogejs.shop.config';
const K_SALES = 'dogejs.shop.sales';
const K_RATES = 'dogejs.shop.rates';
export const MAX_SALES = 2000;

function isSale(v: unknown): v is Sale {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    typeof s.createdAt === 'number' &&
    typeof s.status === 'string' &&
    ['waiting', 'paid', 'marked', 'cancelled', 'expired'].includes(s.status) &&
    typeof s.address === 'string' &&
    (s.network === 'mainnet' || s.network === 'testnet') &&
    isCurrency(s.currency) &&
    typeof s.koinu === 'string' && /^\d{1,20}$/.test(s.koinu) &&
    typeof s.baseKoinu === 'string' && /^\d{1,20}$/.test(s.baseKoinu) &&
    typeof s.tag === 'number' &&
    typeof s.note === 'string' &&
    typeof s.needConfirmations === 'number' &&
    (s.fiatMinor === undefined || (typeof s.fiatMinor === 'string' && /^\d{1,20}$/.test(s.fiatMinor))) &&
    (s.rateE8 === undefined || (typeof s.rateE8 === 'string' && /^\d{1,20}$/.test(s.rateE8)))
  );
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
        return this.storage.getItem(key);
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
    return sanitizeConfig(this.parse(K_CONFIG) ?? DEFAULT_CONFIG);
  }
  saveConfig(c: Config): boolean {
    return this.write(K_CONFIG, JSON.stringify(c));
  }
  loadSales(): Sale[] {
    const v = this.parse(K_SALES);
    return Array.isArray(v) ? v.filter(isSale) : [];
  }
  saveSales(sales: readonly Sale[]): boolean {
    return this.write(K_SALES, JSON.stringify(sales.slice(-MAX_SALES)));
  }
  loadRates(): Partial<Record<string, RateQuote>> {
    const v = this.parse(K_RATES);
    const out: Partial<Record<string, RateQuote>> = {};
    if (v && typeof v === 'object') {
      for (const [k, q] of Object.entries(v as Record<string, unknown>)) {
        const r = q as Partial<RateQuote> | null;
        if (r && typeof r.priceE8 === 'string' && /^\d{1,20}$/.test(r.priceE8) && typeof r.fetchedAt === 'number' && typeof r.source === 'string') out[k] = r as RateQuote;
      }
    }
    return out;
  }
  saveRates(rates: Partial<Record<string, RateQuote>>): boolean {
    return this.write(K_RATES, JSON.stringify(rates));
  }
  clearSales(): boolean {
    this.mem.delete(K_SALES);
    if (!this.storage) return false;
    try {
      this.storage.removeItem(K_SALES);
      return true;
    } catch {
      this.ok = false;
      return false;
    }
  }
}

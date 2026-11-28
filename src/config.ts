import { addressNetwork } from '../shared/address.js';
export { addressNetwork, addressHint } from '../shared/address.js';
import { validateServerUrl } from './servers.js';
import { isCurrency, type Currency, isFiat, type FiatCurrency } from './money.js';

import type { Network } from '../shared/servers.js';
export type { Network };

/** A hashed 4-digit staff PIN (PBKDF2-SHA256). A convenience lock, not a security boundary. */
export interface PinHash {
  salt: string;
  hash: string;
  iter: number;
}

export type Theme = 'auto' | 'light' | 'dark';
export type Paper = '80mm' | 'a4';

/** Minutes a sale waits for its payment before it shows as Expired and checking stops. */
export const SALE_TIMEOUTS = [10, 15, 30, 60] as const;
export type SaleTimeout = (typeof SALE_TIMEOUTS)[number];

export interface Config {
  /** 1 = Shop 0.1/0.2 (still read), 2 = Shop 0.3. Saved as 2. */
  version: 2;
  address: string;
  network: Network;
  currency: Currency;
  shopName: string;
  /** Base URL of the owner's Esplora-style server, the free public service, or '' for none. */
  server: string;
  /** 0 = as soon as the payment is seen. */
  confirmations: 0 | 1 | 3;
  /** Manual rates, priceE8 as decimal strings, by currency. */
  manualRates: Partial<Record<FiatCurrency, string>>;
  theme: Theme;
  /** Sales tax in basis points (825 = 8.25%); 0 = off. `included`: prices already contain it. */
  taxBp: number;
  taxIncluded: boolean;
  /** Ask the customer for a tip on the customer screen. */
  tips: boolean;
  saleTimeoutMin: SaleTimeout;
  paper: Paper;
  pin: PinHash | null;
}

export const DEFAULT_CONFIG: Config = {
  version: 2,
  address: '',
  network: 'mainnet',
  currency: 'USD',
  shopName: '',
  server: '',
  confirmations: 1,
  manualRates: {},
  theme: 'auto',
  taxBp: 0,
  taxIncluded: false,
  tips: false,
  saleTimeoutMin: 15,
  paper: '80mm',
  pin: null,
};

/** Largest tax rate accepted: 50%. */
export const MAX_TAX_BP = 5000;

function isHex(v: unknown, min: number, max: number): v is string {
  return typeof v === 'string' && v.length >= min && v.length <= max && /^[0-9a-f]+$/.test(v);
}

/**
 * Reads a stored value back into a valid Config, field by field. Anything wrong falls back to the default for
 * that field. Version 1 settings (Shop 0.1 and 0.2) read the same way: their fields keep their meaning, and the
 * fields they lack get the defaults (a saved theme stays as it was).
 */
export function sanitizeConfig(raw: unknown): Config {
  const c: Config = { ...DEFAULT_CONFIG, manualRates: {} };
  if (!raw || typeof raw !== 'object') return c;
  const r = raw as Record<string, unknown>;
  if (typeof r.address === 'string') {
    const net = addressNetwork(r.address.trim());
    if (net) {
      c.address = r.address.trim();
      c.network = net;
    }
  }
  if (isCurrency(r.currency)) c.currency = r.currency;
  if (typeof r.shopName === 'string') c.shopName = r.shopName.trim().slice(0, 60);
  if (typeof r.server === 'string' && r.server) {
    const v = validateServerUrl(r.server);
    if (v.ok) c.server = v.url;
  }
  if (r.confirmations === 0 || r.confirmations === 1 || r.confirmations === 3) c.confirmations = r.confirmations;
  if (r.theme === 'dark' || r.theme === 'light' || r.theme === 'auto') c.theme = r.theme;
  if (r.manualRates && typeof r.manualRates === 'object') {
    for (const [k, v] of Object.entries(r.manualRates as Record<string, unknown>)) {
      if (isFiat(k) && typeof v === 'string' && /^\d{1,18}$/.test(v) && BigInt(v) > 0n) c.manualRates[k] = v;
    }
  }
  if (typeof r.taxBp === 'number' && Number.isInteger(r.taxBp) && r.taxBp >= 0 && r.taxBp <= MAX_TAX_BP) c.taxBp = r.taxBp;
  if (typeof r.taxIncluded === 'boolean') c.taxIncluded = r.taxIncluded;
  if (typeof r.tips === 'boolean') c.tips = r.tips;
  if (SALE_TIMEOUTS.includes(r.saleTimeoutMin as SaleTimeout)) c.saleTimeoutMin = r.saleTimeoutMin as SaleTimeout;
  if (r.paper === '80mm' || r.paper === 'a4') c.paper = r.paper;
  const p = r.pin as Record<string, unknown> | null | undefined;
  if (p && typeof p === 'object' && isHex(p.salt, 16, 64) && isHex(p.hash, 64, 64) && typeof p.iter === 'number' && Number.isInteger(p.iter) && p.iter >= 1000 && p.iter <= 10_000_000) {
    c.pin = { salt: p.salt, hash: p.hash, iter: p.iter };
  }
  return c;
}

/** "8.25" typed by a person -> 825 basis points; null when it is not a rate from 0 to 50. */
export function parseTaxPercent(text: string): number | null {
  const m = /^(\d{1,2})(?:[.,](\d{0,2}))?$/.exec(text.trim());
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= MAX_TAX_BP ? bp : null;
}

/** 825 -> "8.25", 1000 -> "10". */
export function formatTaxPercent(bp: number): string {
  const whole = Math.floor(bp / 100);
  const frac = String(bp % 100).padStart(2, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

export { parseManualRate } from '../shared/rate.js';

import { addressNetwork } from '../shared/address.js';
export { addressNetwork, addressHint } from '../shared/address.js';
import { validateServerUrl } from './servers.js';
import { isCurrency, type Currency, isFiat, type FiatCurrency } from './money.js';
import { PUBLIC_SERVICE_URL } from '../shared/public-service.js';
import { NO_STAFF, sanitizeStaff, type StaffSettings } from './people.js';

import type { Network } from '../shared/servers.js';
import { t } from './i18n.js';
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
  /* 0.4.0 */
  /**
   * True once the owner chose how payments are checked (a server, the free service, or none). Until then a
   * main network till checks with the free public service by default (see `effectiveServer`).
   */
  serverChosen: boolean;
  /** Play a short chime on the till when a payment is detected. */
  chime: boolean;
  /** Block explorer link for a transaction on receipts: `{txid}` is replaced; '' = no link or QR. */
  explorer: string;
  /** An optional line under the shop name on receipts (address, phone, website). */
  receiptLine: string;
  /** The last line of every receipt. */
  receiptFooter: string;
  /* 0.5.0 */
  /** Seconds after Paid before the till starts a fresh sale by itself (0 = stay until New sale). */
  autoNewSec: AutoNew;
  /** Price buffer in basis points added to the DOGE amount of fiat sales (0 = off). */
  bufferBp: Buffer;
  /** Larger text on the till and the customer screen. */
  bigText: boolean;
  /** Stronger borders and text colours. */
  contrast: boolean;
  /* 0.6.0 */
  /** Named staff and roles (off by default). */
  staff: StaffSettings;
  /** Days between backup reminders (0 = never remind). */
  backupEvery: BackupEvery;
  /* 0.7.0 */
  /** A tax or business number printed on receipts ('' = none). */
  taxNumber: string;
  /** Left-handed layout: the sale and Charge on the left, the items on the right. */
  leftHand: boolean;
  /** Vibrate when a payment arrives (phones that can). */
  buzz: boolean;
  /* 0.8.0 (all off until the owner turns them on) */
  /** Tables and tabs: park a sale under a name or table number and come back to it. */
  tabs: boolean;
  /** Stock counts on items (sold-out-today works without it). */
  stock: boolean;
  /** "Only {n} left" from this many down (stock counts on). */
  stockLow: StockLow;
  /** Sell items whose stock count is at 0 (it goes below 0). */
  oversell: boolean;
}

/** Choices for the low-stock warning: 1, 3 (default), 5, 10. */
export const STOCK_LOW = [1, 3, 5, 10] as const;
export type StockLow = (typeof STOCK_LOW)[number];

/** Choices for backup reminders: every day, 3 days, week (default), 2 weeks, never. */
export const BACKUP_EVERY = [1, 3, 7, 14, 0] as const;
export type BackupEvery = (typeof BACKUP_EVERY)[number];

/** Choices for "Start the next sale": off, or after 5, 8 or 15 seconds. */
export const AUTO_NEW = [0, 5, 8, 15] as const;
export type AutoNew = (typeof AUTO_NEW)[number];
/** Choices for the price buffer: off, 0.5%, 1%, 2% (basis points). */
export const BUFFER_BP = [0, 50, 100, 200] as const;
export type Buffer = (typeof BUFFER_BP)[number];

/** Verified 2026-11-29: https://dogechain.com/tx/<txid> answers 200 with the transaction page (dogechain.info redirects there). */
export const DEFAULT_EXPLORER = 'https://dogechain.com/tx/{txid}';
export const DEFAULT_FOOTER = t('config.thankYou');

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
  serverChosen: false,
  chime: false,
  explorer: DEFAULT_EXPLORER,
  receiptLine: '',
  receiptFooter: DEFAULT_FOOTER,
  autoNewSec: 8,
  bufferBp: 0,
  bigText: false,
  contrast: false,
  staff: NO_STAFF,
  backupEvery: 7,
  taxNumber: '',
  leftHand: false,
  buzz: true,
  tabs: false,
  stock: false,
  stockLow: 3,
  oversell: false,
};

/**
 * The server the till checks payments with: the owner's choice, or, when the owner never chose, the free public
 * service for a main network address (on from the first run). '' = no automatic checking.
 */
export function effectiveServer(c: Pick<Config, 'server' | 'serverChosen' | 'network' | 'address'>): string {
  if (c.server) return c.server;
  if (c.serverChosen) return '';
  return c.address && c.network === 'mainnet' ? PUBLIC_SERVICE_URL : '';
}

/** An explorer template is an https URL containing {txid}. */
export function validExplorer(tv: string): boolean {
  if (!tv.includes('{txid}')) return false;
  try {
    const u = new URL(tv.replace('{txid}', '0'.repeat(64)));
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** The explorer link for a transaction, or '' when there is none (no template, test network, not a txid). */
export function explorerLink(template: string, txid: string | undefined, network: Network): string {
  if (!txid || !/^[0-9a-f]{64}$/.test(txid) || network !== 'mainnet' || !validExplorer(template)) return '';
  return template.replace('{txid}', txid);
}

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
  const c: Config = { ...DEFAULT_CONFIG, manualRates: {}, staff: { ...NO_STAFF, people: [] } };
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
  // 0.4: a till saved before had no choice recorded. A server it uses counts as chosen; '' does not, so a main
  // network till of 0.3 starts checking with the free service (the owner can turn it off in Settings).
  c.serverChosen = r.serverChosen === true || c.server !== '';
  if (typeof r.chime === 'boolean') c.chime = r.chime;
  if (typeof r.explorer === 'string' && (r.explorer === '' || (r.explorer.length <= 200 && validExplorer(r.explorer)))) c.explorer = r.explorer;
  if (typeof r.receiptLine === 'string') c.receiptLine = r.receiptLine.trim().slice(0, 80);
  if (typeof r.receiptFooter === 'string') c.receiptFooter = r.receiptFooter.trim().slice(0, 80);
  if (AUTO_NEW.includes(r.autoNewSec as AutoNew)) c.autoNewSec = r.autoNewSec as AutoNew;
  if (BUFFER_BP.includes(r.bufferBp as Buffer)) c.bufferBp = r.bufferBp as Buffer;
  if (typeof r.bigText === 'boolean') c.bigText = r.bigText;
  if (typeof r.contrast === 'boolean') c.contrast = r.contrast;
  c.staff = sanitizeStaff(r.staff);
  if (BACKUP_EVERY.includes(r.backupEvery as BackupEvery)) c.backupEvery = r.backupEvery as BackupEvery;
  if (typeof r.taxNumber === 'string') c.taxNumber = r.taxNumber.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
  if (typeof r.leftHand === 'boolean') c.leftHand = r.leftHand;
  if (typeof r.buzz === 'boolean') c.buzz = r.buzz;
  if (typeof r.tabs === 'boolean') c.tabs = r.tabs;
  if (typeof r.stock === 'boolean') c.stock = r.stock;
  if (STOCK_LOW.includes(r.stockLow as StockLow)) c.stockLow = r.stockLow as StockLow;
  if (typeof r.oversell === 'boolean') c.oversell = r.oversell;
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

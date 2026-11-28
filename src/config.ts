import { addressNetwork } from '../shared/address.js';
export { addressNetwork, addressHint } from '../shared/address.js';
import { validateServerUrl } from './servers.js';
import { isCurrency, type Currency, isFiat, type FiatCurrency } from './money.js';

import type { Network } from '../shared/servers.js';
export type { Network };

export interface Config {
  version: 1;
  address: string;
  network: Network;
  currency: Currency;
  shopName: string;
  /** Base URL of the owner's Esplora-style server, or '' for none. */
  server: string;
  /** 0 = as soon as the payment is seen. */
  confirmations: 0 | 1 | 3;
  /** Manual rates, priceE8 as decimal strings, by currency. */
  manualRates: Partial<Record<FiatCurrency, string>>;
  theme: 'light' | 'dark';
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  address: '',
  network: 'mainnet',
  currency: 'USD',
  shopName: '',
  server: '',
  confirmations: 1,
  manualRates: {},
  theme: 'light',
};

/** Reads a stored value back into a valid Config, field by field. Anything wrong falls back to the default for that field. */
export function sanitizeConfig(raw: unknown): Config {
  const c: Config = { ...DEFAULT_CONFIG, manualRates: {} };
  if (!raw || typeof raw !== 'object') return c;
  const r = raw as Record<string, unknown>;
  if (typeof r.address === 'string') {
    const net = addressNetwork(r.address);
    if (net) {
      c.address = r.address.trim();
      c.network = net;
    }
  }
  if (isCurrency(r.currency)) c.currency = r.currency;
  if (typeof r.shopName === 'string') c.shopName = r.shopName.slice(0, 60);
  if (typeof r.server === 'string' && r.server) {
    const v = validateServerUrl(r.server);
    if (v.ok) c.server = v.url;
  }
  if (r.confirmations === 0 || r.confirmations === 1 || r.confirmations === 3) c.confirmations = r.confirmations;
  if (r.theme === 'dark' || r.theme === 'light') c.theme = r.theme;
  if (r.manualRates && typeof r.manualRates === 'object') {
    for (const [k, v] of Object.entries(r.manualRates as Record<string, unknown>)) {
      if (isFiat(k) && typeof v === 'string' && /^\d{1,18}$/.test(v) && BigInt(v) > 0n) c.manualRates[k] = v;
    }
  }
  return c;
}

export { parseManualRate } from '../shared/rate.js';

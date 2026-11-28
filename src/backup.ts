/**
 * "Back up shop data" and "Restore": one JSON file with the settings, quick items and sales. There are no keys
 * in it (the till never has any). The staff PIN is left out, so a restored till starts unlocked.
 */
import { sanitizeConfig, type Config } from './config.js';
import { sanitizeItems, type QuickItem } from './cart.js';
import { isSale, MAX_SALES } from './store.js';
import type { Sale } from './sale.js';

export const BACKUP_FORMAT = 'dogejs-shop-backup';
export const BACKUP_VERSION = 1;
/** Larger files are refused before parsing. */
export const MAX_BACKUP_BYTES = 8 * 1024 * 1024;

export interface ShopData {
  config: Config;
  items: QuickItem[];
  sales: Sale[];
}

export function makeBackup(d: ShopData, now: number, app = '0.3.0'): string {
  const { pin: _pin, ...config } = d.config;
  return JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, app, exportedAt: new Date(now).toISOString(), config, items: d.items, sales: d.sales }, null, 1);
}

export function backupFileName(now: number, shop: string): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  const slug = shop.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  return `${slug ? slug + '-' : ''}shop-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

export type RestoreResult = { ok: true; data: ShopData; skipped: number } | { ok: false; reason: string };

/** Reads a backup file. Every value is checked the same way as data loaded from this browser. */
export function parseBackup(text: string): RestoreResult {
  if (text.length > MAX_BACKUP_BYTES) return { ok: false, reason: 'That file is too large to be a shop backup.' };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not a shop backup (it is not JSON).' };
  }
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o.format !== BACKUP_FORMAT) return { ok: false, reason: 'That file is not a DogeJS Shop backup.' };
  if (typeof o.version !== 'number' || o.version > BACKUP_VERSION) return { ok: false, reason: 'That backup was made by a newer version of Shop. Update this page and try again.' };
  const config = sanitizeConfig({ ...(o.config as object), pin: null });
  if (!config.address) return { ok: false, reason: 'That backup has no valid shop address.' };
  const items = sanitizeItems(o.items);
  const raw = Array.isArray(o.sales) ? o.sales : [];
  const sales = raw.filter(isSale).slice(-MAX_SALES);
  return { ok: true, data: { config, items, sales }, skipped: raw.length - sales.length };
}

/** Sales of both, one per id (the backup's copy wins), oldest first, at most MAX_SALES. */
export function mergeSales(current: readonly Sale[], restored: readonly Sale[]): Sale[] {
  const byId = new Map<string, Sale>();
  for (const s of current) byId.set(s.id, s);
  for (const s of restored) byId.set(s.id, s);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_SALES);
}

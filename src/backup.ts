/**
 * "Back up shop data" and "Restore": one JSON file with the settings, quick items and sales. There are no keys
 * in it (the till never has any). The staff PIN is left out, so a restored till starts unlocked.
 */
import { sanitizeConfig, type Config } from './config.js';
import { isLogo, isPhoto, MAX_PHOTOS } from './store.js';
import { sanitizeGroups, type OptionGroup } from './options.js';
import { sanitizeTabs, type OpenTab } from './tabs.js';
import { sanitizeItems, type QuickItem } from './cart.js';
import { isSale } from './store.js';
import { sanitizeCategories, type Category } from './catalogue.js';
import { staffForBackup } from './people.js';
import type { Sale } from './sale.js';
import { t } from './i18n.js';

export const BACKUP_FORMAT = 'dogejs-shop-backup';
/** 1 = Shop 0.3 to 0.5 (settings, items, sales). 2 = 0.6: also categories and staff (no PINs), every sale, no limit. */
export const BACKUP_VERSION = 2;
/** Larger files are refused before parsing (about 150,000 sales). */
export const MAX_BACKUP_BYTES = 150 * 1024 * 1024;

export interface ShopData {
  config: Config;
  items: QuickItem[];
  sales: Sale[];
  /** 0.6 */
  categories?: Category[];
  /** 0.7: the shop's logo (data URL), when there is one. */
  logo?: string;
  /** 0.8: option groups, open tabs, item photos (by item id). Files from 0.7 and before have none. */
  groups?: OptionGroup[];
  tabs?: OpenTab[];
  photos?: Record<string, string>;
}

/** The backup file's text. No keys (the till has none), no PIN hashes (shop or staff). */
export function makeBackup(d: ShopData, now: number, app = '0.8.0'): string {
  const { pin: _pin, ...config } = d.config;
  const out = { ...config, staff: staffForBackup(d.config.staff) };
  // One sale per line keeps the file readable and quick to write for tens of thousands of sales.
  const head = JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, app, exportedAt: new Date(now).toISOString(), counts: { items: d.items.length, categories: d.categories?.length ?? 0, sales: d.sales.length, ...(d.tabs?.length ? { tabs: d.tabs.length } : {}), ...(d.photos && Object.keys(d.photos).length ? { photos: Object.keys(d.photos).length } : {}) }, config: out, categories: d.categories ?? [], ...(d.logo && isLogo(d.logo) ? { logo: d.logo } : {}), items: d.items, ...(d.groups?.length ? { groups: d.groups } : {}), ...(d.tabs?.length ? { tabs: d.tabs } : {}), ...(d.photos && Object.keys(d.photos).length ? { photos: d.photos } : {}) }, null, 1);
  return head.slice(0, -2) + ',\n "sales": [' + (d.sales.length ? '\n' + d.sales.map((x) => JSON.stringify(x)).join(',\n') + '\n' : '') + ']\n}';
}

export function backupFileName(now: number, shop: string): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  const slug = shop.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  return `${slug ? slug + '-' : ''}shop-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`; // i18n-ignore (file name)
}

export interface BackupInfo {
  version: number;
  app: string;
  exportedAt: number | null;
}
export type RestoreResult = { ok: true; data: ShopData; skipped: number; info: BackupInfo } | { ok: false; reason: string };

/** Reads a backup file (0.3 to 0.8; 0.8 files are version 2 with optional groups, tabs and photos, so 0.7 reads them too). Every value is checked the same way as data loaded from this browser. */
export function parseBackup(text: string): RestoreResult {
  if (text.length > MAX_BACKUP_BYTES) return { ok: false, reason: t('backup.thatFileIsToo') };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: t('backup.thatFileIsNot2') };
  }
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o.format !== BACKUP_FORMAT) return { ok: false, reason: t('backup.thatFileIsNot') };
  if (typeof o.version !== 'number' || o.version > BACKUP_VERSION) return { ok: false, reason: t('backup.thatBackupWasMade') };
  const config = sanitizeConfig({ ...(o.config as object), pin: null });
  if (!config.address) return { ok: false, reason: t('backup.thatBackupHasNo') };
  const items = sanitizeItems(o.items);
  const categories = sanitizeCategories(o.categories);
  const raw = Array.isArray(o.sales) ? o.sales : [];
  const sales = raw.filter(isSale);
  const at = typeof o.exportedAt === 'string' ? Date.parse(o.exportedAt) : NaN;
  const groups = sanitizeGroups(o.groups);
  const tabs = sanitizeTabs(o.tabs);
  const photos: Record<string, string> = {};
  if (o.photos && typeof o.photos === 'object') {
    for (const [k, v] of Object.entries(o.photos as Record<string, unknown>)) {
      if (Object.keys(photos).length >= MAX_PHOTOS) break;
      if (/^[\w-]{1,40}$/.test(k) && isPhoto(v) && items.some((i) => i.id === k)) photos[k] = v;
    }
  }
  return { ok: true, data: { config, items, sales, categories, ...(isLogo(o.logo) ? { logo: o.logo } : {}), ...(groups.length ? { groups } : {}), ...(tabs.length ? { tabs } : {}), ...(Object.keys(photos).length ? { photos } : {}) }, skipped: raw.length - sales.length, info: { version: o.version, app: typeof o.app === 'string' ? o.app.slice(0, 12) : '', exportedAt: Number.isFinite(at) ? at : null } };
}

/** How far a sale has got: a restored copy only replaces the current one when it is at least as far along. */
function progress(s: Sale): number {
  return (s.log?.length ?? 0) * 10 + (s.refund ? 5 : 0) + (s.status === 'waiting' ? 0 : 2) + (s.updatedAt ?? s.paidAt ?? s.createdAt) / 1e13;
}

/** Sales of both, one per id (for the same id the one further along wins; a tie: the backup's), oldest first. */
export function mergeSales(current: readonly Sale[], restored: readonly Sale[]): Sale[] {
  const byId = new Map<string, Sale>();
  for (const s of current) byId.set(s.id, s);
  for (const s of restored) {
    const c = byId.get(s.id);
    if (!c || progress(s) >= progress(c)) byId.set(s.id, s);
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/** Days between backup reminders. */
export const BACKUP_EVERY_DAYS = 7;
/** Sales are kept up to MAX_SALES; from this many on, the till warns that the oldest will drop off. */
export const SALES_WARN_AT = 1800;

/**
 * Whether to remind the owner to back up: there are sales that are not in a backup, and the last backup is
 * older than a week (or there never was one and the first sale is a day old, or there are 20 sales already).
 */
export function backupDue(ui: { backupAt?: number; backupSales?: number }, sales: readonly Pick<Sale, 'createdAt'>[], now: number, everyDays: number = BACKUP_EVERY_DAYS): { due: boolean; since: number | null } {
  if (sales.length === 0 || everyDays <= 0) return { due: false, since: ui.backupAt ?? null };
  if (ui.backupAt === undefined) {
    const first = Math.min(...sales.map((s) => s.createdAt));
    return { due: now - first > 24 * 3600_000 || sales.length >= 20, since: null };
  }
  const days = (now - ui.backupAt) / (24 * 3600_000);
  const newer = sales.length !== (ui.backupSales ?? -1) || sales.some((s) => s.createdAt > (ui.backupAt as number));
  return { due: newer && days >= everyDays, since: ui.backupAt };
}

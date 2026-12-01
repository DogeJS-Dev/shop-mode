/**
 * Looking after the shop's data (0.6): full backups (download, or into a chosen folder at close of day),
 * reminders, the browser's "keep this data" promise (navigator.storage.persist) and space used, the archive of
 * old months, monthly exports, a self-check, transfer codes, and a warning when the till is open twice.
 * The dialogs that use this are in ui-data.ts.
 */
import type { ShopApp } from './app.js';
import { el } from './dom.js';
import { t, fmtAgo, fmtNum } from './i18n.js';
import { sanitizeGroups, type OptionGroup } from './options.js';
import { backupDue, backupFileName, makeBackup, parseBackup, type ShopData } from './backup.js';
import { isSale } from './store.js';
import type { ArchiveMonth, ShopDb } from './db.js';
import { startOfDay, type Sale } from './sale.js';
import { isIos, isStandalone } from './pwa.js';
import { sanitizeConfig, type Config } from './config.js';
import { sanitizeItems, type QuickItem } from './cart.js';
import { sanitizeCategories, type Category } from './catalogue.js';

export const APP_VERSION = '0.8.0';
/** Months older than this many are offered for the archive. */
export const ARCHIVE_AFTER_MONTHS = 3;
/** Transfer codes start with this (the version of the code's format). */
export const TRANSFER_PREFIX = 'DOGESHOP1.'; // i18n-ignore (code format)
export const TRANSFER_MAX = 60_000;

/** First and next-month start of the local month containing `t`. */
export function monthRange(t: number): [number, number] {
  const d = new Date(t);
  const a = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const b = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  return [a, b];
}
/** "2026-07" for the local month containing `t`. */
export function monthKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function monthStartOf(key: string): number {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return new Date(y, m - 1, 1).getTime();
}

type FsDir = { name: string; queryPermission?(o: { mode: string }): Promise<string>; requestPermission?(o: { mode: string }): Promise<string>; getFileHandle(n: string, o: { create: boolean }): Promise<{ createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }> }> };

export class DataCare {
  /** Another tab or window of this till is open (same browser). */
  otherTab = false;
  /** navigator.storage.persisted(): null = not known / not supported. */
  persisted: boolean | null = null;
  usage: number | null = null;
  quota: number | null = null;
  private channel: BroadcastChannel | null = null;
  private readonly tabId = Math.random().toString(36).slice(2);

  constructor(private readonly app: ShopApp) {
    this.watchTabs();
    void this.refreshStorage();
  }

  private get db(): ShopDb | null {
    return this.app.deps.store.db && this.app.deps.store.mode === 'idb' ? this.app.deps.store.db : null;
  }

  /* ---------- two tabs ---------- */

  /** Tabs of the same till say hello on a BroadcastChannel; each tells the other it is there. */
  private watchTabs(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.channel = new BroadcastChannel('dogejs-shop-till');
    } catch {
      return;
    }
    this.channel.onmessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; id?: string } | null;
      if (!d || d.id === this.tabId) return;
      if (d.type === 'hello') this.channel?.postMessage({ type: 'here', id: this.tabId });
      if (d.type === 'hello' || d.type === 'here') this.setOther(true);
      if (d.type === 'bye') this.setOther(false);
    };
    this.channel.postMessage({ type: 'hello', id: this.tabId });
    window.addEventListener('pagehide', () => this.channel?.postMessage({ type: 'bye', id: this.tabId }));
  }
  private setOther(on: boolean): void {
    if (this.otherTab === on) return;
    this.otherTab = on;
    this.app.updateNotices();
  }

  /* ---------- storage ---------- */

  async refreshStorage(): Promise<void> {
    const s = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    try {
      if (s?.persisted) this.persisted = await s.persisted();
      if (s?.estimate) {
        const e = await s.estimate();
        this.usage = e.usage ?? null;
        this.quota = e.quota ?? null;
      }
    } catch {
      /* not offered */
    }
  }

  /**
   * Asks the browser to keep this site's data even when the device runs low on space. Called at sensible moments
   * (after setup, after the first paid sale, when the installed app opens) and from Settings. Chrome answers by
   * itself (installed apps and often-used sites are granted); Safari and Firefox may answer by themselves too.
   */
  async askPersist(): Promise<boolean | null> {
    const s = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!s?.persist || this.app.demo) return null;
    try {
      const already = s.persisted ? await s.persisted() : false;
      const ok = already || (await s.persist());
      this.persisted = ok;
      this.app.deps.store.patchUi({ persistAsked: this.app.now(), persisted: ok });
      await this.refreshStorage();
      return ok;
    } catch {
      return null;
    }
  }

  /** Asks once in a while (not more than once a day) at a good moment. */
  maybeAskPersist(): void {
    const ui = this.app.deps.store.loadUi();
    if (this.persisted || (ui.persistAsked && this.app.now() - ui.persistAsked < 86_400_000)) return;
    void this.askPersist();
  }

  /** "Storage: protected by the browser" or "not protected: back up regularly", and the space used. */
  storageLine(): { ok: boolean; text: string; used: string } {
    const used = this.usage !== null ? t('care.spaceUsed', { used: bytes(this.usage), quota: this.quota ? bytes(this.quota) : '?' }) : '';
    if (this.app.deps.store.mode !== 'idb') return { ok: false, text: t('care.storageLocal'), used };
    if (this.persisted) return { ok: true, text: t('care.storageProtected'), used };
    return { ok: false, text: t('care.storageNotProtected'), used };
  }

  /* ---------- notices on the till ---------- */

  notices(): HTMLElement[] {
    const out: HTMLElement[] = [];
    const st = this.app.deps.store;
    if (st.damaged > 0) {
      out.push(el('p', { class: 'ap-notice is-warn', id: 'sh-damaged' }, t('care.damaged', { n: st.damaged }), ' ', el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-damaged-restore', onclick: (e) => this.app.openSettings(e.currentTarget as Element, 'sh-s-device') }, t('care.restoreFromBackup'))));
    }
    if (st.dbProblem && st.mode !== 'idb') out.push(el('p', { class: 'ap-notice is-warn', id: 'sh-dbproblem' }, t('care.dbProblem')));
    if (this.otherTab) out.push(el('p', { class: 'ap-notice is-warn', id: 'sh-twotabs' }, t('care.twoTabs')));
    // iPhone/iPad, set up in a Safari tab: the Home Screen app will not see this data. Offer the move (a slim line; "Later" hides it for 3 days).
    const later = this.app.deps.store.loadUi().moveLater ?? 0;
    if (this.app.view === 'till' && !this.app.activeSale() && !this.app.pending && isIos() && !isStandalone() && this.app.cfg.address && !this.app.demo && this.app.now() - later > 3 * 86_400_000) {
      const note = el('p', { class: 'ap-notice sh-movenote', id: 'sh-move-note' }, el('span', { class: 'sh-movenote-t' }, t('care.moveShort')), ' ');
      note.append(
        el('button', { type: 'button', class: 'sh-btn sh-movenote-go', id: 'sh-move', onclick: (e) => void import('./ui-data.js').then((m) => m.openMoveSheet(this.app, e.currentTarget as Element)) }, t('care.moveGo')),
        el('button', { type: 'button', class: 'sh-iconbtn sh-movenote-x', id: 'sh-move-later', 'aria-label': t('care.moveLater'), onclick: () => { this.app.deps.store.patchUi({ moveLater: this.app.now() }); this.app.updateNotices(); } }, '×'),
      );
      out.push(note);
    }
    return out;
  }

  /* ---------- backups ---------- */

  /** Every sale this till keeps: the database (and the archive), or memory without one. */
  async allSales(): Promise<Sale[]> {
    const db = this.db;
    if (!db) return this.app.sales.slice();
    await this.app.deps.store.flush();
    const out: Sale[] = [];
    for (const m of await db.archiveMonths()) {
      const a = await db.getArchive(m);
      if (a) out.push(...a.sales);
    }
    await db.eachSale((s) => void out.push(s));
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  async backupText(): Promise<{ text: string; sales: number }> {
    const sales = await this.allSales();
    const logo = this.app.deps.store.loadLogo();
    const st = this.app.deps.store;
    const photos = Object.fromEntries(st.loadPhotos());
    const tabs = st.loadTabs();
    const data: ShopData = { config: this.app.cfg, items: this.app.items, categories: this.app.categories, sales, ...(logo ? { logo } : {}), ...(this.app.groups.length ? { groups: this.app.groups } : {}), ...(tabs.length ? { tabs } : {}), ...(Object.keys(photos).length ? { photos } : {}) };
    return { text: makeBackup(data, this.app.now(), APP_VERSION), sales: sales.length };
  }

  private noteBackup(sales: number): void {
    this.app.deps.store.patchUi({ backupAt: this.app.now(), backupSales: sales });
  }

  /** Downloads the full backup file and remembers when (for the reminders). */
  async backupDownload(): Promise<void> {
    const { text, sales } = await this.backupText();
    this.app.download(backupFileName(this.app.now(), this.app.cfg.shopName), text, 'application/json');
    this.noteBackup(sales);
    this.app.announce(t('care.backupSaved'));
  }

  /** Last backup and whether a reminder is due ("3 days ago"). */
  backupState(): { at: number | null; due: boolean; ago: string } {
    const ui = this.app.deps.store.loadUi();
    const sales = this.app.sales;
    const count = this.app.deps.store.salesCount();
    const d = backupDue(ui.backupSales === count ? { ...ui } : { ...ui, backupSales: -1 }, sales.length ? sales : count ? [{ createdAt: 0 }] : [], this.app.now(), this.app.cfg.backupEvery);
    const at = ui.backupAt ?? null;
    return { at, due: d.due, ago: at ? fmtAgo(at, this.app.now()) : t('care.never') };
  }

  /* ---------- backups into a folder (File System Access API: Chrome and Edge on computers) ---------- */

  folderSupported(): boolean {
    return typeof window !== 'undefined' && 'showDirectoryPicker' in window && !!this.db;
  }
  async chooseFolder(): Promise<string | null> {
    const pick = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FsDir> }).showDirectoryPicker;
    if (!pick || !this.db) return null;
    try {
      const dir = await pick({ id: 'dogejs-shop-backups', mode: 'readwrite', startIn: 'documents' });
      await this.db.set('backupFolder', dir);
      this.app.deps.store.patchUi({ folderName: dir.name });
      return dir.name;
    } catch {
      return null;
    }
  }
  async forgetFolder(): Promise<void> {
    await this.db?.del('backupFolder');
    const ui = this.app.deps.store.loadUi();
    delete ui.folderName;
    delete ui.folderAt;
    this.app.deps.store.saveUi(ui);
  }
  /**
   * Writes a dated backup into the chosen folder (at Close the day, or from Settings). `gesture`: called from a
   * tap, so the browser may ask for permission again. Returns the file name, or null.
   */
  async folderBackup(gesture: boolean): Promise<string | null> {
    if (!this.db) return null;
    const dir = await this.db.get<FsDir>('backupFolder');
    if (!dir) return null;
    try {
      let p = (await dir.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
      if (p !== 'granted' && gesture) p = (await dir.requestPermission?.({ mode: 'readwrite' })) ?? 'denied';
      if (p !== 'granted') return null;
      const name = backupFileName(this.app.now(), this.app.cfg.shopName);
      const { text, sales } = await this.backupText();
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(text);
      await w.close();
      this.noteBackup(sales);
      this.app.deps.store.patchUi({ folderAt: this.app.now() });
      return name;
    } catch {
      return null;
    }
  }

  /* ---------- restore ---------- */

  /** Keeps a safety copy of everything now (the last 3 are kept in the database). */
  async safetyCopy(reason: string): Promise<boolean> {
    if (!this.db) return false;
    try {
      const { text } = await this.backupText();
      await this.db.putSnapshot({ at: this.app.now(), text, reason });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Restores a backup. `replace`: everything becomes as in the backup; otherwise the backup's settings and
   * catalogue are used and the sales of both are kept (one per sale). The shop PIN and staff PINs of this till
   * are kept (backups carry none). A safety copy is taken first.
   */
  async restore(text: string, replace: boolean): Promise<{ ok: true; sales: number; items: number } | { ok: false; reason: string }> {
    const r = parseBackup(text);
    if (!r.ok) return r;
    if (this.db && !(await this.safetyCopy('restore'))) return { ok: false, reason: t('care.noSafetyCopy') };
    const d = r.data;
    const pins = new Map(this.app.cfg.staff.people.map((p) => [p.id, p.pin]));
    const staff = { ...d.config.staff, people: d.config.staff.people.map((p) => ({ ...p, pin: pins.get(p.id) ?? null })) };
    const cfg: Config = sanitizeConfig({ ...d.config, pin: this.app.cfg.pin, staff });
    const st = this.app.deps.store;
    let sales = d.sales;
    if (this.db) {
      await st.flush();
      if (replace) {
        await this.db.clearSales();
        await this.db.clearArchive();
      } else {
        const ids = new Set(sales.map((s) => s.id));
        const cur: Sale[] = [];
        await this.db.eachSale((s) => void (ids.has(s.id) && cur.push(s)));
        const { mergeSales } = await import('./backup.js');
        sales = mergeSales(cur, sales);
      }
      for (let i = 0; i < sales.length; i += 2000) await this.db.putSales(sales.slice(i, i + 2000));
    } else {
      const { mergeSales } = await import('./backup.js');
      sales = replace ? sales : mergeSales(this.app.sales, sales);
    }
    this.app.cfg = cfg;
    this.app.saveConfig();
    this.app.saveItems(d.items);
    this.app.saveCategories(d.categories ?? []);
    this.app.saveGroups(d.groups ?? []);
    if (d.logo) this.app.deps.store.saveLogo(d.logo);
    // 0.8: photos come back with their items; open tabs of both are kept (Replace: the backup's).
    for (const [id, data] of Object.entries(d.photos ?? {})) st.savePhoto(id, data);
    if (replace) st.saveTabs(d.tabs ?? []);
    else if (d.tabs?.length) {
      const mine = st.loadTabs();
      st.saveTabs([...mine, ...d.tabs.filter((x) => !mine.some((y) => y.id === x.id))]);
    }
    await this.reload(replace || !this.db ? sales : undefined);
    return { ok: true, sales: d.sales.length, items: d.items.length };
  }

  /** After a restore or archive: the till reads its data again. */
  async reload(sales?: Sale[]): Promise<void> {
    const st = this.app.deps.store;
    await st.flush();
    if (this.db) await st.reload(this.app.now());
    else if (sales) st.saveSales(sales);
    this.app.sales = st.loadSales();
    this.app.items = st.loadItems();
    this.app.categories = st.loadCategories();
    this.app.groups = st.loadGroups();
    this.app.photos = st.loadPhotos();
    this.app.tabs = st.loadTabs();
    this.app.dayCache.clear();
    this.app.resetSource();
    this.app.applyTheme();
    this.app.render();
  }

  /* ---------- transfer code (settings + catalogue, no sales) ---------- */

  async transferCode(): Promise<string> {
    const { pin: _pin, ...config } = this.app.cfg;
    const json = JSON.stringify({ v: 1, config: { ...config, staff: { ...config.staff, roles: false, people: config.staff.people.map((p) => ({ ...p, pin: null })) } }, categories: this.app.categories, items: this.app.items, ...(this.app.groups.length ? { groups: this.app.groups } : {}) });
    return TRANSFER_PREFIX + (await packText(json));
  }
  static async readTransferCode(code: string): Promise<{ config: Config; items: QuickItem[]; categories: Category[]; groups: OptionGroup[] } | null> {
    const c = code.replace(/\s+/g, '');
    if (!c.startsWith(TRANSFER_PREFIX) || c.length > TRANSFER_MAX * 2) return null;
    try {
      const o = JSON.parse(await unpackText(c.slice(TRANSFER_PREFIX.length))) as Record<string, unknown>;
      if (o.v !== 1) return null;
      const config = sanitizeConfig({ ...(o.config as object), pin: null });
      if (!config.address) return null;
      // Photos stay on the device they were taken on (a transfer code is text, kept short).
      return { config, items: sanitizeItems(o.items).map((i) => (i.photo ? (({ photo: _p, ...r }) => r)(i) : i)), categories: sanitizeCategories(o.categories), groups: sanitizeGroups(o.groups) };
    } catch {
      return null;
    }
  }

  /* ---------- archive ---------- */

  /** Months (keys) older than ARCHIVE_AFTER_MONTHS that still have sales in the main store. */
  async archivableMonths(): Promise<string[]> {
    const db = this.db;
    if (!db) return [];
    const first = await db.saleTimeFrom(0);
    if (first === null) return [];
    const now = new Date(this.app.now());
    const limit = new Date(now.getFullYear(), now.getMonth() - ARCHIVE_AFTER_MONTHS, 1).getTime();
    const out: string[] = [];
    let m = monthRange(first)[0];
    while (m < limit) {
      const [a, b] = monthRange(m);
      const next = await db.saleTimeFrom(a);
      if (next !== null && next < b) out.push(monthKey(a));
      m = b;
    }
    return out;
  }

  /**
   * Packs one month's sales into a single archive record (still searchable, in backups and exports), checks it
   * reads back, then removes them from the main store. Open sales stay where they are.
   */
  async archiveMonth(key: string): Promise<number> {
    const db = this.db;
    if (!db) return 0;
    await this.app.deps.store.flush();
    const [a, b] = monthRange(monthStartOf(key));
    const sales = (await db.salesBetween(a, b)).filter((s) => s.status !== 'waiting' && s.status !== 'expired');
    if (!sales.length) return 0;
    const old = await db.getArchive(key);
    const merged = [...(old?.sales ?? []).filter((x) => !sales.some((y) => y.id === x.id)), ...sales].sort((x, y) => x.createdAt - y.createdAt);
    const rec: ArchiveMonth = { month: key, from: merged[0]?.createdAt ?? a, to: merged[merged.length - 1]?.createdAt ?? a, count: merged.length, sales: merged };
    await db.putArchive(rec);
    const back = await db.getArchive(key);
    if (!back || back.count !== merged.length || back.sales.length !== merged.length) throw new Error('archive did not read back');
    await db.deleteSales(sales.map((s) => s.id));
    return sales.length;
  }

  /** Sales from both the store and the archive, for a time range. */
  async salesBetween(from: number, to: number): Promise<Sale[]> {
    const db = this.db;
    if (!db) return this.app.allSales().filter((s) => s.createdAt >= from && s.createdAt < to);
    await this.app.deps.store.flush();
    const live = await db.salesBetween(from, to);
    const out = [...live];
    const months = await db.archiveMonths();
    for (const k of months) {
      const [a, b] = monthRange(monthStartOf(k));
      if (b <= from || a >= to) continue;
      const rec = await db.getArchive(k);
      for (const s of rec?.sales ?? []) if (s.createdAt >= from && s.createdAt < to && isSale(s)) out.push(s);
    }
    return out.sort((x, y) => x.createdAt - y.createdAt);
  }

  /** Days with sales before / after a day, across the store and the archive (for ‹ › on Today). */
  async neighbourDay(day: number, dir: -1 | 1): Promise<number | null> {
    const db = this.db;
    if (!db) return null;
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    let t = dir < 0 ? await db.saleTimeBefore(day) : await db.saleTimeFrom(next.getTime());
    for (const k of await db.archiveMonths()) {
      const rec = await db.getArchive(k);
      if (!rec) continue;
      for (const s of rec.sales) {
        if (dir < 0 && s.createdAt < day && (t === null || s.createdAt > t)) t = s.createdAt;
        if (dir > 0 && s.createdAt >= next.getTime() && (t === null || s.createdAt < t)) t = s.createdAt;
      }
    }
    return t === null ? null : startOfDay(t);
  }

  /** Every sale matching `test`, newest first, at most `limit` (the store, then the archive). */
  async search(test: (s: Sale) => boolean, limit = 200): Promise<{ hits: Sale[]; more: boolean }> {
    const db = this.db;
    const hits: Sale[] = [];
    let more = false;
    if (!db) {
      const l = this.app.allSales().filter(test).reverse();
      return { hits: l.slice(0, limit), more: l.length > limit };
    }
    await this.app.deps.store.flush();
    // Month by month, newest first: one indexed read per month is much quicker than a cursor over every sale.
    const first = await db.saleTimeFrom(0);
    let m = monthRange(this.app.now())[0];
    const next = monthRange(this.app.now())[1];
    let to = Math.max(next, (await db.saleTimeBefore(Number.MAX_SAFE_INTEGER)) ?? 0) + 1;
    while (first !== null && to > first && !more) {
      const list = await db.salesBetween(m, to);
      for (let i = list.length - 1; i >= 0; i--) {
        const s = list[i] as Sale;
        if (!test(s)) continue;
        if (hits.length >= limit) {
          more = true;
          break;
        }
        hits.push(s);
      }
      to = m;
      m = monthRange(m - 1)[0];
    }
    if (!more) {
      for (const k of (await db.archiveMonths()).reverse()) {
        const rec = await db.getArchive(k);
        for (const s of (rec?.sales ?? []).slice().reverse()) {
          if (!test(s)) continue;
          if (hits.length >= limit) {
            more = true;
            break;
          }
          hits.push(s);
        }
        if (more) break;
      }
    }
    return { hits, more };
  }

  /** Months that have sales, newest first ("2026-11"), from the first sale to now. */
  async months(): Promise<string[]> {
    const db = this.db;
    const now = this.app.now();
    let first: number | null = null;
    if (db) {
      first = await db.saleTimeFrom(0);
      const arch = await db.archiveMonths();
      if (arch.length) first = Math.min(first ?? Infinity, monthStartOf(arch[0] as string));
    } else first = this.app.allSales()[0]?.createdAt ?? null;
    if (first === null) return [];
    const out: string[] = [];
    for (let m = monthRange(first)[0]; m <= now; m = monthRange(m)[1]) out.push(monthKey(m));
    return out.reverse();
  }

  /* ---------- self-check ---------- */

  /** Reads every record and reports what is wrong (nothing changes). */
  async selfCheck(): Promise<{ sales: number; bad: number; archived: number; badArchive: number; config: boolean }> {
    const db = this.db;
    if (!db) return { sales: this.app.sales.length, bad: 0, archived: 0, badArchive: 0, config: !!this.app.cfg.address };
    await this.app.deps.store.flush();
    let sales = 0;
    let bad = 0;
    await db.eachSale((s) => {
      sales++;
      if (!isSale(s)) bad++;
    });
    const total = await db.countSales();
    if (total !== sales) bad += Math.abs(total - sales);
    let archived = 0;
    let badArchive = 0;
    for (const k of await db.archiveMonths()) {
      const rec = await db.getArchive(k);
      if (!rec || !Array.isArray(rec.sales) || rec.count !== rec.sales.length) {
        badArchive++;
        continue;
      }
      archived += rec.count;
      badArchive += rec.sales.filter((s) => !isSale(s)).length;
    }
    const cfg = await db.get('config');
    return { sales, bad, archived, badArchive, config: !!sanitizeConfig(cfg).address };
  }
}

/** "1.2 MB" */
export function bytes(n: number): string {
  if (n < 1024) return fmtNum(n) + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 ** 3).toFixed(1) + ' GB';
}

/** Deflate (when the browser can) and base64url. "z" + data when compressed, "j" + data when not. */
async function packText(text: string): Promise<string> {
  const raw = new TextEncoder().encode(text);
  const CS = (globalThis as { CompressionStream?: new (f: string) => GenericTransformStream }).CompressionStream;
  if (CS) {
    try {
      const out = await new Response(new Blob([raw]).stream().pipeThrough(new CS('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer();
      return 'z' + b64url(new Uint8Array(out));
    } catch {
      /* fall through */
    }
  }
  return 'j' + b64url(raw);
}
async function unpackText(code: string): Promise<string> {
  const kind = code[0];
  const data = fromB64url(code.slice(1));
  if (kind === 'j') return new TextDecoder().decode(data);
  const DS = (globalThis as { DecompressionStream?: new (f: string) => GenericTransformStream }).DecompressionStream;
  if (kind !== 'z' || !DS) throw new Error('cannot read this code here');
  const out = await new Response(new Blob([data as unknown as ArrayBuffer]).stream().pipeThrough(new DS('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer();
  return new TextDecoder().decode(out);
}
function b64url(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

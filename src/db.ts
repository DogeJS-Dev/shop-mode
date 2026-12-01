/**
 * Where the Shop keeps its data from 0.6: one IndexedDB database per browser profile (per installed app on
 * iPhone and iPad), "dogejs-shop", schema version 1:
 *
 *   kv        settings ("config"), the catalogue ("catalogue"), staff ("staff"), bookkeeping ("meta")
 *   sales     one record per sale, key = the sale's id; indexes: createdAt, status
 *   archive   one record per archived month ("2026-07"): its sales packed together, still searchable
 *   snapshots safety copies taken before a restore or an upgrade (the last 3)
 *   photos    0.8 (version 2): item photos, key = the item's id, value = a small image as a data URL
 *
 * IndexedDB has room for far more than localStorage (which is about 5 MB and was the 0.5 store), writes in
 * transactions (all or nothing) and reads a day or a month through an index without loading everything.
 * MemoryDb is the same interface in memory: tests, and the fallback when IndexedDB cannot be opened (the till
 * then says plainly that nothing is being saved).
 */
import type { Sale } from './sale.js';

export const DB_NAME = 'dogejs-shop';
/** 1 = Shop 0.6 and 0.7; 2 = 0.8 (adds the photos store; nothing else changes). */
export const DB_VERSION = 2;

export interface ArchiveMonth {
  /** "2026-07" */
  month: string;
  /** First and last sale time in it (ms). */
  from: number;
  to: number;
  count: number;
  sales: Sale[];
}
export interface Snapshot {
  at: number;
  /** A full backup file's text. */
  text: string;
  reason: string;
}

export interface ShopDb {
  readonly kind: 'idb' | 'memory';
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  putSales(list: readonly Sale[]): Promise<void>;
  getSale(id: string): Promise<Sale | undefined>;
  /** Sales with from <= createdAt < to, oldest first. */
  salesBetween(from: number, to: number): Promise<Sale[]>;
  /** Waiting and expired sales (still open for a payment or a Mark as paid). */
  openSales(): Promise<Sale[]>;
  countSales(): Promise<number>;
  /** Walks sales by time (newest first with reverse); stop by returning false. */
  eachSale(fn: (s: Sale) => boolean | void, opts?: { from?: number; to?: number; reverse?: boolean }): Promise<void>;
  /** The time of the newest sale before `t`, or of the oldest sale at or after `t` (null: none). */
  saleTimeBefore(t: number): Promise<number | null>;
  saleTimeFrom(t: number): Promise<number | null>;
  deleteSales(ids: readonly string[]): Promise<void>;
  clearSales(): Promise<void>;
  putArchive(m: ArchiveMonth): Promise<void>;
  getArchive(month: string): Promise<ArchiveMonth | undefined>;
  archiveMonths(): Promise<string[]>;
  deleteArchive(month: string): Promise<void>;
  clearArchive(): Promise<void>;
  putSnapshot(s: Snapshot): Promise<void>;
  snapshots(): Promise<Snapshot[]>;
  /** 0.8: item photos (data URLs), by item id. */
  photos(): Promise<Record<string, string>>;
  putPhoto(id: string, data: string): Promise<void>;
  delPhoto(id: string): Promise<void>;
  close(): void;
}

/* ---------------- IndexedDB ---------------- */

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
  });
}

/** Creates or upgrades the schema. Each version step only adds; nothing is ever dropped. */
export function upgradeSchema(db: IDBDatabase, oldVersion: number, tx: IDBTransaction | null): void {
  if (oldVersion < 1) {
    db.createObjectStore('kv');
    const s = db.createObjectStore('sales', { keyPath: 'id' });
    s.createIndex('createdAt', 'createdAt');
    s.createIndex('status', 'status');
    db.createObjectStore('archive', { keyPath: 'month' });
    db.createObjectStore('snapshots', { keyPath: 'at' });
  }
  if (oldVersion < 2) db.createObjectStore('photos');
  void tx;
}

export class IdbDb implements ShopDb {
  readonly kind = 'idb' as const;
  private constructor(private readonly db: IDBDatabase) {
    // Another tab upgrading the schema: close so it can go ahead (this tab reloads into the new version).
    db.onversionchange = () => db.close();
  }

  static async open(factory: IDBFactory = indexedDB, name = DB_NAME): Promise<IdbDb> {
    const r = factory.open(name, DB_VERSION);
    r.onupgradeneeded = (e) => upgradeSchema(r.result, e.oldVersion, r.transaction);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('IndexedDB could not be opened'));
      r.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
    });
    return new IdbDb(db);
  }

  private store(name: string, mode: IDBTransactionMode = 'readonly'): [IDBObjectStore, IDBTransaction] {
    const tx = this.db.transaction(name, mode);
    return [tx.objectStore(name), tx];
  }

  async get<T>(key: string): Promise<T | undefined> {
    const [s] = this.store('kv');
    return (await req(s.get(key))) as T | undefined;
  }
  async set(key: string, value: unknown): Promise<void> {
    const [s, tx] = this.store('kv', 'readwrite');
    s.put(value, key);
    await done(tx);
  }
  async del(key: string): Promise<void> {
    const [s, tx] = this.store('kv', 'readwrite');
    s.delete(key);
    await done(tx);
  }
  async putSales(list: readonly Sale[]): Promise<void> {
    if (!list.length) return;
    const [s, tx] = this.store('sales', 'readwrite');
    for (const x of list) s.put(x);
    await done(tx);
  }
  async getSale(id: string): Promise<Sale | undefined> {
    const [s] = this.store('sales');
    return (await req(s.get(id))) as Sale | undefined;
  }
  async salesBetween(from: number, to: number): Promise<Sale[]> {
    if (!(to > from)) return [];
    const [s] = this.store('sales');
    return (await req(s.index('createdAt').getAll(IDBKeyRange.bound(from, to, false, true)))) as Sale[];
  }
  async openSales(): Promise<Sale[]> {
    const [s] = this.store('sales');
    const ix = s.index('status');
    const [a, b] = await Promise.all([req(ix.getAll('waiting')), req(ix.getAll('expired'))]);
    return ([...a, ...b] as Sale[]).sort((x, y) => x.createdAt - y.createdAt);
  }
  async countSales(): Promise<number> {
    const [s] = this.store('sales');
    return req(s.count());
  }
  eachSale(fn: (s: Sale) => boolean | void, opts: { from?: number; to?: number; reverse?: boolean } = {}): Promise<void> {
    const [s] = this.store('sales');
    const range = opts.from !== undefined && opts.to !== undefined ? IDBKeyRange.bound(opts.from, opts.to, false, true) : opts.from !== undefined ? IDBKeyRange.lowerBound(opts.from) : opts.to !== undefined ? IDBKeyRange.upperBound(opts.to, true) : undefined;
    const r = s.index('createdAt').openCursor(range ?? null, opts.reverse ? 'prev' : 'next');
    return new Promise((resolve, reject) => {
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const c = r.result;
        if (!c) return resolve();
        if (fn(c.value as Sale) === false) return resolve();
        c.continue();
      };
    });
  }
  private async edge(range: IDBKeyRange, dir: IDBCursorDirection): Promise<number | null> {
    const [s] = this.store('sales');
    const c = await req(s.index('createdAt').openKeyCursor(range, dir));
    return c ? (c.key as number) : null;
  }
  saleTimeBefore(t: number): Promise<number | null> {
    return this.edge(IDBKeyRange.upperBound(t, true), 'prev');
  }
  saleTimeFrom(t: number): Promise<number | null> {
    return this.edge(IDBKeyRange.lowerBound(t), 'next');
  }
  async deleteSales(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const [s, tx] = this.store('sales', 'readwrite');
    for (const id of ids) s.delete(id);
    await done(tx);
  }
  async clearSales(): Promise<void> {
    const [s, tx] = this.store('sales', 'readwrite');
    s.clear();
    await done(tx);
  }
  async putArchive(m: ArchiveMonth): Promise<void> {
    const [s, tx] = this.store('archive', 'readwrite');
    s.put(m);
    await done(tx);
  }
  async getArchive(month: string): Promise<ArchiveMonth | undefined> {
    const [s] = this.store('archive');
    return (await req(s.get(month))) as ArchiveMonth | undefined;
  }
  async archiveMonths(): Promise<string[]> {
    const [s] = this.store('archive');
    return ((await req(s.getAllKeys())) as string[]).sort();
  }
  async deleteArchive(month: string): Promise<void> {
    const [s, tx] = this.store('archive', 'readwrite');
    s.delete(month);
    await done(tx);
  }
  async clearArchive(): Promise<void> {
    const [s, tx] = this.store('archive', 'readwrite');
    s.clear();
    await done(tx);
  }
  async putSnapshot(snap: Snapshot): Promise<void> {
    const [s, tx] = this.store('snapshots', 'readwrite');
    s.put(snap);
    const keys = (await req(s.getAllKeys())) as number[];
    for (const k of keys.sort((a, b) => b - a).slice(3)) s.delete(k);
    await done(tx);
  }
  async snapshots(): Promise<Snapshot[]> {
    const [s] = this.store('snapshots');
    return ((await req(s.getAll())) as Snapshot[]).sort((a, b) => b.at - a.at);
  }
  async photos(): Promise<Record<string, string>> {
    const [s] = this.store('photos');
    const [keys, vals] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
    const out: Record<string, string> = {};
    (keys as string[]).forEach((k, i) => (out[k] = vals[i] as string));
    return out;
  }
  async putPhoto(id: string, data: string): Promise<void> {
    const [s, tx] = this.store('photos', 'readwrite');
    s.put(data, id);
    await done(tx);
  }
  async delPhoto(id: string): Promise<void> {
    const [s, tx] = this.store('photos', 'readwrite');
    s.delete(id);
    await done(tx);
  }
  close(): void {
    this.db.close();
  }
}

/* ---------------- in memory ---------------- */

const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export class MemoryDb implements ShopDb {
  readonly kind = 'memory' as const;
  kv = new Map<string, unknown>();
  sales = new Map<string, Sale>();
  archive = new Map<string, ArchiveMonth>();
  snaps: Snapshot[] = [];
  /** Tests: make the next writes fail (QuotaExceededError). */
  failWrites = false;
  private check(): void {
    if (this.failWrites) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  }
  private sorted(): Sale[] {
    return [...this.sales.values()].sort((a, b) => a.createdAt - b.createdAt);
  }
  async get<T>(key: string): Promise<T | undefined> {
    return copy(this.kv.get(key)) as T | undefined;
  }
  async set(key: string, value: unknown): Promise<void> {
    this.check();
    this.kv.set(key, copy(value));
  }
  async del(key: string): Promise<void> {
    this.kv.delete(key);
  }
  async putSales(list: readonly Sale[]): Promise<void> {
    this.check();
    for (const s of list) this.sales.set(s.id, copy(s));
  }
  async getSale(id: string): Promise<Sale | undefined> {
    return copy(this.sales.get(id));
  }
  async salesBetween(from: number, to: number): Promise<Sale[]> {
    return copy(this.sorted().filter((s) => s.createdAt >= from && s.createdAt < to));
  }
  async openSales(): Promise<Sale[]> {
    return copy(this.sorted().filter((s) => s.status === 'waiting' || s.status === 'expired'));
  }
  async countSales(): Promise<number> {
    return this.sales.size;
  }
  async eachSale(fn: (s: Sale) => boolean | void, opts: { from?: number; to?: number; reverse?: boolean } = {}): Promise<void> {
    let list = this.sorted().filter((s) => (opts.from === undefined || s.createdAt >= opts.from) && (opts.to === undefined || s.createdAt < opts.to));
    if (opts.reverse) list = list.reverse();
    for (const s of list) if (fn(copy(s)) === false) return;
  }
  async saleTimeBefore(t: number): Promise<number | null> {
    const l = this.sorted().filter((s) => s.createdAt < t);
    return l.length ? (l[l.length - 1] as Sale).createdAt : null;
  }
  async saleTimeFrom(t: number): Promise<number | null> {
    return this.sorted().find((s) => s.createdAt >= t)?.createdAt ?? null;
  }
  async deleteSales(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.sales.delete(id);
  }
  async clearSales(): Promise<void> {
    this.sales.clear();
  }
  async putArchive(m: ArchiveMonth): Promise<void> {
    this.check();
    this.archive.set(m.month, copy(m));
  }
  async getArchive(month: string): Promise<ArchiveMonth | undefined> {
    return copy(this.archive.get(month));
  }
  async archiveMonths(): Promise<string[]> {
    return [...this.archive.keys()].sort();
  }
  async deleteArchive(month: string): Promise<void> {
    this.archive.delete(month);
  }
  async clearArchive(): Promise<void> {
    this.archive.clear();
  }
  async putSnapshot(s: Snapshot): Promise<void> {
    this.check();
    this.snaps = [s, ...this.snaps].sort((a, b) => b.at - a.at).slice(0, 3);
  }
  async snapshots(): Promise<Snapshot[]> {
    return this.snaps.slice();
  }
  pics = new Map<string, string>();
  async photos(): Promise<Record<string, string>> {
    return Object.fromEntries(this.pics);
  }
  async putPhoto(id: string, data: string): Promise<void> {
    this.check();
    this.pics.set(id, data);
  }
  async delPhoto(id: string): Promise<void> {
    this.pics.delete(id);
  }
  close(): void {
    /* nothing */
  }
}

/** True for the errors a full disk or a quota gives (every engine names it a little differently). */
export function isQuotaError(e: unknown): boolean {
  const n = (e as { name?: string } | null)?.name ?? '';
  return n === 'QuotaExceededError' || n === 'NS_ERROR_DOM_QUOTA_REACHED' || /quota/i.test(String((e as Error | null)?.message ?? ''));
}

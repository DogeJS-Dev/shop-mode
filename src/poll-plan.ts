/**
 * When the till looks for a waiting sale's payment, and how it stays inside the free public service's
 * allowance (BlockCypher: 3 a second, 100 an hour, 1000 a day per connection, shared by every DogeJS page).
 *
 * Schedule for a waiting sale: one check as soon as the sale starts (it also notes what was already on the
 * address), every 15 s for the first 2 minutes, then every 30 s until the sale times out (15 minutes by
 * default); a sale whose payment was seen is checked every 30 s for its confirmations, for up to an hour.
 * With the free service, on top of that: at most 80 checks by this till in any rolling hour and 800 in any
 * rolling day (20 an hour stay free for other DogeJS pages), and once 60 were used in the last hour the gap
 * grows to 60 s. "Check now" may use 10 more an hour. One check is one request (two when the chain tip is
 * needed for a confirmed payment, and the tip is cached for a minute).
 */
import { CONFIRMING_MAX_MS, expiresAt, type Sale } from './sale.js';

export interface PollPlan {
  /** Gap between checks for a sale younger than `fastForMs`. */
  fastMs: number;
  fastForMs: number;
  /** Gap after that, and for sales whose payment was seen (waiting for confirmations). */
  slowMs: number;
  /** Free service only: most requests by this till in any rolling hour and day. */
  hourCap?: number;
  dayCap?: number;
  /** After this many requests in the last hour the gap is at least `softGapMs`. */
  softHour?: number;
  softGapMs?: number;
  /** Extra requests an hour (and a day) that "Check now" may use above the caps. */
  manualReserve?: number;
}

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export const FREE_PLAN: PollPlan = { fastMs: 15_000, fastForMs: 120_000, slowMs: 30_000, hourCap: 80, dayCap: 800, softHour: 60, softGapMs: 60_000, manualReserve: 10 };
/** Your own server has no allowance to respect. */
export const SERVER_PLAN: PollPlan = { fastMs: 5_000, fastForMs: 120_000, slowMs: 10_000 };
export const DEMO_PLAN: PollPlan = { fastMs: 800, fastForMs: Infinity, slowMs: 800 };
/** Smallest gap between two "Check now" taps. */
export const CHECK_NOW_GAP_MS = 5_000;

export interface LedgerStore {
  get(): string | null;
  set(v: string): void;
}

/** The till's own count of requests to the free service, as a sliding log (kept for a day, saved between visits). */
export class PollLedger {
  private t: number[] = [];
  constructor(private readonly store?: LedgerStore, private readonly now: () => number = Date.now) {
    try {
      const v = JSON.parse(store?.get() ?? '[]') as unknown;
      if (Array.isArray(v)) this.t = v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
    } catch {
      this.t = [];
    }
    this.prune(this.now());
  }
  private prune(at: number): void {
    const from = at - DAY_MS;
    let i = 0;
    while (i < this.t.length && (this.t[i] as number) <= from) i++;
    if (i) this.t = this.t.slice(i);
  }
  record(n = 1, at = this.now()): void {
    if (n <= 0) return;
    for (let k = 0; k < n; k++) this.t.push(at);
    this.t.sort((a, b) => a - b);
    this.prune(at);
    try {
      this.store?.set(JSON.stringify(this.t));
    } catch {
      /* storage full or blocked: the log still works for this page */
    }
  }
  /** Requests in the window (at - windowMs, at]. A clock set back counts future entries as now. */
  used(windowMs: number, at = this.now()): number {
    let n = 0;
    for (const x of this.t) if (x > at - windowMs) n++;
    return n;
  }
  /** Earliest time at or after `at` when `cost` more requests keep both windows within their caps. */
  fitsAt(cost: number, hourCap: number, dayCap: number, at = this.now()): number {
    let when = at;
    for (const [ms, cap] of [[HOUR_MS, hourCap], [DAY_MS, dayCap]] as const) {
      if (cost > cap) return Infinity;
      const inWin = this.t.filter((x) => x > at - ms);
      const over = inWin.length + cost - cap;
      if (over > 0) when = Math.max(when, Math.max(at, (inWin[over - 1] as number)) + ms + 1);
    }
    return when;
  }
  all(): readonly number[] {
    return this.t;
  }
}

/** The part of a sale the planner looks at. */
export type PlanSale = Pick<Sale, 'id' | 'createdAt' | 'expiresAt' | 'txid' | 'status'>;

/** True while the till should keep looking for this sale's payment on its own. */
export function stillChecking(s: PlanSale, now: number): boolean {
  if (s.status !== 'waiting') return false;
  if (s.txid) return now - s.createdAt < Math.max(CONFIRMING_MAX_MS, expiresAt(s) - s.createdAt);
  return now < expiresAt(s);
}

export interface NextCheckInput {
  sales: readonly PlanSale[];
  /** When the last check started (0 = never). */
  lastCheckAt: number;
  /** Sales that have had their first check. */
  checked: ReadonlySet<string>;
  now: number;
  plan: PollPlan;
  ledger?: PollLedger;
  /** Requests the next check may cost (2 when the tip may be needed). */
  cost?: number;
}

/** When the next automatic check is due, or null when no sale needs one. */
export function nextCheckAt(o: NextCheckInput): number | null {
  const live = o.sales.filter((s) => stillChecking(s, o.now));
  if (live.length === 0) return null;
  let due: number;
  if (live.some((s) => !o.checked.has(s.id))) due = o.now;
  else {
    let gap = Infinity;
    for (const s of live) gap = Math.min(gap, s.txid ? o.plan.slowMs : o.now - s.createdAt < o.plan.fastForMs ? o.plan.fastMs : o.plan.slowMs);
    due = Math.max(o.now, o.lastCheckAt + gap);
  }
  const p = o.plan;
  if (o.ledger && p.hourCap !== undefined && p.dayCap !== undefined) {
    if (p.softHour !== undefined && p.softGapMs !== undefined && o.ledger.used(HOUR_MS, o.now) >= p.softHour) due = Math.max(due, o.lastCheckAt + p.softGapMs);
    due = o.ledger.fitsAt(o.cost ?? 1, p.hourCap, p.dayCap, due);
  }
  return due;
}

/** When a "Check now" tap may send a request (now, or the time the allowance frees up). */
export function checkNowAt(o: { now: number; lastManualAt: number; plan: PollPlan; ledger?: PollLedger; cost?: number }): number {
  let at = Math.max(o.now, o.lastManualAt + CHECK_NOW_GAP_MS);
  const p = o.plan;
  if (o.ledger && p.hourCap !== undefined && p.dayCap !== undefined) {
    const r = p.manualReserve ?? 0;
    at = o.ledger.fitsAt(o.cost ?? 1, p.hourCap + r, p.dayCap + r, at);
  }
  return at;
}

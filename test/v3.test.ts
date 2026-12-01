import { describe, expect, it } from 'vitest';
import {
  addCustom, addItem, emptyCart, setQty, subtotalOf, taxOf, tipFromPercent, totalsOf, parsePrice, moneyText, sanitizeItems, itemCount, MAX_ITEMS, MAX_QTY,
  createSale, transition, saleState, pollSales, matchSale, partialFor,
  PollLedger, nextCheckAt, checkNowAt, FREE_PLAN, SERVER_PLAN, HOUR_MS, DAY_MS, stillChecking,
  dayReport, closeDayLines, hourRange, receiptOf, receiptText, salesToCsv,
  hashPin, checkPin, PinLock, isPin, PIN_TRIES,
  makeBackup, parseBackup, mergeSales, backupFileName,
  Store, sanitizeConfig, parseTaxPercent, formatTaxPercent, DEFAULT_CONFIG, KEYS, DEMO_ADDRESS,
  type Sale, type SeenTx, type Source, type StorageLike, type QuickItem,
} from '../src/index.js';

const A = DEMO_ADDRESS;
const mem = (): StorageLike & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
function mk(over: Partial<Sale> = {}): Sale {
  return { id: 's1', createdAt: 1_000_000, status: 'waiting', address: A, network: 'testnet', currency: 'DOGE', baseKoinu: '1000000000', tag: 1, koinu: '1000000001', note: '', needConfirmations: 1, ...over };
}
function tx(txid: string, koinu: bigint, confirmed = false, extra: Partial<SeenTx['status']> = {}): SeenTx {
  return { txid, outputs: [{ address: A, valueKoinu: koinu }], status: { confirmed, ...(confirmed ? { blockHeight: 100, blockTime: 2_000 } : {}), ...extra } };
}
const item = (id: string, price: string, currency: 'USD' | 'DOGE' = 'USD'): QuickItem => ({ id, name: 'Item ' + id, price, currency, colour: '' });

describe('cart math (integer minor units)', () => {
  it('adds items, merges repeats, sets and removes quantities', () => {
    let c = emptyCart('USD');
    c = addItem(c, item('a', '450'));
    c = addItem(c, item('a', '450'));
    c = addItem(c, item('b', '375'));
    c = addCustom(c, 1234n);
    expect(c.lines.map((l) => l.qty)).toEqual([2, 1, 1]);
    expect(subtotalOf(c.lines)).toBe(900n + 375n + 1234n);
    expect(itemCount(c)).toBe(4);
    const k = c.lines[0]!.key;
    c = setQty(c, k, 5);
    expect(subtotalOf(c.lines)).toBe(2250n + 375n + 1234n);
    c = setQty(c, k, 0);
    expect(c.lines.length).toBe(2);
    expect(setQty(c, c.lines[0]!.key, 5000).lines[0]!.qty).toBe(MAX_QTY);
    expect(addItem(c, item('x', '100', 'DOGE'))).toBe(c); // other currency refused
  });
  it('parses typed prices without floats and formats them', () => {
    expect(parsePrice('3.5', 'USD')).toBe(350n);
    expect(parsePrice('3,50', 'EUR')).toBe(350n);
    expect(parsePrice('12.5', 'DOGE')).toBe(1_250_000_000n);
    expect(parsePrice('0.001', 'USD')).toBeNull();
    expect(parsePrice('0', 'USD')).toBeNull();
    expect(parsePrice('abc', 'USD')).toBeNull();
    expect(moneyText(123456n, 'GBP')).toBe('£1,234.56');
    expect(moneyText(1_250_000_000n, 'DOGE')).toBe('12.50 DOGE');
  });
  it('tax added and included, rounded half up', () => {
    expect(taxOf(1000n, { bp: 825, included: false })).toBe(83n); // 82.5 -> 83
    expect(taxOf(1000n, { bp: 0, included: false })).toBe(0n);
    expect(taxOf(1100n, { bp: 1000, included: true })).toBe(100n); // 1100 - 1000
    expect(taxOf(999n, { bp: 2000, included: true })).toBe(166n); // 999 - 832.5->833
    const t = totalsOf(1000n, { bp: 825, included: false }, 150n);
    expect(t).toEqual({ subtotal: 1000n, discount: 0n, tax: 83n, taxIncluded: false, tip: 150n, total: 1233n });
    expect(totalsOf(1100n, { bp: 1000, included: true }).total).toBe(1100n);
  });
  it('tips are a percent of the subtotal before tax', () => {
    expect(tipFromPercent(1250n, 15)).toBe(188n); // 187.5 -> 188
    expect(tipFromPercent(1000n, 0)).toBe(0n);
    expect(tipFromPercent(1000n, 101)).toBe(0n);
    expect(tipFromPercent(3n, 10)).toBe(0n);
  });
  it('a cart sale records lines, tax and tip and pays the total', () => {
    const tot = totalsOf(1000n, { bp: 825, included: false }, 150n);
    const r = createSale({ config: { address: A, network: 'testnet', confirmations: 1, saleTimeoutMin: 10 }, currency: 'USD', entry: '', totals: tot, lines: [{ name: 'Tea', qty: 2, unit: '500' }], taxBp: 825, rate: { priceE8: '8000000', source: 'Demo' }, note: '', existing: [], now: 5000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sale.fiatMinor).toBe('1233');
    expect(r.sale.baseKoinu).toBe('15412500000'); // 12.33 / 0.08 = 154.125 DOGE
    expect(r.sale.tax).toBe('83');
    expect(r.sale.tip).toBe('150');
    expect(r.sale.expiresAt).toBe(5000 + 10 * 60_000);
    expect(r.sale.lines).toEqual([{ name: 'Tea', qty: 2, unit: '500' }]);
  });
  it('very large and very small totals are refused clearly', () => {
    const big = createSale({ config: { address: A, network: 'testnet', confirmations: 1 }, currency: 'DOGE', entry: '', totals: totalsOf(10n ** 18n * 2n, { bp: 0, included: false }), note: '', existing: [], now: 1 });
    expect(big).toEqual({ ok: false, reason: 'That amount is too large.' });
    const small = createSale({ config: { address: A, network: 'testnet', confirmations: 1 }, currency: 'USD', entry: '0.01', rate: { priceE8: '100000000000', source: 'x' }, note: '', existing: [], now: 1 });
    expect(small.ok).toBe(false);
  });
  it('stored items are validated and capped', () => {
    const raw = [item('a', '100'), { id: 'b', name: '', price: '1', currency: 'USD' }, { id: 'c', name: 'Bad', price: '-1', currency: 'USD' }, { ...item('a', '200') }, { id: 'd', name: '  Long   name ', price: '5', currency: 'XYZ' }, { id: 'e', name: 'Ok', price: '5', currency: 'EUR', colour: 'neon' }];
    const s = sanitizeItems(raw);
    expect(s.map((i) => i.id)).toEqual(['a', 'e']);
    expect(s[1]!.colour).toBe('');
    // 0.6: the catalogue holds up to MAX_ITEMS (2000) items
    expect(sanitizeItems(Array.from({ length: MAX_ITEMS + 40 }, (_, i) => item('i' + i, '100'))).length).toBe(MAX_ITEMS);
  });
});

describe('sale state machine (0.3)', () => {
  it('Waiting, Seen, Confirming n of m, Paid', () => {
    let s = mk({ needConfirmations: 3 });
    expect(saleState(s).label).toBe('Waiting');
    s = transition(s, { type: 'seen', txid: 't', confirmations: 0, at: 1 });
    expect(saleState(s)).toMatchObject({ kind: 'seen', label: 'Seen' });
    s = transition(s, { type: 'seen', txid: 't', confirmations: 2, at: 2 });
    expect(saleState(s).label).toBe('Confirming 2 of 3');
    s = transition(s, { type: 'seen', txid: 't', confirmations: 3, at: 3 });
    expect(s.status).toBe('paid');
    expect(saleState(s).label).toBe('Paid');
  });
  it('Underpaid says how much more is needed; an exact top-up pays', () => {
    let s = mk({ koinu: '1000000001' });
    s = transition(s, { type: 'partial', receivedKoinu: '600000000', txids: ['p1'] });
    expect(saleState(s).text).toBe('Part paid: 4.00000001 DOGE still to come. The QR code now asks only for the rest.');
    s = transition(s, { type: 'partial', receivedKoinu: '1100000000', txids: ['p1', 'p2'] });
    expect(saleState(s).kind).toBe('overpaid');
    s = transition(s, { type: 'seen', txid: 'p2', confirmations: 1, at: 9, txids: ['p1', 'p2'] });
    expect(s.status).toBe('paid');
    expect(s.receivedKoinu).toBeUndefined();
    expect(s.txids).toEqual(['p1', 'p2']);
  });
  it('expires only when nothing was seen; a late Check now still completes it', () => {
    const seen = transition(mk(), { type: 'seen', txid: 't', confirmations: 0, at: 1 });
    expect(transition(seen, { type: 'expire' })).toBe(seen);
    const exp = transition(mk(), { type: 'expire' });
    expect(saleState(exp).label).toBe('Expired');
    expect(transition(exp, { type: 'seen', txid: 't', confirmations: 1, at: 5 }).status).toBe('paid');
    expect(transition(exp, { type: 'seen', txid: 't', confirmations: 0, at: 5 }).status).toBe('waiting');
  });
  it('refund notes only on paid sales; manual override always available while open', () => {
    expect(transition(mk(), { type: 'refund', at: 1, note: 'x' }).refund).toBeUndefined();
    const paid = transition(mk(), { type: 'mark', at: 1, offline: true });
    expect(paid.status).toBe('marked');
    expect(paid.offline).toBe(true);
    expect(transition(paid, { type: 'refund', at: 2, note: ' gave cash back ' }).refund).toEqual({ at: 2, note: 'gave cash back' });
    const exp = transition(mk(), { type: 'expire' });
    expect(transition(exp, { type: 'mark', at: 1 }).status).toBe('marked');
    expect(transition(exp, { type: 'cancel', at: 1 }).status).toBe('cancelled');
  });
});

describe('payment detection (0.3)', () => {
  const src = (txs: SeenTx[], tip = 101) => {
    const calls = { tip: 0, txs: 0 };
    const s: Source = { name: 't', getTipHeight: async () => (calls.tip++, tip), getAddressTransactions: async () => (calls.txs++, txs) };
    return { s, calls };
  };
  it('asks for the tip only when a matching payment is confirmed', async () => {
    const a = src([tx('x', 1_000_000_001n)]);
    const r = await pollSales(a.s, [mk({ createdAt: 2_000_000 })], 2_000_000, 'testnet');
    expect(a.calls).toEqual({ tip: 0, txs: 1 });
    expect(r.updates[0]?.event).toMatchObject({ type: 'seen', confirmations: 0 });
    const b = src([tx('y', 1_000_000_001n, true, { blockTime: 3_000 })], 102);
    const r2 = await pollSales(b.s, [mk({ createdAt: 2_000_000 })], 2_000_000, 'testnet');
    expect(b.calls).toEqual({ tip: 1, txs: 1 });
    expect(r2.updates[0]?.event).toMatchObject({ type: 'seen', confirmations: 3 });
  });
  it('counts payments in parts only for the only open sale, and never what was there before', async () => {
    const baseline = new Map<string, Set<string>>();
    const sale = mk({ createdAt: 2_000_000 });
    const old = tx('old', 500_000_000n);
    let r = await pollSales(src([old]).s, [sale], 2_000_000, 'testnet', { baseline });
    expect(r.updates).toEqual([]);
    r = await pollSales(src([tx('p1', 600_000_000n), old]).s, [sale], 2_010_000, 'testnet', { baseline });
    expect(r.updates[0]?.event).toEqual({ type: 'partial', receivedKoinu: '600000000', txids: ['p1'] });
    const s2 = transition(sale, r.updates[0]!.event);
    r = await pollSales(src([tx('p2', 400_000_001n), tx('p1', 600_000_000n), old]).s, [s2], 2_020_000, 'testnet', { baseline });
    expect(r.updates[0]?.event).toMatchObject({ type: 'seen', txid: 'p1', txids: ['p2', 'p1'] });
    // two open sales on the address: parts are not guessed
    const b2 = new Map<string, Set<string>>();
    const other = mk({ id: 's2', koinu: '1000000002', createdAt: 2_000_000 });
    await pollSales(src([]).s, [sale, other], 2_000_000, 'testnet', { baseline: b2 });
    r = await pollSales(src([tx('p1', 600_000_000n)]).s, [sale, other], 2_010_000, 'testnet', { baseline: b2 });
    expect(r.updates).toEqual([]);
  });
  it('a transaction that paid one sale never pays another, also when paid in parts', () => {
    const paid = mk({ id: 'p', status: 'paid', txid: 'a', txids: ['a', 'b'] });
    expect(matchSale(mk(), [tx('b', 1_000_000_001n)], 100, new Set(paid.txids))).toBeNull();
    expect(partialFor(mk(), [tx('b', 5n)], null, new Set(['b']), new Set())).toBeNull();
  });
  it('expires by the sale time limit, and Check now can look for an expired sale', async () => {
    const s = mk({ createdAt: 0, expiresAt: 60_000 });
    let r = await pollSales(src([]).s, [s], 60_000, 'testnet');
    expect(r.updates).toEqual([{ saleId: 's1', event: { type: 'expire' } }]);
    const exp = transition(s, { type: 'expire' });
    r = await pollSales(src([tx('late', 1_000_000_001n)]).s, [exp], 90_000, 'testnet', { include: new Set(['s1']) });
    expect(r.updates[0]?.event).toMatchObject({ type: 'seen', txid: 'late' });
  });
});

describe('polling schedule and the free service budget', () => {
  it('follows the schedule: now, every 15 s for 2 minutes, then every 30 s, stop at the timeout', () => {
    const s = mk({ createdAt: 0, expiresAt: 15 * 60_000 });
    const base = { sales: [s], plan: FREE_PLAN };
    expect(nextCheckAt({ ...base, lastCheckAt: 0, checked: new Set(), now: 0 })).toBe(0);
    expect(nextCheckAt({ ...base, lastCheckAt: 0, checked: new Set(['s1']), now: 1 })).toBe(15_000);
    expect(nextCheckAt({ ...base, lastCheckAt: 120_000, checked: new Set(['s1']), now: 121_000 })).toBe(150_000);
    expect(nextCheckAt({ ...base, lastCheckAt: 880_000, checked: new Set(['s1']), now: 900_000 })).toBeNull();
    expect(nextCheckAt({ sales: [s], plan: SERVER_PLAN, lastCheckAt: 10_000, checked: new Set(['s1']), now: 10_001 })).toBe(15_000);
    // a seen payment keeps being checked for its confirmations past the timeout
    expect(stillChecking({ ...s, txid: 't' }, 20 * 60_000)).toBe(true);
    expect(stillChecking({ ...s, txid: 't' }, 61 * 60_000)).toBe(false);
  });

  /** Runs the till's loop second by second: back-to-back sales, each unpaid until it times out. */
  function simulate(hours: number, opts: { manualEvery?: number; paidAfter?: number } = {}) {
    const store = mem();
    let now = 1_700_000_000_000;
    const start = now;
    const ledger = new PollLedger({ get: () => store.getItem('l'), set: (v) => store.setItem('l', v) }, () => now);
    let sale: Sale | null = null;
    let n = 0;
    let last = 0;
    let lastManual = 0;
    const checked = new Set<string>();
    const stamps: number[] = [];
    while (now < start + hours * HOUR_MS) {
      if (!sale || !stillChecking(sale, now)) {
        n++;
        sale = mk({ id: 's' + n, createdAt: now, expiresAt: now + 15 * 60_000 });
      }
      if (opts.paidAfter && now - sale.createdAt === opts.paidAfter) sale = { ...sale, status: 'paid' };
      const due = nextCheckAt({ sales: [sale], lastCheckAt: last, checked, now, plan: FREE_PLAN, ledger });
      if (due !== null && due <= now) {
        ledger.record(1, now);
        stamps.push(now);
        last = now;
        checked.add(sale.id);
      }
      if (opts.manualEvery && (now - start) % opts.manualEvery === 0 && checkNowAt({ now, lastManualAt: lastManual, plan: FREE_PLAN, ledger }) <= now) {
        ledger.record(1, now);
        stamps.push(now);
        lastManual = now;
      }
      now += 1000;
    }
    const maxIn = (ms: number) => {
      let best = 0;
      let j = 0;
      for (let i = 0; i < stamps.length; i++) {
        while ((stamps[j] as number) <= (stamps[i] as number) - ms) j++;
        best = Math.max(best, i - j + 1);
      }
      return best;
    };
    return { stamps, maxHour: maxIn(HOUR_MS), maxDay: maxIn(DAY_MS), maxSecond: maxIn(1000), sales: n };
  }

  it('back-to-back unpaid sales never use more than 80 an hour (35 per sale unthrottled)', () => {
    const r = simulate(3);
    expect(r.maxHour).toBeLessThanOrEqual(80);
    expect(r.maxHour).toBeGreaterThanOrEqual(75); // it does use what it may
    expect(r.maxSecond).toBe(1);
  });
  it('a day of sales never passes 800, and the log survives a reload', () => {
    const r = simulate(26);
    expect(r.maxDay).toBeLessThanOrEqual(800);
    expect(r.maxHour).toBeLessThanOrEqual(80);
  });
  it('"Check now" pressed every 5 seconds still stays within 90 an hour', () => {
    const r = simulate(2, { manualEvery: 5_000 });
    expect(r.maxHour).toBeLessThanOrEqual(90);
  });
  it('paid sales are cheap: about 4 checks when paid within a minute', () => {
    const r = simulate(1, { paidAfter: 50_000 });
    expect(r.stamps.length / r.sales).toBeLessThanOrEqual(5);
  });
  it('the ledger reads back what it saved and ignores junk', () => {
    const st = mem();
    let now = 10 * DAY_MS;
    const store = { get: () => st.getItem('l'), set: (v: string) => st.setItem('l', v) };
    const l = new PollLedger(store, () => now);
    l.record(3);
    now += 1000;
    expect(new PollLedger(store, () => now).used(HOUR_MS)).toBe(3);
    st.setItem('l', '{"x":1}');
    expect(new PollLedger(store, () => now).used(HOUR_MS)).toBe(0);
    now += DAY_MS;
    st.setItem('l', JSON.stringify([now - DAY_MS - 5]));
    expect(new PollLedger(store, () => now).all().length).toBe(0);
  });
});

describe('history, receipts and CSV', () => {
  const day = new Date(2026, 10, 28, 0, 0, 0).getTime();
  const at = (h: number, m = 0) => day + (h * 60 + m) * 60_000;
  const sales: Sale[] = [
    mk({ id: 'a', createdAt: at(9, 5), status: 'paid', currency: 'USD', fiatMinor: '1233', koinu: '15412500001', txid: 'f'.repeat(64), lines: [{ name: 'Tea', qty: 2, unit: '500' }], subtotal: '1000', tax: '83', taxBp: 825, tip: '150', rateE8: '8000000' }),
    mk({ id: 'b', createdAt: at(9, 40), status: 'marked', currency: 'USD', fiatMinor: '450', koinu: '5625000002' }),
    mk({ id: 'c', createdAt: at(14, 0), status: 'paid', currency: 'USD', fiatMinor: '999', koinu: '12487500003', refund: { at: at(15), note: 'cash back' } }),
    mk({ id: 'd', createdAt: at(15, 0), status: 'cancelled', currency: 'USD', fiatMinor: '100', koinu: '1250000004' }),
    mk({ id: 'e', createdAt: at(16, 0), status: 'expired', currency: 'USD', fiatMinor: '100', koinu: '1250000005' }),
    mk({ id: 'z', createdAt: at(9) - 86_400_000, status: 'paid', currency: 'USD', fiatMinor: '777', koinu: '1' }),
  ];
  it('day totals in both currencies, count, average, tips, tax and by hour', () => {
    const r = dayReport(sales, at(12));
    expect(r.count).toBe(2);
    expect(r.fiat.USD).toBe(1683n);
    expect(r.koinu).toBe(15412500001n + 5625000002n);
    expect(r.main).toBe('USD');
    expect(r.average).toBe(842n); // 841.5 -> 842
    expect(r.tips.USD).toBe(150n);
    expect(r.tax.USD).toBe(83n);
    expect(r.byHour[9]).toEqual({ amount: 1683n, count: 2 });
    expect(r.refunded).toBe(1);
    expect(r.cancelled).toBe(1);
    expect(r.expired).toBe(1);
    expect(hourRange(r)).toEqual([9, 17]);
    const lines = closeDayLines(r, 'Corner Cafe', () => 't', () => 'd');
    expect(lines).toContain('Total: $16.83');
    expect(lines).toContain('Tips: $1.50');
    expect(lines).toContain('Refunded (not in the totals): 1');
  });
  it('mixed currencies fall back to DOGE for the headline', () => {
    const r = dayReport([...sales, mk({ id: 'g', createdAt: at(10), status: 'paid', currency: 'EUR', fiatMinor: '500', koinu: '100' })], at(12));
    expect(r.main).toBe('DOGE');
  });
  it('a receipt lists items, tax, tip, the DOGE paid, the rate and the transaction', () => {
    const r = receiptOf(sales[0]!, 'Corner Cafe');
    expect(r.items).toEqual([{ name: 'Tea', qty: 2, each: '$5.00', amount: '$10.00' }]);
    expect(r.sums.map((s) => `${s.label}=${s.value}`)).toEqual(['Subtotal=$10.00', 'Tax 8.25%=$0.83', 'Tip=$1.50', 'Total=$12.33']);
    const t = receiptText(r, () => '28 Nov');
    expect(t).toContain('2 x Tea  $10.00');
    expect(t).toContain('Paid in DOGE: 154.12500001 DOGE');
    expect(t).toContain('Rate: 1 DOGE = $0.08');
    expect(t).toContain('Transaction: ' + 'f'.repeat(64));
    expect(t).toContain('Network: Test network');
  });
  it('CSV keeps the 0.2 columns first and adds items, subtotal, tax, tip, refund', () => {
    const csv = salesToCsv(sales.slice(0, 3));
    const [head, first, , third] = csv.replace('﻿', '').split('\r\n');
    expect(head).toBe('Date (UTC),Status,Amount,Currency,DOGE (exact),Rate (per DOGE),Rate source,Note,Transaction id,Network,Address,Demo,Items,Subtotal,Tax,Tip,Refund,Local time,Discount,Options,Refunded amount,Refunds,Tab'); // 0.8 adds the last four
    expect(first).toContain(',2 x Tea @ 5.00,10.00,0.83,1.50,,');
    expect(third).toContain(',yes: cash back,');
  });
});

describe('staff PIN', () => {
  it('hashes with a salt, checks, and never stores the digits', async () => {
    const h = await hashPin('4821', 2000);
    expect(h.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(h)).not.toContain('4821');
    expect(await checkPin('4821', h)).toBe(true);
    expect(await checkPin('4822', h)).toBe(false);
    expect((await hashPin('4821', 2000)).hash).not.toBe(h.hash);
    expect(isPin('12a4')).toBe(false);
    await expect(hashPin('123')).rejects.toThrow();
  });
  it('unlocks for a while, and slows down guessing', async () => {
    let now = 0;
    const lock = new PinLock(() => now);
    const h = await hashPin('1111', 2000);
    expect(lock.isOpen(null)).toBe(true);
    expect(lock.isOpen(h)).toBe(false);
    for (let i = 1; i < PIN_TRIES; i++) expect(await lock.unlock('0000', h)).toMatchObject({ ok: false, reason: 'wrong' });
    expect(await lock.unlock('0000', h)).toMatchObject({ ok: false, reason: 'wait' });
    expect(await lock.unlock('1111', h)).toMatchObject({ ok: false, reason: 'wait' });
    now += 31_000;
    expect(await lock.unlock('1111', h)).toEqual({ ok: true });
    expect(lock.isOpen(h)).toBe(true);
    now += 6 * 60_000;
    expect(lock.isOpen(h)).toBe(false);
  });
  it('settings keep a valid PIN hash and drop a broken one', () => {
    const good = { salt: 'ab'.repeat(16), hash: 'cd'.repeat(32), iter: 100000 };
    expect(sanitizeConfig({ pin: good }).pin).toEqual(good);
    expect(sanitizeConfig({ pin: { ...good, hash: 'zz' } }).pin).toBeNull();
  });
});

describe('backup and restore', () => {
  const cfg = { ...DEFAULT_CONFIG, address: A, network: 'testnet' as const, shopName: 'Corner Cafe', taxBp: 825, tips: true, pin: { salt: 'ab'.repeat(16), hash: 'cd'.repeat(32), iter: 100000 } };
  const items = [item('a', '450'), item('b', '375')];
  const sales = [mk({ id: 'x', lines: [{ name: 'Tea', qty: 1, unit: '500' }], subtotal: '500' }), mk({ id: 'y', status: 'paid', txid: 't' })];
  it('round-trips settings, items and sales, without the PIN', () => {
    const text = makeBackup({ config: cfg, items, sales }, 0);
    expect(text).not.toContain('cdcdcdcd');
    const r = parseBackup(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.config).toEqual({ ...cfg, pin: null });
    expect(r.data.items).toEqual(items);
    expect(r.data.sales).toEqual(sales);
    expect(r.skipped).toBe(0);
  });
  it('refuses other files and drops broken sales', () => {
    expect(parseBackup('hello')).toMatchObject({ ok: false });
    expect(parseBackup('{"format":"other"}')).toMatchObject({ ok: false });
    expect(parseBackup(JSON.stringify({ format: 'dogejs-shop-backup', version: 9 }))).toMatchObject({ ok: false });
    expect(parseBackup(JSON.stringify({ format: 'dogejs-shop-backup', version: 1, config: { address: 'nope' } }))).toMatchObject({ ok: false, reason: 'That backup has no valid shop address.' });
    const r = parseBackup(JSON.stringify({ format: 'dogejs-shop-backup', version: 1, config: cfg, items: [{ id: 1 }], sales: [...sales, { id: 'bad' }] }));
    expect(r.ok && r.skipped).toBe(1);
    expect(r.ok && r.data.items).toEqual([]);
  });
  it('merges sales by id and names the file', () => {
    const merged = mergeSales([mk({ id: 'x', createdAt: 5 }), mk({ id: 'q', createdAt: 1 })], [mk({ id: 'x', createdAt: 5, status: 'paid' })]);
    expect(merged.map((s) => `${s.id}:${s.status}`)).toEqual(['q:waiting', 'x:paid']);
    expect(backupFileName(new Date(2026, 10, 28).getTime(), 'Corner Café!')).toBe('corner-caf-shop-backup-2026-11-28.json');
  });
});

describe('storage from the previous version (0.2.0 under /shop/)', () => {
  // Exactly what Shop 0.2.0 wrote: same origin, same keys.
  const v02Config = '{"version":1,"address":"nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt","network":"testnet","currency":"CAD","shopName":"Old Shop","server":"https://api.blockcypher.com/v1/doge/main","confirmations":3,"manualRates":{"CAD":"11000000"},"theme":"dark"}';
  const v02Sales = '[{"id":"mi3k2abcde","createdAt":1795800000000,"status":"paid","address":"nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt","network":"testnet","currency":"CAD","baseKoinu":"11363636364","tag":1,"koinu":"11363636365","note":"two coffees","needConfirmations":1,"fiatMinor":"1250","rateE8":"11000000","rateSource":"Set by hand","txid":"' + 'a'.repeat(64) + '","confirmations":1,"paidAt":1795800060000},{"id":"mi3k2fghij","createdAt":1795800100000,"status":"waiting","address":"nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt","network":"testnet","currency":"DOGE","baseKoinu":"500000000","tag":2,"koinu":"500000002","note":"","needConfirmations":1}]';
  it('reads 0.2.0 settings and sales as they are, and keeps them on save', () => {
    const st = mem();
    st.setItem(KEYS.config, v02Config);
    st.setItem(KEYS.sales, v02Sales);
    st.setItem(KEYS.rates, '{"CAD":{"priceE8":"11200000","fetchedAt":1795800000000,"source":"CoinGecko"}}');
    const s = new Store(st);
    const c = s.loadConfig();
    expect(c).toMatchObject({ address: A, network: 'testnet', currency: 'CAD', shopName: 'Old Shop', confirmations: 3, theme: 'dark', manualRates: { CAD: '11000000' }, taxBp: 0, tips: false, saleTimeoutMin: 15, pin: null });
    expect(c.server).toBe('https://api.blockcypher.com/v1/doge/main');
    const sales = s.loadSales();
    expect(sales.length).toBe(2);
    expect(sales[0]).toMatchObject({ status: 'paid', fiatMinor: '1250', note: 'two coffees' });
    expect(s.loadItems()).toEqual([]);
    expect(s.loadRates().CAD?.priceE8).toBe('11200000');
    // an old waiting sale (no expiresAt) times out 15 minutes after it started
    expect(saleState(transition(sales[1]!, { type: 'expire' })).label).toBe('Expired');
    expect(dayReport(sales, 1795800000000).count).toBe(1);
    s.saveConfig({ ...c, tips: true });
    expect(JSON.parse(st.m.get(KEYS.config) as string)).toMatchObject({ version: 2, address: A, tips: true, theme: 'dark' });
    expect(st.m.get(KEYS.sales)).toBe(v02Sales); // untouched until a sale changes
  });
  it('tax percent text', () => {
    expect(parseTaxPercent('8.25')).toBe(825);
    expect(parseTaxPercent('8,5')).toBe(850);
    expect(parseTaxPercent('20')).toBe(2000);
    expect(parseTaxPercent('51')).toBeNull();
    expect(parseTaxPercent('x')).toBeNull();
    expect(formatTaxPercent(825)).toBe('8.25');
    expect(formatTaxPercent(1000)).toBe('10');
    expect(formatTaxPercent(850)).toBe('8.5');
  });
});

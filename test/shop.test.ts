import { describe, expect, it } from 'vitest';
import {
  Store, buildPaymentLink, createSale, csvField, salesToCsv, fiatToKoinu, koinuToFiat, parsePriceE8, parseQuotes, pickTag, pressKey,
  matchSale, transition, RateFeed, pollSales, DemoSource, DEMO_ADDRESS, looksSecret, validateServerUrl, formatDogeText, formatFiat, totalsSince,
  type Sale, type SeenTx, type FetchFn, type Source, type StorageLike,
} from '../src/index.js';

const A = DEMO_ADDRESS;
const cfg = { address: A, network: 'testnet' as const, confirmations: 1 as const };

function mk(over: Partial<Sale> = {}): Sale {
  return { id: 's1', createdAt: 1_000_000, status: 'waiting', address: A, network: 'testnet', currency: 'DOGE', baseKoinu: '1000000000', tag: 1, koinu: '1000000001', note: '', needConfirmations: 1, ...over };
}
function tx(txid: string, koinu: bigint, confirmed: boolean, extra: Partial<SeenTx['status']> = {}, address = A): SeenTx {
  return { txid, outputs: [{ address, valueKoinu: koinu }], status: { confirmed, ...(confirmed ? { blockHeight: 100, blockTime: 1000 } : {}), ...extra } };
}

describe('money math in integers', () => {
  it('parses prices from text without floats', () => {
    expect(parsePriceE8('0.057616')).toBe(5_761_600n);
    expect(parsePriceE8('5.7e-2')).toBe(5_700_000n);
    expect(parsePriceE8('0.123456789')).toBe(12_345_679n);
    expect(parsePriceE8('1e-9')).toBeNull();
    expect(parsePriceE8('0')).toBeNull();
    expect(parsePriceE8('-1')).toBeNull();
    expect(parsePriceE8('abc')).toBeNull();
  });
  it('converts fiat to koinu and back, rounding half up', () => {
    expect(fiatToKoinu(100n, 5_761_600n)).toBe(1_735_628_992n);
    expect(koinuToFiat(1_735_628_992n, 5_761_600n)).toBe(100n);
    expect(fiatToKoinu(125_000n, 8_000_000n)).toBe(1_562_500_000_000n);
    expect(() => fiatToKoinu(1n, 0n)).toThrow();
  });
  it('formats without rounding surprises', () => {
    expect(formatDogeText(1_735_628_992n)).toBe('17.36');
    expect(formatDogeText(1_735_628_992n, true)).toBe('17.35628992');
    expect(formatFiat(123_456n, 'CAD')).toBe('CA$1,234.56');
  });
  it('keypad entry rules', () => {
    let e = '';
    for (const k of ['0', '0', '5', '.', '2', '5', '9']) e = pressKey(e, k);
    expect(e).toBe('5.25');
    expect(pressKey('', '.')).toBe('0.');
    expect(pressKey('1.5', '.')).toBe('1.5');
    expect(pressKey('12', 'back')).toBe('1');
    expect(pressKey('123456789', '1')).toBe('123456789');
  });
});

describe('sale creation and unique amounts', () => {
  const rate = { priceE8: '8000000', source: 'Demo' };
  it('freezes the rate and adds a tag', () => {
    const r = createSale({ config: cfg, currency: 'USD', entry: '1250', rate, note: ' hi ', existing: [], now: 5000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sale.baseKoinu).toBe('1562500000000');
    expect(r.sale.tag).toBe(1);
    expect(r.sale.koinu).toBe('1562500000001');
    expect(r.sale.rateE8).toBe('8000000');
    expect(r.sale.fiatMinor).toBe('125000');
    expect(r.sale.note).toBe('hi');
  });
  it('two sales of the same amount get different exact amounts', () => {
    const a = createSale({ config: cfg, currency: 'USD', entry: '5', rate, note: '', existing: [], now: 1000 });
    if (!a.ok) throw new Error('x');
    const b = createSale({ config: cfg, currency: 'USD', entry: '5', rate, note: '', existing: [a.sale], now: 2000 });
    if (!b.ok) throw new Error('x');
    expect(b.sale.koinu).not.toBe(a.sale.koinu);
    expect(BigInt(b.sale.koinu) - BigInt(a.sale.baseKoinu)).toBe(2n);
  });
  it('pickTag skips taken amounts and widens past 99', () => {
    const taken = new Set<bigint>();
    for (let i = 1; i <= 99; i++) taken.add(1000n + BigInt(i));
    expect(pickTag(1000n, taken)).toBe(100);
    expect(pickTag(1000n, new Set([1001n, 1003n]))).toBe(2);
  });
  it('refuses empty, tiny and huge amounts and a fiat sale without a rate', () => {
    expect(createSale({ config: cfg, currency: 'DOGE', entry: '', note: '', existing: [], now: 1 }).ok).toBe(false);
    expect(createSale({ config: cfg, currency: 'DOGE', entry: '0.001', note: '', existing: [], now: 1 }).ok).toBe(false);
    expect(createSale({ config: cfg, currency: 'DOGE', entry: '99999999999', note: '', existing: [], now: 1 }).ok).toBe(false);
    expect(createSale({ config: cfg, currency: 'USD', entry: '5', note: '', existing: [], now: 1 }).ok).toBe(false);
    const d = createSale({ config: cfg, currency: 'DOGE', entry: '17.5', note: '', existing: [], now: 1 });
    expect(d.ok && d.sale.koinu).toBe('1750000001');
  });
});

describe('matching payments by exact amount', () => {
  const sale = mk({ koinu: '1000000001', createdAt: 2_000_000 });
  it('matches the exact amount only', () => {
    expect(matchSale(sale, [tx('a', 1_000_000_000n, false)], 100)).toBeNull();
    expect(matchSale(sale, [tx('a', 1_000_000_002n, false)], 100)).toBeNull();
    expect(matchSale(sale, [tx('a', 1_000_000_001n, false)], 100)).toEqual({ txid: 'a', confirmations: 0 });
  });
  it('ignores other addresses, claimed txids and old confirmed transactions', () => {
    expect(matchSale(sale, [tx('a', 1_000_000_001n, false, {}, 'nOther')], 100)).toBeNull();
    expect(matchSale(sale, [tx('a', 1_000_000_001n, false)], 100, new Set(['a']))).toBeNull();
    expect(matchSale(sale, [tx('old', 1_000_000_001n, true, { blockTime: 100 })], 105)).toBeNull();
  });
  it('counts confirmations from the tip', () => {
    expect(matchSale(sale, [tx('a', 1_000_000_001n, true, { blockHeight: 100, blockTime: 2000 })], 102)?.confirmations).toBe(3);
  });
  it('polling reports each sale once and never double-claims a transaction', async () => {
    const s1 = mk({ id: '1', koinu: '1000000001' });
    const s2 = mk({ id: '2', koinu: '1000000002' });
    const src: Source = { name: 't', getTipHeight: async () => 100, getAddressTransactions: async () => [tx('x', 1_000_000_001n, false), tx('y', 1_000_000_002n, true, { blockHeight: 100, blockTime: 2000 })] };
    const r = await pollSales(src, [s1, s2], 1_500_000, 'testnet');
    expect(r.updates.map((u) => [u.saleId, u.event.type])).toEqual([['1', 'seen'], ['2', 'seen']]);
    // 0.3: the tip is asked for only when a matching payment is confirmed, so a server that fails on the list fails the round
    const bad: Source = { ...src, getAddressTransactions: async () => { throw new Error('down'); } };
    const e = await pollSales(bad, [s1], 1_500_000, 'testnet');
    expect(e.error).toBeTruthy();
    expect(e.updates).toEqual([]);
  });
  it('expires old waiting sales', async () => {
    const src: Source = { name: 't', getTipHeight: async () => 1, getAddressTransactions: async () => [] };
    const r = await pollSales(src, [mk({ createdAt: 0 })], 25 * 3600_000, 'testnet');
    expect(r.updates[0]?.event.type).toBe('expire');
  });
  it('the demo source pays and confirms', async () => {
    const d = new DemoSource(() => 5_000_000);
    d.pay(A, 123n, 0);
    const txs = await d.getAddressTransactions(A);
    expect(txs[0]?.status.confirmed).toBe(true);
  });
});

describe('sale state machine', () => {
  it('waits for confirmations, then pays', () => {
    let s = mk();
    s = transition(s, { type: 'seen', txid: 'a', confirmations: 0, at: 1 });
    expect(s.status).toBe('waiting');
    expect(s.txid).toBe('a');
    s = transition(s, { type: 'seen', txid: 'a', confirmations: 1, at: 2 });
    expect(s.status).toBe('paid');
    expect(s.paidAt).toBe(2);
  });
  it('0 confirmations pays as soon as seen', () => {
    expect(transition(mk({ needConfirmations: 0 }), { type: 'seen', txid: 'a', confirmations: 0, at: 1 }).status).toBe('paid');
  });
  it('final states do not change; mark and cancel work from waiting and expired', () => {
    const paid = mk({ status: 'paid' });
    expect(transition(paid, { type: 'cancel', at: 1 })).toBe(paid);
    expect(transition(mk(), { type: 'mark', at: 1 }).status).toBe('marked');
    expect(transition(mk(), { type: 'cancel', at: 1 }).status).toBe('cancelled');
    const exp = transition(mk(), { type: 'expire' });
    expect(exp.status).toBe('expired');
    expect(transition(exp, { type: 'mark', at: 1 }).status).toBe('marked');
    // 0.3: a payment found by "Check now" after the sale expired still completes it
    expect(transition(exp, { type: 'seen', txid: 'a', confirmations: 5, at: 1 }).status).toBe('paid');
    expect(transition(mk({ status: 'cancelled' }), { type: 'mark', at: 1 }).status).toBe('cancelled');
  });
});

describe('payment link and CSV', () => {
  it('builds a dogecoin: link with the exact amount', () => {
    expect(buildPaymentLink({ address: A, koinu: 1_562_500_000_001n, label: 'Cafe & Bar' })).toBe(`dogecoin:${A}?amount=15625.00000001&label=Cafe%20%26%20Bar`);
    expect(buildPaymentLink({ address: A, koinu: 0n })).toBe(`dogecoin:${A}`);
    expect(buildPaymentLink({ address: A, koinu: 100_000_000n })).toBe(`dogecoin:${A}?amount=1`);
  });
  it('escapes CSV fields and neutralises formulas', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('@x')).toBe("'@x");
  });
  it('writes a whole file with BOM and CRLF', () => {
    const csv = salesToCsv([mk({ note: 'two, "coffees"', txid: 'abc' })]);
    expect(csv.startsWith('﻿Date (UTC),Status')).toBe(true);
    expect(csv.split('\r\n').length).toBe(3);
    expect(csv).toContain('"two, ""coffees"""');
    expect(csv).toContain('10.00000001');
  });
});

describe('rates', () => {
  const body = '{"dogecoin":{"usd":0.057616,"cad":0.082215,"eur":5.2644e-2,"gbp":0.04398322,"aud":0.086562,"last_updated_at":1795838231}}';
  it('parses every currency from text', () => {
    const q = parseQuotes(body, 5);
    expect(q.USD?.priceE8).toBe('5761600');
    expect(q.EUR?.priceE8).toBe('5264400');
    expect(q.USD?.sourceTime).toBe(1795838231000);
    expect(parseQuotes('{}', 1)).toEqual({});
  });
  it('asks at most once a minute and survives failures', async () => {
    let t = 1000, calls = 0, fail = false;
    const f: FetchFn = async () => { calls++; if (fail) throw new Error('blocked'); return { ok: true, status: 200, text: async () => body }; };
    const feed = new RateFeed(f, () => t);
    expect(await feed.refresh()).toBe(true);
    t += 30_000;
    await feed.refresh();
    expect(calls).toBe(1);
    t += 40_000; fail = true;
    expect(await feed.refresh()).toBe(false); // failed, but the old quote is still held
    expect(calls).toBe(2);
    expect(feed.get('USD')).toBeDefined();
    const none = new RateFeed(async () => { throw new Error('blocked'); }, () => 1);
    expect(await none.refresh()).toBe(false);
    expect(none.get('USD')).toBeUndefined();
  });
});

describe('storage failures', () => {
  const throwing: StorageLike = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('no'); } };
  it('keeps working in memory when storage throws', () => {
    const s = new Store(throwing);
    expect(s.loadConfig().address).toBe('');
    expect(s.saveSales([mk()])).toBe(false);
    expect(s.ok).toBe(false);
    expect(s.loadSales().length).toBe(1); // kept in memory for this page
    expect(s.clearSales()).toBe(false);
  });
  it('works without storage at all', () => {
    const s = new Store(null);
    expect(s.ok).toBe(false);
    expect(s.saveConfig(s.loadConfig())).toBe(false);
  });
  it('round-trips and drops corrupt data', () => {
    const m = new Map<string, string>();
    const st: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
    const s = new Store(st);
    expect(s.saveSales([mk()])).toBe(true);
    expect(s.loadSales()[0]?.koinu).toBe('1000000001');
    m.set('dogejs.shop.sales', '[{"id":1},"x"]');
    expect(s.loadSales()).toEqual([]);
    m.set('dogejs.shop.config', '{bad json');
    expect(s.loadConfig().address).toBe('');
    m.set('dogejs.shop.config', JSON.stringify({ address: 'nope', currency: 'XYZ', confirmations: 7, server: 'http://evil.example.com' }));
    const c = s.loadConfig();
    expect(c.address).toBe('');
    expect(c.currency).toBe('USD');
    expect(c.server).toBe('');
  });
});

describe('inputs', () => {
  it('refuses secrets', () => {
    expect(looksSecret('abandon ability able about above absent absorb abstract')).toBe(true);
    expect(looksSecret('0x' + 'ab'.repeat(32))).toBe(true);
    expect(looksSecret(A)).toBe(false);
  });
  it('validates server URLs', () => {
    expect(validateServerUrl('https://x.example.com/')).toEqual({ ok: true, url: 'https://x.example.com' });
    expect(validateServerUrl('http://x.example.com').ok).toBe(false);
    expect(validateServerUrl('http://localhost:3000').ok).toBe(true);
    expect(validateServerUrl('https://u:p@x.com').ok).toBe(false);
    expect(validateServerUrl('https://x.com/?k=1').ok).toBe(false);
  });
  it('totals only paid and marked sales of the day', () => {
    const t = totalsSince([mk({ status: 'paid', currency: 'USD', fiatMinor: '500' }), mk({ status: 'marked', currency: 'USD', fiatMinor: '250' }), mk({ status: 'cancelled', currency: 'USD', fiatMinor: '999' }), mk({ status: 'paid', createdAt: 1 })], 100);
    expect(t.count).toBe(2);
    expect(t.fiat.USD).toBe(750n);
  });
});

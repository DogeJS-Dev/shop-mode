/** A sale's receipt as data (for the screen and print) and as plain text (for Share and Copy). */
import { lineTotal, moneyText } from './cart.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat } from './money.js';
import { formatDogeText } from './money.js';
import { STATUS_LABEL, type Sale } from './sale.js';
import { formatTaxPercent } from './config.js';

export interface ReceiptRow {
  label: string;
  value: string;
  /** Strong row (the total). */
  strong?: boolean;
}

export interface Receipt {
  shop: string;
  time: number;
  status: string;
  /** Item rows: "2 x Flat white" and its amount; empty for a plain amount. */
  items: { name: string; qty: number; each: string; amount: string }[];
  /** Subtotal, tax, tip, total. */
  sums: ReceiptRow[];
  /** DOGE paid (exact), the rate, the transaction, the network. */
  facts: ReceiptRow[];
  note: string;
  demo: boolean;
}

export function receiptOf(s: Sale, shop: string): Receipt {
  const c = s.currency;
  const items = (s.lines ?? []).map((l) => {
    const unit = BigInt(l.unit);
    return { name: l.name, qty: l.qty, each: moneyText(unit, c), amount: moneyText(lineTotal({ unit, qty: l.qty }), c) };
  });
  const sums: ReceiptRow[] = [];
  const total = isFiat(c) && s.fiatMinor !== undefined ? BigInt(s.fiatMinor) : BigInt(s.koinu);
  if (s.subtotal !== undefined && (s.tax || s.tip)) sums.push({ label: 'Subtotal', value: moneyText(BigInt(s.subtotal), c) });
  if (s.tax) {
    const rate = s.taxBp ? ` ${formatTaxPercent(s.taxBp)}%` : '';
    sums.push({ label: s.taxIncluded ? `Includes tax${rate}` : `Tax${rate}`, value: moneyText(BigInt(s.tax), c) });
  }
  if (s.tip) sums.push({ label: 'Tip', value: moneyText(BigInt(s.tip), c) });
  sums.push({ label: 'Total', value: isFiat(c) ? moneyText(total, c) : formatDogeText(BigInt(s.koinu), true) + ' DOGE', strong: true });
  const facts: ReceiptRow[] = [];
  facts.push({ label: 'Paid in DOGE', value: formatDogeText(BigInt(s.koinu), true) + ' DOGE' });
  if (s.rateE8 && isFiat(c)) facts.push({ label: 'Rate', value: `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(s.rateE8), 8, 2)}` });
  if (s.txid) facts.push({ label: s.txids && s.txids.length > 1 ? 'Transactions' : 'Transaction', value: (s.txids && s.txids.length > 1 ? s.txids : [s.txid]).join(' ') });
  else if (s.status === 'marked') facts.push({ label: 'Transaction', value: 'Checked by the shop' });
  if (s.network === 'testnet') facts.push({ label: 'Network', value: 'Test network' });
  if (s.refund) facts.push({ label: 'Refunded', value: s.refund.note || 'Yes' });
  return { shop: shop || 'Receipt', time: s.createdAt, status: STATUS_LABEL[s.status], items, sums, facts, note: s.note, demo: !!s.demo };
}

/** Plain text for Share / Copy. */
export function receiptText(r: Receipt, fmtTime: (t: number) => string): string {
  const out: string[] = [r.shop, fmtTime(r.time), ''];
  for (const i of r.items) out.push(`${i.qty} x ${i.name}  ${i.amount}`);
  if (r.items.length) out.push('');
  for (const s of r.sums) out.push(`${s.label}: ${s.value}`);
  for (const f of r.facts) out.push(`${f.label}: ${f.value}`);
  if (r.note) out.push(`Note: ${r.note}`);
  if (r.demo) out.push('Demo sale on the test network');
  out.push('', 'Paid with Dogecoin');
  return out.join('\n');
}

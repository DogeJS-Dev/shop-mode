/** A sale's receipt as data (for the screen and print) and as plain text (for Share and Copy). */
import { lineTotal, moneyText } from './cart.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat } from './money.js';
import { formatDogeText } from './money.js';
import type { Sale } from './sale.js';
import { DEFAULT_FOOTER, explorerLink, formatTaxPercent, type Config } from './config.js';

export interface ReceiptRow {
  label: string;
  value: string;
  /** Strong row (the total). */
  strong?: boolean;
}

export type ReceiptStatus = 'paid' | 'marked' | 'refunded' | 'open' | 'cancelled';

export interface Receipt {
  shop: string;
  /** The owner's optional line under the shop name (address, phone, website). */
  line: string;
  time: number;
  /** A short reference for the sale ("A1B2C"). */
  ref: string;
  /** Item rows: "2 x Flat white" and its amount; empty for a plain amount. */
  items: { name: string; qty: number; each: string; amount: string }[];
  /** Subtotal, tax, tip (when there are any), then the total (strong). */
  sums: ReceiptRow[];
  /** The total in the shop's currency (or DOGE for a DOGE sale). */
  total: string;
  /** The exact DOGE paid ("154.12500001 DOGE"). */
  doge: string;
  /** "1 DOGE = $0.08" for a sale in another currency, else ''. */
  rate: string;
  status: { kind: ReceiptStatus; text: string };
  /** The transaction (the first one when the payment came in parts), its short form and its explorer page. */
  txid: string;
  txids: string[];
  txShort: string;
  explorer: string;
  network: Sale['network'];
  note: string;
  footer: string;
  demo: boolean;
  /** 0.3 shape, kept for callers: DOGE paid, the rate, the transaction, the network, a refund. */
  facts: ReceiptRow[];
}

/** What the receipt takes from the shop's settings. A string is the shop name alone (0.3 callers). */
export type ReceiptShop = string | Pick<Config, 'shopName'> & Partial<Pick<Config, 'receiptLine' | 'receiptFooter' | 'explorer'>>;

export function shortTxid(txid: string): string {
  return txid.length > 16 ? txid.slice(0, 8) + '…' + txid.slice(-6) : txid;
}

export function receiptOf(s: Sale, shop: ReceiptShop): Receipt {
  const o = typeof shop === 'string' ? { shopName: shop } : shop;
  const c = s.currency;
  const items = (s.lines ?? []).map((l) => {
    const unit = BigInt(l.unit);
    return { name: l.name, qty: l.qty, each: moneyText(unit, c), amount: moneyText(lineTotal({ unit, qty: l.qty }), c) };
  });
  const sums: ReceiptRow[] = [];
  const fiat = isFiat(c) && s.fiatMinor !== undefined;
  const doge = formatDogeText(BigInt(s.koinu), true) + ' DOGE';
  const total = fiat ? moneyText(BigInt(s.fiatMinor as string), c) : doge;
  if (s.subtotal !== undefined && (s.tax || s.tip)) sums.push({ label: 'Subtotal', value: moneyText(BigInt(s.subtotal), c) });
  if (s.tax) {
    const rate = s.taxBp ? ` ${formatTaxPercent(s.taxBp)}%` : '';
    sums.push({ label: s.taxIncluded ? `Includes tax${rate}` : `Tax${rate}`, value: moneyText(BigInt(s.tax), c) });
  }
  if (s.tip) sums.push({ label: 'Tip', value: moneyText(BigInt(s.tip), c) });
  sums.push({ label: 'Total', value: total, strong: true });
  const rate = s.rateE8 && isFiat(c) ? `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(s.rateE8), 8, 2)}` : '';
  const txids = s.txid ? (s.txids && s.txids.length > 1 ? s.txids : [s.txid]) : [];
  const txid = s.txid ?? '';
  let status: Receipt['status'];
  if (s.refund) status = { kind: 'refunded', text: 'Refunded' + (s.refund.note ? ': ' + s.refund.note : '') };
  else if (s.status === 'paid') status = { kind: 'paid', text: 'Paid with Dogecoin' };
  else if (s.status === 'marked') status = { kind: 'marked', text: 'Paid with Dogecoin (checked by the shop)' };
  else if (s.status === 'cancelled') status = { kind: 'cancelled', text: 'Cancelled' };
  else status = { kind: 'open', text: 'Not paid yet' };
  const facts: ReceiptRow[] = [{ label: 'Paid in DOGE', value: doge }];
  if (rate) facts.push({ label: 'Rate', value: rate });
  if (txid) facts.push({ label: txids.length > 1 ? 'Transactions' : 'Transaction', value: txids.join(' ') });
  else if (s.status === 'marked') facts.push({ label: 'Transaction', value: 'Checked by the shop' });
  if (s.network === 'testnet') facts.push({ label: 'Network', value: 'Test network' });
  if (s.refund) facts.push({ label: 'Refunded', value: s.refund.note || 'Yes' });
  return {
    shop: o.shopName || 'Receipt',
    line: o.receiptLine ?? '',
    time: s.createdAt,
    ref: s.id.slice(-5).toUpperCase(),
    items,
    sums,
    total,
    doge,
    rate,
    status,
    txid,
    txids,
    txShort: txid ? shortTxid(txid) : '',
    explorer: s.demo ? '' : explorerLink(o.explorer ?? '', txid, s.network),
    network: s.network,
    note: s.note,
    footer: o.receiptFooter ?? DEFAULT_FOOTER,
    demo: !!s.demo,
    facts,
  };
}

/** Plain text for Share / Copy: readable in any font (no column alignment that a proportional font would break). */
export function receiptText(r: Receipt, fmtTime: (t: number) => string): string {
  const out: string[] = [r.shop];
  if (r.line) out.push(r.line);
  out.push(`${fmtTime(r.time)} · Sale ${r.ref}`, '');
  for (const i of r.items) out.push(`${i.qty} x ${i.name}  ${i.amount}`);
  if (r.items.length) out.push('');
  for (const s of r.sums) out.push(s.strong ? `TOTAL: ${s.value}` : `${s.label}: ${s.value}`);
  if (r.doge !== r.total) out.push(`Paid in DOGE: ${r.doge}`);
  if (r.rate) out.push(`Rate: ${r.rate}`);
  out.push('', (r.status.kind === 'paid' || r.status.kind === 'marked' ? '✓ ' : '') + r.status.text);
  if (r.txids.length) out.push(`${r.txids.length > 1 ? 'Transactions' : 'Transaction'}: ${r.txids.join(' ')}`);
  if (r.explorer) out.push(r.explorer);
  if (r.network === 'testnet') out.push('Network: Test network');
  if (r.note) out.push(`Note: ${r.note}`);
  if (r.demo) out.push('Demo sale on the test network');
  if (r.footer) out.push('', r.footer);
  return out.join('\n');
}

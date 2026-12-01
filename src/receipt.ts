/** A sale's receipt as data (for the screen and print) and as plain text (for Share and Copy). */
import { lineTotal, moneyText } from './cart.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat } from './money.js';
import { formatDogeText } from './money.js';
import { refundedOf, refundKind, type RefundEntry, type Sale } from './sale.js';
import { optsText } from './cart.js';
import { DEFAULT_FOOTER, explorerLink, formatTaxPercent, type Config } from './config.js';
import { t } from './i18n.js';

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
  /** 0.7: the shop's logo (data URL) and tax or business number, '' when none. */
  logo: string;
  taxNumber: string;
  time: number;
  /** A short reference for the sale ("A1B2C"). */
  ref: string;
  /** Item rows: "2 x Flat white" and its amount; empty for a plain amount. */
  items: { name: string; qty: number; each: string; amount: string; opts?: string }[];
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
export type ReceiptShop = string | (Pick<Config, 'shopName'> & Partial<Pick<Config, 'receiptLine' | 'receiptFooter' | 'explorer' | 'taxNumber'>> & { logo?: string });

export function shortTxid(txid: string): string {
  return txid.length > 16 ? txid.slice(0, 8) + '…' + txid.slice(-6) : txid;
}

export function receiptOf(s: Sale, shop: ReceiptShop): Receipt {
  const o = typeof shop === 'string' ? { shopName: shop } : shop;
  const c = s.currency;
  const items = (s.lines ?? []).map((l) => {
    const unit = BigInt(l.unit);
    return { name: l.name, qty: l.qty, each: moneyText(unit, c), amount: moneyText(lineTotal({ unit, qty: l.qty }), c), ...(l.opts?.length ? { opts: optsText(l.opts) } : {}) };
  });
  const sums: ReceiptRow[] = [];
  const fiat = isFiat(c) && s.fiatMinor !== undefined;
  const doge = formatDogeText(BigInt(s.koinu), true) + ' DOGE';
  const total = fiat ? moneyText(BigInt(s.fiatMinor as string), c) : doge;
  if (s.subtotal !== undefined && (s.tax || s.tip || s.discount)) sums.push({ label: t('till.subtotal'), value: moneyText(BigInt(s.subtotal), c) });
  if (s.discount) sums.push({ label: t('till.discount') + (s.discountLabel && s.discountLabel.endsWith('%') ? ' ' + s.discountLabel : ''), value: '−' + moneyText(BigInt(s.discount), c) });
  if (s.tax) {
    const rate = s.taxBp ? ` ${formatTaxPercent(s.taxBp)}%` : '';
    sums.push({ label: s.taxIncluded ? t('receipt.includesTax', { rate }) : t('receipt.tax', { rate }), value: moneyText(BigInt(s.tax), c) });
  }
  if (s.tip) sums.push({ label: t('till.tip'), value: moneyText(BigInt(s.tip), c) });
  sums.push({ label: t('till.total'), value: total, strong: true });
  // 0.8: refunds paid from the shop's wallet are listed under the total.
  const back = refundedOf(s);
  if (back > 0n) sums.push({ label: t('receipt.refunded'), value: '−' + moneyText(back, c) });
  const rate = s.rateE8 && isFiat(c) ? `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(s.rateE8), 8, 2)}` : '';
  const txids = s.txid ? (s.txids && s.txids.length > 1 ? s.txids : [s.txid]) : [];
  const txid = s.txid ?? '';
  let status: Receipt['status'];
  if (s.refund) status = { kind: 'refunded', text: t('till.refunded') + (s.refund.note ? ': ' + s.refund.note : '') };
  else if (refundKind(s)) status = { kind: 'refunded', text: refundKind(s) === 'full' ? t('till.refunded') : t('refund.partRefunded') };
  else if (s.status === 'paid') status = { kind: 'paid', text: t('receipt.paidWithDogecoin') };
  else if (s.status === 'marked') status = { kind: 'marked', text: t('receipt.paidWithDogecoinChecked') };
  else if (s.status === 'cancelled') status = { kind: 'cancelled', text: t('receipt.cancelled') };
  else status = { kind: 'open', text: t('receipt.notPaidYet') };
  const facts: ReceiptRow[] = [{ label: t('receipt.paidInDoge2'), value: doge }];
  if (rate) facts.push({ label: t('receipt.rate2'), value: rate });
  if (txid) facts.push({ label: txids.length > 1 ? t('receipt.transactions') : t('receipt.transaction'), value: txids.join(' ') });
  else if (s.status === 'marked') facts.push({ label: t('receipt.transaction'), value: t('receipt.checkedByTheShop') });
  if (s.network === 'testnet') facts.push({ label: t('receipt.network'), value: t('print.testNetwork') });
  if (s.refund) facts.push({ label: t('till.refunded'), value: s.refund.note || t('receipt.yes') });
  if (s.staff) facts.push({ label: t('staff.servedBy'), value: s.staff });
  return {
    shop: o.shopName || t('till.receipt'),
    line: o.receiptLine ?? '',
    logo: 'logo' in o && typeof o.logo === 'string' ? o.logo : '',
    taxNumber: 'taxNumber' in o && typeof o.taxNumber === 'string' ? o.taxNumber : '',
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
export function receiptText(r: Receipt, fmtTime: (tv: number) => string): string {
  const out: string[] = [r.shop];
  if (r.line) out.push(r.line);
  if (r.taxNumber) out.push(r.taxNumber);
  out.push(t('receipt.sale', { amount: fmtTime(r.time), ref: r.ref }), '');
  for (const i of r.items) {
    out.push(`${i.qty} x ${i.name}  ${i.amount}`);
    if (i.opts) out.push(`   + ${i.opts}`);
  }
  if (r.items.length) out.push('');
  for (const s of r.sums) out.push(s.strong ? t('receipt.total', { value: s.value }) : `${s.label}: ${s.value}`);
  if (r.doge !== r.total) out.push(t('receipt.paidInDoge', { doge: r.doge }));
  if (r.rate) out.push(t('receipt.rate', { rate: r.rate }));
  out.push('', (r.status.kind === 'paid' || r.status.kind === 'marked' ? '✓ ' : '') + r.status.text);
  if (r.txids.length) out.push(t('receipt.text', { v: r.txids.length > 1 ? t('receipt.transactions') : t('receipt.transaction'), join: r.txids.join(' ') }));
  if (r.explorer) out.push(r.explorer);
  if (r.network === 'testnet') out.push(t('receipt.networkTestNetwork'));
  if (r.note) out.push(t('receipt.note', { note: r.note }));
  if (r.demo) out.push(t('receipt.demoSaleOnThe'));
  if (r.footer) out.push('', r.footer);
  return out.join('\n');
}

/** 0.8: the receipt for one refund (shared or printed when it is marked sent). */
export function refundReceiptText(s: Sale, e: RefundEntry, shop: ReceiptShop, fmtTime: (tv: number) => string): string {
  const o = typeof shop === 'string' ? { shopName: shop } : shop;
  const out: string[] = [o.shopName || t('till.receipt')];
  if (o.receiptLine) out.push(o.receiptLine);
  if (o.taxNumber) out.push(o.taxNumber);
  out.push(t('refund.receiptTitle'), t('refund.forSale', { ref: s.id.slice(-5).toUpperCase(), time: fmtTime(s.createdAt) }), '');
  out.push(t('refund.receiptAmount', { amount: moneyText(BigInt(e.amount), s.currency) }));
  if (s.currency !== 'DOGE') out.push(t('receipt.paidInDoge', { doge: formatDogeText(BigInt(e.koinu), true) + ' DOGE' }));
  out.push(t('refund.receiptTo', { to: e.to }), t('refund.receiptWhen', { time: fmtTime(e.sentAt ?? e.at) }));
  if (e.txid) out.push(t('receipt.text', { v: t('receipt.transaction'), join: e.txid }));
  if (e.note) out.push(t('receipt.note', { note: e.note }));
  if (e.by) out.push(`${t('staff.servedBy')}: ${e.by}`);
  if (o.receiptFooter) out.push('', o.receiptFooter);
  return out.join('\n');
}

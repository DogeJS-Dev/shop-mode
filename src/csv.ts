import { formatFiat, formatScaled, isFiat } from './money.js';
import { STATUS_LABEL, type Sale } from './sale.js';
import { decimalsOf } from './cart.js';
import { refundedOf } from './sale.js';

/** One CSV field: quoted when needed, quotes doubled, and a leading = + - @ tab or CR neutralised so a spreadsheet never runs it as a formula. */
export function csvField(value: string): string {
  let v = String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return /[",\r\n]/.test(v) || v !== v.trim() ? '"' + v.replace(/"/g, '""') + '"' : v;
}

/** The 0.2 columns first (spreadsheets made from older exports keep working), then the 0.3 ones. */
/** 0.8 adds, at the end: the options of each line, the amount refunded from the shop's wallet, each refund, the tab. */
const HEADER = ['Date (UTC)', 'Status', 'Amount', 'Currency', 'DOGE (exact)', 'Rate (per DOGE)', 'Rate source', 'Note', 'Transaction id', 'Network', 'Address', 'Demo', 'Items', 'Subtotal', 'Tax', 'Tip', 'Refund', 'Local time', 'Discount', 'Options', 'Refunded amount', 'Refunds', 'Tab'];

function localIso(tv: number): string {
  const d = new Date(tv);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function iso(tv: number): string {
  return new Date(tv).toISOString().replace('T', ' ').slice(0, 19);
}

export function saleRow(s: Sale): string[] {
  const fiat = isFiat(s.currency) && s.fiatMinor !== undefined;
  return [
    iso(s.createdAt),
    STATUS_LABEL[s.status],
    fiat ? formatScaled(BigInt(s.fiatMinor as string), 2) : formatScaled(BigInt(s.koinu), 8, 0),
    s.currency,
    formatScaled(BigInt(s.koinu), 8),
    s.rateE8 ? formatScaled(BigInt(s.rateE8), 8, 2) : '',
    s.rateSource ?? '',
    s.note,
    s.txid ?? '',
    s.network,
    s.address,
    s.demo ? 'yes' : '',
    (s.lines ?? []).map((l) => `${l.qty} x ${l.name}${l.opts?.length ? ' + ' + l.opts.map((o) => o.name).join(' + ') : ''} @ ${formatScaled(BigInt(l.unit), decimalsOf(s.currency), 2)}`).join('; '),
    s.subtotal !== undefined ? formatScaled(BigInt(s.subtotal), decimalsOf(s.currency), 2) : '',
    s.tax ? formatScaled(BigInt(s.tax), decimalsOf(s.currency), 2) + (s.taxIncluded ? ' (included)' : '') : '',
    s.tip ? formatScaled(BigInt(s.tip), decimalsOf(s.currency), 2) : '',
    s.refund ? 'yes' + (s.refund.note ? ': ' + s.refund.note : '') : '',
    localIso(s.createdAt),
    s.discount ? formatScaled(BigInt(s.discount), decimalsOf(s.currency), 2) + (s.discountLabel && s.discountLabel.endsWith('%') ? ' (' + s.discountLabel + ')' : '') : '',
    (s.lines ?? []).flatMap((l) => (l.opts ?? []).map((o) => `${l.qty} x ${o.name} @ ${formatScaled(BigInt(o.price), decimalsOf(s.currency), 2)}`)).join('; '),
    refundedOf(s) > 0n ? formatScaled(refundedOf(s), decimalsOf(s.currency), 2) : '',
    (s.refunds ?? []).map((r) => `${iso(r.sentAt ?? r.at)} ${r.state} ${formatScaled(BigInt(r.amount), decimalsOf(s.currency), 2)} = ${formatScaled(BigInt(r.koinu), 8)} DOGE to ${r.to}${r.txid ? ' tx ' + r.txid : ''}`).join('; '),
    s.tab ?? '',
  ];
}

/** The whole file: UTF-8 BOM (so Excel reads it right), CRLF lines. */
export function salesToCsv(sales: readonly Sale[]): string {
  const lines = [HEADER, ...sales.map(saleRow)].map((r) => r.map(csvField).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** Human amount line for lists: "CA$12.50" or "17.35 DOGE". */
export function saleAmountText(s: Sale): string {
  if (isFiat(s.currency) && s.fiatMinor !== undefined) return formatFiat(BigInt(s.fiatMinor), s.currency);
  return '';
}

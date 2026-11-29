/** Receipts, the day summary and the counter sign: shown in a dialog, printed on an 80 mm roll or A4, shared as text. */
import type { ShopApp } from './app.js';
import { fullTime, hhmm, dayName } from './app.js';
import { clear, copyText, copyWithFlash, el, flashButton, put } from './dom.js';
import { receiptOf, receiptText, type Receipt } from './receipt.js';
import { closeDayLines, type DayReport } from './history.js';
import { buildPaymentLink } from './uri.js';
import { qrSvg } from './qr.js';

const CHECK_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="10" fill="#1E9E5A"/><path d="M5.5 10.4l3 3 6-6.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * The receipt as markup (the dialog preview and the printouts use the same; `screen` adds the Copy button).
 * Layout: shop name and line; date, time and sale number; items with quantities and aligned prices; subtotal,
 * tax, tip; the total in the shop's currency and in DOGE with the rate; the status with a green check; the
 * shortened transaction with a small QR code to its explorer page; the note; the owner's last line.
 */
export function receiptNode(r: Receipt, opts: { screen?: boolean } = {}): HTMLElement {
  const box = el('div', { class: 'rc' + (r.status.kind === 'paid' || r.status.kind === 'marked' ? ' is-paid' : '') });
  box.append(el('p', { class: 'rc-shop' }, r.shop));
  if (r.line) box.append(el('p', { class: 'rc-line' }, r.line));
  box.append(el('p', { class: 'rc-time' }, el('span', {}, fullTime(r.time)), el('span', {}, 'Sale ' + r.ref)));
  if (r.items.length) {
    const t = el('table', { class: 'rc-items' });
    for (const i of r.items) {
      t.append(el('tr', {}, el('td', { class: 'rc-q' }, String(i.qty) + ' ×'), el('td', { class: 'rc-n' }, i.name, i.qty > 1 ? el('small', {}, i.each + ' each') : null), el('td', { class: 'rc-a' }, i.amount)));
    }
    box.append(t);
  }
  const sums = el('table', { class: 'rc-sums' });
  for (const s of r.sums) {
    if (s.strong) continue;
    sums.append(el('tr', {}, el('td', {}, s.label), el('td', {}, s.value)));
  }
  sums.append(el('tr', { class: 'rc-total' }, el('td', {}, 'Total'), el('td', {}, r.total)));
  box.append(sums);
  if (r.doge !== r.total || r.rate) box.append(el('p', { class: 'rc-doge' }, el('b', {}, r.doge), r.rate ? el('span', {}, 'at ' + r.rate) : null));
  const st = el('p', { class: 'rc-status is-' + r.status.kind });
  if (r.status.kind === 'paid' || r.status.kind === 'marked') {
    const ic = el('span', { class: 'rc-check' });
    ic.innerHTML = CHECK_SVG;
    st.append(ic);
  }
  st.append(el('span', {}, r.status.text));
  box.append(st);
  if (r.txid) {
    const tx = el('div', { class: 'rc-tx' });
    const txt = el('div', { class: 'rc-tx-t' }, el('small', {}, r.txids.length > 1 ? `Transaction (1 of ${r.txids.length})` : 'Transaction'), el('span', { class: 'rc-mono', title: r.txid }, r.txShort));
    if (opts.screen) {
      const copy = el('button', { type: 'button', class: 'ap-textbtn rc-copy', id: 'sh-rc-copytx', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, r.txid) }, 'Copy');
      txt.append(copy);
    }
    tx.append(txt);
    if (r.explorer) {
      const q = el('a', { class: 'rc-qr', href: r.explorer, target: '_blank', rel: 'noopener', 'aria-label': 'Open the transaction on the block explorer' });
      q.innerHTML = qrSvg(r.explorer, 'QR code: the transaction on the block explorer');
      tx.append(q);
    }
    box.append(tx);
  }
  if (r.network === 'testnet') box.append(el('p', { class: 'rc-small' }, r.demo ? 'Demo sale on the test network' : 'Test network'));
  if (r.note) box.append(el('p', { class: 'rc-note' }, r.note));
  if (r.footer) box.append(el('p', { class: 'rc-foot' }, r.footer));
  return box;
}

/** Fills the print area and opens the browser's print dialog with the right page size. */
export function printNode(app: ShopApp, kind: '80mm' | 'a4' | 'a5', node: HTMLElement): void {
  const root = app.deps.printRoot;
  if (!root) return;
  clear(root);
  root.className = 'sh-print is-' + kind;
  root.append(node);
  let page = '@page{size:A4 portrait;margin:15mm}';
  if (kind === 'a5') page = '@page{size:A5 portrait;margin:0}';
  if (kind === '80mm') {
    // Measure the receipt at 80 mm wide so the page is exactly as long as the receipt.
    root.classList.add('is-measuring');
    const mm = Math.ceil(root.getBoundingClientRect().height / (96 / 25.4)) + 10;
    root.classList.remove('is-measuring');
    page = `@page{size:80mm ${Math.max(60, Math.min(2000, mm || 200))}mm;margin:4mm 4mm}`;
  }
  let style = document.getElementById('sh-page') as HTMLStyleElement | null;
  if (!style) {
    style = el('style', { id: 'sh-page' });
    document.head.append(style);
  }
  style.textContent = page;
  (app.deps.print ?? (() => window.print()))();
}

export function openReceipt(app: ShopApp, id: string, opener: Element | null): void {
  const s = app.allSales().find((x) => x.id === id);
  if (!s) return;
  const r = receiptOf(s, app.demo ? { ...app.cfg, explorer: '' } : app.cfg);
  const m = app.modals.receipt;
  clear(m.body);
  clear(m.foot);
  m.body.append(el('div', { class: 'rc-paper' }, receiptNode(r, { screen: true })));
  const text = receiptText(r, fullTime);
  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  const shareBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rc-share', onclick: async () => {
    if (await app.share(text, r.shop + ' receipt')) return;
    const ok = await copyText(text);
    flashButton(shareBtn, ok ? 'Copied' : 'Could not copy', ok);
  } }, canShare ? 'Share' : 'Copy text');
  const paper = app.cfg.paper;
  m.foot.append(
    shareBtn,
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rc-print', onclick: () => printNode(app, paper, el('div', { class: 'rc-print' }, receiptNode(r))) }, paper === 'a4' ? 'Print (A4)' : 'Print (80 mm)'),
  );
  const h = m.head.querySelector('h3');
  if (h) h.textContent = 'Receipt';
  m.open(opener);
}

/** "Close the day": the summary with Print and Share. */
export function openDaySummary(app: ShopApp, r: DayReport, opener: Element | null): void {
  const m = app.modals.day;
  clear(m.body);
  clear(m.foot);
  const lines = closeDayLines(r, app.cfg.shopName, hhmm, (t) => dayName(t));
  const node = () => {
    const box = el('div', { class: 'rc rc-day' });
    const [shop, title, , ...rest] = lines;
    box.append(el('p', { class: 'rc-shop' }, shop ?? ''), el('p', { class: 'rc-time' }, title ?? ''));
    const dl = el('table', { class: 'rc-sums' });
    for (const l of rest) {
      const i = l.indexOf(': ');
      if (i < 0) dl.append(el('tr', {}, el('td', { colspan: '2' }, l)));
      else dl.append(el('tr', { class: l.startsWith('Total:') ? 'rc-total' : '' }, el('td', {}, l.slice(0, i)), el('td', {}, l.slice(i + 2))));
    }
    box.append(dl, el('p', { class: 'rc-foot' }, 'Printed ' + fullTime(app.now())));
    return box;
  };
  m.body.append(el('div', { class: 'rc-paper' }, node()), el('p', { class: 'u-help' }, 'Totals count paid and marked-paid sales. Your sales stay in this browser; export a CSV to keep a copy elsewhere.'));
  const text = lines.join('\n');
  const share = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-day-share', onclick: async () => {
    if (await app.share(text, 'Day summary')) return;
    const ok = await copyText(text);
    flashButton(share, ok ? 'Copied' : 'Could not copy', ok);
  } }, 'share' in navigator ? 'Share' : 'Copy text');
  m.foot.append(share, el('button', { type: 'button', class: 'u-btn sm', id: 'sh-day-print', onclick: () => printNode(app, app.cfg.paper, el('div', { class: 'rc-print' }, node())) }, 'Print'));
  m.open(opener);
}

/** The A5 counter sign: shop name, QR code of the address, "Dogecoin accepted here". */
export function printSign(app: ShopApp): void {
  if (!app.cfg.address) return;
  const link = buildPaymentLink({ address: app.cfg.address, koinu: 0n, ...(app.cfg.shopName ? { label: app.cfg.shopName } : {}) });
  const qr = el('div', { class: 'sg-qr' });
  qr.innerHTML = qrSvg(link, 'QR code for ' + (app.cfg.shopName || 'this shop'));
  const sign = el('div', { class: 'sg-sign' });
  put(
    sign,
    el('img', { class: 'sg-coin', src: app.images + 'coin.png', alt: '', width: '120', height: '120' }),
    el('p', { class: 'sg-small' }, 'Pay with'),
    el('h2', { class: 'sg-title' }, 'Dogecoin accepted here'),
    app.cfg.shopName ? el('p', { class: 'sg-shop' }, app.cfg.shopName) : null,
    qr,
    el('p', { class: 'sg-how' }, 'Scan with any Dogecoin wallet, then ask us for the amount.'),
    el('p', { class: 'sg-addr' }, app.cfg.address),
  );
  printNode(app, 'a5', sign);
}

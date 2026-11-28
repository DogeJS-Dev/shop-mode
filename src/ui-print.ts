/** Receipts, the day summary and the counter sign: shown in a dialog, printed on an 80 mm roll or A4, shared as text. */
import type { ShopApp } from './app.js';
import { fullTime, hhmm, dayName } from './app.js';
import { clear, copyText, el, flashButton, put } from './dom.js';
import { receiptOf, receiptText, type Receipt } from './receipt.js';
import { closeDayLines, type DayReport } from './history.js';
import { buildPaymentLink } from './uri.js';
import { qrSvg } from './qr.js';

/** The receipt as markup (the dialog preview and the printout use the same). */
export function receiptNode(r: Receipt): HTMLElement {
  const box = el('div', { class: 'rc' });
  box.append(el('p', { class: 'rc-shop' }, r.shop), el('p', { class: 'rc-time' }, fullTime(r.time)));
  if (r.items.length) {
    const t = el('table', { class: 'rc-items' });
    for (const i of r.items) {
      t.append(el('tr', {}, el('td', { class: 'rc-q' }, String(i.qty) + ' ×'), el('td', { class: 'rc-n' }, i.name, i.qty > 1 ? el('small', {}, i.each + ' each') : null), el('td', { class: 'rc-a' }, i.amount)));
    }
    box.append(t);
  }
  const sums = el('table', { class: 'rc-sums' });
  for (const s of r.sums) sums.append(el('tr', { class: s.strong ? 'rc-total' : '' }, el('td', {}, s.label), el('td', {}, s.value)));
  box.append(sums);
  const facts = el('dl', { class: 'rc-facts' });
  for (const f of r.facts) facts.append(el('div', {}, el('dt', {}, f.label), el('dd', { class: /^[0-9a-f]{64}/.test(f.value) ? 'rc-mono' : '' }, f.value)));
  box.append(facts);
  if (r.note) box.append(el('p', { class: 'rc-note' }, r.note));
  box.append(el('p', { class: 'rc-foot' }, r.demo ? 'Demo sale on the test network' : 'Paid with Dogecoin. Thank you!'));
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
  const r = receiptOf(s, app.cfg.shopName);
  const m = app.modals.receipt;
  clear(m.body);
  clear(m.foot);
  m.body.append(el('div', { class: 'rc-paper' }, receiptNode(r)));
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

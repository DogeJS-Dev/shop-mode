/** Receipts, the day summary and the counter sign: shown in a dialog, printed on an 80 mm roll or A4, shared as text. */
import type { ShopApp } from './app.js';
import { fullTime, hhmm, dayName } from './app.js';
import { clear, copyText, copyWithFlash, el, flashButton, put } from './dom.js';
import { receiptOf, receiptText, type Receipt } from './receipt.js';
import { categoryTotals, closeDayLines, type DayReport } from './history.js';
import { buildPaymentLink } from './uri.js';
import { qrSvg } from './qr.js';
import { t } from './i18n.js';

const CHECK_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="10" fill="#1E9E5A"/><path d="M5.5 10.4l3 3 6-6.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * The receipt as markup (the dialog preview and the printouts use the same; `screen` adds the Copy button).
 * Layout: shop name and line; date, time and sale number; items with quantities and aligned prices; subtotal,
 * tax, tip; the total in the shop's currency and in DOGE with the rate; the status with a green check; the
 * shortened transaction with a small QR code to its explorer page; the note; the owner's last line.
 */
export function receiptNode(r: Receipt, opts: { screen?: boolean } = {}): HTMLElement {
  const box = el('div', { class: 'rc' + (r.status.kind === 'paid' || r.status.kind === 'marked' ? ' is-paid' : '') });
  if (r.logo) box.append(el('img', { class: 'rc-logo', src: r.logo, alt: '' }));
  box.append(el('p', { class: 'rc-shop' }, r.shop));
  if (r.line) box.append(el('p', { class: 'rc-line' }, r.line));
  if (r.taxNumber) box.append(el('p', { class: 'rc-line rc-taxno' }, r.taxNumber));
  box.append(el('p', { class: 'rc-time' }, el('span', {}, fullTime(r.time)), el('span', {}, t('print.sale') + r.ref)));
  if (r.items.length) {
    const tv = el('table', { class: 'rc-items' });
    for (const i of r.items) {
      tv.append(el('tr', {}, el('td', { class: 'rc-q' }, String(i.qty) + ' ×'), el('td', { class: 'rc-n' }, i.name, i.qty > 1 ? el('small', {}, i.each + t('print.each')) : null), el('td', { class: 'rc-a' }, i.amount)));
    }
    box.append(tv);
  }
  const sums = el('table', { class: 'rc-sums' });
  for (const s of r.sums) {
    if (s.strong) continue;
    sums.append(el('tr', {}, el('td', {}, s.label), el('td', {}, s.value)));
  }
  sums.append(el('tr', { class: 'rc-total' }, el('td', {}, t('till.total')), el('td', {}, r.total)));
  box.append(sums);
  if (r.doge !== r.total || r.rate) box.append(el('p', { class: 'rc-doge' }, el('b', {}, r.doge), r.rate ? el('span', {}, t('print.at') + r.rate) : null));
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
    const txt = el('div', { class: 'rc-tx-t' }, el('small', {}, r.txids.length > 1 ? t('print.transaction1Of', { v: r.txids.length }) : t('receipt.transaction')), el('span', { class: 'rc-mono', title: r.txid }, r.txShort));
    if (opts.screen) {
      const copy = el('button', { type: 'button', class: 'ap-textbtn rc-copy', id: 'sh-rc-copytx', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, r.txid) }, t('install.copy'));
      txt.append(copy);
    }
    tx.append(txt);
    if (r.explorer) {
      const q = el('a', { class: 'rc-qr', href: r.explorer, target: '_blank', rel: 'noopener', 'aria-label': t('print.openTheTransactionOn') });
      q.innerHTML = qrSvg(r.explorer, t('print.qrCodeTheTransaction'));
      tx.append(q);
    }
    box.append(tx);
  }
  if (r.network === 'testnet') box.append(el('p', { class: 'rc-small' }, r.demo ? t('receipt.demoSaleOnThe') : t('print.testNetwork')));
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
  const r = receiptOf(s, app.demo ? { ...app.cfg, explorer: '' } : { ...app.cfg, logo: app.logo });
  const m = app.modals.receipt;
  clear(m.body);
  clear(m.foot);
  m.body.append(el('div', { class: 'rc-paper' }, receiptNode(r, { screen: true })));
  const text = receiptText(r, fullTime);
  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  const shareBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rc-share', onclick: async () => {
    if (await app.share(text, r.shop + ' receipt')) return;
    const ok = await copyText(text);
    flashButton(shareBtn, ok ? t('print.copied') : t('print.couldNotCopy'), ok);
  } }, canShare ? t('print.share') : t('print.copyText'));
  const paper = app.cfg.paper;
  // 0.7: email the receipt (the customer's own mail app; nothing is sent by Shop).
  const mail = 'mailto:?subject=' + encodeURIComponent(t('print.mailSubject', { shop: r.shop, ref: r.ref })) + '&body=' + encodeURIComponent(text);
  m.foot.append(
    el('a', { class: 'u-btn alt sm', id: 'sh-rc-mail', href: mail }, t('print.email')),
    shareBtn,
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rc-print', onclick: () => printNode(app, paper, el('div', { class: 'rc-print' }, receiptNode(r))) }, paper === 'a4' ? t('print.printA4') : t('print.print80Mm')),
  );
  const h = m.head.querySelector('h3');
  if (h) h.textContent = t('till.receipt');
  m.open(opener);
}

/** "Close the day": the summary with Print and Share. */
export function openDaySummary(app: ShopApp, r: DayReport, opener: Element | null): void {
  const lines = closeDayLines(r, app.cfg.shopName, hhmm, (tv) => dayName(tv), undefined, categoryTotals(r.items, app.items, app.categories));
  // Close the day: the backup state, and a dated backup into the chosen folder (when there is one).
  const extra: HTMLElement[] = [];
  if (!app.demo) {
    const b = app.care.backupState();
    const line = el('p', { class: 'sh-lastbackup' + (b.due ? ' is-due' : ''), id: 'sh-day-backup' }, t('data.lastBackup', { ago: b.ago }), ' ');
    line.append(el('button', { type: 'button', class: 'u-btn ' + (b.due ? '' : 'alt ') + 'sm', id: 'sh-day-backupnow', onclick: async () => { await app.care.backupDownload(); line.firstChild!.textContent = t('data.lastBackup', { ago: app.care.backupState().ago }) + ' '; line.className = 'sh-lastbackup'; } }, t('care.backUpNow')));
    extra.push(line);
    if (app.deps.store.loadUi().folderName) {
      const f = el('p', { class: 'u-help', id: 'sh-day-folder', role: 'status' }, t('data.folderSaving'));
      extra.push(f);
      void app.care.folderBackup(true).then((n) => (f.textContent = n ? t('data.folderSaved', { name: n }) : t('data.folderFailed')));
    }
  }
  printLines(app, lines, t('till.closeTheDay'), opener, extra);
}

/** A summary (day or month) as a receipt-like sheet: Share/Copy and Print. */
export function printLines(app: ShopApp, lines: string[], heading: string, opener: Element | null = null, extra: HTMLElement[] = []): void {
  const m = app.modals.day;
  clear(m.body);
  clear(m.foot);
  const h = m.head.querySelector('h3');
  if (h) h.textContent = heading;
  const heads = new Set([t('report.byItem'), t('report.byStaff'), t('data.byDay'), t('report.byCategory')]);
  const node = () => {
    const box = el('div', { class: 'rc rc-day' });
    const [shop, title, , ...rest] = lines;
    box.append(el('p', { class: 'rc-shop' }, shop ?? ''), el('p', { class: 'rc-time' }, title ?? ''));
    const dl = el('table', { class: 'rc-sums' });
    const totalKey = t('report.total', { f: '' }).replace(/:.*$/, ':');
    for (const l of rest) {
      const i = l.indexOf(': ');
      if (l === '') dl.append(el('tr', { class: 'rc-gap' }, el('td', { colspan: '2' })));
      else if (heads.has(l)) dl.append(el('tr', { class: 'rc-head' }, el('td', { colspan: '2' }, el('b', {}, l))));
      else if (i < 0) dl.append(el('tr', {}, el('td', { colspan: '2' }, l)));
      else dl.append(el('tr', { class: l.startsWith(totalKey) ? 'rc-total' : '' }, el('td', {}, l.slice(0, i)), el('td', {}, l.slice(i + 2))));
    }
    box.append(dl, el('p', { class: 'rc-foot' }, t('print.printed') + fullTime(app.now())));
    return box;
  };
  m.body.append(...extra, el('div', { class: 'rc-paper' }, node()), el('p', { class: 'u-help' }, t('print.totalsCountPaidAnd')));
  const text = lines.join('\n');
  const share = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-day-share', onclick: async () => {
    if (await app.share(text, heading)) return;
    const ok = await copyText(text);
    flashButton(share, ok ? t('print.copied') : t('print.couldNotCopy'), ok);
  } }, 'share' in navigator ? t('print.share') : t('print.copyText'));
  m.foot.append(share, el('button', { type: 'button', class: 'u-btn sm', id: 'sh-day-print', onclick: () => printNode(app, app.cfg.paper, el('div', { class: 'rc-print' }, node())) }, t('print.print')));
  if (!m.dialog.open) m.open(opener);
}

export function printSign(app: ShopApp): void {
  if (!app.cfg.address) return;
  const link = buildPaymentLink({ address: app.cfg.address, koinu: 0n, ...(app.cfg.shopName ? { label: app.cfg.shopName } : {}) });
  const qr = el('div', { class: 'sg-qr' });
  qr.innerHTML = qrSvg(link, t('print.qrCodeFor') + (app.cfg.shopName || t('print.thisShop')));
  const sign = el('div', { class: 'sg-sign' });
  put(
    sign,
    el('img', { class: 'sg-coin', src: app.images + 'coin.png', alt: '', width: '120', height: '120' }),
    el('p', { class: 'sg-small' }, t('print.payWith')),
    el('h2', { class: 'sg-title' }, t('print.dogecoinAcceptedHere')),
    app.cfg.shopName ? el('p', { class: 'sg-shop' }, app.cfg.shopName) : null,
    qr,
    el('p', { class: 'sg-how' }, t('print.scanWithAnyDogecoin')),
    el('p', { class: 'sg-addr' }, app.cfg.address),
  );
  printNode(app, 'a5', sign);
}

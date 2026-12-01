/** Receipts, the day summary and the counter sign: shown in a dialog, printed on an 80 mm roll or A4, shared as text. */
import type { ShopApp } from './app.js';
import { fullTime, hhmm, dayName } from './app.js';
import { clear, copyText, copyWithFlash, downloadBlob, el, flashButton, put } from './dom.js';
import { receiptOf, receiptText, type Receipt } from './receipt.js';
import { categoryTotals, closeDayLines, type DayReport } from './history.js';
import { buildPaymentLink } from './uri.js';
import { qrSvg } from './qr.js';
import { t } from './i18n.js';
import { ranOut, soldOutToday } from './stock.js';
import { startOfDay } from './sale.js';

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
      tv.append(el('tr', {}, el('td', { class: 'rc-q' }, String(i.qty) + ' ×'), el('td', { class: 'rc-n' }, i.name, i.opts ? el('small', { class: 'rc-opts' }, '+ ' + i.opts) : null, i.qty > 1 ? el('small', {}, i.each + t('print.each')) : null), el('td', { class: 'rc-a' }, i.amount)));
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

/**
 * 0.8: the receipt as a picture (PNG), to send in a chat or keep in Photos: drawn on a canvas at 2x, the same
 * lines as the printed receipt. null when the browser cannot draw it.
 */
export async function receiptImage(r: Receipt, fmt: (tv: number) => string = fullTime): Promise<Blob | null> {
  const W = 600;
  const pad = 36;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (!g || typeof g.fillText !== 'function') return null;
  const font = (w: number, px: number) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; // i18n-ignore (CSS font)
  let logo: HTMLImageElement | null = null;
  if (r.logo) {
    logo = await new Promise<HTMLImageElement | null>((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = r.logo;
    });
  }
  // Lines first (to know the height), then drawn.
  type Row = { l: string; r?: string; w?: number; px?: number; c?: string; center?: boolean; gap?: number; rule?: boolean };
  const rows: Row[] = [];
  rows.push({ l: r.shop, w: 800, px: 30, center: true });
  if (r.line) rows.push({ l: r.line, px: 17, c: '#6B5C3E', center: true });
  if (r.taxNumber) rows.push({ l: r.taxNumber, px: 17, c: '#6B5C3E', center: true });
  rows.push({ l: fmt(r.time) + ' · ' + t('print.sale') + r.ref, px: 16, c: '#6B5C3E', center: true, gap: 6 });
  rows.push({ l: '', rule: true });
  for (const i of r.items) {
    rows.push({ l: `${i.qty} × ${i.name}`, r: i.amount, px: 19, w: 600 });
    if (i.opts) rows.push({ l: '   + ' + i.opts, px: 16, c: '#6B5C3E' });
  }
  if (r.items.length) rows.push({ l: '', rule: true });
  for (const s of r.sums) rows.push(s.strong ? { l: t('till.total'), r: s.value, w: 800, px: 26, gap: 4 } : { l: s.label, r: s.value, px: 18 });
  if (r.doge !== r.total) rows.push({ l: r.doge + (r.rate ? ' · ' + r.rate : ''), px: 16, c: '#6B5C3E' });
  rows.push({ l: (r.status.kind === 'paid' || r.status.kind === 'marked' ? '✓ ' : '') + r.status.text, w: 700, px: 18, c: r.status.kind === 'paid' || r.status.kind === 'marked' ? '#0F6B3A' : '#2F220C', gap: 8 });
  if (r.txShort) rows.push({ l: t('receipt.transaction') + ' ' + r.txShort, px: 15, c: '#6B5C3E' });
  if (r.note) rows.push({ l: r.note, px: 16 });
  if (r.footer) rows.push({ l: r.footer, px: 17, center: true, gap: 10 });
  const lh = (row: Row) => (row.rule ? 18 : Math.round((row.px ?? 18) * 1.5)) + (row.gap ?? 0);
  const logoH = logo ? 84 : 0;
  const H = pad * 2 + logoH + rows.reduce((a, x) => a + lh(x), 0);
  const k = 2;
  c.width = W * k;
  c.height = H * k;
  g.scale(k, k);
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, W, H);
  let y = pad;
  if (logo) {
    const s = Math.min(160 / logo.naturalWidth, 72 / logo.naturalHeight, 1);
    const w = logo.naturalWidth * s;
    g.drawImage(logo, (W - w) / 2, y, w, logo.naturalHeight * s);
    y += logoH;
  }
  g.textBaseline = 'middle';
  for (const row of rows) {
    const h = lh(row);
    const mid = y + (row.gap ?? 0) + (h - (row.gap ?? 0)) / 2;
    if (row.rule) {
      g.strokeStyle = '#D9CFAF';
      g.setLineDash?.([5, 4]);
      g.beginPath();
      g.moveTo(pad, mid);
      g.lineTo(W - pad, mid);
      g.stroke();
      g.setLineDash?.([]);
    } else {
      g.font = font(row.w ?? 400, row.px ?? 18);
      g.fillStyle = row.c ?? '#2F220C';
      const maxL = row.r ? W - pad * 2 - g.measureText(row.r).width - 16 : W - pad * 2;
      let text = row.l;
      while (text.length > 1 && g.measureText(text).width > maxL) text = text.slice(0, -2) + '…';
      g.textAlign = row.center ? 'center' : 'left';
      g.fillText(text, row.center ? W / 2 : pad, mid);
      if (row.r) {
        g.textAlign = 'right';
        g.fillText(row.r, W - pad, mid);
      }
    }
    y += h;
  }
  return new Promise((res) => {
    try {
      c.toBlob((b) => res(b), 'image/png');
    } catch {
      res(null);
    }
  });
}

/** Shares the receipt picture (the share sheet where the device has one for files), else saves it. */
export async function shareReceiptImage(app: ShopApp, r: Receipt): Promise<boolean> {
  const blob = await receiptImage(r);
  if (!blob) return false;
  const name = `receipt-${r.ref}.png`; // i18n-ignore (file name)
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean; share?: (d: { files: File[]; title: string }) => Promise<void> };
  try {
    const file = new File([blob], name, { type: 'image/png' });
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title: r.shop });
      return true;
    }
  } catch {
    /* cancelled, or no file sharing: saved instead */
  }
  if (app.deps.download) app.deps.download(name, '[png]', 'image/png');
  else downloadBlob(name, blob);
  return true;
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
  const s = app.saleById(id);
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
  // 0.8: the receipt as a picture (for a chat app or Photos).
  const imgBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rc-image', onclick: async () => {
    const ok = await shareReceiptImage(app, r);
    if (!ok) flashButton(imgBtn, t('print.couldNotCopy'), false);
  } }, t('print.image'));
  m.foot.append(
    el('a', { class: 'u-btn alt sm', id: 'sh-rc-mail', href: mail }, t('print.email')),
    imgBtn,
    shareBtn,
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rc-print', onclick: () => printNode(app, paper, el('div', { class: 'rc-print' }, receiptNode(r))) }, paper === 'a4' ? t('print.printA4') : t('print.print80Mm')),
  );
  const h = m.head.querySelector('h3');
  if (h) h.textContent = t('till.receipt');
  m.open(opener);
}

/** "Close the day": the summary with Print and Share. */
export function openDaySummary(app: ShopApp, r: DayReport, opener: Element | null): void {
  const lines = closeDayLines(r, app.cfg.shopName, hhmm, (tv) => dayName(tv), undefined, categoryTotals(r.items, app.items, app.categories), ranOut(app.items, r.dayStart, r.dayEnd));
  // Close the day: the backup state, and a dated backup into the chosen folder (when there is one).
  const extra: HTMLElement[] = [];
  if (!app.demo) {
    const b = app.care.backupState();
    const line = el('p', { class: 'sh-lastbackup' + (b.due ? ' is-due' : ''), id: 'sh-day-backup' }, t('data.lastBackup', { ago: b.ago }), ' ');
    line.append(el('button', { type: 'button', class: 'u-btn ' + (b.due ? '' : 'alt ') + 'sm', id: 'sh-day-backupnow', onclick: async () => { await app.care.backupDownload(); line.firstChild!.textContent = t('data.lastBackup', { ago: app.care.backupState().ago }) + ' '; line.className = 'sh-lastbackup'; } }, t('care.backUpNow')));
    extra.push(line);
    // 0.8: items marked sold out today can go back on sale now (they do by themselves at midnight).
    const outs = app.items.filter((i) => soldOutToday(i, app.now()));
    if (outs.length && r.dayStart === startOfDay(app.now())) {
      const p = el('p', { class: 'sh-lastbackup', id: 'sh-day-soldout' }, t('stock.closeLine', { n: outs.length }), ' ');
      p.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-day-endout', onclick: () => { const n = app.endSoldOut(); p.textContent = t('stock.closeDone', { n }); } }, t('stock.closeButton')));
      extra.push(p);
    }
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
  const heads = new Set([t('report.byItem'), t('report.byStaff'), t('data.byDay'), t('report.byCategory'), t('report.byOption')]);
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

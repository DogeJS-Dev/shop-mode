/**
 * Refund screens (0.8): from a paid sale, Refund -> how much (all, or part) and the customer's address (typed,
 * pasted, or scanned where the browser can read QR codes) -> a QR code and a dogecoin: link for the shop's own
 * wallet to pay -> "I sent it" -> optionally "Check it arrived" -> the refund receipt (share or print). The till
 * cannot send coins (it holds no keys); one calm line says that the refund is paid from the shop's wallet.
 */
import type { ShopApp } from './app.js';
import { fullTime } from './app.js';
import { clear, copyWithFlash, el } from './dom.js';
import { t } from './i18n.js';
import { moneyText, newKey, parsePrice } from './cart.js';
import { formatDogeText, isFiat } from './money.js';
import { paidAmountOf, refundableOf, type RefundEntry, type Sale } from './sale.js';
import { groupAddress, readCustomerAddress, refundAmountProblem, refundKoinu, refundLink } from './refund.js';
import { qrSvg } from './qr.js';
import { refundReceiptText } from './receipt.js';
import { printLines } from './ui-print.js';

/** A QR reader where the browser has one (Chrome on Android, some desktops). Not on iPhone/iPad Safari. */
type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };
function detector(): Detector | null {
  const D = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (!D) return null;
  try {
    return new D({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

/** Step 1: how much, and where to. */
export function openRefund(app: ShopApp, saleId: string, opener: Element | null): void {
  const s = app.saleById(saleId);
  if (!s) return;
  const m = app.modals.refund;
  const c = s.currency;
  const left = refundableOf(s);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('refund.title');
  clear(m.body);
  clear(m.foot);
  let full = true;
  const amount = el('input', { type: 'text', id: 'sh-rf-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: isFiat(c) ? '2.50' : '25', hidden: true, 'aria-label': t('refund.partAmount') });
  const chips = el('div', { class: 'sh-chips', role: 'radiogroup', 'aria-label': t('refund.howMuch') });
  const mk = (on: boolean, id: string, label: string) => el('button', { type: 'button', role: 'radio', class: 'sh-chip', id, 'aria-checked': String(on), onclick: () => { full = id === 'sh-rf-full'; paint(); if (!full) amount.focus(); } }, label);
  const fullLabel = left < paidAmountOf(s) ? t('refund.restOf', { amount: moneyText(left, c) }) : t('refund.all', { amount: moneyText(left, c) });
  chips.append(mk(true, 'sh-rf-full', fullLabel), mk(false, 'sh-rf-part', t('refund.part')));
  const addr = el('input', { type: 'text', id: 'sh-rf-addr', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', class: 'sh-mono', placeholder: 'D…', 'aria-describedby': 'sh-rf-addr-msg' });
  const addrMsg = el('p', { class: 'u-help', id: 'sh-rf-addr-msg', role: 'status', 'aria-live': 'polite' }, t('refund.addrHelp'));
  const msg = el('p', { class: 'u-help', id: 'sh-rf-msg', role: 'status' });
  const next = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rf-next', disabled: true }, t('refund.next'));
  const value = (): bigint | null => (full ? left : parsePrice(amount.value, c));
  const paint = () => {
    for (const b of Array.from(chips.children)) b.setAttribute('aria-checked', String((b.id === 'sh-rf-full') === full));
    amount.hidden = full;
    const a = readCustomerAddress(addr.value, s.network);
    addrMsg.textContent = a.ok ? t('refund.addrOk', { a: groupAddress(a.address) }) : a.reason || t('refund.addrHelp');
    addrMsg.className = 'u-help' + (a.ok ? ' u-ok' : a.reason ? ' u-bad' : '');
    const p = refundAmountProblem(s, value());
    msg.textContent = !full && amount.value.trim() ? p : '';
    msg.className = 'u-help' + (msg.textContent ? ' u-bad' : '');
    next.disabled = !a.ok || !!p;
  };
  amount.addEventListener('input', paint);
  addr.addEventListener('input', () => {
    // A secret pasted by mistake is never kept on screen.
    const a = readCustomerAddress(addr.value, s.network);
    if (!a.ok && a.reason === t('refund.secret')) addr.value = '';
    paint();
  });
  const paste = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-paste', onclick: async () => {
    try {
      addr.value = (await navigator.clipboard.readText()).trim().slice(0, 300);
    } catch {
      addr.focus();
    }
    addr.dispatchEvent(new Event('input'));
  } }, t('refund.paste'));
  const tools = el('div', { class: 'u-row' }, paste);
  const det = detector();
  const camBox = el('div', { class: 'sh-rf-cam', hidden: true });
  if (det && typeof navigator.mediaDevices?.getUserMedia === 'function') {
    tools.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-scan', onclick: () => void scan(det, camBox, (text) => { addr.value = text; addr.dispatchEvent(new Event('input')); }) }, t('refund.scan')));
  }
  next.addEventListener('click', () => {
    const a = readCustomerAddress(addr.value, s.network);
    const v = value();
    if (!a.ok || v === null || refundAmountProblem(s, v)) return paint();
    const entry: RefundEntry = { id: newKey('r'), at: app.now(), amount: v.toString(), koinu: refundKoinu(s, v).toString(), to: a.address, state: 'open', ...(app.serving() ? { by: app.serving()?.name } : {}) };
    app.applyUpdates([{ saleId: s.id, event: { type: 'refundStart', entry } }]);
    stopCam(camBox);
    openPay(app, s.id, entry.id);
  });
  m.body.append(
    el('p', { class: 'sh-rf-calm', id: 'sh-rf-calm' }, t('refund.fromWallet')),
    el('p', { class: 'sh-label' }, t('refund.howMuch')),
    chips,
    amount,
    msg,
    el('label', { for: 'sh-rf-addr' }, t('refund.customerAddress')),
    addr,
    addrMsg,
    tools,
    camBox,
    el('p', { class: 'sh-rf-other' }, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-rf-other', onclick: () => { stopCam(camBox); noteOther(app, s.id); } }, t('refund.otherWay'))),
  );
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { stopCam(camBox); m.close(); } }, t('discount.cancel')), next);
  m.dialog.addEventListener('close', () => stopCam(camBox), { once: true });
  paint();
  if (!m.dialog.open) m.open(opener);
}

function stopCam(box: HTMLElement): void {
  const v = box.querySelector('video');
  const st = v?.srcObject as MediaStream | null | undefined;
  st?.getTracks().forEach((x) => x.stop());
  clear(box);
  box.hidden = true;
}

async function scan(det: Detector, box: HTMLElement, done: (text: string) => void): Promise<void> {
  stopCam(box);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    box.hidden = false;
    box.append(el('p', { class: 'u-help' }, t('refund.noCamera')));
    return;
  }
  const v = el('video', { class: 'sh-rf-video', playsinline: 'true', muted: 'true', 'aria-label': t('refund.scanLabel') }) as HTMLVideoElement;
  v.srcObject = stream;
  box.hidden = false;
  box.append(v, el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => stopCam(box) }, t('discount.cancel')));
  await v.play().catch(() => undefined);
  const tick = async () => {
    if (!v.isConnected) return;
    try {
      const hits = await det.detect(v);
      const hit = hits.find((h) => h.rawValue);
      if (hit) {
        stopCam(box);
        done(hit.rawValue.trim());
        return;
      }
    } catch {
      /* frame not ready */
    }
    window.setTimeout(() => void tick(), 250);
  };
  void tick();
}

/** Step 2: the shop's wallet pays it (QR code and link), then "I sent it". Also opened again for a refund left open. */
export function openPay(app: ShopApp, saleId: string, refundId: string): void {
  const s = app.saleById(saleId);
  const e = s?.refunds?.find((x) => x.id === refundId);
  if (!s || !e) return;
  const m = app.modals.refund;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('refund.payTitle');
  const ref = s.id.slice(-5).toUpperCase();
  const link = refundLink(e, ref);
  const qr = el('div', { class: 'sh-rf-qr ap-qr' });
  // The exact DOGE (trailing zeros dropped: 18 DOGE, 12.5 DOGE, 3.00000001 DOGE).
  const exact = formatDogeText(BigInt(e.koinu), true).replace(/\.?0+$/, '');
  qr.innerHTML = qrSvg(link, t('refund.qrLabel', { amount: exact }));
  const dogeText = exact + ' DOGE';
  m.body.append(
    el('p', { class: 'sh-rf-calm' }, t('refund.fromWallet')),
    el('div', { class: 'sh-rf-pay' },
      qr,
      el('div', { class: 'sh-rf-facts' },
        el('p', { class: 'sh-rf-amt', id: 'sh-rf-amt' }, dogeText),
        s.currency !== 'DOGE' ? el('p', { class: 'sh-sub' }, t('refund.worth', { amount: moneyText(BigInt(e.amount), s.currency) })) : null,
        el('p', { class: 'sh-label' }, t('refund.to')),
        el('p', { class: 'sh-mono sh-rf-to', id: 'sh-rf-to' }, groupAddress(e.to)),
        el('p', { class: 'u-help' }, t('refund.scanWithWallet')),
        el('p', { class: 'u-row' },
          el('a', { class: 'u-btn alt sm', id: 'sh-rf-open', href: link }, t('refund.openWallet')),
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-copy', onclick: (ev) => void copyWithFlash(ev.currentTarget as HTMLElement, link) }, t('refund.copyLink')),
        ),
      ),
    ),
  );
  let armed = false;
  const drop = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-rf-drop', onclick: () => {
    if (!armed) {
      armed = true;
      drop.textContent = t('refund.dropSure');
      return;
    }
    app.applyUpdates([{ saleId: s.id, event: { type: 'refundState', id: e.id, state: 'dropped', at: app.now() } }]);
    m.close();
    app.render();
  } }, t('refund.drop'));
  m.body.append(el('p', { class: 'sh-rf-other' }, drop));
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-later', onclick: () => { m.close(); app.render(); } }, t('refund.later')),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rf-sent', onclick: () => {
      app.applyUpdates([{ saleId: s.id, event: { type: 'refundState', id: e.id, state: 'sent', at: app.now() } }]);
      openDone(app, s.id, e.id);
    } }, t('refund.sent')),
  );
  if (!m.dialog.open) m.open(null);
  window.setTimeout(() => document.getElementById('sh-rf-sent')?.focus(), 30);
}

/** Step 3: recorded. Check it arrived (when payments are checked), and the refund receipt. */
export function openDone(app: ShopApp, saleId: string, refundId: string): void {
  const s = app.saleById(saleId);
  const e = s?.refunds?.find((x) => x.id === refundId);
  if (!s || !e) return;
  const m = app.modals.refund;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('refund.doneTitle');
  const state = el('p', { class: 'sh-rf-state' + (e.state === 'seen' ? ' is-seen' : ''), id: 'sh-rf-state', role: 'status', 'aria-live': 'polite' }, e.state === 'seen' ? t('refund.seen') : t('refund.recorded', { amount: moneyText(BigInt(e.amount), s.currency) }));
  m.body.append(state);
  if (e.state !== 'seen' && app.canCheckRefunds()) {
    const btn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-check', onclick: async () => {
      btn.disabled = true;
      state.textContent = t('till.checking');
      const r = await app.checkRefund(s.id, e.id);
      btn.disabled = false;
      state.textContent = r === 'seen' ? t('refund.seen') : r === 'none' ? t('refund.notYet') : r;
      state.classList.toggle('is-seen', r === 'seen');
      if (r === 'seen') btn.remove();
    } }, t('refund.check'));
    m.body.append(el('p', { class: 'u-row' }, btn));
  }
  const text = () => {
    const cur = app.saleById(saleId);
    const entry = cur?.refunds?.find((x) => x.id === refundId) ?? e;
    return refundReceiptText(cur ?? s, entry, { ...app.cfg }, fullTime);
  };
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-share', onclick: async (ev) => {
      if (await app.share(text(), t('refund.receiptTitle'))) return;
      void copyWithFlash(ev.currentTarget as HTMLElement, text());
    } }, 'share' in navigator ? t('print.share') : t('print.copyText')),
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-rf-print', onclick: () => { m.close(); printLines(app, text().split('\n'), t('refund.receiptTitle')); } }, t('print.print')),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rf-done', onclick: () => { m.close(); app.render(); } }, t('till.done')),
  );
  if (!m.dialog.open) m.open(null);
}

/** Refunded in cash or another way: noted on the sale as before (the whole sale leaves the totals). */
function noteOther(app: ShopApp, id: string): void {
  const m = app.modals.refund;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('today.noteARefund');
  const input = el('input', { type: 'text', id: 'sh-refund-note', maxlength: '200', autocomplete: 'off', placeholder: t('today.refundedInCash'), 'aria-describedby': 'sh-refund-help' });
  m.body.append(el('label', { for: 'sh-refund-note' }, t('today.howWasItRefunded')), input, el('p', { class: 'u-help', id: 'sh-refund-help' }, t('refund.otherHelp')));
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-refund-save', onclick: () => {
      app.applyUpdates([{ saleId: id, event: { type: 'refund', at: app.now(), note: input.value || t('till.refunded') } }]);
      m.close();
      app.render();
    } }, t('items.save')),
  );
  window.setTimeout(() => input.focus(), 30);
}

/** The refunds of a sale for its details: amount, state, and Continue for one left open. */
export function refundRows(app: ShopApp, s: Sale): HTMLElement | null {
  if (!s.refunds?.length) return null;
  const ul = el('ul', { class: 'sh-rflist', id: 'sh-d-refunds' });
  for (const e of s.refunds) {
    const label = { open: t('refund.stateOpen'), sent: t('refund.stateSent'), seen: t('refund.stateSeen'), dropped: t('refund.stateDropped') }[e.state];
    ul.append(el('li', { class: 'is-' + e.state },
      el('span', {}, el('b', {}, moneyText(BigInt(e.amount), s.currency)), ' · ', label, el('small', {}, fullTime(e.sentAt ?? e.at) + ' · ' + groupAddress(e.to).slice(0, 14) + '…')),
      e.state === 'open' ? el('button', { type: 'button', class: 'u-btn alt sm', 'data-rf-continue': e.id, onclick: () => { app.modals.details.close(); openPay(app, s.id, e.id); } }, t('refund.continue')) : e.state === 'sent' || e.state === 'seen' ? el('button', { type: 'button', class: 'ap-textbtn', onclick: () => { app.modals.details.close(); openDone(app, s.id, e.id); } }, t('refund.receipt')) : null,
    ));
  }
  return ul;
}


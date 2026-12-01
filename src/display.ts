/**
 * Customer display window (0.7): a second screen on the SAME computer (an extra monitor turned to the
 * customer). The till opens /shop/app/?display in a new window; the two talk over a BroadcastChannel, which only
 * reaches windows of the same browser on the same device. Another tablet or phone as the customer screen would
 * need a server in between, which Shop does not use, so it is not offered.
 *
 * The display only shows what the till sends: the shop's name and logo, the sale as it is rung up, the QR code
 * and amount, and Paid. It never changes anything and keeps nothing.
 */
import { clear, el } from './dom.js';
import { qrSvg } from './qr.js';
import { t } from './i18n.js';

export const DISPLAY_CHANNEL = 'dogejs-shop-display';

export type DisplayKind = 'idle' | 'cart' | 'tip' | 'pay' | 'paid' | 'expired';

export interface DisplaySnapshot {
  v: 1;
  kind: DisplayKind;
  shop: string;
  line: string;
  logo: string;
  theme: 'light' | 'dark';
  /** Cart lines: name, quantity, line total (text). */
  lines: { n: string; q: number; t: string }[];
  /** The total as text ($9.74), and the exact DOGE amount (text) of a sale. */
  total: string;
  doge: string;
  /** The payment link the QR code holds. */
  link: string;
  /** 0 waiting, 1 payment seen, 2 paid. */
  step: number;
  /** A line under the amount (part paid, more than asked...). */
  note: string;
  /** The shop's thank-you line. */
  thanks: string;
}

/** Whether this page is the customer display window. */
export function isDisplayUrl(search: string): boolean {
  return new URLSearchParams(search).has('display');
}

/** The three steps a customer sees: waiting, payment seen, paid. */
export function stepsNode(step: number): HTMLElement {
  const labels = [t('cust.stepWaiting'), t('cust.stepSeen'), t('cust.stepPaid')];
  const ol = el('ol', { class: 'sh-steps', 'aria-label': t('cust.steps') });
  labels.forEach((l, i) => ol.append(el('li', { class: i < step ? 'is-done' : i === step ? 'is-now' : '', ...(i === step ? { 'aria-current': 'step' } : {}) }, el('span', { class: 'sh-step-dot', 'aria-hidden': 'true' }, i < step ? '✓' : String(i + 1)), el('span', {}, l))));
  return ol;
}

/** Draws a snapshot into the display window. */
export function drawDisplay(root: HTMLElement, s: DisplaySnapshot | null): void {
  clear(root);
  document.documentElement.dataset.theme = s?.theme ?? 'light';
  if (!s) {
    root.append(el('div', { class: 'sh-d-wait' }, el('img', { class: 'sh-d-coin', src: 'icons/icon-192.png', alt: '', width: '96', height: '96' }), el('p', {}, t('cust.displayWaiting'))));
    return;
  }
  const head = el('header', { class: 'sh-d-head' }, s.logo ? el('img', { class: 'sh-d-logo', src: s.logo, alt: '' }) : null, el('div', {}, el('b', { class: 'sh-d-shop' }, s.shop || t('till.payWithDogecoin')), s.line ? el('small', {}, s.line) : null));
  const body = el('main', { class: 'sh-d-body is-' + s.kind, 'data-state': s.kind, 'aria-live': 'polite' });
  if (s.kind === 'idle') {
    if (s.logo) body.append(el('img', { class: 'sh-d-biglogo', src: s.logo, alt: '' }));
    body.append(el('h1', { class: 'sh-d-welcome' }, t('cust.welcome')), el('p', { class: 'sh-d-sub' }, t('cust.weTakeDogecoin')));
  } else if (s.kind === 'cart' || s.kind === 'tip') {
    const ul = el('ul', { class: 'sh-d-lines' });
    for (const l of s.lines.slice(-10)) ul.append(el('li', {}, el('span', {}, l.q > 1 ? `${l.q} × ${l.n}` : l.n), el('b', {}, l.t)));
    body.append(ul, el('p', { class: 'sh-d-total' }, el('span', {}, t('till.total')), el('b', {}, s.total)));
    if (s.kind === 'tip') body.append(el('p', { class: 'sh-d-sub' }, t('cust.oneMoment')));
  } else if (s.kind === 'pay') {
    const qr = el('div', { class: 'sh-d-qr ap-qr' });
    qr.innerHTML = qrSvg(s.link, t('till.qrCodeToPay') + s.total);
    body.append(qr, el('div', { class: 'sh-d-info' }, el('p', { class: 'sh-d-amount' }, s.total), s.doge ? el('p', { class: 'sh-d-doge' }, s.doge + ' DOGE') : null, s.note ? el('p', { class: 'sh-d-sub' }, s.note) : null, el('p', { class: 'sh-d-sub' }, t('till.scanWithYourDogecoin')), stepsNode(s.step)));
  } else if (s.kind === 'paid') {
    const check = el('div', { class: 'sh-check is-big' });
    check.innerHTML = '<svg viewBox="0 0 52 52" aria-hidden="true" focusable="false"><circle class="c" cx="26" cy="26" r="24"/><path class="t" d="M14 27l8 8 16-17"/></svg>';
    body.append(check, el('h1', { class: 'sh-c-thanks' }, t('till.paidThankYou')), el('p', { class: 'sh-d-amount' }, s.total));
    if (s.thanks) body.append(el('p', { class: 'sh-d-sub' }, s.thanks));
  } else {
    body.append(el('h1', { class: 'sh-c-thanks is-muted' }, t('till.thisPaymentRequestHas')), el('p', { class: 'sh-d-sub' }, t('till.pleaseAskAtThe')));
  }
  root.append(head, body);
}

/** Runs the display window: asks the till for the current state, then draws every update. */
export function bootDisplay(root: HTMLElement): void {
  document.title = t('cust.displayTitle');
  root.classList.add('sh-display-root');
  const host = el('div', { class: 'sh-d' });
  root.append(host);
  drawDisplay(host, null);
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel(DISPLAY_CHANNEL);
  ch.onmessage = (e: MessageEvent) => {
    const d = e.data as DisplaySnapshot | null;
    if (d && d.v === 1 && typeof d.kind === 'string') drawDisplay(host, d);
  };
  ch.postMessage({ hello: 1 });
  // The display keeps the screen awake where it can (an unattended second monitor).
  try {
    void (navigator as Navigator & { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen').catch(() => undefined);
  } catch {
    /* not supported */
  }
}

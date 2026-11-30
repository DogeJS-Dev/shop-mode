/** The staff PIN pad: asks for the PIN before Settings, deleting sales and refund notes. */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { hhmm } from './app.js';
import { checkPin, hashPin, isPin, type PinLock } from './pin.js';
import type { PinHash } from './config.js';
import { t } from './i18n.js';

/** A 4-digit entry with dots and a keypad. Calls `done(pin)` when four digits are in. */
export function pinPad(done: (pin: string) => void): { node: HTMLElement; reset: () => void; setMsg: (tv: string, bad?: boolean) => void } {
  let pin = '';
  const dots = el('div', { class: 'sh-pindots', 'aria-hidden': 'true' });
  const msg = el('p', { class: 'sh-help sh-pinmsg', role: 'status', 'aria-live': 'polite' });
  const field = el('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '4', pattern: '[0-9]*', class: 'sh-pinfield', id: 'sh-pin-input', 'aria-label': t('pin.staffPin4Digits') });
  const paint = () => {
    clear(dots);
    for (let i = 0; i < 4; i++) dots.append(el('span', { class: i < pin.length ? 'on' : '' }));
    field.value = pin;
  };
  const press = (k: string) => {
    if (k === 'back') pin = pin.slice(0, -1);
    else if (/^\d$/.test(k) && pin.length < 4) pin += k;
    paint();
    if (pin.length === 4) {
      const p = pin;
      window.setTimeout(() => done(p), 120);
    }
  };
  field.addEventListener('input', () => {
    pin = field.value.replace(/\D/g, '').slice(0, 4);
    paint();
    if (pin.length === 4) done(pin);
  });
  const keys = el('div', { class: 'sh-pinkeys' });
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back']) {
    if (!k) keys.append(el('span'));
    else keys.append(el('button', { type: 'button', class: 'sh-key sh-pinkey', 'aria-label': k === 'back' ? t('till.delete') : k, onclick: () => press(k) }, k === 'back' ? '⌫' : k));
  }
  paint();
  return {
    node: el('div', { class: 'sh-pinpad' }, field, dots, msg, keys),
    reset: () => {
      pin = '';
      paint();
    },
    setMsg: (tv, bad = false) => {
      msg.textContent = tv;
      msg.className = 'sh-help sh-pinmsg' + (bad ? ' is-bad' : '');
    },
  };
}

export interface PinAsk {
  /** Several PINs that may unlock (managers): the first that matches wins. Default: the shop PIN. */
  hashes?: PinHash[];
  /** The lock that remembers the unlock (default: the shop PIN's). */
  lock?: PinLock;
  title?: string;
  /** Called with the index of the PIN that matched. */
  onMatch?: (i: number) => void;
}

export function askPin(app: ShopApp, reason: string, onOk: () => void, opener: Element | null, opts: PinAsk = {}): void {
  const hashes = opts.hashes ?? (app.cfg.pin ? [app.cfg.pin] : []);
  if (!hashes.length) return onOk();
  const lock = opts.lock ?? app.lock;
  const m = app.modals.pin;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = opts.title ?? t('till.staffPin');
  const pad = pinPad(async (pin) => {
    let hit = -1;
    if (!lock.waitingUntil()) {
      for (let i = 0; i < hashes.length && hit < 0; i++) if (await checkPin(pin, hashes[i] as PinHash)) hit = i;
    }
    // One attempt counts once, whichever PIN it was compared with.
    const r = await lock.unlock(pin, hashes[Math.max(0, hit)] as PinHash);
    if (r.ok) {
      m.close();
      opts.onMatch?.(Math.max(0, hit));
      onOk();
      return;
    }
    pad.reset();
    if (r.reason === 'wait') pad.setMsg(t('pin.tooManyTriesTry', { amount: hhmm(r.until) }), true);
    else pad.setMsg(t('pin.wrongPinTriesLeft', { n: r.left }), true);
  });
  const wait = lock.waitingUntil();
  if (wait) pad.setMsg(t('pin.tooManyTriesTry', { amount: hhmm(wait) }), true);
  m.body.append(el('p', { class: 'sh-sub' }, reason), pad.node);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')));
  m.open(opener);
  window.setTimeout(() => (m.body.querySelector('#sh-pin-input') as HTMLElement | null)?.focus(), 30);
}

/** Set or change the PIN: enter it twice. `done` gets the new hash. */
export function choosePin(app: ShopApp, opener: Element | null, done: () => void, opts: { title?: string; save?: (h: PinHash) => void } = {}): void {
  const m = app.modals.pin;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = opts.title ?? (app.cfg.pin ? t('pin.changeTheStaffPin') : t('pin.setAStaffPin'));
  let first = '';
  const lead = el('p', { class: 'sh-sub' }, t('pin.choose4Digits'));
  const pad = pinPad(async (pin) => {
    if (!isPin(pin)) return;
    if (!first) {
      first = pin;
      lead.textContent = t('pin.enterTheSame4');
      pad.reset();
      return;
    }
    if (pin !== first) {
      first = '';
      lead.textContent = t('pin.choose4Digits');
      pad.reset();
      pad.setMsg(t('pin.theTwoPinsWere'), true);
      return;
    }
    if (opts.save) {
      opts.save(await hashPin(pin));
      m.close();
      done();
      return;
    }
    app.cfg = { ...app.cfg, pin: await hashPin(pin) };
    app.saveConfig();
    app.lock.lock();
    await app.lock.unlock(pin, app.cfg.pin as NonNullable<typeof app.cfg.pin>);
    m.close();
    done();
  });
  m.body.append(lead, pad.node);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')));
  m.open(opener);
  window.setTimeout(() => (m.body.querySelector('#sh-pin-input') as HTMLElement | null)?.focus(), 30);
}

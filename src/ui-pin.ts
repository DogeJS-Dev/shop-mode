/** The staff PIN pad: asks for the PIN before Settings, deleting sales and refund notes. */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { hhmm } from './app.js';
import { hashPin, isPin } from './pin.js';

/** A 4-digit entry with dots and a keypad. Calls `done(pin)` when four digits are in. */
function pinPad(done: (pin: string) => void): { node: HTMLElement; reset: () => void; setMsg: (t: string, bad?: boolean) => void } {
  let pin = '';
  const dots = el('div', { class: 'sh-pindots', 'aria-hidden': 'true' });
  const msg = el('p', { class: 'sh-help sh-pinmsg', role: 'status', 'aria-live': 'polite' });
  const field = el('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '4', pattern: '[0-9]*', class: 'sh-pinfield', id: 'sh-pin-input', 'aria-label': 'Staff PIN, 4 digits' });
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
    else keys.append(el('button', { type: 'button', class: 'sh-key sh-pinkey', 'aria-label': k === 'back' ? 'Delete' : k, onclick: () => press(k) }, k === 'back' ? '⌫' : k));
  }
  paint();
  return {
    node: el('div', { class: 'sh-pinpad' }, field, dots, msg, keys),
    reset: () => {
      pin = '';
      paint();
    },
    setMsg: (t, bad = false) => {
      msg.textContent = t;
      msg.className = 'sh-help sh-pinmsg' + (bad ? ' is-bad' : '');
    },
  };
}

export function askPin(app: ShopApp, reason: string, onOk: () => void, opener: Element | null): void {
  const h = app.cfg.pin;
  if (!h) return onOk();
  const m = app.modals.pin;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = 'Staff PIN';
  const pad = pinPad(async (pin) => {
    const r = await app.lock.unlock(pin, h);
    if (r.ok) {
      m.close();
      onOk();
      return;
    }
    pad.reset();
    if (r.reason === 'wait') pad.setMsg(`Too many tries. Try again at ${hhmm(r.until)}.`, true);
    else pad.setMsg(`Wrong PIN. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left before a short wait.`, true);
  });
  const wait = app.lock.waitingUntil();
  if (wait) pad.setMsg(`Too many tries. Try again at ${hhmm(wait)}.`, true);
  m.body.append(el('p', { class: 'sh-sub' }, reason), pad.node);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, 'Cancel'));
  m.open(opener);
  window.setTimeout(() => (m.body.querySelector('#sh-pin-input') as HTMLElement | null)?.focus(), 30);
}

/** Set or change the PIN: enter it twice. `done` gets the new hash. */
export function choosePin(app: ShopApp, opener: Element | null, done: () => void): void {
  const m = app.modals.pin;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = app.cfg.pin ? 'Change the staff PIN' : 'Set a staff PIN';
  let first = '';
  const lead = el('p', { class: 'sh-sub' }, 'Choose 4 digits.');
  const pad = pinPad(async (pin) => {
    if (!isPin(pin)) return;
    if (!first) {
      first = pin;
      lead.textContent = 'Enter the same 4 digits again.';
      pad.reset();
      return;
    }
    if (pin !== first) {
      first = '';
      lead.textContent = 'Choose 4 digits.';
      pad.reset();
      pad.setMsg('The two PINs were different. Start again.', true);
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
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, 'Cancel'));
  m.open(opener);
  window.setTimeout(() => (m.body.querySelector('#sh-pin-input') as HTMLElement | null)?.focus(), 30);
}

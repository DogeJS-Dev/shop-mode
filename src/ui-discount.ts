/** The discount sheet: 5, 10, 15 or 20 percent in one tap, or a percentage or amount typed in. */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { CURRENCY_SYMBOL, isFiat } from './money.js';
import { discountOf, MAX_DISCOUNT_BP, moneyText, parsePrice, subtotalOf, type Discount } from './cart.js';
import { t } from './i18n.js';

export const DISCOUNT_PERCENTS = [5, 10, 15, 20] as const;

/** "12.5" -> 1250 basis points; null unless 0 < p <= 100 with at most 2 decimals. */
export function parsePercent(text: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{0,2}))?$/.exec(text.trim().replace(/%$/, '').trim());
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp > 0 && bp <= MAX_DISCOUNT_BP ? bp : null;
}

export function openDiscount(app: ShopApp, opener: Element | null): void {
  const m = app.modals.discount;
  const unit = app.cart.currency;
  const sub = subtotalOf(app.cart.lines) + (app.entry ? (parsePrice(app.entry, unit) ?? 0n) : 0n);
  clear(m.body);
  clear(m.foot);
  const apply = (d: Discount | null) => {
    app.setDiscount(d);
    m.close();
    app.announce(d ? t('discount.discountAdded') : t('discount.discountRemoved'));
  };
  const quick = el('div', { class: 'sh-discgrid', role: 'group', 'aria-label': t('discount.percentOff') });
  for (const p of DISCOUNT_PERCENTS) {
    const d: Discount = { kind: 'pct', bp: p * 100 };
    quick.append(el('button', { type: 'button', class: 'sh-tipbtn sh-discq', 'data-disc': String(p), onclick: () => apply(d) }, el('b', {}, p + '%'), el('span', {}, '−' + moneyText(discountOf(sub, d), unit))));
  }
  let kind: 'pct' | 'amt' = 'pct';
  const input = el('input', { type: 'text', inputmode: 'decimal', id: 'sh-disc-v', autocomplete: 'off', placeholder: '12.5', 'aria-describedby': 'sh-disc-msg' });
  const msg = el('p', { class: 'u-help', id: 'sh-disc-msg', role: 'status', 'aria-live': 'polite' });
  const kindSel = el('select', { id: 'sh-disc-kind', 'aria-label': t('discount.percentOrAmount') }, el('option', { value: 'pct' }, t('discount.off3')), el('option', { value: 'amt' }, (isFiat(unit) ? CURRENCY_SYMBOL[unit] : 'DOGE') + t('discount.off2')));
  const read = (): Discount | null => {
    if (kind === 'pct') {
      const bp = parsePercent(input.value);
      return bp === null ? null : { kind: 'pct', bp };
    }
    const v = parsePrice(input.value, unit);
    return v === null ? null : { kind: 'amt', minor: v };
  };
  const preview = () => {
    const d = read();
    msg.className = 'u-help';
    msg.textContent = d ? t('discount.off', { amount: moneyText(discountOf(sub, d), unit), amount2: moneyText(sub, unit) }) : input.value ? (kind === 'pct' ? t('discount.enterAPercentageFrom') : t('till.enterAnAmountSuch')) : '';
  };
  kindSel.addEventListener('change', () => {
    kind = kindSel.value === 'amt' ? 'amt' : 'pct';
    input.placeholder = kind === 'pct' ? '12.5' : isFiat(unit) ? '2.50' : '10';
    preview();
  });
  input.addEventListener('input', preview);
  const go = () => {
    const d = read();
    if (!d) {
      msg.className = 'u-help u-bad';
      msg.textContent = kind === 'pct' ? t('discount.enterAPercentageFrom') : t('till.enterAnAmountSuch');
      input.focus();
      return;
    }
    apply(d);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go();
  });
  m.body.append(
    el('p', { class: 'u-help' }, t('discount.takenOffTheItems', { amount: moneyText(sub, unit) })),
    quick,
    el('label', { for: 'sh-disc-v' }, t('discount.otherDiscount')),
    el('div', { class: 'u-row ap-nowrap sh-discrow' }, input, kindSel),
    msg,
  );
  if (app.discount) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-disc-remove', onclick: () => apply(null) }, t('discount.removeDiscount')));
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')), el('button', { type: 'button', class: 'u-btn sm', id: 'sh-disc-apply', onclick: go }, t('discount.apply')));
  m.open(opener);
}

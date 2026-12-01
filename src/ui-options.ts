/**
 * Options on the till (0.8): the chooser that opens when an item with option groups (or with sizes and option
 * groups) is tapped, and the option-group editor of the Catalogue. The chooser is built for speed: big toggle
 * buttons, the price on the Add button, Add ready at once when every group is optional (one more tap skips
 * them), and a size and the options are chosen on one sheet.
 */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { t } from './i18n.js';
import { cleanName, decimalsOf, moneyText, newKey, parsePrice, type QuickItem, type Variant } from './cart.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat } from './money.js';
import { allOptional, choiceProblem, groupsOf, itemsUsing, MAX_OPTIONS, orderPicks, picksPrice, type OptionGroup, type OptionPick } from './options.js';
import { canAdd, countOf } from './stock.js';

/** "+$0.50" (or nothing for a free option). */
function plus(price: string, it: QuickItem): string {
  return BigInt(price) > 0n ? '+' + moneyText(BigInt(price), it.currency) : '';
}

export function openChooser(app: ShopApp, it: QuickItem, opener: Element | null, variant?: Variant): void {
  const m = app.modals.item;
  const groups = groupsOf(it, app.groups);
  const sizes = !variant && it.variants?.length ? it.variants : [];
  let size: Variant | undefined = variant;
  let picks: OptionPick[] = [];
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = it.name;
  const msg = el('p', { class: 'u-help sh-opt-msg', id: 'sh-opt-msg', role: 'status', 'aria-live': 'polite' });
  const add = el('button', { type: 'button', class: 'u-btn sh-opt-add', id: 'sh-opt-add' });
  const problem = () => (sizes.length && !size ? t('opt.chooseOne', { group: t('cat.sizes') }) : choiceProblem(groups, picks));
  const paint = () => {
    for (const b of Array.from(m.body.querySelectorAll<HTMLElement>('[data-opt]'))) {
      const on = picks.some((p) => p.group === b.dataset.group && p.id === b.dataset.opt);
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
    }
    for (const b of Array.from(m.body.querySelectorAll<HTMLElement>('[data-size]'))) {
      const on = b.dataset.size === size?.id;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
    }
    const base = BigInt(size ? size.price : it.price);
    const total = base + picksPrice(picks);
    const p = problem();
    add.disabled = !!p;
    add.textContent = t('opt.addFor', { amount: moneyText(total, it.currency) });
    msg.textContent = p;
  };
  const go = () => {
    if (problem()) return paint();
    m.close();
    app.tapItem(it, opener, size, undefined, orderPicks(groups, picks));
  };
  add.addEventListener('click', go);
  if (sizes.length) {
    const box = el('div', { class: 'sh-opt-grid', role: 'group', 'aria-labelledby': 'sh-opt-size-h' });
    for (const v of sizes) {
      const chk = canAdd(it, v, app.cart.lines, app.now(), app.stockRules());
      const left = app.cfg.stock ? countOf(it, v) : undefined;
      box.append(el('button', { type: 'button', class: 'sh-optbtn', 'data-size': v.id, 'aria-pressed': 'false', disabled: !chk.ok, onclick: () => { size = v; paint(); } }, el('b', {}, v.name), el('span', {}, moneyText(BigInt(v.price), it.currency)), !chk.ok ? el('small', { class: 'sh-optbtn-out' }, t('stock.soldOut')) : left !== undefined && left <= app.cfg.stockLow ? el('small', {}, t('stock.left', { n: Math.max(0, left) })) : null));
    }
    m.body.append(el('fieldset', { class: 'sh-optgroup' }, el('legend', { id: 'sh-opt-size-h' }, el('b', {}, t('cat.sizes')), el('small', {}, t('opt.requiredOne'))), box));
  }
  for (const g of groups) {
    const box = el('div', { class: 'sh-opt-grid', role: 'group', 'aria-labelledby': 'sh-opt-h-' + g.id });
    for (const o of g.options) {
      box.append(el('button', { type: 'button', class: 'sh-optbtn', 'data-opt': o.id, 'data-group': g.id, 'aria-pressed': 'false', onclick: () => {
        const on = picks.some((p) => p.group === g.id && p.id === o.id);
        if (on) picks = picks.filter((p) => !(p.group === g.id && p.id === o.id));
        else picks = [...(g.multi ? picks : picks.filter((p) => p.group !== g.id)), { id: o.id, group: g.id, name: o.name, price: o.price }];
        paint();
      } }, el('b', {}, o.name), el('span', {}, plus(o.price, it))));
    }
    const how = g.required ? (g.multi ? t('opt.requiredAny') : t('opt.requiredOne')) : g.multi ? t('opt.optionalAny') : t('opt.optionalOne');
    m.body.append(el('fieldset', { class: 'sh-optgroup' + (g.required ? ' is-req' : '') }, el('legend', { id: 'sh-opt-h-' + g.id }, el('b', {}, g.name), el('small', {}, how)), box));
  }
  m.body.append(msg);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')), add);
  paint();
  m.open(opener);
  // Everything optional: Add is ready (one tap skips the options). Otherwise the first choice.
  window.setTimeout(() => ((allOptional(groups) && !sizes.length ? add : m.body.querySelector<HTMLElement>('button:not([disabled])')) ?? add).focus(), 30);
}

/** The Catalogue's "Options" part: the shop's option groups, each shared by any number of items. */
export function groupsSection(app: ShopApp, redraw: () => void): HTMLElement {
  const box = el('section', { class: 'sh-catbox sh-groups', id: 'sh-groups', 'aria-labelledby': 'sh-groups-h' }, el('h2', { class: 'sh-eyebrow', id: 'sh-groups-h' }, t('opt.groups')));
  if (!app.groups.length) box.append(el('p', { class: 'u-help', id: 'sh-groups-empty' }, t('opt.groupsEmpty')));
  const ul = el('ul', { class: 'sh-grouplist' });
  for (const g of app.groups) {
    const n = itemsUsing(app.items, g.id).length;
    ul.append(el('li', {}, el('button', { type: 'button', class: 'sh-grouprow', 'data-group': g.id, onclick: (e) => openGroupEditor(app, g, e.currentTarget as Element, redraw) }, el('b', {}, g.name), el('small', {}, [g.options.map((o) => o.name).join(', '), g.required ? t('opt.required') : t('opt.optional'), t('opt.usedBy', { n })].join(' · ')))));
  }
  box.append(ul, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-group-add', onclick: (e) => openGroupEditor(app, null, e.currentTarget as Element, redraw) }, t('opt.addGroup')));
  return box;
}

/** Add or change an option group: its name, required or not, one choice or several, and its options with prices. */
export function openGroupEditor(app: ShopApp, g: OptionGroup | null, opener: Element | null, done: () => void): void {
  const m = app.modals.group;
  const cur = app.cfg.currency;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = g ? t('opt.editGroup') : t('opt.addGroupTitle');
  const name = el('input', { type: 'text', id: 'sh-g-name', maxlength: '24', autocomplete: 'off', autocapitalize: 'words', placeholder: t('opt.groupNamePh') });
  name.value = g?.name ?? '';
  const sw = (id: string, label: string, help: string, on: boolean) => {
    const input = el('input', { type: 'checkbox', class: 'u-switch', id, role: 'switch' });
    input.checked = on;
    return [input, el('label', { class: 'u-set sh-swrow', for: id }, el('div', {}, el('b', {}, label), el('small', {}, help)), input)] as const;
  };
  const [reqIn, reqRow] = sw('sh-g-req', t('opt.required'), t('opt.requiredHelp'), !!g?.required);
  const [multiIn, multiRow] = sw('sh-g-multi', t('opt.multi'), t('opt.multiHelp'), !!g?.multi);
  let rows = (g?.options ?? []).map((o) => ({ id: o.id, name: o.name, price: BigInt(o.price) > 0n ? formatScaled(BigInt(o.price), decimalsOf(cur), 2) : '' }));
  if (!rows.length) rows = [{ id: newKey('o'), name: '', price: '' }, { id: newKey('o'), name: '', price: '' }];
  const list = el('div', { class: 'sh-variants', id: 'sh-g-options' });
  const sym = isFiat(cur) ? CURRENCY_SYMBOL[cur] : '';
  const draw = () => {
    clear(list);
    rows.forEach((r, i) => {
      const n = el('input', { type: 'text', class: 'sh-vname', maxlength: '24', autocomplete: 'off', placeholder: t('opt.optionNamePh'), 'aria-label': t('opt.optionN', { n: i + 1 }) });
      n.value = r.name;
      n.addEventListener('input', () => (r.name = n.value));
      const p = el('input', { type: 'text', class: 'sh-vprice', inputmode: 'decimal', autocomplete: 'off', placeholder: sym + '0.00', 'aria-label': t('opt.optionPriceN', { n: i + 1 }) });
      p.value = r.price;
      p.addEventListener('input', () => (r.price = p.value));
      list.append(el('div', { class: 'sh-vrow' }, n, p, el('button', { type: 'button', class: 'sh-iconbtn sh-vdel', 'aria-label': t('opt.removeOption', { name: r.name || String(i + 1) }), onclick: () => { rows = rows.filter((x) => x !== r); draw(); } }, '✕')));
    });
    list.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-g-addopt', disabled: rows.length >= MAX_OPTIONS, onclick: () => { rows.push({ id: newKey('o'), name: '', price: '' }); draw(); list.querySelectorAll<HTMLInputElement>('.sh-vname')[rows.length - 1]?.focus(); } }, t('opt.addOption')));
  };
  draw();
  const msg = el('p', { class: 'u-help', id: 'sh-g-msg', role: 'status', 'aria-live': 'polite' });
  // Which items use it: ticked here, so a new group can be put on items at once.
  const users = new Set(g ? itemsUsing(app.items, g.id).map((i) => i.id) : []);
  const pick = el('details', { class: 'sh-s-more', id: 'sh-g-items' }, el('summary', {}, t('opt.onItems', { n: users.size })));
  const pickList = el('div', { class: 'sh-g-itemlist' });
  for (const it of app.items) {
    const box = el('input', { type: 'checkbox', class: 'sh-tick', id: 'sh-g-i-' + it.id });
    box.checked = users.has(it.id);
    box.addEventListener('change', () => {
      if (box.checked) users.add(it.id);
      else users.delete(it.id);
      (pick.firstElementChild as HTMLElement).textContent = t('opt.onItems', { n: users.size });
    });
    pickList.append(el('label', { class: 'sh-g-item', for: 'sh-g-i-' + it.id }, box, it.name));
  }
  pick.append(pickList);
  const save = () => {
    const n = cleanName(name.value, 24);
    if (!n) {
      msg.textContent = t('opt.needName');
      msg.className = 'u-help u-bad';
      name.focus();
      return;
    }
    const options = [];
    for (const r of rows) {
      if (!r.name.trim() && !r.price.trim()) continue;
      const price = r.price.trim() === '' || /^0+([.,]0*)?$/.test(r.price.trim()) ? 0n : parsePrice(r.price, cur);
      if (!cleanName(r.name, 24) || price === null) {
        msg.textContent = t('opt.badOption');
        msg.className = 'u-help u-bad';
        return;
      }
      options.push({ id: r.id, name: cleanName(r.name, 24), price: price.toString() });
    }
    if (!options.length) {
      msg.textContent = t('opt.needOption');
      msg.className = 'u-help u-bad';
      return;
    }
    const next: OptionGroup = { id: g?.id ?? newKey('g'), name: n, required: reqIn.checked, multi: multiIn.checked, options };
    app.saveGroups(g ? app.groups.map((x) => (x.id === g.id ? next : x)) : [...app.groups, next]);
    app.saveItems(app.items.map((i) => {
      const has = !!i.groups?.includes(next.id);
      if (users.has(i.id) && !has) return { ...i, groups: [...(i.groups ?? []), next.id] };
      if (!users.has(i.id) && has) {
        const rest = (i.groups ?? []).filter((x) => x !== next.id);
        const { groups: _g, ...r } = i;
        return rest.length ? { ...r, groups: rest } : r;
      }
      return i;
    }));
    m.close();
    app.announce(t('opt.saved', { name: n }));
    done();
  };
  m.body.append(el('label', { for: 'sh-g-name' }, t('opt.groupName')), name, el('p', { class: 'sh-label' }, t('opt.options')), list, reqRow, multiRow, pick, msg);
  if (g) {
    let armed = false;
    const del = el('button', { type: 'button', class: 'u-btn alt sm sh-it-del', id: 'sh-g-del', onclick: () => {
      if (!armed) {
        armed = true;
        del.textContent = t('opt.tapAgainDelete');
        return;
      }
      app.saveGroups(app.groups.filter((x) => x.id !== g.id));
      app.saveItems(app.items.map((i) => (i.groups?.includes(g.id) ? (() => { const rest = (i.groups ?? []).filter((x) => x !== g.id); const { groups: _g, ...r } = i; return rest.length ? { ...r, groups: rest } : r; })() : i)));
      m.close();
      done();
    } }, t('opt.deleteGroup'));
    m.body.append(el('div', { class: 'u-row' }, del));
  }
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')), el('button', { type: 'button', class: 'u-btn sm', id: 'sh-g-save', onclick: save }, t('items.save')));
  m.open(opener);
  if (!g && window.matchMedia?.('(pointer: fine)').matches) window.setTimeout(() => name.focus(), 30);
}

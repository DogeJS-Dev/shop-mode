/**
 * Items on the till: the "+ Add item" tile, the add/edit sheet (name, price, a colour from large swatches),
 * Edit mode on the grid (tap a tile to change it, arrows to reorder), press and hold a tile to edit it, and
 * the "Add your first items" step after setup with three suggestions.
 */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat, type Currency } from './money.js';
import { cleanName, decimalsOf, ITEM_COLOURS, MAX_ITEMS, moneyText, newKey, parsePrice, type ItemColour, type QuickItem, type Variant } from './cart.js';
import { duplicateItem, type Category } from './catalogue.js';
import { t } from './i18n.js';

export const COLOUR_NAME: Record<ItemColour, string> = { '': t('items.plain'), yellow: t('items.yellow'), green: t('items.green'), blue: t('items.blue'), red: t('items.red'), purple: t('items.purple'), grey: t('items.grey') };

/** Three examples for a new till, priced in its currency (DOGE tills: whole DOGE). */
export function itemSuggestions(c: Currency): QuickItem[] {
  const fiat = isFiat(c);
  const p = (cents: number, doge: number) => (fiat ? BigInt(cents) : BigInt(doge) * 100_000_000n).toString();
  return [
    { id: 'sug-coffee', name: 'Coffee', price: p(300, 30), currency: c, colour: 'yellow' },
    { id: 'sug-tea', name: 'Tea', price: p(250, 25), currency: c, colour: 'green' },
    { id: 'sug-cake', name: 'Cake', price: p(400, 40), currency: c, colour: 'red' },
  ];
}

/** Calls `fn` when the node is pressed and held (`ms`) without moving; the click after it is swallowed. */
export function longPress(node: HTMLElement, fn: () => void, ms = 550): void {
  let timer = 0;
  let x = 0;
  let y = 0;
  let fired = false;
  const stop = () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
  };
  node.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    fired = false;
    x = e.clientX;
    y = e.clientY;
    stop();
    timer = window.setTimeout(() => {
      timer = 0;
      fired = true;
      fn();
    }, ms);
  });
  node.addEventListener('pointermove', (e) => {
    if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) stop();
  });
  node.addEventListener('pointerup', stop);
  node.addEventListener('pointercancel', stop);
  // Android and desktop: the context menu gesture (long press, right click) edits too.
  node.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (fired) return;
    stop();
    fired = true;
    fn();
  });
  node.addEventListener('click', (e) => {
    if (!fired) return;
    fired = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}

/** The colour swatches: a radio group of large buttons. */
function swatches(current: ItemColour, onPick: (c: ItemColour) => void): HTMLElement {
  let cur = current;
  const box = el('div', { class: 'sh-swatches', role: 'radiogroup', 'aria-label': t('items.colour') });
  const paint = () => {
    for (const b of Array.from(box.children) as HTMLElement[]) {
      const on = b.dataset.colour === cur;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  };
  for (const c of ITEM_COLOURS) {
    box.append(el('button', { type: 'button', role: 'radio', class: 'sh-swatch' + (c ? ' c-' + c : ' is-plain'), 'data-colour': c, 'aria-label': COLOUR_NAME[c], title: COLOUR_NAME[c], onclick: () => { cur = c; paint(); onPick(c); } }));
  }
  box.addEventListener('keydown', (e) => {
    const list = ITEM_COLOURS as readonly ItemColour[];
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    cur = list[(list.indexOf(cur) + d + list.length) % list.length] as ItemColour;
    paint();
    onPick(cur);
    (box.querySelector(`[data-colour="${cur}"]`) as HTMLElement | null)?.focus();
  });
  paint();
  return box;
}

/**
 * Add a new item (`item` null) or change one: name, price and colour; for an existing item also move it
 * earlier or later, and delete it. Asks only for what is needed; Save is the one primary action.
 */
export function openItemSheet(app: ShopApp, item: QuickItem | null, opener: Element | null, after?: () => void): void {
  const m = app.modals.item;
  // Items are priced in the shop's currency (the till shows them once it has a rate for it).
  const cur = app.cfg.currency;
  const editing = item !== null;
  let colour: ItemColour = item?.colour ?? 'yellow';
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = editing ? t('items.editItem') : t('till.addAnItem');
  const name = el('input', { type: 'text', id: 'sh-it-name', maxlength: '40', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'next', placeholder: t('items.flatWhite') });
  name.value = item?.name ?? '';
  const price = el('input', { type: 'text', id: 'sh-it-price', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', placeholder: isFiat(cur) ? '3.50' : '25' });
  if (item) price.value = formatScaled(BigInt(item.price), decimalsOf(item.currency), 2);
  const msg = el('p', { class: 'u-help', id: 'sh-it-msg', role: 'status', 'aria-live': 'polite' });
  const preview = el('div', { class: 'sh-it-preview', 'aria-hidden': 'true' });
  const drawPreview = () => {
    clear(preview);
    const v = parsePrice(price.value, cur);
    preview.className = 'sh-it-preview sh-item' + (colour ? ' c-' + colour : '');
    preview.append(el('span', { class: 'sh-item-n' }, cleanName(name.value) || t('items.itemName')), el('span', { class: 'sh-item-p' }, v !== null ? moneyText(v, cur) : isFiat(cur) ? CURRENCY_SYMBOL[cur] + '0.00' : '0 DOGE'));
  };
  name.addEventListener('input', drawPreview);
  price.addEventListener('input', () => {
    price.removeAttribute('aria-invalid');
    msg.textContent = '';
    drawPreview();
  });
  /* 0.6: the catalogue's fields (category up front; the rest under More options) */
  const catSel = el('select', { id: 'sh-it-cat' }, el('option', { value: '' }, t('cat.noCategory')), ...app.categories.map((c) => el('option', { value: c.id, selected: item?.category === c.id }, c.name)), el('option', { value: '+new' }, t('cat.newCategoryOption')));
  if (!item && app.itemTab && app.categories.some((c) => c.id === app.itemTab)) catSel.value = app.itemTab;
  catSel.addEventListener('change', () => {
    if (catSel.value !== '+new') return;
    const nm = cleanName(window.prompt(t('cat.newCategoryPrompt')) ?? '', 24);
    if (!nm) {
      catSel.value = '';
      return;
    }
    const c: Category = { id: newKey('c'), name: nm, colour: '' };
    app.saveCategories([...app.categories, c]);
    catSel.insertBefore(el('option', { value: c.id }, c.name), catSel.lastElementChild);
    catSel.value = c.id;
  });
  const code = el('input', { type: 'text', id: 'sh-it-code', maxlength: '12', autocomplete: 'off', autocapitalize: 'characters', class: 'sh-short', placeholder: 'FW' });
  code.value = item?.code ?? '';
  const flag = (id: string, label: string, help: string, on: boolean) => {
    const input = el('input', { type: 'checkbox', class: 'u-switch', id, role: 'switch' });
    input.checked = on;
    return [input, el('label', { class: 'u-set sh-swrow', for: id }, el('div', {}, el('b', {}, label), el('small', {}, help)), input)] as const;
  };
  const [favIn, favRow] = flag('sh-it-fav', t('cat.favourite'), t('cat.favouriteHelp'), !!item?.favourite);
  const [askIn, askRow] = flag('sh-it-ask', t('cat.askPriceLabel'), t('cat.askPriceHelp'), !!item?.askPrice);
  const [hidIn, hidRow] = flag('sh-it-hidden', t('cat.hideOnTill'), t('cat.hideOnTillHelp'), !!item?.hidden);
  let variants: { id: string; name: string; price: string }[] = (item?.variants ?? []).map((v) => ({ ...v, price: formatScaled(BigInt(v.price), decimalsOf(item?.currency ?? cur), 2) }));
  const vList = el('div', { class: 'sh-variants', id: 'sh-it-variants' });
  const drawVariants = () => {
    clear(vList);
    variants.forEach((v, i) => {
      const vn = el('input', { type: 'text', class: 'sh-vname', maxlength: '24', autocomplete: 'off', placeholder: t('cat.sizeName'), 'aria-label': t('cat.sizeNameN', { n: i + 1 }) });
      vn.value = v.name;
      vn.addEventListener('input', () => (v.name = vn.value));
      const vp = el('input', { type: 'text', class: 'sh-vprice', inputmode: 'decimal', autocomplete: 'off', placeholder: isFiat(cur) ? '3.50' : '25', 'aria-label': t('cat.sizePriceN', { n: i + 1 }) });
      vp.value = v.price;
      vp.addEventListener('input', () => (v.price = vp.value));
      vList.append(el('div', { class: 'sh-vrow' }, vn, vp, el('button', { type: 'button', class: 'sh-iconbtn sh-vdel', 'aria-label': t('cat.removeSize', { name: v.name || String(i + 1) }), onclick: () => { variants = variants.filter((x) => x !== v); drawVariants(); } }, '✕')));
    });
    vList.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-addsize', disabled: variants.length >= 12, onclick: () => { variants.push({ id: newKey('v'), name: '', price: '' }); drawVariants(); (vList.querySelectorAll<HTMLInputElement>('.sh-vname')[variants.length - 1])?.focus(); } }, t('cat.addSize')));
  };
  drawVariants();
  const more = el('details', { class: 'sh-s-more sh-it-more', id: 'sh-it-more', ...(item && (item.code || item.variants || item.askPrice || item.favourite || item.hidden) ? { open: true } : {}) },
    el('summary', {}, t('cat.moreOptions')),
    favRow,
    el('p', { class: 'sh-label' }, t('cat.sizes')),
    el('p', { class: 'u-help' }, t('cat.sizesHelp')),
    vList,
    askRow,
    el('label', { for: 'sh-it-code' }, t('cat.shortCode'), ' ', el('span', { class: 'sh-opt' }, t('till.optional'))),
    code,
    hidRow,
  );
  const save = () => {
    const n = cleanName(name.value);
    const ask = askIn.checked;
    const v = ask && price.value.trim() === '' ? 0n : parsePrice(price.value, cur);
    const vs: Variant[] = [];
    for (const x of variants) {
      if (!x.name.trim() && !x.price.trim()) continue;
      const vp = parsePrice(x.price, cur);
      if (!cleanName(x.name, 24) || vp === null) {
        msg.textContent = t('cat.sizeNeedsBoth');
        msg.className = 'u-help u-bad';
        more.open = true;
        return;
      }
      vs.push({ id: x.id, name: cleanName(x.name, 24), price: vp.toString() });
    }
    const extra = {
      ...(catSel.value && catSel.value !== '+new' ? { category: catSel.value } : {}),
      ...(cleanName(code.value, 12) ? { code: cleanName(code.value, 12) } : {}),
      ...(vs.length ? { variants: vs } : {}),
      ...(ask ? { askPrice: true } : {}),
      ...(favIn.checked ? { favourite: true } : {}),
      ...(hidIn.checked ? { hidden: true } : {}),
    };
    if (!n) {
      msg.textContent = t('items.giveTheItemA');
      msg.className = 'u-help u-bad';
      name.focus();
      return;
    }
    if (v === null && !vs.length) {
      msg.textContent = isFiat(cur) ? t('items.enterAPriceSuch') : t('items.enterAPriceIn');
      msg.className = 'u-help u-bad';
      price.setAttribute('aria-invalid', 'true');
      price.focus();
      return;
    }
    const p = (v ?? BigInt((vs[0] as Variant).price)).toString();
    let list = app.items.slice();
    if (editing) list = list.map((i) => (i.id === item.id ? { id: i.id, name: n, price: p, currency: cur, colour, ...extra } : i));
    else {
      if (list.length >= MAX_ITEMS) return;
      list.push({ id: newKey('i'), name: n, price: p, currency: cur, colour, ...extra });
    }
    app.saveItems(list);
    m.close();
    app.afterItems();
    app.announce(editing ? t('items.saved', { n }) : t('items.added', { n }));
    after?.();
  };
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      price.focus();
    }
  });
  price.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      save();
    }
  });
  const sym = isFiat(cur) ? el('span', { class: 'sh-it-sym', 'aria-hidden': 'true' }, CURRENCY_SYMBOL[cur]) : el('span', { class: 'sh-it-sym is-doge', 'aria-hidden': 'true' }, 'DOGE');
  m.body.append(
    el('label', { for: 'sh-it-name' }, t('items.name')),
    name,
    el('label', { for: 'sh-it-price' }, t('items.price')),
    el('div', { class: 'sh-it-pricewrap' + (isFiat(cur) ? '' : ' is-doge') }, sym, price),
    el('p', { class: 'sh-label', id: 'sh-it-colour-l' }, t('items.colour')),
    swatches(colour, (c) => {
      colour = c;
      drawPreview();
    }),
    el('label', { for: 'sh-it-cat' }, t('cat.category')),
    catSel,
    more,
    msg,
    preview,
  );
  if (editing) {
    const idx = app.items.findIndex((i) => i.id === item.id);
    const move = (d: number) => {
      const list = app.items.slice();
      const i = list.findIndex((x) => x.id === item.id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j] as QuickItem, list[i] as QuickItem];
      app.saveItems(list);
      app.afterItems();
      earlier.disabled = j === 0;
      later.disabled = j === list.length - 1;
      app.announce(t('till.moved', { name: item.name, v: d < 0 ? 'earlier' : 'later' }));
    };
    const earlier = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-earlier', disabled: idx <= 0, onclick: () => move(-1) }, t('items.moveEarlier'));
    const later = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-later', disabled: idx >= app.items.length - 1, onclick: () => move(1) }, t('items.moveLater'));
    let armed = false;
    const del = el('button', { type: 'button', class: 'u-btn alt sm sh-it-del', id: 'sh-it-delete', onclick: () => {
      if (!armed) {
        armed = true;
        del.textContent = t('items.tapAgainToDelete');
        window.setTimeout(() => {
          armed = false;
          if (del.isConnected) del.textContent = t('items.deleteItem');
        }, 4000);
        return;
      }
      app.saveItems(app.items.filter((i) => i.id !== item.id));
      m.close();
      app.afterItems();
      app.announce(t('items.deleted', { name: item.name }));
      after?.();
    } }, t('items.deleteItem'));
    const dup = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-dup', onclick: () => {
      app.saveItems(duplicateItem(app.items, item.id));
      m.close();
      app.afterItems();
      app.announce(t('cat.duplicated', { name: item.name }));
      after?.();
    } }, t('cat.duplicate'));
    m.body.append(el('div', { class: 'u-row sh-it-move' }, earlier, later), el('div', { class: 'u-row' }, dup, del));
  }
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-cancel', onclick: () => m.close() }, t('discount.cancel')),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-it-save', onclick: save }, editing ? t('items.save') : t('till.addItem')),
  );
  drawPreview();
  m.open(opener);
  // Do not raise the on-screen keyboard over the sheet on touch screens before the person asks for it.
  if (!editing && window.matchMedia?.('(pointer: fine)').matches) window.setTimeout(() => name.focus(), 30);
}

/** An item with sizes: one big button per size; the chosen one goes into the sale. */
export function openVariantSheet(app: ShopApp, it: QuickItem, opener: Element | null): void {
  const m = app.modals.item;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = it.name;
  const grid = el('div', { class: 'sh-vgrid', role: 'group', 'aria-label': t('cat.chooseSize', { name: it.name }) });
  for (const v of it.variants ?? []) {
    grid.append(el('button', { type: 'button', class: 'sh-vbtn', 'data-variant': v.id, onclick: () => { m.close(); app.tapItem(it, opener, v); } }, el('b', {}, v.name), el('span', {}, moneyText(BigInt(v.price), it.currency))));
  }
  m.body.append(grid);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')));
  m.open(opener);
  window.setTimeout(() => grid.querySelector<HTMLElement>('button')?.focus(), 30);
}

/** An open-price item: the price is typed each time (a keypad-friendly field). */
export function openAskPrice(app: ShopApp, it: QuickItem, opener: Element | null): void {
  const m = app.modals.item;
  const cur = it.currency;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = it.name;
  const input = el('input', { type: 'text', id: 'sh-ask-price', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', placeholder: isFiat(cur) ? '3.50' : '25', 'aria-describedby': 'sh-ask-msg' });
  if (BigInt(it.price) > 0n) input.value = formatScaled(BigInt(it.price), decimalsOf(cur), 2);
  const msg = el('p', { class: 'u-help', id: 'sh-ask-msg', role: 'status' }, t('cat.askPriceSheet'));
  const add = () => {
    const v = parsePrice(input.value, cur);
    if (v === null) {
      msg.textContent = isFiat(cur) ? t('items.enterAPriceSuch') : t('items.enterAPriceIn');
      msg.className = 'u-help u-bad';
      input.focus();
      return;
    }
    m.close();
    app.tapItem(it, opener, undefined, v);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  });
  const sym = isFiat(cur) ? el('span', { class: 'sh-it-sym', 'aria-hidden': 'true' }, CURRENCY_SYMBOL[cur]) : el('span', { class: 'sh-it-sym is-doge', 'aria-hidden': 'true' }, 'DOGE');
  m.body.append(el('label', { for: 'sh-ask-price' }, t('items.price')), el('div', { class: 'sh-it-pricewrap' + (isFiat(cur) ? '' : ' is-doge') }, sym, input), msg);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')), el('button', { type: 'button', class: 'u-btn sm', id: 'sh-ask-add', onclick: add }, t('cat.addToSale')));
  m.open(opener);
  window.setTimeout(() => {
    input.focus();
    input.select();
  }, 30);
}

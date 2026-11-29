/**
 * Items on the till: the "+ Add item" tile, the add/edit sheet (name, price, a colour from large swatches),
 * Edit mode on the grid (tap a tile to change it, arrows to reorder), press and hold a tile to edit it, and
 * the "Add your first items" step after setup with three suggestions.
 */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat, type Currency } from './money.js';
import { cleanName, decimalsOf, ITEM_COLOURS, MAX_ITEMS, moneyText, newKey, parsePrice, type ItemColour, type QuickItem } from './cart.js';

export const COLOUR_NAME: Record<ItemColour, string> = { '': 'Plain', yellow: 'Yellow', green: 'Green', blue: 'Blue', red: 'Red', purple: 'Purple', grey: 'Grey' };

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
  const box = el('div', { class: 'sh-swatches', role: 'radiogroup', 'aria-label': 'Colour' });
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
  if (title) title.textContent = editing ? 'Edit item' : 'Add an item';
  const name = el('input', { type: 'text', id: 'sh-it-name', maxlength: '40', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'next', placeholder: 'Flat white' });
  name.value = item?.name ?? '';
  const price = el('input', { type: 'text', id: 'sh-it-price', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', placeholder: isFiat(cur) ? '3.50' : '25' });
  if (item) price.value = formatScaled(BigInt(item.price), decimalsOf(item.currency), 2);
  const msg = el('p', { class: 'u-help', id: 'sh-it-msg', role: 'status', 'aria-live': 'polite' });
  const preview = el('div', { class: 'sh-it-preview', 'aria-hidden': 'true' });
  const drawPreview = () => {
    clear(preview);
    const v = parsePrice(price.value, cur);
    preview.className = 'sh-it-preview sh-item' + (colour ? ' c-' + colour : '');
    preview.append(el('span', { class: 'sh-item-n' }, cleanName(name.value) || 'Item name'), el('span', { class: 'sh-item-p' }, v !== null ? moneyText(v, cur) : isFiat(cur) ? CURRENCY_SYMBOL[cur] + '0.00' : '0 DOGE'));
  };
  name.addEventListener('input', drawPreview);
  price.addEventListener('input', () => {
    price.removeAttribute('aria-invalid');
    msg.textContent = '';
    drawPreview();
  });
  const save = () => {
    const n = cleanName(name.value);
    const v = parsePrice(price.value, cur);
    if (!n) {
      msg.textContent = 'Give the item a name.';
      msg.className = 'u-help u-bad';
      name.focus();
      return;
    }
    if (v === null) {
      msg.textContent = isFiat(cur) ? 'Enter a price, such as 3.50.' : 'Enter a price in DOGE, such as 25.';
      msg.className = 'u-help u-bad';
      price.setAttribute('aria-invalid', 'true');
      price.focus();
      return;
    }
    let list = app.items.slice();
    if (editing) list = list.map((i) => (i.id === item.id ? { ...i, name: n, price: v.toString(), currency: cur, colour } : i));
    else {
      if (list.length >= MAX_ITEMS) return;
      list.push({ id: newKey('i'), name: n, price: v.toString(), currency: cur, colour });
    }
    app.saveItems(list);
    m.close();
    app.afterItems();
    app.announce(editing ? `${n} saved` : `${n} added`);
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
    el('label', { for: 'sh-it-name' }, 'Name'),
    name,
    el('label', { for: 'sh-it-price' }, 'Price'),
    el('div', { class: 'sh-it-pricewrap' + (isFiat(cur) ? '' : ' is-doge') }, sym, price),
    el('p', { class: 'sh-label', id: 'sh-it-colour-l' }, 'Colour'),
    swatches(colour, (c) => {
      colour = c;
      drawPreview();
    }),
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
      app.announce(`${item.name} moved ${d < 0 ? 'earlier' : 'later'}`);
    };
    const earlier = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-earlier', disabled: idx <= 0, onclick: () => move(-1) }, '← Move earlier');
    const later = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-later', disabled: idx >= app.items.length - 1, onclick: () => move(1) }, 'Move later →');
    let armed = false;
    const del = el('button', { type: 'button', class: 'u-btn alt sm sh-it-del', id: 'sh-it-delete', onclick: () => {
      if (!armed) {
        armed = true;
        del.textContent = 'Tap again to delete';
        window.setTimeout(() => {
          armed = false;
          if (del.isConnected) del.textContent = 'Delete item';
        }, 4000);
        return;
      }
      app.saveItems(app.items.filter((i) => i.id !== item.id));
      m.close();
      app.afterItems();
      app.announce(`${item.name} deleted`);
      after?.();
    } }, 'Delete item');
    m.body.append(el('div', { class: 'u-row sh-it-move' }, earlier, later), el('div', { class: 'u-row' }, del));
  }
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-cancel', onclick: () => m.close() }, 'Cancel'),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-it-save', onclick: save }, editing ? 'Save' : 'Add item'),
  );
  drawPreview();
  m.open(opener);
  // Do not raise the on-screen keyboard over the sheet on touch screens before the person asks for it.
  if (!editing && window.matchMedia?.('(pointer: fine)').matches) window.setTimeout(() => name.focus(), 30);
}

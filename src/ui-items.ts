/**
 * Items on the till: the "+ Add item" tile, the add/edit sheet (name, price, a colour from large swatches),
 * Edit mode on the grid (tap a tile to change it, arrows to reorder), press and hold a tile to edit it, and
 * the first-run step (0.7: starter catalogues, starter.ts).
 */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { CURRENCY_SYMBOL, formatScaled, isFiat } from './money.js';
import { cleanName, decimalsOf, ITEM_COLOURS, MAX_ITEMS, moneyText, newKey, parsePrice, type ItemColour, type QuickItem, type Variant } from './cart.js';
import { duplicateItem, type Category } from './catalogue.js';
import { t } from './i18n.js';
import { canAdd, countOf, setSoldOut, soldOutToday } from './stock.js';
import { photoFrom } from './photos.js';

export const COLOUR_NAME: Record<ItemColour, string> = { '': t('items.plain'), yellow: t('items.yellow'), green: t('items.green'), blue: t('items.blue'), red: t('items.red'), purple: t('items.purple'), grey: t('items.grey') };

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
      // 0.8: the finger lifts over the sheet that just opened: the click it makes must not close it.
      const block = (ev: Event) => {
        if (!ev.isTrusted) return;
        ev.preventDefault();
        ev.stopPropagation();
      };
      document.addEventListener('click', block, true);
      const release = () => window.setTimeout(() => document.removeEventListener('click', block, true), 200);
      window.addEventListener('pointerup', release, { once: true });
      window.addEventListener('pointercancel', release, { once: true });
      window.setTimeout(() => document.removeEventListener('click', block, true), 4000);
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

/** A typed stock count: a whole number (null when left empty, false when it is not a count). */
export function readCount(text: string): number | null | false {
  const v = text.trim();
  if (!v) return null;
  if (!/^-?\d{1,5}$/.test(v)) return false;
  const n = Number(v);
  return n >= -9999 && n <= 99999 ? n : false;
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
    const pic = photo;
    preview.className = 'sh-it-preview sh-item' + (colour ? ' c-' + colour : '') + (pic ? ' has-photo' : '');
    if (pic) preview.append(el('img', { class: 'sh-item-img', src: pic, alt: '' }));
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
  const code = el('input', { type: 'text', id: 'sh-it-code', maxlength: '24', autocomplete: 'off', autocapitalize: 'characters', class: 'sh-short', placeholder: 'FW' });
  code.value = item?.code ?? '';
  const flag = (id: string, label: string, help: string, on: boolean) => {
    const input = el('input', { type: 'checkbox', class: 'u-switch', id, role: 'switch' });
    input.checked = on;
    return [input, el('label', { class: 'u-set sh-swrow', for: id }, el('div', {}, el('b', {}, label), el('small', {}, help)), input)] as const;
  };
  const [favIn, favRow] = flag('sh-it-fav', t('cat.favourite'), t('cat.favouriteHelp'), !!item?.favourite);
  const [askIn, askRow] = flag('sh-it-ask', t('cat.askPriceLabel'), t('cat.askPriceHelp'), !!item?.askPrice);
  const [hidIn, hidRow] = flag('sh-it-hidden', t('cat.hideOnTill'), t('cat.hideOnTillHelp'), !!item?.hidden);
  let variants: { id: string; name: string; price: string; stock: string }[] = (item?.variants ?? []).map((v) => ({ id: v.id, name: v.name, price: formatScaled(BigInt(v.price), decimalsOf(item?.currency ?? cur), 2), stock: v.stock === undefined ? '' : String(v.stock) }));
  const stockOn = app.cfg.stock;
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
      const vs = stockOn ? el('input', { type: 'text', class: 'sh-vstock', inputmode: 'numeric', autocomplete: 'off', placeholder: t('stock.countPh'), 'aria-label': t('stock.sizeCountN', { n: i + 1 }) }) : null;
      if (vs) {
        vs.value = v.stock;
        vs.addEventListener('input', () => (v.stock = vs.value));
      }
      vList.append(el('div', { class: 'sh-vrow' + (vs ? ' has-stock' : '') }, vn, vp, vs, el('button', { type: 'button', class: 'sh-iconbtn sh-vdel', 'aria-label': t('cat.removeSize', { name: v.name || String(i + 1) }), onclick: () => { variants = variants.filter((x) => x !== v); drawVariants(); } }, '✕')));
    });
    vList.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-addsize', disabled: variants.length >= 12, onclick: () => { variants.push({ id: newKey('v'), name: '', price: '', stock: '' }); drawVariants(); (vList.querySelectorAll<HTMLInputElement>('.sh-vname')[variants.length - 1])?.focus(); } }, t('cat.addSize')));
  };
  drawVariants();
  /* 0.8: stock count (stock counts on), option groups, a photo */
  const stockIn = el('input', { type: 'text', id: 'sh-it-stock', inputmode: 'numeric', autocomplete: 'off', class: 'sh-short', placeholder: t('stock.countPh') });
  stockIn.value = item?.stock === undefined ? '' : String(item.stock);
  const stockRow = stockOn ? el('div', { class: 'u-set', id: 'sh-it-stockrow' }, el('div', {}, el('b', {}, el('label', { for: 'sh-it-stock' }, t('stock.inStock'))), el('small', {}, t('stock.inStockHelp'))), stockIn) : null;
  const picked = new Set(item?.groups ?? []);
  const groupBox = app.groups.length ? el('fieldset', { class: 'sh-it-groups', id: 'sh-it-groups' }, el('legend', { class: 'sh-label' }, t('opt.options')), ...app.groups.map((g) => {
    const box = el('input', { type: 'checkbox', class: 'sh-tick', id: 'sh-it-g-' + g.id });
    box.checked = picked.has(g.id);
    box.addEventListener('change', () => (box.checked ? picked.add(g.id) : picked.delete(g.id)));
    return el('label', { class: 'sh-g-item', for: 'sh-it-g-' + g.id }, box, el('span', {}, el('b', {}, g.name), ' ', el('small', {}, g.options.map((o) => o.name).join(', '))));
  })) : null;
  let photo = item ? app.photos.get(item.id) ?? '' : '';
  let photoChanged = false;
  const photoHost = el('div', { class: 'sh-it-photo', id: 'sh-it-photo' });
  const photoFile = el('input', { type: 'file', accept: 'image/*', id: 'sh-it-photofile', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
  const drawPhoto = (msgText = '') => {
    clear(photoHost);
    photoHost.append(
      photo ? el('img', { class: 'sh-it-photoimg', src: photo, alt: '' }) : el('span', { class: 'sh-s-logonone', 'aria-hidden': 'true' }, '+'),
      el('div', { class: 'sh-s-logot' },
        el('b', {}, t('photo.title'), el('span', { class: 'sh-opt' }, t('till.optional'))),
        el('small', {}, msgText || t('photo.help')),
        el('span', { class: 'u-row' },
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-photo-pick', onclick: () => photoFile.click() }, photo ? t('settings.logoChange') : t('photo.pick')),
          photo ? el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-it-photo-x', onclick: () => { photo = ''; photoChanged = true; drawPhoto(); drawPreview(); } }, t('settings.logoRemove')) : null)),
    );
  };
  photoFile.addEventListener('change', () => {
    const f = photoFile.files?.[0];
    photoFile.value = '';
    if (!f) return;
    void photoFrom(f).then((url) => {
      if (!url) return drawPhoto(t('photo.bad'));
      photo = url;
      photoChanged = true;
      drawPhoto();
      drawPreview();
    });
  });
  drawPhoto();
  const photosOk = app.deps.store.photosOk() && !app.demo;
  const more = el('details', { class: 'sh-s-more sh-it-more', id: 'sh-it-more', ...(item && (item.code || item.variants || item.askPrice || item.favourite || item.hidden) ? { open: true } : {}) },
    el('summary', {}, t('cat.moreOptions')),
    favRow,
    stockRow,
    groupBox,
    photosOk ? photoHost : null,
    photosOk ? photoFile : null,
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
      const vst = stockOn ? readCount(x.stock) : (item?.variants?.find((y) => y.id === x.id)?.stock ?? null);
      if (vst === false) {
        msg.textContent = t('stock.badCount');
        msg.className = 'u-help u-bad';
        more.open = true;
        return;
      }
      vs.push({ id: x.id, name: cleanName(x.name, 24), price: vp.toString(), ...(vst !== null ? { stock: vst } : {}) });
    }
    const st = stockOn ? readCount(stockIn.value) : (item?.stock ?? null);
    if (st === false) {
      msg.textContent = t('stock.badCount');
      msg.className = 'u-help u-bad';
      more.open = true;
      stockIn.focus();
      return;
    }
    const extra = {
      ...(catSel.value && catSel.value !== '+new' ? { category: catSel.value } : {}),
      ...(cleanName(code.value, 24) ? { code: cleanName(code.value, 24) } : {}),
      ...(vs.length ? { variants: vs } : {}),
      ...(ask ? { askPrice: true } : {}),
      ...(favIn.checked ? { favourite: true } : {}),
      ...(hidIn.checked ? { hidden: true } : {}),
      ...(st !== null ? { stock: st } : {}),
      ...(picked.size ? { groups: app.groups.filter((g) => picked.has(g.id)).map((g) => g.id) } : {}),
      // Kept as they were: sold out today, when it ran out, a photo.
      ...(item?.soldOut !== undefined ? { soldOut: item.soldOut } : {}),
      ...(item?.outAt !== undefined ? { outAt: item.outAt } : {}),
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
    const id = editing ? item.id : newKey('i');
    if (photoChanged && !app.savePhoto(id, photo)) {
      msg.textContent = t('photo.full');
      msg.className = 'u-help u-bad';
      return;
    }
    const hasPhoto = photoChanged ? !!photo : !!item?.photo;
    if (editing) list = list.map((i) => (i.id === item.id ? { id: i.id, name: n, price: p, currency: cur, colour, ...extra, ...(hasPhoto ? { photo: true } : {}) } : i));
    else {
      if (list.length >= MAX_ITEMS) return;
      list.push({ id, name: n, price: p, currency: cur, colour, ...extra, ...(hasPhoto ? { photo: true } : {}) });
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
  // 0.8: "Sold out today" first, one tap (it ends by itself at midnight, or at Close the day).
  if (editing) {
    const out = soldOutToday(item, app.now());
    m.body.append(el('button', { type: 'button', class: 'sh-soldout' + (out ? ' is-on' : ''), id: 'sh-it-soldout', 'aria-pressed': String(out), onclick: () => {
      const before = app.items;
      app.saveItems(app.items.map((i) => (i.id === item.id ? setSoldOut(i, !out, app.now()) : i)));
      m.close();
      app.afterItems();
      app.undoable(out ? t('stock.backOn', { name: item.name }) : t('stock.markedOut', { name: item.name }), () => {
        app.saveItems(before);
        app.afterItems();
      });
    } }, el('span', { class: 'sh-soldout-i', 'aria-hidden': 'true' }, out ? '↺' : '⦸'), el('span', {}, el('b', {}, out ? t('stock.backOnSale') : t('stock.soldOutToday')), el('small', {}, out ? t('stock.backOnSaleHelp') : t('stock.soldOutHelp')))));
  }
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
    // 0.8: a size with nothing left is greyed (stock counts on); a few left say so.
    const chk = canAdd(it, v, app.cart.lines, app.now(), app.stockRules());
    const left = app.cfg.stock ? countOf(it, v) : undefined;
    grid.append(el('button', { type: 'button', class: 'sh-vbtn' + (chk.ok ? '' : ' is-out'), 'data-variant': v.id, disabled: !chk.ok, onclick: () => { m.close(); app.tapItem(it, opener, v); } }, el('b', {}, v.name), el('span', {}, moneyText(BigInt(v.price), it.currency)), !chk.ok ? el('small', {}, t('stock.soldOut')) : left !== undefined && left <= app.cfg.stockLow ? el('small', {}, t('stock.left', { n: Math.max(0, left) })) : null));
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

/**
 * The Catalogue manager (0.6): a full screen for shops with many products. Categories (add, rename, colour,
 * order, delete), items (search, add, edit, duplicate, delete, move up and down), bulk changes on the ticked
 * items (move to a category, change prices by a percentage, favourite, hide or show, delete), and the catalogue
 * as a CSV file (export, import with a preview). Guarded like Settings (staff PIN, or a manager with roles on).
 */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { t } from './i18n.js';
import { changePrices, catalogueToCsv, CSV_COLUMNS, duplicateItem, importCsv, MAX_CATEGORIES, moveItem, parsePercentChange, searchItems, type Category, type ImportPlan } from './catalogue.js';
import { cleanName, ITEM_COLOURS, newKey, type ItemColour, type QuickItem } from './cart.js';
import { openItemSheet, COLOUR_NAME } from './ui-items.js';

const NONE = '*none';
const ALL = '*all';
let filter = ALL;
let query = '';
const ticked = new Set<string>();

export function openCatalogue(app: ShopApp, _opener: Element | null): void {
  app.view = 'catalogue';
  app.editItems = false;
  ticked.clear();
  app.render();
  document.getElementById('sh-cat-h')?.focus({ preventScroll: true });
}

/** Draws the Catalogue view into the app (called by app.render()). */
export function renderCatalogue(app: ShopApp): void {
  const host = app.hostBody;
  const redraw = () => {
    const keep = document.activeElement?.id;
    app.render();
    if (keep) document.getElementById(keep)?.focus({ preventScroll: true });
  };
  const cats = app.categories;
  if (filter !== ALL && filter !== NONE && !cats.some((c) => c.id === filter)) filter = ALL;
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  /* categories */
  const chips = el('div', { class: 'sh-catchips', role: 'radiogroup', 'aria-label': t('cat.categories') });
  const chip = (id: string, label: string, colour: ItemColour, count: number) =>
    el('button', { type: 'button', role: 'radio', class: 'sh-catchip' + (colour ? ' c-' + colour : ''), 'data-cat': id, 'aria-checked': String(filter === id), onclick: () => { filter = id; ticked.clear(); redraw(); } }, label, el('small', {}, String(count)));
  chips.append(chip(ALL, t('cat.all'), '', app.items.length));
  for (const c of cats) chips.append(chip(c.id, c.name, c.colour, app.items.filter((i) => i.category === c.id).length));
  const none = app.items.filter((i) => !i.category || !catName.has(i.category)).length;
  if (cats.length) chips.append(chip(NONE, t('cat.noCategory'), '', none));
  const newCat = el('input', { type: 'text', id: 'sh-cat-new', maxlength: '24', autocomplete: 'off', autocapitalize: 'words', placeholder: t('cat.newCategoryPlaceholder'), 'aria-label': t('cat.newCategoryPrompt') });
  const addCat = () => {
    const n = cleanName(newCat.value, 24);
    if (!n || cats.length >= MAX_CATEGORIES) return newCat.focus();
    if (cats.some((c) => c.name.toLowerCase() === n.toLowerCase())) return;
    const c: Category = { id: newKey('c'), name: n, colour: ITEM_COLOURS[(cats.length % (ITEM_COLOURS.length - 1)) + 1] as ItemColour };
    app.saveCategories([...cats, c]);
    filter = c.id;
    app.announce(t('cat.categoryAdded', { name: n }));
    redraw();
    document.getElementById('sh-cat-new')?.focus({ preventScroll: true });
  };
  newCat.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCat();
    }
  });
  const catBox = el('section', { class: 'sh-catbox', 'aria-labelledby': 'sh-cat-cats' }, el('h2', { class: 'sh-eyebrow', id: 'sh-cat-cats' }, t('cat.categories')), chips, el('div', { class: 'u-row ap-nowrap sh-cat-addrow' }, newCat, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-cat-add', disabled: cats.length >= MAX_CATEGORIES, onclick: addCat }, t('cat.addCategory'))));
  const cur = cats.find((c) => c.id === filter);
  if (cur) catBox.append(categoryEditor(app, cur, redraw));

  /* items */
  let list = app.items.filter((i) => filter === ALL || (filter === NONE ? !i.category || !catName.has(i.category) : i.category === filter));
  if (query.trim()) list = searchItems(list, query);
  const search = el('input', { type: 'search', id: 'sh-cat-search', autocomplete: 'off', placeholder: t('cat.searchPlaceholder'), 'aria-label': t('cat.searchItems') });
  search.value = query;
  search.addEventListener('input', () => {
    query = search.value;
    redraw();
  });
  const addItem = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-cat-additem', onclick: (e) => openItemSheet(app, null, e.currentTarget as Element, () => redraw()) }, t('cat.addItemBtn'));
  const table = el('ul', { class: 'sh-catlist', id: 'sh-catlist', 'aria-label': t('cat.itemsList') });
  for (const it of list) {
    const box = el('input', { type: 'checkbox', class: 'sh-tick', 'aria-label': t('cat.select', { name: it.name }) });
    box.checked = ticked.has(it.id);
    box.addEventListener('change', () => {
      if (box.checked) ticked.add(it.id);
      else ticked.delete(it.id);
      redraw();
    });
    const k = list.indexOf(it);
    const mv = (d: -1 | 1) => {
      app.saveItems(moveItem(app.items, it.id, d, list));
      redraw();
      (document.querySelector(`[data-catmove="${it.id}:${d}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
    };
    const flags = [it.favourite ? '★' : '', it.hidden ? t('cat.hidden') : '', it.askPrice ? t('cat.askPrice') : '', it.variants?.length ? t('cat.nSizes', { n: it.variants.length }) : ''].filter(Boolean).join(' · ');
    table.append(el(
      'li',
      { class: 'sh-catrow' + (it.hidden ? ' is-hidden' : ''), 'data-item': it.id },
      box,
      el('span', { class: 'sh-catdot' + ((it.colour || cats.find((c) => c.id === it.category)?.colour) ? ' c-' + (it.colour || cats.find((c) => c.id === it.category)?.colour) : ''), 'aria-hidden': 'true' }),
      el('button', { type: 'button', class: 'sh-catname', onclick: (e) => openItemSheet(app, it, e.currentTarget as Element, () => redraw()) }, el('b', {}, it.name), el('small', {}, [it.code ?? '', (it.category && catName.get(it.category)) || '', flags].filter(Boolean).join(' · '))),
      el('span', { class: 'sh-catprice' }, app.priceText(it)),
      el('span', { class: 'sh-catmove' },
        el('button', { type: 'button', class: 'sh-item-mv', 'data-catmove': `${it.id}:-1`, 'aria-label': t('till.moveEarlier', { name: it.name }), disabled: k === 0 || !!query.trim(), onclick: () => mv(-1) }, '↑'),
        el('button', { type: 'button', class: 'sh-item-mv', 'data-catmove': `${it.id}:1`, 'aria-label': t('till.moveLater', { name: it.name }), disabled: k === list.length - 1 || !!query.trim(), onclick: () => mv(1) }, '↓'),
        el('button', { type: 'button', class: 'sh-item-mv', 'aria-label': t('cat.duplicateName', { name: it.name }), onclick: () => { app.saveItems(duplicateItem(app.items, it.id)); redraw(); } }, '⧉'),
      ),
    ));
  }
  const empty = list.length ? null : el('p', { class: 'sh-sub sh-empty', id: 'sh-cat-empty' }, query.trim() ? t('cat.noItemsMatch', { q: query.trim() }) : t('cat.noItemsHere'));

  /* bulk */
  const sel = [...ticked].filter((id) => app.items.some((i) => i.id === id));
  const allBox = el('input', { type: 'checkbox', id: 'sh-cat-all', class: 'sh-tick' });
  allBox.checked = list.length > 0 && list.every((i) => ticked.has(i.id));
  allBox.addEventListener('change', () => {
    for (const i of list) {
      if (allBox.checked) ticked.add(i.id);
      else ticked.delete(i.id);
    }
    redraw();
  });
  const bulk = el('div', { class: 'sh-bulk', id: 'sh-bulk', role: 'group', 'aria-label': t('cat.bulkActions') });
  bulk.append(el('label', { class: 'sh-bulk-all', for: 'sh-cat-all' }, allBox, sel.length ? t('cat.nSelected', { n: sel.length }) : t('cat.selectAll')));
  if (sel.length) {
    const ids = new Set(sel);
    const moveSel = el('select', { id: 'sh-bulk-move', 'aria-label': t('cat.moveToCategory') }, el('option', { value: '' }, t('cat.moveTo')), el('option', { value: NONE }, t('cat.noCategory')), ...cats.map((c) => el('option', { value: c.id }, c.name)));
    moveSel.addEventListener('change', () => {
      if (!moveSel.value) return;
      const to = moveSel.value;
      app.saveItems(app.items.map((i) => (ids.has(i.id) ? (to === NONE ? (({ category: _c, ...r }) => r)(i) : { ...i, category: to }) : i)));
      app.announce(t('cat.movedN', { n: ids.size }));
      redraw();
    });
    const pct = el('input', { type: 'text', id: 'sh-bulk-pct', inputmode: 'decimal', class: 'sh-short', autocomplete: 'off', placeholder: '+10%', 'aria-label': t('cat.changePricesBy') });
    const pctMsg = el('span', { class: 'u-help', role: 'status', id: 'sh-bulk-msg' });
    const applyPct = () => {
      const bp = parsePercentChange(pct.value);
      if (bp === null) {
        pctMsg.textContent = t('cat.percentHelp');
        pctMsg.className = 'u-help u-bad';
        return;
      }
      app.saveItems(changePrices(app.items, ids, bp));
      app.announce(t('cat.pricesChanged', { n: ids.size }));
      redraw();
    };
    const flag = (key: 'favourite' | 'hidden', on: boolean, label: string, id: string) => el('button', { type: 'button', class: 'u-btn alt sm', id, onclick: () => { app.saveItems(app.items.map((i) => (ids.has(i.id) ? (on ? { ...i, [key]: true } : (({ [key]: _x, ...r }) => r)(i) as QuickItem) : i))); redraw(); } }, label);
    let armed = false;
    const del = el('button', { type: 'button', class: 'u-btn alt sm sh-it-del', id: 'sh-bulk-del', onclick: () => {
      if (!armed) {
        armed = true;
        del.textContent = t('cat.tapAgainDelete', { n: ids.size });
        window.setTimeout(() => {
          armed = false;
          if (del.isConnected) del.textContent = t('cat.deleteN', { n: ids.size });
        }, 4000);
        return;
      }
      app.saveItems(app.items.filter((i) => !ids.has(i.id)));
      ticked.clear();
      app.announce(t('cat.deletedN', { n: ids.size }));
      redraw();
    } }, t('cat.deleteN', { n: ids.size }));
    bulk.append(
      moveSel,
      el('span', { class: 'sh-bulk-pct' }, pct, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-bulk-pct-go', onclick: applyPct }, t('cat.changePrices'))),
      flag('favourite', true, t('cat.makeFavourite'), 'sh-bulk-fav'),
      flag('favourite', false, t('cat.notFavourite'), 'sh-bulk-unfav'),
      flag('hidden', true, t('cat.hide'), 'sh-bulk-hide'),
      flag('hidden', false, t('cat.show'), 'sh-bulk-show'),
      del,
      pctMsg,
    );
  }

  /* CSV */
  const file = el('input', { type: 'file', id: 'sh-cat-csvfile', accept: '.csv,text/csv,text/plain', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) previewImport(app, await f.text(), redraw);
  });
  const csvRow = el(
    'div',
    { class: 'u-row sh-cat-csv' },
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-cat-export', disabled: !app.items.length, onclick: () => { app.download(`${(app.cfg.shopName || 'shop').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-catalogue.csv`, catalogueToCsv(app.catalogue()), 'text/csv;charset=utf-8'); app.announce(t('cat.exported')); } }, t('cat.exportCsv')),
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-cat-import', onclick: () => file.click() }, t('cat.importCsv')),
    file,
  );

  const back = el('button', { type: 'button', class: 'sh-iconbtn sh-back', id: 'sh-cat-back', 'aria-label': t('till.backToTheTill'), onclick: () => { app.view = 'till'; app.render(); } }, el('span', { 'aria-hidden': 'true' }, '‹'), el('span', {}, t('till.till')));
  host.append(
    el('header', { class: 'sh-bar' }, el('div', { class: 'sh-brand' }, back), el('h1', { class: 'sh-cat-title', id: 'sh-cat-h', tabindex: '-1' }, t('cat.catalogueTitle')), el('div', { class: 'sh-bar-btns' }, csvRow)),
    el(
      'div',
      { class: 'sh-catview', id: 'sh-catview' },
      catBox,
      el('section', { class: 'sh-catitems', 'aria-labelledby': 'sh-cat-items-h' },
        el('div', { class: 'sh-cat-tools' }, el('h2', { class: 'sh-eyebrow', id: 'sh-cat-items-h' }, t('cat.itemsCount', { n: list.length })), search, addItem),
        bulk,
        table,
        empty,
      ),
    ),
  );
}

/** Rename, colour, order and delete one category. */
function categoryEditor(app: ShopApp, c: Category, redraw: () => void): HTMLElement {
  const cats = app.categories;
  const i = cats.indexOf(c);
  const name = el('input', { type: 'text', id: 'sh-cat-rename', maxlength: '24', autocomplete: 'off', 'aria-label': t('cat.categoryName') });
  name.value = c.name;
  name.addEventListener('change', () => {
    const n = cleanName(name.value, 24);
    if (n) app.saveCategories(cats.map((x) => (x.id === c.id ? { ...x, name: n } : x)));
    redraw();
  });
  const colour = el('select', { id: 'sh-cat-colour', 'aria-label': t('items.colour') }, ...ITEM_COLOURS.map((k) => el('option', { value: k, selected: k === c.colour }, COLOUR_NAME[k])));
  colour.addEventListener('change', () => {
    app.saveCategories(cats.map((x) => (x.id === c.id ? { ...x, colour: colour.value as ItemColour } : x)));
    redraw();
  });
  const move = (d: -1 | 1) => {
    const list = cats.slice();
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j] as Category, list[i] as Category];
    app.saveCategories(list);
    redraw();
  };
  let armed = false;
  const del = el('button', { type: 'button', class: 'u-btn alt sm sh-it-del', id: 'sh-cat-del', onclick: () => {
    if (!armed) {
      armed = true;
      del.textContent = t('cat.tapAgainDeleteCat');
      return;
    }
    app.saveCategories(cats.filter((x) => x.id !== c.id));
    app.saveItems(app.items.map((it) => (it.category === c.id ? (({ category: _c, ...r }) => r)(it) : it)));
    filter = ALL;
    redraw();
  } }, t('cat.deleteCategory'));
  return el('div', { class: 'sh-cated', id: 'sh-cated' },
    el('label', { for: 'sh-cat-rename' }, t('cat.categoryName')), el('div', { class: 'u-row ap-nowrap' }, name, colour),
    el('div', { class: 'u-row' },
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-cat-earlier', disabled: i <= 0, onclick: () => move(-1) }, t('cat.tabEarlier')),
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-cat-later', disabled: i >= cats.length - 1, onclick: () => move(1) }, t('cat.tabLater')),
      del),
    el('p', { class: 'u-help' }, t('cat.deleteCategoryHelp')),
  );
}

/** Shows what an import will do, then does it on Import. */
function previewImport(app: ShopApp, text: string, done: () => void): void {
  const m = app.modals.data;
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('cat.importTitle');
  let replace = false;
  const draw = () => {
    clear(m.body);
    clear(m.foot);
    const plan = importCsv(text, app.catalogue(), app.cfg.currency, replace);
    if ('error' in plan) {
      m.body.append(el('p', { class: 'u-bad', id: 'sh-imp-error' }, plan.error), columnsHelp());
      m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, t('till.done')));
      return;
    }
    const p: ImportPlan = plan;
    const rep = el('input', { type: 'checkbox', class: 'u-switch', id: 'sh-imp-replace', role: 'switch' });
    rep.checked = replace;
    rep.addEventListener('change', () => {
      replace = rep.checked;
      draw();
    });
    const sk = p.skipped.slice(0, 12).map((s) => el('li', {}, t('cat.skippedLine', { line: s.line, reason: s.reason })));
    m.body.append(el('p', { id: 'sh-imp-summary' }, t('cat.importSummary', { added: p.added, updated: p.updated, cats: p.newCategories })));
    if (p.skipped.length) m.body.append(el('div', { class: 'ap-notice is-warn' }, el('p', {}, t('cat.skippedN', { n: p.skipped.length })), el('ul', {}, ...sk)));
    m.body.append(
      el('label', { class: 'u-set sh-swrow', for: 'sh-imp-replace' }, el('div', {}, el('b', {}, t('cat.replaceAll')), el('small', {}, t('cat.replaceAllHelp'))), rep),
      columnsHelp(),
    );
    m.foot.append(
      el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')),
      el('button', { type: 'button', class: 'u-btn sm', id: 'sh-imp-go', disabled: p.added + p.updated === 0 && !replace, onclick: () => {
        app.saveCategories(p.result.categories);
        app.saveItems(p.result.items);
        m.close();
        app.announce(t('cat.imported', { n: p.added + p.updated }));
        done();
      } }, t('cat.importGo')),
    );
  };
  draw();
  m.open(document.getElementById('sh-cat-import'));
}

function columnsHelp(): HTMLElement {
  return el('details', { class: 'sh-s-more', id: 'sh-imp-cols' }, el('summary', {}, t('cat.csvColumns')), el('p', { class: 'u-help' }, t('cat.csvColumnsHelp')), el('p', { class: 'sh-mono u-help' }, CSV_COLUMNS.join(',')), el('p', { class: 'sh-mono u-help' }, 'Latte,3.50,Coffee,yellow,LT,Small=3.00|Large=4.50,no,yes,no'));
}

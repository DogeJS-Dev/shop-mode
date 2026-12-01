/**
 * Tables and tabs on the till (0.8, Settings > Selling > Tables and tabs). Park: the sale being built goes onto
 * a tab with a name or a table number (one tap on a number), and the till is free. Tabs: the open tabs with
 * their totals and age; a tap brings one back to the till (the sale on the till, if any, is parked first, so
 * nothing is lost). A tab's "More" holds the rarer things: pay part of it (split by items), merge it into
 * another tab, rename, delete.
 */
import type { ShopApp } from './app.js';
import { clear, el, put } from './dom.js';
import { t, fmtTime } from './i18n.js';
import { cleanName, moneyText } from './cart.js';
import { ageMinutes, mergeTabs, splitTab, tabCount, tabTotal, toCartLines, type OpenTab } from './tabs.js';

/** "12 min" / "1 h 5 min". */
export function ageText(min: number): string {
  if (min < 1) return t('tabs.justNow');
  if (min < 60) return t('tabs.min', { n: min });
  return t('tabs.hours', { h: Math.floor(min / 60), m: min % 60 });
}

/** Park the sale on the till: a name or a table number. A sale that came from a tab goes back to it in one tap. */
export function openPark(app: ShopApp, opener: Element | null): void {
  const m = app.modals.tabs;
  if (!app.cart.lines.length) return;
  const from = app.tabs.find((x) => x.id === app.cartTab);
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('tabs.parkTitle');
  const input = el('input', { type: 'text', id: 'sh-park-name', maxlength: '40', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', placeholder: t('tabs.namePh') });
  input.value = from?.name ?? '';
  const msg = el('p', { class: 'u-help', id: 'sh-park-msg', role: 'status' });
  const go = (name: string) => {
    const n = cleanName(name, 40);
    if (!n) {
      msg.textContent = t('tabs.needName');
      msg.className = 'u-help u-bad';
      input.focus();
      return;
    }
    m.close();
    app.parkCart(n);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      go(input.value);
    }
  });
  // One tap: a table number (the numbers already in use show as taken).
  const used = new Set(app.tabs.filter((x) => x.id !== from?.id).map((x) => x.name.toLowerCase()));
  const tables = el('div', { class: 'sh-tables', role: 'group', 'aria-label': t('tabs.tables') });
  for (let n = 1; n <= 12; n++) {
    const name = t('tabs.table', { n });
    tables.append(el('button', { type: 'button', class: 'sh-tablebtn', 'data-table': String(n), disabled: used.has(name.toLowerCase()), 'aria-label': name, onclick: () => go(name) }, String(n)));
  }
  m.body.append(el('p', { class: 'sh-sub' }, t('tabs.parkHelp', { amount: moneyText(app.cartTotal(), app.cart.currency) })), el('p', { class: 'sh-label' }, t('tabs.tables')), tables, el('label', { for: 'sh-park-name' }, t('tabs.orName')), input, msg);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')), el('button', { type: 'button', class: 'u-btn sm', id: 'sh-park-go', onclick: () => go(input.value) }, from ? t('tabs.update') : t('tabs.park')));
  m.open(opener);
  if (window.matchMedia?.('(pointer: fine)').matches) window.setTimeout(() => input.focus(), 30);
}

/** The open tabs: a tap opens one on the till. */
export function openTabs(app: ShopApp, opener: Element | null): void {
  const m = app.modals.tabs;
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('tabs.title');
  const draw = () => {
    clear(m.body);
    clear(m.foot);
    const now = app.now();
    if (!app.tabs.length) m.body.append(el('div', { class: 'sh-emptystate', id: 'sh-tabs-empty' }, el('b', {}, t('tabs.noneTitle')), el('p', { class: 'sh-sub' }, t('tabs.none'))));
    const ul = el('ul', { class: 'sh-tablist', id: 'sh-tablist' });
    for (const tab of app.tabs.slice().sort((a, b) => a.createdAt - b.createdAt)) {
      const min = ageMinutes(tab, now);
      ul.append(el(
        'li',
        { class: 'sh-tabrow' + (tab.id === app.cartTab ? ' is-current' : '') + (min >= 90 ? ' is-old' : ''), 'data-tabid': tab.id },
        el('button', { type: 'button', class: 'sh-tabopen', 'aria-label': t('tabs.openLabel', { name: tab.name, amount: moneyText(tabTotal(tab), tab.currency) }), onclick: () => { m.close(); app.openTab(tab.id); } },
          el('b', { class: 'sh-tabname' }, tab.name),
          el('small', {}, [t('cat.itemCount', { n: tabCount(tab) }), ageText(min), tab.staff ?? ''].filter(Boolean).join(' · ')),
          el('span', { class: 'sh-tabtotal' }, moneyText(tabTotal(tab), tab.currency)),
        ),
        el('button', { type: 'button', class: 'sh-iconbtn sh-tabmore', 'aria-label': t('tabs.moreFor', { name: tab.name }), onclick: (e) => tabMore(app, tab.id, e.currentTarget as Element, draw) }, '⋯'),
      ));
    }
    if (app.tabs.length) m.body.append(ul);
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, t('till.done')));
  };
  draw();
  if (!m.dialog.open) m.open(opener);
}

/** The rarer things for one tab: pay part of it, merge it into another, rename, delete. */
function tabMore(app: ShopApp, id: string, _opener: Element | null, back: () => void): void {
  const m = app.modals.tabs;
  const tab = app.tabs.find((x) => x.id === id);
  if (!tab) return back();
  clear(m.body);
  clear(m.foot);
  const take = new Map<string, number>();
  const payBtn = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-split-go', disabled: true });
  const sumOf = () => tab.lines.reduce((a, l) => a + BigInt(l.unit) * BigInt(take.get(l.key) ?? 0), 0n);
  const paint = () => {
    const s = sumOf();
    payBtn.disabled = s <= 0n;
    payBtn.textContent = s > 0n ? t('tabs.payThese', { amount: moneyText(s, tab.currency) }) : t('tabs.pickToPay');
  };
  const ul = el('ul', { class: 'sh-lines sh-splitlines', id: 'sh-split' });
  for (const l of tab.lines) {
    const n = el('span', { class: 'sh-qty-n' }, '0');
    const set = (v: number) => {
      const q = Math.max(0, Math.min(l.qty, v));
      take.set(l.key, q);
      n.textContent = String(q);
      paint();
    };
    ul.append(el('li', { class: 'sh-line' },
      el('span', { class: 'sh-line-n' }, el('b', {}, l.name), el('small', {}, (l.opts?.length ? l.opts.map((o) => o.name).join(', ') + ' · ' : '') + t('tabs.ofQty', { n: l.qty }))),
      el('span', { class: 'sh-qty', role: 'group', 'aria-label': t('till.quantityOf', { name: l.name }) },
        el('button', { type: 'button', class: 'sh-step', 'aria-label': t('till.oneLess', { name: l.name }), onclick: () => set((take.get(l.key) ?? 0) - 1) }, '−'), n,
        el('button', { type: 'button', class: 'sh-step', 'data-splitplus': l.key, 'aria-label': t('till.oneMore', { name: l.name }), onclick: () => set((take.get(l.key) ?? 0) + 1) }, '+')),
      el('span', { class: 'sh-line-t' }, moneyText(BigInt(l.unit) * BigInt(l.qty), tab.currency)),
    ));
  }
  payBtn.addEventListener('click', () => {
    const r = splitTab(app.tabs, id, take, app.now());
    if (!r.pay.length) return;
    m.close();
    app.payPart(tab, r.pay, r.tabs);
  });
  const others = app.tabs.filter((x) => x.id !== id && x.currency === tab.currency);
  const into = el('select', { id: 'sh-merge-into', 'aria-label': t('tabs.mergeInto') }, el('option', { value: '' }, t('tabs.mergeInto')), ...others.map((x) => el('option', { value: x.id }, x.name)));
  into.addEventListener('change', () => {
    if (!into.value) return;
    const target = app.tabs.find((x) => x.id === into.value);
    app.saveTabs(mergeTabs(app.tabs, id, into.value, app.now()));
    if (app.cartTab === id) app.cartTab = into.value;
    app.announce(t('tabs.merged', { a: tab.name, b: target?.name ?? '' }));
    back();
  });
  const rename = el('input', { type: 'text', id: 'sh-tab-rename', maxlength: '40', autocomplete: 'off', 'aria-label': t('tabs.rename') });
  rename.value = tab.name;
  rename.addEventListener('change', () => {
    const n = cleanName(rename.value, 40);
    if (n) app.saveTabs(app.tabs.map((x) => (x.id === id ? { ...x, name: n, updatedAt: app.now() } : x)));
  });
  let armed = false;
  const del = el('button', { type: 'button', class: 'u-btn alt sm sh-it-del', id: 'sh-tab-del', onclick: () => {
    if (!armed) {
      armed = true;
      del.textContent = t('tabs.tapAgainDelete');
      return;
    }
    const was = app.tabs;
    app.saveTabs(app.tabs.filter((x) => x.id !== id));
    if (app.cartTab === id) app.cartTab = '';
    app.undoable(t('tabs.deleted', { name: tab.name }), () => app.saveTabs(was));
    back();
  } }, t('tabs.delete'));
  const title = m.head.querySelector('h3');
  if (title) title.textContent = tab.name;
  put(
    m.body,
    el('p', { class: 'sh-sub' }, t('tabs.openedAt', { time: fmtTime(tab.createdAt), amount: moneyText(tabTotal(tab), tab.currency) })),
    el('h4', { class: 'sh-label' }, t('tabs.splitTitle')),
    el('p', { class: 'u-help' }, t('tabs.splitHelp')),
    ul,
    others.length ? el('div', { class: 'u-set' }, el('div', {}, el('b', {}, t('tabs.merge')), el('small', {}, t('tabs.mergeHelp'))), into) : null,
    el('label', { for: 'sh-tab-rename' }, t('tabs.rename')),
    rename,
    el('div', { class: 'u-row' }, del),
  );
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-tab-back', onclick: () => { const h = m.head.querySelector('h3'); if (h) h.textContent = t('tabs.title'); back(); } }, t('till.back')), payBtn);
  paint();
}

/** The tab the sale on the till came from, shown above the lines ("Table 4 · open 25 min"). */
export function tabTag(app: ShopApp): HTMLElement | null {
  const tab = app.tabs.find((x) => x.id === app.cartTab);
  if (!tab) return null;
  return el('p', { class: 'sh-tabtag', id: 'sh-tabtag' }, el('b', {}, tab.name), ' · ', ageText(ageMinutes(tab, app.now())));
}

export { toCartLines, type OpenTab };

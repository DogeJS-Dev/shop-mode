/** Today and earlier days: totals in both currencies, count, average, a by-hour bar, the list, CSV, close the day. */
import type { ShopApp } from './app.js';
import { dayName, fullTime, hhmm } from './app.js';
import { clear, copyWithFlash, el } from './dom.js';
import { fiatText, hourRange, perCurrencyText, rangeReport, salesDays } from './history.js';
import { CURRENCY_SYMBOL, formatDogeText, formatFiat, formatScaled, isFiat } from './money.js';
import { moneyText } from './cart.js';
import { refundKind, refundableOf, saleState, startOfDay, startOfNextDay, type Sale } from './sale.js';
import { openRefund, refundRows } from './ui-refund.js';
import { ranOut } from './stock.js';
import { optsText } from './cart.js';
import { SALES_WARN_AT } from './backup.js';
import { MAX_SALES, windowStart } from './store.js';
import { salesToCsv } from './csv.js';
import { openDaySummary, openReceipt } from './ui-print.js';
import { t, fmtMonth, fmtShortDate } from './i18n.js';
import { rangeSummary, weekRange } from './ui-data.js';
import { monthRange } from './care.js';

type Filter = 'all' | 'paid' | 'open' | 'refunded';
let query = '';
let filter: Filter = 'all';
let everywhere = false;

function matchesFilter(s: Sale, f: Filter): boolean {
  if (f === 'all') return true;
  if (f === 'refunded') return !!s.refund || !!refundKind(s);
  if (f === 'paid') return (s.status === 'paid' || s.status === 'marked') && !s.refund;
  return s.status === 'waiting' || s.status === 'expired' || s.status === 'cancelled';
}

/** Search: item names, the note, the amount as shown (with or without the symbol), the transaction id, the sale number. */
export function matchesQuery(app: Pick<ShopApp, 'amountText'>, s: Sale, q: string): boolean {
  const tv = q.trim().toLowerCase();
  if (!tv) return true;
  const hay = [s.note, ...(s.lines ?? []).map((l) => l.name + ' ' + optsText(l.opts)), app.amountText(s), s.txid ?? '', s.id.slice(-5), s.refund?.note ?? '', s.tab ?? ''].join(' ').toLowerCase();
  const bare = hay.replace(/[^\d.a-z ]/g, '');
  return tv.split(/\s+/).every((w) => hay.includes(w) || bare.includes(w.replace(/[^\d.a-z]/g, '')));
}

/** Data safety on Today: a backup reminder (and, without the database, a warning before the oldest sales drop off). */
function safetyNote(app: ShopApp): HTMLElement | null {
  if (app.demo) return null;
  const n = app.sales.length;
  if (app.deps.store.mode !== 'idb' && n >= SALES_WARN_AT) {
    return el('p', { class: 'ap-notice is-warn sh-safety', id: 'sh-cap-note' }, t('today.thisBrowserKeepsThe', { MAX_SALES, n }), el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-cap-backup', onclick: () => { app.backupNow(); app.render(); } }, t('today.backUpNow')));
  }
  const b = app.care.backupState();
  if (!b.due) return null;
  return el('p', { class: 'ap-notice sh-safety', id: 'sh-backup-note' }, el('span', {}, t('data.lastBackup', { ago: b.ago }), ' ', t('today.salesOnlyHere'), ' '), el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-backup-now', onclick: async () => { await app.care.backupDownload(); app.render(); } }, t('today.backUpNow')));
}

/** Sales of a day: from memory for recent days, else from the database (loaded once, then drawn again). */
function daySales(app: ShopApp, day: number): Sale[] | null {
  if (app.demo || app.deps.store.mode !== 'idb' || day >= windowStart(app.now())) return app.allSales().filter((s) => s.createdAt >= day && s.createdAt < startOfNextDay(day));
  const c = app.dayCache.get(day);
  if (c) return c;
  void app.care.salesBetween(day, startOfNextDay(day)).then((list) => {
    app.dayCache.set(day, list);
    if (app.view === 'today' && app.todayDay === day) app.render();
  });
  return null;
}

export function renderToday(app: ShopApp): void {
  const host = app.hostBody;
  const mem = app.allSales();
  const day = app.todayDay;
  const loaded = daySales(app, day);
  const all = loaded ?? [];
  // 0.8: refunds count on the day they were sent, also for sales of earlier days that are in memory.
  const r = rangeReport(all, day, startOfNextDay(day), mem);
  const today = startOfDay(app.now());
  const days = salesDays(mem);
  const db = app.deps.store.mode === 'idb' && !app.demo;
  // Earlier days: from memory, or (with the database) asked for when the button is pressed.
  const prevDay = days.find((d) => d < day) ?? (db ? -1 : undefined);
  const nextDay = day < today ? [...days].reverse().find((d) => d > day) ?? (db ? -1 : today) : undefined;
  const go = (d: number | undefined, dir: -1 | 1) => {
    if (d === undefined) return;
    if (d === -1) {
      void app.care.neighbourDay(day, dir).then((x) => {
        if (x === null) {
          if (dir > 0) go(today, 1);
          else app.announce(t('today.noEarlier'));
          return;
        }
        go(Math.min(x, today), dir);
      });
      return;
    }
    app.todayDay = d;
    app.render();
    document.getElementById(dir < 0 ? 'sh-day-prev' : 'sh-day-next')?.focus({ preventScroll: true });
  };
  const nav = el(
    'div',
    { class: 'sh-daynav', role: 'group', 'aria-label': t('today.day') },
    el('button', { type: 'button', class: 'sh-iconbtn sh-daystep', id: 'sh-day-prev', 'aria-label': t('today.earlierDayWithSales'), disabled: prevDay === undefined, onclick: () => go(prevDay, -1) }, '‹'),
    el('h1', { class: 'sh-dayname', id: 'sh-dayname', 'aria-live': 'polite' }, day === today ? t('till.today') : dayName(day)),
    el('button', { type: 'button', class: 'sh-iconbtn sh-daystep', id: 'sh-day-next', 'aria-label': t('today.laterDay'), disabled: nextDay === undefined, onclick: () => go(nextDay, 1) }, '›'),
  );

  const f = fiatText(r.fiat);
  const zero = isFiat(app.cfg.currency) ? formatFiat(0n, app.cfg.currency) : '0 DOGE';
  const big = f || (r.count ? formatDogeText(r.koinu) + ' DOGE' : zero);
  const stat = (k: string, v: string, id?: string) => el('div', { class: 'sh-stat' }, el('dt', {}, k), el('dd', id ? { id } : {}, v));
  const stats = el('dl', { class: 'sh-stats' }, stat(t('today.sales'), String(r.count), 'sh-total-count'), stat(t('today.inDoge'), formatDogeText(r.koinu), 'sh-total-doge'), stat(t('today.average'), r.count ? moneyText(r.average, r.main) : '–'));
  const tips = perCurrencyText(r.tips);
  const tax = perCurrencyText(r.tax);
  const disc = perCurrencyText(r.discounts);
  if (tips) stats.append(stat(t('today.tips'), tips));
  if (tax) stats.append(stat(t('till.tax'), tax));
  if (disc) stats.append(stat(t('today.discounts'), disc));
  if (r.markedByHand) stats.append(stat(t('today.markedByHand'), String(r.markedByHand)));
  // 0.8: what ran out that day (marked sold out, or the stock count reached 0).
  const outs = ranOut(app.items, day, startOfNextDay(day));
  if (outs.length) stats.append(stat(t('today.ranOut'), outs.join(', '), 'sh-ranout'));
  if (r.refundCount) {
    stats.append(stat(t('today.refunds'), '−' + perCurrencyText(r.refunds), 'sh-total-refunds'));
    stats.append(stat(t('today.net'), moneyText(r.net, r.main), 'sh-total-net'));
  }
  const summary = el('section', { class: 'sh-summary', 'aria-labelledby': 'sh-dayname' }, el('p', { class: 'sh-bigtotal', id: 'sh-total' }, big), stats);

  // By-hour bars
  const [lo, hi] = hourRange(r);
  let max = 0n;
  for (let h = lo; h <= hi; h++) if ((r.byHour[h]?.amount ?? 0n) > max) max = r.byHour[h]?.amount ?? 0n;
  const bars = el('div', { class: 'sh-hours', role: 'img', 'aria-label': r.count ? t('today.takingsByHour') + r.byHour.map((b, h) => (b.count ? `${h}:00 ${moneyText(b.amount, r.main)}` : '')).filter(Boolean).join(', ') : t('today.noTakingsYet') });
  for (let h = lo; h <= hi; h++) {
    const b = r.byHour[h] ?? { amount: 0n, count: 0 };
    const pct = max > 0n ? Number((b.amount * 1000n) / max) / 10 : 0;
    const bar = el('span', { class: 'sh-hbar' + (b.count ? '' : ' is-zero') });
    bar.style.height = (b.count ? Math.max(4, pct) : 0) + '%';
    bars.append(el('div', { class: 'sh-hcol', title: b.count ? t('today.00Sales', { n: b.count, h, amount: moneyText(b.amount, r.main) }) : `${h}:00` }, el('div', { class: 'sh-hwrap' }, bar), el('span', { class: 'sh-hl' }, (h % 3 === 0 || hi - lo < 10) ? String(h) : '')));
  }
  const chart = el('section', { class: 'sh-chart', 'aria-label': t('today.byHour') }, el('h2', { class: 'sh-eyebrow' }, t('today.byHour'), r.main === 'DOGE' ? ' (DOGE)' : ` (${r.main})`), bars);

  // By item
  let byItem: HTMLElement | null = null;
  if (r.items.length) {
    const top = r.items.slice(0, 8);
    const maxQ = Math.max(...r.items.map((i) => i.qty));
    const ul = el('ul', { class: 'sh-byitem', id: 'sh-byitem' });
    const row = (i: (typeof r.items)[number]) => {
      const bar = el('span', { class: 'sh-bi-bar', 'aria-hidden': 'true' });
      bar.style.width = Math.max(4, Math.round((i.qty / maxQ) * 100)) + '%';
      return el('li', {}, el('span', { class: 'sh-bi-n' }, el('b', {}, String(i.qty)), ' × ', i.name), el('span', { class: 'sh-bi-a' }, i.amount > 0n ? moneyText(i.amount, r.main) : ''), bar);
    };
    for (const i of top) ul.append(row(i));
    byItem = el('section', { class: 'sh-chart sh-bi', 'aria-labelledby': 'sh-bi-h' }, el('h2', { class: 'sh-eyebrow', id: 'sh-bi-h' }, t('report.byItem')), ul);
    if (r.items.length > top.length) {
      const more = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-bi-more', onclick: () => {
        for (const i of r.items.slice(top.length)) ul.append(row(i));
        more.remove();
      } }, t('today.allItems', { v: r.items.length }));
      byItem.append(el('p', { class: 'sh-more' }, more));
    }
  }

  // List, with search and filters
  const shown = all.slice().reverse();
  const list = el('ul', { class: 'sh-list', id: 'sh-list' });
  const empty = el('p', { class: 'sh-sub sh-empty', id: 'sh-list-empty' });
  let seq = 0;
  const drawList = () => {
    clear(list);
    const mine = ++seq;
    if (everywhere && query.trim()) {
      // Every day (and the archive), newest first, 200 at most.
      empty.hidden = false;
      empty.textContent = t('today.searching');
      void app.care.search((s) => matchesFilter(s, filter) && matchesQuery(app, s, query), 200).then(({ hits, more }) => {
        if (mine !== seq) return;
        for (const s of hits) {
          const known = app.saleById(s.id);
          if (!known) app.dayCache.set(-1, [...(app.dayCache.get(-1) ?? []), s]);
          list.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => openDetails(app, s.id, e.currentTarget as Element) }, ...app.rowContent(s, true))));
        }
        empty.hidden = hits.length > 0 && !more;
        empty.textContent = hits.length ? t('today.moreHits') : t('today.noSalesMatch');
      });
      return;
    }
    const hits = shown.filter((s) => matchesFilter(s, filter) && matchesQuery(app, s, query));
    for (const s of hits) list.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => openDetails(app, s.id, e.currentTarget as Element) }, ...app.rowContent(s))));
    empty.hidden = hits.length > 0;
    empty.textContent = loaded === null ? t('today.loading') : shown.length === 0 ? (day === today ? t('today.noSalesYetToday') : t('today.noSalesThisDay')) : t('today.noSalesMatch');
  };
  const scope = el('input', { type: 'checkbox', id: 'sh-search-all', class: 'sh-tick' });
  scope.checked = everywhere;
  scope.addEventListener('change', () => {
    everywhere = scope.checked;
    drawList();
  });
  const search = el('input', { type: 'search', id: 'sh-search', autocomplete: 'off', placeholder: t('today.searchItemNoteAmount'), 'aria-label': t('today.searchSales'), enterkeyhint: 'search' });
  search.value = query;
  search.addEventListener('input', () => {
    query = search.value;
    drawList();
  });
  const chips = el('div', { class: 'sh-filters', role: 'radiogroup', 'aria-label': t('today.show') });
  const FILTERS: [Filter, string][] = [['all', t('today.all')], ['paid', t('till.paid')], ['open', t('today.unpaid')], ['refunded', t('till.refunded')]];
  for (const [f, label] of FILTERS) {
    chips.append(el('button', { type: 'button', role: 'radio', class: 'sh-fchip', 'data-filter': f, 'aria-checked': String(filter === f), onclick: () => {
      filter = f;
      for (const b of Array.from(chips.children)) b.setAttribute('aria-checked', String((b as HTMLElement).dataset.filter === f));
      drawList();
    } }, label));
  }
  drawList();
  const listTools = shown.length > 3 || everywhere || app.deps.store.salesCount() > shown.length ? el('div', { class: 'sh-listtools' }, search, el('label', { class: 'sh-scope', for: 'sh-search-all' }, scope, t('today.allDays')), chips) : null;

  const csvBtn = el('button', { type: 'button', class: 'sh-btn', id: 'sh-csv', disabled: shown.length === 0, onclick: () => exportCsv(app, shown.slice().reverse(), day) }, t('today.exportCsv'));
  const closeBtn = el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-closeday', disabled: shown.length === 0, onclick: (e) => openDaySummary(app, r, e.currentTarget as Element) }, t('till.closeTheDay'));
  // 0.7: the week and the month at a glance (the same sheet as Close the day: share or print).
  const ranges = el(
    'div',
    { class: 'sh-ranges', id: 'sh-ranges' },
    el('button', { type: 'button', class: 'sh-btn', id: 'sh-week', onclick: (e) => { const [a, b] = weekRange(day); void rangeSummary(app, a, b, t('today.weekOf', { day: fmtShortDate(a) }), undefined, e.currentTarget as Element); } }, t('today.thisWeek')),
    el('button', { type: 'button', class: 'sh-btn', id: 'sh-month', onclick: (e) => { const [a, b] = monthRange(day); void rangeSummary(app, a, b, t('data.monthSummary', { month: fmtMonth(a) }), undefined, e.currentTarget as Element); } }, t('today.thisMonth')),
  );
  const clearBtn = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-clear', disabled: all.length === 0, onclick: (e) => app.guard(t('today.enterTheStaffPin2'), () => askClear(app, e.currentTarget as Element), e.currentTarget as Element) }, t('settings.deleteAllSales'));

  host.append(
    app.bar(),
    el(
      'div',
      { class: 'sh-todayview', id: 'sh-todayview' },
      el('div', { class: 'sh-today-top' }, nav, el('div', { class: 'sh-today-btns' }, csvBtn, closeBtn)),
      safetyNote(app),
      el('div', { class: 'sh-today-grid' }, el('div', { class: 'sh-today-a' }, summary, ranges, chart, byItem), el('section', { class: 'sh-today-b', 'aria-label': t('today.sales') }, listTools, list, empty)),
      el('p', { class: 'sh-today-foot' }, clearBtn, el('span', { class: 'sh-sub' }, t('today.salesAreKeptIn'))),
    ),
  );
}

function exportCsv(app: ShopApp, sales: ReturnType<ShopApp['allSales']>, day: number): void {
  const d = new Date(day);
  const name = `dogecoin-sales-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
  app.download(name, salesToCsv(sales), 'text/csv;charset=utf-8');
  app.announce(t('today.salesExported'));
}

export function exportAllCsv(app: ShopApp): void {
  const d = new Date(app.now());
  const name = `dogecoin-sales-all-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
  app.download(name, salesToCsv(app.allSales()), 'text/csv;charset=utf-8');
}

export function askClear(app: ShopApp, opener: Element | null): void {
  const m = app.modals.confirm;
  clear(m.body);
  clear(m.foot);
  const h = m.head.querySelector('h3');
  if (h) h.textContent = t('today.deleteAllSales');
  const n = app.allSales().length;
  m.body.append(el('p', {}, t('today.thisRemovesSalesFrom', { n: n })));
  // 0.7: export before delete. The last backup is shown, with a button to make one now.
  if (!app.demo && n) {
    const b = app.care.backupState();
    const line = el('p', { class: 'sh-lastbackup' + (b.due ? ' is-due' : ''), id: 'sh-clear-backup' }, t('data.lastBackup', { ago: b.ago }), ' ');
    line.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-clear-backupnow', onclick: async () => { await app.care.backupDownload(); line.firstChild!.textContent = t('data.lastBackup', { ago: app.care.backupState().ago }) + ' '; line.className = 'sh-lastbackup'; } }, t('today.backUpFirst')));
    m.body.append(line);
  }
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-clear-no', onclick: () => m.close() }, t('today.keepThem')),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-clear-yes', onclick: () => {
      app.activeId = null;
      if (app.demo) app.demoSales = [];
      else {
        app.sales = [];
        app.deps.store.clearSales();
      }
      m.close();
      app.render();
      app.announce(t('today.salesDeleted'));
    } }, t('today.deleteSales')),
  );
  m.open(opener);
}

export function openDetails(app: ShopApp, id: string, opener: Element): void {
  const s = app.saleById(id);
  if (!s) return;
  const m = app.modals.details;
  clear(m.body);
  clear(m.foot);
  const h = m.head.querySelector('h3');
  if (h) h.textContent = app.amountText(s);
  const st = saleState(s);
  const row = (k: string, v: Node | string, cls = '') => el('div', { class: 'sh-dl' }, el('dt', {}, k), el('dd', cls ? { class: cls } : {}, v));
  const dl = el('dl', { class: 'sh-details' });
  dl.append(row(t('today.status'), el('span', { class: 'sh-status-chip is-' + (s.refund ? 'refunded' : st.kind) }, (s.refund ? t('till.refunded') : st.label) + (s.demo ? t('today.demo') : ''))), row(t('today.time'), fullTime(s.createdAt)));
  if (s.lines && s.lines.length) dl.append(row(t('till.items3'), s.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')));
  if (isFiat(s.currency) && s.fiatMinor !== undefined) dl.append(row(t('till.amount2'), formatFiat(BigInt(s.fiatMinor), s.currency)));
  if (s.tax) dl.append(row(s.taxIncluded ? t('till.includesTax') : t('till.tax'), moneyText(BigInt(s.tax), s.currency)));
  if (s.tip) dl.append(row(t('till.tip'), moneyText(BigInt(s.tip), s.currency)));
  const exact = el('dd', { class: 'sh-mono' }, app.doge8(s), ' DOGE ');
  exact.append(el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, formatScaled(BigInt(s.koinu), 8)) }, t('install.copy')));
  dl.append(el('div', { class: 'sh-dl' }, el('dt', {}, t('today.exactDoge')), exact));
  if (s.receivedKoinu) dl.append(row(t('today.receivedSoFar'), formatDogeText(BigInt(s.receivedKoinu), true) + ' DOGE'));
  if (s.rateE8 && isFiat(s.currency)) dl.append(row(t('receipt.rate2'), `1 DOGE = ${CURRENCY_SYMBOL[s.currency]}${formatScaled(BigInt(s.rateE8), 8, 2)} (${s.rateSource ?? 'rate'}${s.rateTime ? ', ' + hhmm(s.rateTime) : ''})`));
  if (s.note) dl.append(row(t('today.note'), s.note));
  if (s.txid) {
    const dd = el('dd', { class: 'sh-mono sh-wrap-t' }, (s.txids && s.txids.length > 1 ? s.txids : [s.txid]).join(' ') + ' ');
    dd.append(el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, s.txid as string) }, t('install.copy')));
    dl.append(el('div', { class: 'sh-dl' }, el('dt', {}, t('receipt.transaction')), dd));
  } else dl.append(row(t('receipt.transaction'), s.status === 'marked' ? (s.offline ? t('today.markedPaidByHand') : t('sale.markedPaidByHand')) : t('today.notKnownYet')));
  if (s.txid && s.confirmations !== undefined) dl.append(row(t('today.confirmations'), t('today.needed', { confirmations: s.confirmations, needConfirmations: s.needConfirmations })));
  if (s.refund) dl.append(row(t('today.refund'), `${fullTime(s.refund.at)}${s.refund.note ? ': ' + s.refund.note : ''}`));
  if (s.tab) dl.append(row(t('tabs.tab'), s.tab));
  dl.append(row(t('receipt.network'), s.network === 'mainnet' ? t('today.mainNetwork') : t('print.testNetwork')));
  if (s.staff) dl.append(row(t('staff.servedBy'), s.staff));
  m.body.append(dl);
  const rf = refundRows(app, s);
  if (rf) m.body.append(el('h4', { class: 'sh-label' }, t('refund.refunds')), rf);
  // The sale's history: every change, in order, never rewritten.
  const hist = [{ at: s.createdAt, ev: 'made', by: s.staff }, ...(s.log ?? [])];
  if (hist.length > 1) {
    const ol = el('ol', { class: 'sh-history', id: 'sh-d-history' });
    for (const e of hist) ol.append(el('li', {}, el('span', { class: 'sh-mono' }, hhmm(e.at)), ' ', historyText(e.ev), e.by ? ' · ' + e.by : '', 'note' in e && e.note ? ' · ' + e.note : ''));
    m.body.append(el('details', { class: 'sh-s-more' }, el('summary', {}, t('today.history', { n: hist.length })), ol));
  }
  if (s.status === 'waiting' || s.status === 'expired') {
    m.foot.append(
      el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { app.applyUpdates([{ saleId: s.id, event: { type: 'cancel', at: app.now() } }]); m.close(); app.render(); } }, t('till.cancelSale')),
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-d-mark', onclick: () => { app.markPaid(s.id); m.close(); app.render(); } }, t('till.markAsPaid')),
    );
    if (app.serverUrl() && !app.demo) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { void app.checkNow(s.id).then(() => { m.close(); app.render(); }); } }, t('till.checkNow')));
    if (s.status === 'waiting' && !app.activeSale()) m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => { m.close(); app.activeId = s.id; app.view = 'till'; app.render(); } }, t('today.showQr')));
  } else if (s.status === 'paid' || s.status === 'marked') {
    if (!s.refund && refundableOf(s) > 0n && !app.demo) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-d-refund', onclick: (e) => app.guard(t('today.enterTheStaffPin'), () => { m.close(); openRefund(app, s.id, opener); }, e.currentTarget as Element) }, t('refund.button')));
    else if (!s.refund && app.demo) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-d-refund', onclick: (e) => askRefund(app, s.id, e.currentTarget as Element) }, t('today.noteARefund')));
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-d-receipt', onclick: (e) => { m.close(); openReceipt(app, s.id, opener ?? e.currentTarget); } }, t('till.receipt')));
  } else m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, t('till.close')));
  m.open(opener);
}

/** Records a refund made outside the till (cash or a DOGE payment back): the sale leaves the day's totals. */
function askRefund(app: ShopApp, id: string, opener: Element | null): void {
  const m = app.modals.confirm;
  clear(m.body);
  clear(m.foot);
  const h = m.head.querySelector('h3');
  if (h) h.textContent = t('today.noteARefund');
  const input = el('input', { type: 'text', id: 'sh-refund-note', maxlength: '200', autocomplete: 'off', placeholder: t('today.refundedInCash'), 'aria-describedby': 'sh-refund-help' });
  m.body.append(
    el('label', { for: 'sh-refund-note' }, t('today.howWasItRefunded')),
    input,
    el('p', { class: 'u-help', id: 'sh-refund-help' }, t('today.theTillCannotSend')),
  );
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-refund-save', onclick: () => {
      app.applyUpdates([{ saleId: id, event: { type: 'refund', at: app.now(), note: input.value || t('till.refunded') } }]);
      m.close();
      app.render();
    } }, t('items.save')),
  );
  m.open(opener);
  window.setTimeout(() => input.focus(), 30);
}

/** One word or two for an entry of a sale's history. */
function historyText(ev: string): string {
  const map: Record<string, string> = { made: t('hist.made'), seen: t('hist.seen'), paid: t('hist.paid'), partial: t('hist.partial'), mark: t('hist.mark'), cancel: t('hist.cancel'), refund: t('hist.refund'), expire: t('hist.expire'), 'refund-start': t('hist.refundStart'), 'refund-sent': t('hist.refundSent'), 'refund-seen': t('hist.refundSeen'), 'refund-drop': t('hist.refundDrop') };
  return map[ev] ?? ev;
}

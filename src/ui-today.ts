/** Today and earlier days: totals in both currencies, count, average, a by-hour bar, the list, CSV, close the day. */
import type { ShopApp } from './app.js';
import { dayName, fullTime, hhmm } from './app.js';
import { clear, copyWithFlash, el } from './dom.js';
import { dayReport, fiatText, hourRange, perCurrencyText, salesDays } from './history.js';
import { CURRENCY_SYMBOL, formatDogeText, formatFiat, formatScaled, isFiat } from './money.js';
import { moneyText } from './cart.js';
import { saleState, startOfDay, startOfNextDay } from './sale.js';
import { salesToCsv } from './csv.js';
import { openDaySummary, openReceipt } from './ui-print.js';

export function renderToday(app: ShopApp): void {
  const host = app.hostBody;
  const all = app.allSales();
  const day = app.todayDay;
  const r = dayReport(all, day);
  const today = startOfDay(app.now());
  const days = salesDays(all);
  const prevDay = days.find((d) => d < day);
  const nextDay = day < today ? [...days].reverse().find((d) => d > day) ?? today : undefined;
  const go = (d: number | undefined) => {
    if (d === undefined) return;
    app.todayDay = d;
    app.render();
  };
  const nav = el(
    'div',
    { class: 'sh-daynav', role: 'group', 'aria-label': 'Day' },
    el('button', { type: 'button', class: 'sh-iconbtn sh-daystep', id: 'sh-day-prev', 'aria-label': 'Earlier day with sales', disabled: prevDay === undefined, onclick: () => go(prevDay) }, '‹'),
    el('h1', { class: 'sh-dayname', id: 'sh-dayname', 'aria-live': 'polite' }, day === today ? 'Today' : dayName(day)),
    el('button', { type: 'button', class: 'sh-iconbtn sh-daystep', id: 'sh-day-next', 'aria-label': 'Later day', disabled: nextDay === undefined, onclick: () => go(nextDay) }, '›'),
  );

  const f = fiatText(r.fiat);
  const zero = isFiat(app.cfg.currency) ? formatFiat(0n, app.cfg.currency) : '0 DOGE';
  const big = f || (r.count ? formatDogeText(r.koinu) + ' DOGE' : zero);
  const stat = (k: string, v: string, id?: string) => el('div', { class: 'sh-stat' }, el('dt', {}, k), el('dd', id ? { id } : {}, v));
  const stats = el('dl', { class: 'sh-stats' }, stat('Sales', String(r.count), 'sh-total-count'), stat('In DOGE', formatDogeText(r.koinu), 'sh-total-doge'), stat('Average', r.count ? moneyText(r.average, r.main) : '–'));
  const tips = perCurrencyText(r.tips);
  const tax = perCurrencyText(r.tax);
  if (tips) stats.append(stat('Tips', tips));
  if (tax) stats.append(stat('Tax', tax));
  const summary = el('section', { class: 'sh-summary', 'aria-labelledby': 'sh-dayname' }, el('p', { class: 'sh-bigtotal', id: 'sh-total' }, big), stats);

  // By-hour bars
  const [lo, hi] = hourRange(r);
  let max = 0n;
  for (let h = lo; h <= hi; h++) if ((r.byHour[h]?.amount ?? 0n) > max) max = r.byHour[h]?.amount ?? 0n;
  const bars = el('div', { class: 'sh-hours', role: 'img', 'aria-label': r.count ? 'Takings by hour: ' + r.byHour.map((b, h) => (b.count ? `${h}:00 ${moneyText(b.amount, r.main)}` : '')).filter(Boolean).join(', ') : 'No takings yet' });
  for (let h = lo; h <= hi; h++) {
    const b = r.byHour[h] ?? { amount: 0n, count: 0 };
    const pct = max > 0n ? Number((b.amount * 1000n) / max) / 10 : 0;
    const bar = el('span', { class: 'sh-hbar' + (b.count ? '' : ' is-zero') });
    bar.style.height = (b.count ? Math.max(4, pct) : 0) + '%';
    bars.append(el('div', { class: 'sh-hcol', title: b.count ? `${h}:00 · ${moneyText(b.amount, r.main)} · ${b.count} ${b.count === 1 ? 'sale' : 'sales'}` : `${h}:00` }, el('div', { class: 'sh-hwrap' }, bar), el('span', { class: 'sh-hl' }, (h % 3 === 0 || hi - lo < 10) ? String(h) : '')));
  }
  const chart = el('section', { class: 'sh-chart', 'aria-label': 'By hour' }, el('h2', { class: 'sh-eyebrow' }, 'By hour', r.main === 'DOGE' ? ' (DOGE)' : ` (${r.main})`), bars);

  // List
  const shown = all.filter((s) => s.createdAt >= r.dayStart && s.createdAt < startOfNextDay(day)).slice().reverse();
  const list = el('ul', { class: 'sh-list', id: 'sh-list' });
  for (const s of shown) list.append(el('li', {}, el('button', { type: 'button', class: 'sh-row', onclick: (e) => openDetails(app, s.id, e.currentTarget as Element) }, ...app.rowContent(s))));

  const csvBtn = el('button', { type: 'button', class: 'sh-btn', id: 'sh-csv', disabled: shown.length === 0, onclick: () => exportCsv(app, shown.slice().reverse(), day) }, 'Export CSV');
  const closeBtn = el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-closeday', disabled: shown.length === 0, onclick: (e) => openDaySummary(app, r, e.currentTarget as Element) }, 'Close the day');
  const clearBtn = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-clear', disabled: all.length === 0, onclick: (e) => app.guard('Enter the staff PIN to delete sales.', () => askClear(app, e.currentTarget as Element), e.currentTarget as Element) }, 'Delete all sales…');

  host.append(
    app.bar(),
    el(
      'div',
      { class: 'sh-todayview', id: 'sh-todayview' },
      el('div', { class: 'sh-today-top' }, nav, el('div', { class: 'sh-today-btns' }, csvBtn, closeBtn)),
      el('div', { class: 'sh-today-grid' }, el('div', { class: 'sh-today-a' }, summary, chart), el('section', { class: 'sh-today-b', 'aria-label': 'Sales' }, shown.length ? list : el('p', { class: 'sh-sub sh-empty' }, day === today ? 'No sales yet today.' : 'No sales this day.'))),
      el('p', { class: 'sh-today-foot' }, clearBtn, el('span', { class: 'sh-sub' }, 'Sales are kept in this browser. Back them up from Settings.')),
    ),
  );
}

function exportCsv(app: ShopApp, sales: ReturnType<ShopApp['allSales']>, day: number): void {
  const d = new Date(day);
  const name = `dogecoin-sales-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
  app.download(name, salesToCsv(sales), 'text/csv;charset=utf-8');
  app.announce('Sales exported');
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
  if (h) h.textContent = 'Delete all sales?';
  const n = app.allSales().length;
  m.body.append(el('p', {}, `This removes ${n} ${n === 1 ? 'sale' : 'sales'} from this browser. Export a CSV or back up first if you want to keep them.`));
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-clear-no', onclick: () => m.close() }, 'Keep them'),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-clear-yes', onclick: () => {
      app.activeId = null;
      if (app.demo) app.demoSales = [];
      else {
        app.sales = [];
        app.deps.store.clearSales();
      }
      m.close();
      app.render();
      app.announce('Sales deleted');
    } }, 'Delete sales'),
  );
  m.open(opener);
}

export function openDetails(app: ShopApp, id: string, opener: Element): void {
  const s = app.allSales().find((x) => x.id === id);
  if (!s) return;
  const m = app.modals.details;
  clear(m.body);
  clear(m.foot);
  const h = m.head.querySelector('h3');
  if (h) h.textContent = app.amountText(s);
  const st = saleState(s);
  const row = (k: string, v: Node | string, cls = '') => el('div', { class: 'sh-dl' }, el('dt', {}, k), el('dd', cls ? { class: cls } : {}, v));
  const dl = el('dl', { class: 'sh-details' });
  dl.append(row('Status', el('span', { class: 'sh-status-chip is-' + (s.refund ? 'refunded' : st.kind) }, (s.refund ? 'Refunded' : st.label) + (s.demo ? ' (demo)' : ''))), row('Time', fullTime(s.createdAt)));
  if (s.lines && s.lines.length) dl.append(row('Items', s.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')));
  if (isFiat(s.currency) && s.fiatMinor !== undefined) dl.append(row('Amount', formatFiat(BigInt(s.fiatMinor), s.currency)));
  if (s.tax) dl.append(row(s.taxIncluded ? 'Includes tax' : 'Tax', moneyText(BigInt(s.tax), s.currency)));
  if (s.tip) dl.append(row('Tip', moneyText(BigInt(s.tip), s.currency)));
  const exact = el('dd', { class: 'sh-mono' }, app.doge8(s), ' DOGE ');
  exact.append(el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, formatScaled(BigInt(s.koinu), 8)) }, 'Copy'));
  dl.append(el('div', { class: 'sh-dl' }, el('dt', {}, 'Exact DOGE'), exact));
  if (s.receivedKoinu) dl.append(row('Received so far', formatDogeText(BigInt(s.receivedKoinu), true) + ' DOGE'));
  if (s.rateE8 && isFiat(s.currency)) dl.append(row('Rate', `1 DOGE = ${CURRENCY_SYMBOL[s.currency]}${formatScaled(BigInt(s.rateE8), 8, 2)} (${s.rateSource ?? 'rate'}${s.rateTime ? ', ' + hhmm(s.rateTime) : ''})`));
  if (s.note) dl.append(row('Note', s.note));
  if (s.txid) {
    const dd = el('dd', { class: 'sh-mono sh-wrap-t' }, (s.txids && s.txids.length > 1 ? s.txids : [s.txid]).join(' ') + ' ');
    dd.append(el('button', { type: 'button', class: 'ap-textbtn', onclick: (e) => void copyWithFlash(e.currentTarget as HTMLElement, s.txid as string) }, 'Copy'));
    dl.append(el('div', { class: 'sh-dl' }, el('dt', {}, 'Transaction'), dd));
  } else dl.append(row('Transaction', s.status === 'marked' ? (s.offline ? 'Marked paid by hand while offline' : 'Marked paid by hand') : 'Not known yet'));
  if (s.txid && s.confirmations !== undefined) dl.append(row('Confirmations', `${s.confirmations} (${s.needConfirmations} needed)`));
  if (s.refund) dl.append(row('Refund', `${fullTime(s.refund.at)}${s.refund.note ? ': ' + s.refund.note : ''}`));
  dl.append(row('Network', s.network === 'mainnet' ? 'Main network' : 'Test network'));
  m.body.append(dl);
  if (s.status === 'waiting' || s.status === 'expired') {
    m.foot.append(
      el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { app.applyUpdates([{ saleId: s.id, event: { type: 'cancel', at: app.now() } }]); m.close(); app.render(); } }, 'Cancel sale'),
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-d-mark', onclick: () => { app.markPaid(s.id); m.close(); app.render(); } }, 'Mark as paid'),
    );
    if (app.serverUrl() && !app.demo) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => { void app.checkNow(s.id).then(() => { m.close(); app.render(); }); } }, 'Check now'));
    if (s.status === 'waiting' && !app.activeSale()) m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => { m.close(); app.activeId = s.id; app.view = 'till'; app.render(); } }, 'Show QR'));
  } else if (s.status === 'paid' || s.status === 'marked') {
    if (!s.refund) m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-d-refund', onclick: (e) => app.guard('Enter the staff PIN to note a refund.', () => askRefund(app, s.id, e.currentTarget as Element), e.currentTarget as Element) }, 'Note a refund'));
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-d-receipt', onclick: (e) => { m.close(); openReceipt(app, s.id, opener ?? e.currentTarget); } }, 'Receipt'));
  } else m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, 'Close'));
  m.open(opener);
}

/** Records a refund made outside the till (cash or a DOGE payment back): the sale leaves the day's totals. */
function askRefund(app: ShopApp, id: string, opener: Element | null): void {
  const m = app.modals.confirm;
  clear(m.body);
  clear(m.foot);
  const h = m.head.querySelector('h3');
  if (h) h.textContent = 'Note a refund';
  const input = el('input', { type: 'text', id: 'sh-refund-note', maxlength: '200', autocomplete: 'off', placeholder: 'Refunded in cash', 'aria-describedby': 'sh-refund-help' });
  m.body.append(
    el('label', { for: 'sh-refund-note' }, 'How was it refunded?'),
    input,
    el('p', { class: 'u-help', id: 'sh-refund-help' }, 'The till cannot send money back. Refund the customer yourself, then note it here: the sale stays in the list, marked Refunded, and leaves the day\'s totals.'),
  );
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, 'Cancel'),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-refund-save', onclick: () => {
      app.applyUpdates([{ saleId: id, event: { type: 'refund', at: app.now(), note: input.value || 'Refunded' } }]);
      m.close();
      app.render();
    } }, 'Save'),
  );
  m.open(opener);
  window.setTimeout(() => input.focus(), 30);
}

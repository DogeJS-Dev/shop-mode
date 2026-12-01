/**
 * "Your data" (0.6): the Data section of Settings (storage, backups, reminders, a backup folder, transfer code,
 * monthly reports, the archive, a self-check), the restore preview, and "Move this shop to the installed app".
 */
import type { ShopApp } from './app.js';
import { clear, copyWithFlash, el } from './dom.js';
import { t, fmtDateTime, fmtMonth, fmtNum } from './i18n.js';
import { parseBackup } from './backup.js';
import { BACKUP_EVERY, type BackupEvery } from './config.js';
import { DataCare, monthRange, monthStartOf, type DataCare as Care } from './care.js';
import { categoryTotals, closeDayLines, rangeReport } from './history.js';
import { salesToCsv } from './csv.js';
import { isIos, isStandalone } from './pwa.js';
import { openInstallSheet } from './ui-install.js';
import { askClear } from './ui-today.js';
import { printLines } from './ui-print.js';
import { emptyCart, moneyText } from './cart.js';
import type { Sale } from './sale.js';

/** The Data section of Settings. */
export function dataSection(app: ShopApp, set: (p: { backupEvery: BackupEvery }) => void): HTMLElement {
  const care: Care = app.care;
  const demo = !!app.demo;
  const host = el('div', { id: 'sh-s-data' });
  const state = el('p', { class: 'u-help', id: 'sh-s-data-state', role: 'status', 'aria-live': 'polite' });
  const ok = (text: string) => {
    clear(state);
    state.append(el('span', { class: 'u-ok' }, text));
  };
  const bad = (text: string) => {
    clear(state);
    state.append(el('span', { class: 'u-bad' }, text));
  };

  // Storage
  const storage = el('div', { class: 'sh-storage', id: 'sh-s-storage' });
  const drawStorage = () => {
    clear(storage);
    const s = care.storageLine();
    storage.append(
      el('p', { class: s.ok ? 'u-ok sh-storage-line' : 'sh-storage-line is-warn', id: 'sh-s-storage-line' }, s.text),
      s.used ? el('p', { class: 'u-help', id: 'sh-s-storage-used' }, s.used) : el('span'),
      el('p', { class: 'u-help' }, t('data.countLine', { n: app.deps.store.salesCount() })),
    );
    if (!s.ok && app.deps.store.mode === 'idb' && !demo) storage.append(el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-persist', onclick: async () => {
      const r = await care.askPersist();
      drawStorage();
      if (r === false) bad(t('data.persistRefused'));
      else if (r === null) bad(t('data.persistUnsupported'));
    } }, t('data.askKeep'))));
  };
  drawStorage();
  void care.refreshStorage().then(drawStorage);

  // Backups
  const b = care.backupState();
  const restoreIn = el('input', { type: 'file', id: 'sh-s-restore-file', accept: 'application/json,.json', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
  restoreIn.addEventListener('change', async () => {
    const f = restoreIn.files?.[0];
    restoreIn.value = '';
    if (f) openRestore(app, await f.text(), document.getElementById('sh-s-restore'));
  });
  const every = el('select', { id: 'sh-s-every', 'aria-label': t('data.remindEvery') }, ...BACKUP_EVERY.map((d) => el('option', { value: String(d), selected: app.cfg.backupEvery === d }, d === 0 ? t('data.never') : t('data.everyDays', { n: d }))));
  every.addEventListener('change', () => set({ backupEvery: Number(every.value) as BackupEvery }));
  host.append(
    el('h5', { class: 'sh-s-sub' }, t('data.backups')),
    el('p', { class: b.due ? 'sh-lastbackup is-due' : 'sh-lastbackup', id: 'sh-s-lastbackup' }, t('data.lastBackup', { ago: b.ago })),
    el(
      'div',
      { class: 'u-row' },
      el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-backup', disabled: demo, onclick: async () => {
        await care.backupDownload();
        ok(t('settings.backupSavedToYour'));
        const lb = document.getElementById('sh-s-lastbackup');
        if (lb) {
          lb.textContent = t('data.lastBackup', { ago: care.backupState().ago });
          lb.className = 'sh-lastbackup';
        }
      } }, t('settings.backUpShopData')),
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-restore', disabled: demo, onclick: () => restoreIn.click() }, t('data.restoreBtn')),
      restoreIn,
    ),
    el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-every' }, t('data.remind'))), el('small', {}, t('data.remindHelp'))), every),
    el('h5', { class: 'sh-s-sub' }, t('data.storage')),
    el('p', { class: 'u-help' }, t('data.eachDevice')),
    storage,
  );
  // A folder that gets a dated backup at every Close the day (Chrome and Edge on computers).
  if (care.folderSupported() && !demo) {
    const fold = el('div', { id: 'sh-s-folder' });
    const drawFolder = () => {
      clear(fold);
      const ui = app.deps.store.loadUi();
      if (ui.folderName) {
        fold.append(
          el('p', { class: 'u-help' }, t('data.folderOn', { name: ui.folderName }), ui.folderAt ? ' ' + t('data.folderLast', { when: fmtDateTime(ui.folderAt) }) : ''),
          el('div', { class: 'u-row' },
            el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-folder-now', onclick: async () => { const n = await care.folderBackup(true); if (n) ok(t('data.folderSaved', { name: n })); else bad(t('data.folderFailed')); drawFolder(); } }, t('data.folderNow')),
            el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-folder-off', onclick: async () => { await care.forgetFolder(); drawFolder(); } }, t('data.folderStop'))),
        );
      } else {
        fold.append(el('div', { class: 'u-set' }, el('div', {}, el('b', {}, t('data.folderTitle')), el('small', {}, t('data.folderHelp'))), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-folder', onclick: async () => { const n = await care.chooseFolder(); if (n) { await care.folderBackup(true); ok(t('data.folderChosen', { name: n })); } drawFolder(); } }, t('data.folderChoose'))));
      }
    };
    drawFolder();
    host.append(fold);
  }

  // Move to another device or the installed app
  host.append(
    el('h5', { class: 'sh-s-sub' }, t('data.moveTitle')),
    el('p', { class: 'u-help' }, t('data.moveHelp')),
    el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-transfer', disabled: demo || !app.cfg.address, onclick: async (e) => {
      const btn = e.currentTarget as HTMLElement;
      const code = await care.transferCode();
      await copyWithFlash(btn, code);
      ok(t('data.codeCopied', { n: fmtNum(code.length) }));
    } }, t('data.copyCode'))),
  );

  // Monthly reports
  const monthSel = el('select', { id: 'sh-s-month', 'aria-label': t('data.month') });
  const monthBox = el('div', { class: 'u-row ap-nowrap', id: 'sh-s-months' }, monthSel,
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-month-csv', onclick: () => void monthExport(app, monthSel.value, 'csv') }, t('data.monthCsv')),
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-month-print', onclick: () => void monthExport(app, monthSel.value, 'print') }, t('data.monthPrint')));
  const allCsv = el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-s-csvall', onclick: async () => {
    const all = await care.allSales();
    const d = new Date(app.now());
    app.download(`dogecoin-sales-all-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`, salesToCsv(all), 'text/csv;charset=utf-8');
  } }, t('settings.exportAllSalesCsv'));
  void care.months().then((ms) => {
    clear(monthSel);
    for (const k of ms) monthSel.append(el('option', { value: k }, fmtMonth(monthStartOf(k))));
    monthBox.hidden = ms.length === 0;
  });
  host.append(el('h5', { class: 'sh-s-sub' }, t('data.reports')), el('p', { class: 'u-help' }, t('data.reportsHelp')), monthBox, el('p', {}, allCsv));

  // Archive and check
  const arch = el('div', { id: 'sh-s-archive' });
  if (app.deps.store.mode === 'idb' && !demo) {
    void care.archivableMonths().then((ms) => {
      if (!ms.length) return;
      arch.append(el('div', { class: 'u-set' }, el('div', {}, el('b', {}, t('data.archive')), el('small', {}, t('data.archiveHelp', { n: ms.length }))), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-archive-go', onclick: async (e) => {
        (e.currentTarget as HTMLButtonElement).disabled = true;
        let n = 0;
        try {
          for (const k of ms) n += await care.archiveMonth(k);
          await care.reload();
          ok(t('data.archived', { n }));
        } catch {
          bad(t('data.archiveFailed'));
        }
      } }, t('data.archiveGo'))));
    });
  }
  host.append(
    el('h5', { class: 'sh-s-sub' }, t('data.health')),
    arch,
    el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-selfcheck', onclick: async () => {
      const r = await care.selfCheck();
      if (r.bad || r.badArchive || !r.config) bad(t('data.checkBad', { bad: r.bad + r.badArchive }));
      else ok(t('data.checkOk', { n: r.sales + r.archived }));
    } }, t('data.checkGo'))),
  );
  // Undo a restore
  const snapHost = el('div', { id: 'sh-s-snaps' });
  if (app.deps.store.db && app.deps.store.mode === 'idb') {
    void app.deps.store.db.snapshots().then((ss) => {
      // 0.8: the copy kept before the data upgrade is offered quietly, with its own words.
      const s = ss.find((x) => x.reason !== 'upgrade');
      const up = ss.find((x) => x.reason === 'upgrade');
      if (!s && up) snapHost.append(el('div', { class: 'u-set' }, el('div', {}, el('b', {}, t('data.upgradeCopy')), el('small', {}, t('data.upgradeHelp', { when: fmtDateTime(up.at) }))), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-upcopy', onclick: () => openRestore(app, up.text, document.getElementById('sh-s-upcopy'), true) }, t('data.upgradeGo'))));
      if (!s) return;
      snapHost.append(el('div', { class: 'u-set' }, el('div', {}, el('b', {}, t('data.undoRestore')), el('small', {}, t('data.undoHelp', { when: fmtDateTime(s.at) }))), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-undo', onclick: () => openRestore(app, s.text, document.getElementById('sh-s-undo'), true) }, t('data.undoGo'))));
    });
  }
  host.append(snapHost, state, el('p', {}, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-s-clear', disabled: app.allSales().length === 0 && app.deps.store.salesCount() === 0, onclick: (e) => app.guard(t('today.enterTheStaffPin'), () => askClear(app, e.currentTarget as Element), e.currentTarget as Element) }, t('settings.deleteAllSales'))));
  return host;
}

/** Restore: what the file holds next to what this till holds, Merge or Replace, a safety copy first. */
export function openRestore(app: ShopApp, text: string, opener: Element | null, undo = false): void {
  const m = app.modals.data;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = undo ? t('data.undoRestore') : t('data.restoreTitle');
  const r = parseBackup(text);
  if (!r.ok) {
    m.body.append(el('p', { class: 'u-bad', id: 'sh-rs-error' }, r.reason));
    m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, t('till.done')));
    m.open(opener);
    return;
  }
  const d = r.data;
  const first = d.sales[0]?.createdAt;
  const last = d.sales[d.sales.length - 1]?.createdAt;
  const row = (k: string, a: string, b: string) => el('tr', {}, el('th', { scope: 'row' }, k), el('td', {}, a), el('td', {}, b));
  const has = !!app.cfg.address;
  const table = el('table', { class: 'sh-rs-table', id: 'sh-rs-table' },
    el('thead', {}, el('tr', {}, el('th'), el('th', { scope: 'col' }, t('data.inFile')), el('th', { scope: 'col' }, t('data.onTill')))),
    el('tbody', {},
      row(t('data.shop'), d.config.shopName || '–', has ? app.cfg.shopName || '–' : '–'),
      row(t('data.saved'), r.info.exportedAt ? fmtDateTime(r.info.exportedAt) : '–', ''),
      row(t('data.items'), fmtNum(d.items.length), fmtNum(app.items.length)),
      row(t('data.categories'), fmtNum(d.categories?.length ?? 0), fmtNum(app.categories.length)),
      row(t('data.sales'), fmtNum(d.sales.length) + (first && last ? ` (${fmtDateTime(first)} – ${fmtDateTime(last)})` : ''), fmtNum(app.deps.store.salesCount())),
    ));
  let replace = undo || !has;
  const choice = el('div', { class: 'sh-rs-choice', role: 'radiogroup', 'aria-label': t('data.how') });
  const opt = (v: boolean, label: string, help: string, id: string) => {
    const b = el('button', { type: 'button', role: 'radio', class: 'sh-rs-opt', id, 'aria-checked': String(replace === v), onclick: () => { replace = v; for (const x of Array.from(choice.children)) x.setAttribute('aria-checked', String(x === b)); } }, el('b', {}, label), el('small', {}, help));
    return b;
  };
  if (has && !undo) choice.append(opt(false, t('data.merge'), t('data.mergeHelp'), 'sh-rs-merge'), opt(true, t('data.replace'), t('data.replaceHelp'), 'sh-rs-replace'));
  const msg = el('p', { class: 'u-help', id: 'sh-rs-msg', role: 'status', 'aria-live': 'polite' });
  m.body.append(table, r.skipped ? el('p', { class: 'u-help' }, t('settings.unreadableSkipped', { n: r.skipped })) : el('span'), choice, el('p', { class: 'u-help' }, has ? t('data.safetyFirst') : t('data.restoreFresh')), msg);
  const go = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-rs-go', onclick: async () => {
    go.disabled = true;
    msg.textContent = t('data.restoring');
    const res = await app.care.restore(text, replace);
    if (!res.ok) {
      msg.textContent = res.reason;
      msg.className = 'u-bad';
      go.disabled = false;
      return;
    }
    m.close();
    app.cart = emptyCart(app.unit());
    if (app.view === 'setup' || app.view === 'start') {
      app.view = 'till';
      app.render();
    }
    app.announce(t('data.restored', { items: res.items, sales: res.sales }));
  } }, undo ? t('data.undoGo') : t('data.restoreGo'));
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')), go);
  m.open(opener);
}

/** iPhone/iPad, set up in a Safari tab: how to bring the shop into the Home Screen app. */
export function openMoveSheet(app: ShopApp, opener: Element | null): void {
  const m = app.modals.data;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('care.moveTitle');
  const step = (n: number, text: string, ...extra: Node[]) => el('li', { class: 'sh-move-step' }, el('span', { class: 'sh-move-n', 'aria-hidden': 'true' }, String(n)), el('div', {}, el('p', {}, text), ...extra));
  const status = el('p', { class: 'u-help', role: 'status', id: 'sh-move-status' });
  m.body.append(
    el('p', {}, t('data.moveIntro')),
    el('ol', { class: 'sh-move' },
      step(1, t('data.moveStep1'),
        el('div', { class: 'u-row' },
          el('button', { type: 'button', class: 'u-btn sm', id: 'sh-move-backup', onclick: async () => { await app.care.backupDownload(); status.textContent = t('data.moveSaved'); } }, t('data.moveSave')),
          el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-move-code', onclick: async (e) => { const c = await app.care.transferCode(); await copyWithFlash(e.currentTarget as HTMLElement, c); status.textContent = t('data.moveCodeCopied'); } }, t('data.copyCode')))),
      step(2, t('data.moveStep2'), el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-move-install', onclick: (e) => { m.close(); openInstallSheet(app, e.currentTarget as Element); } }, t('till.installShop')))),
      step(3, t('data.moveStep3')),
    ),
    status,
    el('p', { class: 'u-help' }, t('data.moveKeep')),
  );
  m.foot.append(el('button', { type: 'button', class: 'u-btn sm', onclick: () => m.close() }, t('till.done')));
  m.open(opener);
}

/** First screen of a new till: Restore from a backup file, or paste a transfer code. */
export function restoreBlock(app: ShopApp): HTMLElement {
  const file = el('input', { type: 'file', id: 'sh-setup-restore-file', accept: 'application/json,.json', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) openRestore(app, await f.text(), document.getElementById('sh-setup-restore'));
  });
  const codeIn = el('textarea', { id: 'sh-setup-code', rows: '2', autocomplete: 'off', spellcheck: 'false', placeholder: 'DOGESHOP1.…', 'aria-label': t('data.pasteCode') }); // i18n-ignore (code format)
  const msg = el('p', { class: 'u-help', role: 'status', id: 'sh-setup-code-msg' });
  const useCode = async () => {
    const r = await DataCare.readTransferCode(codeIn.value);
    if (!r) {
      msg.textContent = t('data.codeBad');
      msg.className = 'u-help u-bad';
      return;
    }
    app.cfg = { ...r.config, pin: null };
    app.saveConfig();
    app.saveCategories(r.categories);
    app.saveGroups(r.groups);
    app.saveItems(r.items);
    app.cart = emptyCart(app.unit());
    app.view = 'till';
    app.padTab = app.tillItems().length ? 'items' : 'keys';
    app.render();
    app.care.maybeAskPersist();
    app.announce(t('data.codeUsed', { n: r.items.length }));
  };
  const big = isStandalone();
  return el(
    'section',
    { class: 'sh-restoreblock' + (big ? ' is-big' : ''), id: 'sh-restoreblock', 'aria-labelledby': 'sh-restore-h' },
    el('h2', { class: big ? 'sh-h2' : 'sh-label', id: 'sh-restore-h' }, t('data.haveShop')),
    el('div', { class: 'u-row' }, el('button', { type: 'button', class: big ? 'sh-btn primary' : 'sh-btn', id: 'sh-setup-restore', onclick: () => file.click() }, t('care.restoreFromBackup')), file),
    el('details', { class: 'sh-s-more', id: 'sh-setup-codebox' }, el('summary', {}, t('data.pasteCode')), el('p', { class: 'u-help' }, t('data.pasteHelp')), codeIn, el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'sh-btn', id: 'sh-setup-code-go', onclick: () => void useCode() }, t('data.useCode'))), msg),
  );
}

/** The "Install Shop first" lead on iPhone and iPad in a browser tab (the Home Screen app keeps its own data). */
export function installFirst(app: ShopApp, skip: () => void): HTMLElement | null {
  if (!isIos() || isStandalone() || app.deps.store.loadUi().installFirstSkipped) return null;
  return el(
    'section',
    { class: 'sh-installfirst', id: 'sh-installfirst', 'aria-labelledby': 'sh-if-h' },
    el('img', { class: 'sh-installcard-ic', src: 'icons/icon-180.png', alt: '', width: '64', height: '64' }),
    el('h1', { class: 'sh-h', id: 'sh-if-h' }, t('data.installFirst')),
    el('p', { class: 'sh-sub' }, t('data.installFirstWhy')),
    el('div', { class: 'sh-setup-go' }, el('button', { type: 'button', class: 'sh-charge', id: 'sh-if-install', onclick: (e) => app.install(e.currentTarget as Element) }, t('till.installShop'))),
    el('p', { class: 'sh-setup-alt' }, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-if-skip', onclick: () => { app.deps.store.patchUi({ installFirstSkipped: true }); skip(); } }, t('data.setUpHere'))),
  );
}

/** One month's sales as CSV, or a printed summary (totals, by day, by item, by staff). */
export async function monthExport(app: ShopApp, key: string, kind: 'csv' | 'print'): Promise<void> {
  if (!key) return;
  const [a, b] = monthRange(monthStartOf(key));
  const sales = await app.care.salesBetween(a, b);
  if (kind === 'csv') {
    app.download(`dogecoin-sales-${key}.csv`, salesToCsv(sales), 'text/csv;charset=utf-8');
    app.announce(t('data.monthExported'));
    return;
  }
  await rangeSummary(app, a, b, t('data.monthSummary', { month: fmtMonth(a) }), sales);
}

/** A summary of any range (a week, a month): totals, by category, by item, by staff, by day. */
export async function rangeSummary(app: ShopApp, a: number, b: number, title: string, given?: Sale[], opener: Element | null = null): Promise<void> {
  const sales = given ?? (app.demo || app.deps.store.mode !== 'idb' ? app.allSales().filter((s) => s.createdAt >= a && s.createdAt < b) : await app.care.salesBetween(a, b));
  const r = rangeReport(sales, a, b);
  const lines = closeDayLines(r, app.cfg.shopName, (x) => fmtDateTime(x), (x) => fmtMonth(x), title, categoryTotals(r.items, app.items, app.categories));
  // By day
  const byDay = new Map<number, { n: number; amount: bigint }>();
  for (const s of sales) {
    if (!((s.status === 'paid' || s.status === 'marked') && !s.refund)) continue;
    const d = new Date(s.createdAt);
    const k = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const e = byDay.get(k) ?? { n: 0, amount: 0n };
    e.n += 1;
    e.amount += r.main === 'DOGE' ? BigInt(s.koinu) : BigInt(s.fiatMinor ?? '0');
    byDay.set(k, e);
  }
  if (byDay.size) {
    lines.push('', t('data.byDay'));
    for (const [k, e] of [...byDay.entries()].sort((x, y) => x[0] - y[0])) lines.push(t('data.dayLine', { day: new Date(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }), n: e.n, amount: moneyText(e.amount, r.main) }));
  }
  printLines(app, lines, title, opener);
}

/** Monday 00:00 of the week containing `t` (local time), and the Monday after. */
export function weekRange(tm: number): [number, number] {
  const d = new Date(tm);
  const back = (d.getDay() + 6) % 7;
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
  const e = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back + 7).getTime();
  return [a, e];
}

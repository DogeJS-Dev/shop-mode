/** Settings (one dialog, grouped) and the quick items editor. */
import type { ShopApp } from './app.js';
import { hhmm } from './app.js';
import { addressNetwork, DEFAULT_EXPLORER, DEFAULT_FOOTER, formatTaxPercent, parseTaxPercent, SALE_TIMEOUTS, validExplorer, type Config, type SaleTimeout, type Theme } from './config.js';
import { chime, unlockAudio } from './sound.js';
import { checkServer, type Source } from './detect.js';
import { clear, el } from './dom.js';
import { CURRENCY_LABEL, CURRENCY_SYMBOL, FIAT_CURRENCIES, formatScaled, isFiat, type Currency } from './money.js';
import { looksSecret } from './secrets.js';
import { communityFor, netLabel, validateServerUrl } from './servers.js';
import { publicServiceRow, renderCommunityRows } from '../shared/server-ui.js';
import { budgetLine, isPublicService, PUBLIC_SERVICE_URL } from '../shared/public-service.js';
import { rateControls } from '../shared/rate-ui.js';
import { cleanName, decimalsOf, ITEM_COLOURS, MAX_ITEMS, newKey, parsePrice, type ItemColour, type QuickItem } from './cart.js';
import { emptyCart } from './cart.js';
import { choosePin } from './ui-pin.js';
import { printSign } from './ui-print.js';
import { exportAllCsv, askClear } from './ui-today.js';
import { backupFileName, makeBackup, mergeSales, parseBackup } from './backup.js';

const COLOUR_NAME: Record<ItemColour, string> = { '': 'Plain', yellow: 'Yellow', green: 'Green', blue: 'Blue', red: 'Red', purple: 'Purple', grey: 'Grey' };

export function openSettings(app: ShopApp, opener: Element, focusId?: string): void {
  const m = app.modals.settings;
  clear(m.body);
  clear(m.foot);
  const demo = !!app.demo;
  const save = () => {
    app.saveConfig();
    if (app.view === 'till') app.updateTill();
    app.updateStatus();
  };
  const set = (patch: Partial<Config>) => {
    app.cfg = { ...app.cfg, ...patch };
    save();
  };
  const group = (id: string, title: string, ...kids: (Node | null)[]) => el('section', { class: 'ap-sgroup', id, 'aria-labelledby': id + '-h' }, el('h4', { id: id + '-h' }, title), ...kids);
  const sw = (id: string, title: string, sub: string, on: boolean, change: (v: boolean) => void) => {
    const input = el('input', { type: 'checkbox', class: 'u-switch', id, role: 'switch', 'aria-labelledby': id + '-l', 'aria-describedby': id + '-d' });
    input.checked = on;
    input.addEventListener('change', () => change(input.checked));
    // The whole row is the switch's label: a tap anywhere on it toggles (the switch itself is small).
    return el('label', { class: 'u-set sh-swrow', for: id }, el('div', {}, el('b', { id: id + '-l' }, title), el('small', { id: id + '-d' }, sub)), input);
  };

  /* Shop */
  const nameIn = el('input', { type: 'text', id: 'sh-s-name', maxlength: '60', autocomplete: 'organization' });
  nameIn.value = app.cfg.shopName;
  nameIn.addEventListener('input', () => {
    set({ shopName: nameIn.value.trim().slice(0, 60) });
    const shop = app.hostBody.querySelector('.sh-shop');
    if (shop) shop.textContent = app.cfg.shopName || 'Shop';
  });
  const curSel = el('select', { id: 'sh-s-cur' });
  for (const c of [...FIAT_CURRENCIES, 'DOGE'] as Currency[]) curSel.append(el('option', { value: c, selected: c === app.cfg.currency }, CURRENCY_LABEL[c]));
  curSel.addEventListener('change', () => {
    set({ currency: curSel.value as Currency });
    app.entry = '';
    app.cart = emptyCart(app.unit());
    app.afterRate();
    rateBlock();
    drawItemsLine();
    void app.refreshRate();
    if (app.view === 'till') app.renderPad();
  });
  const addrIn = el('input', { type: 'text', id: 'sh-s-addr', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', class: 'sh-mono', 'aria-describedby': 'sh-s-addr-state' });
  addrIn.value = app.cfg.address;
  addrIn.disabled = demo;
  const addrState = el('p', { class: 'u-help', id: 'sh-s-addr-state', role: 'status', 'aria-live': 'polite' });
  if (app.cfg.address) addrState.append(el('span', { class: 'u-ok' }, `Valid address on the ${netLabel(app.cfg.network)}.`));
  addrIn.addEventListener('input', () => {
    const v = addrIn.value.trim();
    clear(addrState);
    if (looksSecret(v)) {
      addrIn.value = '';
      addrState.append(el('span', { class: 'u-bad' }, 'That looks like a private key or recovery phrase, so it was cleared. Paste your receiving address.'));
      return;
    }
    const net = addressNetwork(v);
    if (!net) {
      if (v) addrState.append(el('span', { class: 'u-bad' }, 'Not a valid Dogecoin address yet. The old address stays in use.'));
      return;
    }
    const changedNet = net !== app.cfg.network;
    set({ address: v, network: net });
    addrState.append(el('span', { class: 'u-ok' }, `Valid address on the ${netLabel(net)}.`));
    if (changedNet) {
      app.resetSource();
      app.server = { state: 'none', message: '' };
      if (app.cfg.server) addrState.append(el('br'), `Check the server again below: it must serve the ${netLabel(net)}.`);
    }
    drawFree();
    drawDetectState();
  });

  /* Quick items */
  const itemsLine = el('p', { class: 'u-help', id: 'sh-s-itemsline' });
  const drawItemsLine = () => {
    const n = app.items.length;
    itemsLine.textContent = n ? `${n} of ${MAX_ITEMS} items.` : 'No quick items yet. Add what you sell, then tap to build a sale.';
  };
  drawItemsLine();

  /* Tax and tips */
  const taxIn = el('input', { type: 'text', inputmode: 'decimal', id: 'sh-s-tax', autocomplete: 'off', placeholder: 'None', 'aria-describedby': 'sh-s-tax-state', class: 'sh-short' });
  taxIn.value = app.cfg.taxBp ? formatTaxPercent(app.cfg.taxBp) : '';
  const taxState = el('p', { class: 'u-help', id: 'sh-s-tax-state', role: 'status', 'aria-live': 'polite' });
  const taxMode = el('select', { id: 'sh-s-taxmode', 'aria-label': 'How tax is shown' }, el('option', { value: 'added', selected: !app.cfg.taxIncluded }, 'Added at checkout'), el('option', { value: 'included', selected: app.cfg.taxIncluded }, 'Included in prices'));
  const drawTax = () => {
    taxState.textContent = app.cfg.taxBp ? `Tax ${formatTaxPercent(app.cfg.taxBp)}%, ${app.cfg.taxIncluded ? 'included in prices (shown on receipts)' : 'added to each sale'}.` : 'No tax line. Leave empty if your prices need none.';
  };
  taxIn.addEventListener('input', () => {
    const t = taxIn.value.trim();
    if (t === '' || t === '0') {
      set({ taxBp: 0 });
      drawTax();
      return;
    }
    const bp = parseTaxPercent(t);
    if (bp === null) {
      taxState.textContent = 'Enter a rate from 0 to 50, such as 8.25.';
      return;
    }
    set({ taxBp: bp });
    drawTax();
  });
  taxMode.addEventListener('change', () => {
    set({ taxIncluded: taxMode.value === 'included' });
    drawTax();
  });
  drawTax();

  /* Payment detection */
  const srvIn = el('input', { type: 'text', id: 'sh-s-server', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'https://your-server.example.com' });
  srvIn.value = isPublicService(app.cfg.server) ? '' : app.cfg.server;
  const srvState = el('p', { class: 'u-help', id: 'sh-s-server-state', role: 'status', 'aria-live': 'polite' });
  const comm = el('div', { class: 'sh-comm', id: 'sh-comm' });
  const makeSrc = (url: string): Source => app.makeSourceFor(url, 8_000);
  const useServer = (url: string) => {
    if (isPublicService(url)) srvIn.value = '';
    app.cfg = { ...app.cfg, server: url, serverChosen: true };
    app.resetSource();
    app.server = { state: 'ok', message: '' };
    save();
    drawDetectState();
  };
  const check = async (url: string, apply: boolean): Promise<boolean> => {
    const v = validateServerUrl(url);
    clear(srvState);
    if (!v.ok) {
      srvState.append(el('span', { class: 'u-bad' }, v.reason));
      return false;
    }
    srvState.append('Checking…');
    const r = await checkServer(makeSrc(v.url), app.cfg.network);
    clear(srvState);
    if (!r.ok) {
      srvState.append(el('span', { class: 'u-bad' }, r.reason));
      return false;
    }
    srvState.append(el('span', { class: 'u-ok' }, `Connected. This is a ${netLabel(r.network)} server.`));
    if (apply) useServer(v.url);
    return true;
  };
  const noServer = () => {
    app.cfg = { ...app.cfg, server: '', serverChosen: true };
    app.resetSource();
    app.server = { state: 'none', message: '' };
    save();
    clear(srvState);
    srvState.append('No server. You confirm each payment yourself.');
    drawDetectState();
  };
  const srvBtn = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-check', onclick: async () => {
    if (srvIn.value.trim() === '') return noServer();
    await check(srvIn.value, true);
  } }, 'Check and use');
  srvIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') srvBtn.click();
  });
  const commBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-community', onclick: () => {
    renderCommunityRows(comm, communityFor(app.cfg.network), (c) => checkServer(makeSrc(c.url), app.cfg.network), (c) => { srvIn.value = c.url; void check(c.url, true); });
  } }, 'Check community servers');
  // The free public service: main network only, used only after "Use this" (the till marks sales paid from
  // what it reports, so the shop owner chooses it knowingly).
  const freeHost = el('div', { id: 'sh-free' });
  const drawFree = () => {
    clear(freeHost);
    if (demo) return;
    if (app.cfg.network !== 'mainnet') {
      freeHost.append(el('p', { class: 'u-help', id: 'sh-free-none' }, 'There is no free public service for the test network. Add your own server.'));
      return;
    }
    freeHost.append(publicServiceRow({
      id: 'sh-s-free',
      inUse: isPublicService(app.serverUrl()),
      probe: Boolean(app.cfg.address) && !isPublicService(app.serverUrl()),
      check: async () => {
        const r = await checkServer(makeSrc(PUBLIC_SERVICE_URL), app.cfg.network);
        return r.ok ? { ok: true } : r;
      },
      use: () => void check(PUBLIC_SERVICE_URL, true).then(() => drawFree()),
      stop: () => {
        noServer();
        drawFree();
      },
      budget: () => budgetLine(app.publicSource().budget().blockcypher, app.now()),
    }));
  };
  drawFree();
  // One sentence at the top of Payments: what happens now.
  const detectState = el('p', { class: 'sh-detect-state', id: 'sh-s-detect-state', role: 'status', 'aria-live': 'polite' });
  const drawDetectState = () => {
    clear(detectState);
    if (demo) return void detectState.append(el('span', { class: 'u-ok' }, 'Demo: payments are simulated.'));
    const a = app.autoCheck();
    const url = app.serverUrl();
    if (a.on) detectState.append(el('span', { class: 'u-ok' }, isPublicService(url) ? 'On: payments are checked with a free public service, so the screens turn green by themselves.' : 'On: payments are checked with your server, so the screens turn green by themselves.'));
    else detectState.append(el('span', { class: 'u-bad' }, `Automatic checking is off (${a.why}): you confirm each payment yourself with Mark as paid.`));
  };
  drawDetectState();
  const confSel = el('select', { id: 'sh-s-conf' });
  for (const [v, label] of [[0, 'As soon as the payment is seen'], [1, 'After 1 confirmation, about a minute (recommended)'], [3, 'After 3 confirmations, a few minutes']] as const) confSel.append(el('option', { value: String(v), selected: v === app.cfg.confirmations }, label));
  confSel.addEventListener('change', () => set({ confirmations: Number(confSel.value) as 0 | 1 | 3 }));
  const chimeSw = sw('sh-s-chime', 'Chime when paid', 'A short sound on this device when a payment is detected. The screen turns green either way.', app.cfg.chime, (v) => {
    set({ chime: v });
    unlockAudio();
    if (v) (app.deps.chime ?? chime)();
  });
  const toSel = el('select', { id: 'sh-s-timeout' });
  for (const v of SALE_TIMEOUTS) toSel.append(el('option', { value: String(v), selected: v === app.cfg.saleTimeoutMin }, `${v} minutes`));
  toSel.addEventListener('change', () => set({ saleTimeoutMin: Number(toSel.value) as SaleTimeout }));

  /* Exchange rate */
  const rateWrap = el('div', { id: 'sh-s-rate' });
  const rateBlock = () => {
    clear(rateWrap);
    const c = app.cfg.currency;
    if (demo) {
      rateWrap.append(el('p', { class: 'u-help' }, 'The demo uses a fixed rate of 1 DOGE = $0.08.'));
      return;
    }
    if (!isFiat(c)) {
      rateWrap.append(el('p', { class: 'u-help' }, 'DOGE only: no exchange rate is needed.'));
      return;
    }
    const r = app.currentRate();
    const mval = app.cfg.manualRates[c];
    rateWrap.append(...rateControls({
      id: 'sh-s',
      currency: c,
      line: r ? `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(r.priceE8), 8, 2)} · ${r.manual ? 'set by hand' : r.source + (r.time ? ', ' + hhmm(r.time) : '')}` : 'No live rate yet.',
      manualText: mval ? formatScaled(BigInt(mval), 8, 2) : '',
      refresh: async () => {
        const ok = app.feed.canRefresh() ? await app.feed.refresh() : null;
        if (ok) app.deps.store.saveRates(app.feed.all());
        app.afterRate();
        return ok;
      },
      setManual: (p) => {
        const rest = { ...app.cfg.manualRates };
        if (p === null) delete rest[c];
        else rest[c] = p;
        set({ manualRates: rest });
        app.afterRate();
        rateBlock();
      },
      source: 'Live rates come from CoinGecko, at most once a minute. Offline, the last known rate is used.',
    }));
  };
  app.updateSettingsRate = rateBlock;
  rateBlock();

  /* Receipts and look */
  const paperSel = el('select', { id: 'sh-s-paper' }, el('option', { value: '80mm', selected: app.cfg.paper === '80mm' }, '80 mm receipt roll'), el('option', { value: 'a4', selected: app.cfg.paper === 'a4' }, 'A4 or Letter paper'));
  paperSel.addEventListener('change', () => set({ paper: paperSel.value === 'a4' ? 'a4' : '80mm' }));
  const rLine = el('input', { type: 'text', id: 'sh-s-rline', maxlength: '80', autocomplete: 'off', placeholder: '12 High Street · corner.cafe' });
  rLine.value = app.cfg.receiptLine;
  rLine.addEventListener('input', () => set({ receiptLine: rLine.value.trim().slice(0, 80) }));
  const rFoot = el('input', { type: 'text', id: 'sh-s-rfoot', maxlength: '80', autocomplete: 'off', placeholder: DEFAULT_FOOTER });
  rFoot.value = app.cfg.receiptFooter;
  rFoot.addEventListener('input', () => set({ receiptFooter: rFoot.value.trim().slice(0, 80) }));
  const rExp = el('input', { type: 'text', id: 'sh-s-explorer', maxlength: '200', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: DEFAULT_EXPLORER, 'aria-describedby': 'sh-s-explorer-state' });
  rExp.value = app.cfg.explorer;
  const rExpState = el('p', { class: 'u-help', id: 'sh-s-explorer-state', role: 'status', 'aria-live': 'polite' }, 'Receipts show a small QR code to this page. {txid} is replaced by the transaction. Empty: no link.');
  rExp.addEventListener('input', () => {
    const v = rExp.value.trim();
    if (v === '' || validExplorer(v)) {
      set({ explorer: v });
      rExpState.textContent = v === '' ? 'No transaction link or QR code on receipts.' : 'Receipts show a small QR code to this page. {txid} is replaced by the transaction.';
      rExpState.className = 'u-help';
    } else {
      rExpState.textContent = 'Use an https address containing {txid}, such as ' + DEFAULT_EXPLORER;
      rExpState.className = 'u-help u-bad';
    }
  });
  const themeSel = el('select', { id: 'sh-s-theme' });
  for (const [v, label] of [['auto', 'Match this device'], ['light', 'Light'], ['dark', 'Dark (for dim shops)']] as const) themeSel.append(el('option', { value: v, selected: app.cfg.theme === v }, label));
  themeSel.addEventListener('change', () => {
    set({ theme: themeSel.value as Theme });
    app.applyTheme();
  });

  /* Staff PIN */
  const pinHost = el('div', { id: 'sh-s-pin' });
  const drawPin = () => {
    clear(pinHost);
    const has = !!app.cfg.pin;
    pinHost.append(
      el('p', { class: 'u-help', id: 'sh-s-pin-state' }, has ? el('span', { class: 'u-ok' }, 'A PIN protects Settings, deleting sales and refund notes.') : 'No PIN. Anyone with the till can open Settings.'),
      el(
        'div',
        { class: 'u-row' },
        el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-pin-set', onclick: (e) => choosePin(app, e.currentTarget as Element, drawPin) }, has ? 'Change PIN' : 'Set a PIN'),
        has ? el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-pin-off', onclick: () => { set({ pin: null }); app.lock.lock(); drawPin(); } }, 'Remove PIN') : null,
      ),
      el('p', { class: 'u-help' }, 'A convenience lock for staff and customers, not protection against someone with the unlocked device and developer tools. Forgot it? Clear this site\'s data in the browser (back up first).'),
    );
  };
  drawPin();

  /* This device */
  const inst = app.installer.kind();
  const restoreIn = el('input', { type: 'file', id: 'sh-s-restore-file', accept: 'application/json,.json', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
  const dataState = el('p', { class: 'u-help', id: 'sh-s-data-state', role: 'status', 'aria-live': 'polite' });
  restoreIn.addEventListener('change', async () => {
    const f = restoreIn.files?.[0];
    restoreIn.value = '';
    if (!f) return;
    const r = parseBackup(await f.text());
    clear(dataState);
    if (!r.ok) {
      dataState.append(el('span', { class: 'u-bad' }, r.reason));
      return;
    }
    const pin = app.cfg.pin;
    app.cfg = { ...r.data.config, pin };
    app.saveConfig();
    app.saveItems(r.data.items);
    app.setSales(mergeSales(app.sales, r.data.sales));
    app.resetSource();
    app.cart = emptyCart(app.unit());
    dataState.append(el('span', { class: 'u-ok' }, `Restored ${r.data.items.length} items and ${r.data.sales.length} sales${r.skipped ? ` (${r.skipped} unreadable ones skipped)` : ''}.`));
    app.applyTheme();
    app.render();
  });
  const device = group(
    'sh-s-device',
    'This device',
    inst ? el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-install', onclick: (e) => app.install(e.currentTarget as Element) }, 'Install app')) : null,
    el('p', { class: 'u-help' }, app.isStandalone() ? 'Shop is installed on this device.' : inst ? 'Install puts Shop on your home screen. It opens full screen and works without a connection.' : 'To keep Shop on your home screen, use your browser\'s Install or Add to Home Screen.'),
    el('p', { class: 'u-help' }, 'Your settings, items and sales live in this browser on this device, nowhere else. Back them up now and then.'),
    el(
      'div',
      { class: 'u-row' },
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-backup', disabled: demo, onclick: () => {
        app.download(backupFileName(app.now(), app.cfg.shopName), makeBackup({ config: app.cfg, items: app.items, sales: app.sales }, app.now()), 'application/json');
        clear(dataState);
        dataState.append(el('span', { class: 'u-ok' }, 'Backup saved to your downloads.'));
      } }, 'Back up shop data'),
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-restore', disabled: demo, onclick: () => restoreIn.click() }, 'Restore'),
      el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-csvall', disabled: app.allSales().length === 0, onclick: () => exportAllCsv(app) }, 'Export all sales (CSV)'),
      restoreIn,
    ),
    dataState,
    el('p', { class: 'u-help' }, 'Restore adds the backup\'s sales to these and replaces settings and items. The staff PIN is not in backups.'),
    el('p', {}, el('button', { type: 'button', class: 'ap-textbtn', id: 'sh-s-clear', disabled: app.allSales().length === 0, onclick: (e) => askClear(app, e.currentTarget as Element) }, 'Delete all sales…')),
  );

  m.body.append(
    el('nav', { class: 'sh-s-nav', 'aria-label': 'Settings sections' }, ...[['sh-s-shop', 'Shop'], ['sh-s-detect', 'Payments'], ['sh-s-sell', 'Selling'], ['sh-s-receipts', 'Receipts'], ['sh-s-lockgroup', 'PIN'], ['sh-s-device', 'Data']].map(([id, t]) => el('a', { href: '#' + id, class: 'sh-s-jump', onclick: (e) => { e.preventDefault(); document.getElementById(id as string)?.scrollIntoView({ block: 'start' }); } }, t as string))),
    group('sh-s-shop', 'Shop', el('label', { for: 'sh-s-name' }, 'Shop name'), nameIn, el('label', { for: 'sh-s-cur' }, 'Prices in'), curSel, el('label', { for: 'sh-s-addr' }, 'Your Dogecoin address'), addrIn, addrState),
    group(
      'sh-s-detect',
      'Payments',
      detectState,
      freeHost,
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-conf' }, 'The screen turns green')), el('small', {}, 'Recommended: after 1 confirmation. Until then the customer sees "Payment seen, confirming…".')), confSel),
      el(
        'details',
        { class: 'sh-s-more', id: 'sh-s-conf-why' },
        el('summary', {}, 'Why 1 confirmation?'),
        el('p', { class: 'u-help' }, 'A payment is "seen" a few seconds after the customer sends it, but until a block includes it the sender can still replace it with another transaction, so "seen" can turn out not to be paid. Dogecoin makes a block about every minute, and one block makes that very hard: a short wait that suits a counter. For a few dollars "As soon as seen" is faster with a small risk; for large amounts choose 3 confirmations. Mark as paid always works if you have checked your wallet yourself.'),
      ),
      chimeSw,
      el(
        'details',
        { class: 'sh-s-more', id: 'sh-s-ownserver' },
        el('summary', {}, 'Use your own server'),
        el('p', { class: 'u-help' }, 'An Esplora-style server of your own replaces the free service (needed for the test network).'),
        el('label', { for: 'sh-s-server' }, 'Server address'),
        el('div', { class: 'u-row ap-nowrap' }, srvIn, srvBtn),
        srvState,
        el('div', { class: 'u-row' }, commBtn),
        comm,
        el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-timeout' }, 'A sale waits')), el('small', {}, 'Then it shows Expired and checking stops. Check now and Mark as paid still work.')), toSel),
        el('p', { class: 'u-help' }, 'The till checks as a sale starts, every 15 seconds for 2 minutes, then every 30 seconds. With the free service it uses at most 80 of its 100 requests an hour and 800 a day, slowing to once a minute when busy. Each sale adds a few koinu to its amount so two sales can be told apart.'),
      ),
    ),
    group(
      'sh-s-sell',
      'Selling',
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, 'Items'), itemsLine), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-items', onclick: () => openItems(app, () => drawItemsLine()) }, 'Edit items')),
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-tax' }, 'Sales tax (%)')), taxState), el('div', { class: 'sh-taxrow' }, taxIn, taxMode)),
      sw('sh-s-tips', 'Ask for a tip', 'The customer screen offers no tip, 10%, 15%, 20% or another amount before the QR code.', app.cfg.tips, (v) => set({ tips: v })),
    ),
    group(
      'sh-s-receipts',
      'Receipts',
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-paper' }, 'Receipt paper')), el('small', {}, 'Receipts and the day summary print to fit it.')), paperSel),
      el('label', { for: 'sh-s-rline' }, 'Line under the shop name ', el('span', { class: 'sh-opt' }, 'optional')),
      rLine,
      el('label', { for: 'sh-s-rfoot' }, 'Last line'),
      rFoot,
      el('label', { for: 'sh-s-explorer' }, 'Transaction link'),
      rExp,
      rExpState,
    ),
    group('sh-s-rategroup', 'Exchange rate', rateWrap),
    group('sh-s-look', 'Appearance', el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-theme' }, 'Theme')), el('small', {}, 'Dark is easier on the eyes in a dim shop.')), themeSel)),
    group('sh-s-lockgroup', 'Staff PIN', pinHost),
    device,
    group('sh-s-signgroup', 'Counter sign', el('p', { class: 'u-help' }, 'A printable A5 sign with your shop name and a QR code for your address.'), el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-print', disabled: !app.cfg.address, onclick: () => printSign(app) }, 'Print counter sign'))),
    group('sh-s-other', 'Not at a counter?', el('p', { class: 'u-help' }, 'To ask one person for money, ', el('a', { class: 'ap-textbtn', href: '../../link/' }, 'make a payment link'), '.')),
  );
  m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-done', onclick: () => m.close() }, 'Done'));
  m.dialog.addEventListener('close', () => {
    app.updateSettingsRate = undefined;
    if (app.view !== 'setup') {
      app.render();
      document.getElementById('sh-settings-btn')?.focus({ preventScroll: true });
    }
  }, { once: true });
  m.open(opener);
  if (focusId) window.setTimeout(() => document.getElementById(focusId)?.scrollIntoView({ block: 'start' }), 30);
}

/** The quick items editor: name, price and colour, up to 24, in the till's currency. */
export function openItems(app: ShopApp, after?: () => void): void {
  const m = app.modals.items;
  const cur = app.cfg.currency;
  let list: QuickItem[] = app.items.map((i) => ({ ...i }));
  const msg = el('p', { class: 'u-help', id: 'sh-i-msg', role: 'status', 'aria-live': 'polite' });
  const rows = el('ol', { class: 'sh-ilist', id: 'sh-ilist' });
  const commit = () => {
    app.saveItems(list.filter((i) => i.name && BigInt(i.price) > 0n));
    if (app.view === 'till') app.renderPad();
    after?.();
  };
  const draw = (focusIdx?: number, focusField = 'name') => {
    clear(rows);
    list.forEach((it, i) => {
      const name = el('input', { type: 'text', class: 'sh-i-name', maxlength: '40', autocomplete: 'off', value: it.name, 'aria-label': `Item ${i + 1} name`, id: `sh-i-name-${i}` });
      const price = el('input', { type: 'text', inputmode: 'decimal', class: 'sh-i-price', autocomplete: 'off', 'aria-label': `Item ${i + 1} price in ${cur}`, id: `sh-i-price-${i}`, value: formatScaled(BigInt(it.price), decimalsOf(it.currency), 2) });
      const colour = el('select', { class: 'sh-i-colour', 'aria-label': `Item ${i + 1} colour` });
      for (const c of ITEM_COLOURS) colour.append(el('option', { value: c, selected: c === it.colour }, COLOUR_NAME[c]));
      const other = it.currency !== cur;
      name.addEventListener('input', () => {
        it.name = cleanName(name.value);
        commit();
      });
      price.addEventListener('input', () => {
        const v = parsePrice(price.value, cur);
        price.setAttribute('aria-invalid', String(v === null));
        if (v === null) {
          msg.textContent = `Item ${i + 1}: enter a price such as 3.50.`;
          return;
        }
        msg.textContent = '';
        it.price = v.toString();
        it.currency = cur;
        commit();
      });
      colour.addEventListener('change', () => {
        it.colour = colour.value as ItemColour;
        row.className = 'sh-irow' + (it.colour ? ' c-' + it.colour : '');
        commit();
      });
      const move = (d: number) => {
        const j = i + d;
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j] as QuickItem, list[i] as QuickItem];
        commit();
        draw(j, d < 0 ? 'up' : 'down');
      };
      const row = el(
        'li',
        { class: 'sh-irow' + (it.colour ? ' c-' + it.colour : '') },
        el('span', { class: 'sh-i-sw', 'aria-hidden': 'true' }),
        name,
        el('span', { class: 'sh-i-pricewrap' }, isFiat(cur) ? el('span', { class: 'sh-i-sym', 'aria-hidden': 'true' }, CURRENCY_SYMBOL[cur]) : null, price),
        colour,
        el(
          'span',
          { class: 'sh-i-tools' },
          el('button', { type: 'button', class: 'sh-i-btn', 'data-f': 'up', 'aria-label': `Move ${it.name || 'item'} up`, disabled: i === 0, onclick: () => move(-1) }, '↑'),
          el('button', { type: 'button', class: 'sh-i-btn', 'data-f': 'down', 'aria-label': `Move ${it.name || 'item'} down`, disabled: i === list.length - 1, onclick: () => move(1) }, '↓'),
          el('button', { type: 'button', class: 'sh-i-btn is-del', 'aria-label': `Delete ${it.name || 'item'}`, onclick: () => { list = list.filter((x) => x !== it); commit(); draw(Math.min(i, list.length - 1)); } }, '×'),
        ),
        other ? el('small', { class: 'sh-i-other' }, `Priced in ${it.currency}. Type a price to switch it to ${cur}.`) : null,
      );
      rows.append(row);
      if (focusIdx === i) window.setTimeout(() => ((focusField === 'name' ? name : (row.querySelector(`[data-f="${focusField}"]`) as HTMLElement | null) ?? name) as HTMLElement).focus(), 0);
    });
    addBtn.disabled = list.length >= MAX_ITEMS;
    count.textContent = `${list.length} of ${MAX_ITEMS}`;
  };
  const count = el('span', { class: 'u-help', id: 'sh-i-count' });
  const addBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-i-add', onclick: () => {
    if (list.length >= MAX_ITEMS) return;
    list.push({ id: newKey('i'), name: '', price: (isFiat(cur) ? 100n : 100_000_000n).toString(), currency: cur, colour: '' });
    draw(list.length - 1);
    msg.textContent = 'New item: type its name and price.';
  } }, '+ Add item');
  clear(m.body);
  clear(m.foot);
  m.body.append(el('p', { class: 'u-help' }, `Prices in ${CURRENCY_LABEL[cur]}. Items show on the till under Items; tap one to add it to the sale.`), rows, el('div', { class: 'u-row' }, addBtn, count), msg);
  m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-i-done', onclick: () => m.close() }, 'Done'));
  draw();
  m.dialog.addEventListener('close', () => {
    list = list.filter((i) => i.name);
    commit();
    if (app.view === 'till') app.updateTill();
  }, { once: true });
  m.open(document.activeElement);
}

/** Settings (one dialog, grouped) and the quick items editor. */
import type { ShopApp } from './app.js';
import { hhmm } from './app.js';
import { addressNetwork, AUTO_NEW, BUFFER_BP, DEFAULT_EXPLORER, DEFAULT_FOOTER, formatTaxPercent, parseTaxPercent, SALE_TIMEOUTS, STOCK_LOW, validExplorer, type StockLow, type AutoNew, type Buffer, type Config, type SaleTimeout, type Theme } from './config.js';
import { chime, unlockAudio } from './sound.js';
import { checkServer, type Source } from './detect.js';
import { clear, el } from './dom.js';
import { CURRENCY_LABEL, CURRENCY_SYMBOL, FIAT_CURRENCIES, formatScaled, isFiat, type Currency } from './money.js';
import { looksSecret } from './secrets.js';
import { communityFor, netLabel, validateServerUrl } from './servers.js';
import { publicServiceRow, renderCommunityRows } from '../shared/server-ui.js';
import { budgetLine, isPublicService, PUBLIC_SERVICE_URL } from '../shared/public-service.js';
import { rateControls } from '../shared/rate-ui.js';
import { emptyCart } from './cart.js';
import { choosePin } from './ui-pin.js';
import { printSign } from './ui-print.js';
import { openCatalogue } from './ui-catalogue.js';
import { dataSection } from './ui-data.js';
import { staffSection } from './ui-staff.js';
import { getLocale, LOCALE_KEY, LOCALES, setLocale } from './i18n.js';
import { t } from './i18n.js';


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
    if (shop) shop.textContent = app.cfg.shopName || t('till.shop');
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
  if (app.cfg.address) addrState.append(el('span', { class: 'u-ok' }, t('till.validAddressOnThe', { netLabel: netLabel(app.cfg.network) })));
  addrIn.addEventListener('input', () => {
    const v = addrIn.value.trim();
    clear(addrState);
    if (looksSecret(v)) {
      addrIn.value = '';
      addrState.append(el('span', { class: 'u-bad' }, t('settings.thatLooksLikeA')));
      return;
    }
    const net = addressNetwork(v);
    if (!net) {
      if (v) addrState.append(el('span', { class: 'u-bad' }, t('settings.notAValidDogecoin')));
      return;
    }
    const changedNet = net !== app.cfg.network;
    set({ address: v, network: net });
    addrState.append(el('span', { class: 'u-ok' }, t('till.validAddressOnThe', { netLabel: netLabel(net) })));
    if (changedNet) {
      app.resetSource();
      app.server = { state: 'none', message: '' };
      if (app.cfg.server) addrState.append(el('br'), t('settings.checkTheServerAgain', { netLabel: netLabel(net) }));
    }
    drawFree();
    drawDetectState();
  });

  /* Quick items */
  const itemsLine = el('p', { class: 'u-help', id: 'sh-s-itemsline' });
  const drawItemsLine = () => {
    const n = app.items.length;
    itemsLine.textContent = n ? t('cat.itemsInCategories', { n, c: app.categories.length }) : t('settings.noQuickItemsYet');
  };
  drawItemsLine();

  /* Tax and tips */
  const taxIn = el('input', { type: 'text', inputmode: 'decimal', id: 'sh-s-tax', autocomplete: 'off', placeholder: t('settings.none'), 'aria-describedby': 'sh-s-tax-state', class: 'sh-short' });
  taxIn.value = app.cfg.taxBp ? formatTaxPercent(app.cfg.taxBp) : '';
  const taxState = el('p', { class: 'u-help', id: 'sh-s-tax-state', role: 'status', 'aria-live': 'polite' });
  const taxMode = el('select', { id: 'sh-s-taxmode', 'aria-label': t('settings.howTaxIsShown') }, el('option', { value: 'added', selected: !app.cfg.taxIncluded }, t('settings.addedAtCheckout')), el('option', { value: 'included', selected: app.cfg.taxIncluded }, t('settings.includedInPrices')));
  const drawTax = () => {
    taxState.textContent = app.cfg.taxBp ? t(app.cfg.taxIncluded ? 'settings.taxIncludedLine' : 'settings.taxAddedLine', { amount: formatTaxPercent(app.cfg.taxBp) }) : t('settings.noTaxLineLeave');
  };
  taxIn.addEventListener('input', () => {
    const tv = taxIn.value.trim();
    if (tv === '' || tv === '0') {
      set({ taxBp: 0 });
      drawTax();
      return;
    }
    const bp = parseTaxPercent(tv);
    if (bp === null) {
      taxState.textContent = t('settings.enterARateFrom');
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
    srvState.append(t('till.checking'));
    const r = await checkServer(makeSrc(v.url), app.cfg.network);
    clear(srvState);
    if (!r.ok) {
      srvState.append(el('span', { class: 'u-bad' }, r.reason));
      return false;
    }
    srvState.append(el('span', { class: 'u-ok' }, t('settings.connectedThisIsA', { netLabel: netLabel(r.network) })));
    if (apply) useServer(v.url);
    return true;
  };
  const noServer = () => {
    app.cfg = { ...app.cfg, server: '', serverChosen: true };
    app.resetSource();
    app.server = { state: 'none', message: '' };
    save();
    clear(srvState);
    srvState.append(t('settings.noServerYouConfirm'));
    drawDetectState();
  };
  const srvBtn = el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-check', onclick: async () => {
    if (srvIn.value.trim() === '') return noServer();
    await check(srvIn.value, true);
  } }, t('settings.checkAndUse'));
  srvIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') srvBtn.click();
  });
  const commBtn = el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-community', onclick: () => {
    renderCommunityRows(comm, communityFor(app.cfg.network), (c) => checkServer(makeSrc(c.url), app.cfg.network), (c) => { srvIn.value = c.url; void check(c.url, true); });
  } }, t('settings.checkCommunityServers'));
  // The free public service: main network only, used only after "Use this" (the till marks sales paid from
  // what it reports, so the shop owner chooses it knowingly).
  const freeHost = el('div', { id: 'sh-free' });
  const drawFree = () => {
    clear(freeHost);
    if (demo) return;
    if (app.cfg.network !== 'mainnet') {
      freeHost.append(el('p', { class: 'u-help', id: 'sh-free-none' }, t('settings.thereIsNoFree')));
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
    if (demo) return void detectState.append(el('span', { class: 'u-ok' }, t('till.demoPaymentsAreSimulated')));
    const a = app.autoCheck();
    const url = app.serverUrl();
    if (a.on) detectState.append(el('span', { class: 'u-ok' }, isPublicService(url) ? t('settings.onPaymentsAreChecked2') : t('settings.onPaymentsAreChecked')));
    else detectState.append(el('span', { class: 'sh-calm' }, t('settings.automaticCheckingIsOff', { why: a.why })));
  };
  drawDetectState();
  const confSel = el('select', { id: 'sh-s-conf' });
  for (const [v, label] of [[0, t('settings.whenSeen')], [1, '1 confirmation'], [3, '3 confirmations']] as const) confSel.append(el('option', { value: String(v), selected: v === app.cfg.confirmations }, label));
  confSel.addEventListener('change', () => set({ confirmations: Number(confSel.value) as 0 | 1 | 3 }));
  const chimeSw = sw('sh-s-chime', t('settings.chimeWhenPaid'), t('settings.aShortSoundOn'), app.cfg.chime, (v) => {
    set({ chime: v });
    unlockAudio();
    if (v) (app.deps.chime ?? chime)();
  });
  const autoSel = el('select', { id: 'sh-s-autonew' });
  for (const v of AUTO_NEW) autoSel.append(el('option', { value: String(v), selected: v === app.cfg.autoNewSec }, v ? t('settings.afterSeconds', { v }) : t('settings.whenITapNew')));
  autoSel.addEventListener('change', () => set({ autoNewSec: Number(autoSel.value) as AutoNew }));
  const toSel = el('select', { id: 'sh-s-timeout' });
  for (const v of SALE_TIMEOUTS) toSel.append(el('option', { value: String(v), selected: v === app.cfg.saleTimeoutMin }, t('settings.minutes', { v })));
  toSel.addEventListener('change', () => set({ saleTimeoutMin: Number(toSel.value) as SaleTimeout }));

  /* Exchange rate */
  const rateWrap = el('div', { id: 'sh-s-rate' });
  const rateBlock = () => {
    clear(rateWrap);
    const c = app.cfg.currency;
    if (demo) {
      rateWrap.append(el('p', { class: 'u-help' }, t('settings.theDemoUsesA')));
      return;
    }
    if (!isFiat(c)) {
      rateWrap.append(el('p', { class: 'u-help' }, t('settings.dogeOnlyNoExchange')));
      return;
    }
    const r = app.currentRate();
    const mval = app.cfg.manualRates[c];
    rateWrap.append(...rateControls({
      id: 'sh-s',
      currency: c,
      line: r ? `1 DOGE = ${CURRENCY_SYMBOL[c]}${formatScaled(BigInt(r.priceE8), 8, 2)} · ${r.manual ? t('settings.setByHand') : r.source + (r.time ? ', ' + hhmm(r.time) : '')}` : t('settings.noLiveRateYet'),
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
      source: t('settings.liveRatesComeFrom'),
    }));
  };
  app.updateSettingsRate = rateBlock;
  rateBlock();
  const bufSel = el('select', { id: 'sh-s-buffer' });
  for (const v of BUFFER_BP) bufSel.append(el('option', { value: String(v), selected: v === app.cfg.bufferBp }, v ? `+${v / 100}%` : t('settings.off')));
  bufSel.addEventListener('change', () => {
    set({ bufferBp: Number(bufSel.value) as Buffer });
    app.afterRate();
  });
  const bufRow = el('div', { class: 'u-set', id: 'sh-s-bufrow' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-buffer' }, t('settings.priceBuffer'))), el('small', {}, t('settings.offByDefaultAdds'))), bufSel);

  /* Receipts and look */
  const paperSel = el('select', { id: 'sh-s-paper' }, el('option', { value: '80mm', selected: app.cfg.paper === '80mm' }, t('settings.80MmReceiptRoll')), el('option', { value: 'a4', selected: app.cfg.paper === 'a4' }, t('settings.a4OrLetterPaper')));
  paperSel.addEventListener('change', () => set({ paper: paperSel.value === 'a4' ? 'a4' : '80mm' }));
  const rLine = el('input', { type: 'text', id: 'sh-s-rline', maxlength: '80', autocomplete: 'off', placeholder: t('settings.12HighStreetCorner') });
  rLine.value = app.cfg.receiptLine;
  rLine.addEventListener('input', () => set({ receiptLine: rLine.value.trim().slice(0, 80) }));
  const rFoot = el('input', { type: 'text', id: 'sh-s-rfoot', maxlength: '80', autocomplete: 'off', placeholder: DEFAULT_FOOTER });
  rFoot.value = app.cfg.receiptFooter;
  rFoot.addEventListener('input', () => set({ receiptFooter: rFoot.value.trim().slice(0, 80) }));
  const rExp = el('input', { type: 'text', id: 'sh-s-explorer', maxlength: '200', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: DEFAULT_EXPLORER, 'aria-describedby': 'sh-s-explorer-state' });
  rExp.value = app.cfg.explorer;
  const rExpState = el('p', { class: 'u-help', id: 'sh-s-explorer-state', role: 'status', 'aria-live': 'polite' }, t('settings.receiptsShowASmall2'));
  rExp.addEventListener('input', () => {
    const v = rExp.value.trim();
    if (v === '' || validExplorer(v)) {
      set({ explorer: v });
      rExpState.textContent = v === '' ? t('settings.noTransactionLinkOr') : t('settings.receiptsShowASmall');
      rExpState.className = 'u-help';
    } else {
      rExpState.textContent = t('settings.useAnHttpsAddress') + DEFAULT_EXPLORER;
      rExpState.className = 'u-help u-bad';
    }
  });
  const themeSel = el('select', { id: 'sh-s-theme' });
  for (const [v, label] of [['auto', t('settings.matchThisDevice')], ['light', t('settings.light')], ['dark', t('settings.darkForDimShops')]] as const) themeSel.append(el('option', { value: v, selected: app.cfg.theme === v }, label));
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
      el('p', { class: 'u-help', id: 'sh-s-pin-state' }, has ? el('span', { class: 'u-ok' }, t('settings.aPinProtectsSettings')) : t('settings.noPinAnyoneWith')),
      el(
        'div',
        { class: 'u-row' },
        el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-pin-set', onclick: (e) => choosePin(app, e.currentTarget as Element, drawPin) }, has ? t('settings.changePin') : t('settings.setAPin')),
        has ? el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-pin-off', onclick: () => { set({ pin: null }); app.lock.lock(); drawPin(); } }, t('settings.removePin')) : null,
      ),
      el('p', { class: 'u-help' }, t('settings.aConvenienceLockFor')),
    );
  };
  drawPin();

  /* This device and its data */
  const inst = app.installer.kind();
  const device = group(
    'sh-s-device',
    t('data.title'),
    inst ? el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-install', onclick: (e) => app.install(e.currentTarget as Element) }, t('install.installApp'))) : null,
    el('p', { class: 'u-help' }, app.isStandalone() ? t('settings.shopIsInstalledOn') : inst ? t('settings.installPutsShopOn') : t('settings.toKeepShopOn')),
    dataSection(app, (p) => set(p)),
  );
  /* Language */
  const langSel = el('select', { id: 'sh-s-lang' }, ...Object.entries(LOCALES).map(([code, l]) => el('option', { value: code, selected: code === getLocale() }, l.name)));
  langSel.addEventListener('change', () => {
    try {
      localStorage.setItem(LOCALE_KEY, langSel.value);
    } catch {
      /* blocked */
    }
    setLocale(langSel.value);
    app.render();
  });

  /* 0.7: logo, tax number, left-handed, vibrate, customer display, Advanced */
  const logoHost = el('div', { class: 'sh-s-logo', id: 'sh-s-logo' });
  const logoFile = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml', id: 'sh-s-logofile', class: 'ap-offscreen', tabindex: '-1', 'aria-hidden': 'true' });
  const drawLogo = (msg = '') => {
    clear(logoHost);
    logoHost.append(
      app.logo ? el('img', { class: 'sh-s-logoimg', src: app.logo, alt: t('settings.logoAlt') }) : el('span', { class: 'sh-s-logonone', 'aria-hidden': 'true' }, '+'),
      el(
        'div',
        { class: 'sh-s-logot' },
        el('b', {}, t('settings.logo'), el('span', { class: 'sh-opt' }, t('till.optional'))),
        el('small', {}, msg || t('settings.logoHelp')),
        el('span', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-logo-pick', onclick: () => logoFile.click() }, app.logo ? t('settings.logoChange') : t('settings.logoPick')), app.logo ? el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-logo-x', onclick: () => { app.logo = ''; app.deps.store.saveLogo(''); drawLogo(); app.postDisplay(); } }, t('settings.logoRemove')) : null),
      ),
    );
  };
  logoFile.addEventListener('change', () => {
    const f = logoFile.files?.[0];
    logoFile.value = '';
    if (!f) return;
    void shrinkImage(f, 256).then((url) => {
      if (!url || !app.deps.store.saveLogo(url)) return drawLogo(t('settings.logoBad'));
      app.logo = url;
      drawLogo();
      app.postDisplay();
    });
  });
  drawLogo();
  const taxNo = el('input', { type: 'text', id: 'sh-s-taxno', maxlength: '40', autocomplete: 'off', placeholder: t('settings.taxNumberPh') });
  taxNo.value = app.cfg.taxNumber;
  taxNo.addEventListener('input', () => set({ taxNumber: taxNo.value.trim().slice(0, 40) }));
  const buzzSw = sw('sh-s-buzz', t('settings.buzzWhenPaid'), t('settings.buzzHelp'), app.cfg.buzz, (v) => set({ buzz: v }));
  const leftSw = sw('sh-s-left', t('settings.leftHand'), t('settings.leftHandHelp'), app.cfg.leftHand, (v) => { set({ leftHand: v }); app.applyTheme(); });
  const lowSel = el('select', { id: 'sh-s-stocklow' }, ...STOCK_LOW.map((n) => el('option', { value: String(n), selected: app.cfg.stockLow === n }, t('settings.stockLowN', { n }))));
  lowSel.addEventListener('change', () => {
    set({ stockLow: Number(lowSel.value) as StockLow });
    app.afterItems();
  });
  const stockMore = el('div', { class: 'sh-s-sub', id: 'sh-s-stockmore', hidden: !app.cfg.stock },
    el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-stocklow' }, t('settings.stockLow'))), el('small', {}, t('settings.stockLowHelp'))), lowSel),
    sw('sh-s-oversell', t('settings.oversell'), t('settings.oversellHelp'), app.cfg.oversell, (v) => { set({ oversell: v }); app.afterItems(); }),
  );
  const displayRow = el('div', { class: 'u-set', id: 'sh-s-displayrow' }, el('div', {}, el('b', {}, t('settings.customerDisplay')), el('small', {}, t('settings.customerDisplayHelp'))), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-display', disabled: demo || typeof BroadcastChannel === 'undefined', onclick: () => app.openDisplay() }, t('settings.customerDisplayOpen')));
  const adv = el('details', { class: 'sh-s-adv', id: 'sh-s-adv' }) as HTMLDetailsElement;
  adv.open = !!app.deps.store.loadUi().advanced;
  adv.addEventListener('toggle', () => app.deps.store.patchUi({ advanced: adv.open }));

  m.body.append(
    el('nav', { class: 'sh-s-nav', 'aria-label': t('settings.settingsSections') }, ...[['sh-s-shop', t('till.shop')], ['sh-s-detect', t('settings.payments')], ['sh-s-sell', t('settings.selling')], ['sh-s-receipts', t('settings.receipts')], ['sh-s-lockgroup', 'PIN'], ['sh-s-staffgroup', t('staff.staff')], ['sh-s-device', t('settings.data')]].map(([id, tv]) => el('a', { href: '#' + id, class: 'sh-s-jump', onclick: (e) => { e.preventDefault(); jumpTo(id as string); } }, tv as string))),
    group('sh-s-shop', t('till.shop'), el('label', { for: 'sh-s-name' }, t('settings.shopName')), nameIn, logoHost, logoFile, el('label', { for: 'sh-s-cur' }, t('till.pricesIn')), curSel, el('label', { for: 'sh-s-addr' }, t('till.yourDogecoinAddress')), addrIn, addrState),
    group(
      'sh-s-detect',
      t('settings.payments'),
      detectState,
      demo || !app.usesFree() ? null : el('p', { class: 'u-help', id: 'sh-s-capacity' }, t('settings.capacity')),
      chimeSw,
      buzzSw,
    ),
    group(
      'sh-s-sell',
      t('settings.selling'),
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, t('till.items3')), itemsLine), el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-items', onclick: () => { m.close(); openCatalogue(app, null); } }, t('cat.openCatalogue'))),
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-tax' }, t('settings.salesTax'))), taxState), el('div', { class: 'sh-taxrow' }, taxIn, taxMode)),
      sw('sh-s-tips', t('settings.askForATip'), t('settings.theCustomerScreenOffers'), app.cfg.tips, (v) => set({ tips: v })),
      // 0.8: off until wanted.
      demo ? null : sw('sh-s-tabs', t('settings.tabs'), t('settings.tabsHelp'), app.cfg.tabs, (v) => { set({ tabs: v }); app.refreshChrome(); if (app.view === 'till') app.renderSide(); }),
      demo ? null : sw('sh-s-stock', t('settings.stock'), t('settings.stockHelp'), app.cfg.stock, (v) => { set({ stock: v }); stockMore.hidden = !v; app.afterItems(); }),
      demo ? null : stockMore,
      displayRow,
    ),
    group(
      'sh-s-receipts',
      t('settings.receipts'),
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-paper' }, t('settings.receiptPaper'))), el('small', {}, t('settings.receiptsAndTheDay'))), paperSel),
      el('label', { for: 'sh-s-rline' }, t('settings.lineUnderTheShop'), el('span', { class: 'sh-opt' }, t('till.optional'))),
      rLine,
      el('label', { for: 'sh-s-taxno' }, t('settings.taxNumber'), el('span', { class: 'sh-opt' }, t('till.optional'))),
      taxNo,
      el('label', { for: 'sh-s-rfoot' }, t('settings.lastLine')),
      rFoot,
    ),
    group(
      'sh-s-look',
      t('settings.appearance'),
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-theme' }, t('settings.theme'))), el('small', {}, t('settings.darkIsEasierOn'))), themeSel),
      sw('sh-s-big', t('settings.largerText'), t('settings.biggerWordsAndNumbers'), app.cfg.bigText, (v) => { set({ bigText: v }); app.applyTheme(); }),
      sw('sh-s-contrast', t('settings.highContrast'), t('settings.darkerTextAndStronger'), app.cfg.contrast, (v) => { set({ contrast: v }); app.applyTheme(); }),
      leftSw,
    ),
    group('sh-s-lockgroup', t('till.staffPin'), pinHost),
    ...(demo ? [] : [group('sh-s-staffgroup', t('staff.staffTitle'), staffSection(app, (st) => set({ staff: st })))]),
    device,
    group('sh-s-signgroup', t('settings.counterSign'), el('p', { class: 'u-help' }, t('settings.aPrintableA5Sign')), el('div', { class: 'u-row' }, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-print', disabled: !app.cfg.address, onclick: () => printSign(app) }, t('settings.printCounterSign')))),
    adv,
  );
  // Advanced: everything a shop rarely changes, in one place, closed by default.
  adv.append(
    el('summary', { class: 'sh-s-advsum' }, el('b', {}, t('settings.advanced')), el('small', {}, t('settings.advancedHelp'))),
    group(
      'sh-s-checking',
      t('settings.paymentChecking'),
      freeHost,
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-conf' }, t('settings.theScreenTurnsGreen'))), el('small', {}, t('settings.recommendedAfter1Confirmation'))), confSel),
      el(
        'details',
        { class: 'sh-s-more', id: 'sh-s-conf-why' },
        el('summary', {}, t('settings.why1Confirmation')),
        el('p', { class: 'u-help' }, t('settings.aPaymentIsSeen')),
      ),
      el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-autonew' }, t('settings.nextSaleStarts'))), el('small', {}, t('settings.afterPaidTheTill'))), autoSel),
      el(
        'details',
        { class: 'sh-s-more', id: 'sh-s-ownserver' },
        el('summary', {}, t('settings.useYourOwnServer')),
        el('p', { class: 'u-help' }, t('settings.anEsploraStyleServer')),
        el('label', { for: 'sh-s-server' }, t('settings.serverAddress')),
        el('div', { class: 'u-row ap-nowrap' }, srvIn, srvBtn),
        srvState,
        el('div', { class: 'u-row' }, commBtn),
        comm,
        el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-timeout' }, t('settings.aSaleWaits'))), el('small', {}, t('settings.thenItShowsExpired'))), toSel),
        el('p', { class: 'u-help' }, t('settings.theTillChecksAs')),
      ),
    ),
    group('sh-s-rategroup', t('settings.exchangeRate'), rateWrap, demo || !isFiat(app.cfg.currency) ? null : bufRow),
    group('sh-s-receiptsadv', t('settings.receipts'), el('label', { for: 'sh-s-explorer' }, t('settings.transactionLink')), rExp, rExpState),
    group('sh-s-langgroup', t('settings.language'), el('div', { class: 'u-set' }, el('div', {}, el('b', {}, el('label', { for: 'sh-s-lang' }, t('settings.language'))), el('small', {}, t('settings.languageHelp'))), langSel)),
    group('sh-s-other', t('settings.notAtACounter'), el('p', { class: 'u-help' }, t('settings.toAskOnePerson'), el('a', { class: 'ap-textbtn', href: '../../link/' }, t('settings.makeAPaymentLink')), '.')),
  );
  /** Scrolls the settings body (only it: the dialog's title and close button stay put) so a section starts just under the section bar. */
  const jumpTo = (id: string) => {
    const tv = document.getElementById(id);
    if (!tv) return;
    for (let d = tv.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
    const body = m.body;
    const nav = body.querySelector<HTMLElement>('.sh-s-nav');
    const top = tv.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - (nav ? nav.offsetHeight : 0) - 4;
    if (typeof body.scrollTo === 'function') body.scrollTo({ top: Math.max(0, top) });
    else body.scrollTop = Math.max(0, top);
    m.dialog.scrollTop = 0;
  };
  m.foot.append(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-s-done', onclick: () => m.close() }, t('till.done')));
  m.dialog.addEventListener('close', () => {
    app.updateSettingsRate = undefined;
    if (app.view !== 'setup') {
      app.render();
      document.getElementById('sh-settings-btn')?.focus({ preventScroll: true });
    }
  }, { once: true });
  m.open(opener);
  if (focusId) window.setTimeout(() => jumpTo(focusId), 30);
}

/**
 * A picked image made into a small logo: drawn at most `max` px on its longer side and saved as PNG (or JPEG
 * when the PNG would be large). '' when the file is not an image the browser can read.
 */
export function shrinkImage(file: Blob, max: number): Promise<string> {
  return new Promise((resolve) => {
    if (file.size > 15 * 1024 * 1024) return resolve('');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const k = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
        const w = Math.max(1, Math.round((img.naturalWidth || max) * k));
        const h = Math.max(1, Math.round((img.naturalHeight || max) * k));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        if (!g) return resolve('');
        g.drawImage(img, 0, 0, w, h);
        let out = c.toDataURL('image/png');
        if (out.length > 90_000) out = c.toDataURL('image/jpeg', 0.86);
        resolve(out.startsWith('data:image/') ? out : '');
      } catch {
        resolve('');
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });
}

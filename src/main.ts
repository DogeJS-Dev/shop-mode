import { ShopApp } from './app.js';
import { openLink } from './links.js';
import { browserStorage, Store } from './store.js';
import { IdbDb } from './db.js';
import { isStandalone, registerWorker } from './pwa.js';
import { el } from './dom.js';
import { t } from './i18n.js';
import { bootDisplay, isDisplayUrl } from './display.js';

const THEME_COLOR = { light: '#FFFBEF', dark: '#17120A' } as const;

async function openStore(): Promise<Store> {
  const ls = browserStorage();
  let db: IdbDb | null = null;
  try {
    if (typeof indexedDB !== 'undefined') db = await IdbDb.open(indexedDB);
  } catch {
    db = null;
  }
  return Store.open(ls, db, Date.now());
}

async function boot(): Promise<void> {
  const root = document.getElementById('shop-app');
  if (!root) return;
  // 0.7: the customer display window (a second screen of this computer) shows what the till sends, nothing else.
  if (isDisplayUrl(location.search)) {
    root.textContent = '';
    bootDisplay(root);
    return;
  }
  const store = await openStore();
  const html = document.documentElement;
  html.classList.toggle('is-standalone', isStandalone());
  root.textContent = '';
  const printRoot = document.getElementById('sh-print') ?? undefined;
  const app = new ShopApp({
    root,
    store,
    fetchFn: (url, init) => fetch(url, { ...init, cache: 'no-store', credentials: 'omit' }),
    ...(printRoot ? { printRoot } : {}),
    onTheme: (tv) => {
      html.dataset.theme = tv;
      html.style.colorScheme = tv;
      for (const m of Array.from(document.querySelectorAll('meta[name="theme-color"]'))) m.setAttribute('content', THEME_COLOR[tv]);
    },
  });
  openLink(app, location, history);
  store.onProblem = () => app.updateNotices();
  // A new version never interrupts a sale: it is applied at the next idle moment (or now, with Reload).
  registerWorker((apply) => {
    app.updateReady = apply;
    if (document.getElementById('sh-update')) return;
    const bar = el('div', { class: 'sh-update', id: 'sh-update', role: 'status' }, el('span', {}, t('app.updateIdle')), el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-update-go', onclick: () => apply() }, t('app.reload')));
    app.app.prepend(bar);
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', () => {
    html.classList.toggle('is-standalone', isStandalone());
    app.refreshChrome();
  });
  keepFieldsInView(html);
  (window as unknown as { __shop?: ShopApp }).__shop = app;
}

/**
 * The on-screen keyboard: iOS Safari does not shrink the layout for it, only the visual viewport. Its height goes
 * to --vvh (dialogs size themselves to it), and a field that gets focus is scrolled to the middle of what is
 * still visible, so the keyboard never covers the field being edited.
 */
function keepFieldsInView(html: HTMLElement): void {
  const vv = window.visualViewport;
  const sync = () => {
    if (vv) html.style.setProperty('--vvh', Math.round(vv.height) + 'px');
  };
  sync();
  vv?.addEventListener('resize', sync);
  document.addEventListener('focusin', (e) => {
    const tv = e.target as HTMLElement | null;
    if (!tv || !tv.matches('input[type=text], input[type=password], input:not([type]), textarea, select')) return;
    window.setTimeout(() => {
      if (document.activeElement !== tv) return;
      sync();
      const r = tv.getBoundingClientRect();
      const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      if (r.bottom > bottom - 12 || r.top < (vv?.offsetTop ?? 0)) tv.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 350);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void boot());
else void boot();

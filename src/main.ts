import { ShopApp } from './app.js';
import { browserStorage, Store } from './store.js';
import { isStandalone, registerWorker } from './pwa.js';
import { el } from './dom.js';

const THEME_COLOR = { light: '#FFFBEF', dark: '#17120A' } as const;

function boot(): void {
  const root = document.getElementById('shop-app');
  if (!root) return;
  const html = document.documentElement;
  html.classList.toggle('is-standalone', isStandalone());
  root.textContent = '';
  const printRoot = document.getElementById('sh-print') ?? undefined;
  const app = new ShopApp({
    root,
    store: new Store(browserStorage()),
    fetchFn: (url, init) => fetch(url, { ...init, cache: 'no-store', credentials: 'omit' }),
    ...(printRoot ? { printRoot } : {}),
    onTheme: (t) => {
      html.dataset.theme = t;
      html.style.colorScheme = t;
      for (const m of Array.from(document.querySelectorAll('meta[name="theme-color"]'))) m.setAttribute('content', THEME_COLOR[t]);
    },
  });
  // Old links: /shop/#demo and /shop/app/#demo or ?demo start the demo.
  const q = new URLSearchParams(location.search);
  if (location.hash === '#demo' || q.has('demo')) app.startDemo();
  // Home screen shortcuts: "New sale" and "Today's sales".
  else if (q.get('go') === 'today' && app.view === 'till') {
    app.view = 'today';
    app.render();
  }
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  registerWorker((apply) => {
    if (document.getElementById('sh-update')) return;
    const bar = el('div', { class: 'sh-update', id: 'sh-update', role: 'status' }, el('span', {}, 'Update available'), el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-update-go', onclick: () => apply() }, 'Reload'));
    app.app.prepend(bar);
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', () => {
    html.classList.toggle('is-standalone', isStandalone());
    app.refreshChrome();
  });
  (window as unknown as { __shop?: ShopApp }).__shop = app;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

import { ShopApp } from './app.js';
import { openLink } from './links.js';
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
  openLink(app, location, history);
  registerWorker((apply) => {
    if (document.getElementById('sh-update')) return;
    const bar = el('div', { class: 'sh-update', id: 'sh-update', role: 'status' }, el('span', {}, 'Update available'), el('button', { type: 'button', class: 'sh-btn primary', id: 'sh-update-go', onclick: () => apply() }, 'Reload'));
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
    const t = e.target as HTMLElement | null;
    if (!t || !t.matches('input[type=text], input[type=password], input:not([type]), textarea, select')) return;
    window.setTimeout(() => {
      if (document.activeElement !== t) return;
      sync();
      const r = t.getBoundingClientRect();
      const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      if (r.bottom > bottom - 12 || r.top < (vv?.offsetTop ?? 0)) t.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 350);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

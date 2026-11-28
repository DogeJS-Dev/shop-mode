import { ShopApp } from './app.js';
import { browserStorage, Store } from './store.js';

function boot(): void {
  const root = document.getElementById('shop-app');
  if (!root) return;
  const main = document.getElementById('top');
  const sign = document.getElementById('shop-sign');
  root.textContent = '';
  const app = new ShopApp({
    root,
    store: new Store(browserStorage()),
    fetchFn: (url, init) => fetch(url, { ...init, cache: 'no-store', credentials: 'omit' }),
    ...(sign ? { signRoot: sign } : {}),
    onTheme: (t) => document.documentElement.setAttribute('data-shop-theme', t),
    onMode: (m) => main?.classList.toggle('is-setup', m === 'setup'),
  });
  document.querySelectorAll('[data-shop-demo]').forEach((b) => b.addEventListener('click', () => {
    app.startDemo();
    root.scrollIntoView({ block: 'start' });
  }));
  if (location.hash === '#demo') app.startDemo();
  // Offline support: a small service worker, scoped strictly to /shop/ (the wallet keeps its own).
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => undefined);
  }
  (window as unknown as { __shop?: ShopApp }).__shop = app;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

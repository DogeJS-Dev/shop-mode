import type { ShopApp } from './app.js';

/**
 * What the address the till was opened with asks for, then a clean address (so a reload does not repeat it):
 *  - `#demo` or `?demo` (old links): the demo;
 *  - `?go=today` (home screen shortcut "Today's sales"): Today;
 *  - `?go=install` (the product page's "Install Shop" button): the install sheet, or nothing when installed;
 *  - `?go=new` (shortcut "New sale"): the till, as it opens anyway.
 */
export function openLink(app: ShopApp, loc: Pick<Location, 'search' | 'hash' | 'pathname'>, hist: Pick<History, 'replaceState'>): void {
  const q = new URLSearchParams(loc.search);
  if (loc.hash === '#demo' || q.has('demo')) app.startDemo();
  else if (q.get('go') === 'today' && app.view === 'till') {
    app.view = 'today';
    app.render();
  } else if (q.get('go') === 'install') app.installFromLink();
  if (loc.hash || loc.search) hist.replaceState(null, '', loc.pathname);
}

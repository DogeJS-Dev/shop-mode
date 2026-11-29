/**
 * "Install Shop": the browser's own prompt where there is one; otherwise an illustrated sheet with the exact
 * steps for this device (Safari on iPad: Share at the top right; Safari on iPhone: Share at the bottom, or under
 * ⋯ at the bottom right from Safari 26; Chrome on iOS; Android browsers), showing the real Shop icon.
 */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';

export type InstallTarget = 'ipad' | 'iphone' | 'iphone-26' | 'ios-chrome' | 'android' | 'other';

/** Which steps to show, from the user agent (iPadOS reports a Mac with touch). */
export function installTarget(ua: string, touchPoints: number): InstallTarget {
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  const iphone = /iPhone|iPod/.test(ua);
  if (ipad || iphone) {
    if (/CriOS|EdgiOS|FxiOS/.test(ua)) return 'ios-chrome';
    if (ipad) return 'ipad';
    const v = /Version\/(\d+)/.exec(ua);
    return v && Number(v[1]) >= 26 ? 'iphone-26' : 'iphone';
  }
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

const INK = '#2F220C';
const HI = '#FDC606';
const BLUE = '#0A84FF';
const shareGlyph = (x: number, y: number, s: number) =>
  `<g fill="none" stroke="${BLUE}" stroke-width="${(1.8 * s).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"><path d="M${x} ${y - 6 * s}v${10 * s}M${x - 3.4 * s} ${y - 2.8 * s}l${3.4 * s} ${-3.4 * s} ${3.4 * s} ${3.4 * s}"/><path d="M${x - 2.6 * s} ${y - 0.6 * s}h${-2.4 * s}v${8.6 * s}h${10 * s}v${-8.6 * s}h${-2.4 * s}"/></g>`;
const ring = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${HI}" stroke-width="5"/>`;
const lines = (x: number, y: number, n: number, w: number) => Array.from({ length: n }, (_, i) => `<rect x="${x}" y="${y + i * 12}" width="${i % 2 ? w - 20 : w}" height="5" rx="2.5" fill="#D9CFAF"/>`).join('');
const wrap = (label: string, inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 180" role="img" aria-label="${label}"><rect width="240" height="180" rx="16" fill="#FFFBEF"/>${inner}</svg>`;
const phone = (inner: string) => `<rect x="70" y="8" width="100" height="164" rx="16" fill="#fff" stroke="${INK}" stroke-width="3"/>${inner}`;
const tablet = (inner: string) => `<rect x="20" y="22" width="200" height="136" rx="12" fill="#fff" stroke="${INK}" stroke-width="3"/>${inner}`;

/** Step 1 pictures: where the Share button (or ⋯) is. */
export function artFind(t: InstallTarget): string {
  if (t === 'ipad') {
    return wrap('Safari on iPad: the Share button at the top right', tablet(`<rect x="22" y="24" width="196" height="22" fill="#F2F2F7"/><rect x="66" y="30" width="100" height="10" rx="5" fill="#fff"/>${shareGlyph(198, 35, 1)}${ring(198, 35, 13)}${lines(36, 62, 7, 150)}`));
  }
  if (t === 'iphone-26') {
    return wrap('Safari on iPhone: the ⋯ button at the bottom right', phone(`${lines(84, 30, 8, 72)}<rect x="76" y="146" width="88" height="20" rx="10" fill="#F2F2F7"/><rect x="92" y="152" width="44" height="8" rx="4" fill="#fff"/><g fill="#5C4E33"><circle cx="146" cy="156" r="1.8"/><circle cx="151.5" cy="156" r="1.8"/><circle cx="157" cy="156" r="1.8"/></g>${ring(151.5, 156, 12)}`));
  }
  if (t === 'ios-chrome') {
    return wrap('Chrome on iPhone or iPad: the Share button in the address bar', phone(`<rect x="72" y="14" width="96" height="22" fill="#F2F2F7"/><rect x="78" y="19" width="66" height="12" rx="6" fill="#fff"/>${shareGlyph(156, 25, 0.9)}${ring(156, 25, 11)}${lines(84, 48, 8, 72)}`));
  }
  if (t === 'android') {
    return wrap('Chrome on Android: the menu button at the top right', phone(`<rect x="72" y="14" width="96" height="22" fill="#F2F2F7"/><rect x="78" y="19" width="70" height="12" rx="6" fill="#fff"/><g fill="#5C4E33"><circle cx="158" cy="20" r="1.8"/><circle cx="158" cy="25" r="1.8"/><circle cx="158" cy="30" r="1.8"/></g>${ring(158, 25, 11)}${lines(84, 48, 8, 72)}`));
  }
  return wrap('Safari on iPhone: the Share button at the bottom', phone(`${lines(84, 30, 8, 72)}<rect x="72" y="140" width="96" height="30" fill="#F2F2F7"/>${shareGlyph(120, 155, 1.1)}${ring(120, 155, 14)}`));
}

/** Step 2: the share sheet (or menu) with "Add to Home Screen" (or "Install app"). */
export function artChoose(t: InstallTarget): string {
  const label = t === 'android' ? 'Install app' : 'Add to Home Screen';
  const row = (y: number, text: string, on: boolean, x = 80, w = 80) =>
    `<rect x="${x}" y="${y}" width="${w}" height="20" rx="5" fill="${on ? '#FFF3C4' : '#F2F2F7'}" ${on ? `stroke="${HI}" stroke-width="3"` : ''}/><text x="${x + 7}" y="${y + 13.5}" font-family="system-ui,-apple-system,Arial" font-size="8.5" font-weight="${on ? 700 : 400}" fill="${INK}">${text}</text>`;
  if (t === 'ipad') {
    return wrap(`The share list with ${label} highlighted`, tablet(`<rect x="22" y="24" width="196" height="22" fill="#F2F2F7"/>${lines(36, 62, 7, 150)}<rect x="120" y="44" width="92" height="104" rx="10" fill="#fff" stroke="#D9CFAF"/>${row(54, 'Copy', false, 128, 76)}${row(78, 'Add Bookmark', false, 128, 76)}${row(102, label, true, 128, 76)}${row(126, 'Find on Page', false, 128, 76)}`));
  }
  return wrap(`The share list with ${label} highlighted`, phone(`<rect x="72" y="70" width="96" height="100" rx="12" fill="#fff" stroke="#D9CFAF"/>${lines(84, 24, 3, 72)}${row(80, 'Copy', false)}${row(104, t === 'android' ? 'Share…' : 'Add Bookmark', false)}${row(128, label, true)}`));
}

/** Step 3: the confirmation with the real icon and "Add" (or the icon on the home screen). */
export function artAdd(t: InstallTarget, iconHref: string): string {
  if (t === 'android') {
    return wrap('Install: tap Install', phone(`${lines(84, 24, 3, 72)}<rect x="76" y="66" width="88" height="70" rx="10" fill="#fff" stroke="#D9CFAF"/><image href="${iconHref}" x="86" y="76" width="24" height="24"/><text x="116" y="92" font-family="system-ui,Arial" font-size="9" font-weight="700" fill="${INK}">Shop</text><rect x="118" y="108" width="38" height="18" rx="9" fill="${BLUE}"/><text x="137" y="120.5" text-anchor="middle" font-family="system-ui,Arial" font-size="8.5" font-weight="700" fill="#fff">Install</text>${ring(137, 117, 16)}`));
  }
  const inner = (x: number, y: number, w: number) =>
    `<rect x="${x}" y="${y}" width="${w}" height="16" fill="#F2F2F7"/><text x="${x + 6}" y="${y + 11}" font-family="system-ui,Arial" font-size="8" fill="${BLUE}">Cancel</text><text x="${x + w - 6}" y="${y + 11}" text-anchor="end" font-family="system-ui,Arial" font-size="8.5" font-weight="700" fill="${BLUE}">Add</text>${ring(x + w - 15, y + 8, 11)}<image href="${iconHref}" x="${x + 8}" y="${y + 24}" width="26" height="26"/><rect x="${x + 40}" y="${y + 30}" width="${w - 50}" height="12" rx="3" fill="#fff" stroke="#D9CFAF"/><text x="${x + 44}" y="${y + 39}" font-family="system-ui,Arial" font-size="8" fill="${INK}">Shop</text>`;
  if (t === 'ipad') return wrap('Add to Home Screen: tap Add at the top right', tablet(`<rect x="22" y="24" width="196" height="22" fill="#F2F2F7"/>${lines(36, 62, 7, 150)}<rect x="66" y="40" width="108" height="76" rx="10" fill="#fff" stroke="#D9CFAF"/>${inner(66, 40, 108)}`));
  return wrap('Add to Home Screen: tap Add at the top right', phone(`<rect x="72" y="10" width="96" height="160" rx="14" fill="#F7F7F9"/>${inner(72, 24, 96)}`));
}

interface Steps {
  steps: [string, string][];
  note?: string;
}

function stepsFor(t: InstallTarget): Steps {
  switch (t) {
    case 'ipad':
      return {
        steps: [
          ['Tap <b>Share</b> at the <b>top right</b> of Safari.', 'Not there? Tap <b>⋯</b> beside the address, then <b>Share</b>.'],
          ['Scroll the list and tap <b>Add to Home Screen</b>.', ''],
          ['Tap <b>Add</b>. Shop is now on your Home Screen.', 'If you see <b>Open as Web App</b>, leave it on.'],
        ],
      };
    case 'iphone-26':
      return {
        steps: [
          ['Tap <b>⋯</b> at the <b>bottom right</b> of Safari, then <b>Share</b>.', ''],
          ['Scroll down and tap <b>Add to Home Screen</b>.', ''],
          ['Leave <b>Open as Web App</b> on and tap <b>Add</b>.', ''],
        ],
      };
    case 'iphone':
      return {
        steps: [
          ['Tap <b>Share</b> at the <b>bottom</b> of Safari.', 'Newer iPhones: tap <b>⋯</b> at the bottom right first.'],
          ['Scroll down and tap <b>Add to Home Screen</b>.', ''],
          ['Tap <b>Add</b> at the top right.', ''],
        ],
      };
    case 'ios-chrome':
      return {
        steps: [
          ['Tap <b>Share</b> in the address bar.', 'Or open this page in Safari and use Share there.'],
          ['Tap <b>Add to Home Screen</b>.', ''],
          ['Tap <b>Add</b>.', ''],
        ],
      };
    case 'android':
      return {
        steps: [
          ['Tap the <b>⋮</b> menu at the top right of the browser.', ''],
          ['Tap <b>Install app</b> (or <b>Add to Home screen</b>).', ''],
          ['Tap <b>Install</b>. Shop opens from its icon.', ''],
        ],
      };
    default:
      return {
        steps: [
          ['Open your browser\'s menu.', ''],
          ['Choose <b>Install</b> or <b>Add to Home Screen</b>.', ''],
          ['Confirm. Shop opens from its icon.', ''],
        ],
        note: 'Chrome and Edge show an install button in the address bar.',
      };
  }
}

function html(s: string): HTMLElement {
  const span = el('span');
  span.innerHTML = s;
  return span;
}

/** The illustrated steps in the Install sheet. */
export function openInstallSheet(app: ShopApp, opener: Element | null, target?: InstallTarget): void {
  const t = target ?? installTarget(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  const m = app.modals.install;
  clear(m.body);
  clear(m.foot);
  const icon = 'icons/icon-180.png';
  const s = stepsFor(t);
  const arts = [artFind(t), artChoose(t), artAdd(t, icon)];
  const ol = el('ol', { class: 'sh-isteps', id: 'sh-isteps', 'data-target': t });
  s.steps.forEach(([main, sub], i) => {
    const pic = el('span', { class: 'sh-isteps-pic' });
    pic.innerHTML = arts[i] ?? '';
    ol.append(el('li', {}, pic, el('span', { class: 'sh-isteps-t' }, el('b', { class: 'sh-isteps-n' }, String(i + 1)), html(main), sub ? el('small', {}, html(sub)) : null)));
  });
  m.body.append(
    el('div', { class: 'sh-ihero' }, el('img', { src: icon, alt: '', width: '72', height: '72', class: 'sh-ihero-ic' }), el('div', {}, el('b', {}, 'Shop'), el('span', {}, 'Your till on the Home Screen: full screen, one tap to open, works offline.'))),
    ol,
  );
  if (s.note) m.body.append(el('p', { class: 'u-help' }, s.note));
  m.foot.append(
    el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-install-hide', onclick: () => { app.deps.store.saveUi({ ...app.deps.store.loadUi(), installHidden: true }); m.close(); app.refreshChrome(); } }, 'Hide the Install button'),
    el('button', { type: 'button', class: 'u-btn sm', id: 'sh-install-done', onclick: () => m.close() }, 'Done'),
  );
  m.open(opener);
  promptButton(app);
}

/** When the browser offers its own install prompt, the open sheet gets an "Install Shop" button for it (a tap is needed). */
export function promptButton(app: ShopApp): void {
  const m = app.modals.install;
  if (!m.dialog.open || app.installer.kind() !== 'prompt' || m.foot.querySelector('#sh-install-prompt')) return;
  m.foot.prepend(el('button', { type: 'button', class: 'u-btn sm', id: 'sh-install-prompt', onclick: () => {
    m.close();
    void app.installer.prompt().then(() => app.refreshChrome());
  } }, 'Install Shop'));
}

// Copies the built till into the site and writes its service worker:
//   node site/site.mjs   (after node build.mjs)
// The worker's version is a hash of every file in its app shell, so any change to the till ships a new worker,
// which the open till offers as "Update available: Reload".
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = resolve(here, '../../../../dogejs/site');
const app = join(site, 'shop/app');
copyFileSync(resolve(here, '../dist/shop.js'), join(app, 'shop.js'));

const html = readFileSync(join(app, 'index.html'), 'utf8');
// Local files the page loads (not the iOS launch images: only iOS asks for one, at install time).
const urls = ['./'];
for (const m of html.matchAll(/<(?:link|script|img)\b[^>]*?\b(?:href|src)="([^"]+)"[^>]*>/g)) {
  const tag = m[0];
  const u = m[1];
  if (/^(https?:)?\/\//.test(u) || tag.includes('apple-touch-startup-image') || tag.includes('rel="canonical"')) continue;
  urls.push(u);
}
urls.push('icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', '../../images/coin.png');
const shell = [...new Set(urls)];
const hash = createHash('sha256');
for (const u of shell) {
  const path = u === './' ? join(app, 'index.html') : resolve(app, u.split('?')[0]);
  hash.update(u + '\n');
  hash.update(readFileSync(path));
}
const version = hash.digest('hex').slice(0, 12);
const tpl = readFileSync(join(here, 'sw.template.js'), 'utf8');
writeFileSync(join(app, 'sw.js'), tpl.replaceAll('__VERSION__', version).replace('__SHELL__', JSON.stringify(shell, null, 1).replace(/\n\s*/g, ' ')));
console.log('shop app: shop.js copied, sw.js version', version, 'with', shell.length, 'shell files');

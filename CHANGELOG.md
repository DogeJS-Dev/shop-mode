# Changelog

Nothing has been published to npm yet, so 0.1.0 is not a published release. The date is when the first version was built.

## 0.3.0 (2026-11-28)

Shop becomes an app a shop can put on an iPad at the counter.

### Changed
- **The till moved to `/shop/app/`**, a full-screen page with no site header or footer, its own web app manifest and a service worker scoped to `/shop/app/` only. `/shop/` is now the product page (what it is, screenshots, how to install on iPad, iPhone and Android, questions).
- **Existing tills keep everything**: same origin, same storage keys (`dogejs.shop.config`, `.sales`, `.rates`); 0.1/0.2 settings and sales are read as they are (tested with the exact 0.2 data). `/shop/#demo` and `/shop/?demo` land on the demo; Shop installed from `/shop/` before 0.3 opens the till. The old `/shop/sw.js` now removes itself and its cache; the till also unregisters it.
- Detection schedule (was: once a minute with the free service, every 5 s with your server): a check as the sale starts, every 15 s for 2 minutes, then every 30 s until the sale times out (15 minutes by default; 10, 15, 30 or 60 in Settings). A sale whose payment was seen keeps being checked for its confirmations for up to an hour. With the free service the till uses at most 80 requests in any rolling hour and 800 in any rolling day (its own log in `localStorage`, `dogejs.shop.polls`), slows to once a minute after 60 in an hour, and "Check now" may use 10 more. The chain tip is asked for only when a matching payment is confirmed, so a check usually costs one request. The free service's read cache is 10 s for the till (new optional `tuning` argument of `makePublicService` in `shared/`; other pages unchanged).
- A sale expires only if nothing was seen; "Check now" on an expired sale can still complete it.
- Version 2 settings (`version: 2`); every new field has a default, so 0.2 settings need no migration step.

### Added
- **PWA**: manifest (`id`/`start_url`/`scope` `/shop/app/`, standalone with `display_override`, any orientation, categories, "New sale" and "Today's sales" shortcuts, narrow and wide screenshots), icons (192, 512, maskable 512, Apple 180, favicon 32, SVG) and iOS launch images for the common iPhone and iPad sizes; `viewport-fit=cover` with safe-area padding, Apple web-app meta tags, light and dark theme colours. Offline after one visit: network-first pages (4 s), versioned files from the cache, fonts kept, exchange-rate and payment-service answers never cached; an "Update available: Reload" banner when a new version waits; old caches deleted.
- **Install**: "Install app" where the browser offers it, a short "Share, then Add to Home Screen" sheet on iPhone and iPad; hidden once installed.
- **Layouts per device**: phone portrait (amount on top, keypad filling the lower half, Charge always on screen), small landscape (keypad left, amount and Charge right), tablets and desktop (keypad and quick items left; current sale, QR code or today's summary right; during a sale the left side lists what is being paid for). Tablet portrait shows the sale full width for a bigger QR code.
- **Customer view**: shop name, amount in both currencies, a large QR code, "Scan with your Dogecoin wallet", then a big green check "Paid, thank you". Staff press and hold (1 s) to return.
- **Quick items**: up to 24, with name, price and colour; tap to add, quantities with − and +, a running cart; a typed amount can still be charged or added.
- **Tips** (off by default): no tip, 10%, 15%, 20% or another amount, on the customer view, before the QR code. Tips are a percentage of the subtotal before tax.
- **Sales tax** (off by default): one rate, added at checkout or included in prices.
- **Receipts**: items, subtotal, tax, tip, total, DOGE paid, the rate, the time and the transaction; Print sized for an 80 mm roll (the page is as long as the receipt) or A4; Share (Web Share) with Copy as the fallback.
- **Today**: totals in both currencies, count, average, tips and tax, a by-hour bar chart, earlier days, CSV export of the day (now with items, subtotal, tax, tip and refund columns after the 0.2 columns), "Close the day" summary to print or share.
- **Payment states**: Waiting, Seen, Confirming n of m, Paid, Underpaid ("X DOGE more needed", from payments in parts while it is the only open sale on the address; an exact top-up pays it), More than asked, Expired; Mark as paid always available.
- **Staff PIN** (optional, 4 digits, PBKDF2-SHA256 with a salt): guards Settings, quick items, deleting sales and refund notes; 5 wrong tries, then a wait. A convenience lock, said so in Settings.
- **Refund notes**: the till cannot send money back; note a refund made elsewhere and the sale leaves the day's totals.
- **Backup and restore** of settings, items and sales as one JSON file (no keys exist; the PIN is not included).
- **Screen wake lock** while a sale or the customer view is open; released when the sale ends or the page is hidden.
- First run on one screen: address with a green check, currency, shop name, "Try the demo". The demo has a cafe menu and a morning of sales.
- `e2e/matrix.py` (device matrix), `e2e/pwa.py` (manifest, installability, scope, offline, update, wake lock, old links and data), `e2e/capture.py` and `e2e/webp.py` (site screenshots), `site/site.mjs` (copies the bundle and writes the versioned service worker).
- Tests: 43 to 91 (`test/v3.test.ts` logic, `test/app.test.ts` the till in jsdom).

## 0.2.0 (2026-11-28)

### Added
- Settings, Payment detection: "Free public service (BlockCypher)" for main network addresses, above your own server. **Opt-in** ("Use this"): the till marks sales paid from what the service reports, and one open sale polled every 60 seconds already uses most of the free hourly allowance, so the shop owner chooses it knowingly. It is checked (network and latest block) only once an address is set; the row shows "N of 100 free requests left this hour." and "The service sees the addresses you look up."
- When the allowance is used up (or the service answers HTTP 429) the status says "Paused to stay within the free service's limits. Resumes at 3:00 PM. Tap Mark as paid when you see the payment." Mark as paid keeps working.
- On the test network the row says there is no free public service for it.
- BlockCypher is mainnet only, keyless and called from the browser, so its free limits (100 requests an hour, 1000 a day) apply to the visitor's connection; the count is kept in `localStorage` and shared by every DogeJS page of the site. Every answer is checked by `@dogejs/backends` 0.3.0 (address, scripts, hash of every transaction), but confirmations are as the service reports them.
- `@dogejs/backends` pinned to 0.3.0. Tests 39 -> 43. Bundle `shop.js` 164,252 -> 202,175 bytes (the public-service client).

## 0.1.0 (2026-11-27)

First version: the logic behind Shop mode (`/shop/` on dogejs.com), a point-of-sale screen for tablets and phones.

### Added
- Till: type the price, show a QR code, see a green "Paid" check. A sale is matched by its exact amount plus a small tag of 1 to 99 koinu (widened up to 9999 if needed), found through an Esplora-style server (`EsploraLiteBackend`) after the server's network is checked.
- No server: a plain "Mark as paid" button instead of detection.
- Prices in fiat or DOGE. Rates from CoinGecko (at most once a minute), a manual rate that overrides it, and the rate frozen per sale. Without a rate the keypad works in DOGE. All money is integer koinu, fiat cents and rates in units of 1e-8, as `bigint`; rate text is parsed without floating point.
- Sales list and CSV export, cancel, settings (shop name, address, server, rate, dark theme), a printable A5 counter sign, offline use through a service worker limited to `/shop/`.
- Demo: one simulated sale on the test network with a simulated server. It never touches saved settings.
- Secrets pasted into the address field are cleared.
- Tests: 28 (`test/shop.test.ts`).

### Changed (polish round, same day)
- Code shared with the links and watch packages moved to `shared/` (secrets, QR, DOM helpers, storage, rate, rate controls, server list and server rows, address hints). The per-package files are one-line re-exports. 11 shared tests added (`test/shared.test.ts`); tests 28 to 39.
- Shop's copy buttons use the shared "Copied" flash; storage-blocked and demo notices use the shared look (`apps.css`); wording unified ("test network", "main network", "recovery phrase").
- `dist/shop.js` 161,909 to 164,252 bytes: the shared helpers were added to the bundle while the duplicated copies were removed.
- `THIRD_PARTY_LICENSES` added (qrcode-generator, plus the packages bundled by `@dogejs/core`).

### Known limits
- Never run against a real server: the two community servers (QED) did not answer during development, so detection is tested with fakes only.
- Not tested in Safari or iOS, and the installed (PWA) form was not tried.

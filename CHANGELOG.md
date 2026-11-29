# Changelog

Nothing has been published to npm yet, so 0.1.0 is not a published release. The date is when the first version was built.

## 0.4.0 (2026-11-29)

Fixes from the owner's first use on a real iPad.

### Changed
- **The way back from the customer screen cannot fail on touch screens.** The quiet "Hold" button became a visible **Staff** control in the top corner. Without a staff PIN it says "Hold, or tap 3 times": a press and hold fills a ring in about a second, or three taps in a row return. Built on Pointer Events (Touch Events where those are missing), never mouse events; the control has `touch-action: none`, no iOS callout, no text selection, captures the pointer, ignores finger movement under 24 px, counts a press the system cancels (`pointercancel`) as a tap, and swallows the click of the lifted finger so it cannot press whatever the till shows under it. With a PIN, tapping Staff asks for it. Safety net: the back gesture returns to the till, and a reload always opens the staff view on the same sale (the sale in progress, the cart, the typed amount and the note are kept in `dogejs.shop.session`).
- **Payment checking is on by default** for a main network address: the free public service checks each sale from the first run (no "Use this" any more), within the same budget (80 requests an hour, 800 a day). The till says so in one line above Charge ("Payments are checked with a free public service. Change"); when checking is not possible (test network without a server, offline, allowance used up, server problem) it says "Automatic checking is off: you will confirm payments yourself (why)" before the sale starts, and Mark as paid becomes the main button. Tills from 0.3 that never chose a server start using it too; "Stop using it" in Settings is remembered (new `serverChosen` setting).
- The customer screen shows "Waiting for payment…" with a calm pulse, "Payment seen, confirming…" once the payment is seen, and says "This screen turns green by itself when your payment arrives." (or, without checking, "When you have paid, show your wallet at the counter."). The till and the customer screen turn green together; an optional chime (Settings, off by default) and a short vibration where the device has one.
- When the screen turns green is the "The screen turns green" setting (was "Confirmations required"): after 1 confirmation stays the default, with the reason in Settings ("Why 1 confirmation?").
- **Keypad**: keys keep one shape (1.36 wide to 1 high), equal gaps and at most 128 px wide; the till measures the space it has and centres the block, with the amount display above it at the same width. Spare space goes around the keypad (and to the items on tall screens), never into stretched keys. Tall tablets (900 px and up) show items above the keypad; shorter screens use the Keypad/Items tabs. Short phones get a slimmer bar and Charge so the keys stay comfortable.
- **Receipts redesigned**: shop name and an optional line under it, date and time with a short sale number, items with quantities and aligned prices (tabular digits), subtotal, tax, tip, the total in the shop's currency and in DOGE with the rate, the status with a green check, the transaction shortened with Copy and a small QR code to its block explorer page, the note, and the owner's last line ("Thank you!"). Same layout on screen, on an 80 mm roll and on A4; the shared text is readable in any font.
- Settings: Payments come right after Shop; your own server, community servers and the sale timeout moved into "Use your own server"; a new Receipts group. Every switch row is tappable as a whole.
- `receiptOf(sale, shop)` takes the shop's settings (a plain name still works) and returns the new fields (`line`, `ref`, `total`, `doge`, `rate`, `status`, `txid`, `txShort`, `explorer`, `footer`); `facts` is kept for 0.3 callers.

### Added
- **Items are obvious**: the first tile of the Items grid is "+ Add item" and the grid has an "Edit items" button. Adding asks for name, price and a colour from seven large swatches. Edit mode: tap a tile to rename, re-price, recolour or delete it (two taps), ‹ › to reorder; press and hold a tile does the same. The first-run setup ends with "Add your first items" (Step 2 of 2, skippable) with three suggestions (Coffee, Tea, Cake in the shop's currency) to add or dismiss, and "+ Add your own item". Empty grid: one line, "No items yet: add what you sell, then tap it to build a sale."
- **A new Shop icon**: a striped shop awning over a Dogecoin coin on DogeJS yellow (chosen from three candidates compared at 60, 120 and 180 px on light and dark wallpapers). Same file names; new sizes `icon-167.png`, `icon-152.png`, `icon-120.png` (Apple touch) and `icon-16.png`; launch images redrawn. `site/icons.py` makes them all from one vector.
- **Install Shop**: a card with the real icon on the first screen and an "Install Shop" button in the bar (icon only on phones). It triggers the browser's prompt where there is one; otherwise an illustrated sheet with the exact steps for the device: Safari on iPad (Share at the top right), Safari on iPhone (Share at the bottom; from Safari 26, ⋯ at the bottom right, then Share), Chrome on iOS, Android browsers. Hidden once installed; the first open from the home screen shows "Installed". `?go=install` (the product page's button) opens it.
- The on-screen keyboard never covers the field being edited: dialogs size themselves to the visible area and a focused field is scrolled into view.
- Receipt settings: a line under the shop name, the last line, and the transaction link template (default `https://dogechain.com/tx/{txid}`, checked to answer on 2026-11-29; empty for none; main network only).
- `e2e/layout.py` (49 real viewport sizes: iPad Safari with bars, installed, Split View, Stage Manager-like, phones both ways; key shape, gaps, centring, overlaps, Charge, customer view) and `e2e/touch.py` (iPad and iPhone profiles, browser and installed: taps, long press with movement, pointercancel, PIN, back, reload, items, install, 44 px touch targets).
- Tests: 91 to 119.

### Fixed
- The Receipt button and the receipt dialog had the same id (`sh-receipt`); the dialog is now `sh-receiptsheet`.
- Buttons and links under 44 px on touch screens (Settings section links, text buttons such as Change, Check now, Copy payment link).
- Long item names were broken mid-word ("Sandwic h"); the quantity badge sits on the tile's corner.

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

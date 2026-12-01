# @dogejs/shop

> The full reference. The short overview, screenshots and status are in the [README](../README.md).

DogeJS Shop: a point-of-sale app for taking Dogecoin in person. Tap the items or type the amount, turn the screen to the customer, see the green check when the exact payment arrives. It installs from the web page onto an iPad, a phone or a computer (a Progressive Web App), opens full screen from its own icon and keeps working offline. Payments go straight to the seller's own address; settings and sales stay in the browser on that device.

- Product page: <https://dogejs.com/shop/>
- The till: <https://dogejs.com/shop/app/> (try the demo: <https://dogejs.com/shop/app/#demo>, test network, nothing real)

This package holds the source of the till and a small helper library (money maths, cart, tax and tips, rates, the payment URI, sale matching and the polling budget, CSV, receipts, backups, the staff PIN).

## Install

Not published to npm yet. Build it from this repository:

```sh
npm install
npm run build     # dist/shop.js (the till), dist/index.mjs (helpers), types
node shop-mode/site/site.mjs  # copies dist/shop.js to site/shop/app/ and writes its service worker
```

When it is published: `npm install @dogejs/shop`. The till itself is `dist/shop.js`, a self-contained script served with `site/shop/app/` (HTML, CSS, manifest, icons, service worker) from any static host.

## Quick example

```js
import { fiatToKoinu, formatDogeText, totalsOf, tipFromPercent } from '@dogejs/shop';

// A $12.50 cart (1250 cents) with 8.25% tax added and a 15% tip on the subtotal.
const tip = tipFromPercent(1250n, 15);                    // 188n (cents, rounded half up)
const t = totalsOf(1250n, { bp: 825, included: false }, tip);
console.log(t.total);                                     // 1541n: 12.50 + 1.03 tax + 1.88 tip
// At 0.20 US dollars per DOGE (the price is an integer in units of 1e-8):
const koinu = fiatToKoinu(t.total, 20_000_000n);
console.log(formatDogeText(koinu));                       // 77.05
```

Money is always integer koinu (`bigint`), fiat amounts are integer cents, rates are integers scaled by 1e8; there is no floating-point money.

## How payments are detected

Each sale asks for an exact amount: a tag of 1 to 99 koinu (widened up to 9999 when needed) makes two open sales differ. The till reads the address's recent transactions through a server: for a main network address the free public service (BlockCypher) is on from the first run, or your own Esplora-style server, after checking its network. The till says in one line above Charge whether payments are checked by themselves; when they cannot be (test network without a server, offline, the hourly allowance used up) it says so before the sale and the seller confirms in their wallet and taps Mark as paid.

When the screen turns green: by default after 1 confirmation (about a minute on Dogecoin). Until then the customer sees "Payment seen, confirming…". "As soon as seen" is faster but a payment that is only seen can still be replaced by the sender; 3 confirmations suit large amounts.

Schedule for a waiting sale: one check as the sale starts (it also notes what was already on the address), every 15 s for 2 minutes, then every 30 s until the sale times out (15 minutes by default). A seen payment is checked every 30 s for its confirmations, for up to an hour. One check is one request; the chain tip (a second request, cached for a minute) is asked for only when a matching payment is confirmed.

The free service allows 100 requests an hour and 1000 a day per connection, shared by every DogeJS page. The till keeps its own sliding log and never uses more than 80 in any rolling hour or 800 in any rolling day; after 60 in an hour it slows to one check a minute, and "Check now" may use 10 more. An unpaid 15-minute sale costs 35 checks; a sale paid within a minute about 5 to 8. So about ten paid sales an hour are detected at full speed; busier tills slow down and then pause until the hour frees up, and Mark as paid always works. These limits are enforced in `poll-plan.ts` and proven by tests that run back-to-back sales for a simulated day.

## On an iPad at the counter

- **First run**: paste the address, choose the currency, then "What do you sell?" (Cafe, Bakery, Market stall, Barber or salon, Bar, Shop or other) puts a starter catalogue on the till in one tap. Its items are samples: "Remove sample items" takes them away again (with Undo) until you edit them.
- **Full screen items** (the expand button above the items): big tiles that fill the screen, 3 to 6 columns, pages when the menu is long; the bar lists the sale with "−" and Undo, and offers Repeat when it is empty. Shop remembers it on this device; Back or Escape leaves it.
- **Barcode scanners** that type like a keyboard: put the barcode in an item's Code; a scan adds the item.
- **Customer display window** (Settings > Selling) for a second monitor on the same computer; a second tablet cannot be the display (no server in between).

- **Back from the customer screen**: the Staff control in the top corner. Hold it for a second (a ring fills) or tap it 3 times; with a staff PIN, tap it and enter the PIN. The back gesture and a reload also return to the till with the sale kept.
- **Items and the catalogue**: tabs above the items (Favourites first, then your categories, Other, All), a search by name or short code, sizes with their own prices, and items priced at the counter. **Full screen** turns the whole screen into the item picker with a slim bar (items, total, Charge). "Edit items" (or press and hold a tile) changes one item; **Catalogue** (in Edit items or Settings > Selling) manages categories and many items at once, with CSV export and import.
- **Staff** (Settings > Staff names, off by default): names with optional PINs; "Who is serving?" in the bar; the name goes on each sale, receipt and report. "Only managers can change things" puts Settings, the catalogue, discounts, refunds and deleting sales behind a manager's PIN.
- **Install**: "Install Shop" on the first screen and in the bar; on iPad: Share (top right of Safari), Add to Home Screen, Add.
- **Receipts**: on screen, 80 mm roll, A4 and Share, with a QR code to the transaction on a block explorer (template in Settings).
- **After Paid** the till clears itself for the next customer after 8 seconds (Settings > Payments > Next sale starts: 5, 8, 15 s or when you tap New sale). "Last sale $15.71 · Receipt · Repeat" stays on the empty till, so the receipt is one tap away and the same order can be rung up again in one tap.
- **Discounts**: "Discount" beside the note: 5, 10, 15 or 20% in one tap, or a percentage or amount typed in. It comes off the items before tax and tip and shows on the receipt, the CSV and the day report. With a staff PIN it asks for it.
- **Part payments**: when less than the amount arrives, both QR codes ask only for the rest (the parts add up), so a customer who scans again never pays twice. Staff can also Accept as paid or cancel. More than asked: Accept as paid, and give back the difference yourself.
- **Refunds** are notes: the till never sends money back. Refund the customer yourself (cash or from your wallet), then "Note a refund" on the sale; it leaves the day's totals.
- **Today**: totals, by hour, by item, by staff, discounts, a search box (item, note, amount, sale number; "All days" searches every sale) and filters (Paid, Unpaid, Refunded). A quiet reminder appears when the shop data has not been backed up for a week (or as set in Settings).
- **Your data** (Settings): everything is kept in IndexedDB on this device (one database per browser; on iPhone and iPad the Home Screen app has its own, separate from Safari: install first). Backups (one file, reminders, a folder on computers), Restore with a preview and Undo, a transfer code for settings and the catalogue, monthly reports, an archive for old months and a self-check. See "Where the data lives" below.
- **Price buffer** (Settings > Exchange rate, off by default): adds 0.5, 1 or 2% to the DOGE amount of each sale to cover price moves while the customer pays; the sale's stored rate includes it, so receipts add up.
- **Larger text**, **High contrast** and **Left-handed layout** (Settings > Appearance); **Vibrate when paid** beside Chime (Settings > Payments).
- **Logo and receipts**: Settings > Shop > Logo (kept on the device and in backups) shows on the customer screen and receipts; Settings > Receipts adds a tax or business number line. Receipts can be emailed from the device's mail app.
- **Reports**: Close the day adds By category; Today has This week and This month.
- **When checking pauses** (the free service's allowance, a server not answering, offline) the line above Charge says so calmly and what to do: see "Sent" on the customer's phone, then Mark as paid. The free service covers about 100 to 150 sales a day; busier shops add their own server in Settings > Advanced.

## Where the data lives

From 0.6 the till keeps its data in an IndexedDB database `dogejs-shop` (schema 1: `kv` for settings, catalogue and bookkeeping; `sales` with indexes on `createdAt` and `status`; `archive`; `snapshots`). The first 0.6 open moves the 0.5 localStorage data over, reads it back and keeps the old copy (removed after 30 days and a backup). Small per-device values stay in localStorage (`dogejs.shop.rates`, `polls`, `session`, `ui`, from 0.7 `logo`, and a copy of `config`). The browser decides how long data is kept: `navigator.storage.persist()` is asked at good moments and Settings shows the answer. Each device and each browser keeps its own shop; nothing is sent anywhere. Back up.

## Translating

Every visible string is in `src/strings/en.ts`. To add a language: copy it to `src/strings/<code>.ts`, translate the values (keep the keys and the `{names}`; plural entries take `one`/`other` and the other CLDR forms your language needs), add it to `LOCALES` in `src/i18n.ts`, and run `npm test` (the string test fails on hard-coded text and unused keys). CSV column names stay in English (a file format). Only English is shipped.

## API overview

Everything is a named export of `@dogejs/shop` (no DOM is touched on import):

- `money`, `cart`: koinu and fiat conversion, formatting, keypad entry, quick items, the cart, discounts (`discountOf`, `totalsOf(subtotal, tax, tip, discount)`), repeat (`repeatCart`), tax (added or included) and tips.
- `rate`, `uri`, `sale`, `match`, `detect`: rates, the `dogecoin:` URI, the sale record and its states (Waiting, Seen, Confirming n of m, Paid, Underpaid, Expired), exact-amount matching and payments in parts, one polling round.
- `poll-plan`: the polling schedule and the free service budget (`nextCheckAt`, `checkNowAt`, `PollLedger`).
- `history`, `receipt`, `csv`, `totals`: the day report (totals, average, by hour, by item, discounts), the close-the-day summary, receipts, CSV.
- `store`, `db`, `config`, `backup`, `pin`: storage (`Store.open(localStorage, IdbDb, now)`; `new Store(localStorage)` as in 0.5), the IndexedDB and in-memory databases, the move from 0.5 (`migrateLegacy`), settings, backup and restore (version 2), the staff PIN (PBKDF2-SHA256, a convenience lock).
- `catalogue`, `people`, `i18n`: categories, tabs, search, bulk price changes, the catalogue CSV; staff and roles; `t()` and the `Intl` formats.
- `full`, `scan`, `starter`, `display` (0.7): the full-screen tile layout (`fullLayout`), the barcode scanner reader (`ScanReader`, `itemByCode`), starter catalogues (`starterCatalogue`, `withoutSamples`), the customer display window (`drawDisplay`, `DisplaySnapshot`).
- `servers`, `secrets`, `qr`, `demo`, `pwa`: server checks, the guard that refuses private keys and recovery phrases, QR drawing, demo data, install and wake-lock helpers.

`dist/shop.js` is the till itself (an IIFE), not an API.

## Screenshots

Real captures of the till (made with `tools/capture/shop.py` outside this package), in `site/images/shots/`, among them:

- `shop-tablet.webp`: the till on an iPad in landscape (quick items and keypad, the current sale, Charge).
- `shop-tablet-qr.webp`: waiting for the payment on an iPad (the sale's items left, the QR code right).
- `shop-today.webp`: Today on an iPad (totals, by hour, the list).
- `shop-phone.webp`: the till on a phone.
- `shop-phone-qr.webp`: the customer view on a phone.
- `shop-paid.webp`: "Paid, thank you" on the customer view.
- `shop-receipt.webp`: a receipt with Share and Print.
- `shop-fullscreen.webp`, `shop-catalogue.webp`, `shop-backup.webp` (0.6): full-screen items, the Catalogue manager, Settings > Your data.
- `shop-starter.webp`, `shop-display.webp` (0.7): "What do you sell?" on the first run, the customer display window.

## Tests

```sh
npm test          # 195 unit and jsdom tests (incl. the string table check)
npm run typecheck
python3 shop-mode/e2e/matrix.py PORT   # device matrix in headless Chrome (strict server on PORT)
python3 shop-mode/e2e/layout.py PORT [OUT]  # 49 real iPad/phone viewport sizes: keypad shape, overlaps, Charge
python3 shop-mode/e2e/touch.py PORT [OUT]   # touch on iPad and iPhone profiles: Staff control, PIN, items, install
python3 shop-mode/e2e/pwa.py PORT SPARE_PORT
python3 shop-mode/e2e/data.py PORT [--perf]   # real IndexedDB: the 0.5 move, 50,000 sales, long session, midnight, two tabs
python3 shop-mode/e2e/v7.py PORT [OUT]        # 0.7: full-screen tiles on 5 sizes, pages, Back, Undo, scanner, starter, display window, left-handed
python3 shop-mode/site/icons.py        # redraws every icon size and launch image from one vector
```

## Status

Version 0.7.0, not published to npm. Tested with unit tests and in headless Chrome against simulated and fake servers. It has not been installed on a real iPad or iPhone, used with a real receipt printer, or used with a real payment. Without a server the seller confirms each payment in their own wallet.

## Licence

MIT, see [LICENSE](../LICENSE). DogeJS is an independent community project and is not affiliated with the Dogecoin Foundation.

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

- **Back from the customer screen**: the Staff control in the top corner. Hold it for a second (a ring fills) or tap it 3 times; with a staff PIN, tap it and enter the PIN. The back gesture and a reload also return to the till with the sale kept.
- **Items**: "+ Add item" is the first tile; "Edit items" (or press and hold a tile) to rename, re-price, recolour, reorder or delete.
- **Install**: "Install Shop" on the first screen and in the bar; on iPad: Share (top right of Safari), Add to Home Screen, Add.
- **Receipts**: on screen, 80 mm roll, A4 and Share, with a QR code to the transaction on a block explorer (template in Settings).

## API overview

Everything is a named export of `@dogejs/shop` (no DOM is touched on import):

- `money`, `cart`: koinu and fiat conversion, formatting, keypad entry, quick items, the cart, tax (added or included) and tips.
- `rate`, `uri`, `sale`, `match`, `detect`: rates, the `dogecoin:` URI, the sale record and its states (Waiting, Seen, Confirming n of m, Paid, Underpaid, Expired), exact-amount matching and payments in parts, one polling round.
- `poll-plan`: the polling schedule and the free service budget (`nextCheckAt`, `checkNowAt`, `PollLedger`).
- `history`, `receipt`, `csv`, `totals`: the day report (totals, average, by hour), the close-the-day summary, receipts, CSV.
- `store`, `config`, `backup`, `pin`: browser storage (same keys since 0.1), settings, backup and restore, the staff PIN (PBKDF2-SHA256, a convenience lock).
- `servers`, `secrets`, `qr`, `demo`, `pwa`: server checks, the guard that refuses private keys and recovery phrases, QR drawing, demo data, install and wake-lock helpers.

`dist/shop.js` is the till itself (an IIFE), not an API.

## Screenshots

Real captures of the demo on the test network (made with `e2e/capture.py` and `e2e/webp.py`), in `site/images/shots/`:

- `shop-tablet.webp`: the till on an iPad in landscape (quick items and keypad, the current sale, Charge).
- `shop-tablet-qr.webp`: waiting for the payment on an iPad (the sale's items left, the QR code right).
- `shop-today.webp`: Today on an iPad (totals, by hour, the list).
- `shop-phone.webp`: the till on a phone.
- `shop-phone-qr.webp`: the customer view on a phone.
- `shop-paid.webp`: "Paid, thank you" on the customer view.
- `shop-receipt.webp`: a receipt with Share and Print.
- `card-shop.webp`: the home page card (tablet till beside a phone customer view).

## Tests

```sh
npm test          # 119 unit and jsdom tests
npm run typecheck
python3 shop-mode/e2e/matrix.py PORT   # device matrix in headless Chrome (strict server on PORT)
python3 shop-mode/e2e/layout.py PORT [OUT]  # 49 real iPad/phone viewport sizes: keypad shape, overlaps, Charge
python3 shop-mode/e2e/touch.py PORT [OUT]   # touch on iPad and iPhone profiles: Staff control, PIN, items, install
python3 shop-mode/e2e/pwa.py PORT SPARE_PORT
python3 shop-mode/site/icons.py        # redraws every icon size and launch image from one vector
```

## Status

Version 0.4.0, not published to npm. Tested with unit tests and in headless Chrome against simulated and fake servers. It has not been installed on a real iPad or iPhone, used with a real receipt printer, or used with a real payment. Without a server the seller confirms each payment in their own wallet.

## Licence

MIT, see [LICENSE](../LICENSE). DogeJS is an independent community project and is not affiliated with the Dogecoin Foundation.

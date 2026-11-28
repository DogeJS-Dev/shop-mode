# @dogejs/shop

> The full reference. The short overview, screenshots and status are in the [README](../README.md).

Shop mode: a point-of-sale screen for taking Dogecoin payments in person. You type the sale, it shows a payment QR code, and it turns green when the payment arrives. Plain static files: the page is one script, settings stay in the visitor's browser, and payments go straight to the seller's own address. The live page is at <https://dogejs.com/shop/>.

This package holds the source of that page and a small helper library (money maths, rates, the payment URI, sale matching, CSV export, server checks).

## Install

Not published to npm yet. Build it from this repository:

```sh
npm install
npm run build
```

When it is published: `npm install @dogejs/shop`. The page itself is `dist/shop.js`, a self-contained script that you serve from your own static host together with the page's HTML and CSS (the DogeJS site holds a copy).

## Quick example

```js
import { fiatToKoinu, formatDogeText } from '@dogejs/shop';

// 12.50 US dollars (1250 cents) at 0.20 US dollars per DOGE. The price is an integer in units of 1e-8.
const koinu = fiatToKoinu(1250n, 20_000_000n);
console.log(koinu, formatDogeText(koinu)); // 6250000000n 62.50
```

Money is always integer koinu (`bigint`) and fiat amounts are integer cents; there is no floating-point money.

## API overview

Everything is a named export of `@dogejs/shop` (no DOM is touched on import):

- `money`: koinu and fiat conversion (`fiatToKoinu`, `koinuToFiat`), formatting, the keypad entry helper and sale tags.
- `rate`: parsing and fetching a fiat price for DOGE, a rate feed, and a manual rate.
- `uri`, `sale`, `match`: the `dogecoin:` payment URI, the sale record, and matching incoming payments to sales by exact amount (a small tag of 1 to 99 koinu keeps simultaneous sales apart).
- `detect`, `servers`: payment detection through an Esplora-compatible server with a network check, and the list of community servers to choose from. 0.2.0: or through the free public service (BlockCypher, main network, opt-in in Settings; see CHANGELOG.md).
- `csv`, `totals`, `store`, `config`, `secrets`, `qr`, `demo`: export, daily totals, browser storage, settings, a guard that refuses private keys and recovery phrases, QR drawing and the demo data.

`dist/shop.js` is the page itself (an IIFE), not an API.

## Status

Version 0.2.0, not published to npm. Not audited. Tested with unit tests and in a headless browser against fake servers. It has not been used with a real Esplora or electrs-doge server (the community servers were unreachable during development), and nothing has been run against the real Dogecoin network. Without a server the page cannot see payments and the seller marks sales as paid by hand. The page can fetch a fiat exchange rate from CoinGecko and offers a short list of community servers and, for main network addresses, the free public service (BlockCypher, built from its captured responses, never used with a real payment); all are visible in its settings.

## Licence

MIT, see [LICENSE](../LICENSE). DogeJS is an independent community project and is not affiliated with the Dogecoin Foundation.

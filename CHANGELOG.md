# Changelog

Nothing has been published to npm yet, so 0.1.0 is not a published release. The date is when the first version was built.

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

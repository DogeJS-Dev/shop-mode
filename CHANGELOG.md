# Changelog

Nothing has been published to npm yet, so 0.1.0 is not a published release. The date is when the first version was built.

## 0.8.1 (2026-12-03)

### Changed
- The free public services are now a pool: Dogechain.com and SoChain are asked first, BlockCypher and Blockchair after. When one is at its limit or not answering, the next one answers, so the page keeps working. (backends 0.4.0)

## 0.8.0 (2026-12-01)

Five things a busy small shop asks for, each off or out of sight until wanted: sold out and stock, tables and tabs, refunds done properly, drag to reorder, and options on items; then ten pieces of polish from using it.

### Added
- **Sold out today** (`src/stock.ts`): press and hold a tile, then one tap. The tile turns grey, says Sold out and is not added (a tap says why); it counts only on the day it was set, so it ends by itself at midnight, and Close the day offers "Put them back on sale". Bulk "Sold out today" in the Catalogue.
- **Stock counts** (Settings > Selling, off by default): a count on an item or on each size; a sale takes from it, a cancelled sale gives it back; "3 left" on the tile from a chosen level (1, 3, 5, 10); at 0 the item is sold out unless "Sell when the count is at 0" is on (then the count goes below 0). Adding more than is left says "Only 2 Croissant left." **What ran out** on Today and Close the day. CSV column `stock`.
- **Tables and tabs** (`src/tabs.ts`, `src/ui-tabs.ts`; Settings > Selling, off by default): Park the sale on the till under a table number (one tap) or a name; another round for a table already open adds to it. "Tabs" in the bar (and in the full-screen bar) with a count; the list shows totals and how long each tab has been open; a tap brings it back (a sale on the till is parked first). A tab's "⋯": pay part of it (choose items and quantities: split by items), merge into another tab, rename, delete (two taps, Undo). Tabs are kept in the database (localStorage without one), survive a reload and are in backups (Merge keeps both sides' tabs). A charged tab closes; if that sale is cancelled it comes back. The sale records the tab's name (`tab`, shown in lists and the CSV).
- **Refunds paid from the shop's wallet** (`src/refund.ts`, `src/ui-refund.ts`): Refund on a paid sale: all (or what is left) or part, and the customer's address, typed, pasted or scanned (with a QR reader where the browser has one: not iPhone/iPad Safari), accepted as a bare address or a `dogecoin:` link, checked for the sale's network; a recovery phrase or key is refused and cleared. The DOGE goes back at the rate the customer paid (a full refund returns every koinu). The till shows a QR code and a `dogecoin:` link (Open wallet, Copy link) for the shop's own wallet, with one calm line: "The refund is paid from your shop's wallet. The till shows what to send." Then "I sent it"; where payments are checked, "Check it arrived" looks once on the chain through the configured service. "Later" leaves it open on the sale (Continue); "The refund was not paid" drops it. Refunds are appended to the sale (`refunds`: open, sent, seen, dropped, never removed; each step also in `log`) and never exceed what was paid. A refund receipt (share or print). Today and Close the day show **Refunds** and **After refunds** apart from the takings (counted on the day they were sent); the list says Refunded or Part refunded; the receipt lists Refunded under the total; the CSV gains `Refunded amount` and `Refunds`. "Refunded in cash or another way? Note it" keeps the 0.7 note.
- **Drag to reorder** (`src/drag.ts`): in Edit items, drag a tile by its dots (touch, pen or mouse); in the Catalogue, drag a row by its dots, or press and hold a category chip and drag it. The lifted item follows the finger, the others slide aside, the list scrolls near its edge; Escape puts it back. A swipe that does not start on the dots scrolls and never drags. The dots are buttons: the arrow keys move the item (Home, End), and the new place is announced. The arrows under each tile and the up/down buttons in the Catalogue are gone.
- **Options** (`src/options.ts`, `src/ui-options.ts`): option groups in the Catalogue (name; options with prices, 0 for no charge; required or optional; one choice or several; which items use it), shared by any number of items (also from an item's More options, and "Add options…" for ticked items). Tapping such an item opens a chooser: big toggles with their prices, sizes on the same sheet, the price on Add; when every group is optional Add is ready at once (one more tap skips them). The options travel on the cart line (`opts`, their own line), the customer screen and display window, the sale, the receipt ("+ Oat, Extra shot"), Close the day (**By option**), Repeat, tabs and the CSV (`Options` column; catalogue CSV `options` by group name).
- **Item photos** (`src/photos.ts`, optional): Edit item > More options > Photo: cut square at 320 px, a JPEG under 48,000 characters (at most 400 photos), kept in the new `photos` store and in backups (not in CSV files or transfer codes). The tile shows the picture with the name and price on a soft shade.
- **Receipt as a picture**: Image on the receipt: a PNG (1200 px wide) through the share sheet where the device shares files, else saved.

### Changed
- Data: IndexedDB version 2 (adds `photos`) and data schema 2. Before the schema moves on, a full safety copy is written to `snapshots` and read back (Settings > Your data offers it quietly as "Copy from before the update", opened like a restore with a preview); if that fails, nothing changes, the till works at schema 1 and tries again next time. Every new field is optional, so no record is rewritten. Backups stay version 2 (`app: 0.8.0`) with optional `groups`, `tabs`, `photos`: 0.7 can still restore a 0.8 file (without those). Transfer codes carry option groups. Tested with real 0.7.0 data (`test/fixtures/shop-0.7.0-idb.json`, `shop-0.7.0-backup.json`, made by the 0.7.0 build in Chrome) and, in `e2e/v8.py`, the real 0.7.0 build upgraded in place.
- The sale's lines remember the item and size (`ref`): stock counts and reports by category use it.
- Polish: photo tiles; the stock label sits at the tile's bottom right and never covers the name; an empty day on the till says "No sales yet today" (was "$0.00 · 0 sales" and a paragraph); a phone on its side shows two full rows of tiles (the tip line and the Items heading step aside, the tool buttons become icons); the full-screen bar no longer shows a disabled "No items yet" button; the Paid moment sends one soft green ring out from the tick and the amount rises in (none with reduced motion); the tip line says "press and hold an item to change it or mark it sold out"; the refund amount stays on one line; every new sheet checked in dark mode and at 5 sizes.
- Fixed: lifting the finger after a press-and-hold could close the sheet it opened (seen with touch in Chrome); the click it makes is ignored for a moment.
- Tests: 195 to 222 (new `test/v8.test.ts`; changed on purpose: three CSV header/row checks for the new columns, the 0.5 move now starts at schema 2, Edit items reorders with the grip's arrow keys). New `e2e/v8.py`.

## 0.7.0 (2026-11-30)

A third sweep for a till a small shop uses every day: big tiles, a two-minute setup, a customer screen with the shop's own logo, receipts and reports people need, and a calm screen when payment checking pauses.

### Added
- **Full screen items, sized like a real till** (`src/full.ts`): 3 to 6 columns by width (2 on very narrow screens; one fewer with Larger text), rows that fill the height, tiles 92 to 200 px tall with 15 to 24 px names, a stronger category colour; more items than fit become pages (swipe, or the arrows and dots), so tiles never shrink as the catalogue grows. The slim bar lists the sale's lines with "−" (the last one removes the line, with Undo) and "Repeat last sale" when it is empty. The device remembers full screen (`ui.fullItems`); the back gesture (Android) and Escape leave it.
- **"What do you sell?"** on the first run (`src/starter.ts`): Cafe, Bakery, Market stall, Barber or salon, Bar, Shop or other, each a starter catalogue (10 to 13 items in 3 to 5 categories, favourites, sizes) in the shop's currency, in one tap. Items and categories carry `sample: true`; "Remove sample items" (on the till until the first sale, then in Edit items) takes away the ones not edited since, with Undo. Replaces the three suggestions.
- **Undo** for Clear sale and for a line taken off the sale (6 seconds).
- **Barcode scanners** (`src/scan.ts`): keys arriving less than 40 ms apart and ending with Enter are read as a code; the item with that code is added and the scanned digits never reach the amount. Item codes can be 24 characters (were 12).
- **Customer screen**: the shop's logo (Settings > Shop > Logo, picked on the device, drawn at 256 px, kept in `localStorage` `dogejs.shop.logo` and in backups), three steps (Waiting for payment, Payment seen, Paid), and the receipt's last line as the thank-you line.
- **Customer display window** (`?display`, `src/display.ts`) for a second monitor on the same computer: welcome, the sale as it is rung up (with tax and discount), the QR code and amount, Paid. It follows the till over a `BroadcastChannel` and keeps nothing. Settings > Selling > Customer display. A second tablet or phone cannot be the display (no server in between); the product page and Settings say so.
- **Receipts**: logo, a tax or business number line (Settings > Receipts), Email (opens the device's mail app with the receipt text); the item price sits at the right edge.
- **Reports**: By category on Close the day and on the week/month summaries (names looked up in the catalogue, the rest as Other); **This week** and **This month** on Today (totals, tips, tax, by category, item, staff and day; share or print).
- **Settings**: Left-handed layout (sale and Charge on the left, items on the right, the full-screen bar mirrored), Vibrate when paid (phones that can; on by default, a double buzz), and **Advanced** (one closed section: payment checking and the free service, confirmations, next sale timing, your own server, sale timeout, exchange rate and price buffer, transaction link, language). A link into Advanced opens it.
- Delete all sales shows the last backup with **Back up first**; Close the day shows **Back up now** as a button.

### Changed
- Payment checking paused (the free allowance, or a server not answering) or offline: a calm grey line, "Checking paused. Ask to see "Sent" on the customer's phone, then tap Mark as paid. Why?" (the reason in Why? and the line's title), and the bar pill says "Checking paused" (was a red "Server problem" and a yellow box). A till with no automatic checking by choice says "You confirm each payment: check your wallet, then tap Mark as paid."
- Settings says, with the free service in use: "The free checking covers about 100 to 150 sales a day. Busier shops can use their own server (Advanced)."
- The first screen's practice mode is called "Practice first" ("No address needed. Nothing here is real money.").
- The install card echoes the app icon's purple around the icon (nothing else in the till changes colour).
- Tile names no longer squeeze under the price in the normal till; the paid panel on the staff side turns green.
- Backups say `app: 0.7.0`; they may include `logo`. Settings gain `taxNumber`, `leftHand`, `buzz` (defaults for older settings).
- Tests: 170 to 195; new `e2e/v7.py` (44 checks in Chrome).

## 0.6.0 (2026-11-30)

A catalogue and a real item picker, staff names, every word in one table, and data that lasts: the shop now keeps its data in IndexedDB, with backups people actually make.

### Added
- **Catalogue**: categories (name, colour, order) and items with category, short code, sizes with their own prices, "ask the price each time" (open price), favourite and hidden flags; the catalogue order is the till order. Up to 2,000 items (was 24 quick items).
- **The till**: a tab bar (Favourites first, then the categories, Other, All), a search by name, size or code (Enter adds the first match), quantity badges that count all sizes, tiles that shrink when a tab has many items, and **Full screen items**: the whole screen is the picker with a slim bar (items, total, Charge); the sale takes the screen when charged and full screen comes back for the next sale (Escape leaves it). A size picker and an open-price sheet appear when such an item is tapped. "+ Add item" leads only while the catalogue is small.
- **Catalogue manager** (Edit items > Catalogue, or Settings > Selling): categories (add, rename, colour, earlier/later, delete keeping the items), item list with search, add, edit, duplicate, up/down; ticked items can be moved to a category, have prices changed by a percentage (rounded to the cent; sizes too), be made favourite, hidden or shown, or deleted (two taps). **CSV export and import** with a preview (added, updated, skipped lines with the reason; merge or replace); columns documented in `src/catalogue.ts` and on the import screen; formula cells defused both ways.
- **Staff** (off by default): named people with an optional 4-digit PIN each and a manager or staff role; "Who is serving?" in the bar; the name goes on the sale (`staff`), the receipt ("Served by"), the sale list, the day and month reports ("By staff"). With "Only managers can change things" on, Settings, the catalogue, discounts, refund notes and deleting sales need a manager's PIN (only possible once a manager has a PIN). PINs are hashed like the shop PIN and left out of backup files.
- **Translation-ready**: every visible string is in `src/strings/en.ts` (one typed table, 772 keys); `t(key, vars)` fills `{names}` and chooses plural forms with `Intl.PluralRules`; numbers, dates and times go through `Intl` (with English, in the device's regional format, as before). Settings > Appearance > Language (English is the only language shipped). `test/strings.test.ts` fails when visible text is written into the UI code, when a key is missing, or when a key is unused.
- **IndexedDB storage** (`src/db.ts`): database `dogejs-shop`, schema 1, stores `kv` (config, catalogue, meta), `sales` (indexes createdAt, status), `archive`, `snapshots`. The till keeps the settings, the catalogue and the last 7 days of sales in memory and reads older days when shown; writes go in order in the background; only changed sales are written.
- **The move from 0.5**: the first open copies the localStorage settings, items and every sale into the database, reads each record back and compares it, and only then records the move (`meta`); the old copy stays and is removed only after 30 days and a backup since. Any difference: nothing is recorded and the till keeps working from localStorage. Sales a stale 0.5 tab adds later are brought over at the next open. Tested with real 0.5.0 data (`test/fixtures/`, made by the 0.5.0 build).
- **Every change to a sale is added to its history** (`log`: time, event, who served, note) and `updatedAt`; the sale's details show it. Restores keep the copy that got further.
- **Your data** (Settings): backups first (last backup "3 days ago", Back up, Restore, reminders every day/3 days/week/2 weeks/never), storage status ("protected by the browser" / "not protected: back up regularly") with space used and "Ask the browser to keep it" (`navigator.storage.persist()`, also asked by itself after setup, the first paid sale and when the installed app opens), on Chrome and Edge for computers a **backup folder** written at every Close the day, a **transfer code** (settings and catalogue as text), **monthly reports** (CSV, printed summary with by day/item/staff), all sales as CSV, **Archive** of months older than 3 months (still searched, exported, backed up), **Check saved data**, and **Undo the last restore** (safety copies).
- **Restore** shows the file next to the till (shop, items, categories, sales and their dates) and offers Merge or Replace; a safety copy is taken first.
- **Install first** on iPhone and iPad in a Safari tab: the first screen says "Install Shop first so your products and sales are kept" (with "Set up here in Safari anyway"); a till already set up in Safari shows a slim "This shop is kept in Safari only. Move it to the app" line with a three-step guide (backup file or transfer code, install, restore). The installed app's first screen leads with "Restore from backup" and "Paste a transfer code".
- **Today**: earlier days are read from the database (also archived months); "All days" searches every sale, newest first (200 at a time). Close the day shows the last backup and saves to the backup folder.
- **Two tabs** of the same till: both say so (BroadcastChannel).
- A self-check on open: records that cannot be read are counted and a notice offers Restore.

### Changed
- The customer screen no longer says "When you have paid, show your wallet at the counter." when payments are confirmed by hand (the staff are there; the green screen says Paid).
- A new version waits until the till has been idle for 20 seconds (no sale, nothing typed, no dialog) and then starts by itself; the bar says "A new version is ready. It starts by itself when the till is idle." with Reload.
- Exchange rate: once a minute while a sale is being built or charged, every 5 minutes when idle (was every minute all day), never while hidden or offline.
- When the first exchange rate arrives the item grid is drawn at once (before, items priced in the shop's currency appeared only after a reload).
- Storage full shows "This device is out of storage space ..." with Back up now; the till goes on working and the notice goes when writes succeed again.
- Backup files are version 2 (categories, staff without PINs, every sale, one per line, up to 150 MiB); 0.3 to 0.5 files restore as before. No 2,000-sale limit any more (it stays only without IndexedDB).
- `Store.open(storage, db, now)` (async) is the new way to open the store; `new Store(storage)` still works from localStorage.
- Tests: 136 to 170; new `e2e/data.py` (real IndexedDB in Chrome: the 0.5 move, 50,000 sales, 6 hours on the customer view, midnight, two tabs).

## 0.5.0 (2026-11-29)

A pass to make a full day at the counter faster and safer.

### Added
- **The next sale starts by itself.** After Paid (or Marked paid) the till and the customer screen show "Next sale in 8 s" and then clear themselves for the next customer. Settings > Payments > "Next sale starts": after 5, 8 (default) or 15 seconds, or when you tap New sale. "Stay on this sale" stops the countdown; it also waits while a dialog such as the receipt is open.
- **Last sale, one tap away.** The empty till shows "Last sale $15.71 · Receipt · Repeat": the receipt of the sale that just went, and Repeat, which rings up the same items again (current items at today's price; other lines as sold).
- **Discounts**: "Discount" beside the note on the current sale. 5, 10, 15 or 20% in one tap, or a percentage or an amount typed in; shown with a × to remove. It comes off the items before tax, and the tip percentages are worked out on what is left. Stored on the sale (`discount`, `discountLabel`) and shown on the sale screen, receipts (screen, print, text), the CSV (new last column "Discount") and the day report. With a staff PIN, giving a discount asks for it.
- **Part payments ask only for the rest.** When less than the amount arrives, the staff and customer QR codes and the payment link ask only for what is missing ("5 DOGE still to pay, of $13.80"); the parts add up as before, so the sale completes. Before, the QR kept asking for the whole amount and a customer who scanned again paid twice. The buttons say "Accept as paid" for part or over payments; the customer screen says "Part of your payment arrived. Please scan again to send the rest."
- **Today**: totals by item (most sold first, with amounts), discounts and "Marked by hand" in the figures; a search box (items, note, amount, sale number, transaction) and filters All / Paid / Unpaid / Refunded. The printed and shared day summary ends with the items sold and counts paid sales seen on the network.
- **Backup reminder**: Today says "Last backup: never / 9 days ago · Back up now" when there are sales not in a backup (first after a day or 20 sales, then weekly). From 1800 sales it warns that this browser keeps the latest 2000 and offers a backup. Backups record when they were made (`dogejs.shop.ui`: `backupAt`, `backupSales`).
- **Price buffer** (Settings > Exchange rate, off by default): +0.5%, +1% or +2% on the DOGE amount of each sale, to cover price moves while the customer pays. The rate frozen on the sale already includes it (`bufferedRate`), so a receipt's DOGE amount and rate agree; `bufferBp` is kept on the sale. The till's rate line says "+1% buffer" while it is on.
- **Larger text** and **High contrast** (Settings > Appearance).
- The customer screen shows the receipt line (address, website) under the shop name.
- `tools/make-icons.py --app shop SOURCE` (outside this package) regenerates every icon file of the till from one square image.

### Changed
- Offline, the line above Charge says that sales are saved on this device and nothing needs to sync later.
- The phone's cart chip says "3 items ›" (it showed the subtotal beside a different, taxed total).
- Settings: the section bar stays solid while the page scrolls under it (text showed through); "The screen turns green" choices are shorter ("When seen", "1 confirmation", "3 confirmations") so they are not cut off.
- Settings section links (Shop, Payments, ... Data) scroll only the settings body: before, they also scrolled the dialog itself, hiding its title and close button, and the section's heading sat under the bar. The tax mode select no longer sticks out of the dialog.
- Tapping an item updates its quantity badge in place instead of redrawing the grid (faster on older iPads).
- `totalsOf(subtotal, tax, tip, discount?)` returns a `discount` field (0 without one). Sale state texts for part and over payments changed (see above).
- Tests: 119 to 136; `e2e/touch.py` gains discount, next-sale, Repeat and Today checks by finger (109 to 129).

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

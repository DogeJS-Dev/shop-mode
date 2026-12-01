"""Shop 0.8 in a real browser (headless Chrome on the strict server).
Usage: python3 e2e/v8.py PORT SPARE_PORT [OUTDIR]

  1. Device matrix (phone, phone landscape, iPad portrait and landscape, desktop; light and dark): with tabs, stock
     counts, options and photos on, the till, the option chooser, Park, Tabs, a tab's More, and every refund step
     fit the screen (no sideways scrolling, the main button visible), new controls are at least 44 x 44 px, and
     there are no console errors.
  2. Sold out: press and hold, one tap; the tile is grey and not added. Stock: "2 left", blocked at 0.
  3. Drag to reorder by touch (iPad: a finger on the grip) and by mouse (Catalogue rows); a finger swiping the
     grid away from a grip scrolls and moves nothing; the grip's arrow keys move items; a category moves by
     press-and-hold.
  4. Tabs survive a reload; a tab charged is closed.
  5. A real 0.7.0 till (the 0.7.0 build, its IndexedDB at version 1, sales, a refund note, a cart) is opened by
     0.8 on the same origin: the database goes to version 2, the data to schema 2 with a safety copy first, and
     every sale, item and setting is still there.
The exchange rate and the free service are answered by local fakes; nothing leaves the machine."""
import json, os, re, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

PORT, SPARE = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else None
SITE = '../website/site'
OLD = os.environ.get('SHOP_070', '/path/to/dogejs')
B = f'http://127.0.0.1:{PORT}/shop/app/'
ADDR = 'DCre8zdBPGGqin7Yzz2X3SEGGAJz8DJRev'
CUST = 'DCFsavAxhCh4zCkhXjyMzb47v3Zfk4ffft'
H = {'content-type': 'application/json', 'access-control-allow-origin': '*'}
RATE = '{"dogecoin":{"usd":0.2,"cad":0.28,"eur":0.19,"gbp":0.16,"aud":0.31,"last_updated_at":1795838231}}'
PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=='
ok_all = True

def check(name, cond, detail=''):
    global ok_all
    ok_all = ok_all and bool(cond)
    print(('ok   ' if cond else 'FAIL ') + name + (f'  ({detail})' if detail else ''))

def fakes(c):
    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers=H))
    def bc(route):
        u = route.request.url
        if u.rstrip('/').endswith('/doge/main'):
            return route.fulfill(status=200, headers=H, body=json.dumps({'name': 'DOGE.main', 'height': 5480001, 'hash': 'ab' * 32, 'time': '2026-11-29T15:00:00Z'}))
        m = re.search(r'/addrs/([^/?]+)', u)
        return route.fulfill(status=200, headers=H, body=json.dumps({'address': m.group(1) if m else '', 'final_n_tx': 0, 'txs': [], 'balance': 0, 'unconfirmed_balance': 0, 'final_balance': 0, 'n_tx': 0, 'unconfirmed_n_tx': 0, 'total_received': 0, 'total_sent': 0}))
    c.route('**/api.blockcypher.com/**', bc)

CFG = {"version": 2, "address": ADDR, "network": "mainnet", "currency": "USD", "shopName": "Corner Coffee", "serverChosen": False, "manualRates": {}, "taxBp": 825, "tips": False, "tabs": True, "stock": True}
CATS = [{"id": "c1", "name": "Coffee", "colour": "yellow"}, {"id": "c2", "name": "Food", "colour": "red"}, {"id": "c3", "name": "Drinks", "colour": "blue"}]
GROUPS = [{"id": "gm", "name": "Milk", "required": True, "multi": False, "options": [{"id": "w", "name": "Whole", "price": "0"}, {"id": "o", "name": "Oat", "price": "50"}, {"id": "s", "name": "Soy", "price": "50"}]},
          {"id": "gx", "name": "Extras", "required": False, "multi": True, "options": [{"id": "x", "name": "Extra shot", "price": "100"}, {"id": "v", "name": "Vanilla", "price": "60"}]}]
NAMES = ['Flat white', 'Latte', 'Espresso', 'Croissant', 'Muffin', 'Banana bread', 'Tea', 'Juice', 'Cookie', 'Bagel', 'Scone', 'Brownie']
ITEMS = [{"id": f"i{k}", "name": n, "price": str(300 + k * 25), "currency": "USD", "colour": "", "category": "c1" if k < 3 else "c2" if k < 6 else "c3"} for k, n in enumerate(NAMES)]
ITEMS[0]['groups'] = ['gm', 'gx']; ITEMS[1]['groups'] = ['gx']
ITEMS[3]['stock'] = 2

def seed(c, extra=None):
    cfg = {**CFG, **(extra or {})}
    c.add_init_script("if(!sessionStorage.v8){localStorage.clear();"
                      f"localStorage.setItem('dogejs.shop.config',{json.dumps(json.dumps(cfg))});"
                      f"localStorage.setItem('dogejs.shop.items',{json.dumps(json.dumps(ITEMS))});"
                      f"localStorage.setItem('dogejs.shop.categories',{json.dumps(json.dumps(CATS))});sessionStorage.v8=1}}")

def open_till(br, w, h, touch=True, dark=False, extra=None):
    c = br.new_context(viewport={'width': w, 'height': h}, has_touch=touch, service_workers='block', color_scheme='dark' if dark else 'light')
    fakes(c); seed(c, extra)
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
    pg.reload(wait_until='networkidle'); pg.wait_for_timeout(400)
    pg.evaluate(f"(() => {{ __shop.saveGroups({json.dumps(GROUPS)}); __shop.savePhoto('i2', {json.dumps(PHOTO)}); __shop.saveItems(__shop.items.map(i => i.id === 'i2' ? {{...i, photo: true}} : i)); __shop.render(); }})()")
    if pg.is_visible('#sh-tab-items'): pg.click('#sh-tab-items')
    if pg.is_visible('[data-tab="*all"]'): pg.click('[data-tab="*all"]')
    pg.wait_for_timeout(150)
    return c, pg, errs

def overflow(pg):
    return pg.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1 || [...document.querySelectorAll('dialog[open]')].some(d => d.scrollWidth > d.clientWidth + 1)")

def visible_in_view(pg, sel):
    return pg.evaluate("""(sel) => { const n = document.querySelector(sel); if (!n) return false; const r = n.getBoundingClientRect();
      return r.width > 0 && r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1; }""", sel)

def small(pg, sel):
    return pg.evaluate("""(sel) => [...document.querySelectorAll(sel)].filter(n => { const r = n.getBoundingClientRect(); return r.width > 0 && (r.width < 43.5 || r.height < 43.5); })
        .map(n => (n.id || n.className) + ' ' + Math.round(n.getBoundingClientRect().width) + 'x' + Math.round(n.getBoundingClientRect().height))""", sel)

def shot(pg, name):
    if OUT: pg.screenshot(path=f'{OUT}/{name}.png')

def touch_drag(pg, x0, y0, x1, y1, steps=12, hold=0):
    cdp = pg.context.new_cdp_session(pg)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
    if hold: pg.wait_for_timeout(hold)
    for k in range(1, steps + 1):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + (x1 - x0) * k / steps, 'y': y0 + (y1 - y0) * k / steps}]})
        pg.wait_for_timeout(16)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    pg.wait_for_timeout(250)

def center(pg, sel):
    b = pg.locator(sel).first.bounding_box()
    return b['x'] + b['width'] / 2, b['y'] + b['height'] / 2

with sync_playwright() as p:
    br = p.chromium.launch(channel='chrome')
    sizes = [('phone', 393, 852), ('phone-landscape', 852, 393), ('ipad-portrait', 820, 1180), ('ipad', 1180, 820), ('desktop', 1440, 900)]
    NEW = '.sh-item-grip, .sh-tablebtn, .sh-optbtn, .sh-tabopen, .sh-tabmore, #sh-park, .sh-soldout, #sh-tabs, #sh-fulltabs, #sh-rf-next, #sh-rf-paste, #sh-rf-sent, #sh-rf-later, #sh-rf-open, #sh-rf-copy, #sh-opt-add, #sh-park-go'
    for name, w, h in sizes:
        for dark in ((False, True) if name in ('phone', 'ipad') else (False,)):
            tag = name + (' dark' if dark else '')
            c, pg, errs = open_till(br, w, h, touch=name != 'desktop', dark=dark)
            smalls = []
            check(f'{tag}: till fits (no sideways scroll)', not overflow(pg))
            pg.click('[data-item="i0"]'); pg.wait_for_timeout(200)
            check(f'{tag}: chooser Add is on screen', visible_in_view(pg, '#sh-opt-add'))
            check(f'{tag}: chooser fits', not overflow(pg))
            smalls += small(pg, NEW)
            shot(pg, f'v8-{name}{"-dark" if dark else ""}-chooser')
            pg.click('[data-opt="o"]'); pg.click('#sh-opt-add'); pg.wait_for_timeout(150)
            line = pg.evaluate("__shop.cart.lines[0] && [__shop.cart.lines[0].name, __shop.cart.lines[0].unit.toString(), (__shop.cart.lines[0].opts || []).map(o => o.name).join()]")
            check(f'{tag}: the line carries the option', line == ['Flat white', '350', 'Oat'], str(line))
            if not pg.is_visible('#sh-park'):
                pg.click('#sh-cartchip' if pg.is_visible('#sh-cartchip') else '#sh-fullbar-cart'); pg.wait_for_timeout(200)
                pg.click('#sh-park-sheet')
            else:
                pg.click('#sh-park')
            pg.wait_for_timeout(200)
            check(f'{tag}: Park sheet fits, numbers on screen', visible_in_view(pg, '[data-table="12"]') and not overflow(pg))
            smalls += small(pg, NEW)
            pg.click('[data-table="3"]'); pg.wait_for_timeout(200)
            pg.click('#sh-tabs'); pg.wait_for_timeout(200)
            check(f'{tag}: Tabs list fits', visible_in_view(pg, '.sh-tabopen') and not overflow(pg))
            smalls += small(pg, NEW)
            shot(pg, f'v8-{name}{"-dark" if dark else ""}-tabs')
            pg.click('.sh-tabmore'); pg.wait_for_timeout(200)
            check(f'{tag}: a tab\'s More fits', not overflow(pg))
            pg.click('#sh-tab-back'); pg.click('.sh-tabopen'); pg.wait_for_timeout(200)
            # the tab's sale is charged and marked paid, then refunded
            if pg.is_visible('#sh-charge'): pg.click('#sh-charge')
            else: pg.click('#sh-fullbar-charge')
            pg.wait_for_timeout(300); pg.click('#sh-mark'); pg.wait_for_timeout(300); pg.click('#sh-new'); pg.wait_for_timeout(200)
            check(f'{tag}: the charged tab is closed', pg.evaluate('__shop.tabs.length') == 0)
            pg.click('#sh-sales'); pg.wait_for_timeout(300); pg.click('#sh-list .sh-row'); pg.wait_for_timeout(200)
            pg.click('#sh-d-refund'); pg.wait_for_timeout(200)
            check(f'{tag}: refund step 1 fits; Next on screen', visible_in_view(pg, '#sh-rf-next') and not overflow(pg))
            pg.fill('#sh-rf-addr', CUST); pg.dispatch_event('#sh-rf-addr', 'input'); pg.wait_for_timeout(100)
            smalls += small(pg, NEW)
            pg.click('#sh-rf-next'); pg.wait_for_timeout(200)
            check(f'{tag}: refund step 2 fits; QR and "I sent it" on screen', visible_in_view(pg, '#sh-rf-sent') and pg.evaluate("document.querySelector('.sh-rf-qr').getBoundingClientRect().width >= 140") and not overflow(pg))
            smalls += small(pg, NEW)
            shot(pg, f'v8-{name}{"-dark" if dark else ""}-refund')
            pg.click('#sh-rf-sent'); pg.wait_for_timeout(200)
            check(f'{tag}: refund recorded', pg.evaluate("__shop.sales[0].refunds[0].state") == 'sent')
            pg.click('#sh-rf-done'); pg.wait_for_timeout(200)
            check(f'{tag}: new controls at least 44 x 44', not smalls, '; '.join(sorted(set(smalls)))[:300])
            check(f'{tag}: no console errors', not errs, '; '.join(errs[:3]))
            c.close()

    # 2. sold out and stock on an iPad, by touch
    c, pg, errs = open_till(br, 1180, 820)
    x, y = center(pg, '[data-item="i4"]')
    cdp = pg.context.new_cdp_session(pg)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]}); pg.wait_for_timeout(750)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); pg.wait_for_timeout(300)
    check('press and hold opens the sheet with "Sold out today" first', pg.is_visible('#sh-it-soldout'))
    pg.tap('#sh-it-soldout'); pg.wait_for_timeout(250)
    check('the tile is grey and says so', 'is-out' in pg.get_attribute('[data-item="i4"]', 'class') and pg.text_content('[data-item="i4"] .sh-item-stock') == 'Sold out')
    pg.tap('[data-item="i4"]', force=True); pg.wait_for_timeout(150)
    check('a sold-out tile is not added', pg.evaluate('__shop.cart.lines.length') == 0)
    for _ in range(3): pg.tap('[data-item="i3"]'); pg.wait_for_timeout(80)
    check('stock: 2 left, the third is refused', pg.evaluate('__shop.cart.lines[0].qty') == 2 and 'Only 2' in (pg.text_content('#sh-undo') or ''))
    pg.reload(wait_until='networkidle'); pg.wait_for_timeout(400)
    check('sold out is kept after a reload', pg.evaluate("__shop.items.find(i => i.id === 'i4').soldOut > 0"))

    # 3. drag to reorder by touch on the till grid (Edit mode)
    if pg.is_visible('[data-tab="*all"]'): pg.tap('[data-tab="*all"]')
    pg.evaluate("__shop.clearSale(false)")
    pg.tap('#sh-items-edit'); pg.wait_for_timeout(250)
    before = pg.evaluate("__shop.items.map(i => i.id).join()")
    # a swipe across the grid away from the grips moves nothing
    gx, gy = center(pg, '[data-item="i6"]')
    touch_drag(pg, gx + 30, gy, gx + 30, gy - 160)
    check('a swipe on the tiles (not a grip) moves nothing', pg.evaluate("__shop.items.map(i => i.id).join()") == before)
    x0, y0 = center(pg, '[data-grip="i8"]'); x1, y1 = center(pg, '[data-item="i0"]')
    touch_drag(pg, x0, y0, x1 - 20, y1, steps=16)
    order = pg.evaluate("__shop.items.map(i => i.id)")
    check('a finger on the grip drags Cookie to the front', order[0] == 'i8', ','.join(order[:4]))
    shot(pg, 'v8-drag-done')
    pg.focus('[data-grip="i8"]'); pg.keyboard.press('ArrowDown'); pg.wait_for_timeout(150)
    check('the grip\'s arrow keys move it back one place', pg.evaluate("__shop.items.map(i => i.id)")[1] == 'i8')
    # Catalogue: mouse drag a row, press-and-hold a category
    pg.tap('#sh-items-catalogue'); pg.wait_for_timeout(400)
    c.close()
    c, pg, errs2 = open_till(br, 1440, 900, touch=False)
    pg.click('#sh-items-edit'); pg.click('#sh-items-catalogue'); pg.wait_for_timeout(400)
    pg.locator('[data-catgrip="i11"]').scroll_into_view_if_needed(); pg.wait_for_timeout(150)
    a = pg.locator('[data-catgrip="i11"]').bounding_box()
    # Up by two and a half rows (rows are 60 px), slowly, the way a hand moves.
    pg.mouse.move(a['x'] + 20, a['y'] + 20); pg.mouse.down()
    for k in range(1, 26): pg.mouse.move(a['x'] + 30, a['y'] + 20 - 6 * k); pg.wait_for_timeout(16)
    pg.wait_for_timeout(200); pg.mouse.up(); pg.wait_for_timeout(300)
    order = pg.evaluate("__shop.items.map(i => i.id)")
    check('mouse drag in the Catalogue moves Brownie up two places', order.index('i11') <= 9, ','.join(order[-4:]))
    c.close()
    c, pg, errs3 = open_till(br, 1180, 820)
    pg.tap('#sh-items-edit'); pg.tap('#sh-items-catalogue'); pg.wait_for_timeout(400)
    x0, y0 = center(pg, '.sh-catchip[data-cat="c3"]'); x1, y1 = center(pg, '.sh-catchip[data-cat="c1"]')
    touch_drag(pg, x0, y0, x1 - 30, y1, steps=14, hold=520)
    cats = pg.evaluate("__shop.categories.map(c => c.id)")
    check('press and hold a category, drag: it moves to the front', cats[0] == 'c3', ','.join(cats))
    check('no console errors (sold out, drag)', not (errs + errs2 + errs3), '; '.join((errs + errs2 + errs3)[:3]))
    c.close()

    # 4. tabs survive a reload
    c, pg, errs = open_till(br, 820, 1180)
    pg.tap('[data-item="i5"]'); pg.wait_for_timeout(100)
    pg.evaluate("__shop.parkCart('Window seat')")
    pg.reload(wait_until='networkidle'); pg.wait_for_timeout(500)
    check('tabs survive a reload', pg.evaluate("__shop.tabs.map(t => t.name).join()") == 'Window seat' and pg.text_content('#sh-tabs-n') == '1')
    # the receipt as a picture (no share sheet here, so it is saved)
    pg.tap('.sh-tabsbtn'); pg.tap('.sh-tabopen'); pg.wait_for_timeout(150)
    pg.tap('#sh-charge'); pg.wait_for_timeout(300); pg.tap('#sh-mark'); pg.wait_for_timeout(300); pg.tap('#sh-receipt'); pg.wait_for_timeout(300)
    with pg.expect_download() as dl:
        pg.tap('#sh-rc-image')
    d = dl.value
    path = d.path()
    head = open(path, 'rb').read(24) if path else b''
    import struct
    wh = struct.unpack('>II', head[16:24]) if len(head) >= 24 else (0, 0)
    check('the receipt saves as a PNG picture', d.suggested_filename.startswith('receipt-') and head[:8] == b'\x89PNG\r\n\x1a\n' and wh[0] == 1200, f'{d.suggested_filename} {wh}')
    if OUT: shutil.copy(path, f'{OUT}/v8-receipt.png')
    check('no console errors (tabs, receipt image)', not errs, '; '.join(errs[:3]))
    c.close()

    # 5. the real 0.7.0 build, then 0.8 on the same origin
    tmp = tempfile.mkdtemp(prefix='shop-v8-')
    site = os.path.join(tmp, 'site')
    shutil.copytree(SITE, site, ignore=shutil.ignore_patterns('*.webp', '*.jpg', 'wallet', 'x'))
    shutil.rmtree(os.path.join(site, 'shop/app')); shutil.copytree(OLD, os.path.join(site, 'shop/app'))
    srv = subprocess.Popen([sys.executable, 'tools/strict_server.py', site, SPARE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        U = f'http://127.0.0.1:{SPARE}/shop/app/'
        c = br.new_context(viewport={'width': 1180, 'height': 820}, service_workers='block')
        fakes(c)
        c.add_init_script("if(!sessionStorage.v8){localStorage.clear();"
                          f"localStorage.setItem('dogejs.shop.config',{json.dumps(json.dumps({**CFG, 'tabs': None, 'stock': None}))});"
                          f"localStorage.setItem('dogejs.shop.items',{json.dumps(json.dumps([{k: v for k, v in i.items() if k not in ('groups', 'stock')} for i in ITEMS]))});"
                          f"localStorage.setItem('dogejs.shop.categories',{json.dumps(json.dumps(CATS))});sessionStorage.v8=1}}")
        pg = c.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(U, wait_until='networkidle'); pg.wait_for_timeout(400); pg.reload(wait_until='networkidle'); pg.wait_for_timeout(500)
        v070 = pg.evaluate("document.querySelector('script[src*=shop]').src")
        if pg.is_visible('[data-tab="*all"]'): pg.click('[data-tab="*all"]')
        for ids in (['i2', 'i3'], ['i4'], ['i5', 'i5']):
            for i in ids: pg.click(f'[data-item="{i}"]')
            pg.click('#sh-charge'); pg.wait_for_timeout(300); pg.click('#sh-mark'); pg.wait_for_timeout(200); pg.click('#sh-new'); pg.wait_for_timeout(200)
        pg.evaluate("__shop.applyUpdates([{ saleId: __shop.sales[1].id, event: { type: 'refund', at: Date.now(), note: 'cash' } }])")
        pg.click('[data-item="i6"]'); pg.wait_for_timeout(300)
        pg.evaluate("__shop.deps.store.flush()"); pg.wait_for_timeout(300)
        old_sales = pg.evaluate("JSON.stringify(__shop.sales)")
        old_items = pg.evaluate("JSON.stringify(__shop.items)")
        old_ver = pg.evaluate("new Promise(r => { const q = indexedDB.open('dogejs-shop'); q.onsuccess = () => { const v = q.result.version; q.result.close(); r(v); }; })")
        check('0.7.0 build made its database at version 1', old_ver == 1, v070)
        # The update arrives: the 0.8 files on the same origin
        shutil.rmtree(os.path.join(site, 'shop/app')); shutil.copytree(os.path.join(SITE, 'shop/app'), os.path.join(site, 'shop/app'))
        pg.reload(wait_until='networkidle'); pg.wait_for_timeout(800)
        info = pg.evaluate("""new Promise(r => { const q = indexedDB.open('dogejs-shop'); q.onsuccess = () => { const db = q.result;
            const tx = db.transaction(['kv', 'snapshots']); const m = tx.objectStore('kv').get('meta'); const s = tx.objectStore('snapshots').getAll();
            tx.oncomplete = () => { const out = { version: db.version, stores: [...db.objectStoreNames], meta: m.result, snaps: s.result.map(x => [x.reason, x.text.length]) }; db.close(); r(out); }; }; })""")
        check('0.8 upgraded the database to version 2 (photos store added)', info['version'] == 2 and 'photos' in info['stores'], str(info['stores']))
        check('data schema 2, with a safety copy taken first', info['meta']['schema'] == 2 and info['snaps'] and info['snaps'][0][0] == 'upgrade', json.dumps(info['meta']))
        check('every 0.7 sale is still there, unchanged', pg.evaluate("JSON.stringify(__shop.sales)") == old_sales)
        check('every item is still there', pg.evaluate("JSON.stringify(__shop.items)") == old_items)
        check('the sale in progress came back', pg.evaluate("__shop.cart.lines.map(l => l.name).join()") == 'Tea')
        check('the refund noted in 0.7 still shows', pg.evaluate("!!__shop.sales[1].refund"))
        pg.reload(wait_until='networkidle'); pg.wait_for_timeout(500)
        n = pg.evaluate("new Promise(r => { const q = indexedDB.open('dogejs-shop'); q.onsuccess = () => { const db = q.result; const g = db.transaction('snapshots').objectStore('snapshots').count(); g.onsuccess = () => { db.close(); r(g.result); }; }; })")
        check('opened again: no second safety copy', n == 1, str(n))
        check('no page errors in the upgrade', not errs, '; '.join(errs[:3]))
        c.close()
    finally:
        srv.terminate(); shutil.rmtree(tmp, ignore_errors=True)
    br.close()
print('ALL OK' if ok_all else 'SOME CHECKS FAILED')

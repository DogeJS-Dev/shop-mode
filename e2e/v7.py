"""Shop 0.7 in a real browser (headless Chrome on the strict server).
Usage: python3 e2e/v7.py PORT [OUTDIR]

  1. Full screen items fill the screen: 3 to 6 columns by width, tiles at least 92 px tall, nothing cut off, pages
     with dots when the catalogue is longer than a screen; remembered after a reload; the back gesture leaves it.
  2. The bar under them: "−" takes one off, Undo puts it back (by touch).
  3. First run: "What do you sell?" puts a starter catalogue on the till; "Remove sample items" and Undo.
  4. A barcode scanner (fast keys + Enter) adds the item with that code.
  5. The customer display window (?display) follows the till over BroadcastChannel: welcome, cart, QR, Paid.
  6. Left-handed layout puts Charge on the left; dark theme and Larger text keep tiles inside the screen.
  7. Every new control is at least 44 x 44 px.
The exchange rate and the free service are answered by local fakes; nothing leaves the machine."""
import json, re, sys
from playwright.sync_api import sync_playwright

PORT = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else None
B = f'http://127.0.0.1:{PORT}/shop/app/'
ADDR = 'DCre8zdBPGGqin7Yzz2X3SEGGAJz8DJRev'
H = {'content-type': 'application/json', 'access-control-allow-origin': '*'}
RATE = '{"dogecoin":{"usd":0.2,"cad":0.28,"eur":0.19,"gbp":0.16,"aud":0.31,"last_updated_at":1795838231}}'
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

CFG = {"version": 2, "address": ADDR, "network": "mainnet", "currency": "USD", "shopName": "Corner Coffee", "serverChosen": False, "manualRates": {}, "taxBp": 825, "tips": False}
def catalogue(n):
    cats = [{"id": "c1", "name": "Coffee", "colour": "yellow"}, {"id": "c2", "name": "Food", "colour": "red"}]
    items = [{"id": f"i{k}", "name": ("Almond croissant" if k == 3 else f"Item {k}"), "price": str(200 + k * 5), "currency": "USD", "colour": "", "category": "c1" if k % 2 else "c2"} for k in range(n)]
    items[0]["code"] = "4006381333931"
    return cats, items
def seed(c, n=24, extra=None):
    cats, items = catalogue(n)
    cfg = {**CFG, **(extra or {})}
    c.add_init_script("if(!sessionStorage.v7){localStorage.clear();"
                      f"localStorage.setItem('dogejs.shop.config',{json.dumps(json.dumps(cfg))});"
                      f"localStorage.setItem('dogejs.shop.items',{json.dumps(json.dumps(items))});"
                      f"localStorage.setItem('dogejs.shop.categories',{json.dumps(json.dumps(cats))});sessionStorage.v7=1}}")

def small(pg, sel):
    return pg.evaluate("""(sel) => [...document.querySelectorAll(sel)].filter(n => { const r = n.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); })
        .map(n => (n.id || n.className) + ' ' + Math.round(n.getBoundingClientRect().width) + 'x' + Math.round(n.getBoundingClientRect().height))""", sel)

def grid_facts(pg):
    return pg.evaluate("""(() => { const g = document.getElementById('sh-itemgrid'); const gr = g.getBoundingClientRect();
      const page = g.querySelector('.sh-page'); const tiles = [...page.querySelectorAll('[data-item]')];
      const xs = new Set(tiles.map(t => Math.round(t.getBoundingClientRect().left)));
      const cut = tiles.filter(t => { const r = t.getBoundingClientRect(); return r.bottom > gr.bottom + 1 || r.top < gr.top - 1; }).length;
      const minH = Math.min(...tiles.map(t => t.getBoundingClientRect().height));
      const name = tiles[0].querySelector('.sh-item-n'); const fs = parseFloat(getComputedStyle(name).fontSize);
      const clipped = tiles.filter(t => { const n = t.querySelector('.sh-item-n'); return n.scrollHeight > n.clientHeight + 2; }).length;
      return { cols: xs.size, cut, minH: Math.round(minH), pages: g.querySelectorAll('.sh-page').length, fs, clipped, scrollTop: g.scrollTop, nav: !document.getElementById('sh-pagenav').hidden }; })()""")

with sync_playwright() as p:
    br = p.chromium.launch(channel='chrome')
    sizes = [('phone', 393, 852, (3, 3)), ('phone-landscape', 852, 393, (5, 5)), ('ipad-portrait', 820, 1180, (4, 5)), ('ipad', 1180, 820, (6, 6)), ('desktop', 1440, 900, (6, 6))]
    for name, w, h, (lo, hi) in sizes:
        c = br.new_context(viewport={'width': w, 'height': h}, has_touch=name != 'desktop', service_workers='block')
        fakes(c); seed(c, 24)
        pg = c.new_page(); errs = []
        pg.on('pageerror', lambda e, l=errs: l.append(str(e)))
        pg.on('console', lambda m, l=errs: l.append(m.text) if m.type == 'error' else None)
        pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
        if pg.is_visible('#sh-tab-items'): pg.click('#sh-tab-items')
        pg.click('#sh-full'); pg.wait_for_timeout(300)
        pg.click('[data-tab="*all"]'); pg.wait_for_timeout(300)
        for i in ('i1', 'i1', 'i2'): pg.click(f'[data-item="{i}"]')
        pg.wait_for_timeout(300)
        f = grid_facts(pg)
        check(f'{name}: full screen has {lo}-{hi} columns', lo <= f['cols'] <= hi, str(f))
        check(f'{name}: tiles at least ' + ('64' if h < 500 else '92') + ' px tall, none cut off, not scrolled', f['minH'] >= (64 if h < 500 else 92) and f['cut'] == 0 and f['scrollTop'] == 0, str(f))
        check(f'{name}: names at least 15 px and not clipped', f['fs'] >= 15 and f['clipped'] == 0, str(f))
        check(f'{name}: new controls at least 44 x 44', not small(pg, '#sh-fullbar button, .sh-pagebtn, #sh-full, #sh-item-search-btn'), str(small(pg, '#sh-fullbar button, .sh-pagebtn')))
        if OUT: pg.screenshot(path=f'{OUT}/v7-{name}-full.png')
        check(f'{name}: no console errors', not errs, '; '.join(errs[:3]))
        c.close()

    # 1b. many items: pages, dots, swipe by arrow; remembered after reload; back leaves full screen
    c = br.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True, service_workers='block')
    fakes(c); seed(c, 90)
    pg = c.new_page(); pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
    pg.click('#sh-full'); pg.wait_for_timeout(300); pg.click('[data-tab="*all"]'); pg.wait_for_timeout(300)
    f = grid_facts(pg)
    check('90 items: more than one page, with dots', f['pages'] >= 2 and f['nav'], str(f))
    pg.tap('#sh-page-next'); pg.wait_for_timeout(700)
    x = pg.evaluate("document.getElementById('sh-itemgrid').scrollLeft")
    check('the arrow moves one page sideways', x > 500, str(x))
    if OUT: pg.screenshot(path=f'{OUT}/v7-pages.png')
    pg.reload(wait_until='networkidle'); pg.wait_for_timeout(500)
    check('full screen is remembered after a reload', pg.evaluate("__shop.fullItems") and pg.is_visible('#sh-fullbar'))
    pg.go_back(); pg.wait_for_timeout(400)
    check('the back gesture leaves full screen (and stays in Shop)', not pg.evaluate("__shop.fullItems") and '/shop/app/' in pg.url, pg.url)
    # 2. "−" and Undo by touch
    pg.click('#sh-full'); pg.wait_for_timeout(300); pg.click('[data-tab="*all"]'); pg.wait_for_timeout(200)
    pg.tap('[data-item="i0"]'); pg.wait_for_timeout(100)
    pg.tap('[data-minus]'); pg.wait_for_timeout(200)
    check('"×" on the bar removes the line, Undo is offered', pg.evaluate("__shop.cart.lines.length") == 0 and pg.is_visible('#sh-undo-act'))
    check('Undo button is at least 44 x 44', not small(pg, '#sh-undo-act'))
    pg.tap('#sh-undo-act'); pg.wait_for_timeout(200)
    check('Undo puts it back', pg.evaluate("__shop.cart.lines.length") == 1)
    # 4. scanner: keys 6 ms apart, then Enter
    pg.evaluate("__shop.clearSale(false)")
    pg.keyboard.type('4006381333931', delay=6); pg.keyboard.press('Enter'); pg.wait_for_timeout(200)
    check('a barcode scanner adds the item with that code', pg.evaluate("__shop.cart.lines.map(l => l.name).join()") == 'Item 0' and pg.evaluate("__shop.entry") == '', pg.evaluate("[__shop.cart.lines.map(l => l.name).join(), __shop.entry]"))
    pg.keyboard.type('12', delay=150); pg.wait_for_timeout(100)
    check('typing by hand still goes to the keypad', pg.evaluate("__shop.entry") == '12')
    c.close()

    # 3. first run with a starter catalogue
    c = br.new_context(viewport={'width': 820, 'height': 1180}, has_touch=True, service_workers='block')
    fakes(c)
    pg = c.new_page(); pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
    pg.fill('#sh-addr', ADDR); pg.tap('#sh-start'); pg.wait_for_timeout(400)
    check('first run asks "What do you sell?" with six kinds', pg.locator('[data-kind]').count() == 6)
    check('kind cards are at least 44 px', not small(pg, '[data-kind], #sh-start-done, #sh-start-add'))
    if OUT: pg.screenshot(path=f'{OUT}/v7-kinds.png')
    pg.tap('[data-kind="bakery"]'); pg.wait_for_timeout(400)
    check('one tap: a bakery catalogue on the till', pg.evaluate("__shop.items.length") == 13 and pg.is_visible('#sh-samples'))
    pg.tap('#sh-samples-remove'); pg.wait_for_timeout(300)
    check('Remove sample items empties it', pg.evaluate("__shop.items.length") == 0)
    pg.tap('#sh-undo-act'); pg.wait_for_timeout(300)
    check('Undo brings the samples back', pg.evaluate("__shop.items.length") == 13)
    c.close()

    # 5. the customer display window
    c = br.new_context(viewport={'width': 1440, 'height': 900}, service_workers='block')
    fakes(c); seed(c, 12)
    pg = c.new_page(); pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
    d = c.new_page(); errs = []
    d.on('pageerror', lambda e, l=errs: l.append(str(e)))
    d.goto(B + '?display', wait_until='networkidle'); d.wait_for_timeout(500)
    check('display window: welcome with the shop name', 'Welcome' in d.inner_text('body') and 'Corner Coffee' in d.inner_text('body'))
    pg.click('#sh-tab-items') if pg.is_visible('#sh-tab-items') else None
    pg.click('[data-tab="*all"]'); pg.click('[data-item="i1"]'); pg.wait_for_timeout(300)
    check('display window: the sale as it is rung up, with tax', 'Item 1' in d.inner_text('body') and 'Tax' in d.inner_text('body'))
    pg.click('#sh-charge'); pg.wait_for_timeout(500)
    check('display window: QR and amount', d.locator('.sh-d-qr svg').count() == 1 and 'DOGE' in d.inner_text('body'))
    if OUT: d.screenshot(path=f'{OUT}/v7-display.png')
    pg.evaluate("__shop.markPaid(__shop.activeId)"); pg.wait_for_timeout(300)
    check('display window: Paid, thank you', 'Paid, thank you' in d.inner_text('body'))
    check('display window: no page errors, nothing typed into it', not errs and d.locator('input, button').count() == 0, '; '.join(errs))
    c.close()

    # 6. left-handed, dark, larger text
    c = br.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True, service_workers='block', color_scheme='dark')
    fakes(c); seed(c, 24, {"leftHand": True, "theme": "dark", "bigText": True})
    pg = c.new_page(); pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
    pg.click('[data-item="i0"]') if pg.is_visible('[data-item="i0"]') else None
    ch = pg.locator('#sh-charge').bounding_box(); it = pg.locator('#sh-padbody').bounding_box()
    check('left-handed: Charge on the left, the items on the right', ch['x'] < it['x'], f"{ch['x']} < {it['x']}")
    pg.click('#sh-full'); pg.wait_for_timeout(300); pg.click('[data-tab="*all"]'); pg.wait_for_timeout(300)
    f = grid_facts(pg)
    check('dark + Larger text: one column fewer, nothing cut off', f['cols'] == 5 and f['cut'] == 0 and f['clipped'] == 0, str(f))
    fb = pg.locator('#sh-fullbar-charge').bounding_box()
    check('left-handed: the full-screen Charge is on the left', fb['x'] < 400, str(fb['x']))
    if OUT: pg.screenshot(path=f'{OUT}/v7-dark-left-big.png')
    c.close()
    br.close()
print('ALL OK' if ok_all else 'SOME FAILED')
sys.exit(0 if ok_all else 1)

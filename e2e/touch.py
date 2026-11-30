"""Touch tests for the Shop till on iPad and iPhone profiles (0.4), headless Chrome on the strict server.
Usage: python3 e2e/touch.py PORT [OUTDIR]

Real touch input (CDP Input.dispatchTouchEvent, the same path as a finger) on Playwright's iPad and iPhone
device profiles, in the browser and as an installed app (display-mode standalone emulated):
  1. Staff control: three touchscreen taps return to the till; the lifted finger presses nothing under it.
  2. Long press with slight movement (6 px, then 4 px more) returns after about a second.
  3. pointercancel in the middle of a hold: nothing happens, the screen is not stuck, three taps then return.
  4. Moving the finger far away cancels a hold.
  5. With a staff PIN: tapping Staff asks for it; the PIN keys return to the till.
  6. The back gesture (history back) and a reload both return to the till with the sale intact.
  7. Items: "+ Add item" on touch; press and hold a tile opens its editor.
  8. Install: iPad Safari steps say "top right", iPhone Safari 26 "bottom right"; installed: no Install
     button, and a one-time "Installed" note.
  9. Touch targets: every visible button on the till, sale, customer, Settings, item sheet and install sheet
     is at least 44 x 44 px (inline text links inside sentences are listed separately).
The free service and the exchange rate are answered by local fakes; nothing leaves the machine."""
import json, re, sys
from playwright.sync_api import sync_playwright

PORT = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else None
B = f'http://127.0.0.1:{PORT}/shop/app/'
CSS = '../website/site/shop/app/app.css'
RATE = '{"dogecoin":{"usd":0.08,"cad":0.11,"eur":0.074,"gbp":0.063,"aud":0.12,"last_updated_at":1795838231}}'
STANDALONE = """(() => { const mm = window.matchMedia.bind(window);
  window.matchMedia = (q) => /display-mode:\\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q);
  Object.defineProperty(navigator, 'standalone', { get: () => true }); })();"""
IPAD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
ok_all = True

def check(name, cond, detail=''):
    global ok_all
    ok_all = ok_all and bool(cond)
    print(('ok   ' if cond else 'FAIL ') + name + (f'  ({detail})' if detail else ''))

def fakes(c):
    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}))
    # The free service: no payment yet (an empty address).
    def bc(route):
        u = route.request.url
        h = {'content-type': 'application/json', 'access-control-allow-origin': '*'}
        if u.rstrip('/').endswith('/doge/main'):
            return route.fulfill(status=200, headers=h, body=json.dumps({'name': 'DOGE.main', 'height': 5480001, 'hash': 'ab' * 32, 'time': '2026-11-29T15:00:00Z'}))
        m = re.search(r'/addrs/([^/?]+)', u)
        return route.fulfill(status=200, headers=h, body=json.dumps({'address': m.group(1) if m else '', 'final_n_tx': 0, 'txs': [], 'balance': 0, 'unconfirmed_balance': 0, 'final_balance': 0, 'n_tx': 0, 'unconfirmed_n_tx': 0, 'total_received': 0, 'total_sent': 0}))
    c.route('**/api.blockcypher.com/**', bc)
    c.route('**/api.blockchair.com/**', lambda r: r.fulfill(status=200, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}, body=json.dumps({'data': {'best_block_height': 5480001, 'best_block_hash': 'ab' * 32}})))

class Finger:
    def __init__(self, c, pg):
        self.cdp = c.new_cdp_session(pg)
        self.pg = pg
    def center(self, sel):
        b = self.pg.locator(sel).first.bounding_box()
        return b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
    def down(self, x, y): self.cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 1}]})
    def move(self, x, y): self.cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y, 'id': 1}]})
    def up(self): self.cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    def tap(self, sel, hold=60):
        x, y = self.center(sel)
        self.down(x, y); self.pg.wait_for_timeout(hold); self.up()

def customer_open(pg):
    return pg.evaluate("!document.getElementById('sh-customer').hidden")

def start_sale(pg, f, demo=True):
    if pg.is_visible('#sh-tab-items'): f.tap('#sh-tab-items')
    pg.wait_for_timeout(60)
    f.tap('.sh-items [data-item]'); pg.wait_for_timeout(60)
    f.tap('#sh-charge'); pg.wait_for_timeout(100)
    # The demo pays by itself after a few seconds: stop that, these tests need a sale that stays open.
    pg.evaluate("window.__shop.demo && window.__shop.demo.timers.forEach((t) => clearTimeout(t))")
    pg.wait_for_timeout(100)
    f.tap('#sh-custview'); pg.wait_for_timeout(250)

def small_targets(pg):
    return pg.evaluate("""[...document.querySelectorAll('button, [role=tab], a[href], select, input:not([type=hidden]):not(.ap-offscreen):not(.sh-pinfield)')].filter(n => {
        if (!n.offsetParent && getComputedStyle(n).position !== 'fixed') return false;
        const r = n.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false;
        const st = getComputedStyle(n); if (st.visibility === 'hidden') return false;
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (!top || !(n === top || n.contains(top) || top.contains(n))) return false;
        if (r.width >= 44 && r.height >= 44) return false;
        // a small switch whose whole row is its label is fine
        const lab = n.labels && n.labels[0]; if (lab) { const l = lab.getBoundingClientRect(); if (l.height >= 44 && l.width >= 44) return false; }
        return true; }).map(n => ({ t: (n.id ? '#' + n.id : n.className || n.tagName).toString().slice(0, 40) + ' ' + (n.textContent || '').trim().slice(0, 24), w: Math.round(n.getBoundingClientRect().width), h: Math.round(n.getBoundingClientRect().height), inline: n.classList.contains('ap-textbtn') }))""")

with sync_playwright() as p:
    br = p.chromium.launch(channel='chrome')
    profiles = [('iPad', p.devices['iPad Pro 11'], IPAD_UA), ('iPhone', p.devices['iPhone 13'], IPHONE_UA)]
    for pname, dev, ua in profiles:
        for mode in ('browser', 'standalone'):
            tag = f'{pname} {mode}'
            c = br.new_context(**{**dev, 'user_agent': ua}, service_workers='block')
            c.add_init_script("Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5})")
            if mode == 'standalone': c.add_init_script(STANDALONE)
            fakes(c)
            pg = c.new_page()
            errs = []
            pg.on('console', lambda m, e=errs: e.append(m.text[:160]) if m.type == 'error' else None)
            pg.on('pageerror', lambda e, l=errs: l.append(str(e)[:160]))
            pg.goto(B + '#demo', wait_until='networkidle'); pg.wait_for_timeout(200)
            f = Finger(c, pg)
            # 1. three taps
            start_sale(pg, f)
            check(f'{tag}: customer view opens', customer_open(pg))
            check(f'{tag}: Staff control says Staff and Tap 3 times', 'Staff' in pg.inner_text('#sh-hold') and '3 times' in pg.inner_text('#sh-hold'))
            css = pg.evaluate("""(() => { const s = getComputedStyle(document.getElementById('sh-hold'));
              return [s.touchAction, s.userSelect || s.webkitUserSelect]; })()""")
            # Chrome drops -webkit-touch-callout from the CSSOM (Safari only), so it is read from the stylesheet itself.
            rule = re.search(r'\.ui \.sh-app \.sh-staff\{[^}]*\}', open(CSS).read())
            css.insert(1, bool(rule and '-webkit-touch-callout:none' in rule.group(0)))
            check(f'{tag}: touch-action none, no callout, no selection', css[0] == 'none' and css[1] and css[2] == 'none', str(css))
            for i in range(3):
                f.tap('#sh-hold'); pg.wait_for_timeout(150)
            pg.wait_for_timeout(500)
            check(f'{tag}: 3 touchscreen taps return to the till', not customer_open(pg))
            check(f'{tag}: the lifted finger pressed nothing (still in the demo, sale open)', pg.evaluate("window.__shop.demo !== null && window.__shop.view === 'till' && !!window.__shop.activeSale()"))
            if OUT: pg.screenshot(path=f'{OUT}/touch-{pname}-{mode}-back.png')
            # 2. long press with slight movement
            f.tap('#sh-custview'); pg.wait_for_timeout(250)
            x, y = f.center('#sh-hold')
            f.down(x, y); pg.wait_for_timeout(350); f.move(x + 6, y + 2); pg.wait_for_timeout(300); f.move(x + 9, y - 4)
            pg.wait_for_timeout(150)
            holding = pg.evaluate("document.getElementById('sh-hold').classList.contains('is-holding')")
            if OUT: pg.screenshot(path=f'{OUT}/touch-{pname}-{mode}-holding.png')
            pg.wait_for_timeout(450)
            check(f'{tag}: long press with slight movement shows the ring and returns', holding and not customer_open(pg))
            f.up(); pg.wait_for_timeout(500)
            check(f'{tag}: ... and nothing under the finger was pressed', pg.evaluate("window.__shop.demo !== null && window.__shop.view === 'till'"))
            # 3. pointercancel mid-hold
            f.tap('#sh-custview'); pg.wait_for_timeout(250)
            pg.evaluate("(() => { const b = document.getElementById('sh-hold'); window.__pid = null; b.addEventListener('pointerdown', (e) => { window.__pid = e.pointerId; }, { once: true }); })()")
            x, y = f.center('#sh-hold')
            f.down(x, y); pg.wait_for_timeout(400)
            pg.evaluate("document.getElementById('sh-hold').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__pid, bubbles: true }))")
            pg.wait_for_timeout(1000)
            check(f'{tag}: pointercancel mid-hold does not return (and does not stick)', customer_open(pg) and not pg.evaluate("document.getElementById('sh-hold').classList.contains('is-holding')"))
            f.up(); pg.wait_for_timeout(100)
            for i in range(3):
                f.tap('#sh-hold'); pg.wait_for_timeout(150)
            pg.wait_for_timeout(500)
            check(f'{tag}: ... and three taps then return', not customer_open(pg))
            # 4. far move cancels
            f.tap('#sh-custview'); pg.wait_for_timeout(1700)
            x, y = f.center('#sh-hold')
            f.down(x, y); pg.wait_for_timeout(200); f.move(x - 80, y + 60); pg.wait_for_timeout(1200); f.up(); pg.wait_for_timeout(1700)
            check(f'{tag}: sliding the finger far away cancels the hold', customer_open(pg))
            # 6. back gesture and reload
            sale = pg.evaluate("window.__shop.activeSale().id")
            pg.go_back(); pg.wait_for_timeout(300)
            check(f'{tag}: back gesture returns to the till, same sale', not customer_open(pg) and pg.evaluate("window.__shop.activeSale() && window.__shop.activeSale().id") == sale and pg.url.startswith(B))
            c.close()

            # 5 + 6b. a real (non-demo) till with a PIN: reload and PIN
            c = br.new_context(**{**dev, 'user_agent': ua}, service_workers='block')
            c.add_init_script("Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5})")
            if mode == 'standalone': c.add_init_script(STANDALONE)
            fakes(c)
            cfg = {"version": 2, "address": "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L", "network": "mainnet", "currency": "USD", "shopName": "Corner Coffee", "server": "", "confirmations": 1, "manualRates": {"USD": "20000000"}, "theme": "light", "taxBp": 0, "taxIncluded": False, "tips": False, "saleTimeoutMin": 15, "paper": "80mm", "pin": None}
            items = [{"id": "i1", "name": "Flat white", "price": "450", "currency": "USD", "colour": "yellow"}]
            c.add_init_script(f"if(!sessionStorage.t){{localStorage.setItem('dogejs.shop.config',{json.dumps(json.dumps(cfg))});localStorage.setItem('dogejs.shop.items',{json.dumps(json.dumps(items))});sessionStorage.t=1}}")
            pg = c.new_page()
            pg.on('console', lambda m, e=errs: e.append(m.text[:160]) if m.type == 'error' else None)
            pg.on('pageerror', lambda e, l=errs: l.append(str(e)[:160]))
            pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300)
            f = Finger(c, pg)
            check(f'{tag}: main network till says payments are checked with the free service', pg.inner_text('#sh-checkline').startswith('Payments are checked with a free public service.'))
            start_sale(pg, f, demo=False)
            check(f'{tag}: customer view promises the green screen', 'turns green by itself' in pg.inner_text('#sh-customer'))
            sale = pg.evaluate("window.__shop.activeSale().id")
            pg.reload(wait_until='networkidle'); pg.wait_for_timeout(300)
            check(f'{tag}: reload returns to the till with the sale intact', not customer_open(pg) and pg.evaluate("window.__shop.activeSale() && window.__shop.activeSale().id") == sale and pg.is_visible('#sh-salepane .sh-qr'))
            # set a PIN 2468 through Settings
            f.tap('#sh-settings-btn'); pg.wait_for_timeout(300)
            pg.evaluate("document.getElementById('sh-s-pin-set').scrollIntoView({block:'center'})"); pg.wait_for_timeout(100)
            f.tap('#sh-s-pin-set'); pg.wait_for_timeout(200)
            for _ in range(2):
                for d in '2468':
                    f.tap(f'#sh-pin .sh-pinkey[aria-label="{d}"]'); pg.wait_for_timeout(40)
                pg.wait_for_timeout(250)
            pg.wait_for_timeout(300)
            f.tap('#sh-s-done'); pg.wait_for_timeout(300)
            f.tap('#sh-custview'); pg.wait_for_timeout(250)
            check(f'{tag}: with a PIN the control says Staff / PIN', 'PIN' in pg.inner_text('#sh-hold'))
            f.tap('#sh-hold'); pg.wait_for_timeout(300)
            check(f'{tag}: tapping Staff asks for the PIN', pg.evaluate("document.getElementById('sh-pin').open"))
            for d in '1111':
                f.tap(f'#sh-pin .sh-pinkey[aria-label="{d}"]'); pg.wait_for_timeout(40)
            pg.wait_for_timeout(600)
            check(f'{tag}: a wrong PIN keeps the customer screen', customer_open(pg))
            for d in '2468':
                f.tap(f'#sh-pin .sh-pinkey[aria-label="{d}"]'); pg.wait_for_timeout(40)
            pg.wait_for_timeout(800)
            check(f'{tag}: the right PIN returns to the till', not customer_open(pg) and not pg.evaluate("document.getElementById('sh-pin').open"))
            f.tap('#sh-mark'); pg.wait_for_timeout(200)
            f.tap('#sh-new'); pg.wait_for_timeout(200)
            # 7. items on touch
            if pg.is_visible('#sh-tab-items'): f.tap('#sh-tab-items')
            pg.evaluate("window.__shop.lock.lock()")  # the PIN stays open a few minutes after use; start locked
            f.tap('#sh-item-add'); pg.wait_for_timeout(300)
            check(f'{tag}: + Add item asks for the PIN first (PIN set)', pg.evaluate("document.getElementById('sh-pin').open"))
            for d in '2468':
                f.tap(f'#sh-pin .sh-pinkey[aria-label="{d}"]'); pg.wait_for_timeout(40)
            pg.wait_for_timeout(700)
            check(f'{tag}: then the item sheet opens', pg.evaluate("document.getElementById('sh-itemsheet').open"))
            pg.fill('#sh-it-name', 'Banana bread'); pg.fill('#sh-it-price', '3.75')
            f.tap('#sh-itemsheet [data-colour="green"]'); f.tap('#sh-it-save'); pg.wait_for_timeout(300)
            check(f'{tag}: the new item is on the till', pg.locator('.sh-items [data-item]', has_text='Banana bread').count() == 1)
            x, y = f.center('.sh-items [data-item]')
            f.down(x, y); pg.wait_for_timeout(250); f.move(x + 3, y + 2); pg.wait_for_timeout(500); f.up(); pg.wait_for_timeout(300)
            check(f'{tag}: press and hold on a tile opens its editor', pg.evaluate("document.getElementById('sh-itemsheet').open") and pg.input_value('#sh-it-name') == 'Flat white')
            check(f'{tag}: ... and did not add it to the sale', pg.evaluate("window.__shop.cart.lines.length") == 0)
            if OUT: pg.screenshot(path=f'{OUT}/touch-{pname}-{mode}-itemsheet.png')
            smalls = small_targets(pg)
            f.tap('#sh-it-cancel'); pg.wait_for_timeout(200)
            # 8. install
            if mode == 'browser':
                f.tap('#sh-install'); pg.wait_for_timeout(300)
                first = pg.inner_text('#sh-isteps li:first-child')
                check(f'{tag}: install steps fit the device', ('top right' in first) if pname == 'iPad' else ('bottom right' in first), first.replace('\n', ' '))
                check(f'{tag}: install sheet shows the real icon', pg.evaluate("document.querySelector('.sh-ihero-ic').naturalWidth") == 180)
                if OUT: pg.screenshot(path=f'{OUT}/touch-{pname}-install.png')
                smalls += small_targets(pg)
                f.tap('#sh-install-done'); pg.wait_for_timeout(200)
            else:
                check(f'{tag}: installed: no Install button', pg.locator('#sh-install').count() == 0)
                pg.reload(wait_until='networkidle'); pg.wait_for_timeout(200)
                check(f'{tag}: the Installed note was shown once only', pg.locator('#sh-installed').count() == 0)
            # 9. touch targets across screens
            smalls += small_targets(pg)
            f.tap('.sh-items [data-item]'); f.tap('#sh-charge'); pg.wait_for_timeout(200)
            smalls += small_targets(pg)
            f.tap('#sh-custview'); pg.wait_for_timeout(200)
            smalls += small_targets(pg)
            pg.go_back(); pg.wait_for_timeout(300)
            pg.evaluate("window.__shop.lock.lock()")
            f.tap('#sh-settings-btn'); pg.wait_for_timeout(300)
            for d in '2468':
                f.tap(f'#sh-pin .sh-pinkey[aria-label="{d}"]'); pg.wait_for_timeout(40)
            pg.wait_for_timeout(700)
            smalls += small_targets(pg)
            # 10. (0.5) discount, the next sale by itself, Repeat, Today's search and filters, by finger
            pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
            if pg.is_visible('#sh-new'): f.tap('#sh-new'); pg.wait_for_timeout(150)
            if pg.is_visible('#sh-cancel'):
                f.tap('#sh-cancel'); pg.wait_for_timeout(80); f.tap('#sh-cancel'); pg.wait_for_timeout(200)
            if pg.is_visible('#sh-tab-items'): f.tap('#sh-tab-items'); pg.wait_for_timeout(80)
            f.tap('.sh-items [data-item]'); f.tap('.sh-items [data-item]'); pg.wait_for_timeout(150)
            before = pg.inner_text('#sh-charge')
            if pg.is_visible('#sh-disc'): f.tap('#sh-disc')
            else: f.tap('#sh-cartchip'); pg.wait_for_timeout(250); f.tap('#sh-disc-sheet')
            pg.wait_for_timeout(300)
            check(f'{tag}: Discount opens its sheet', pg.evaluate("document.getElementById('sh-discount').open"))
            smalls += small_targets(pg)
            f.tap('#sh-discount [data-disc="10"]'); pg.wait_for_timeout(250)
            if pg.evaluate("document.getElementById('sh-cartsheet').open"):
                smalls += small_targets(pg); pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
            after = pg.inner_text('#sh-charge')
            check(f'{tag}: 10% off changes the total', before != after, f'{before} -> {after}')
            f.tap('#sh-charge'); pg.wait_for_timeout(200)
            pg.evaluate("window.__shop.demo && window.__shop.demo.timers.forEach((t) => clearTimeout(t))")
            f.tap('#sh-mark'); pg.wait_for_timeout(300)
            check(f'{tag}: Paid shows the countdown', pg.is_visible('.sh-autonew') and 'Next sale in' in pg.inner_text('.sh-autonew'))
            pg.wait_for_timeout(9000)
            check(f'{tag}: the till clears itself for the next sale', pg.locator('#sh-paid-title').count() == 0 and pg.is_visible('#sh-last-receipt'))
            smalls += small_targets(pg)
            f.tap('#sh-last-repeat'); pg.wait_for_timeout(200)
            check(f'{tag}: Repeat rings up the last sale again', pg.evaluate("window.__shop.cart.lines.length") > 0)
            if OUT: pg.screenshot(path=f'{OUT}/touch-{pname}-{mode}-repeat.png')
            f.tap('#sh-sales'); pg.wait_for_timeout(300)
            smalls += small_targets(pg)
            if pg.is_visible('[data-filter="paid"]'):
                f.tap('[data-filter="paid"]'); pg.wait_for_timeout(100)
                check(f'{tag}: Today filter by finger', pg.get_attribute('[data-filter="paid"]', 'aria-checked') == 'true')
            f.tap('#sh-back'); pg.wait_for_timeout(200)
            blocking = [s for s in smalls if not s['inline']]
            uniq = {json.dumps(s, sort_keys=True) for s in blocking}
            check(f'{tag}: every button and field at least 44 x 44', not uniq, '; '.join(sorted(uniq))[:600])
            inline = {s['t'] for s in smalls if s['inline']}
            print(f'     inline text buttons under 44 px high (in sentences): {len(inline)}: ' + ', '.join(sorted(inline))[:400])
            check(f'{tag}: no console errors', not errs, '; '.join(errs[:3]))
            c.close()

    # Installed for the first time: the "Installed" note
    c = br.new_context(**p.devices['iPad Pro 11'], service_workers='block')
    c.add_init_script(STANDALONE)
    fakes(c)
    pg = c.new_page()
    pg.goto(B + '#demo', wait_until='networkidle'); pg.wait_for_timeout(200)
    check('first open from the home screen says Installed', 'Installed.' in (pg.text_content('#sh-installed') or ''))
    if OUT: pg.screenshot(path=f'{OUT}/touch-installed-note.png')
    c.close()
    br.close()
print('ALL OK' if ok_all else 'SOME CHECKS FAILED')
sys.exit(0 if ok_all else 1)

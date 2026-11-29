"""Device matrix for the Shop till (/shop/app/), headless Chrome on the strict server.
Usage: python3 e2e/matrix.py PORT [OUTDIR]
For every device class, both orientations, light and dark, in the browser and as an installed app
(display-mode: standalone, emulated: Chrome's media emulation has no display-mode, so matchMedia and
navigator.standalone are overridden before the page loads), it checks:
  - no sideways scroll on the till, the sale screen and the customer screen;
  - Charge fully visible without scrolling (keypad view);
  - keypad keys at least 44 px (0.4: they keep a fixed shape; see layout.py) and bar buttons at least 48 x 48;
  - the QR code size (>= 320 px on tablets in landscape, as large as the screen allows elsewhere);
  - safe-area padding declared with env() and viewport-fit=cover;
  - input text 16 px or more (no iOS zoom);
  - install button: shown in the browser when the browser offers it, hidden when installed;
  - zero console errors (the exchange-rate service is answered by a local fake)."""
import json, sys
from playwright.sync_api import sync_playwright

PORT = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else None
BASE = f'http://127.0.0.1:{PORT}/shop/app/'
DEVICES = [('iPhone SE', 375, 667), ('iPhone 15', 393, 852), ('iPhone Pro Max', 430, 932), ('iPad mini', 744, 1133), ('iPad 10.9', 820, 1180), ('iPad Pro 12.9', 1024, 1366), ('Android phone', 412, 915), ('Desktop', 1280, 800)]
RATE = '{"dogecoin":{"usd":0.08,"cad":0.11,"eur":0.074,"gbp":0.063,"aud":0.12,"last_updated_at":1795838231}}'
STANDALONE = """
(() => {
  const mm = window.matchMedia.bind(window);
  window.matchMedia = (q) => /display-mode:\\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q);
  Object.defineProperty(navigator, 'standalone', { get: () => true });
})();
"""
WAKE = "window.__wake = 0; if (navigator.wakeLock) { const r = navigator.wakeLock.request.bind(navigator.wakeLock); navigator.wakeLock.request = (t) => { window.__wake++; return r(t).catch(() => ({ released: false, release: async () => {}, addEventListener() {} })); }; }"

def rect(pg, sel):
    return pg.evaluate(f"(() => {{ const n = document.querySelector({json.dumps(sel)}); if (!n) return null; const r = n.getBoundingClientRect(); return {{x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,r:r.right}}; }})()")

results = []
problems = []
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    for name, w, h in DEVICES:
        for orient in ('portrait', 'landscape'):
            W, H = (w, h) if orient == 'portrait' else (h, w)
            if name == 'Desktop':
                if orient == 'portrait':
                    continue
                W, H = w, h
            for theme in ('light', 'dark'):
                for mode in ('browser', 'standalone'):
                    c = b.new_context(viewport={'width': W, 'height': H}, color_scheme=theme, has_touch=name != 'Desktop', is_mobile=name != 'Desktop' and min(W, H) < 700, service_workers='block')
                    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}))
                    if mode == 'standalone':
                        c.add_init_script(STANDALONE)
                    c.add_init_script(WAKE)
                    pg = c.new_page()
                    errs = []
                    pg.on('console', lambda m, e=errs: e.append(m.text[:160]) if m.type == 'error' else None)
                    pg.on('pageerror', lambda e, l=errs: l.append(str(e)[:160]))
                    pg.goto(BASE + '#demo', wait_until='networkidle')
                    pg.wait_for_timeout(250)
                    tag = f'{name} {orient} {theme} {mode}'
                    rec = {'device': name, 'w': W, 'h': H, 'orient': orient, 'theme': theme, 'mode': mode}
                    # Fake "the browser offers install" in browser mode: the till keeps the event and shows Install app.
                    pg.evaluate("(() => { const e = new Event('beforeinstallprompt'); e.prompt = async () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); })()")
                    pg.wait_for_timeout(50)
                    rec['installShown'] = pg.evaluate("(() => { const n = document.getElementById('sh-install'); return !!n && n.offsetParent !== null; })()")
                    rec['installInDom'] = pg.evaluate("!!document.getElementById('sh-install')")
                    if pg.is_visible('#sh-tab-keys'):
                        pg.click('#sh-tab-keys')
                    for k in '1250':
                        pg.click(f'[data-key="{k}"]')
                    ch = rect(pg, '#sh-charge')
                    rec['chargeVisible'] = bool(ch and ch['y'] >= 0 and ch['b'] <= H + 0.5 and ch['h'] >= 48)
                    rec['sw_till'] = pg.evaluate('document.documentElement.scrollWidth')
                    rec['docScroll'] = pg.evaluate('document.scrollingElement.scrollHeight') - H
                    keys = pg.evaluate("[...document.querySelectorAll('.sh-key')].filter(k=>k.offsetParent).map(k=>{const r=k.getBoundingClientRect();return [r.width,r.height]})")
                    rec['minKey'] = [round(min(k[0] for k in keys)), round(min(k[1] for k in keys))] if keys else None
                    bar = pg.evaluate("[...document.querySelectorAll('.sh-bar button, .sh-bar .sh-iconbtn')].filter(k=>k.offsetParent).map(k=>{const r=k.getBoundingClientRect();return [r.width,r.height]})")
                    rec['minBarBtn'] = [round(min(k[0] for k in bar)), round(min(k[1] for k in bar))] if bar else None
                    rec['amountFits'] = pg.evaluate("(() => { const a = document.getElementById('sh-amount'); return a.scrollWidth <= a.clientWidth + 1; })()")
                    rec['safeArea'] = pg.evaluate("[...document.styleSheets].some(s => { try { return [...s.cssRules].some(r => r.cssText.includes('.sh-app') && r.cssText.includes('safe-area-inset-bottom')); } catch (e) { return false; } })")
                    rec['viewportFit'] = 'viewport-fit=cover' in pg.evaluate("document.querySelector('meta[name=viewport]').content")
                    # Sale
                    pg.click('#sh-charge')
                    pg.wait_for_timeout(150)
                    q = rect(pg, '#sh-salepane .sh-qr')
                    rec['qrSale'] = round(q['w']) if q else 0
                    rec['qrSaleInView'] = bool(q and q['b'] <= H and q['y'] >= 0)
                    rec['sw_sale'] = pg.evaluate('document.documentElement.scrollWidth')
                    rec['wakeRequests'] = pg.evaluate('window.__wake')
                    sp = pg.evaluate("(() => { const n = document.getElementById('sh-salepane'); return n.scrollHeight - n.clientHeight; })()")
                    rec['salePaneOverflow'] = sp
                    pg.click('#sh-custview')
                    pg.wait_for_timeout(150)
                    cq = rect(pg, '#sh-customer .sh-c-qr')
                    rec['qrCustomer'] = round(cq['w']) if cq else 0
                    rec['qrCustInView'] = bool(cq and cq['b'] <= H and cq['y'] >= 0 and cq['r'] <= W)
                    rec['sw_cust'] = pg.evaluate('document.documentElement.scrollWidth')
                    amt = rect(pg, '#sh-customer .sh-cust-main')
                    rec['custAmountInView'] = bool(amt and amt['b'] <= H and amt['r'] <= W)
                    rec['fontInputs'] = pg.evaluate("Math.min(...[...document.querySelectorAll('input[type=text]')].map(i => parseFloat(getComputedStyle(i).fontSize)), 99)")
                    if OUT and theme == 'light' and mode == 'browser':
                        pg.screenshot(path=f"{OUT}/{name.replace(' ', '_')}-{orient}-customer.png")
                    rec['errors'] = errs
                    # checks
                    bad = []
                    for k in ('sw_till', 'sw_sale', 'sw_cust'):
                        if rec[k] > W:
                            bad.append(f'{k} {rec[k]}>{W}')
                    if rec['docScroll'] > 0: bad.append('page scrolls vertically')
                    if not rec['chargeVisible']: bad.append('Charge not fully visible')
                    if rec['minKey'] and min(rec['minKey']) < 44: bad.append(f'key {rec["minKey"]}')  # 0.4: keys keep a 1.36 shape; 44 px is Apple's minimum (layout.py checks the full size matrix)
                    if rec['minBarBtn'] and min(rec['minBarBtn']) < 48: bad.append(f'bar button {rec["minBarBtn"]}')
                    if not rec['amountFits']: bad.append('amount clipped')
                    if not rec['safeArea'] or not rec['viewportFit']: bad.append('safe area')
                    tablet_land = min(W, H) >= 700 and W > H
                    if tablet_land and rec['qrSale'] < 320: bad.append(f'QR {rec["qrSale"]} < 320 on tablet landscape')
                    if rec['qrSale'] < 150: bad.append(f'QR {rec["qrSale"]}')
                    if not rec['qrSaleInView']: bad.append('sale QR not fully on screen')
                    if not rec['qrCustInView'] or not rec['custAmountInView']: bad.append('customer view clipped')
                    if rec['fontInputs'] < 16: bad.append(f'input font {rec["fontInputs"]}')
                    if mode == 'standalone' and rec['installInDom']: bad.append('install shown when installed')
                    if mode == 'browser' and not rec['installShown'] and W > 420: bad.append('install button missing')
                    if rec['wakeRequests'] < 1: bad.append('no wake lock request')
                    if errs: bad.append('console: ' + '; '.join(errs[:2]))
                    rec['ok'] = not bad
                    rec['problems'] = bad
                    results.append(rec)
                    if bad:
                        problems.append((tag, bad))
                    print(('ok  ' if not bad else 'BAD ') + tag, f"QR sale {rec['qrSale']} customer {rec['qrCustomer']} key {rec['minKey']}", '' if not bad else bad)
                    c.close()
    b.close()
print(f'\n{len(results)} combinations, {len(problems)} with problems')
if OUT:
    json.dump(results, open(f'{OUT}/matrix.json', 'w'), indent=1)
sys.exit(1 if problems else 0)

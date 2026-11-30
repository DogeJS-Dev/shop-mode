"""PWA checks for the Shop till in headless Chrome on the strict server.
Usage: python3 e2e/pwa.py PORT SPARE_PORT
SPARE_PORT serves a temporary copy of the site, to change the service worker for the update test."""
import json, os, re, shutil, subprocess, sys, tempfile, time
from PIL import Image
from playwright.sync_api import sync_playwright

PORT, SPARE = sys.argv[1], sys.argv[2]
SITE = '../website/site'
B = f'http://127.0.0.1:{PORT}'
RATE = '{"dogecoin":{"usd":0.08,"cad":0.11,"eur":0.074,"gbp":0.063,"aud":0.12,"last_updated_at":1795838231}}'
ok_all = True
def check(name, cond, detail=''):
    global ok_all
    ok_all = ok_all and bool(cond)
    print(('ok   ' if cond else 'FAIL ') + name + (f'  ({detail})' if detail else ''))

def ctx(b, **kw):
    c = b.new_context(**kw)
    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}))
    return c

def wait_controlled(pg):
    pg.evaluate('navigator.serviceWorker.ready')
    for _ in range(40):
        if pg.evaluate('!!navigator.serviceWorker.controller'):
            return True
        pg.wait_for_timeout(100)
    return False

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')

    # 1. Manifest and installability (Chrome's own checks over CDP; a real profile, since Chrome never offers install in incognito)
    profile = tempfile.mkdtemp(prefix='u1prof-')
    c = p.chromium.launch_persistent_context(profile, channel='chrome', headless=True)
    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}))
    pg = c.pages[0] if c.pages else c.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.goto(B + '/shop/app/', wait_until='networkidle')
    check('service worker controls the till after the first visit', wait_controlled(pg))
    cdp = c.new_cdp_session(pg)
    man = cdp.send('Page.getAppManifest')
    check('CDP Page.getAppManifest: no errors', man.get('errors') == [], json.dumps(man.get('errors')))
    inst = cdp.send('Page.getInstallabilityErrors')
    check('CDP Page.getInstallabilityErrors: none', inst.get('installabilityErrors') == [], json.dumps(inst.get('installabilityErrors')))
    m = json.loads(man['data'])
    check('manifest url is the app manifest', man['url'].startswith(B + '/shop/app/manifest.webmanifest'))
    want = {'name': 'DogeJS Shop', 'short_name': 'Shop', 'id': '/shop/app/', 'start_url': '/shop/app/', 'scope': '/shop/app/', 'display': 'standalone', 'orientation': 'any'}
    for k, v in want.items():
        check(f'manifest {k} = {v}', m.get(k) == v, str(m.get(k)))
    check('display_override standalone, minimal-ui', m.get('display_override') == ['standalone', 'minimal-ui'])
    check('categories', 'business' in m.get('categories', []))
    check('shortcuts New sale and Today', [s['name'] for s in m.get('shortcuts', [])] == ['New sale', "Today's sales"])
    ff = {s.get('form_factor') for s in m.get('screenshots', [])}
    check('screenshots narrow and wide', ff == {'narrow', 'wide'})
    for s in m.get('screenshots', []) + m.get('icons', []):
        path = SITE + s['src']
        if s['src'].endswith('.svg'):
            check(f"{s['src']} exists", os.path.exists(path)); continue
        if not os.path.exists(path):
            check(f"{s['src']} exists", False); continue
        im = Image.open(path)
        check(f"{s['src']} is {s['sizes']}", f'{im.width}x{im.height}' == s['sizes'], f'{im.width}x{im.height}')
    purposes = {(i['sizes'], i.get('purpose', 'any')) for i in m['icons']}
    check('icons 192, 512 and maskable 512', {('192x192', 'any'), ('512x512', 'any'), ('512x512', 'maskable')} <= purposes)
    head = pg.evaluate("[...document.head.querySelectorAll('meta,link')].map(n => n.outerHTML).join('\\n')")
    for needle in ['viewport-fit=cover', 'apple-mobile-web-app-capable', 'apple-mobile-web-app-status-bar-style', 'apple-mobile-web-app-title', 'rel="apple-touch-icon"', 'prefers-color-scheme: dark', 'apple-touch-startup-image']:
        check(f'head has {needle}', needle in head)
    reg = pg.evaluate('navigator.serviceWorker.getRegistration().then(r => r.scope)')
    check('service worker scope is /shop/app/ only', reg == B + '/shop/app/', reg)
    keys = pg.evaluate('caches.keys()')
    check('caches are the till\'s own', all(k.startswith('dogejs-shop-app-') or k == 'dogejs-shop-fonts' for k in keys), str(keys))
    # Other pages are not controlled
    for path in ['/shop/', '/', '/wallet/', '/link/']:
        q = c.new_page(); q.goto(B + path, wait_until='domcontentloaded')
        check(f'{path} is not controlled by the till worker', q.evaluate('!navigator.serviceWorker.controller'))
        q.close()
    check('no console errors on the till', not errs, '; '.join(errs[:2]))

    # 2. Offline: the shell loads after one visit and takes a sale
    pg.evaluate("""localStorage.setItem('dogejs.shop.config', JSON.stringify({version:2,address:'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt',network:'testnet',currency:'USD',shopName:'Corner Cafe',server:'',confirmations:1,manualRates:{},theme:'light'}));
                   localStorage.setItem('dogejs.shop.rates', JSON.stringify({USD:{priceE8:'8000000',fetchedAt:Date.now()-3600000,source:'CoinGecko'}}));""")
    c.unroute('**/api.coingecko.com/**')  # with request routing on, Playwright leaves navigator.onLine true
    c.set_offline(True)
    cdp.send('Network.enable')
    cdp.send('Network.emulateNetworkConditions', {'offline': True, 'latency': 0, 'downloadThroughput': -1, 'uploadThroughput': -1})
    pg.reload(wait_until='load')
    pg.wait_for_timeout(400)
    check('offline: the till opens from the cache', pg.is_visible('#sh-till'))
    check('offline: Offline pill', pg.inner_text('#sh-offline') == 'Offline' if pg.is_visible('#sh-offline') else False)
    check('offline: the last known rate is used', '1 DOGE = $0.08' in pg.inner_text('#sh-rate'), pg.inner_text('#sh-rate'))
    if pg.is_visible('#sh-tab-keys'): pg.click('#sh-tab-keys')
    for k in '45': pg.click(f'[data-key="{k}"]')
    pg.click('#sh-charge')
    check('offline: the sale says to check the wallet', 'Offline' in pg.inner_text('#sh-state-text'), pg.inner_text('#sh-state-text'))
    pg.click('#sh-mark')
    check('offline: marked paid', pg.inner_text('#sh-paid-title') == 'Marked paid')
    # 0.6: sales are in IndexedDB; read back from the database itself (not the till's memory)
    pg.wait_for_timeout(300)
    sales = pg.evaluate("""async () => { const r = indexedDB.open('dogejs-shop'); const db = await new Promise(ok => r.onsuccess = () => ok(r.result));
      return new Promise(ok => { const q = db.transaction('sales').objectStore('sales').index('createdAt').getAll(); q.onsuccess = () => { db.close(); ok(q.result); }; }); }""")
    check('offline: sale saved, flagged as marked offline', sales[-1]['status'] == 'marked' and sales[-1].get('offline') is True)
    c.set_offline(False)
    cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 0, 'downloadThroughput': -1, 'uploadThroughput': -1})
    pg.wait_for_timeout(200)
    check('back online: Offline pill gone', not pg.is_visible('#sh-offline'))
    c.close()
    shutil.rmtree(profile, ignore_errors=True)

    # 3. Old links and data from Shop 0.2 (/shop/)
    c = ctx(b, service_workers='block')
    pg = c.new_page()
    pg.goto(B + '/shop/#demo', wait_until='networkidle')
    check('/shop/#demo lands on the till demo', pg.url.startswith(B + '/shop/app/') and pg.is_visible('.ap-demo'), pg.url)
    pg.goto(B + '/shop/?demo', wait_until='networkidle')
    check('/shop/?demo lands on the till demo', pg.url.startswith(B + '/shop/app/') and pg.is_visible('.ap-demo'), pg.url)
    pg.goto(B + '/shop/', wait_until='networkidle')
    # 0.4: the product page (rebuilt by another round) links to the till and to its install sheet
    check('/shop/ is the product page linking to the till and to ?go=install', pg.locator('a[href="app/"]').count() > 0 and pg.locator('a[href="app/?go=install"]').count() > 0)
    # A 0.2 till upgrading: only localStorage (0.6 has not run, so there is no database yet)
    pg.evaluate("new Promise(ok => { const r = indexedDB.deleteDatabase('dogejs-shop'); r.onsuccess = r.onerror = r.onblocked = () => ok(1); })")
    pg.evaluate("""localStorage.clear(); localStorage.setItem('dogejs.shop.config', '{"version":1,"address":"nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt","network":"testnet","currency":"DOGE","shopName":"Old Shop","server":"","confirmations":1,"manualRates":{},"theme":"dark"}');
                   localStorage.setItem('dogejs.shop.sales', JSON.stringify([{id:'x1',createdAt:Date.now()-60000,status:'paid',address:'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt',network:'testnet',currency:'DOGE',baseKoinu:'500000000',tag:1,koinu:'500000001',note:'old',needConfirmations:1}]));""")
    pg.reload(wait_until='networkidle')
    check('0.2 data: the product page still opens with the old data present (no error)', pg.locator('a[href="app/"]').count() > 0)
    pg.click('#sp-open')
    pg.wait_for_selector('#sh-till')
    check('0.2 data: the till opens with the old shop, theme and sales', pg.inner_text('.sh-shop') == 'Old Shop' and pg.evaluate("document.documentElement.dataset.theme") == 'dark' and '5.00 DOGE' in pg.inner_text('#sh-today-total'))
    c.close()
    c = ctx(b, service_workers='block')
    c.add_init_script("(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /display-mode:\\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q); })();")
    pg = c.new_page()
    pg.goto(B + '/shop/', wait_until='networkidle')
    check('Shop installed from /shop/ before 0.3 opens the till', pg.url == B + '/shop/app/', pg.url)
    c.close()

    # 4. The old /shop/ worker removes itself and its cache
    c = ctx(b)
    pg = c.new_page()
    pg.goto(B + '/shop/', wait_until='networkidle')
    pg.evaluate("caches.open('dogejs-shop-v1').then(c => c.put('/x', new Response('old')))")
    pg.evaluate("navigator.serviceWorker.register('/shop/sw.js', { scope: '/shop/' })")
    for _ in range(30):
        pg.wait_for_timeout(200)
        if B + '/shop/' not in pg.evaluate("navigator.serviceWorker.getRegistrations().then(rs => rs.map(r => r.scope))"):
            break
    regs = pg.evaluate("navigator.serviceWorker.getRegistrations().then(rs => rs.map(r => r.scope))")
    keys = pg.evaluate('caches.keys()')
    check('old /shop/ worker unregistered itself', B + '/shop/' not in regs, str(regs))
    check('old dogejs-shop-v1 cache deleted', 'dogejs-shop-v1' not in keys, str(keys))
    c.close()

    # 5. Wake lock during a sale
    c = ctx(b, service_workers='block')
    c.add_init_script("window.__wake = []; Object.defineProperty(navigator, 'wakeLock', { value: { request: async (t) => { window.__wake.push('request:' + t); const s = { released: false, release: async () => { s.released = true; window.__wake.push('release'); }, addEventListener() {} }; return s; } } });")
    pg = c.new_page()
    pg.goto(B + '/shop/app/#demo', wait_until='networkidle')
    pg.click('[data-item="d1"]'); pg.click('#sh-charge'); pg.wait_for_timeout(100)
    check('wake lock requested when a sale starts', pg.evaluate('window.__wake') == ['request:screen'], str(pg.evaluate('window.__wake')))
    pg.click('#sh-mark'); pg.click('#sh-new'); pg.wait_for_timeout(100)
    check('wake lock released when the sale ends', pg.evaluate('window.__wake') == ['request:screen', 'release'], str(pg.evaluate('window.__wake')))
    real = b.new_context(service_workers='block').new_page()
    real.goto(B + '/shop/app/', wait_until='domcontentloaded')
    check('this Chrome has the Wake Lock API', real.evaluate("'wakeLock' in navigator"))
    c.close()

    # 6. Update flow: a new worker version shows "Update available: Reload"
    tmp = tempfile.mkdtemp(prefix='u1site-')
    shutil.copytree(SITE, tmp + '/site')
    srv = subprocess.Popen(['python3', 'tools/strict_server.py', tmp + '/site', SPARE])
    time.sleep(0.8)
    try:
        S = f'http://127.0.0.1:{SPARE}'
        c = b.new_context()  # no request routing here: with routing on, the worker's activation never reached the page
        pg = c.new_page()
        uerrs = []
        pg.on('console', lambda m: uerrs.append(m.text) if m.type == 'error' else None)
        pg.goto(S + '/shop/app/', wait_until='networkidle')
        check('update: controlled', wait_controlled(pg))
        v1 = re.search(r"const VERSION = '(\w+)'", open(tmp + '/site/shop/app/sw.js').read()).group(1)
        swp = tmp + '/site/shop/app/sw.js'
        new_sw = open(swp).read().replace(v1, 'test0new0ver')
        open(swp, 'w').write(new_sw)
        pg.evaluate('navigator.serviceWorker.getRegistration().then(r => r.update())')
        pg.wait_for_selector('#sh-update', timeout=8000)
        check('update: "A new version is ready" banner with Reload (0.6: also starts by itself when idle)', 'new version is ready' in pg.inner_text('#sh-update'))
        pg.evaluate('window.__before = 1')
        pg.click('#sh-update-go')
        reloaded = False
        for _ in range(50):
            pg.wait_for_timeout(200)
            try:
                if pg.evaluate('window.__before') is None and pg.evaluate("!!document.getElementById('sh-app')"):
                    reloaded = True
                    break
            except Exception:
                pass
        check('update: Reload reloads the till once', reloaded)
        pg.wait_for_timeout(300)
        ver = pg.evaluate("new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = (e) => res(e.data); navigator.serviceWorker.controller.postMessage({ type: 'VERSION' }, [ch.port2]); })")
        check('update: the new version controls the till after Reload', ver == 'test0new0ver', ver)
        keys = pg.evaluate('caches.keys()')
        check('update: the old cache is deleted', ('dogejs-shop-app-' + v1) not in keys and 'dogejs-shop-app-test0new0ver' in keys, str(keys))
        check('update: no banner after reload', not pg.is_visible('#sh-update'))
        check('update: no console errors', not uerrs, '; '.join(uerrs[:2]))
        c.close()
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    b.close()
print('\nALL OK' if ok_all else '\nSOME CHECKS FAILED')
sys.exit(0 if ok_all else 1)

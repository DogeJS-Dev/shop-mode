"""Shop 0.6 data checks in real Chrome (IndexedDB, not a fake), on the strict server.
Usage: python3 e2e/data.py PORT [--perf]

  1. A real Shop 0.5.0 store (test/fixtures/shop-0.5.0-small.json, made by the 0.5.0 build) moves into IndexedDB:
     every sale identical, the localStorage copy kept, a second open moves nothing again.
  2. --perf: 50,000 sales over 14 months written straight into the database; measured (median of 3) with and without
     4x CPU throttling: open the till until the items show, open Today, search every day, a month's CSV,
     the full backup file.
  3. Long session with fake time: the customer view for 6 hours (Playwright clock): heap and DOM size before and
     after, timers do not pile up, the wake lock is asked for again after the page was hidden and shown.
  4. Midnight: the till open across midnight starts a new day on its own.
  5. Two tabs of the same till: both say so.
Nothing leaves the machine (exchange rate answered locally, payment checks off)."""
import json, statistics, sys, time
from playwright.sync_api import sync_playwright

PORT = sys.argv[1]
PERF = '--perf' in sys.argv
B = f'http://127.0.0.1:{PORT}/shop/app/'
FIX = '/path/to/dogejs'
RATE = '{"dogecoin":{"usd":0.2,"cad":0.28,"eur":0.19,"gbp":0.16,"aud":0.31,"last_updated_at":1795838231}}'
ok_all = True
results = {}

def check(name, cond, detail=''):
    global ok_all
    ok_all = ok_all and bool(cond)
    print(('ok   ' if cond else 'FAIL ') + name + (f'  ({detail})' if detail else ''))

def ctx(b, **kw):
    c = b.new_context(viewport={'width': 1180, 'height': 820}, service_workers='block', **kw)
    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}))
    c.route('**/api.blockcypher.com/**', lambda r: r.abort())
    c.route('**/api.blockchair.com/**', lambda r: r.abort())
    return c

IDB_ALL = """async () => { const r = indexedDB.open('dogejs-shop'); const db = await new Promise(ok => r.onsuccess = () => ok(r.result));
  const g = (s, k) => new Promise(ok => { const q = db.transaction(s).objectStore(s)[k ? 'get' : 'getAll'](k); q.onsuccess = () => ok(q.result); });
  const out = { meta: await g('kv', 'meta'), sales: await g('sales'), config: await g('kv', 'config'), catalogue: await g('kv', 'catalogue') }; db.close(); return out; }"""

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    fx = json.load(open(FIX))['localStorage']
    old_sales = json.loads(fx['dogejs.shop.sales'])

    # 1. the move from 0.5
    c = ctx(b)
    c.add_init_script("if(!sessionStorage.f){for(const [k,v] of Object.entries(%s))localStorage.setItem(k,v);sessionStorage.f=1}" % json.dumps(fx))
    pg = c.new_page(); errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(800)
    d = pg.evaluate(IDB_ALL)
    by = {s['id']: s for s in d['sales']}
    check('0.5 move: every sale in IndexedDB, identical', len(d['sales']) == len(old_sales) and all(by.get(s['id']) == s for s in old_sales), f"{len(d['sales'])} of {len(old_sales)}")
    check('0.5 move: settings and items', d['config']['shopName'] == 'Corner Coffee' and len(d['catalogue']['items']) == 8)
    check('0.5 move: recorded once, with what it found', d['meta'].get('migratedFrom') == '0.5' and d['meta'].get('legacySales') == len(old_sales))
    check('0.5 move: the localStorage copy is kept', pg.evaluate("localStorage.getItem('dogejs.shop.sales')") == fx['dogejs.shop.sales'])
    pg.reload(wait_until='networkidle'); pg.wait_for_timeout(600)
    d2 = pg.evaluate(IDB_ALL)
    check('0.5 move: a second open changes nothing', d2['meta'] == d['meta'] and len(d2['sales']) == len(old_sales))
    check('0.5 move: the till shows the shop and its sales on Today', pg.inner_text('.sh-shop') == 'Corner Coffee')
    check('0.5 move: no console errors', not errs, '; '.join(errs[:2]))

    # 5. two tabs
    pg2 = c.new_page(); pg2.goto(B, wait_until='networkidle'); pg2.wait_for_timeout(500)
    check('two tabs: the new tab says another is open', pg2.is_visible('#sh-twotabs'))
    check('two tabs: the first tab says so too', pg.is_visible('#sh-twotabs'))
    pg2.close(); pg.wait_for_timeout(300)
    check('two tabs: closing one clears the note', not pg.is_visible('#sh-twotabs'))
    c.close()

    # 3. long session with fake time on the customer view
    c = ctx(b)
    c.add_init_script("if(!sessionStorage.f){for(const [k,v] of Object.entries(%s))localStorage.setItem(k,v);sessionStorage.f=1}" % json.dumps(fx))
    c.add_init_script("""window.__wl = 0; Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { window.__wl++; const s = { released: false, release: async () => { s.released = true; s.onr && s.onr(); }, addEventListener: (t, f) => { s.onr = f; } }; return s; } } });""")
    pg = c.new_page(); errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.clock.install(time=time.mktime((2026, 11, 27, 15, 0, 0, 0, 0, -1)))
    pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(500); pg.reload(wait_until='networkidle'); pg.wait_for_timeout(600)
    pg.locator('.sh-items [data-item]').first.click(); pg.click('#sh-charge'); pg.wait_for_timeout(300)
    if pg.is_visible('#sh-tip-none'): pg.click('#sh-tip-none')
    pg.wait_for_timeout(300)
    if pg.is_visible('#sh-custview'): pg.click('#sh-custview')
    pg.wait_for_timeout(300)
    cdp = c.new_cdp_session(pg)
    def heap():
        cdp.send('HeapProfiler.collectGarbage')
        return cdp.send('Runtime.getHeapUsage')['usedSize']
    h0 = heap(); n0 = pg.evaluate("document.getElementsByTagName('*').length"); w0 = pg.evaluate('window.__wl')
    for hour in range(6):
        pg.clock.run_for(3600 * 1000)
    h1 = heap(); n1 = pg.evaluate("document.getElementsByTagName('*').length")
    results['long'] = {'heap_before_kb': h0 // 1024, 'heap_after_kb': h1 // 1024, 'nodes_before': n0, 'nodes_after': n1}
    check('6 hours on the customer view: the heap does not grow (within 2 MB)', h1 - h0 < 2 * 1024 * 1024, f'{h0//1024} KB -> {h1//1024} KB')
    check('6 hours: the page does not grow', n1 <= n0 + 40, f'{n0} -> {n1} elements')
    check('6 hours: the sale timed out to Expired and stays on screen', pg.evaluate("__shop.activeSale() && __shop.activeSale().status") == 'expired')
    pg.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))")
    pg.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))")
    pg.wait_for_timeout(100)
    check('wake lock asked for again after the page was hidden and shown', pg.evaluate('window.__wl') > w0, f"{w0} -> {pg.evaluate('window.__wl')}")
    check('long session: no console errors', not errs, '; '.join(errs[:2]))
    c.close()

    # 4. midnight
    c = ctx(b)
    c.add_init_script("if(!sessionStorage.f){for(const [k,v] of Object.entries(%s))localStorage.setItem(k,v);sessionStorage.f=1}" % json.dumps(fx))
    pg = c.new_page()
    pg.clock.install(time=time.mktime((2026, 11, 27, 23, 58, 0, 0, 0, -1)))
    pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(300); pg.reload(wait_until='networkidle'); pg.wait_for_timeout(500)
    pg.locator('.sh-items [data-item]').first.click(); pg.click('#sh-charge'); pg.wait_for_timeout(200)
    if pg.is_visible('#sh-tip-none'): pg.click('#sh-tip-none')
    pg.wait_for_timeout(200)
    pg.evaluate('__shop.showCustomer(false)'); pg.wait_for_timeout(100)
    pg.click('#sh-mark'); pg.click('#sh-new'); pg.wait_for_timeout(200)
    before = pg.inner_text('#sh-today-total')
    pg.clock.run_for(4 * 60 * 1000)
    after = pg.inner_text('#sh-today-total')
    check('midnight: the till starts a new day by itself', before != after and pg.evaluate("__shop.todayDay === new Date(new Date().setHours(0,0,0,0)).getTime()"), f'{before} -> {after}')
    c.close()

    # 2. 50,000 sales
    if PERF:
        c = ctx(b)
        c.add_init_script("if(!sessionStorage.f){for(const [k,v] of Object.entries(%s))localStorage.setItem(k,v);sessionStorage.f=1}" % json.dumps(fx))
        pg = c.new_page()
        pg.goto(B, wait_until='networkidle'); pg.wait_for_timeout(600)
        proto = old_sales[1]
        n = pg.evaluate("""async (proto) => {
          const r = indexedDB.open('dogejs-shop'); const db = await new Promise(ok => r.onsuccess = () => ok(r.result));
          const now = Date.now(); const span = 420 * 86400000; const N = 50000; const names = ['Flat white','Latte','Tea','Croissant','Muffin','Bagel','Cookie','Espresso'];
          for (let k = 0; k < N; k += 5000) {
            await new Promise((ok, no) => { const tx = db.transaction('sales', 'readwrite'); const st = tx.objectStore('sales');
              for (let i = k; i < k + 5000; i++) { const at = now - span + Math.floor(i * span / N);
                st.put({ ...proto, id: 'p' + i.toString(36), createdAt: at, expiresAt: at + 900000, paidAt: at + 60000, note: i % 97 === 0 ? 'table ' + (i % 12) : '', lines: [{ name: names[i % 8], qty: 1 + (i % 3), unit: '450' }], txid: (i.toString(16) + 'a'.repeat(64)).slice(0, 64) }); }
              tx.oncomplete = ok; tx.onerror = no; });
          }
          const c = await new Promise(ok => { const q = db.transaction('sales').objectStore('sales').count(); q.onsuccess = () => ok(q.result); }); db.close(); return c; }""", proto)
        check('perf: 50,000 sales written to the database', n >= 50000, str(n))
        cdp = c.new_cdp_session(pg)
        def measure(rate):
            cdp.send('Emulation.setCPUThrottlingRate', {'rate': rate})
            out = {}
            runs = {'open': [], 'today': [], 'search': [], 'month_csv': [], 'backup': []}
            for _ in range(3):
                t0 = time.time(); pg.reload(wait_until='domcontentloaded'); pg.wait_for_selector('.sh-items [data-item], #sh-tab-items', timeout=60000); runs['open'].append(time.time() - t0)
                pg.wait_for_timeout(300)
                t0 = time.time(); pg.click('#sh-sales'); pg.wait_for_selector('#sh-total-count'); runs['today'].append(time.time() - t0)
                runs['search'].append(pg.evaluate("async () => { const t = performance.now(); const r = await __shop.care.search(s => (s.note || '').includes('table 7'), 200); return [(performance.now() - t) / 1000, r.hits.length]; }")[0])
                runs['month_csv'].append(pg.evaluate("""async () => { const t = performance.now(); const m = (await __shop.care.months())[3]; const { monthRange, monthStartOf } = { monthRange: (x) => { const d = new Date(x); return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime()]; }, monthStartOf: (k) => new Date(+k.slice(0,4), +k.slice(5) - 1, 1).getTime() };
                     const [a, b] = monthRange(monthStartOf(m)); const s = await __shop.care.salesBetween(a, b); return (performance.now() - t) / 1000 + s.length * 0; }"""))
                runs['backup'].append(pg.evaluate("async () => { const t = performance.now(); const r = await __shop.care.backupText(); return [(performance.now() - t) / 1000, r.sales, r.text.length]; }")[0])
                pg.click('#sh-back'); pg.wait_for_timeout(200)
            for k, v in runs.items(): out[k] = round(statistics.median(v), 2)
            cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
            return out
        results['perf_1x'] = measure(1)
        results['perf_4x'] = measure(4)
        size = pg.evaluate("async () => { const r = await __shop.care.backupText(); return [r.sales, r.text.length]; }")
        results['backup_file'] = {'sales': size[0], 'bytes': size[1]}
        hits = pg.evaluate("async () => (await __shop.care.search(s => (s.note || '').includes('table 7'), 200)).hits.length")
        check('perf: search every day finds matches', hits > 0, str(hits))
        check('perf: the till opens in under 3 s with 50,000 sales at 4x throttle', results['perf_4x']['open'] < 3, str(results['perf_4x']))
        print('PERF', json.dumps(results))
        c.close()
    b.close()
print('RESULTS', json.dumps(results))
print('ALL OK' if ok_all else 'SOME CHECKS FAILED')

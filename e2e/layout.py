"""Layout matrix for the Shop till at REAL iPad, iPhone and Android viewport sizes (0.4).
Usage: python3 e2e/layout.py PORT [OUTDIR]

Sizes: iPad Safari with its bars, installed (standalone), Split View widths, Stage Manager-like odd windows, and
phones in both orientations (with and without Safari's bars). For each size, with the demo's items, it checks:
  keypad:   12 keys, all the same size, width/height within 1.25-1.47 (KEY_ASPECT 1.36), at most 128.5 px wide,
            at least 44 px high (40 on landscape phones under 360 px tall, 36 under 340), equal row and column gaps, the block centred in its space and inside it,
            the amount display centred on the keypad (two-pane and phone layouts alike);
  page:     no sideways scroll, the page itself never scrolls, Charge fully visible and >= 48 px high,
            no overlap between the keypad block, the amount display, the tabs and the Charge bar;
  items:    the items view shows "+ Add item" first and the tiles do not overlap;
  sale:     the QR code fully on screen; customer view: QR, amount and the Staff control on screen,
            the Staff control >= 48 px high;
  console:  no errors.
It saves a screenshot of the keypad and of the customer view at every size when OUTDIR is given."""
import json, sys
from playwright.sync_api import sync_playwright

PORT = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else None
BASE = f'http://127.0.0.1:{PORT}/shop/app/'
RATE = '{"dogecoin":{"usd":0.08,"cad":0.11,"eur":0.074,"gbp":0.063,"aud":0.12,"last_updated_at":1795838231}}'
SIZES = [
    # iPad Safari with the browser bars
    ('ipad-safari', 1180, 740), ('ipad-safari', 1080, 700), ('ipad-safari', 1024, 690), ('ipad-safari', 820, 1050), ('ipad-safari', 768, 954), ('ipad-safari', 744, 1053),
    # installed (standalone)
    ('ipad-app', 1180, 820), ('ipad-app', 1024, 768), ('ipad-app', 820, 1180), ('ipad-app', 834, 1194), ('ipad-app', 1366, 1024), ('ipad-app', 1024, 1366),
    # Split View widths, landscape and portrait heights
    ('split', 507, 740), ('split', 639, 740), ('split', 678, 820), ('split', 694, 820), ('split', 981, 740),
    ('split', 507, 1050), ('split', 639, 1180), ('split', 678, 1050), ('split', 694, 1366), ('split', 981, 1024),
    # Stage Manager-like windows
    ('stage', 900, 600), ('stage', 600, 900), ('stage', 1100, 650), ('stage', 750, 520), ('stage', 980, 1000), ('stage', 560, 700), ('stage', 1280, 560),
    # phones, portrait (some with Safari's bars) and landscape
    ('phone', 320, 568), ('phone', 375, 667), ('phone', 375, 553), ('phone', 390, 844), ('phone', 390, 664), ('phone', 393, 852), ('phone', 414, 896), ('phone', 430, 932), ('phone', 360, 800), ('phone', 412, 915),
    ('phone-l', 568, 320), ('phone-l', 667, 375), ('phone-l', 667, 325), ('phone-l', 844, 390), ('phone-l', 844, 340), ('phone-l', 852, 393), ('phone-l', 896, 414), ('phone-l', 932, 430), ('phone-l', 800, 360), ('phone-l', 915, 412),
]

KEYS_JS = """(() => {
  const ks = [...document.querySelectorAll('.sh-keys .sh-key')].filter(k => k.offsetParent);
  const r = ks.map(k => k.getBoundingClientRect());
  const box = (sel) => { const n = document.querySelector(sel); if (!n || !n.offsetParent) return null; const b = n.getBoundingClientRect(); return {x:b.x,y:b.y,r:b.right,b:b.bottom,w:b.width,h:b.height}; };
  return { keys: r.map(b => ({x:b.x,y:b.y,w:b.width,h:b.height})), block: box('.sh-keys'), area: box('.sh-keysblock'),
           display: box('.sh-display'), amount: box('#sh-amount'), tabs: box('.sh-tabs'), charge: box('#sh-charge'), chargebar: box('.sh-chargebar'),
           sw: document.documentElement.scrollWidth, sh: document.scrollingElement.scrollHeight,
           amountFits: (() => { const a = document.getElementById('sh-amount'); return a.scrollWidth <= a.clientWidth + 1; })() };
})()"""

def overlap(a, b):
    return a and b and min(a['r'], b['r']) - max(a['x'], b['x']) > 1 and min(a['b'], b['b']) - max(a['y'], b['y']) > 1

results, problems = [], []
with sync_playwright() as p:
    br = p.chromium.launch(channel='chrome')
    for kind, W, H in SIZES:
        c = br.new_context(viewport={'width': W, 'height': H}, has_touch=True, is_mobile=kind.startswith('phone'), service_workers='block')
        c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}))
        pg = c.new_page()
        errs = []
        pg.on('console', lambda m, e=errs: e.append(m.text[:160]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e, l=errs: l.append(str(e)[:160]))
        pg.goto(BASE + '#demo', wait_until='networkidle')
        pg.wait_for_timeout(200)
        tag = f'{kind} {W}x{H}'
        bad = []
        # Items view
        if pg.is_visible('#sh-tab-items'):
            pg.tap('#sh-tab-items')
        # 0.6: "+ Add item" leads only while the catalogue is small (under 6 items); then the first tile is an item.
        first = pg.evaluate("(() => { const g = document.querySelector('.sh-items'); const f = g && g.firstElementChild; return f ? (f.id || (f.dataset.item ? 'item' : f.className)) : null })()")
        if first not in ('sh-item-add', 'item'): bad.append(f'first tile {first}')
        tiles = pg.evaluate("[...document.querySelectorAll('.sh-items > *')].filter(n=>n.offsetParent).map(n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,r:b.right,b:b.bottom}})")
        for i in range(len(tiles)):
            for j in range(i + 1, len(tiles)):
                if overlap(tiles[i], tiles[j]): bad.append('item tiles overlap'); break
        if OUT: pg.screenshot(path=f'{OUT}/{kind}-{W}x{H}-items.png')
        # Keypad view
        if pg.is_visible('#sh-tab-keys'):
            pg.tap('#sh-tab-keys')
        for k in '450':
            pg.tap(f'[data-key="{k}"]')
        pg.wait_for_timeout(80)
        m = pg.evaluate(KEYS_JS)
        ks = m['keys']
        rec = {'kind': kind, 'w': W, 'h': H}
        if len(ks) != 12:
            bad.append(f'{len(ks)} keys visible')
        else:
            ws = [k['w'] for k in ks]; hs = [k['h'] for k in ks]
            rec['key'] = [round(ws[0], 1), round(hs[0], 1)]
            if max(ws) - min(ws) > 1 or max(hs) - min(hs) > 1: bad.append('keys differ in size')
            asp = ws[0] / hs[0]
            rec['aspect'] = round(asp, 3)
            if not 1.25 <= asp <= 1.47: bad.append(f'key aspect {asp:.2f}')
            if ws[0] > 128.5: bad.append(f'key too wide {ws[0]}')
            # 44 px is Apple's comfortable minimum; landscape phones with Safari's bars are shorter than 360 px: 40, and 36 under 340.
            if hs[0] < (36 if H < 340 else 40 if H < 360 else 44): bad.append(f'key too small {hs[0]:.0f}')
            colgap = ks[1]['x'] - (ks[0]['x'] + ks[0]['w']); rowgap = ks[3]['y'] - (ks[0]['y'] + ks[0]['h'])
            rec['gap'] = [round(colgap, 1), round(rowgap, 1)]
            if abs(colgap - rowgap) > 1 or colgap < 5: bad.append(f'gaps {colgap:.1f}/{rowgap:.1f}')
            cg2 = ks[2]['x'] - (ks[1]['x'] + ks[1]['w']); rg2 = ks[9]['y'] - (ks[6]['y'] + ks[6]['h'])
            if abs(cg2 - colgap) > 1 or abs(rg2 - rowgap) > 1: bad.append('uneven gaps')
            b, a = m['block'], m['area']
            if b['x'] < a['x'] - 0.5 or b['r'] > a['r'] + 0.5 or b['y'] < a['y'] - 0.5 or b['b'] > a['b'] + 0.5: bad.append('keypad outside its area')
            if abs((b['x'] - a['x']) - (a['r'] - b['r'])) > 2: bad.append('keypad not centred')
            d = m['display']
            # The amount display sits above the keypad in the same column: centred on it.
            if d and d['b'] <= b['y'] + 1 and min(d['r'], b['r']) - max(d['x'], b['x']) > 0 and abs((d['x'] + d['w'] / 2) - (b['x'] + b['w'] / 2)) > 2: bad.append('display not aligned with keypad')
            for name in ('display', 'tabs', 'chargebar'):
                if overlap(b, m[name]): bad.append(f'keypad overlaps {name}')
        ch = m['charge']
        if not ch or ch['y'] < 0 or ch['b'] > H + 0.5 or ch['h'] < 48: bad.append('Charge not fully visible')
        if m['sw'] > W: bad.append(f'sideways scroll {m["sw"]}')
        if m['sh'] > H: bad.append(f'page scrolls {m["sh"]}')
        if not m['amountFits']: bad.append('amount clipped')
        if OUT: pg.screenshot(path=f'{OUT}/{kind}-{W}x{H}-keys.png')
        # Sale and customer view
        pg.tap('#sh-charge')
        pg.wait_for_timeout(150)
        q = pg.evaluate("(() => { const n = document.querySelector('#sh-salepane .sh-qr'); if (!n) return null; const b = n.getBoundingClientRect(); return {y:b.y,b:b.bottom,w:b.width,r:b.right}; })()")
        if not q or q['b'] > H + 0.5 or q['y'] < 0 or q['r'] > W: bad.append('sale QR not on screen')
        pg.tap('#sh-custview')
        pg.wait_for_timeout(150)
        cv = pg.evaluate("""(() => { const box = (s) => { const n = document.querySelector(s); if (!n) return null; const b = n.getBoundingClientRect(); return {x:b.x,y:b.y,r:b.right,b:b.bottom,w:b.width,h:b.height}; };
          return { qr: box('#sh-customer .sh-c-qr'), amt: box('#sh-customer .sh-cust-main'), staff: box('#sh-hold'), sw: document.documentElement.scrollWidth }; })()""")
        for k in ('qr', 'amt', 'staff'):
            v = cv[k]
            if not v or v['y'] < 0 or v['b'] > H + 0.5 or v['x'] < 0 or v['r'] > W + 0.5: bad.append(f'customer {k} not on screen')
        if cv['staff'] and cv['staff']['h'] < 48: bad.append('Staff control < 48 px')
        if cv['qr'] and cv['staff'] and overlap(cv['qr'], cv['staff']): bad.append('Staff control over the QR')
        rec['qrCustomer'] = round(cv['qr']['w']) if cv['qr'] else 0
        if OUT: pg.screenshot(path=f'{OUT}/{kind}-{W}x{H}-customer.png')
        if errs: bad.append('console: ' + '; '.join(errs[:2]))
        rec['problems'] = bad
        results.append(rec)
        if bad: problems.append((tag, bad))
        print(('ok  ' if not bad else 'BAD ') + tag, 'key', rec.get('key'), 'aspect', rec.get('aspect'), 'gap', rec.get('gap'), 'QR', rec['qrCustomer'], '' if not bad else bad)
        c.close()
    br.close()
print(f'\n{len(results)} sizes, {len(problems)} with problems')
if OUT:
    json.dump(results, open(f'{OUT}/layout.json', 'w'), indent=1)
sys.exit(1 if problems else 0)

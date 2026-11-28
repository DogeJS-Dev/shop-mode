"""Captures the Shop screenshots for the site (demo, test network, fixed clock 14:05 so the Today chart is full).
Usage: python3 e2e/capture.py PORT RAWDIR   (PNG captures; webp.py converts and composes them)."""
import sys, datetime
from playwright.sync_api import sync_playwright
PORT, RAW = sys.argv[1], sys.argv[2]
B = f'http://127.0.0.1:{PORT}/shop/app/#demo'
RATE = '{"dogecoin":{"usd":0.08,"last_updated_at":1795838231}}'
T = datetime.datetime(2026, 11, 27, 14, 5, 0)
def ctx(b, w, h, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, color_scheme='dark' if dark else 'light', has_touch=True, service_workers='block')
    c.route('**/api.coingecko.com/**', lambda r: r.fulfill(status=200, body=RATE, headers={'access-control-allow-origin': '*'}))
    return c
def open_demo(c):
    pg = c.new_page()
    pg.clock.install(time=T)
    pg.clock.resume()
    pg.goto(B, wait_until='networkidle')
    pg.wait_for_timeout(400)
    return pg
def cart(pg):
    for t in ['d2', 'd2', 'd4']:
        pg.click(f'[data-item="{t}"]')
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    # Tablet landscape (iPad 10.9)
    c = ctx(b, 1180, 820); pg = open_demo(c)
    cart(pg); pg.wait_for_timeout(200)
    pg.screenshot(path=f'{RAW}/tablet.png')
    pg.click('#sh-charge'); pg.wait_for_timeout(500)
    pg.screenshot(path=f'{RAW}/tablet-qr.png')
    pg.click('#sh-custview'); pg.wait_for_timeout(300)
    pg.screenshot(path=f'{RAW}/tablet-customer.png')
    pg.dispatch_event('#sh-hold', 'pointerdown'); pg.wait_for_timeout(1100)
    pg.click('#sh-mark'); pg.wait_for_timeout(200)
    pg.click('#sh-new'); pg.click('#sh-sales'); pg.wait_for_timeout(300)
    pg.screenshot(path=f'{RAW}/today.png')
    c.close()
    # Phone (iPhone 15)
    c = ctx(b, 393, 852); pg = open_demo(c)
    cart(pg); pg.wait_for_timeout(200)
    pg.screenshot(path=f'{RAW}/phone.png')
    pg.click('#sh-charge'); pg.wait_for_timeout(300)
    pg.screenshot(path=f'{RAW}/phone-sale.png')
    pg.click('#sh-custview'); pg.wait_for_timeout(300)
    pg.screenshot(path=f'{RAW}/phone-qr.png')
    pg.wait_for_function("document.getElementById('sh-c-thanks')", timeout=15000); pg.wait_for_timeout(900)
    pg.screenshot(path=f'{RAW}/paid.png')
    pg.dispatch_event('#sh-hold', 'pointerdown'); pg.wait_for_timeout(1100)
    pg.click('#sh-receipt'); pg.wait_for_timeout(300)
    pg.screenshot(path=f'{RAW}/receipt.png')
    c.close()
    # Dark tablet till (for the README and checks)
    c = ctx(b, 1180, 820, dark=True); pg = open_demo(c)
    cart(pg); pg.wait_for_timeout(200)
    pg.screenshot(path=f'{RAW}/tablet-dark.png')
    c.close()
    b.close()
print('captured')

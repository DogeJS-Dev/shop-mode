"""The Shop app icon: one vector design (a striped shop awning over a Dogecoin coin, on DogeJS yellow), exported
to every size the till uses, under the file names the manifest and index.html already use.

    python3 site/icons.py            (needs Playwright's Chrome, which the e2e checks use too)

Writes to site/shop/app/icons/: icon.svg (favicon, rounded), icon-16/32.png (favicons), icon-192/512.png (rounded,
"any"), icon-maskable-192/512.png (full bleed, artwork inside the 80% safe circle), icon-180/167/152/120.png
(Apple touch, full bleed: iOS rounds the corners), and the iOS launch images splash-WxH.png. Also refreshes the
icon inside site/shop/install/{ipad,iphone,android}-3.svg (the product page's install pictures).
The two rejected candidates and the comparison page are in ./reports/z1-icons/."""
import os, re
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.abspath(os.path.join(HERE, '../../../../dogejs/site'))
OUT = os.path.join(SITE, 'shop/app/icons')
INK, Y, CREAM = '#2F220C', '#FDC606', '#FFFBEF'

def dsign(cx, cy, s, fill):
    """The Dogecoin D with its bar, height s, centred on cx, cy."""
    k = s / 100.0
    X = lambda x: f'{cx + (x - 50) * k:.1f}'
    Yy = lambda y: f'{cy + (y - 50) * k:.1f}'
    r1, r2 = 50 * k, 30 * k
    return (f'<path fill="{fill}" fill-rule="evenodd" d="M{X(26)} {Yy(0)}H{X(50)}A{r1:.1f} {r1:.1f} 0 0 1 {X(50)} {Yy(100)}H{X(26)}Z'
            f'M{X(42)} {Yy(20)}H{X(50)}A{r2:.1f} {r2:.1f} 0 0 1 {X(50)} {Yy(80)}H{X(42)}Z"/>'
            f'<rect fill="{fill}" x="{X(14)}" y="{Yy(43)}" width="{40 * k:.1f}" height="{14 * k:.1f}" rx="{3 * k:.1f}"/>')

def artwork():
    """The glyph on a 512 grid (no background)."""
    out = []
    x0, x1, y0, y1, n = 60, 452, 100, 196, 5
    w = (x1 - x0) / n
    for i in range(n):
        c = INK if i % 2 == 0 else CREAM
        xa = x0 + i * w
        out.append(f'<path fill="{c}" d="M{xa:.1f} {y0}H{xa + w:.1f}V{y1}A{w / 2:.1f} {w / 2 * 0.62:.1f} 0 0 1 {xa:.1f} {y1}Z"/>')
    out.append(f'<rect x="{x0 - 10}" y="{y0 - 26}" width="{x1 - x0 + 20}" height="34" rx="17" fill="{INK}"/>')
    out.append(f'<circle cx="256" cy="336" r="126" fill="{INK}"/>')
    out.append(f'<circle cx="256" cy="336" r="104" fill="none" stroke="{Y}" stroke-width="11"/>')
    out.append(dsign(263, 336, 124, Y))
    return ''.join(out)

def svg(kind):
    """kind: 'rounded' (transparent corners), 'square' (full bleed), 'maskable' (full bleed, artwork at 76%)."""
    art = artwork()
    if kind == 'maskable':
        art = f'<g transform="translate(256 256) scale(.76) translate(-256 -262)">{art}</g>'
    bg = f'<rect width="512" height="512" rx="{115 if kind == "rounded" else 0}" fill="{Y}"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">{bg}{art}</svg>'

def main():
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'icon.svg'), 'w').write(svg('rounded'))
    jobs = [('icon-16.png', 'rounded', 16), ('icon-32.png', 'rounded', 32), ('icon-192.png', 'rounded', 192), ('icon-512.png', 'rounded', 512),
            ('icon-maskable-192.png', 'maskable', 192), ('icon-maskable-512.png', 'maskable', 512),
            ('icon-180.png', 'square', 180), ('icon-167.png', 'square', 167), ('icon-152.png', 'square', 152), ('icon-120.png', 'square', 120)]
    splash = [(750, 1334), (1334, 750), (1179, 2556), (2556, 1179), (1290, 2796), (2796, 1290), (1488, 2266), (2266, 1488), (1640, 2360), (2360, 1640), (2048, 2732), (2732, 2048)]
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome')
        pg = b.new_page()
        for name, kind, size in jobs:
            pg.set_viewport_size({'width': size, 'height': size})
            pg.set_content(f'<html><body style="margin:0;background:transparent">{svg(kind).replace("<svg ", f"<svg width=\"{size}\" height=\"{size}\" ", 1)}</body></html>')
            pg.screenshot(path=os.path.join(OUT, name), omit_background=True, clip={'x': 0, 'y': 0, 'width': size, 'height': size})
        for w, h in splash:
            ic = round(min(w, h) * 0.28)
            body = (f'<html><body style="margin:0;height:100vh;background:{CREAM};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:{ic // 4}px">'
                    f'<div style="width:{ic}px;height:{ic}px;border-radius:{ic * .2237}px;overflow:hidden;box-shadow:0 4px 16px rgba(47,34,12,.18)">{svg("square").replace("<svg ", "<svg width=\"100%\" height=\"100%\" ", 1)}</div>'
                    f'<div style="font:800 {ic * 2 // 7}px Montserrat,Arial,sans-serif;color:{INK};letter-spacing:-.01em">Shop</div></body></html>')
            sp = b.new_page(viewport={'width': w, 'height': h})
            sp.set_content(body)
            sp.screenshot(path=os.path.join(OUT, f'splash-{w}x{h}.png'))
            sp.close()
        b.close()
    # the product page's install pictures: the icon on the home screen (third step)
    small = svg('square').replace('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">', '').replace('</svg>', '')
    for f in ('ipad-3.svg', 'iphone-3.svg', 'android-3.svg'):
        path = os.path.join(SITE, 'shop/install', f)
        if not os.path.exists(path):
            continue
        t = open(path).read()
        if '<clipPath id="sic">' not in t:
            t = t.replace('<rect width="240"', '<defs><clipPath id="sic"><rect width="512" height="512" rx="115"/></clipPath></defs><rect width="240"', 1)
        m = re.search(r'<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="[\d.]+" fill="#FDC606"/>', t)
        if not m:
            m2 = re.search(r'<g id="shop-icon" transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)">.*?</g></g>', t)
            if not m2:
                print('no icon found in', f)
                continue
            x, y, sc = float(m2.group(1)), float(m2.group(2)), float(m2.group(3))
            start, end = m2.span()
        else:
            x, y, size = float(m.group(1)), float(m.group(2)), float(m.group(3))
            sc = size / 512
            # the old icon ran from the yellow square to the end of its receipt lines
            start = m.start()
            old_end = t.find('<circle', t.find('stroke-linecap="round"/>', start))
            end = old_end
        icon = f'<g id="shop-icon" transform="translate({x} {y}) scale({sc})"><g clip-path="url(#sic)">{small}</g></g>'
        t = t[:start] + icon + t[end:]
        open(path, 'w').write(t)
    print('icons written to', OUT)

if __name__ == '__main__':
    main()

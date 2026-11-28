"""Turns the raw captures into the site's WebP screenshots and composes card-shop.webp (1280x800 on #FFFBEF).
Usage: python3 e2e/webp.py RAWDIR"""
import sys
from PIL import Image, ImageDraw, ImageFilter
RAW = sys.argv[1]
SHOTS = '../website/site/images/shots/'
MAP = {'tablet': 'shop-tablet', 'tablet-qr': 'shop-tablet-qr', 'today': 'shop-today', 'phone': 'shop-phone', 'phone-qr': 'shop-phone-qr', 'paid': 'shop-paid', 'receipt': 'shop-receipt'}
for src, dst in MAP.items():
    im = Image.open(f'{RAW}/{src}.png').convert('RGB')
    im.save(SHOTS + dst + '.webp', 'WEBP', quality=84, method=6)
    print(dst, im.size)

def rounded(im, r):
    m = Image.new('L', im.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, im.width - 1, im.height - 1), r, fill=255)
    out = Image.new('RGBA', im.size)
    out.paste(im, (0, 0), m)
    return out

def device(shot, width, bezel, radius, inner):
    s = shot.resize((width, round(shot.height * width / shot.width)), Image.LANCZOS)
    W, H = s.width + 2 * bezel, s.height + 2 * bezel
    frame = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(frame).rounded_rectangle((0, 0, W - 1, H - 1), radius, fill='#2F220C')
    frame.alpha_composite(rounded(s.convert('RGBA'), inner), (bezel, bezel))
    return frame

def shadow(img, blur=18, off=(0, 14), alpha=60):
    sh = Image.new('RGBA', (img.width + 80, img.height + 80), (0, 0, 0, 0))
    a = img.split()[3].point(lambda v: alpha if v else 0)
    base = Image.new('RGBA', img.size, (47, 34, 12, 255)); base.putalpha(a)
    sh.alpha_composite(base, (40 + off[0], 40 + off[1]))
    return sh.filter(ImageFilter.GaussianBlur(blur))

card = Image.new('RGBA', (1280, 800), '#FFFBEF')
tab = device(Image.open(f'{RAW}/tablet.png'), 860, 16, 40, 24)
ph = device(Image.open(f'{RAW}/phone-qr.png'), 268, 10, 40, 30)
tx, ty = 44, (800 - tab.height) // 2 - 10
px, py = 1280 - ph.width - 50, 800 - ph.height - 44
for img, x, y in ((tab, tx, ty), (ph, px, py)):
    s = shadow(img)
    card.alpha_composite(s, (x - 40, y - 40))
    card.alpha_composite(img, (x, y))
card.convert('RGB').save(SHOTS + 'card-shop.webp', 'WEBP', quality=86, method=6)
print('card-shop', card.size, 'tablet', tab.size, (tx, ty), 'phone', ph.size, (px, py))

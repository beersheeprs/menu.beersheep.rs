#!/usr/bin/env python3
"""Birthday campaign pictures (1st birthday, 26 Dec 2026) as SVG compositions for VectorCraft.

Writes <format>-<lang>.svg next to this file; open each in VectorCraft, check, save the
.vectorcraft and export the PNG there. The logo paths come from beersheep-logo.svg (the
BeerSheep logo without the "Prodavnica piva" line), recoloured.

  python3 make.py
"""
import math
import random
import re
from pathlib import Path

HERE = Path(__file__).parent

# The menu site's dark palette (styles.css :root) + the logo's amber + the site's bunting colours
BG = '#231f20'
INK_ON_AMBER = '#231f20'
GREEN = '#4dac68'
AMBER = '#F8AB26'
CREAM = '#F4EDE3'
BEIGE = '#BBB5AC'
FLAGS = ['#4dac68', AMBER, '#e2725b', '#5b8fd9', CREAM]

HEAD = 'Rockwell'
BODY = 'Avenir Next'

TEXT = {
    'en': {
        'garden': 'GARDEN',
        'years': 'YEAR',
        'headline': 'Birthday Party',
        'invited': "You're invited!",
        'when': 'SATURDAY · 26 DECEMBER · 20:00',
        'music': 'Music by Vladimir Dragaš',
        'where': 'Kneginje Zorke 3, Vračar',
        'url': 'menu.beersheep.rs/birthday',
    },
    'sr': {
        'garden': 'GARDEN',
        'years': 'ГОДИНА',
        'headline': 'Рођенданска журка',
        'invited': 'Позвани сте!',
        'when': 'СУБОТА · 26. ДЕЦЕМБАР · 20:00',
        'music': 'Музика: Владимир Драгаш',
        'where': 'Кнегиње Зорке 3, Врачар',
        'url': 'menu.beersheep.rs/sr/birthday',
    },
}

LOGO_SVG = (HERE / 'beersheep-logo.svg').read_text()
# The /birthday/ page's background pattern (make_pattern.py): one sheep in <defs>, placed by <use>
PATTERN_SVG = (HERE.parents[1] / 'src/assets/birthday-pattern.svg').read_text()
PATTERN_TILE = float(re.search(r'viewBox="0 0 ([\d.]+)', PATTERN_SVG).group(1))
PATTERN_SHEEP = re.search(r'<g id="s">(.*?)</g></defs>', PATTERN_SVG, re.S).group(1)
PATTERN_USES = ''.join(re.findall(r'<use [^>]*/>', PATTERN_SVG))
LOGO_W, LOGO_H = (float(v) for v in re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', LOGO_SVG).groups())
LOGO_BODY = re.search(r'<svg[^>]*>(.*)</svg>', LOGO_SVG, re.S).group(1)
LOGO_BODY = re.sub(r'<title>.*?</title>', '', LOGO_BODY, flags=re.S)


def logo(cx, top, width, color):
    s = width / LOGO_W
    body = re.sub(r'fill="#[0-9a-fA-F]{6}"', f'fill="{color}"', LOGO_BODY)
    return f'<g id="logo" transform="translate({cx - width / 2:.2f} {top:.2f}) scale({s:.5f})">{body}</g>'


def pattern(width, height, scale=1.4, opacity=0.07):
    """The page's sheep pattern, tiled over the whole picture behind everything, faint cream"""
    tile = PATTERN_TILE * scale
    tiles = ''.join(
        f'<g transform="translate({tx * tile:.1f} {ty * tile:.1f}) scale({scale})">{PATTERN_USES}</g>'
        for ty in range(math.ceil(height / tile)) for tx in range(math.ceil(width / tile))
    )
    return (f'<defs><g id="s" fill="{CREAM}">{PATTERN_SHEEP}</g></defs>'
            f'<g id="pattern" opacity="{opacity}">{tiles}</g>')


def text(x, y, s, size, font=BODY, weight='normal', color=CREAM, anchor='middle', spacing=0):
    s = s.replace('&', '&amp;').replace('<', '&lt;')
    ls = f' letter-spacing="{spacing}"' if spacing else ''
    return (f'<text x="{x}" y="{y}" font-family="{font}" font-weight="{weight}" font-size="{size}" '
            f'fill="{color}" text-anchor="{anchor}"{ls}>{s}</text>')


def bunting(width, sag=26, flag_w=46, flag_h=58, gap=34, top=10):
    """A string of triangle flags across the top, hanging in a shallow curve."""
    out = [f'<path d="M0 {top} Q{width / 2} {top + 2 * sag} {width} {top}" fill="none" stroke="{BEIGE}" stroke-width="2.5"/>']
    y_at = lambda x: top + 4 * sag * (x / width) * (1 - x / width)  # the curve's y at x
    x, i = gap / 2, 0
    while x + flag_w <= width:
        x0, x1 = x, x + flag_w
        y0, y1 = y_at(x0), y_at(x1)
        out.append(f'<path d="M{x0:.1f} {y0:.1f} L{x1:.1f} {y1:.1f} L{(x0 + x1) / 2:.1f} {(y0 + y1) / 2 + flag_h:.1f} Z" '
                   f'fill="{FLAGS[i % len(FLAGS)]}"/>')
        x += flag_w + gap
        i += 1
    return f'<g id="bunting">{"".join(out)}</g>'


def confetti(width, height, n, seed, keep_out):
    """Scattered dots and short strips, away from the boxes in keep_out [(x0, y0, x1, y1)]."""
    rnd = random.Random(seed)
    out = []
    tries = 0
    while len(out) < n and tries < n * 50:
        tries += 1
        x, y = rnd.uniform(20, width - 20), rnd.uniform(110, height - 20)
        if any(x0 - 20 < x < x1 + 20 and y0 - 20 < y < y1 + 20 for x0, y0, x1, y1 in keep_out):
            continue
        c = rnd.choice(FLAGS)
        if rnd.random() < 0.55:
            out.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{rnd.uniform(4, 8):.1f}" fill="{c}"/>')
        else:
            a = rnd.uniform(0, 180)
            out.append(f'<rect x="{x - 9:.0f}" y="{y - 3:.0f}" width="18" height="6" rx="3" fill="{c}" '
                       f'transform="rotate({a:.0f} {x:.0f} {y:.0f})"/>')
    return f'<g id="confetti" opacity="0.9">{"".join(out)}</g>'


def badge(cx, cy, r, t):
    """Amber circle with the age, a ring around it, and the word for years."""
    return (f'<g id="badge"><circle cx="{cx}" cy="{cy}" r="{r + 16}" fill="none" stroke="{AMBER}" stroke-width="5"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{AMBER}"/>'
            + text(cx, cy + r * 0.38, '1', r * 1.25, HEAD, 'bold', INK_ON_AMBER)
            + text(cx, cy + r * 0.72, t['years'], r * 0.17, BODY, 'bold', INK_ON_AMBER, spacing=r * 0.035)
            + '</g>')


def svg(width, height, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}px" height="{height}px" '
            f'viewBox="0 0 {width} {height}"><rect id="background" width="{width}" height="{height}" fill="{BG}"/>'
            f'{pattern(width, height)}{body}</svg>\n')


def post(t, w=1080, h=1350):
    cx = w / 2
    parts = [
        confetti(w, h, 34, 1, [(260, 120, 820, 1290)]),
        bunting(w),
        logo(cx, 150, 330, CREAM),
        text(cx, 480, t['garden'], 34, BODY, 'bold', GREEN, spacing=12),
        badge(cx, 680, 150, t),
        text(cx, 970, t['headline'], 82, HEAD, 'bold', CREAM),
        text(cx, 1035, t['invited'], 40, BODY, 'bold', GREEN),
        text(cx, 1125, t['when'], 34, BODY, 'bold', CREAM, spacing=2),
        text(cx, 1175, t['music'], 32, BODY, 'normal', BEIGE),
        text(cx, 1220, t['where'], 30, BODY, 'normal', BEIGE),
        text(cx, 1300, t['url'], 26, BODY, 'bold', GREEN),
    ]
    return svg(w, h, ''.join(parts))


def story(t, w=1080, h=1920):
    # Instagram covers ~250 px at the top and bottom; the band at 1470–1650 stays empty for
    # the countdown sticker
    cx = w / 2
    parts = [
        confetti(w, h, 44, 2, [(220, 200, 860, 1440), (140, 1460, 940, 1660)]),
        bunting(w, top=150, sag=30),
        logo(cx, 300, 330, CREAM),
        text(cx, 630, t['garden'], 34, BODY, 'bold', GREEN, spacing=12),
        badge(cx, 840, 150, t),
        text(cx, 1130, t['headline'], 82, HEAD, 'bold', CREAM),
        text(cx, 1195, t['invited'], 40, BODY, 'bold', GREEN),
        text(cx, 1275, t['when'], 34, BODY, 'bold', CREAM, spacing=2),
        text(cx, 1325, t['music'], 32, BODY, 'normal', BEIGE),
        text(cx, 1372, t['where'], 32, BODY, 'normal', BEIGE),
        text(cx, 1425, t['url'], 28, BODY, 'bold', GREEN),
    ]
    return svg(w, h, ''.join(parts))


def og(t, w=1200, h=630):
    # Link preview: badge on the left, text on the right (crops to ~1.91:1 everywhere)
    x = 520
    parts = [
        confetti(w, h, 18, 3, [(90, 140, 470, 580), (500, 120, 1180, 600)]),
        bunting(w, sag=18, flag_w=40, flag_h=50, gap=30),
        badge(285, 360, 150, t),
        logo(x + 120, 115, 240, CREAM),
        text(x, 368, t['garden'], 24, BODY, 'bold', GREEN, 'start', spacing=9),
        text(x, 443, t['headline'], 54, HEAD, 'bold', CREAM, 'start'),
        text(x, 500, t['when'], 26, BODY, 'bold', CREAM, 'start', spacing=1.5),
        text(x, 542, t['music'], 25, BODY, 'normal', BEIGE, 'start'),
        text(x, 580, t['where'], 23, BODY, 'normal', BEIGE, 'start'),
    ]
    return svg(w, h, ''.join(parts))


for lang, t in TEXT.items():
    for name, fn in (('og', og), ('post', post), ('story', story)):
        (HERE / f'{name}-{lang}.svg').write_text(fn(t))
        print(f'{name}-{lang}.svg')

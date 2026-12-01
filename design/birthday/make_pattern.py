#!/usr/bin/env python3
"""Sheep pattern tile for the /birthday/ page background → src/assets/birthday-pattern.svg

One sheep (design/birthday/sheep-mask.svg: beersheep-sheep.svg trimmed to one colour) defined once and placed ~11 times at random sizes,
angles and directions, kept clear of the tile edges so the repeat has no cut-off sheep. The
page paints it as a CSS mask in the text colour (styles.css .bday-body::before).

  python3 design/birthday/make_pattern.py
"""
import math
import random
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHEEP = (ROOT / 'design/birthday/sheep-mask.svg').read_text()
W, H = (float(v) for v in re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', SHEEP).groups())
PATHS = re.search(r'<svg[^>]*>(.*)</svg>', SHEEP, re.S).group(1)

TILE = 640
COUNT = 11
rnd = random.Random(26122026)
placed = []  # (x, y, radius)
tries = 0
while len(placed) < COUNT and tries < 20000:
    tries += 1
    width = rnd.uniform(70, 130)  # sheep width in px
    r = width * 0.62  # bounding circle of the sheep, any rotation
    x, y = rnd.uniform(r + 6, TILE - r - 6), rnd.uniform(r + 6, TILE - r - 6)
    if all(math.hypot(x - p[0], y - p[1]) > r + p[2] + 18 for p in placed):
        placed.append((x, y, r, width, rnd.uniform(-35, 35), rnd.random() < 0.4))

uses = []
for x, y, r, width, angle, flip in placed:
    s = width / W
    sx = -s if flip else s
    uses.append(f'<use href="#s" transform="translate({x:.1f} {y:.1f}) rotate({angle:.0f}) '
                f'scale({sx:.4f} {s:.4f}) translate({-W / 2:.1f} {-H / 2:.1f})"/>')

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
       f'width="{TILE}" height="{TILE}" viewBox="0 0 {TILE} {TILE}">'
       f'<defs><g id="s">{PATHS}</g></defs>{"".join(uses)}</svg>\n')
out = ROOT / 'src/assets/birthday-pattern.svg'
out.write_text(svg)
print(f'{out.relative_to(ROOT)}: {len(placed)} sheep, {len(svg)} bytes')

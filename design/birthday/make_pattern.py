#!/usr/bin/env python3
"""Sheep pattern tile for the background of every page → src/assets/pattern.svg

One sheep (design/birthday/sheep-mask.svg: beersheep-sheep.svg trimmed to one colour) defined once and placed 26 times at random sizes,
any angle and either direction, anywhere in the tile: a sheep crossing an edge is drawn again on
the opposite side, and spacing is measured around the wrap, so the repeat has no seams. The
page paints it as a CSS mask in the text colour (styles.css .sheep-bg::before), inlined into
styles.css at build (build.js inlinePattern()).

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
# Whole-number coordinates: the sheep is drawn at most ~135 px wide (a third of its 383-unit
# viewBox), so rounding moves points by under half a pixel and saves a third of the file
PATHS = re.sub(r'-?\d+\.\d+', lambda m: str(round(float(m.group()))), PATHS)


def compact(d):
    """Same points, shorter text: each point relative to the one before (small numbers), the command
    letter only when it changes, no space before a minus. Halves the gzipped file, and the page
    carries it inside styles.css (inlinePattern() in build.js), so every byte is render-blocking."""
    tokens = re.findall(r'[MLCZ]|-?\d+', d)
    out, last, i = [], '', 0
    x = y = sx = sy = 0

    def nums(values):
        text = ''
        for v in values:
            text += str(v) if not text or v < 0 else f' {v}'
        return text

    while i < len(tokens):
        cmd = tokens[i]
        i += 1
        if cmd == 'Z':
            out.append('z')
            x, y, last = sx, sy, 'z'
            continue
        n = 6 if cmd == 'C' else 2
        pts = [int(t) for t in tokens[i:i + n]]
        i += n
        rel = [v - (x if k % 2 == 0 else y) for k, v in enumerate(pts)]
        text = nums(rel)
        letter = cmd.lower()
        if letter == last and letter != 'm':
            out.append(text if text.startswith('-') else f' {text}')
        else:
            out.append(letter + text)
        x, y = pts[-2], pts[-1]
        if cmd == 'M':
            sx, sy = x, y
        last = letter
    return ''.join(out)


PATHS = re.sub(r' d="([^"]+)"', lambda m: f' d="{compact(m.group(1))}"', PATHS)

TILE = 960
COUNT = 26
rnd = random.Random(26122026)


def wrap(a, b):
    """Distance along one axis on the torus: the tile repeats, so the far side of an edge is next door"""
    return min(abs(a - b), TILE - abs(a - b))


# Best-candidate (Mitchell) sampling: each sheep goes to the farthest of a few random spots from
# the ones already placed (gap between outlines), so they spread evenly without lining up
placed = []  # (x, y, r, width, angle, flip)
for _ in range(COUNT):
    width = rnd.uniform(55, 135)  # sheep width in px
    r = width * 0.62  # bounding circle of the sheep, any rotation
    best, best_gap = None, -1e9
    for _ in range(40):
        x, y = rnd.uniform(0, TILE), rnd.uniform(0, TILE)
        gap = min((math.hypot(wrap(x, p[0]), wrap(y, p[1])) - r - p[2] for p in placed), default=1e9)
        if gap > best_gap:
            best, best_gap = (x, y), gap
    placed.append((*best, r, width, rnd.uniform(0, 360), rnd.random() < 0.5))

uses = []
for x, y, r, width, angle, flip in placed:
    s = width / W
    sx = -s if flip else s
    # the sheep itself, plus a copy one tile over wherever it crosses an edge
    xs = [x] + ([x + TILE] if x - r < 0 else []) + ([x - TILE] if x + r > TILE else [])
    ys = [y] + ([y + TILE] if y - r < 0 else []) + ([y - TILE] if y + r > TILE else [])
    for cx in xs:
        for cy in ys:
            uses.append(f'<use href="#s" transform="translate({cx:.1f} {cy:.1f}) rotate({angle:.0f}) '
                        f'scale({sx:.4f} {s:.4f}) translate({-W / 2:.1f} {-H / 2:.1f})"/>')

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" '
       f'width="{TILE}" height="{TILE}" viewBox="0 0 {TILE} {TILE}">'
       f'<defs><g id="s">{PATHS}</g></defs>{"".join(uses)}</svg>\n')
out = ROOT / 'src/assets/pattern.svg'
out.write_text(svg)
print(f'{out.relative_to(ROOT)}: {len(placed)} sheep, {len(svg)} bytes')

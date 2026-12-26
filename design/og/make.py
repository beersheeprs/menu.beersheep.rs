#!/usr/bin/env python3
"""Link previews (og:image, 1200×630) of the store, drinks and numbers pages, EN + SR, as SVG for VectorCraft.

Same look as the birthday pictures (design/birthday/make.py: dark palette, BeerSheep logo, the
sheep pattern), without the party. Writes og-<page>-<lang>.svg next to this file; open each in
VectorCraft, export the PNG there and copy it to src/assets/og-<page>[-sr].png (head.ejs).
No counts or prices in the text: the pictures must not go out of date.

  python3 make.py
"""
import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.dont_write_bytecode = True  # no __pycache__ in design/birthday
_spec = importlib.util.spec_from_file_location('bday', HERE.parent / 'birthday' / 'make.py')
b = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(b)

PAGES = {
    'store': {
        'accent': b.AMBER,
        'en': {
            'kicker': 'BEER STORE',
            'headline': ['Bottles', '& cans'],
            'sub': 'Craft beer, local and imported',
            'where': 'Balkanska 21, Belgrade',
        },
        'sr': {
            'kicker': 'BEER STORE',
            'headline': ['Флаше', 'и лименке'],
            'sub': 'Крафт пиво, домаће и страно',
            'where': 'Балканска 21, Београд',
        },
    },
    'drinks': {
        'accent': b.GREEN,
        'en': {
            'kicker': 'GARDEN',
            'headline': ['Coffee, tea', '& spirits'],
            'sub': 'Rakija · gin · whisky · rum',
            'where': 'Kneginje Zorke 3, Vračar',
        },
        'sr': {
            'kicker': 'GARDEN',
            'headline': ['Кафа, чај', 'и жестина'],
            'sub': 'Ракија · џин · виски · рум',
            'where': 'Кнегиње Зорке 3, Врачар',
        },
    },
    'numbers': {
        'accent': b.GREEN,
        'en': {
            'kicker': 'GARDEN',
            'headline': ['The Garden', 'in numbers'],
            'sub': 'Beers · breweries · countries · styles',
            'where': 'Kneginje Zorke 3, Vračar',
        },
        'sr': {
            'kicker': 'GARDEN',
            'headline': ['Garden', 'у бројкама'],
            'sub': 'Пива · пиваре · земље · стилови',
            'where': 'Кнегиње Зорке 3, Врачар',
        },
    },
    'storenumbers': {
        'accent': b.AMBER,
        'en': {
            'kicker': 'BEER STORE',
            'headline': ['Our shelves', 'in numbers'],
            'sub': 'Beers · breweries · countries · styles',
            'where': 'Balkanska 21, Belgrade',
        },
        'sr': {
            'kicker': 'BEER STORE',
            'headline': ['Наше полице', 'у бројкама'],
            'sub': 'Пива · пиваре · земље · стилови',
            'where': 'Балканска 21, Београд',
        },
    },
}


def og(t, accent, w=1200, h=630):
    # Logo on the left, text on the right, all inside the ~1.91:1 crop
    x = 560
    parts = [
        f'<rect id="rule" x="{x}" y="138" width="64" height="6" rx="3" fill="{accent}"/>',
        b.logo(290, 150, 380, b.CREAM),
        b.text(x, 200, t['kicker'], 28, b.BODY, 'bold', accent, 'start', spacing=10),
        b.text(x, 290, t['headline'][0], 72, b.HEAD, 'bold', b.CREAM, 'start'),
        b.text(x, 370, t['headline'][1], 72, b.HEAD, 'bold', b.CREAM, 'start'),
        b.text(x, 440, t['sub'], 28, b.BODY, 'normal', b.BEIGE, 'start'),
        b.text(x, 500, t['where'], 26, b.BODY, 'bold', accent, 'start', spacing=1),
    ]
    return b.svg(w, h, ''.join(parts))


if __name__ == '__main__':
    for page, cfg in PAGES.items():
        for lang in ('en', 'sr'):
            name = f'og-{page}-{lang}.svg'
            (HERE / name).write_text(og(cfg[lang], cfg['accent']))
            print(name)

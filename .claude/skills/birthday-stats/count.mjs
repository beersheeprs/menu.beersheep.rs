#!/usr/bin/env node
// Garden "year in numbers" for the birthday page (src/data/birthday.json → stats), counted
// from the garden's scraper D1 (bsh-scrapper, ../cf-scraper/apps/api). See SKILL.md.
//
//   node .claude/skills/birthday-stats/count.mjs --yes            # read production once, print the digest
//   node .claude/skills/birthday-stats/count.mjs --from <file>    # reuse a saved fetch (no D1 reads)
//   ... --write                                                    # also update the stats values in birthday.json
//
// Production is only read (one SELECT, ~5 reads per beer: ~1.6k rows at 335 beers, 2026-12-01).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

const ROOT = new URL('../../../', import.meta.url).pathname;
const { values: args } = parseArgs({
    options: {
        yes: { type: 'boolean', default: false },
        from: { type: 'string' },
        write: { type: 'boolean', default: false },
        'cf-scraper': { type: 'string', default: join(ROOT, '../cf-scraper/apps/api') },
        // Last full dump from before menu_history existed (2026-10-05): the garden's beers up to then
        backup: { type: 'string', default: join(ROOT, '../cf-scraper/backups/prod-20261001-2326.sql') },
    },
});

// One row per beer with the menus it is on now and has been on since menu_history started
const QUERY = `SELECT b.untappd_id, b.name, b.style, b.brewery_untappd_id, b.brewery_name, br.name AS brewery, br.country,
 EXISTS(SELECT 1 FROM tap_menu t WHERE t.untappd_id=b.untappd_id) AS tap,
 EXISTS(SELECT 1 FROM stock_menu s WHERE s.untappd_id=b.untappd_id) AS stock,
 EXISTS(SELECT 1 FROM store_menu m WHERE m.untappd_id=b.untappd_id) AS store,
 EXISTS(SELECT 1 FROM menu_history h WHERE h.untappd_id=b.untappd_id AND h.menu IN ('tap','stock')) AS hist_garden,
 EXISTS(SELECT 1 FROM menu_history h WHERE h.untappd_id=b.untappd_id AND h.menu='store') AS hist_store
FROM beers b LEFT JOIN brewery br ON br.untappd_id=b.brewery_untappd_id`;

let fetched;
if (args.from) {
    fetched = JSON.parse(readFileSync(args.from, 'utf8'));
} else {
    if (!args.yes) {
        console.error(
            'This reads the production bsh-scrapper D1 once (~5 row reads per beer; free plan: 5M/day).\n' +
                'Get the user\'s OK, then run again with --yes, or reuse a saved fetch with --from <file>.'
        );
        process.exit(1);
    }
    const out = execFileSync(
        'npx',
        ['wrangler', 'd1', 'execute', 'bsh-scrapper', '--remote', '--json', '--command', QUERY],
        { cwd: args['cf-scraper'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] }
    );
    fetched = JSON.parse(out);
    const dir = join(ROOT, '.cache/birthday-stats');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `bsh-${new Date().toISOString().slice(0, 10)}.json`);
    writeFileSync(file, JSON.stringify(fetched));
    console.error(`Saved the fetch to ${file} (reuse with --from)`);
}
const { results: rows, meta } = fetched[0];

// Beers in the pre-history dump were garden beers (the store had no menu before 2026-11)
let before = new Set();
if (existsSync(args.backup)) {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(args.backup, 'utf8'));
    before = new Set(db.prepare('SELECT untappd_id FROM beers').all().map((r) => r.untappd_id));
} else {
    console.error(`No backup at ${args.backup}: beers on both menus before 2026-10-05 may count as store-only`);
}

// Garden: on a garden menu now or in its history, in the old dump, or on no menu at all (came
// and went before history started, when only the garden was scraped). Store-only beers are out.
const garden = rows.filter(
    (r) => r.tap || r.stock || r.hist_garden || before.has(r.untappd_id) || !(r.store || r.hist_store)
);

// Untappd lists the UK nations separately
const UK = new Set(['England', 'Scotland', 'Wales', 'Northern Ireland']);
const country = (c) => (UK.has(c) ? 'United Kingdom' : c);
const breweryKey = (r) => r.brewery_untappd_id || (r.brewery_name || '').trim().toLowerCase() || null;
const distinct = (fn) => new Set(garden.map(fn).filter(Boolean)).size;
const top = (fn, n = 5) => {
    const counts = new Map();
    for (const r of garden) {
        const k = fn(r);
        if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, n);
};

const beers = garden.length;
const numbers = {
    beers: `${Math.floor(beers / 10) * 10}+`,
    breweries: String(distinct(breweryKey)),
    countries: String(distinct((r) => r.country && country(r.country))),
    styles: String(distinct((r) => r.style)),
};
const serbian = garden.filter((r) => r.country === 'Serbia').length;
const breweryName = new Map(garden.map((r) => [breweryKey(r), r.brewery || r.brewery_name || `Untappd brewery ${r.brewery_untappd_id}`]));

const fmt = (list) => list.map(([k, n]) => `${k} (${n})`).join(', ');
console.log(`## Garden year in numbers (${new Date().toISOString().slice(0, 10)})

| key | value | exact |
|---|---|---|
| beers | ${numbers.beers} | ${beers} different beers |
| breweries | ${numbers.breweries} | |
| countries | ${numbers.countries} | UK nations merged; Untappd's own count: ${distinct((r) => r.country)} |
| styles | ${numbers.styles} | |

Fun facts
- Serbian beers: ${serbian} of ${beers} (${Math.round((serbian / beers) * 100)}%)
- Top countries: ${fmt(top((r) => r.country && country(r.country)))}
- Top breweries: ${fmt(top(breweryKey).map(([k, n]) => [breweryName.get(k), n]))}
- Top style families: ${fmt(top((r) => (r.style || '').split(' - ')[0]))}

Source: bsh-scrapper, ${rows.length} beers (${rows.length - beers} store-only left out)${meta?.rows_read ? `, ${meta.rows_read} rows read` : ''}.`);

if (args.write) {
    const file = join(ROOT, 'src/data/birthday.json');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    let changed = 0;
    for (const stat of config.stats || []) {
        if (stat.key in numbers && stat.value !== numbers[stat.key]) {
            console.error(`${stat.key}: ${stat.value} → ${numbers[stat.key]}`);
            stat.value = numbers[stat.key];
            changed++;
        }
    }
    writeFileSync(file, JSON.stringify(config, null, 4) + '\n');
    console.error(changed ? `Updated ${changed} value(s) in src/data/birthday.json` : 'birthday.json already up to date');
}

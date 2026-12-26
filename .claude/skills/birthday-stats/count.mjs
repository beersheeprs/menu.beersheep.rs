#!/usr/bin/env node
// Recounts the garden's year for the birthday pages from a dump of its scraper D1 (bsh-scrapper,
// ../cf-scraper/apps/api): the "year in numbers" (src/data/birthday.json → stats) and the recap
// cards (src/data/recap.json), and for the "Garden in numbers" page (src/data/numbers.json) and
// the store's (src/data/store-numbers.json). See SKILL.md.
//
//   node .claude/skills/birthday-stats/count.mjs --yes            # export production once, print the digest
//   node .claude/skills/birthday-stats/count.mjs --from <dump>    # recount from a saved dump (no D1 reads)
//   ... --write                                                    # also update birthday.json, recap.json, numbers.json and store-numbers.json
//
// Production is only read: one export of the menu tables (~1 read per row: ~1.1k on 2026-12-02; no bot_users).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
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
const QUERY = `SELECT b.untappd_id, b.name, b.style, b.brewery_untappd_id, b.brewery_name, br.name AS brewery, br.country, b.abv, b.rating, b.image_url, b.image_hd_url,
 EXISTS(SELECT 1 FROM tap_menu t WHERE t.untappd_id=b.untappd_id) AS tap,
 EXISTS(SELECT 1 FROM stock_menu s WHERE s.untappd_id=b.untappd_id) AS stock,
 EXISTS(SELECT 1 FROM store_menu m WHERE m.untappd_id=b.untappd_id) AS store,
 EXISTS(SELECT 1 FROM menu_history h WHERE h.untappd_id=b.untappd_id AND h.menu IN ('tap','stock')) AS hist_garden,
 EXISTS(SELECT 1 FROM menu_history h WHERE h.untappd_id=b.untappd_id AND h.menu='store') AS hist_store,
 COALESCE((SELECT m.section_label FROM store_menu m WHERE m.untappd_id=b.untappd_id),
  (SELECT h.section_label FROM menu_history h WHERE h.untappd_id=b.untappd_id AND h.menu='store' AND h.section_label IS NOT NULL ORDER BY h.id DESC LIMIT 1)) AS store_section
FROM beers b LEFT JOIN brewery br ON br.untappd_id=b.brewery_untappd_id`;

// No bot_users: those are people's Telegram IDs
const TABLES = ['brewery', 'beers', 'tap_menu', 'stock_menu', 'store_menu', 'menu_sections', 'menu_history', 'venue_stats'];

/** A D1 export in memory; foreign keys off, so the order of its tables doesn't matter */
function loadDump(file) {
    const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
    db.exec(readFileSync(file, 'utf8'));
    return db;
}

let dump = args.from;
if (!dump) {
    if (!args.yes) {
        console.error(
            'This exports the production bsh-scrapper D1 once (~1 read per row; free plan: 5M/day).\n' +
                'Get the user\'s OK, then run again with --yes, or recount a saved dump with --from <file>.'
        );
        process.exit(1);
    }
    const dir = join(ROOT, '.cache/birthday-stats');
    mkdirSync(dir, { recursive: true });
    dump = join(dir, `bsh-${new Date().toISOString().slice(0, 10)}.sql`);
    execFileSync(
        'npx',
        ['wrangler', 'd1', 'export', 'bsh-scrapper', '--remote', '-y', '--output', dump, ...TABLES.flatMap((t) => ['--table', t])],
        { cwd: args['cf-scraper'], stdio: ['ignore', 'ignore', 'inherit'] }
    );
    console.error(`Saved the dump to ${dump} (recount with --from)`);
}
// The day the dump was made, from its name (bsh-2026-12-02.sql, recap-20261202.sql)
const counted = /(20\d\d)-?(\d\d)-?(\d\d)/.exec(basename(dump))?.slice(1).join('-');
if (!counted) {
    console.error(`No date in the dump's name (${basename(dump)}): name it like bsh-2026-12-02.sql`);
    process.exit(1);
}
const rows = loadDump(dump).prepare(QUERY).all();

// Beers in the pre-history dump were garden beers (the store had no menu before 2026-11)
let before = new Set();
if (existsSync(args.backup)) {
    before = new Set(loadDump(args.backup).prepare('SELECT untappd_id FROM beers').all().map((r) => r.untappd_id));
} else {
    console.error(`No backup at ${args.backup}: beers on both menus before 2026-10-05 may count as store-only`);
}

// Garden: on a garden menu now or in its history, in the old dump, or on no menu at all (came
// and went before history started, when only the garden was scraped). Store-only beers are out.
const garden = rows.filter(
    (r) => r.tap || r.stock || r.hist_garden || before.has(r.untappd_id) || !(r.store || r.hist_store)
);

// Store: on its menu now or in its history (complete from 2026-10-07). Its sections are countries
// (but for "Ciders", "Non Alcoholic"), so they fill in a brewery without one.
const sectionCountry = (label) => (label && !/cider|alcohol|other/i.test(label) ? label : null);
const store = rows
    .filter((r) => r.store || r.hist_store)
    .map((r) => ({ ...r, country: r.country || sectionCountry(r.store_section) }));

// Untappd lists the UK nations separately
const UK = new Set(['England', 'Scotland', 'Wales', 'Northern Ireland']);
const country = (c) => (UK.has(c) ? 'United Kingdom' : c === 'United States' ? 'USA' : c);
const breweryKey = (r) => r.brewery_untappd_id || (r.brewery_name || '').trim().toLowerCase() || null;
const distinct = (fn, list = garden) => new Set(list.map(fn).filter(Boolean)).size;
const top = (fn, n = 5, list = garden) => {
    const counts = new Map();
    for (const r of list) {
        const k = fn(r);
        if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);
};

const totals = (list) => ({
    beers: `${Math.floor(list.length / 10) * 10}+`,
    breweries: String(distinct(breweryKey, list)),
    countries: String(distinct((r) => r.country && country(r.country), list)),
    styles: String(distinct((r) => r.style, list)),
});
const beers = garden.length;
const numbers = totals(garden);
const serbian = garden.filter((r) => r.country === 'Serbia').length;
const breweryName = new Map(rows.map((r) => [breweryKey(r), r.brewery || r.brewery_name || `Untappd brewery ${r.brewery_untappd_id}`]));

// --- The recap cards (src/data/recap.json) ---
// The garden's first beers (first tap lists of this repo, taplist.csv in fa0aa57, by Untappd ID):
// the ones on a garden menu in the dump are the "old friends"
const FIRST_BEERS = [1561273, 4367004, 4174939, 1046298, 2667416, 6438619, 6110672, 6523974, 6361216, 87308, 6349700, 5111545, 852701, 4876839, 6358257];
const MAX_FRIENDS = 4; // what fits a phone
const MAX_ROWS = 6;

const beerOf = (r) => ({
    untappd_id: r.untappd_id,
    name: r.name,
    brewery: r.brewery || r.brewery_name,
    image_hd_url: r.image_hd_url || r.image_url,
});
/** The top 5 as card rows, with ties for the fifth place while they fit */
function ranking(fn, name = (k) => k, list = garden) {
    const all = top(fn, Infinity, list);
    const fifth = all[Math.min(4, all.length - 1)]?.[1];
    return all.filter(([, n]) => n >= fifth).slice(0, MAX_ROWS).map(([k, n]) => ({ name: name(k), value: n }));
}
/** The beers with the highest value, ties included */
function best(key, round, max, list = garden) {
    const value = Math.max(...list.map((r) => round(r[key] || 0)));
    return list.filter((r) => round(r[key] || 0) === value).sort((a, b) => b.rating - a.rating || a.untappd_id - b.untappd_id)
        .slice(0, max).map((r) => ({ ...beerOf(r), value }));
}
const byId = new Map(rows.map((r) => [r.untappd_id, r]));
const lists = (list) => ({
    countries: ranking((r) => r.country && country(r.country), undefined, list),
    breweries: ranking(breweryKey, (k) => breweryName.get(k), list),
    styles: ranking((r) => (r.style || '').split(' - ')[0], undefined, list),
    topRated: best('rating', (v) => Math.round(v * 100) / 100, 1, list),
    strongest: best('abv', (v) => v, 2, list),
});
const recap = {
    oldFriends: FIRST_BEERS.map((id) => byId.get(id)).filter((r) => r && (r.tap || r.stock)).slice(0, MAX_FRIENDS).map(beerOf),
    ...lists(garden),
};
const storeNumbers = totals(store);
const storeLists = lists(store);

const fmt = (list) => list.map(([k, n]) => `${k} (${n})`).join(', ');
console.log(`## Garden year in numbers (${counted})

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

Source: bsh-scrapper, ${rows.length} beers (${rows.length - beers} store-only left out).`);

const show = (x) => (x.value == null ? x.name : `${x.name} (${x.value})`);
console.log('\nRecap cards');
for (const [key, list] of Object.entries(recap)) console.log(`- ${key}: ${list.map(show).join(', ') || 'none'}`);
for (const key of ['countries', 'breweries', 'styles']) {
    if (recap[key][1]?.value === recap[key][0]?.value) console.log(`! ${key}: a tie for first place, but the card names only ${recap[key][0].name}`);
}

console.log(`\nStore (since 2026-10-07): ${store.length} beers, ${JSON.stringify(storeNumbers)}`);
for (const [key, list] of Object.entries(storeLists)) console.log(`- ${key}: ${list.map(show).join(', ')}`);
const noCountry = store.filter((r) => !r.country).map((r) => r.name);
if (noCountry.length) console.log(`! store beers without a country: ${noCountry.join(', ')}`);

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
    writeRecap(config);
    writeNumbers('numbers.json', numbers, lists(garden));
    writeNumbers('store-numbers.json', storeNumbers, storeLists);
    console.error(changed ? `Updated ${changed} value(s) in src/data/birthday.json` : 'birthday.json already up to date');
}

/** numbers.json (/numbers/), store-numbers.json (/store/numbers/): birthday or not; labels stay as they are */
function writeNumbers(name, totals, lists) {
    const { checkNumbers } = createRequire(import.meta.url)(join(ROOT, 'build.js'));
    const file = join(ROOT, 'src/data', name);
    const old = JSON.parse(readFileSync(file, 'utf8'));
    const stats = old.stats.map((s) => (s.key in totals ? { ...s, value: totals[s.key] } : s));
    const next = checkNumbers({ counted, stats, ...lists });
    writeFileSync(file, JSON.stringify(next, null, 4) + '\n');
    console.error(`Updated src/data/${name} (counted ${counted})`);
}

/** recap.json for the current birthday, checked with the build's own validator */
function writeRecap(birthday) {
    if (birthday.date == null) {
        console.error('recap.json left alone: no birthday date is set');
        return;
    }
    if (birthday.age !== 1) {
        // Everything since the opening is counted, which is one year only on the first birthday
        console.error('recap.json left alone: the counts cover the garden\'s whole life, not just its last year');
        return;
    }
    const { recapPlan } = createRequire(import.meta.url)(join(ROOT, 'build.js'));
    const file = join(ROOT, 'src/data/recap.json');
    const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const next = { date: birthday.date, counted, ...recap };
    recapPlan(next, birthday); // throws on a bad one
    for (const [key, value] of Object.entries(recap)) {
        const before = (old[key] || []).map(show).join(', ');
        const after = value.map(show).join(', ');
        if (before !== after) console.error(`recap ${key}: ${before} → ${after}`);
    }
    writeFileSync(file, JSON.stringify(next, null, 4) + '\n');
    console.error(`Updated src/data/recap.json (counted ${counted})`);
}

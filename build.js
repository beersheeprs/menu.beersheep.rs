// @ts-check
const ejs = require('ejs');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const htmlMinifier = require('html-minifier-terser');
const { addThumbnails } = require('./src/thumbnails');
const icons = require('./src/icons');

/** @typedef {import('./src/types').ApiBeer} ApiBeer */
/** @typedef {import('./src/types').ApiList} ApiList */
/** @typedef {import('./src/types').ApiStoreList} ApiStoreList */
/** @typedef {import('./src/types').Beer} Beer */
/** @typedef {import('./src/types').BeerSection} BeerSection */
/** @typedef {import('./src/types').Price} Price */
/** @typedef {import('./src/types').Size} Size */
/** @typedef {import('./src/types').Checkins} Checkins */
/** @typedef {import('./src/types').T} T */
/** @typedef {import('./src/types').Localize} Localize */
/** @typedef {import('./src/types').DrinksFile} DrinksFile */
/** @typedef {import('./src/types').DrinkSection} DrinkSection */
/** @typedef {import('./src/types').DrinkItem} DrinkItem */
/** @typedef {import('./src/types').BirthdayFile} BirthdayFile */
/** @typedef {import('./src/types').BirthdayPlan} BirthdayPlan */
/** @typedef {import('./src/types').LocalizedBirthday} LocalizedBirthday */
/** @typedef {import('./src/types').Recap} Recap */
/** @typedef {import('./src/types').GardenNumbers} GardenNumbers */
/** @typedef {import('./src/types').Venue} Venue */
/** @typedef {import('./src/types').BetaTheme} BetaTheme */

// Local .env support (Node built-in); variables already set in the shell win
if (process.env.NODE_ENV !== 'production' && fs.existsSync('.env')) {
    console.debug('not production, loading .env file');
    process.loadEnvFile();
}

// An explicit zero in the name ("Kriek 0,0%", "La Chouffe 0.0%"), not part of a larger
// number (10.0%) and not a low-alcohol value (0.5%, 0.05%). A bare "0%" doesn't count.
const ZERO_ABV_NAME = /(?<![\d.,])0[.,]0+\s?%/;

/**
 * True only when the beer is certainly alcohol-free and has no ABV to show:
 * a "Non-Alcoholic" style or a 0.0% name. A known ABV always wins (0 shows as "0.0% ABV").
 * When unsure, false: the card then shows no badge at all.
 * @param {Pick<Beer, 'abv' | 'style' | 'name'>} beer
 * @returns {boolean}
 */
function isNonAlcoholic(beer) {
    if (beer.abv != null) return false;
    return /^Non-Alcoholic\b/i.test(beer.style || '') || ZERO_ABV_NAME.test(beer.name || '');
}

/**
 * Volume label from the API ("0.33L", "0,5 l", "330ml", "1L") → milliliters, or null.
 * A bare number is liters below 10 (0.5) and milliliters otherwise (330).
 * @param {unknown} label
 * @returns {number | null}
 */
function parseVolumeMl(label) {
    const match = /^\s*(\d+(?:[.,]\d+)?)\s*(ml|cl|l)?\s*$/i.exec(String(label ?? ''));
    if (!match) return null;
    const value = parseFloat(match[1].replace(',', '.'));
    const unit = (match[2] || (value < 10 ? 'l' : 'ml')).toLowerCase();
    const ml = Math.round(value * /** @type {Record<string, number>} */ ({ ml: 1, cl: 10, l: 1000 })[unit]);
    return ml > 0 ? ml : null;
}

/**
 * { "0.5L": 550, "0.33L": 470 } → [{ volume_ml: 330, price: 470 }, …]: priced only, small to large
 * @param {ApiBeer['prices']} prices
 * @returns {Price[]}
 */
function mapPrices(prices) {
    if (!prices || typeof prices !== 'object') return [];
    return Object.entries(prices)
        .filter(([, price]) => price > 0)
        .map(([label, price]) => {
            const volume_ml = parseVolumeMl(label);
            if (volume_ml == null) console.warn(`Skipping a price with an unreadable volume "${label}"`);
            return { volume_ml, price };
        })
        .filter(/** @returns {p is Price} */ (p) => p.volume_ml != null)
        .sort((a, b) => a.volume_ml - b.volume_ml);
}

/**
 * Store [{ size: "0.5L", style }] → [{ volume_ml: 500, style }]
 * @param {ApiBeer['sizes']} sizes
 * @returns {Size[] | undefined}
 */
function mapSizes(sizes) {
    if (!Array.isArray(sizes)) return undefined;
    return sizes
        .map((c) => ({ volume_ml: parseVolumeMl(c.size), style: c.style }))
        .filter(/** @returns {c is Size} */ (c) => {
            if (c.volume_ml != null) return true;
            console.warn('Skipping a store size with an unreadable volume');
            return false;
        });
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function toNumberOrNull(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/**
 * @param {ApiBeer} apiBeer
 * @returns {Beer}
 */
function mapApiBeer(apiBeer) {
    /** @type {Beer} */
    const beer = {
        tap_num: apiBeer.tap_number,
        name: apiBeer.beer_name,
        style: apiBeer.beer_style,
        // A number, even if the API sends a string; templates call toFixed()
        rating: toNumberOrNull(apiBeer.beer_rating),
        image_url: apiBeer.beer_image,
        image_hd_url: apiBeer.image_hd_url,
        brewery: apiBeer.brewery,
        country: apiBeer.country,
        abv: apiBeer.abv,
        ibu: apiBeer.ibu,
        description: apiBeer.description,
        description_sr: apiBeer.description_sr,
        // [{ volume_ml, price }], priced entries only, small to large
        prices: mapPrices(apiBeer.prices),
        serving_style: apiBeer.serving_style,
        on_tap: apiBeer.on_tap,
        untappd_url: apiBeer.untappd_url,
        // Beer Store only: [{ volume_ml, style }] — volumes, since the store lists no prices
        sizes: mapSizes(apiBeer.sizes),
        non_alcoholic: false,
    };
    beer.non_alcoholic = isNonAlcoholic(beer);
    return beer;
}

/**
 * Untappd check-ins of a venue from its env var (JSON, e.g. test/fixtures/checkins.json) or the
 * Worker: the venue's Venue Stats, scraped by the feeder from its public Untappd page on each run
 * (no API key): { updated_at, venue: { url, total, unique_users, month } },
 * month = Untappd's "Monthly" (last 4 weeks).
 * Optional: no data, a 404 or any error → null, and the pages build without check-ins.
 */
/** @type {Record<'garden' | 'store', { path: string, env: string, log: string }>} */
const CHECKIN_SOURCES = {
    garden: { path: '/checkins', env: 'CHECKIN_DATA', log: 'Check-ins' },
    store: { path: '/store/checkins', env: 'STORE_CHECKIN_DATA', log: 'Check-ins (store)' },
};

/**
 * The check-ins JSON when it has a usable venue total, else null (with a warning)
 * @param {any} data
 * @param {string} [log]
 * @returns {Checkins | null}
 */
function validCheckins(data, log = 'Check-ins') {
    if (Number.isInteger(data?.venue?.total) && data.venue.total > 0) return data;
    console.warn(`${log}: no usable venue total in the data — building without them`);
    return null;
}

/**
 * @param {string | undefined} apiOrigin
 * @param {keyof typeof CHECKIN_SOURCES} [venue]
 * @returns {Promise<Checkins | null>}
 */
async function fetchCheckins(apiOrigin, venue = 'garden') {
    const { path: apiPath, env, log } = CHECKIN_SOURCES[venue];
    try {
        if (process.env[env]) {
            console.log(`${log}: using ${env} env var`);
            return validCheckins(JSON.parse(process.env[env]), log);
        }
        if (!apiOrigin) return null;
        // A slow Worker must not hold up the deploy
        const res = await fetch(`${apiOrigin}${apiPath}`, { signal: AbortSignal.timeout(10000) });
        // 404: no stats fed yet — not a problem, nothing to warn about
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`API returned ${res.status}`);
        return validCheckins(await res.json());
    } catch (error) {
        console.warn(`${log}: ${error.message} — building without them`);
        return null;
    }
}

// Venue shown in the footer of each page (structured data: src/ld-json.js)
/** @satisfies {Record<string, Venue>} */
const VENUES = {
    garden: {
        name: 'Beersheep Garden',
        addressKey: 'footer.address',
        path: '/',
        instagram: 'https://www.instagram.com/beersheepgarden/',
    },
    store: {
        name: 'Beersheep Beer Store',
        addressKey: 'footer.storeAddress',
        path: '/store/',
        instagram: 'https://www.instagram.com/beersheep_/',
    },
};

// The Beer Store page is a real, indexable page on every deploy (the garden footers link
// to it), but it joins the sitemap only once STORE_PUBLIC=true — the repo variable for the release.
const STORE_PUBLIC = process.env.STORE_PUBLIC === 'true';

// Filter chips on the store and bottles pages: first matching group by the style's prefix
// ("IPA - New England" → ipa); anything else is "other". Labels live in i18n (filter.groups).
/** @type {[string, RegExp][]} */
const STYLE_GROUPS = [
    ['ipa', /^IPA\b/i],
    ['paleAle', /^Pale Ale\b/i],
    ['sour', /^(Sour|Lambic|Wild Ale|Gose)\b/i],
    ['stout', /^(Stout|Porter)\b/i],
    ['lager', /^(Lager|Pilsner|Märzen|Bock)\b/i],
    ['belgian', /^Belgian\b/i],
    ['cider', /^(Cider|Mead|Hard Ginger Beer|Hard Seltzer)\b/i],
    ['nonAlcoholic', /^Non-Alcoholic\b/i],
];

/**
 * @param {string | null | undefined} style
 * @returns {string}
 */
function styleGroup(style) {
    const match = STYLE_GROUPS.find(([, re]) => re.test(style || ''));
    return match ? match[0] : 'other';
}

/**
 * Map /store/list ([{ section, beers }]) for the store page. Lenient on purpose:
 * a row without a name is skipped with a warning instead of failing the build,
 * and a missing ABV (0.0% beers are stored as NULL) just hides the ABV badge.
 * @param {ApiStoreList} apiData
 * @returns {BeerSection[]}
 */
function mapStoreSections(apiData) {
    if (!Array.isArray(apiData)) throw new Error('store list is not an array');
    return apiData
        .map((section) => ({
            name: section.section,
            beers: (section.beers || [])
                .filter((b) => {
                    if (b.beer_name) return true;
                    console.warn(`Store: skipping a beer without a name in "${section.section}"`);
                    return false;
                })
                .map((b) => ({ ...mapApiBeer(b), style_group: styleGroup(b.beer_style) })),
        }))
        .filter((section) => section.name && section.beers.length > 0);
}

// "New" badge on the taps page: a beer is new for this many days after it first went on tap.
// The API keeps no such date, so each build carries it over from the live site's
// api/v1/taps.json (`on_tap_since`): the deployed site is the memory between builds.
const NEW_ON_TAP_DAYS = 7;
const LIVE_TAPS_URL = 'https://menu.beersheep.rs/api/v1/taps.json';

/**
 * Same beer across builds: its Untappd ID, else name + brewery
 * @param {Pick<Beer, 'untappd_url' | 'name' | 'brewery'>} beer
 * @returns {string}
 */
function beerKey(beer) {
    const id = /\/(\d+)\/?$/.exec(beer.untappd_url || '')?.[1];
    return id ? `untappd:${id}` : `name:${(beer.name || '').toLowerCase()}|${(beer.brewery || '').toLowerCase()}`;
}

/**
 * The taps of the last deploy, from PREVIOUS_TAPS (JSON: CI, local previews) or the live site.
 * null when unavailable (no badges this build, and no beer gets a date it can't be sure of).
 * @returns {Promise<Beer[] | null>}
 */
async function fetchPreviousTaps() {
    try {
        if (process.env.PREVIOUS_TAPS) {
            console.log('New on tap: using PREVIOUS_TAPS env var');
            return JSON.parse(process.env.PREVIOUS_TAPS);
        }
        // Past the CDN cache, which may still serve the deploy before the last one
        const res = await fetch(`${LIVE_TAPS_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`live taps.json returned ${res.status}`);
        return /** @type {Beer[]} */ (await res.json());
    } catch (error) {
        console.warn(`New on tap: ${error.message} — no "new" badges this build`);
        return null;
    }
}

/**
 * Sets `on_tap_since` (ISO, or null = unknown) on each tap and `new_until` (ISO, while the
 * badge shows) from the previous deploy's taps:
 *  - on tap before: its date carries over (null for beers from before this feature)
 *  - not on tap before: now
 *  - no usable previous list: null for all. Also when every tap would be new at once, which
 *    is a lost history far more likely than a whole new menu.
 * @param {Beer[]} taps
 * @param {Pick<Beer, 'untappd_url' | 'name' | 'brewery' | 'on_tap_since'>[] | null} previous
 * @param {Date} [now]
 * @returns {Beer[]}
 */
function markNewOnTap(taps, previous, now = new Date()) {
    const known = Array.isArray(previous) && previous.length > 0
        ? new Map(previous.map((b) => [beerKey(b), b.on_tap_since ?? null]))
        : null;
    const allNew = known && taps.length > 3 && taps.every((b) => !known.has(beerKey(b)));
    if (allNew) console.warn('New on tap: no tap matches the last deploy — no "new" badges this build');
    for (const beer of taps) {
        const key = beerKey(beer);
        beer.on_tap_since = !known || allNew ? null : known.has(key) ? known.get(key) : now.toISOString();
        const until = beer.on_tap_since ? new Date(new Date(beer.on_tap_since).getTime() + NEW_ON_TAP_DAYS * DAY_MS) : null;
        beer.new_until = until && until > now ? until.toISOString() : null;
    }
    return taps;
}

/**
 * Adds <lastmod> to the sitemap entries whose page changed at a known time (url → ISO 8601);
 * the others get none, since a made-up date is worse than none.
 * @param {string} xml
 * @param {Record<string, string | null>} dates
 * @returns {string}
 */
function sitemapLastmod(xml, dates) {
    return xml.replace(/(<loc>([^<]+)<\/loc>\n)(\s*)/g, (match, loc, url, indent) =>
        dates[url] ? `${loc}${indent}<lastmod>${dates[url]}</lastmod>\n${indent}` : match
    );
}

/**
 * A response's Last-Modified header as ISO 8601, or null (missing or unreadable).
 * @param {{ headers: { get(name: string): string | null } }} res
 * @returns {string | null}
 */
function lastModifiedIso(res) {
    const header = res.headers.get('last-modified');
    const date = header ? new Date(header) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/**
 * api/v1/meta.json: when each api/v1 file's menu was last fed to the Worker (the Worker's
 * Last-Modified; taps and fridge share the garden feed) and how many beers it has, for
 * monitoring. `store` is null when the store page was skipped; `updated_at` is null when
 * the time is unknown (BEER_DATA/STORE_DATA builds, or an older Worker).
 * @param {object} args
 * @param {Date} args.generatedAt
 * @param {Beer[]} args.taps
 * @param {BeerSection[]} args.fridgeSections
 * @param {BeerSection[] | null} args.storeSections
 * @param {string | null} args.gardenUpdatedAt
 * @param {string | null} args.storeUpdatedAt
 */
function buildMeta({ generatedAt, taps, fridgeSections, storeSections, gardenUpdatedAt, storeUpdatedAt }) {
    const count = (/** @type {BeerSection[]} */ sections) => sections.reduce((n, s) => n + s.beers.length, 0);
    return {
        generated_at: generatedAt.toISOString(),
        taps: { updated_at: gardenUpdatedAt, count: taps.length },
        fridge: { updated_at: gardenUpdatedAt, count: count(fridgeSections) },
        store: storeSections ? { updated_at: storeUpdatedAt, count: count(storeSections) } : null,
    };
}

/**
 * Store menu from STORE_DATA (JSON, e.g. test/fixtures/store.json) or the Worker:
 * { sections, updatedAt }, sections null when it can't be loaded (the store page is then
 * skipped).
 * @param {string | undefined} apiOrigin
 * @returns {Promise<{ sections: BeerSection[] | null, updatedAt: string | null }>}
 */
async function fetchStoreSections(apiOrigin) {
    if (process.env.STORE_DATA) {
        console.log('Store: using STORE_DATA env var');
        try {
            return { sections: mapStoreSections(JSON.parse(process.env.STORE_DATA)), updatedAt: null };
        } catch (error) {
            console.warn(`Store: ${error.message} — skipping the store page`);
            return { sections: null, updatedAt: null };
        }
    }
    if (!apiOrigin) {
        console.warn('Store: API_ORIGIN not set — skipping the store page');
        return { sections: null, updatedAt: null };
    }
    try {
        console.log(`Fetching from ${apiOrigin}/store/list`);
        const res = await fetch(`${apiOrigin}/store/list`);
        if (!res.ok) throw new Error(`API returned ${res.status}: ${res.statusText}`);
        return { sections: mapStoreSections(/** @type {ApiStoreList} */ (await res.json())), updatedAt: lastModifiedIso(res) };
    } catch (error) {
        console.warn(`Store: ${error.message} — skipping the store page`);
        return { sections: null, updatedAt: null };
    }
}

// Garden drinks page (/drinks/): tea, coffee, soft drinks and spirits from a hand-kept file,
// not the API. Public like the other garden pages (in src/assets/sitemap.xml); linked from the
// garden nav whenever it builds.
const DRINKS_FILE = path.join(__dirname, 'src/data/drinks.json');

/**
 * src/data/drinks.json → [{ name, title, serving_ml, items, groups: [{ title, items }] }] for a
 * locale; items are [{ name, note, prices: [{ volume_ml, price }] }]. Titles come from i18n
 * (drinks.sections.<id>, drinks.groups.<id>); `name_<code>` / `note_<code>` override the English
 * (an empty `note_<code>` means no note in that locale).
 * `serving` ("5cl") is the section's serving size; a price without a volume is per serving.
 * @param {DrinksFile} data
 * @param {string} code Locale code
 * @param {T} t
 * @returns {DrinkSection[]}
 */
function mapDrinkSections(data, code, t) {
    if (!data || !Array.isArray(data.sections)) throw new Error('drinks: no sections array');
    // A `<key>_<code>` that is present wins even when empty: `note_sr: ""` hides the note on /sr/
    /** @type {(obj: Record<string, any>, key: string) => any} */
    const pick = (obj, key) =>
        code !== DEFAULT_LOCALE && obj[`${key}_${code}`] != null ? obj[`${key}_${code}`] : obj[key];
    /** @type {(items: import('./src/types').DrinksFileItem[] | undefined) => DrinkItem[]} */
    const mapItems = (items) =>
        (items || [])
            .filter((item) => item.name)
            .map((item) => ({
                name: pick(item, 'name'),
                note: pick(item, 'note'),
                prices: (item.prices || [])
                    .filter((p) => p.price > 0)
                    .map((p) => ({ volume_ml: p.volume ? parseVolumeMl(p.volume) : null, price: p.price }))
                    .sort((a, b) => (a.volume_ml || 0) - (b.volume_ml || 0)),
            }));
    return data.sections
        .map((section) => ({
            name: section.id,
            title: t(`drinks.sections.${section.id}`),
            serving_ml: section.serving ? parseVolumeMl(section.serving) : null,
            items: mapItems(section.items),
            groups: (section.groups || [])
                .map((group) => ({ title: t(`drinks.groups.${group.id}`), items: mapItems(group.items) }))
                .filter((group) => group.items.length > 0),
        }))
        .filter((section) => section.items.length > 0 || section.groups.length > 0);
}

// Garden birthday (/bday/ + a banner on the garden pages), from a hand-kept file.
// Off while `date` is null. See birthdayPlan() for the timeline.
const BIRTHDAY_FILE = path.join(__dirname, 'src/data/birthday.json');
const BIRTHDAY_TZ = 'Europe/Belgrade';
const DAY_MS = 24 * 60 * 60 * 1000;
// The page stays up this long after the party (a thank-you), then it is no longer built
const BIRTHDAY_PAGE_DAYS_AFTER = 7;

/**
 * "+01:00": the UTC offset of BIRTHDAY_TZ at an instant
 * @param {Date} instant
 * @returns {string}
 */
function tzOffset(instant) {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: BIRTHDAY_TZ, timeZoneName: 'longOffset' })
        .formatToParts(instant)
        .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'; // "GMT+01:00" ("GMT" at +00:00)
    return name === 'GMT' ? '+00:00' : name.slice(3);
}

/**
 * Wall-clock time in Belgrade ("2026-12-19", "18:00", +days) → { date: Date, iso: "2026-12-19T18:00:00+01:00" }
 * @param {string} day
 * @param {string} time
 * @param {number} [addDays]
 * @returns {{ date: Date, iso: string }}
 */
function belgradeTime(day, time, addDays = 0) {
    const [y, m, d] = day.split('-').map(Number);
    const [h, min] = time.split(':').map(Number);
    const wall = Date.UTC(y, m - 1, d + addDays, h, min);
    const ymd = new Date(wall).toISOString().slice(0, 16);
    // Offset at the wall time read as UTC, then again at the result (DST edges)
    let offset = tzOffset(new Date(wall));
    const toMs = (/** @type {string} */ o) => wall - (o[0] === '-' ? -1 : 1) * (Number(o.slice(1, 3)) * 60 + Number(o.slice(4, 6))) * 60000;
    offset = tzOffset(new Date(toMs(offset)));
    return { date: new Date(toMs(offset)), iso: `${ymd}:00${offset}` };
}

/**
 * src/data/birthday.json + the build time → the birthday plan, or null when it is off
 * (no `date`) or over. Throws on an incomplete or unreadable config.
 *   from:  midnight `announceDays` before the party — the banner and indexing start
 *   until: the party's `end` (or 04:00 the next morning) — the banner ends
 *   the page is built until BIRTHDAY_PAGE_DAYS_AFTER days after the party
 * The banner's window is also checked in the browser, since a page can be days old.
 * @param {BirthdayFile | null | undefined} config
 * @param {Date} [now]
 * @returns {BirthdayPlan | null}
 */
function birthdayPlan(config, now = new Date()) {
    if (!config || config.date == null) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(config.date)) throw new Error(`date "${config.date}" is not YYYY-MM-DD`);
    if (!/^\d{2}:\d{2}$/.test(config.start || '')) throw new Error('start must be "HH:MM"');
    if (config.end != null && !/^\d{2}:\d{2}$/.test(config.end)) throw new Error('end must be "HH:MM" or null');
    if (!Number.isInteger(config.age) || config.age < 1) throw new Error('age must be a whole number of years');
    if (config.music != null && typeof config.music !== 'string') throw new Error('music must be a name or null');
    if (config.stats != null && !Array.isArray(config.stats)) throw new Error('stats must be a list');
    const announceDays = config.announceDays ?? 5;
    if (!Number.isInteger(announceDays) || announceDays < 0) throw new Error('announceDays must be a whole number');

    const start = belgradeTime(config.date, config.start);
    // An end before the start ("01:00") is after midnight
    const end = config.end ? belgradeTime(config.date, config.end, config.end <= config.start ? 1 : 0) : null;
    const from = belgradeTime(config.date, '00:00', -announceDays);
    const until = end || belgradeTime(config.date, '04:00', 1);
    const pageUntil = belgradeTime(config.date, '00:00', BIRTHDAY_PAGE_DAYS_AFTER + 1);
    if (now >= pageUntil.date) return null;

    return {
        date: config.date,
        start: config.start,
        end: config.end || null,
        age: config.age,
        startIso: start.iso,
        endIso: end ? end.iso : null,
        fromIso: from.iso,
        untilIso: until.iso,
        // At build time: the page is indexed and the banner shown (the browser re-checks)
        announced: now >= from.date,
        bannerShown: now >= from.date && now < until.date,
        past: now >= until.date,
        program: (config.program || []).filter((p) => p && p.text),
        // Who plays: a "Music" card on the page and a line on the banner; music_<code> overrides
        music: config.music || null,
        musicLocalized: /** @type {Record<string, string>} */ (
            Object.fromEntries(Object.entries(config).filter(([k]) => k.startsWith('music_')))
        ),
        // "The year in numbers": [{ value: "120+", label, label_<code> }]; entries without both are skipped
        stats: (config.stats || []).filter((s) => s && s.value != null && String(s.value).trim() && s.label),
    };
}

// "Our year in beer" (/bday/recap/): counted from a D1 dump by the birthday-stats skill. Only built for the
// party it was counted for (same `date` as the birthday).
const RECAP_FILE = path.join(__dirname, 'src/data/recap.json');
// "In numbers" pages (/numbers/, /store/numbers/, linked from each venue's footers): counted by hand-run dumps, like the recap

/**
 * Checks src/data/numbers.json or store-numbers.json. Throws on a bad file.
 * @param {any} data
 * @returns {GardenNumbers}
 */
function checkNumbers(data) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data?.counted || '')) throw new Error('counted must be "YYYY-MM-DD"');
    for (const key of ['countries', 'breweries', 'styles', 'topRated', 'strongest']) {
        if (!Array.isArray(data[key]) || !data[key].length || !data[key].every((/** @type {any} */ x) => x?.name && x.value > 0)) {
            throw new Error(`${key} must be a list of names with positive values`);
        }
    }
    if (!Array.isArray(data.stats) || !data.stats.every((/** @type {any} */ s) => s?.value && s.label)) throw new Error('stats must have values and labels');
    return data;
}

const RECAP_LISTS = ['oldFriends', 'countries', 'breweries', 'styles', 'topRated', 'strongest'];

/**
 * src/data/recap.json → the recap of this birthday, or null when it belongs to another one. Throws on a bad file.
 * @param {any} config
 * @param {Pick<BirthdayPlan, 'date'> | null} birthday
 * @returns {Recap | null}
 */
function recapPlan(config, birthday) {
    if (!config || !birthday || config.date !== birthday.date) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(config.counted || '')) throw new Error('counted must be "YYYY-MM-DD"');
    for (const key of RECAP_LISTS) {
        if (!Array.isArray(config[key]) || !config[key].every((x) => x && x.name)) throw new Error(`${key} must be a list of named entries`);
    }
    for (const key of ['countries', 'breweries', 'styles']) {
        if (!config[key].length || !config[key].every((/** @type {{ value: number }} */ x) => x.value > 0)) throw new Error(`${key} must have positive values`);
    }
    return config;
}

/**
 * Garden beers on the menu now, by Untappd ID: the "old friends" card only lists these
 * @param {...(Pick<Beer, 'untappd_url'> | Pick<Beer, 'untappd_url'>[])} beers
 * @returns {Set<number>}
 */
function onMenuIds(...beers) {
    return new Set(beers.flat().map((b) => Number(/\/(\d+)\/?$/.exec(b.untappd_url || '')?.[1])).filter(Boolean));
}

/**
 * Plural form of an i18n key (`<key>.one`, `.few`, `.other`…) for n, falling back to `.other`
 * @param {T} t
 * @param {string} code
 * @param {string} key
 * @param {number} n
 * @param {Intl.PluralRuleType} [type]
 * @returns {string}
 */
function plural(t, code, key, n, type = 'cardinal') {
    const category = new Intl.PluralRules(code, { type }).select(n);
    const value = t(`${key}.${category}`, { n });
    return value === `${key}.${category}` ? t(`${key}.other`, { n }) : value;
}

/**
 * The plan as a locale sees it: formatted date, ordinal, program and the {vars} of the i18n strings
 * @param {BirthdayPlan} plan
 * @param {string} code
 * @param {T} t
 * @returns {LocalizedBirthday}
 */
function localizeBirthday(plan, code, t) {
    const [y, m, d] = plan.date.split('-').map(Number);
    const date = new Intl.DateTimeFormat(code === 'sr' ? 'sr-Cyrl-RS' : 'en-GB', {
        weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
    }).format(Date.UTC(y, m - 1, d));
    const ordinal = plural(t, code, 'birthday.ordinal', plan.age, 'ordinal');
    const music = (code !== DEFAULT_LOCALE && plan.musicLocalized[`music_${code}`]) || plan.music;
    const vars = { age: plan.age, ordinal, date, start: plan.start, end: plan.end || '', music: music || '' };
    // Countdown labels for the browser: plural forms of "in {n} days" by category
    const dayForms = Object.fromEntries(
        ['zero', 'one', 'two', 'few', 'many', 'other'].map((c) => [c, t(`birthday.countdown.days.${c}`)])
            .filter(([c, v]) => v !== `birthday.countdown.days.${c}`)
    );
    return {
        ...plan,
        music,
        vars,
        years: plural(t, code, 'birthday.years', plan.age),
        stats: plan.stats.map((s) => ({
            value: String(s.value),
            label: (code !== DEFAULT_LOCALE && s[`label_${code}`]) || s.label,
        })),
        program: plan.program.map((p) => ({
            time: p.time || '',
            text: (code !== DEFAULT_LOCALE && p[`text_${code}`]) || p.text,
        })),
        countdown: {
            today: t('birthday.countdown.today'),
            tomorrow: t('birthday.countdown.tomorrow'),
            past: t('birthday.countdown.past'),
            days: dayForms,
        },
    };
}

/**
 * iCalendar text, escaped and folded at 75 bytes (RFC 5545)
 * @param {string} name
 * @param {string} value
 * @returns {string}
 */
function icsLine(name, value) {
    const escaped = String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
    let line = `${name}:${escaped}`;
    const out = [];
    while (Buffer.byteLength(line) > 75) {
        let cut = 0;
        let bytes = 0;
        for (const ch of line) {
            const b = Buffer.byteLength(ch);
            if (bytes + b > (out.length ? 74 : 75)) break;
            bytes += b;
            cut += ch.length;
        }
        out.push(line.slice(0, cut));
        line = ' ' + line.slice(cut);
    }
    out.push(line);
    return out.join('\r\n');
}

const icsUtc = (/** @type {string} */ iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * Google Calendar "add event" link: works on Android and inside the Instagram/Facebook/Telegram
 * browsers, where the .ics download often does nothing. Without an `end`, the event lasts 4 hours
 * (Google needs an end).
 * @param {LocalizedBirthday} bday
 * @param {T} t
 * @param {string} pageUrl
 * @returns {string}
 */
function birthdayGoogleUrl(bday, t, pageUrl) {
    const end = bday.endIso || new Date(new Date(bday.startIso).getTime() + 4 * 60 * 60 * 1000).toISOString();
    const params = new URLSearchParams({
        action: 'TEMPLATE',
        text: t('birthday.calendarTitle', bday.vars),
        dates: `${icsUtc(bday.startIso)}/${icsUtc(end)}`,
        ctz: BIRTHDAY_TZ,
        location: `Beersheep Garden, ${t('footer.address')}, Belgrade`,
        details: `${t('birthday.lead', bday.vars)}\n${pageUrl}`,
    });
    return `https://calendar.google.com/calendar/render?${params}`;
}

/**
 * "Add to calendar" file for a localized birthday
 * @param {LocalizedBirthday} bday
 * @param {T} t
 * @param {string} pageUrl
 * @param {Date} [now]
 * @returns {string}
 */
function birthdayIcs(bday, t, pageUrl, now = new Date()) {
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Beersheep//menu.beersheep.rs//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:garden-birthday-${bday.date}@menu.beersheep.rs`,
        `DTSTAMP:${icsUtc(now.toISOString())}`,
        `DTSTART:${icsUtc(bday.startIso)}`,
        ...(bday.endIso ? [`DTEND:${icsUtc(bday.endIso)}`] : []),
        icsLine('SUMMARY', t('birthday.calendarTitle', bday.vars)),
        icsLine('LOCATION', `Beersheep Garden, ${t('footer.address')}, Belgrade`),
        icsLine('DESCRIPTION', `${t('birthday.lead', bday.vars)}\n${pageUrl}`),
        icsLine('URL', pageUrl),
        'END:VEVENT',
        'END:VCALENDAR',
        '',
    ].join('\r\n');
}

// Design previews at /beta/<slug>/ (English only): the same pages and data, plus an
// override stylesheet (src/styles/beta/<slug>.css) and its Google Fonts. Never indexed:
// noindex meta, Disallow in robots.txt, not in the sitemap, not linked from public pages.
/** @type {BetaTheme[]} */
const BETA_THEMES = [
    {
        slug: 'label',
        name: 'Beer label',
        desc: 'Kraft paper, black outlines, sticker badges',
        fonts: 'family=Unbounded:wght@600;700;800&family=Manrope:wght@400;500;600;700;800',
        color: '#e7dac0',
    },
    {
        slug: 'riso',
        name: 'Riso zine',
        desc: 'Two-ink risograph print: blue and fluoro pink on off-white, halftone dots',
        fonts: 'family=Rubik+Mono+One&family=Golos+Text:wght@400;500;600;700;800',
        color: '#f3efe6',
    },
    {
        slug: 'riso-green',
        name: 'Riso green',
        desc: 'The riso zine with green as the second ink: blue and riso green on off-white',
        fonts: 'family=Rubik+Mono+One&family=Golos+Text:wght@400;500;600;700;800',
        color: '#00a95c',
    },
];

// Light/dark colour schemes (palettes in styles.css). `default` is what a first visit gets until the
// visitor picks one with the header switcher (saved in localStorage): 'light' | 'dark' | 'system'
// (follow the device setting). The colours are the browser-bar theme-color of each scheme.
const COLOR_SCHEME = { default: 'light', light: '#f6f4ef', dark: '#231f20' };

const LOCALES = [
    { code: 'en', prefix: '', public: true },
    // Not public yet: /sr/ pages get noindex and are left out of hreflang alternates
    { code: 'sr', prefix: 'sr', public: false },
];
const DEFAULT_LOCALE = 'en';

/** @type {Record<string, any>} */
const dictionaries = Object.fromEntries(
    LOCALES.map(({ code }) => [code, require(`./src/i18n/${code}.json`)])
);

/**
 * @param {any} dict
 * @param {string} key
 * @returns {unknown}
 */
function lookup(dict, key) {
    return key.split('.').reduce((obj, k) => (obj == null ? undefined : obj[k]), dict);
}

// Translation helper: dot-path lookup with {var} interpolation,
// falling back to the default locale and then to the key itself.
/**
 * @param {string} code
 * @returns {T}
 */
function makeT(code) {
    return (key, vars = {}) => {
        let value = lookup(dictionaries[code], key);
        if (typeof value !== 'string') value = lookup(dictionaries[DEFAULT_LOCALE], key);
        if (typeof value !== 'string') return key;
        return value.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
    };
}

// Locale-aware view of a beer's data fields: falls back to the original (English) values.
/**
 * @param {string} code
 * @returns {Localize}
 */
function makeLocalize(code) {
    const countries = dictionaries[code].countries || {};
    return {
        country: (name) => (name && countries[name]) || name,
        description: (beer) => (code !== DEFAULT_LOCALE && beer[`description_${code}`]?.trim()) || beer.description?.trim() || '',
    };
}

const minifyOptions = {
    collapseWhitespace: true,
    removeComments: process.env.NODE_ENV === 'production',
    removeRedundantAttributes: true,
    removeScriptTypeAttributes: true,
    removeStyleLinkTypeAttributes: true,
    useShortDoctype: true,
    minifyJS: true,
    minifyCSS: true,
    removeAttributeQuotes: true,
    ignoreCustomComments: [/^!/],
};

/**
 * Inline JS run just before a redirect to the path `to`: keeps where the visitor came from, which the
 * redirect would otherwise replace with our own page, for the Google tag on `to` (src/partials/gtag.ejs,
 * as page_referrer). Through a chain of redirects the first referrer is passed on; a referrer from
 * this site needs nothing kept. Also tells the Google tag on this page not to count it.
 * @param {string} to
 * @returns {string}
 */
function keepReferrerJs(to) {
    return (
        `window.gaLeaving=true;try{var s=JSON.parse(sessionStorage.getItem('ga-ref')),r=document.referrer;` +
        `if(s&&s.to===location.pathname)r=s.ref;else if(r&&new URL(r).origin===location.origin)r=null;` +
        `if(r!==null)sessionStorage.setItem('ga-ref',JSON.stringify({to:${JSON.stringify(to)},ref:r}))}catch(e){}`
    );
}

/**
 * The sheep pattern inside styles.css: `--sheep-pattern: url("/pattern.svg")` becomes a data: URL of
 * the SVG, so the mask is there at the first paint (as a separate file it arrived a frame or two
 * later, and every page flashed without its pattern). Defined once, so the SVG is in the CSS once.
 * Minimal URL encoding (SVG text compresses far better than base64).
 * @param {string} css
 * @param {string} svg
 * @returns {string}
 */
function inlinePattern(css, svg) {
    const decl = '--sheep-pattern: url("/pattern.svg");';
    if (!css.includes(decl)) throw new Error(`styles.css has no ${decl}`);
    const data = svg
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/"/g, "'")
        .replace(/[%#<>{}]/g, encodeURIComponent);
    return css.replace(decl, () => `--sheep-pattern: url("data:image/svg+xml,${data}");`);
}

/**
 * File name with a hash of its content (`styles.css` → `styles.3f9a1c0b.css`). GitHub Pages serves
 * everything with `max-age=600` and no way to change it, so for up to 10 minutes after a deploy a
 * browser could pair the new HTML with the old cached stylesheet; a new name per content avoids that.
 * @param {string} name
 * @param {string | Buffer} content
 * @returns {string}
 */
function hashedName(name, content) {
    const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
    const ext = path.extname(name);
    return `${name.slice(0, -ext.length)}.${hash}${ext}`;
}

/**
 * Copy the link previews (og-*.png, birthday-og*.png) to content-hashed names: Telegram, Facebook
 * etc. cache a picture by its URL, so a changed one needs a new URL. The plain names stay for
 * previews and pages cached before.
 * @param {string} dir
 * @returns {(name: string) => string} Site path of a link preview by its plain file name
 */
function hashOgImages(dir) {
    /** @type {Map<string, string>} */
    const hrefs = new Map();
    for (const name of fs.readdirSync(dir).filter((f) => /^(birthday-og|og-[a-z]+)(-sr)?\.png$/.test(f))) {
        const hashed = hashedName(name, fs.readFileSync(path.join(dir, name)));
        fs.copyFileSync(path.join(dir, name), path.join(dir, hashed));
        hrefs.set(name, `/${hashed}`);
    }
    return (name) => hrefs.get(name) || `/${name}`;
}

/**
 * GitHub Pages has no server-side redirects: write a page at an old URL that
 * forwards to the new one (meta refresh + canonical for crawlers, JS to keep
 * the #section anchor).
 * @param {string} file
 * @param {string} target Site path
 */
function writeRedirect(file, target) {
    const url = `https://menu.beersheep.rs${target}`;
    fs.writeFileSync(
        file,
        `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Redirecting…</title>` +
            `<link rel="canonical" href="${url}"><meta http-equiv="refresh" content="0; url=${target}">` +
            `<script>${keepReferrerJs(target)}location.replace(${JSON.stringify(target)} + location.search + location.hash)</script></head>` +
            `<body><a href="${target}">${url}</a></body></html>`
    );
}

/**
 * Throws unless every beer has a name and a number (or no) ABV.
 * @param {unknown} beers
 * @returns {asserts beers is Beer[]}
 */
function validateBeers(beers) {
    if (!beers || !Array.isArray(beers) || beers.length === 0) {
        throw new Error(
            `Invalid BEER_DATA: expected non-empty array, got ${JSON.stringify(beers)}`
        );
    }
    for (let i = 0; i < beers.length; i++) {
        const beer = beers[i];
        // abv may be null: 0.0% and "N/A ABV" beers are stored without one
        if (!beer.name || (beer.abv != null && typeof beer.abv !== 'number')) {
            throw new Error(
                `Invalid beer at index ${i}: missing name or invalid abv. Got: ${JSON.stringify(beer)}`
            );
        }
    }
}

/**
 * Bottles & cans: every section of /list but the draft beers, empty ones dropped.
 * @param {ApiList} apiData
 * @returns {BeerSection[]}
 */
function extractSections(apiData) {
    /** @type {BeerSection[]} */
    const sections = [];
    for (const [key, value] of Object.entries(apiData)) {
        if (key !== 'Draft Beers' && Array.isArray(value) && value.length > 0) {
            sections.push({
                name: key,
                // style_group: the style chips of the bottles page, like the store's
                beers: value.map((b) => ({ ...mapApiBeer(b), style_group: styleGroup(b.beer_style) })),
            });
        }
    }
    return sections;
}

async function build() {
    try {
        /** @type {Beer[]} */
        let beerData;
        /** @type {BeerSection[]} */
        let bottleSections = [];
        /** @type {string | null} */
        let gardenUpdatedAt = null;

        if (process.env.BEER_DATA) {
            console.log('Using BEER_DATA env var');
            /** @type {ApiList} */
            const raw = JSON.parse(process.env.BEER_DATA);
            const draftBeers = raw['Draft Beers'];
            if (!draftBeers || !Array.isArray(draftBeers)) {
                throw new Error('BEER_DATA missing "Draft Beers" array');
            }
            beerData = draftBeers.map(mapApiBeer);
            bottleSections = extractSections(raw);
        } else {
            const apiOrigin = process.env.API_ORIGIN;
            if (!apiOrigin) {
                throw new Error('API_ORIGIN env var is required when BEER_DATA is not set');
            }
            console.log(`Fetching from ${apiOrigin}/list`);
            const res = await fetch(`${apiOrigin}/list`);
            if (!res.ok) {
                throw new Error(`API returned ${res.status}: ${res.statusText}`);
            }
            const apiData = /** @type {ApiList} */ (await res.json());
            gardenUpdatedAt = lastModifiedIso(res);
            const draftBeers = apiData['Draft Beers'];
            if (!draftBeers || !Array.isArray(draftBeers)) {
                throw new Error('API response missing "Draft Beers" array');
            }
            beerData = draftBeers.map(mapApiBeer);
            bottleSections = extractSections(apiData);
        }

        validateBeers(beerData);
        for (const section of bottleSections) {
            validateBeers(section.beers);
        }

        // Untappd check-ins of each venue (footer): optional, never fail the build
        const checkins = await fetchCheckins(process.env.API_ORIGIN);
        const storeCheckins = await fetchCheckins(process.env.API_ORIGIN, 'store');

        // The last deploy's taps, for the "new" badges (optional, never fails the build)
        const previousTaps = await fetchPreviousTaps();

        // The store page must never break the garden pages: any failure skips it
        const { sections: storeSections, updatedAt: storeUpdatedAt } = await fetchStoreSections(
            process.env.API_ORIGIN
        );

        const ldJson = require('./src/ld-json');
        // One timestamp for every page of the build (og:updated_time, hidden build stamp)
        const buildDate = new Date();
        markNewOnTap(beerData, previousTaps, buildDate);
        const environment = process.env.NODE_ENV || 'development';
        const locales = LOCALES.map(({ code, prefix, public: isPublic }) => ({
            code,
            base: prefix ? `/${prefix}` : '',
            public: isPublic,
            name: dictionaries[code].meta.langName,
        }));

        console.log('Building HTML with EJS...');

        const distDir = './dist';
        fs.rmSync(distDir, { recursive: true, force: true });
        fs.mkdirSync(distDir, { recursive: true });

        console.log('Copying static assets');
        const assetDirs = [
            { src: './src/assets', dest: './dist' },
            { src: './src/styles', dest: './dist' },
        ];
        assetDirs.forEach(({ src, dest }) => {
            if (fs.existsSync(src)) {
                fs.cpSync(src, dest, { recursive: true });
                console.debug(`   ✓ ${src} → ${dest}`);
            }
        });
        const cssFile = path.join(distDir, 'styles.css');
        const css = inlinePattern(fs.readFileSync(cssFile, 'utf8'), fs.readFileSync('./src/assets/pattern.svg', 'utf8'));
        // Pages link the hashed copy (templates: stylesHref); /styles.css stays for pages cached before it
        const stylesHref = `/${hashedName('styles.css', css)}`;
        fs.writeFileSync(cssFile, css);
        fs.writeFileSync(path.join(distDir, stylesHref), css);
        const ogHref = hashOgImages(distDir);

        await addThumbnails(
            [beerData, ...[...bottleSections, ...(storeSections || [])].map((s) => s.beers)].flat(),
            distDir
        );

        const partials = {
            gtag: fs.readFileSync(path.join(__dirname, 'src/partials/gtag.ejs'), 'utf8'),
            cftag: fs.readFileSync(path.join(__dirname, 'src/partials/cftag.ejs'), 'utf8'),
        };
        const mainTemplate = fs.readFileSync(path.join(__dirname, 'src/index.ejs'), 'utf8');
        const bottlesTemplate = fs.readFileSync(path.join(__dirname, 'src/bottles.ejs'), 'utf8');
        const storeTemplate = fs.readFileSync(path.join(__dirname, 'src/store.ejs'), 'utf8');
        const notFoundTemplate = fs.readFileSync(path.join(__dirname, 'src/404.ejs'), 'utf8');
        // Like the store, the drinks page must never break the garden pages: any failure skips it
        /** @type {string | null} */
        let drinksTemplate = null;
        /** @type {DrinksFile | null} */
        let drinksData = null;
        try {
            drinksTemplate = fs.readFileSync(path.join(__dirname, 'src/drinks.ejs'), 'utf8');
            drinksData = JSON.parse(fs.readFileSync(DRINKS_FILE, 'utf8'));
        } catch (error) {
            console.warn(`Drinks: ${error.message} — skipping the drinks page`);
        }
        // Same for the birthday: a bad config skips its page and banner
        /** @type {string | null} */
        let birthdayTemplate = null;
        /** @type {BirthdayPlan | null} */
        let birthday = null;
        try {
            // BIRTHDAY_DATA (same JSON) replaces the file: CI and local previews
            const raw = process.env.BIRTHDAY_DATA || fs.readFileSync(BIRTHDAY_FILE, 'utf8');
            birthday = birthdayPlan(JSON.parse(raw), buildDate);
            if (birthday) birthdayTemplate = fs.readFileSync(path.join(__dirname, 'src/birthday.ejs'), 'utf8');
        } catch (error) {
            console.warn(`Birthday: ${error.message} — skipping the birthday page and banner`);
            birthday = null;
        }

        // The recap belongs to the birthday page; a bad file skips only the recap
        /** @type {string | null} */
        let recapTemplate = null;
        /** @type {Recap | null} */
        let recap = null;
        try {
            // RECAP_DATA (same JSON) replaces the file: CI
            const raw = process.env.RECAP_DATA || fs.readFileSync(RECAP_FILE, 'utf8');
            recap = recapPlan(JSON.parse(raw), birthday);
            if (recap) {
                recapTemplate = fs.readFileSync(path.join(__dirname, 'src/recap.ejs'), 'utf8');
                const menu = onMenuIds(beerData, bottleSections.flatMap((s) => s.beers));
                recap.oldFriends = recap.oldFriends.filter((b) => menu.has(b.untappd_id));
                await addThumbnails([...recap.oldFriends, ...recap.topRated, ...recap.strongest], distDir);
            }
        } catch (error) {
            console.warn(`Recap: ${error.message} — skipping the recap page`);
            recap = null;
        }

        // "In numbers" pages of the garden and the store: a bad file skips only that page and its footer links
        /** @type {(name: string) => Promise<GardenNumbers | null>} */
        const readNumbers = async (name) => {
            try {
                const data = checkNumbers(JSON.parse(fs.readFileSync(path.join(__dirname, 'src/data', name), 'utf8')));
                await addThumbnails([...data.topRated, ...data.strongest], distDir);
                return data;
            } catch (error) {
                console.warn(`Numbers: ${name}: ${error.message} — skipping its page`);
                return null;
            }
        };
        const numbersTemplate = fs.readFileSync(path.join(__dirname, 'src/numbers.ejs'), 'utf8');
        const numbers = await readNumbers('numbers.json');
        const storeNumbers = storeSections ? await readNumbers('store-numbers.json') : null;

        /** @type {(template: string | null, data: Record<string, any> & { filename: string }) => Promise<string>} */
        const render = async (template, data) => {
            if (template == null) throw new Error(`no template for ${data.filename}`);
            // EJS reads options (filename: base path for include()) only from the third argument
            const html = ejs.render(template, { stylesHref, ogHref, ...data }, { filename: data.filename });
            return process.env.NODE_ENV === 'production'
                ? htmlMinifier.minify(html, minifyOptions)
                : html;
        };

        // Taplist, bottles and (when loaded) store and drinks pages into outDir, for a locale or a beta theme
        /** @type {(outDir: string, common: Record<string, any>) => Promise<void>} */
        const writePages = async (outDir, common) => {
            const { t, base, localize, lang: code } = common;
            const taplistHtml = await render(mainTemplate, {
                ...common,
                beers: { data: beerData },
                ldJson: ldJson(beerData, 'taps', t, base, localize),
                pageType: 'taps',
                pagePath: '/',
                filename: 'src/index.ejs',
            });
            fs.writeFileSync(path.join(outDir, 'index.html'), taplistHtml);

            const bottlesHtml = await render(bottlesTemplate, {
                ...common,
                sections: bottleSections,
                ldJson: ldJson(bottleSections, 'bottles', t, base, localize),
                pageType: 'bottles',
                pagePath: '/bottles/',
                filename: 'src/bottles.ejs',
            });
            // Directory URLs: GitHub Pages serves /bottles/ from bottles/index.html
            fs.mkdirSync(path.join(outDir, 'bottles'), { recursive: true });
            fs.writeFileSync(path.join(outDir, 'bottles', 'index.html'), bottlesHtml);

            if (storeSections) {
                try {
                    const storeHtml = await render(storeTemplate, {
                        ...common,
                        venue: VENUES.store,
                        otherVenue: VENUES.garden,
                        checkinVenue: storeCheckins?.venue || null,
                        sections: storeSections,
                        ldJson: ldJson(storeSections, 'store', t, base, localize),
                        pageType: 'store',
                        pagePath: '/store/',
                        filename: 'src/store.ejs',
                    });
                    fs.mkdirSync(path.join(outDir, 'store'), { recursive: true });
                    fs.writeFileSync(path.join(outDir, 'store', 'index.html'), storeHtml);
                } catch (error) {
                    console.warn(`Store: rendering failed for "${code}" (${error.message}) — skipping`);
                }
            }

            if (drinksData) {
                try {
                    const drinkSections = mapDrinkSections(drinksData, code, t);
                    const drinksHtml = await render(drinksTemplate, {
                        ...common,
                        sections: drinkSections,
                        ldJson: ldJson(drinkSections, 'drinks', t, base, localize),
                        pageType: 'drinks',
                        pagePath: '/drinks/',
                        filename: 'src/drinks.ejs',
                    });
                    fs.mkdirSync(path.join(outDir, 'drinks'), { recursive: true });
                    fs.writeFileSync(path.join(outDir, 'drinks', 'index.html'), drinksHtml);
                } catch (error) {
                    console.warn(`Drinks: rendering failed for "${code}" (${error.message}) — skipping`);
                }
            }
        };

        // /bday/ page + its .ics into outDir, for a locale or a beta theme (common: hasRecap, isPublic)
        /** @type {(outDir: string, common: Record<string, any>) => Promise<void>} */
        const writeBirthday = async (outDir, common) => {
            if (!birthday) return;
            const { t, base, localize, lang: code } = common;
            try {
                const pageUrl = `https://menu.beersheep.rs${base}/bday/`;
                const bday = localizeBirthday(birthday, code, t);
                bday.googleCalendarUrl = birthdayGoogleUrl(bday, t, pageUrl);
                const birthdayHtml = await render(birthdayTemplate, {
                    ...common,
                    birthday: bday,
                    ldJson: ldJson(bday, 'birthday', t, base, localize, ogHref),
                    pageType: 'birthday',
                    pagePath: '/bday/',
                    filename: 'src/birthday.ejs',
                });
                fs.mkdirSync(path.join(outDir, 'bday'), { recursive: true });
                fs.writeFileSync(path.join(outDir, 'bday', 'index.html'), birthdayHtml);
                // The page was first built at /birthday/: keep any early link working (not needed for beta themes)
                if (!common.theme) {
                    fs.mkdirSync(path.join(outDir, 'birthday'), { recursive: true });
                    writeRedirect(path.join(outDir, 'birthday', 'index.html'), `${base}/bday/`);
                }
                fs.writeFileSync(
                    path.join(outDir, 'bday', 'beersheep-garden-birthday.ics'),
                    birthdayIcs(bday, t, pageUrl, buildDate)
                );
            } catch (error) {
                console.warn(`Birthday: rendering failed for "${code}"${common.theme ? ` (beta ${common.theme.slug})` : ''} (${error.message}) — skipping`);
            }
        };

        for (const locale of locales) {
            const { code, base } = locale;
            const t = makeT(code);
            const localize = makeLocalize(code);
            const outDir = path.join(distDir, base);
            fs.mkdirSync(outDir, { recursive: true });
            console.log(`Rendering locale "${code}" → ${outDir}`);

            // Cards at the top of each page whose labels load eagerly with fetchpriority="high"
            const eagerImages = 3;
            const common = { eagerImages, partials, keepReferrerJs, icon: icons.icon, iconSprite: icons.sprite, t, localize, lang: code, base, locales, isPublic: locale.public, buildDate, environment, venue: VENUES.garden, otherVenue: storeSections ? VENUES.store : null, theme: null, colorScheme: COLOR_SCHEME, hasDrinks: !!drinksData, hasNumbers: !!numbers, hasStoreNumbers: !!storeNumbers, checkinVenue: checkins?.venue || null,
                // Garden pages show the banner while it is not over (the page's script handles the window)
                birthday: birthday && !birthday.past ? localizeBirthday(birthday, code, t) : null };

            await writePages(outDir, common);

            for (const { data, extra } of [
                { data: numbers, extra: { pageType: 'numbers', pagePath: '/numbers/' } },
                { data: storeNumbers, extra: { pageType: 'storeNumbers', pagePath: '/store/numbers/',
                    venue: VENUES.store, otherVenue: VENUES.garden, checkinVenue: storeCheckins?.venue || null } },
            ]) {
                if (!data) continue;
                try {
                    const numbersHtml = await render(numbersTemplate, {
                        ...common,
                        ...extra,
                        numbers: data,
                        counted: new Intl.DateTimeFormat(code === 'sr' ? 'sr-Cyrl-RS' : 'en-GB', {
                            day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
                        }).format(new Date(data.counted)),
                        filename: 'src/numbers.ejs',
                    });
                    fs.mkdirSync(path.join(outDir, extra.pagePath), { recursive: true });
                    fs.writeFileSync(path.join(outDir, extra.pagePath, 'index.html'), numbersHtml);
                } catch (error) {
                    console.warn(`Numbers: rendering ${extra.pagePath} failed for "${code}" (${error.message}) — skipping`);
                }
            }

            // Before the birthday page: it links to (and on a first visit redirects to) the recap only once it's written
            let recapWritten = false;
            if (birthday && recap) {
                try {
                    const bday = localizeBirthday(birthday, code, t);
                    const recapHtml = await render(recapTemplate, {
                        ...common,
                        birthday: bday,
                        recap,
                        isPublic: locale.public && birthday.announced,
                        counted: new Intl.DateTimeFormat(code === 'sr' ? 'sr-Cyrl-RS' : 'en-GB', {
                            day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
                        }).format(new Date(recap.counted)),
                        pageType: 'recap',
                        pagePath: '/bday/recap/',
                        filename: 'src/recap.ejs',
                    });
                    fs.mkdirSync(path.join(outDir, 'bday', 'recap'), { recursive: true });
                    fs.writeFileSync(path.join(outDir, 'bday', 'recap', 'index.html'), recapHtml);
                    fs.mkdirSync(path.join(outDir, 'birthday', 'recap'), { recursive: true });
                    writeRedirect(path.join(outDir, 'birthday', 'recap', 'index.html'), `${base}/bday/recap/`);
                    recapWritten = true;
                } catch (error) {
                    console.warn(`Recap: rendering failed for "${code}" (${error.message}) — skipping`);
                }
            }
            if (birthday) {
                // Not indexed before the campaign starts
                await writeBirthday(outDir, { ...common, hasRecap: recapWritten, isPublic: locale.public && birthday.announced });
            }
            if (!birthday) {
                // Off season: links from posts and calendars go to the menu instead of the 404
                // (the recap's to the numbers page, which shows mostly the same)
                const recapTarget = fs.existsSync(path.join(outDir, 'numbers', 'index.html')) ? '/numbers/' : '/';
                for (const [page, target] of [['bday', '/'], ['bday/recap', recapTarget], ['birthday', '/'], ['birthday/recap', recapTarget]]) {
                    fs.mkdirSync(path.join(outDir, page), { recursive: true });
                    writeRedirect(path.join(outDir, page, 'index.html'), `${base}${target}`);
                }
            }
            // The page used to live at /bottles.html — keep old links and bookmarks working
            writeRedirect(path.join(outDir, 'bottles.html'), `${base}/bottles/`);

            // GitHub Pages only serves the root 404.html, so render it for the default locale only
            if (code === DEFAULT_LOCALE) {
                const notFoundHtml = await render(notFoundTemplate, {
                    ...common,
                    pageType: '404',
                    pagePath: '/',
                    filename: 'src/404.ejs',
                });
                fs.writeFileSync(path.join(outDir, '404.html'), notFoundHtml);
            }
        }

        // Beta design previews: English pages per theme + an index at /beta/.
        // Like the store, they must never block a deploy: any failure skips them all.
        try {
            const betaTemplate = fs.readFileSync(path.join(__dirname, 'src/beta.ejs'), 'utf8');
            const locale = locales.find((l) => l.code === DEFAULT_LOCALE);
            if (!locale) throw new Error(`no ${DEFAULT_LOCALE} locale`);
            const t = makeT(DEFAULT_LOCALE);
            const localize = makeLocalize(DEFAULT_LOCALE);
            for (const theme of BETA_THEMES) {
                const base = `/beta/${theme.slug}`;
                console.log(`Rendering beta theme "${theme.slug}" → ${path.join(distDir, base)}`);
                fs.mkdirSync(path.join(distDir, base), { recursive: true });
                const common = {
                    eagerImages: 3, partials, icon: icons.icon, iconSprite: icons.sprite, t, localize,
                    lang: DEFAULT_LOCALE, base, locales, isPublic: false, buildDate, environment,
                    venue: VENUES.garden, otherVenue: storeSections ? VENUES.store : null, theme,
                    hasDrinks: !!drinksData, checkinVenue: checkins?.venue || null, keepReferrerJs,
                    birthday: birthday && !birthday.past ? localizeBirthday(birthday, DEFAULT_LOCALE, t) : null,
                };
                await writePages(path.join(distDir, base), common);
                // No recap link: its cards have fixed poster colours, not themed
                if (birthday) await writeBirthday(path.join(distDir, base), { ...common, hasRecap: false, isPublic: false });
            }
            fs.writeFileSync(
                path.join(distDir, 'beta', 'index.html'),
                await render(betaTemplate, {
                    themes: BETA_THEMES, hasStore: !!storeSections, hasDrinks: !!drinksData, hasBirthday: !!birthday, buildDate, lang: locale.code,
                    filename: 'src/beta.ejs',
                })
            );
        } catch (error) {
            console.warn(`Beta: ${error.message} — skipping the beta previews`);
            fs.rmSync(path.join(distDir, 'beta'), { recursive: true, force: true });
        }

        // API endpoints
        fs.mkdirSync(path.join(distDir, 'api/v1'), { recursive: true });
        fs.writeFileSync(
          path.join(distDir, 'api/v1/taps.json'),
          JSON.stringify(beerData)
        );
        fs.writeFileSync(
          path.join(distDir, 'api/v1/fridge.json'),
          JSON.stringify(bottleSections)
        );
        if (storeSections) {
            fs.writeFileSync(path.join(distDir, 'api/v1/store.json'), JSON.stringify(storeSections));
        }
        fs.writeFileSync(
          path.join(distDir, 'api/v1/meta.json'),
          JSON.stringify(
            buildMeta({
              generatedAt: buildDate,
              taps: beerData,
              fridgeSections: bottleSections,
              storeSections,
              gardenUpdatedAt,
              storeUpdatedAt,
            })
          )
        );

        // The store page joins the sitemap only once it is public
        if (STORE_PUBLIC && storeSections) {
            const sitemapPath = path.join(distDir, 'sitemap.xml');
            const storeEntry =
                '  <url>\n    <loc>https://menu.beersheep.rs/store/</loc>\n' +
                '    <changefreq>daily</changefreq>\n    <priority>0.8</priority>\n  </url>\n';
            fs.writeFileSync(
                sitemapPath,
                fs.readFileSync(sitemapPath, 'utf8').replace('</urlset>', storeEntry + '</urlset>')
            );
        }
        // The birthday page joins the sitemap once the campaign starts (default locale: the only public one)
        if (birthday && birthday.announced && fs.existsSync(path.join(distDir, 'bday', 'index.html'))) {
            const sitemapPath = path.join(distDir, 'sitemap.xml');
            const entry =
                '  <url>\n    <loc>https://menu.beersheep.rs/bday/</loc>\n' +
                '    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>\n';
            fs.writeFileSync(
                sitemapPath,
                fs.readFileSync(sitemapPath, 'utf8').replace('</urlset>', entry + '</urlset>')
            );
        }
        // The numbers pages; the store's only once the store is public
        for (const page of ['numbers', ...(STORE_PUBLIC ? ['store/numbers'] : [])]) {
            if (!fs.existsSync(path.join(distDir, page, 'index.html'))) continue;
            const sitemapPath = path.join(distDir, 'sitemap.xml');
            const entry =
                `  <url>\n    <loc>https://menu.beersheep.rs/${page}/</loc>\n` +
                '    <changefreq>monthly</changefreq>\n    <priority>0.4</priority>\n  </url>\n';
            fs.writeFileSync(
                sitemapPath,
                fs.readFileSync(sitemapPath, 'utf8').replace('</urlset>', entry + '</urlset>')
            );
        }
        // When each page's menu last changed: the Worker's Last-Modified for the feeds. Data handed to
        // the deploy (BEER_DATA, from the scraper right after a feed) is as new as this build.
        // The drinks and birthday pages are edited by hand: no date.
        {
            const gardenDate = gardenUpdatedAt || (process.env.BEER_DATA ? buildDate.toISOString() : null);
            const sitemapPath = path.join(distDir, 'sitemap.xml');
            fs.writeFileSync(
                sitemapPath,
                sitemapLastmod(fs.readFileSync(sitemapPath, 'utf8'), {
                    'https://menu.beersheep.rs/': gardenDate,
                    'https://menu.beersheep.rs/bottles/': gardenDate,
                    'https://menu.beersheep.rs/store/': storeUpdatedAt,
                    ...(numbers && { 'https://menu.beersheep.rs/numbers/': `${numbers.counted}T00:00:00.000Z` }),
                    ...(storeNumbers && { 'https://menu.beersheep.rs/store/numbers/': `${storeNumbers.counted}T00:00:00.000Z` }),
                })
            );
        }
        console.log('Successfully built');
    } catch (error) {
        console.error('Build failed:', error.message);
        process.exit(1);
    }
}

// `node build.js` builds; tests require() the helpers without building
if (require.main === module) {
    build();
}

module.exports = {
    inlinePattern,
    hashedName,
    hashOgImages,
    fetchCheckins,
    markNewOnTap,
    NEW_ON_TAP_DAYS,
    BETA_THEMES,
    mapApiBeer,
    parseVolumeMl,
    isNonAlcoholic,
    mapStoreSections,
    styleGroup,
    makeT,
    makeLocalize,
    validateBeers,
    extractSections,
    lastModifiedIso,
    sitemapLastmod,
    keepReferrerJs,
    buildMeta,
    mapDrinkSections,
    birthdayPlan,
    localizeBirthday,
    recapPlan,
    checkNumbers,
    onMenuIds,
    birthdayIcs,
    birthdayGoogleUrl,
};

const ejs = require('ejs');
const fs = require('fs');
const path = require('path');
const htmlMinifier = require('html-minifier-terser');
const { addThumbnails } = require('./src/thumbnails');
const icons = require('./src/icons');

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
 */
function isNonAlcoholic(beer) {
    if (beer.abv != null) return false;
    return /^Non-Alcoholic\b/i.test(beer.style || '') || ZERO_ABV_NAME.test(beer.name || '');
}

/**
 * Volume label from the API ("0.33L", "0,5 l", "330ml", "1L") → milliliters, or null.
 * A bare number is liters below 10 (0.5) and milliliters otherwise (330).
 */
function parseVolumeMl(label) {
    const match = /^\s*(\d+(?:[.,]\d+)?)\s*(ml|cl|l)?\s*$/i.exec(String(label ?? ''));
    if (!match) return null;
    const value = parseFloat(match[1].replace(',', '.'));
    const unit = (match[2] || (value < 10 ? 'l' : 'ml')).toLowerCase();
    const ml = Math.round(value * { ml: 1, cl: 10, l: 1000 }[unit]);
    return ml > 0 ? ml : null;
}

/** { "0.5L": 550, "0.33L": 470 } → [{ volume_ml: 330, price: 470 }, …]: priced only, small to large */
function mapPrices(prices) {
    if (!prices || typeof prices !== 'object') return [];
    return Object.entries(prices)
        .filter(([, price]) => price > 0)
        .map(([label, price]) => {
            const volume_ml = parseVolumeMl(label);
            if (volume_ml == null) console.warn(`Skipping a price with an unreadable volume "${label}"`);
            return { volume_ml, price };
        })
        .filter((p) => p.volume_ml != null)
        .sort((a, b) => a.volume_ml - b.volume_ml);
}

/** Store [{ size: "0.5L", style }] → [{ volume_ml: 500, style }] */
function mapSizes(sizes) {
    if (!Array.isArray(sizes)) return undefined;
    return sizes
        .map((c) => ({ volume_ml: parseVolumeMl(c.size), style: c.style }))
        .filter((c) => {
            if (c.volume_ml != null) return true;
            console.warn('Skipping a store size with an unreadable volume');
            return false;
        });
}

function mapApiBeer(apiBeer) {
    const beer = {
        tap_num: apiBeer.tap_number,
        name: apiBeer.beer_name,
        style: apiBeer.beer_style,
        rating: apiBeer.beer_rating,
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
    };
    beer.non_alcoholic = isNonAlcoholic(beer);
    return beer;
}

/**
 * Untappd check-ins from CHECKIN_DATA (JSON, e.g. test/fixtures/checkins.json) or the
 * Worker's API_ORIGIN/checkins: the garden's Venue Stats, scraped by the feeder from the public
 * Untappd venue page on each run (no API key): { updated_at, venue: { url, total, unique_users, month } },
 * month = Untappd's "Monthly" (last 4 weeks).
 * Optional: no data, a 404 or any error → null, and the pages build without check-ins.
 */
/** The check-ins JSON when it has a usable garden total, else null (with a warning) */
function validCheckins(data) {
    if (Number.isInteger(data?.venue?.total) && data.venue.total > 0) return data;
    console.warn('Check-ins: no usable venue total in the data — building without them');
    return null;
}

async function fetchCheckins(apiOrigin) {
    try {
        if (process.env.CHECKIN_DATA) {
            console.log('Check-ins: using CHECKIN_DATA env var');
            return validCheckins(JSON.parse(process.env.CHECKIN_DATA));
        }
        if (!apiOrigin) return null;
        // A slow Worker must not hold up the deploy
        const res = await fetch(`${apiOrigin}/checkins`, { signal: AbortSignal.timeout(10000) });
        // 404: no stats fed yet — not a problem, nothing to warn about
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`API returned ${res.status}`);
        return validCheckins(await res.json());
    } catch (error) {
        console.warn(`Check-ins: ${error.message} — building without them`);
        return null;
    }
}

// Venue shown in the footer of each page (structured data: src/ld-json.js)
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

// Filter chips on the store page: first matching group by the style's prefix
// ("IPA - New England" → ipa); anything else is "other". Labels live in i18n (store.groups).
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

function styleGroup(style) {
    const match = STYLE_GROUPS.find(([, re]) => re.test(style || ''));
    return match ? match[0] : 'other';
}

/**
 * Map /store/list ([{ section, beers }]) for the store page. Lenient on purpose:
 * a row without a name is skipped with a warning instead of failing the build,
 * and a missing ABV (0.0% beers are stored as NULL) just hides the ABV badge.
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

/** A response's Last-Modified header as ISO 8601, or null (missing or unreadable). */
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
 */
function buildMeta({ generatedAt, taps, fridgeSections, storeSections, gardenUpdatedAt, storeUpdatedAt }) {
    const count = (sections) => sections.reduce((n, s) => n + s.beers.length, 0);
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
        return { sections: mapStoreSections(await res.json()), updatedAt: lastModifiedIso(res) };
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
 */
function mapDrinkSections(data, code, t) {
    if (!data || !Array.isArray(data.sections)) throw new Error('drinks: no sections array');
    // A `<key>_<code>` that is present wins even when empty: `note_sr: ""` hides the note on /sr/
    const pick = (obj, key) =>
        code !== DEFAULT_LOCALE && obj[`${key}_${code}`] != null ? obj[`${key}_${code}`] : obj[key];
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

// Design previews at /beta/<slug>/ (English only): the same pages and data, plus an
// override stylesheet (src/styles/beta/<slug>.css) and its Google Fonts. Never indexed:
// noindex meta, Disallow in robots.txt, not in the sitemap, not linked from public pages.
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

const dictionaries = Object.fromEntries(
    LOCALES.map(({ code }) => [code, require(`./src/i18n/${code}.json`)])
);

function lookup(dict, key) {
    return key.split('.').reduce((obj, k) => (obj == null ? undefined : obj[k]), dict);
}

// Translation helper: dot-path lookup with {var} interpolation,
// falling back to the default locale and then to the key itself.
function makeT(code) {
    return (key, vars = {}) => {
        let value = lookup(dictionaries[code], key);
        if (typeof value !== 'string') value = lookup(dictionaries[DEFAULT_LOCALE], key);
        if (typeof value !== 'string') return key;
        return value.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? vars[name] : match));
    };
}

// Locale-aware view of a beer's data fields: falls back to the original (English) values.
function makeLocalize(code) {
    const countries = dictionaries[code].countries || {};
    return {
        country: (name) => (name && countries[name]) || name,
        description: (beer) => (code !== DEFAULT_LOCALE && beer[`description_${code}`]?.trim()) || beer.description,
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
 * GitHub Pages has no server-side redirects: write a page at an old URL that
 * forwards to the new one (meta refresh + canonical for crawlers, JS to keep
 * the #section anchor).
 */
function writeRedirect(file, target) {
    const url = `https://menu.beersheep.rs${target}`;
    fs.writeFileSync(
        file,
        `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Redirecting…</title>` +
            `<link rel="canonical" href="${url}"><meta http-equiv="refresh" content="0; url=${target}">` +
            `<script>location.replace(${JSON.stringify(target)} + location.hash)</script></head>` +
            `<body><a href="${target}">${url}</a></body></html>`
    );
}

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

function extractSections(apiData) {
    const sections = [];
    for (const [key, value] of Object.entries(apiData)) {
        if (key !== 'Draft Beers' && Array.isArray(value) && value.length > 0) {
            sections.push({
                name: key,
                beers: value.map(mapApiBeer),
            });
        }
    }
    return sections;
}

async function build() {
    try {
        let beerData;
        let bottleSections = [];
        let gardenUpdatedAt = null;

        if (process.env.BEER_DATA) {
            console.log('Using BEER_DATA env var');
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
            const apiData = await res.json();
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

        // Untappd check-ins at the garden (footer): optional, never fail the build
        const checkins = await fetchCheckins(process.env.API_ORIGIN);

        // The store page must never break the garden pages: any failure skips it
        const { sections: storeSections, updatedAt: storeUpdatedAt } = await fetchStoreSections(
            process.env.API_ORIGIN
        );

        const ldJson = require('./src/ld-json');
        // One timestamp for every page of the build (og:updated_time, hidden build stamp)
        const buildDate = new Date();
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

        await addThumbnails(
            [beerData, ...bottleSections, ...(storeSections || [])].flatMap((s) => s.beers || s),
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
        let drinksTemplate = null;
        let drinksData = null;
        try {
            drinksTemplate = fs.readFileSync(path.join(__dirname, 'src/drinks.ejs'), 'utf8');
            drinksData = JSON.parse(fs.readFileSync(DRINKS_FILE, 'utf8'));
        } catch (error) {
            console.warn(`Drinks: ${error.message} — skipping the drinks page`);
        }

        const render = async (template, data) => {
            // EJS reads options (filename: base path for include()) only from the third argument
            const html = ejs.render(template, data, { filename: data.filename });
            return process.env.NODE_ENV === 'production'
                ? htmlMinifier.minify(html, minifyOptions)
                : html;
        };

        // Taplist, bottles and (when loaded) store pages into outDir, for a locale or a beta theme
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
            const common = { eagerImages, partials, icon: icons.icon, iconSprite: icons.sprite, t, localize, lang: code, base, locales, isPublic: locale.public, buildDate, environment, venue: VENUES.garden, otherVenue: storeSections ? VENUES.store : null, theme: null, colorScheme: COLOR_SCHEME, hasDrinks: !!drinksData, checkinVenue: checkins?.venue || null };

            await writePages(outDir, common);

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
            const t = makeT(DEFAULT_LOCALE);
            const localize = makeLocalize(DEFAULT_LOCALE);
            for (const theme of BETA_THEMES) {
                const base = `/beta/${theme.slug}`;
                console.log(`Rendering beta theme "${theme.slug}" → ${path.join(distDir, base)}`);
                fs.mkdirSync(path.join(distDir, base), { recursive: true });
                await writePages(path.join(distDir, base), {
                    eagerImages: 3, partials, icon: icons.icon, iconSprite: icons.sprite, t, localize,
                    lang: DEFAULT_LOCALE, base, locales, isPublic: false, buildDate, environment,
                    venue: VENUES.garden, otherVenue: storeSections ? VENUES.store : null, theme,
                });
            }
            fs.writeFileSync(
                path.join(distDir, 'beta', 'index.html'),
                await render(betaTemplate, {
                    themes: BETA_THEMES, hasStore: !!storeSections, buildDate, lang: locale.code,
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
    fetchCheckins,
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
    buildMeta,
    mapDrinkSections,
};

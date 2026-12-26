const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    mapApiBeer,
    parseVolumeMl,
    isNonAlcoholic,
    mapStoreSections,
    styleGroup,
    makeT,
    makeLocalize,
    validateBeers,
    extractSections,
    BETA_THEMES,
    lastModifiedIso,
    buildMeta,
    mapDrinkSections,
    birthdayPlan,
    localizeBirthday,
    recapPlan,
    onMenuIds,
    birthdayIcs,
    birthdayGoogleUrl,
    markNewOnTap,
    NEW_ON_TAP_DAYS,
} = require('../build');
const list = require('./fixtures/list.json');
const store = require('./fixtures/store.json');

test('mapApiBeer maps API fields to template fields', () => {
    const beer = mapApiBeer(list['Draft Beers'][0]);
    const api = list['Draft Beers'][0];
    assert.equal(beer.tap_num, api.tap_number);
    assert.equal(beer.name, api.beer_name);
    assert.equal(beer.style, api.beer_style);
    assert.equal(beer.rating, api.beer_rating);
    assert.equal(beer.image_url, api.beer_image);
    assert.deepEqual(beer.prices, [
        { volume_ml: 330, price: 470 },
        { volume_ml: 500, price: 550 },
    ]);
});

test('parseVolumeMl reads liter and milliliter labels', () => {
    assert.equal(parseVolumeMl('0.33L'), 330);
    assert.equal(parseVolumeMl('0,5 l'), 500);
    assert.equal(parseVolumeMl('1L'), 1000);
    assert.equal(parseVolumeMl('330ml'), 330);
    assert.equal(parseVolumeMl('33cl'), 330);
    assert.equal(parseVolumeMl('0.5'), 500);
    assert.equal(parseVolumeMl('750'), 750);
    assert.equal(parseVolumeMl('big'), null);
    assert.equal(parseVolumeMl(null), null);
});

test('mapApiBeer drops unpriced and unreadable volumes, maps store sizes', () => {
    const beer = mapApiBeer({ beer_name: 'X', prices: { '0.5L': 600, '0.3L': 0, '?': 500 }, sizes: [{ size: '0.33L', style: 'bottle' }] });
    assert.deepEqual(beer.prices, [{ volume_ml: 500, price: 600 }]);
    assert.deepEqual(beer.sizes, [{ volume_ml: 330, style: 'bottle' }]);
    assert.deepEqual(mapApiBeer({ beer_name: 'Y', prices: null }).prices, []);
});

test('styleGroup groups styles by prefix', () => {
    assert.equal(styleGroup('IPA - New England / Hazy'), 'ipa');
    assert.equal(styleGroup('Pale Ale - American'), 'paleAle');
    assert.equal(styleGroup('Lambic - Kriek'), 'sour');
    assert.equal(styleGroup('Porter - Baltic'), 'stout');
    assert.equal(styleGroup('Pilsner - Czech / Bohemian'), 'lager');
    assert.equal(styleGroup('Hard Seltzer'), 'cider');
    assert.equal(styleGroup('Non-Alcoholic - Fruit Beer'), 'nonAlcoholic');
    assert.equal(styleGroup('Wheat Beer - Hefeweizen'), 'other');
    assert.equal(styleGroup(undefined), 'other');
});

test('extractSections skips draft beers and empty sections', () => {
    const sections = extractSections(list);
    // Style chips on the bottles page, like the store's
    assert.ok(sections.every((s) => s.beers.every((b) => b.style_group)));
    const names = sections.map((s) => s.name);
    assert.ok(!names.includes('Draft Beers'));
    assert.ok(!names.includes('Empty Section'));
    assert.ok(sections.length > 0);
    assert.ok(sections.every((s) => s.beers.length > 0 && s.beers[0].name));
});

test('validateBeers rejects empty lists, nameless beers and non-numeric ABV', () => {
    assert.doesNotThrow(() => validateBeers(list['Draft Beers'].map(mapApiBeer)));
    assert.doesNotThrow(() => validateBeers([{ name: 'Kriek 0,0%', abv: null }]));
    assert.throws(() => validateBeers([]), /non-empty array/);
    assert.throws(() => validateBeers([{ name: 'X', abv: '5%' }]), /index 0/);
    assert.throws(() => validateBeers([{ abv: 5 }]), /index 0/);
});

test('mapStoreSections skips nameless beers and empty sections, adds style groups', () => {
    const sections = mapStoreSections(store);
    assert.ok(sections.every((s) => s.beers.length > 0));
    assert.ok(!sections.some((s) => s.name === 'Empty'));
    const beers = sections.flatMap((s) => s.beers);
    assert.ok(beers.every((b) => b.name && b.style_group));
    const input = store.flatMap((s) => s.beers).filter((b) => b.beer_name).length;
    assert.equal(beers.length, input);
});

test('mapStoreSections rejects a non-array payload', () => {
    assert.throws(() => mapStoreSections({}), /not an array/);
});

test('t() interpolates and falls back to English, then to the key', () => {
    const en = makeT('en');
    const sr = makeT('sr');
    assert.equal(en('snippet.rating', { value: '3.50' }), 'Rating: 3.50 out of 5');
    assert.equal(sr('snippet.rating', { value: '3.50' }), 'Оцена: 3.50 од 5');
    assert.equal(en('snippet.rating'), 'Rating: {value} out of 5');
    assert.equal(sr('no.such.key'), 'no.such.key');
});

test('localize translates countries and falls back to the English description', () => {
    const sr = makeLocalize('sr');
    const en = makeLocalize('en');
    assert.equal(sr.country('Austria'), 'Аустрија');
    assert.equal(sr.country('Atlantis'), 'Atlantis');
    assert.equal(sr.description({ description: 'Hoppy', description_sr: 'Хмељно' }), 'Хмељно');
    assert.equal(sr.description({ description: 'Hoppy', description_sr: '  ' }), 'Hoppy');
    assert.equal(en.description({ description: 'Hoppy', description_sr: 'Хмељно' }), 'Hoppy');
});

test('every beta theme has its stylesheet', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    for (const theme of BETA_THEMES) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'src/styles/beta', `${theme.slug}.css`)), theme.slug);
    }
});

// A 0.0% / "N/A ABV" beer arrives from /list with abv: null (Kriek 0,0%, deploy run 38318137520)
const nullAbvBeer = mapApiBeer({
    ...list['Draft Beers'][0],
    tap_number: null,
    beer_name: 'Kriek 0,0%',
    beer_style: 'Lambic - Kriek',
    abv: null,
    ibu: null,
    serving_style: 'bottle',
});

test('JSON-LD omits the ABV property for a beer without ABV', () => {
    const ldJson = require('../src/ld-json');
    const bottles = [{ name: 'Belgian Beers', beers: [nullAbvBeer] }];
    const out = JSON.stringify(ldJson(bottles, 'bottles', makeT('en'), '', makeLocalize('en')));
    assert.ok(out.includes('Kriek 0,0%'));
    assert.ok(!out.includes('null%'), out);
    assert.ok(!out.includes('"name":"ABV"'), out);
});

function renderCard(item) {
    const ejs = require('ejs');
    const path = require('node:path');
    const { icon } = require('../src/icons');
    return ejs.render(
        `<%- include('partials/snippet', { item }) %>`,
        { item, pageType: 'bottles', icon, t: makeT('en'), localize: makeLocalize('en') },
        { filename: path.join(__dirname, '..', 'src', 'index.ejs') }
    );
}

test('beer card without ABV shows the non-alcoholic badge only for a 0.0% name', () => {
    const html = renderCard(nullAbvBeer);
    assert.ok(html.includes('Kriek 0,0%'));
    assert.match(html, /abv-badge">Non-alcoholic</);
    assert.ok(!html.includes('null'), html);

    const unknown = renderCard({ ...nullAbvBeer, name: 'Kriek', non_alcoholic: false });
    assert.ok(!unknown.includes('abv-badge'), unknown);
});

test('isNonAlcoholic: only an explicit zero, and only when the ABV is unknown', () => {
    const na = (name, extra = {}) => isNonAlcoholic({ name, style: 'Lambic - Kriek', abv: null, ...extra });
    // alcohol-free
    for (const name of ['Kriek 0,0%', 'Pecheresse 0,0%', 'La Chouffe 0.0%', 'Free 0.00%', 'Zero 0,0 %']) {
        assert.equal(na(name), true, name);
    }
    assert.equal(na('Clausthaler', { style: 'Non-Alcoholic Beer - Pale Lager' }), true);
    // not certainly alcohol-free: no badge
    for (const name of [
        'Kriek', 'Lady Cupcake #10', '10.0%', 'Imperial 10,0%', 'Strong 20.0%',
        'Light 0.5%', 'Light 0,5%', 'Almost 0.05%', 'Weird 1.0.0%', 'Zero 0%', 'Heineken 0.0',
    ]) {
        assert.equal(na(name), false, name);
    }
    // a known ABV always wins
    assert.equal(na('Kriek 0,0%', { abv: 3.5 }), false);
    assert.equal(na('Kriek 0,0%', { abv: 0 }), false);
    assert.equal(na('Clausthaler', { style: 'Non-Alcoholic Beer - Pale Lager', abv: 0.4 }), false);
});

test('lastModifiedIso reads the Worker header as ISO, null when missing or unreadable', () => {
    const res = (h) => new Response('{}', { headers: h ? { 'Last-Modified': h } : {} });
    assert.equal(lastModifiedIso(res('Fri, 27 Nov 2026 00:15:06 GMT')), '2026-11-27T00:15:06.000Z');
    assert.equal(lastModifiedIso(res(null)), null);
    assert.equal(lastModifiedIso(res('not a date')), null);
});

test('buildMeta: per-file update time and beer count; taps and fridge share the garden feed', () => {
    const taps = list['Draft Beers'].map(mapApiBeer);
    const fridgeSections = extractSections(list);
    const storeSections = mapStoreSections(store);
    const beers = (sections) => sections.reduce((n, s) => n + s.beers.length, 0);
    const meta = buildMeta({
        generatedAt: new Date('2026-11-27T00:15:06.076Z'),
        taps,
        fridgeSections,
        storeSections,
        gardenUpdatedAt: '2026-11-27T00:14:50.000Z',
        storeUpdatedAt: '2026-11-26T18:00:00.000Z',
    });
    assert.deepEqual(meta, {
        generated_at: '2026-11-27T00:15:06.076Z',
        taps: { updated_at: '2026-11-27T00:14:50.000Z', count: taps.length },
        fridge: { updated_at: '2026-11-27T00:14:50.000Z', count: beers(fridgeSections) },
        store: { updated_at: '2026-11-26T18:00:00.000Z', count: beers(storeSections) },
    });
    assert.ok(meta.taps.count > 0 && meta.fridge.count > 0 && meta.store.count > 0);

    // the store page was skipped; the times are unknown (BEER_DATA build, older Worker)
    const partial = buildMeta({
        generatedAt: new Date('2026-11-27T00:15:06.076Z'),
        taps,
        fridgeSections,
        storeSections: null,
        gardenUpdatedAt: null,
        storeUpdatedAt: null,
    });
    assert.equal(partial.store, null);
    assert.equal(partial.taps.updated_at, null);
});

test('mapDrinkSections: titles, serving, groups, prices and localized names', () => {
    const data = {
        sections: [
            {
                id: 'soda',
                items: [
                    { name: 'Coca-Cola', prices: [{ volume: '0.33L', price: 290 }, { volume: '0.25L', price: 260 }, { price: 0 }] },
                    { prices: [{ price: 100 }] },
                ],
            },
            { id: 'rakija', serving: '5cl', items: [{ name: 'Kovilj Dunja', note: 'Quince', note_sr: '', prices: [{ price: 480 }] }] },
            { id: 'whisky', serving: '2.5cl', groups: [{ id: 'islay', items: [{ name: 'Ardbeg 10', prices: [{ price: 630 }] }] }, { id: 'speyside', items: [] }] },
            { id: 'empty', items: [] },
        ],
    };
    const en = mapDrinkSections(data, 'en', makeT('en'));
    assert.deepEqual(en.map((s) => s.name), ['soda', 'rakija', 'whisky']);
    assert.equal(en[0].title, 'Soft drinks');
    assert.equal(en[0].items.length, 1, 'nameless item skipped');
    assert.deepEqual(en[0].items[0].prices, [{ volume_ml: 250, price: 260 }, { volume_ml: 330, price: 290 }]);
    assert.equal(en[1].serving_ml, 50);
    assert.equal(en[1].items[0].note, 'Quince');
    assert.equal(en[2].serving_ml, 25);
    assert.deepEqual(en[2].groups.map((g) => g.title), ['Islay — smoky & peaty'], 'empty group dropped');

    const sr = mapDrinkSections(data, 'sr', makeT('sr'));
    assert.equal(sr[1].items[0].note, '', 'empty note_sr hides the note');
    assert.equal(sr[2].groups[0].title, 'Islay / dimljeni i tresetni');
    assert.throws(() => mapDrinkSections({}, 'en', makeT('en')), /no sections/);
});

test('src/data/drinks.json maps to non-empty sections in every locale', () => {
    const data = require('../src/data/drinks.json');
    for (const code of ['en', 'sr']) {
        const t = makeT(code);
        const sections = mapDrinkSections(data, code, t);
        assert.ok(sections.length > 0);
        for (const s of sections) {
            assert.notEqual(s.title, `drinks.sections.${s.name}`, `missing ${code} title for ${s.name}`);
            for (const g of s.groups) assert.ok(!g.title.startsWith('drinks.groups.'), `missing ${code} group title`);
            for (const item of [...s.items, ...s.groups.flatMap((g) => g.items)]) {
                assert.ok(item.prices.length > 0, `${item.name} has no price`);
            }
        }
    }
});

test('drinks ld-json: bar with a Menu, nested whisky sections, unique ids, priced per volume or serving', () => {
    const ldJson = require('../src/ld-json');
    const data = require('../src/data/drinks.json');
    for (const code of ['en', 'sr']) {
        const t = makeT(code);
        const sections = mapDrinkSections(data, code, t);
        const [bar, site] = ldJson(sections, 'drinks', t, code === 'en' ? '' : '/sr', makeLocalize(code));
        assert.equal(bar['@type'], 'BarOrPub');
        assert.equal(site['@type'], 'WebSite');
        assert.equal(bar.hasMenu['@type'], 'Menu');
        const items = [];
        const walk = (s) => { items.push(...(s.hasMenuItem || [])); (s.hasMenuSection || []).forEach(walk); };
        bar.hasMenu.hasMenuSection.forEach(walk);
        const total = sections.reduce((n, s) => n + s.items.length + s.groups.reduce((m, g) => m + g.items.length, 0), 0);
        assert.equal(items.length, total);
        assert.equal(new Set(items.map((i) => i['@id'])).size, total, 'unique @ids');
        const byName = Object.fromEntries(items.map((i) => [i.name, i.offers]));
        assert.equal(byName['Espresso'].price, 240, 'per-serving price');
        assert.equal(byName['Caol Ila 12'].priceSpecification[0].referenceQuantity.value, 0.025, 'section serving');
        assert.equal(byName['Schweppes Tonic Water'].priceSpecification[0].referenceQuantity.value, 0.25, 'bottle volume');
    }
});

const party = { date: '2026-12-19', start: '18:00', end: '01:00', age: 1, announceDays: 5, program: [] };

test('birthdayPlan: off without a date, Belgrade times, banner window, gone a week after', () => {
    assert.equal(birthdayPlan({ ...party, date: null }), null);
    const before = birthdayPlan(party, new Date('2026-12-01T12:00:00Z'));
    assert.equal(before.startIso, '2026-12-19T18:00:00+01:00');
    assert.equal(before.endIso, '2026-12-20T01:00:00+01:00'); // an end before the start is after midnight
    assert.equal(before.fromIso, '2026-12-14T00:00:00+01:00');
    assert.equal(before.announced, false);
    assert.equal(before.bannerShown, false);
    const during = birthdayPlan(party, new Date('2026-12-14T00:00:00+01:00'));
    assert.equal(during.announced, true);
    assert.equal(during.bannerShown, true);
    assert.equal(birthdayPlan(party, new Date('2026-12-20T01:00:00+01:00')).past, true);
    assert.equal(birthdayPlan(party, new Date('2026-12-28T00:00:00+01:00')), null);
    // Summer time
    assert.equal(birthdayPlan({ ...party, date: '2026-06-20' }, new Date('2026-06-01')).startIso, '2026-06-20T18:00:00+02:00');
    // No end: the banner runs to 04:00 the next morning
    assert.equal(birthdayPlan({ ...party, end: null }, new Date('2026-12-01')).untilIso, '2026-12-20T04:00:00+01:00');
});

test('birthdayPlan rejects an incomplete config', () => {
    assert.throws(() => birthdayPlan({ ...party, date: '19.12.2026' }));
    assert.throws(() => birthdayPlan({ ...party, start: null }));
    assert.throws(() => birthdayPlan({ ...party, age: null }));
});

test('src/data/birthday.json is valid', () => {
    const config = require('../src/data/birthday.json');
    assert.doesNotThrow(() => birthdayPlan(config, new Date('2000-01-01')));
});

test('localizeBirthday: ordinals, plural years, localized program', () => {
    const plan = birthdayPlan({ ...party, age: 2, program: [{ time: '20:00', text: 'Cake', text_sr: 'Торта' }] }, new Date('2026-12-01'));
    const en = localizeBirthday(plan, 'en', makeT('en'));
    assert.equal(en.vars.ordinal, '2nd');
    assert.equal(en.years, 'years');
    assert.equal(en.vars.date, 'Saturday 19 December');
    assert.equal(makeT('en')('birthday.h1', en.vars), 'Beersheep Garden turns 2!');
    const sr = localizeBirthday(plan, 'sr', makeT('sr'));
    assert.equal(sr.vars.ordinal, '2.');
    assert.equal(sr.years, 'године');
    assert.equal(sr.program[0].text, 'Торта');
    assert.equal(localizeBirthday({ ...plan, age: 3 }, 'en', makeT('en')).vars.ordinal, '3rd');
    assert.equal(localizeBirthday({ ...plan, age: 11 }, 'en', makeT('en')).vars.ordinal, '11th');
});

test('recapPlan: only for its own birthday, rejects a bad file', () => {
    const recap = require('../src/data/recap.json');
    assert.equal(recapPlan(recap, null), null);
    assert.equal(recapPlan(recap, { date: '2027-12-26' }), null);
    assert.equal(recapPlan(recap, { date: recap.date }), recap);
    assert.throws(() => recapPlan({ ...recap, styles: undefined }, { date: recap.date }));
    assert.throws(() => recapPlan({ ...recap, countries: [{ name: 'Serbia' }] }, { date: recap.date }));
    assert.throws(() => recapPlan({ ...recap, counted: null }, { date: recap.date }));
});

test('checkNumbers accepts the numbers files, rejects a bad one', () => {
    const { checkNumbers } = require('../build');
    const numbers = require('../src/data/numbers.json');
    assert.equal(checkNumbers(numbers), numbers);
    assert.doesNotThrow(() => checkNumbers(require('../src/data/store-numbers.json')));
    for (const bad of [null, { ...numbers, counted: 'today' }, { ...numbers, styles: [] }, { ...numbers, countries: [{ name: 'Serbia' }] }, { ...numbers, stats: [{ value: '1' }] }]) {
        assert.throws(() => checkNumbers(bad));
    }
});

test('onMenuIds reads Untappd IDs off the beer links', () => {
    const ids = onMenuIds([{ untappd_url: 'https://untappd.com/b/hoptopod/1561273' }], [{ untappd_url: null }, {}]);
    assert.deepEqual([...ids], [1561273]);
});

test('birthdayIcs: UTC times, escaped and folded lines', () => {
    const plan = birthdayPlan(party, new Date('2026-12-01'));
    const ics = birthdayIcs(localizeBirthday(plan, 'sr', makeT('sr')), makeT('sr'), 'https://menu.beersheep.rs/sr/bday/');
    assert.match(ics, /\r\nDTSTART:20261219T170000Z\r\n/);
    assert.match(ics, /\r\nDTEND:20261220T000000Z\r\n/);
    for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
});

test('birthday ld-json is an Event at the garden', () => {
    const ldJson = require('../src/ld-json');
    const plan = localizeBirthday(birthdayPlan(party, new Date('2026-12-01')), 'en', makeT('en'));
    const [event] = ldJson(plan, 'birthday', makeT('en'), '', makeLocalize('en'));
    assert.equal(event['@type'], 'Event');
    assert.equal(event.startDate, '2026-12-19T18:00:00+01:00');
    assert.equal(event.location.address.streetAddress, 'Kneginje Zorke 3');
});

test('birthdayGoogleUrl: UTC dates, a 4-hour default end', () => {
    const t = makeT('en');
    const url = new URL(birthdayGoogleUrl(localizeBirthday(birthdayPlan(party, new Date('2026-12-01')), 'en', t), t, 'https://menu.beersheep.rs/bday/'));
    assert.equal(url.searchParams.get('dates'), '20261219T170000Z/20261220T000000Z');
    const noEnd = localizeBirthday(birthdayPlan({ ...party, end: null }, new Date('2026-12-01')), 'en', t);
    assert.equal(new URL(birthdayGoogleUrl(noEnd, t, '')).searchParams.get('dates'), '20261219T170000Z/20261219T210000Z');
});

test('birthday music: localized name in the vars, performer in ld-json', () => {
    const ldJson = require('../src/ld-json');
    const plan = birthdayPlan({ ...party, music: 'Vladimir Dragaš', music_sr: 'Владимир Драгаш' }, new Date('2026-12-01'));
    assert.equal(localizeBirthday(plan, 'en', makeT('en')).vars.music, 'Vladimir Dragaš');
    const sr = localizeBirthday(plan, 'sr', makeT('sr'));
    assert.equal(makeT('sr')('birthday.musicBy', sr.vars), 'Музика: Владимир Драгаш');
    const [event] = ldJson(sr, 'birthday', makeT('sr'), '/sr', makeLocalize('sr'));
    assert.deepEqual(event.performer, { '@type': 'Person', name: 'Владимир Драгаш' });
    assert.throws(() => birthdayPlan({ ...party, music: 42 }));
});

test('birthday stats: optional, localized labels, incomplete entries skipped', () => {
    const plan = birthdayPlan({ ...party, stats: [
        { value: 120, label: 'breweries', label_sr: 'пивара' },
        { value: '', label: 'no value' },
        { value: '5' },
    ] }, new Date('2026-12-01'));
    assert.deepEqual(localizeBirthday(plan, 'en', makeT('en')).stats, [{ value: '120', label: 'breweries' }]);
    assert.deepEqual(localizeBirthday(plan, 'sr', makeT('sr')).stats, [{ value: '120', label: 'пивара' }]);
    assert.deepEqual(birthdayPlan(party, new Date('2026-12-01')).stats, []);
    assert.throws(() => birthdayPlan({ ...party, stats: 'lots' }));
});

// Untappd check-ins are optional: every no-data path returns null and never throws
{
    const { fetchCheckins } = require('../build');
    const GOOD = { venue: { url: 'https://untappd.com/v/x/1', total: 2558, unique_users: 373, month: 268 } };

    const withFetch = async (impl, fn) => {
        const saved = globalThis.fetch;
        globalThis.fetch = impl;
        try {
            return await fn();
        } finally {
            globalThis.fetch = saved;
        }
    };
    const withEnv = async (value, fn) => {
        const saved = process.env.CHECKIN_DATA;
        if (value === undefined) delete process.env.CHECKIN_DATA;
        else process.env.CHECKIN_DATA = value;
        try {
            return await fn();
        } finally {
            if (saved === undefined) delete process.env.CHECKIN_DATA;
            else process.env.CHECKIN_DATA = saved;
        }
    };
    const json = (status, body) => async () => new Response(JSON.stringify(body), { status });

    test('fetchCheckins: no API_ORIGIN → null', async () => {
        await withEnv(undefined, async () => assert.equal(await fetchCheckins(undefined), null));
    });

    test('fetchCheckins: 404 (nothing fed yet) → null', async () => {
        await withEnv(undefined, () =>
            withFetch(json(404, { error: 'no stats yet' }), async () =>
                assert.equal(await fetchCheckins('https://api.test'), null)
            )
        );
    });

    test('fetchCheckins: 500, network error or bad JSON → null', async () => {
        await withEnv(undefined, async () => {
            await withFetch(json(500, {}), async () => assert.equal(await fetchCheckins('https://api.test'), null));
            await withFetch(
                async () => {
                    throw new TypeError('fetch failed');
                },
                async () => assert.equal(await fetchCheckins('https://api.test'), null)
            );
            await withFetch(
                async () => new Response('<html>', { status: 200 }),
                async () => assert.equal(await fetchCheckins('https://api.test'), null)
            );
        });
    });

    test('fetchCheckins: data without a usable total → null', async () => {
        await withEnv(undefined, async () => {
            for (const body of [{}, { venue: null }, { venue: { total: 0 } }, { venue: { total: '2558' } }]) {
                await withFetch(json(200, body), async () => assert.equal(await fetchCheckins('https://api.test'), null));
            }
        });
        await withEnv('not json', async () => assert.equal(await fetchCheckins(undefined), null));
    });

    test('fetchCheckins: good data from the API or CHECKIN_DATA', async () => {
        await withEnv(undefined, () =>
            withFetch(json(200, GOOD), async () => assert.deepEqual(await fetchCheckins('https://api.test'), GOOD))
        );
        await withEnv(JSON.stringify(GOOD), async () => assert.deepEqual(await fetchCheckins(undefined), GOOD));
    });

    test('fetchCheckins: the store reads /store/checkins and STORE_CHECKIN_DATA', async () => {
        let url;
        await withEnv(JSON.stringify({ venue: { total: 1 } }), () =>
            withFetch(
                async (u) => {
                    url = u;
                    return new Response(JSON.stringify(GOOD), { status: 200 });
                },
                async () => assert.deepEqual(await fetchCheckins('https://api.test', 'store'), GOOD)
            )
        );
        assert.equal(url, 'https://api.test/store/checkins');
        const saved = process.env.STORE_CHECKIN_DATA;
        process.env.STORE_CHECKIN_DATA = JSON.stringify(GOOD);
        try {
            assert.deepEqual(await fetchCheckins(undefined, 'store'), GOOD);
        } finally {
            if (saved === undefined) delete process.env.STORE_CHECKIN_DATA;
            else process.env.STORE_CHECKIN_DATA = saved;
        }
    });
}

test('sitemapLastmod: dates only the pages with a known date', () => {
    const { sitemapLastmod } = require('../build');
    const xml =
        '<urlset>\n  <url>\n    <loc>https://menu.beersheep.rs/</loc>\n    <priority>1.0</priority>\n  </url>\n' +
        '  <url>\n    <loc>https://menu.beersheep.rs/drinks/</loc>\n    <priority>0.6</priority>\n  </url>\n</urlset>\n';
    const out = sitemapLastmod(xml, { 'https://menu.beersheep.rs/': '2026-12-03T10:00:00.000Z', 'https://menu.beersheep.rs/store/': null });
    assert.match(out, /<loc>https:\/\/menu\.beersheep\.rs\/<\/loc>\n    <lastmod>2026-12-03T10:00:00\.000Z<\/lastmod>\n    <priority>/);
    assert.equal(out.match(/<lastmod>/g).length, 1);
    assert.equal(sitemapLastmod(xml, {}), xml);
});

test('markNewOnTap dates new taps and carries old dates over', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const taps = list['Draft Beers'].map(mapApiBeer);
    markNewOnTap(taps, require('./fixtures/previous-taps.json'), now);
    const [jesus, hefe, hell] = taps;
    // Not on tap at the last deploy: new from now, for NEW_ON_TAP_DAYS
    assert.equal(jesus.on_tap_since, now.toISOString());
    assert.equal(jesus.new_until, new Date(now.getTime() + NEW_ON_TAP_DAYS * 86400000).toISOString());
    // On tap from before the feature: unknown, never new
    assert.equal(hefe.on_tap_since, null);
    assert.equal(hefe.new_until, null);
    // Known date, past its week
    assert.equal(hell.on_tap_since, '2026-10-01T10:00:00.000Z');
    assert.equal(hell.new_until, null);

    // Still new a few days later, through the next build's previous list
    const later = new Date('2026-12-06T12:00:00Z');
    const again = markNewOnTap(list['Draft Beers'].map(mapApiBeer), JSON.parse(JSON.stringify(taps)), later);
    assert.equal(again[0].on_tap_since, now.toISOString());
    assert.ok(again[0].new_until);
});

test('markNewOnTap gives no badges without a usable previous list', () => {
    for (const previous of [null, [], 'oops']) {
        const taps = markNewOnTap(list['Draft Beers'].map(mapApiBeer), previous);
        assert.ok(taps.every((b) => b.on_tap_since === null && b.new_until === null));
    }
    // Every tap different at once (more than 3 taps): a lost history, not a new menu
    const many = Array.from({ length: 5 }, (_, i) => mapApiBeer({ beer_name: `B${i}`, untappd_url: `https://untappd.com/b/beer/${i + 1}` }));
    markNewOnTap(many, [{ untappd_url: 'https://untappd.com/b/beer/999' }]);
    assert.ok(many.every((b) => b.new_until === null));
});

test('inlinePattern puts the SVG into --sheep-pattern as a data: URL, once', () => {
    const { inlinePattern } = require('../build');
    const css = ':root {\n  --sheep-pattern: url("/pattern.svg");\n}\n.a { mask: var(--sheep-pattern); }';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg">\n  <use href="#s"/>\n  <path d="M0 0 L5 5" fill="#000"/>\n</svg>\n';
    const out = inlinePattern(css, svg);
    assert.match(out, /--sheep-pattern: url\("data:image\/svg\+xml,%3Csvg xmlns='http:\/\/www\.w3\.org\/2000\/svg'%3E/);
    assert.ok(!out.includes('/pattern.svg'));
    assert.ok(!/url\("data:[^"]*[#<>\n]/.test(out), 'no raw #, <, > or newline in the URL');
    assert.equal(out.match(/data:/g).length, 1);
    assert.throws(() => inlinePattern('.a {}', svg), /no --sheep-pattern/);
});

test('hashedName puts a content hash before the extension', () => {
    const { hashedName } = require('../build');
    const a = hashedName('styles.css', 'body{}');
    assert.match(a, /^styles\.[0-9a-f]{8}\.css$/);
    assert.equal(hashedName('styles.css', 'body{}'), a);
    assert.notEqual(hashedName('styles.css', 'body{color:red}'), a);
});

test('hashOgImages copies link previews to hashed names and keeps the plain ones', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { hashOgImages } = require('../build');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'og-'));
    try {
        for (const name of ['birthday-og.png', 'og-store-sr.png', 'logo.png']) fs.writeFileSync(path.join(dir, name), name);
        const ogHref = hashOgImages(dir);
        assert.match(ogHref('birthday-og.png'), /^\/birthday-og\.[0-9a-f]{8}\.png$/);
        assert.match(ogHref('og-store-sr.png'), /^\/og-store-sr\.[0-9a-f]{8}\.png$/);
        assert.equal(fs.readFileSync(path.join(dir, ogHref('birthday-og.png')), 'utf8'), 'birthday-og.png');
        assert.ok(fs.existsSync(path.join(dir, 'birthday-og.png')));
        assert.equal(ogHref('logo.png'), '/logo.png');
        assert.equal(fs.readdirSync(dir).length, 5);
    } finally {
        fs.rmSync(dir, { recursive: true });
    }
});

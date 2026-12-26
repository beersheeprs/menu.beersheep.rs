# AGENTS.md — menu.beersheep.rs

## Project overview

Static site builder for the **Beersheep Garden** beer and drinks menus and the **Beersheep Beer Store** menu (launched 2026-11-28). Fetches beer data from the Cloudflare Worker API, renders it into responsive HTML pages via EJS templates, and deploys to GitHub Pages.

## Architecture

```
API_ORIGIN/list  ─── fetch beer data (sectioned JSON)
        │
        ▼
    build.js ─── mapApiBeer() → flat beer objects for templates
        │            └─ src/ld-json.js → structured data (Schema.org)
        ▼
    EJS templates:
        src/index.ejs      → dist/index.html     (draft taps)
        src/bottles.ejs    → dist/bottles/index.html  (bottles & cans, URL /bottles/; dist/bottles.html redirects there)
        src/store.ejs      → dist/store/index.html    (Beer Store, URL /store/, from API_ORIGIN/store/list; in the sitemap while STORE_PUBLIC=true)
        src/drinks.ejs     → dist/drinks/index.html   (garden tea, coffee, soft drinks, spirits; from src/data/drinks.json, not the API)
        src/birthday.ejs   → dist/bday/index.html     (garden birthday party, URL /bday/, from src/data/birthday.json; only while one is set; dist/birthday/ redirects there)
        src/recap.ejs      → dist/bday/recap/index.html ("our year in beer" stories, from src/data/recap.json; only for that birthday)
        src/numbers.ejs    → dist/numbers/index.html  ("Garden in numbers", from src/data/numbers.json) and
                                                    dist/store/numbers/index.html (the store's, from store-numbers.json)
        src/404.ejs        → dist/404.html        (custom error page, default locale only)
        src/beta.ejs       → dist/beta/index.html (design previews index; themes at /beta/<slug>/)
        (index/bottles/store/drinks rendered once per locale: en → dist/, sr → dist/sr/)
        src/partials/*     (shared snippets, head, nav, footer…)
        │
        ├─ dist/           (static assets: CSS, images, favicons)
        └─ dist/api/v1/    (taps.json, fridge.json, store.json — mapped beer data, volumes in ml;
                            meta.json — per file: last feed time from the Worker's Last-Modified + beer count)
        │
        ▼
    GitHub Pages (via workflow_dispatch in deploy.yml)
```

## Tech stack

- **Node.js 26** (`.nvmrc`)
- **Type checking without TypeScript files:** `build.js` and `src/*.js` start with `// @ts-check` and use JSDoc types; the shared shapes (API rows, `Beer`, the `src/data/*.json` files, the birthday plan…) are `@typedef`s in `src/types.js`, used as `import('./src/types').Beer`. `npm run typecheck` (`tsc -p jsconfig.json`: strict, `noEmit`) runs in CI. Nothing is compiled. EJS templates aren't checked. A new function gets `@param`/`@returns`; a change to a data shape goes into `src/types.js`
- **EJS** templating
- **html-minifier-terser** for production HTML minification
- **GitHub Actions** deploys to GitHub Pages on `workflow_dispatch`
- **Google Analytics + Cloudflare Web Analytics** (production only, `src/partials/gtag.ejs` and `cftag.ejs`; every page but `/beta/` and the redirect pages). Redirects (`writeRedirect()`, the first-visit `/bday/` → recap) run `keepReferrerJs(to)` first: the visitor's outside referrer goes to `sessionStorage` `ga-ref` and the Google tag on `to` sends it as `page_referrer` (`ignore_referrer` for a direct visit), and the redirecting page sends no page view. Cloudflare's beacon can't be given a referrer, so it still sees ours after a redirect
- **Font Awesome 7** icons, inlined at build time as an SVG sprite (`src/icons.js`, from the `@fortawesome/*-svg-icons` packages; templates call `icon(name)`)
- **`src/ld-json.js`** generates Schema.org `BarOrPub` + `Menu` structured data for the garden pages, and `LiquorStore` + `OfferCatalog` (no opening hours) for the store page (the drinks page: `BarOrPub` + a drinks `Menu`)

## Beer data schema (mapped from API)

```json
{
  "tap_num": 1,
  "name": "Beer Name",
  "style": "IPA",
  "abv": 5.5,
  "ibu": 161,
  "rating": 3.61,
  "description": "Tasting notes...",
  "image_url": "https://labels.untappd.com/...",
  "image_hd_url": "https://assets.untappd.com/site/beer_logos_hd/...",
  "prices": [{ "volume_ml": 330, "price": 540 }, { "volume_ml": 500, "price": 600 }],
  "brewery": "Brewery Name",
  "country": "Serbia",
  "serving_style": "draft",
  "on_tap": false,
  "untappd_url": "https://untappd.com/b/beer/123456"
}
```

`serving_style`: `"draft"` | `"can"` | `"bottle"` — drives the icon in `snippet.ejs`.  
`on_tap`: when `true` on a bottles/cans entry, renders an "also on tap" badge ("also on tap in Garden" on the store page).  
`prices`: the API's `{ "0.33L": 540 }` is mapped in `mapApiBeer()` to `[{ volume_ml, price }]` (milliliters via `parseVolumeMl()`; accepts `L`/`cl`/`ml`, `,` or `.`; unreadable volumes are dropped with a warning). Templates render `volume_ml / 1000` + `L`.  
`sizes` (store only): `[{ volume_ml, style }]` (API: `[{ size: "0.5L", style }]`) — the store lists volumes, not prices; each volume keeps its own container icon.  
`style_group` (store and bottles): filter-chip group from the style prefix (`STYLE_GROUPS` in `build.js`).  
`abv`: may be null — Untappd menus print "N/A ABV" for both 0% and unknown ABV, so the two can't be told apart. A missing ABV on a `Non-Alcoholic` style shows a "Non-alcoholic" badge (never a made-up 0.0%); any other style shows no ABV badge.  
`on_tap_since` / `new_until` (taps only): see "New on tap" below.  

## Image handling

Priority order in `src/partials/snippet.ejs`:
1. **HD label** (`image_hd_url`): Untappd HD image. Container gets `.has-hd` class (200px, `object-fit: contain`).
2. **Preview fallback** (`image_url`): Untappd preview. 100px container, `object-fit: cover`.

**Thumbnails** (`src/thumbnails.js`): the build downloads the label used by 1/2, shrinks it to a 400px WebP (sharp, q75) and serves it as `/thumbs/<sha1-of-url>.webp` (`image_thumb`). A label that fails to download keeps its remote URL; the build never fails on images. Thumbnails are cached in `.cache/thumbnails/` (gitignored), kept between CI runs by `actions/cache` in `deploy.yml`, so only new labels are fetched; cached files unused for 30 days are pruned.
3. **Placeholder**: Beer icon (`.placeholder`) when no image source exists.

**Untappd link**: The image (any source) is wrapped in `<a href="untappd_url">` when the URL is present.

## Price rendering

- Prices sorted **small-to-large** by `volume_ml`, and only entries with `price > 0` — both done in `mapPrices()` (`build.js`), so the templates, JSON-LD and the `dist/api/v1/` mirror all get the same list.
- If no valid prices remain, shows "Please ask the bartender for price details" — except on the store page, which shows the volumes (`sizes`) instead.
- The drinks page has its own price list (`src/partials/drinks-list.ejs`), see below.
- Old `price_small`/`price_big` fallback removed — all beers use `prices`.

## Beer Store page (`store.ejs`)

- **Data:** `build.js` fetches `API_ORIGIN/store/list` (`[{ section, beers }]`, sections are countries in Untappd order). It's fetched from the API even when `BEER_DATA` is given; only `STORE_DATA` (same JSON, used by CI) replaces it.
- **Isolated:** any store fetch or render failure logs a warning and skips the store page; the garden pages still build and deploy. Store rows are validated leniently (no name → skipped; no ABV → no badge).
- **Public:** `/store/` is always a real page, indexable like the other pages of its locale. `STORE_PUBLIC` (repo variable, passed by `deploy.yml`) only controls the sitemap: `STORE_PUBLIC=true` (set since the 2026-11-28 launch) adds the store URL to `dist/sitemap.xml` at build; unset or anything else leaves it out. It applies at build time, so a change needs a deploy. The garden footers link to the store whenever its page is built.
- **No tabs between venues:** the store is a separate venue, so its page has no On Tap / Bottles & Cans tabs and the garden nav has no store tab. The venues link to each other in the footer only.
- **Design:** country sections with the jump-to-section nav; search (name/brewery/style, accent-insensitive) and style-group chips (`partials/beer-filter.ejs` + `beer-filter-script.ejs`, shared with the bottles page; strings in `filter.*`), both client-side, shown by the script (without JS everything is listed); footer and ld-json use the store's venue (`VENUES` in `build.js`: name + address key).
- "Beer Store" is a name — never translated in any locale.

## New on tap (taps page)

- A tap gets a "New on tap" badge (`snippet.newOnTap`, `.new-badge`) for `NEW_ON_TAP_DAYS` (7) after it first appears.
- The API has no such date, so the live site is the memory: each build reads the last deploy's `https://menu.beersheep.rs/api/v1/taps.json` (`fetchPreviousTaps()`) and `markNewOnTap()` carries each beer's `on_tap_since` over (matched by Untappd ID, else name + brewery); a beer not there gets the build time. `PREVIOUS_TAPS` (same JSON) replaces the fetch (CI: `test/fixtures/previous-taps.json`).
- No usable previous list (fetch failed, empty) or every tap different at once (more than 3 taps) → `on_tap_since: null` for all and no badges, with a `New on tap: …` warning (CI fails on it). `null` = unknown, never new (all taps from before the feature).
- `new_until` is checked at build and again in the browser (inline script in `index.ejs`), since a page can be older than the badge.
- A beer that goes off and comes back later is new again.

## Drinks page (`drinks.ejs`)

- **Data:** `src/data/drinks.json`, edited by hand from the printed garden "Piće menu" (no API, no images). `mapDrinkSections()` in `build.js` maps it per locale.
- **Shape:** `sections: [{ id, serving?, items?, groups? }]`. `serving` (`"5cl"`, `"2.5cl"`) prints a "5 cl serving" line under the section title; `groups` (`[{ id, items }]`, used for the whisky regions) render as sub-headings. Items are `{ name, note?, prices: [{ volume?, price }] }`; `volume` (`"0.25L"`) is a bottle size, a price without one is per serving. Prices in RSD, sorted small-to-large by volume, `price > 0` only.
- **Titles:** section and group titles come from i18n (`drinks.sections.<id>`, `drinks.groups.<id>`), so a new section or group needs a key in every locale. The Serbian whisky groups are copied verbatim from the printed menu (Latin script).
- **Localized items:** `name_<code>` / `note_<code>` override the English. A present `note_<code>` wins even when empty: `note_sr: ""` hides the note on `/sr/` (the rakija notes only repeat the fruit already in the name).
- **Structured data:** `ld-json.js` (`pageType` `'drinks'`) adds the garden `BarOrPub` with a drinks `Menu`: one `MenuSection` per section, whisky groups as nested `MenuSection`s. A price with a `volume` or a section `serving` is a `UnitPriceSpecification` for that quantity (liters); tea and coffee get a plain `price`. Item `@id`s are `#drinks-<section>-<n>` (positions, since `/sr/` names can be Cyrillic).
- **Link preview:** `src/assets/og-drinks.png` / `og-drinks-sr.png` (the store: `og-store*.png`), from `design/og/make.py` (SVG, reusing the birthday helpers) exported to PNG in VectorCraft. No counts or prices in them, so they don't go stale.
- **Isolated:** an unreadable/invalid `drinks.json` or a render failure logs `Drinks: …` and skips the page (and its nav tab); the other pages still build. CI fails on any `Drinks:` warning and checks `drinks/index.html` + `sr/drinks/index.html`.
- **Public:** indexable like the other pages of its locale, listed in `src/assets/sitemap.xml`. The garden nav shows a third tab (`nav.drinks`) whenever the page is built (`hasDrinks`); the store page has no drinks tab; beta themes render it too, with their tab.

## Garden birthday (`/bday/` + banner)

- **Data:** `src/data/birthday.json`: `{ date: "YYYY-MM-DD", start: "HH:MM", end: "HH:MM" | null, age, announceDays, music: "Name" | null, music_<code>?, stats: [{ value, label, label_<code>? }], program: [{ time, text, text_<code>? }] }`, Belgrade time. `date: null` = off (the default): no page, no banner. `BIRTHDAY_DATA` (same JSON) replaces the file (CI uses `test/fixtures/birthday.json`; local previews).
- **Timeline** (`birthdayPlan()` in `build.js`): the page is built as soon as `date` is set (noindex, out of the sitemap, unlinked) until 7 days after the party. From midnight `announceDays` before the party (`announced`) it's indexed, added to `dist/sitemap.xml` (default locale), and the banner shows; the banner ends at `end` (an `end` before `start` is after midnight; no `end` → 04:00 next morning). Times are checked at build *and* in the browser (`partials/birthday-script.ejs`), since pages can be days old; `?bday=preview` always shows the banner.
- **Banner** (`partials/birthday-banner.ejs`, included by `header.ejs`): garden menus only (taps, bottles, drinks, also in beta themes) — not the store or 404. Countdown ("In 3 days" / "Tomorrow!" / "Today!") is in Belgrade calendar days, plural forms from `birthday.countdown.days.<category>`.
- **Music:** `music` adds a third "Music" card (When / Where / Music: "DJ set from {start}"), a "Music by …" line on the banner and a schema.org `performer`.
- **Stats:** optional "The year in numbers" tiles under the hero (`value` is free text: "120+", "4 000 L"); hidden when `stats` is empty, entries without a value or label are skipped. Recount `beers`/`breweries`/`countries`/`styles` with the `birthday-stats` skill (`.claude/skills/birthday-stats/`: one read-only dump of bsh-scrapper, ask the user first); entries without a `key` are kept as they are.
- **Page:** a faint pattern of small BeerSheep sheep at random sizes and angles behind the whole page (`src/assets/pattern.svg`, a seamless 960px tile of 26 evenly spread sheep at any angle from `design/birthday/make_pattern.py`, as a fixed CSS mask in `--c-ink` at 6% opacity on `body.sheep-bg::before`, so it follows light/dark; the same background as every other page, see "Light / dark"), hero (age badge, bunting, confetti), stats, when/where(/music), a Program section only when `program` has items ("coming soon" when there's neither music nor program), Google Calendar link (Android, in-app browsers) + `.ics` file (`/bday/beersheep-garden-birthday.ics`, per locale; Apple/Outlook; no `download` attribute — iOS would save it to Files); a tap on either sends the GA event `add_to_calendar` (`method`: `google` | `ics`), schema.org `Event` in `ld-json.js`. Strings in `birthday.*` take `{age}`, `{ordinal}` (`birthday.ordinal.<ordinal category>`), `{date}`, `{start}`, `{end}`, `{music}`.
- **Pictures:** `design/birthday/` — link preview (`og-*`, 1200×630), Instagram post (`post-*`, 1080×1350) and story (`story-*`, 1080×1920; the band at y 1470–1650 is left empty for the countdown sticker), EN + SR. `make.py` writes the SVG layouts (logo paths from `beersheep-logo.svg`, Rockwell + Avenir Next, the site's dark palette with green accents and the logo's amber); all six get the page's sheep pattern (`src/assets/pattern.svg`, cream at 7%) behind them. They're opened in VectorCraft and exported to PNG there; the `.vectorcraft` working files are gitignored (2–12 MB each: VectorCraft expands the pattern's reused sheep), the `.svg` is the source. `og-en.png` / `og-sr.png` are copied to `src/assets/birthday-og.png` / `birthday-og-sr.png`, the `og:image` of `/bday/` and `/sr/bday/` and the Event's `image`; change the date or text in `make.py`, then re-export and copy.
- **Isolated:** a bad config or render failure logs `Birthday: …` and skips page and banner; CI fails on it.
- **Recap** (`/bday/recap/`, `src/recap.ejs` + `partials/recap-script.ejs`): full-screen tap-through "Our year in beer" cards in both locales, linked from `/bday/` (`hasRecap`: only once the recap was written, so it's rendered first); a visitor's first `/bday/` visit of each birthday goes to the recap first (`location.replace`, `localStorage` `bday-recap` = the birthday's `date`, set by both pages; skipped for crawlers and without storage), indexed from `announced`, not in the sitemap. Data: `src/data/recap.json` (recounted by the `birthday-stats` skill from a D1 dump made on `counted`; don't edit the numbers by hand). Built only while its `date` equals the birthday's, so an old recap never shows next year. The numbers card is `stats` from `birthday.json`; check-ins are live; "Old friends" lists only `oldFriends` on the garden menu at build time (matched by Untappd ID). A story header (sheep avatar `src/assets/birthday-avatar.png`, rendered from `design/birthday/sheep-mask.svg`, + "Beersheep Garden") sits under the progress bars. Cards have fixed colours and the birthday page's sheep pattern (`pattern.svg` as a mask in the card's text colour, 18%; another part of it on each card, by `nth-of-type`). The progress bar's CSS animation is the auto-advance timer (none with reduced motion); Cards follow the finger and slide (Web Animations); with reduced motion only swipes move, taps/keys/buttons switch at once; without JS the cards are stacked. A bad file or render failure logs `Recap: …` and skips only the recap (CI fails on it); `RECAP_DATA` replaces the file (CI: `test/fixtures/recap.json`). Ratings are Untappd's global ones. Fine detail before October 2026 isn't in the data, so no "most popular", "longest on tap" or monthly cards.
- **After the party:** copy `birthday.json` and `recap.json` to `design/birthday/<year>/` (the archive; not read by the build), then set `date` back to `null` (the page also stops building by itself a week later). While it's off, `/bday/` and `/birthday/` (both locales) redirect to the taps page and their `/recap/` to `/numbers/`, since the links live on in posts and calendars.
- **Preview an archived birthday** (dates moved to the future, since a past one isn't built): `BIRTHDAY_DATA="$(sed 's/2026-12-25/2099-12-25/' design/birthday/2026/birthday.json)" RECAP_DATA="$(sed 's/"date": "2026-12-25"/"date": "2099-12-25"/' design/birthday/2026/recap.json)" npm run serve`, then open `/bday/`.

## Garden in numbers (`/numbers/`)

- Totals, top countries / breweries / styles and record beers since the garden opened (`src/numbers.ejs`, strings `numbers.*`), all year, both locales. Linked only from the garden pages' footer (`hasNumbers`; not the store or beta themes): no tab, nothing on the beer cards.
- **Data:** `src/data/numbers.json`, recounted by the `birthday-stats` skill (`--write`); don't edit the numbers by hand. The page shows the `counted` date.
- In `dist/sitemap.xml` (`lastmod` = `counted`). Link preview `og-numbers[-sr].png` from `design/og/make.py`, without numbers.
- **Beer Store:** `/store/numbers/` (page type `storeNumbers`, strings `storeNumbers.*` + the shared `numbers.*`) is the same template with the store's venue, check-ins and `src/data/store-numbers.json`: the store is six years old but its history here starts 2026-10-07, so the copy says "lately": no start date, and never "since we opened" or all-time claims. Linked only from the store page's footer, no garden tabs, in the sitemap while `STORE_PUBLIC=true`, not built without the store page. Link preview `og-storenumbers[-sr].png`.
- **Isolated:** a bad file or render failure logs `Numbers: …` and skips the page (and its links); CI fails on it.

## Untappd check-ins (garden and store footers)

- **Data:** each venue's public Untappd "Venue Stats" (Total, Unique, Monthly = last 4 weeks). No Untappd API key exists: menu-feeder reads them from the venue pages it already scrapes and POSTs them to the Worker's `/checkins` on every run (menu changed or not); `fetchCheckins(apiOrigin, venue)` in `build.js` reads `API_ORIGIN/checkins` (garden) / `API_ORIGIN/store/checkins` (store) → `{ updated_at, venue: { url, total, unique_users, month } }` (`checkinVenue` in templates: the page's own venue). `CHECKIN_DATA` / `STORE_CHECKIN_DATA` (same JSON) replace them (CI: `test/fixtures/checkins.json`, `store-checkins.json`).
- **Shown:** a block just above the footer (`footer.ejs`, `.checkins`): "{venue} on Untappd" and three big green numbers. Garden pages (taps, bottles, drinks, 404) with the garden's, the store page with the store's; beta themes too; not `/bday/` (it has its own "year in numbers"); no buttons or links. Numbers only change on the next deploy; the feeder dispatches a silent deploy whenever they differ from the Worker's previous ones, even with an unchanged menu.
- **Optional:** a 404 (before the first feed) or any error logs `Check-ins: …` (`Check-ins (store): …`) and the footer just leaves the line out. CI fails on that warning.
- Untappd doesn't expose per-beer check-ins at a venue, and logged out shows only the last 5 check-ins, so there are no per-beer counts. Untappd pages can't be iframed (`X-Frame-Options: SAMEORIGIN`).
- Serbian: "чекинови" (not "чекирања").

## Beta design previews (`/beta/`)

- `BETA_THEMES` in `build.js` lists the themes; each renders the English On Tap / Bottles & Cans / Store / Drinks pages (with check-ins and "New on tap"), and while a birthday is set its `/bday/` page and banner (no recap link: the recap's cards keep their fixed colours; no `/birthday/` redirect). No sheep background: each theme has its own into `dist/beta/<slug>/` from the same data, with `src/styles/beta/<slug>.css` (overrides loaded after `styles.css`) and its Google Fonts (added in `head.ejs` when `theme` is set).
- `src/beta.ejs` → `dist/beta/index.html` links them all.
- Never indexed: `noindex, nofollow` on every beta page, `Disallow: /beta/` in `robots.txt`, no sitemap entries, no links from public pages.
- Templates get `theme` (`null` outside beta).
- `fonts: null` skips Google Fonts. Beta themes get no light/dark switcher: they build on the dark colours.

## Deployment

Triggered by `workflow_dispatch` (usually from the scraper after `/feed`).

The deploy workflow (`deploy.yml`):
1. Accepts optional `BEER_DATA` JSON input; falls back to fetching `API_ORIGIN/list` (repository variable) when not provided
2. Builds with `NODE_ENV=production`
3. Deploys to GitHub Pages, after waiting until the artifact service `deploy-pages` reads lists the upload 3 times in a row (`.github/scripts/wait-for-artifact.js` in `actions/github-script`; the REST API isn't enough: actions/deploy-pages#451)
4. Sends Telegram notification (suppressed when `inputs.notify: false` — silent deploys from silent scrapes)

## CI

`ci.yml` runs on every pull request and push to `main`: `npm test`, `npm run typecheck`, then a production build from `test/fixtures/list.json` (`BEER_DATA`) and `test/fixtures/store.json` (`STORE_DATA`), failing if the store or drinks page is skipped or any page is missing. The drinks page is built from the real `src/data/drinks.json` (no fixture). The fixtures are trimmed real API rows covering the template branches (on-tap badge, missing prices, non-alcoholic without ABV, several sizes, a nameless store row); keep them in sync when the API shape changes.

## Commands

```bash
npm test         # Unit tests (node:test, test/*.test.js)
npm run typecheck # JSDoc type check (tsc, no output files)
npm run build    # Build dist/
npm run serve    # Build + serve at localhost:8000
npm run clean    # Remove dist/
```

Local dev: `API_ORIGIN=https://beersheep.whyshouldi.workers.dev npm run serve`  
Offline: `BEER_DATA="$(cat test/fixtures/list.json)" STORE_DATA="$(cat test/fixtures/store.json)" npm run serve`

## i18n

- UI strings live in `src/i18n/<code>.json` (`en`, `sr` = Serbian Cyrillic). Locales are listed in `LOCALES` in `build.js`; the default (`en`) renders to `dist/`, others to `dist/<prefix>/`.
- Templates get `t(key, vars)` (dot-path lookup, `{var}` interpolation, falls back to `en` then to the key), plus `lang`, `base` (`''` or `/sr`), `pagePath` and `locales`.
- Internal links must use `<%= base %>/…`; asset links must be absolute (`/styles.css`) so they resolve under `/sr/`.
- `head.ejs` emits `hreflang` alternates + `x-default` for public locales; `nav.ejs` renders the EN / СР switcher (hidden via `.lang-switch { display: none }`); `ld-json.js` takes `(data, pageType, t, base, localize)`.
- `public: false` on a locale (currently `sr`) renders its pages with `noindex` and leaves them out of `hreflang`; they are also kept out of `sitemap.xml`. To launch: set `public: true`, add the URLs to the sitemap, and show the switcher.
- Beer names, styles and section names from the API are **not** translated.
- Beer descriptions use `description_<code>` from the API (e.g. `description_sr`, maintained manually in D1) via `localize.description()`, falling back to English; country names via the `countries` map in the locale file.
- Adding a language: create `src/i18n/<code>.json` and add it to `LOCALES` (start with `public: false`).

## Light / dark

- Colours are CSS variables (`--c-*`) at the top of `styles.css`: `:root` is the original dark palette, `:root[data-theme="light"]` the light one. Use the variables for any new colour (print styles keep fixed colours).
- `COLOR_SCHEME` in `build.js`: `default` (`'light'` | `'dark'` | `'system'`) is what a first visit gets; `light`/`dark` are the `theme-color` of each.
- **Sheep background:** every page but the beta themes, `/beta/` and the recap has `class="sheep-bg"` on `<body>`: a faint sheep pattern (`src/assets/pattern.svg`, from `design/birthday/make_pattern.py`) as a fixed CSS mask in `--c-ink` at 6% (`.sheep-bg::before`), so it follows light/dark; hidden in print. Cards and panels keep solid backgrounds on top.
- `head.ejs` sets `data-theme` on `<html>` before first paint (saved choice in `localStorage` `color-scheme` → default → device setting for `'system'`); the round button in `header.ejs` (sun/moon line icons, label `nav.darkMode`) switches and saves it.

## CSS breakpoints

- Desktop: default
- 1024px: two beer cards a row (below: one, at most 720px wide; two cards between 769 and 1023px left too little room beside a 200px label)
- 769px: larger images (120px), HD gets 200px (and placeholders, which get the HD size everywhere)
- 768px: 100px images, HD gets 170px
- 480px: compact layout (garden tabs tighten so the three stay on one line; drinks list goes to one column)
- 360px: minimum width
- Print: small images, no backgrounds

## Partials

| File | Purpose |
|---|---|
| `head.ejs` | `<meta>` tags, OG/Twitter cards (own `og:image` for store, drinks and birthday pages, per locale), favicons, canonical URL |
| `header.ejs` | `<h1>` + page nav + light/dark switcher |
| `nav.ejs` | "On Tap" / "Bottles & Cans" / "Drinks" tab links on the garden pages (Drinks when `hasDrinks`); the store page has no tabs |
| `beer-filter.ejs` / `beer-filter-script.ejs` | Search + style chips on the store and bottles pages (cards with `style_group` carry `data-search` / `data-group`) |
| `section-nav.ejs` | Jump-to-section links (bottles, store and drinks pages; label is `section.title` when set, else `section.name`; anchors always from `section.name`) |
| `drinks-list.ejs` | Text-only drinks price list (name, note, prices) used by `drinks.ejs` |
| `birthday-banner.ejs` / `birthday-script.ejs` | Garden birthday banner and its countdown/visibility script (also used by `birthday.ejs`) |
| `recap-script.ejs` | Stories behaviour of `/bday/recap/` (tap, hold, swipe, swipe down to close, keys, auto-advance) |
| `snippet.ejs` | Single beer card (image, name, style, ABV, prices, rating) |
| `ld-json.ejs` | Inlines the `<script type="application/ld+json">` block |
| `scroll-top.ejs` | Fixed scroll-to-top button + CSS scroll-progress ring |
| `footer.ejs` | Untappd check-ins block above the footer on garden and store pages (`checkinVenue`); venue name, address and Instagram from `venue` (garden: @beersheepgarden, store: @beersheep_), "Also visit" link to `otherVenue` (store → garden; garden → store whenever the store page is built), Telegram/Facebook links (rendered via `include()`, so `t()` works) |
| `gtag.ejs` | Google Analytics snippet (injected only in production) |
| `cftag.ejs` | Cloudflare Web Analytics beacon (injected only in production) |

## Conventions

- Templates use EJS `<% ... %>` syntax; partials shared via `include()` with `filename` set so EJS resolves relative paths
- CSS is a single `src/styles/styles.css` file, copied to `dist/` at build time; on the way, `inlinePattern()` puts `src/assets/pattern.svg` into its `--sheep-pattern` variable as a `data:` URL (as a separate file the pattern appeared a frame or two after the page, even from cache or with a preload). Use `var(--sheep-pattern)` for any new use of the pattern. Pages link it by a content-hashed name, `/styles.<sha256:8>.css` (`hashedName()`, templates get `stylesHref`): GitHub Pages serves everything with `max-age=600`, so a fixed name could pair new HTML with an old cached stylesheet. `/styles.css` is still written for pages cached from before. A new page's stylesheet link uses `<%= stylesHref %>`
- Link previews (`og-*.png`, `birthday-og*.png`) are linked by content-hashed names too (`hashOgImages()`, templates and `ld-json.js` get `ogHref(name)`): Telegram, Facebook etc. cache a picture by its URL. The plain names are still written for old links. A page's own cached preview still needs a refresh after a change (Telegram: send the link to `@WebpageBot`)
- `dist/sitemap.xml` = `src/assets/sitemap.xml` + the store, `/numbers/` and `/bday/` entries added at build; `sitemapLastmod()` then dates `/` and `/bottles/` (the garden feed's `Last-Modified`, or the build time when `BEER_DATA` is given) and `/store/` (the store feed's). Drinks and `/bday/` are edited by hand and get no `lastmod`
- Page titles and descriptions (`<page>.title` / `.desc` in the locale files) name the place (Vračar, Belgrade) for local search
- Production build injects analytics tags and minifies HTML (with `html-minifier-terser`)
- Local `.env` is loaded in non-production with Node's built-in `process.loadEnvFile()` (shell variables win)

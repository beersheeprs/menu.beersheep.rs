// @ts-check
// Shared JSDoc types for the build (checked by `npm run typecheck`, nothing runs here).
// Use them with `/** @typedef {import('./src/types').Beer} Beer */` (paths relative to the file).

// ─── Worker API (API_ORIGIN/list, /store/list, /checkins) ───────────────────────────────

/**
 * One beer row as the Worker sends it (garden /list sections and /store/list).
 * @typedef {object} ApiBeer
 * @property {number | null} [tap_number]
 * @property {string} beer_name
 * @property {string | null} [beer_style]
 * @property {number | string | null} [beer_rating] A string from some older rows
 * @property {string | null} [beer_image] Untappd preview label
 * @property {string | null} [image_hd_url] Untappd HD label
 * @property {string | null} [brewery]
 * @property {string | null} [country]
 * @property {number | null} [abv] null for both 0% and unknown ("N/A ABV")
 * @property {number | null} [ibu]
 * @property {string | null} [description]
 * @property {string | null} [description_sr] Kept by hand in D1
 * @property {Record<string, number> | null} [prices] `{ "0.33L": 470 }`
 * @property {ServingStyle} [serving_style]
 * @property {boolean} [on_tap] Bottles/store rows: also on tap in the garden
 * @property {string | null} [untappd_url]
 * @property {{ size: string, style: ServingStyle }[]} [sizes] Store only
 */

/** @typedef {'draft' | 'can' | 'bottle'} ServingStyle */

/**
 * API_ORIGIN/list: section name ("Draft Beers", "America", …) → its beers.
 * @typedef {Record<string, ApiBeer[]>} ApiList
 */

/**
 * API_ORIGIN/store/list
 * @typedef {{ section: string, beers?: ApiBeer[] }[]} ApiStoreList
 */

/**
 * API_ORIGIN/checkins and /store/checkins: a venue's Untappd "Venue Stats".
 * @typedef {object} Checkins
 * @property {string} [updated_at]
 * @property {CheckinVenue} venue
 */

/**
 * @typedef {object} CheckinVenue
 * @property {string} url
 * @property {number} total
 * @property {number} unique_users
 * @property {number} month Untappd's "Monthly" (last 4 weeks)
 */

// ─── Mapped data (templates, ld-json, dist/api/v1/) ────────────────────────────────────

/** @typedef {{ volume_ml: number, price: number }} Price */
/** @typedef {{ volume_ml: number, style: ServingStyle }} Size */

/**
 * A beer as templates see it (mapApiBeer), also the rows of dist/api/v1/*.json.
 * @typedef {object} Beer
 * @property {number | null | undefined} tap_num
 * @property {string} name
 * @property {string | null | undefined} style
 * @property {number | null} rating
 * @property {string | null | undefined} image_url
 * @property {string | null | undefined} image_hd_url
 * @property {string} [image_thumb] Site path of the WebP thumbnail (src/thumbnails.js)
 * @property {string | null | undefined} brewery
 * @property {string | null | undefined} country
 * @property {number | null | undefined} abv
 * @property {number | null | undefined} ibu
 * @property {string | null | undefined} description
 * @property {string | null | undefined} description_sr
 * @property {Price[]} prices Priced entries only, small to large
 * @property {ServingStyle | undefined} serving_style
 * @property {boolean | undefined} on_tap
 * @property {string | null | undefined} untappd_url
 * @property {Size[] | undefined} sizes Store only
 * @property {boolean} non_alcoholic
 * @property {string} [style_group] Bottles and store: filter-chip group (STYLE_GROUPS)
 * @property {string | null} [on_tap_since] Taps only: ISO, null = unknown
 * @property {string | null} [new_until] Taps only: ISO while the "New on tap" badge shows
 */

/** @typedef {{ name: string, beers: Beer[] }} BeerSection */

// ─── i18n ─────────────────────────────────────────────────────────────────────────────

/**
 * Translation helper (makeT): dot-path key, `{var}` interpolation.
 * @typedef {(key: string, vars?: Record<string, string | number>) => string} T
 */

/**
 * Locale-aware view of a beer's fields (makeLocalize).
 * @typedef {object} Localize
 * @property {(name: string | null | undefined) => string | null | undefined} country
 * @property {(beer: Pick<Beer, 'description'> & Record<string, any>) => string} description
 */

// ─── Hand-kept files (src/data/*.json) ──────────────────────────────────────────────────

/**
 * src/data/drinks.json. Items and groups also take `name_<code>` / `note_<code>`.
 * @typedef {{ sections: DrinksFileSection[] }} DrinksFile
 * @typedef {{ id: string, serving?: string, items?: DrinksFileItem[], groups?: { id: string, items?: DrinksFileItem[] }[] }} DrinksFileSection
 * @typedef {{ name: string, note?: string, prices?: { volume?: string, price: number }[] } & Record<string, any>} DrinksFileItem
 */

/**
 * A drinks section for one locale (mapDrinkSections).
 * @typedef {object} DrinkSection
 * @property {string} name The section id (anchors)
 * @property {string} title
 * @property {number | null} serving_ml
 * @property {DrinkItem[]} items
 * @property {{ title: string, items: DrinkItem[] }[]} groups
 */

/** @typedef {{ name: string, note?: string, prices: { volume_ml: number | null, price: number }[] }} DrinkItem */

/**
 * src/data/birthday.json (Belgrade times). `music_<code>`, `label_<code>`, `text_<code>` localize.
 * @typedef {object} BirthdayFile
 * @property {string | null} date "YYYY-MM-DD"; null = off
 * @property {string} start "HH:MM"
 * @property {string | null} [end] "HH:MM"; before `start` = after midnight
 * @property {number} age
 * @property {number} [announceDays]
 * @property {string | null} [music]
 * @property {BirthdayStat[]} [stats]
 * @property {BirthdayProgramItem[]} [program]
 */

/** @typedef {{ value: string | number, label: string, key?: string } & Record<string, any>} BirthdayStat */
/** @typedef {{ time?: string, text: string } & Record<string, any>} BirthdayProgramItem */

/**
 * birthdayPlan(): the birthday at build time.
 * @typedef {object} BirthdayPlan
 * @property {string} date
 * @property {string} start
 * @property {string | null} end
 * @property {number} age
 * @property {string} startIso
 * @property {string | null} endIso
 * @property {string} fromIso Banner and indexing start
 * @property {string} untilIso Banner ends
 * @property {boolean} announced
 * @property {boolean} bannerShown
 * @property {boolean} past
 * @property {BirthdayProgramItem[]} program
 * @property {string | null} music
 * @property {Record<string, string>} musicLocalized `music_<code>` → name
 * @property {BirthdayStat[]} stats
 */

/**
 * localizeBirthday(): the plan for one locale's templates.
 * @typedef {Omit<BirthdayPlan, 'stats' | 'program'> & {
 *   vars: Record<string, string | number>,
 *   years: string,
 *   stats: { value: string, label: string }[],
 *   program: { time: string, text: string }[],
 *   countdown: { today: string, tomorrow: string, past: string, days: Record<string, string> },
 *   googleCalendarUrl?: string,
 * }} LocalizedBirthday
 */

/**
 * src/data/recap.json (from the birthday-stats skill).
 * @typedef {object} Recap
 * @property {string} date The birthday it was counted for
 * @property {string} counted "YYYY-MM-DD"
 * @property {RecapBeer[]} oldFriends
 * @property {RecapCount[]} countries
 * @property {RecapCount[]} breweries
 * @property {RecapCount[]} styles
 * @property {RecapBeer[]} topRated
 * @property {RecapBeer[]} strongest
 */

/**
 * src/data/numbers.json (/numbers/) and store-numbers.json (/store/numbers/): the "in numbers" pages.
 * @typedef {Pick<Recap, 'counted' | 'countries' | 'breweries' | 'styles' | 'topRated' | 'strongest'> & { stats: BirthdayStat[] }} GardenNumbers
 */

/** @typedef {{ name: string, value: number }} RecapCount */

/**
 * @typedef {object} RecapBeer
 * @property {number} untappd_id
 * @property {string} name
 * @property {string} [brewery]
 * @property {string | null} [image_hd_url]
 * @property {string | null} [image_url]
 * @property {string} [image_thumb]
 * @property {number} [value]
 */

// ─── Build config ─────────────────────────────────────────────────────────────────────

/**
 * @typedef {object} Venue
 * @property {string} name
 * @property {string} addressKey i18n key of the address
 * @property {string} path
 * @property {string} instagram
 */

/**
 * @typedef {object} BetaTheme
 * @property {string} slug
 * @property {string} name
 * @property {string} desc
 * @property {string | null} fonts Google Fonts `family=…` query, or null
 * @property {string} color
 */

module.exports = {};

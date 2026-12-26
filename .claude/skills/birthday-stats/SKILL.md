---
name: birthday-stats
description: Recount the Beersheep Garden "year in numbers" (different beers, breweries, countries, styles + fun facts) and the "Our year in beer" recap cards from a dump of the garden's scraper D1 (bsh-scrapper), and update the birthday page stats (src/data/birthday.json) and the recap (src/data/recap.json). Also updates the "Garden in numbers" page (src/data/numbers.json). Use when asked to recount, recalculate, refresh or update the birthday stats, numbers, recap or story cards, or for a digest of the garden's beers for the year.
---

# Birthday stats

The `/bday/` page shows "The year in numbers" from `stats` in `src/data/birthday.json`.
The `/bday/recap/` cards come from `src/data/recap.json`, recounted by the same script.
The all-year `/numbers/` page ("Garden in numbers") has its own copy in `src/data/numbers.json`:
`--write` updates it always, birthday or not. The Beer Store's `/store/numbers/` works the same, from
`src/data/store-numbers.json`: every beer on the store menu since 2026-10-07 (when its history starts);
a brewery without a country takes it from the beer's store section. Same dump, no extra reads.
Entries with a `key` (`beers`, `breweries`, `countries`, `styles`) are counted by
`count.mjs`; any other entry (e.g. kegs, from the user's own records) is left alone.

## Source

`bsh-scrapper`: the D1 behind the menu API (`../cf-scraper/apps/api`). Its `beers` table holds every
beer that has been on the garden menus (taps + fridge) and, since the store launch (2026-11), the
Beer Store's too. Garden beers = on a garden menu now or in `menu_history` (starts 2026-10-05), in
the pre-history dump `../cf-scraper/backups/prod-20261001-2326.sql`, or on no menu at all. Beers
only ever on the store menu are left out.

Not beer-feeder: its catalog was seeded from this same table but mixes other venues, and its
listings only start 2026-10-10.

## Steps

1. **Ask the user before reading production.** D1 is on the free plan (5M row reads/day, shared by
   the account; it ran out once, see memory `d1-row-reads-budget`). One run exports the menu tables
   once, ~1 read per row (about 1,100 on 2026-12-02; `bot_users` is left out). One approval covers one
   run; don't run extra queries. The user can also make the dump and you use `--from`:
   `npx wrangler d1 export bsh-scrapper --remote -y --output <path>/bsh-YYYY-MM-DD.sql --table brewery
   --table beers --table tap_menu --table stock_menu --table store_menu --table menu_sections
   --table menu_history --table venue_stats` (in `../cf-scraper/apps/api`; the date in the name is the count date).
2. Run from the repo root:
   ```bash
   node .claude/skills/birthday-stats/count.mjs --yes           # export + digest only
   node .claude/skills/birthday-stats/count.mjs --yes --write   # + update birthday.json and recap.json
   node .claude/skills/birthday-stats/count.mjs --from <dump> --write  # no D1 reads
   ```
   The dump is saved to `.cache/birthday-stats/bsh-<date>.sql`; recount from it for free with
   `--from` (e.g. after changing the rounding or the labels).
3. Show the user the digest, the recap cards and the values that changed (the script prints `before →
   after`), and any `!` warning (a tie for first place).
4. With `--write`: run `npm test`, then (if asked to) commit `src/data/birthday.json`,
   `src/data/recap.json`, `src/data/numbers.json` and `src/data/store-numbers.json` ("Birthday: recount (<date>)"). The pages pick them up on the next deploy.

## Counting rules (in count.mjs)

- **beers**: rounded down to tens with "+" (256 → "250+"), so it stays true as beers arrive.
- **breweries**: by Untappd brewery id, else by name.
- **countries**: Untappd's brewery country, with England/Scotland/Wales/Northern Ireland merged into
  the UK (Untappd's own count is in the digest).
- **styles**: distinct full Untappd styles ("IPA - New England" and "IPA - American" are two).

## Recap cards (recap.json)

- **countries / breweries / styles**: top 5 by different beers, plus ties for fifth place (6 rows at most).
  Styles are families ("IPA - American" → IPA).
- **topRated**: Untappd's global rating, 2 decimals. **strongest**: highest ABV, two beers at most.
- **oldFriends**: `FIRST_BEERS` (the first tap lists, by Untappd ID) on a garden menu in the dump, 4 at most;
  the build also drops any that has left the menu since.
- The numbers card is `stats` in `birthday.json`; check-ins are live at build time.
- `--write` refuses `recap.json` when no birthday is set, or when `age` isn't 1: the counts cover the
  garden's whole life, so a second birthday needs a time window first.

## Can't be counted

- **Different beers on tap**: before `menu_history` (2026-10-05) only the current menus were stored,
  so ~84 of the year's beers have no tap/fridge record. The user decided (2026-12-01) to skip a tap
  count; suggest kegs from their own records instead.
- Anything about sales or volume (litres, kegs, guests): not in the data.

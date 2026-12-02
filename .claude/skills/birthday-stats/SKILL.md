---
name: birthday-stats
description: Recount the Beersheep Garden "year in numbers" (different beers, breweries, countries, styles + fun facts) from the garden's scraper D1 (bsh-scrapper) and update the stats on the birthday page (src/data/birthday.json). Use when asked to recount, refresh or update the birthday stats or numbers, or for a digest of the garden's beers for the year.
---

# Birthday stats

The `/birthday/` page shows "The year in numbers" from `stats` in `src/data/birthday.json`.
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
   the account; it ran out once, see memory `d1-row-reads-budget`). One run reads ~5 rows per beer
   (1,592 at 335 beers on 2026-12-01). One approval covers one run; don't run extra queries.
2. Run from the repo root:
   ```bash
   node .claude/skills/birthday-stats/count.mjs --yes           # digest only
   node .claude/skills/birthday-stats/count.mjs --yes --write   # + update birthday.json
   ```
   The fetch is saved to `.cache/birthday-stats/bsh-<date>.json`; recount from it for free with
   `--from <file>` (e.g. after changing the rounding or the labels).
3. Show the user the digest table and fun facts, plus the values that changed.
4. With `--write`: run `npm test`, then commit `src/data/birthday.json` ("Birthday: recount year in
   numbers (<date>)"). The page picks the values up on the next deploy.

## Counting rules (in count.mjs)

- **beers**: rounded down to tens with "+" (256 → "250+"), so it stays true as beers arrive.
- **breweries**: by Untappd brewery id, else by name.
- **countries**: Untappd's brewery country, with England/Scotland/Wales/Northern Ireland merged into
  the UK (Untappd's own count is in the digest).
- **styles**: distinct full Untappd styles ("IPA - New England" and "IPA - American" are two).

## Can't be counted

- **Different beers on tap**: before `menu_history` (2026-10-05) only the current menus were stored,
  so ~84 of the year's beers have no tap/fridge record. The user decided (2026-12-01) to skip a tap
  count; suggest kegs from their own records instead.
- Anything about sales or volume (litres, kegs, guests): not in the data.

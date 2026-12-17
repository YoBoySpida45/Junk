# Stock Car Season Sim

A local-first React and TypeScript stock car management and racing simulator. It covers four series (Cup, O'Reilly/Xfinity/Nationwide, Truck, ARCA), five starting years (2008, 2012, 2016, 2019, 2026), and multi-season careers. The product spec is in `docs/nascar_simulator_claude_spec.md`. The historical dataset is `data/nascar_simulator_2008_2012_2016_2019_2026.csv`. Points, Chase and playoff rules come from `data/nascar_points_and_playoffs_2008_2012_2016_2019_2026.csv`.

Everything runs in the browser: there is no server or account. Careers are stored in IndexedDB and can be copied, pasted or imported as JSON. The Save button also downloads the career as a `.json` file (inside the Claude viewer this goes through its downloads permission, which asks you to confirm). Storage never blocks play: a career opens first and saves after. Where the browser blocks or fails storage (private windows, embedded pages, storage limits), saves last for the visit and the Saves screen says so.

The app has a light and a dark mode for every era theme and series. The theme button in the top bar cycles Auto → Light → Dark; Auto follows the host page's theme, then the system setting.

## Run it

Requires Node 18 or later.

```bash
npm install
npm run dev          # development server at http://localhost:5173
npm run build        # type check (tsc -b) + production build into dist/
npm run preview      # serve the production build at http://localhost:4173
npm test             # Vitest engine and acceptance suite (93 tests)
npm run typecheck    # type check only
```

The production build uses relative paths (`base: './'`), so `dist/` can be served from any static host or folder. The CSV is bundled into the JavaScript (about 326 KB gzipped), so the app works offline.

## How the CSVs feed the app

The points and playoffs CSV is read on top of the main CSV (`applyPointsCsv` in `src/engine/dataset.ts`). For every season and series it covers, it replaces the finish, stage and bonus points and the Chase or playoff rules, and its SEASON rows set the championship format:

| Year | Cup | O'Reilly | Truck | ARCA |
|---|---|---|---|---|
| 2008 | 12-driver Chase, top 12 on points | season points | season points | season points |
| 2012 | 12-driver Chase: top 10 plus 2 wild cards by wins from 11th–20th | season points | season points | season points |
| 2016 | elimination playoffs, win and in inside the top 30 | same, top 30 | same, top 30 | season points |
| 2019 | elimination playoffs, win and in inside the top 30 | same, top 20 | same, top 20 | season points |
| 2026 | 16-driver cumulative Chase, points only (wins do not qualify) | same | same | season points |

The import fails loudly if the two files disagree on race counts or a season is missing. Its worked examples (EXAMPLE rows) are checked in `tests/playoffs.test.ts`.


`src/main.tsx` imports the CSV as raw text. `buildDataset` (`src/engine/dataset.ts`) then parses it with papaparse and splits it by `record_type`:

- SEASON
- SERIES_RULE
- POINTS
- TEAM
- ENTRY
- DRIVER
- CAR_NUMBER_REFERENCE
- METHOD
- VALIDATION

The parser keeps every value as text and converts columns explicitly. As a result:

- `car_number` stays a string, so `0`, `00` and `07` remain distinct.
- Blank cells become `null` and are shown as "unavailable", not zero.

The dataset report checks all 20 year × series combinations. You can see it on the start screen and under History → Data details.

From those rows:

- **Rule profiles** (`src/engine/rules.ts`) are built from the SERIES_RULE and POINTS rows. They define:
  - era and sponsor names
  - finish, stage, duel and playoff-point tables
  - win bonuses
  - format: cumulative, 2008 Chase reset, 2012 wildcard Chase, 2016/2019 elimination, or 2026 Chase
  - cut races, qualifier counts and seed totals
  - tiebreaks
  - declaration and cross-series limits
- **The opening world** (`src/engine/world.ts`):
  - Teams, entries and car numbers come from the TEAM and ENTRY rows.
  - Seats come from the real driver assignments.
  - Each driver gets the eight CSV ratings, age, potential, peak age, retirement age, and development and decline rates.
  - Empty seats in a short-handed field are filled with clearly labeled generated drivers. The count is capped by the SEASON row's generate count.

## Using the app

1. **Start.** Pick a starting year (each card uses that era's theme) and a mode:
   - **Watch:** all teams are AI-run.
   - **GM:** you run one organization, chosen from the real teams in the selected year.

   You can also set a name and seed, then start. Saved careers appear under Continue.
2. **Home.** The time controls are:
   - Advance one week
   - Sim race
   - Watch race
   - Sim to playoffs (choose which series' opener; the others stop where the shared calendar puts them)
   - Sim to finale
   - Advance to offseason

   A long sim shows a progress overlay with "Cancel after this step".
3. **Race.** Shows the field, numbers and lineups, plus GM strategy and lineup overrides. Every race runs from a stored seed:
   - A watched race and an instant race produce the same official result.
   - The racecast replays the committed race with a timing tower, a track map, cautions and stages.
   - The "replay verified" chip confirms that the replay hash matches the official result.
   - The result tabs include a line-by-line points receipt.
4. **Standings.** For each series, drivers or owners, in up to three views:
   - **Season points**: every point scored on track, never reset, with wins, top 5s, top 10s and averages (extra columns hide on phones). Drivers who scored no points here because they declared for another series are folded away.
   - **Playoffs** (2016, 2019) or **Chase** (2008, 2012, 2026), not shown for series without a postseason. Before the cut it is the live field "if the season ended today", with how each driver is in (points leader, win, wild card, points), the cut line, the bubble and races left. In win-and-in years a winner inside the points limit is in; a winner outside it, or one who missed races, is marked. After the cut it shows the current round, drivers clinched by a win, the advancement line and gaps, eliminated drivers by round, and the champion.
   - **Rules**: each rule with its CSV source.
5. **GM screens.** Office (inbox, budget ledger, operations), Contracts and free agency, Sponsors (negotiate terms), and R&D (projects with quotes and progress).
6. **Offseason.** A pipeline of steps you can run one at a time or all at once:
   - archive the season
   - contract expirations and firings
   - aging, development and retirement
   - sponsor renewals
   - free agency rounds
   - series moves
   - seat filling
   - budgets
   - next-season calendar
7. **Editor.** Queue edits, check them against a draft copy, then confirm. A checkpoint is saved first. You can edit:
   - drivers
   - teams
   - car numbers
   - transfers (offseason only)
   - race-win locks
   - title targets
   - JSON import
8. **Saves.** Save, checkpoint (up to 12), restore, export and import JSON, switch career.

Mobile (under 900px wide) replaces the side menu with a bottom bar (Home, Calendar, Race, Standings, More). The top bar keeps to two rows, with the series switch on the second; tab rows scroll sideways instead of wrapping.

**Drivers and free agents.** A driver who races in more than one series is one person: rows that share a `driver_id`, or the same name under another id, become one driver, and the editor will not rename a driver onto another's name. Free agents are active drivers without a ride: during the season nobody in a car (full-time or as a guest) is listed, and in the offseason nobody already placed in a seat for next season is listed.

**Rules follow the year.** A career keeps its start year for history, but the rules come from the latest rules year reached (2008, 2012, 2016, 2019, 2026). In the offseason before such a year, the next season switches to that year's points format, series names, calendar length and grid size. For example, a 2019 start reaching 2026 moves Cup to the cumulative Chase and the series to "NASCAR Cup Series" and "NASCAR O'Reilly Auto Parts Series"; a 2008 start reaching 2012 gets the wild-card Chase. A shrinking grid closes the weakest AI entries, and their drivers become free agents; a growing grid adds fictional entrants. Player entries are never cut. The inbox, the top bar ("2026 · 2026 rules") and the offseason log say what changed. Past seasons keep the rules they were run under.

**Driver market.**
- **The ladder.** Drivers move up one series at a time: ARCA → Truck → O'Reilly → Cup. Skipping a series needs a rating at or above that series' median, and nobody jumps from ARCA to Cup. Generated prospects start in ARCA and Truck.
- **Team preference.** Each seat has a tier from equipment, budget and reputation. Better teams want better drivers, keep the ones who meet that level, and replace those well below it. About one hire in six is a gamble on youth or potential instead.
- **Moves between teams.** In free agency, AI teams also go after drivers already signed elsewhere for next season:
  - promotions inside a team (free);
  - step-ups from a lower series;
  - same-series transfers to a better car, Cup to Cup included.

  The buying team pays the old team a buyout.
- **Your buyouts.** GMs see these moves in Contracts → Free agency → *Buyouts and promotions*. Pick any of your seats; if it is already filled for next season, the current driver is released (guaranteed money is paid) and joins the free agents.
- **Moves card.** Every move appears in the offseason's *Driver moves* card.
- **Series gaps.** The rating gap between series is calibrated from drivers the CSV rates in two series: O'Reilly ratings are worth about 7 fewer Cup points, Truck 12 and ARCA 20.

**Part-time cars.**
- **Cup and O'Reilly.** A part-time car with no regular driver is shared by two or three drivers from the series below, who keep their own full-time rides:
  - Cup cars get O'Reilly regulars (and the occasional proven Truck veteran).
  - O'Reilly cars get Truck drivers (and ARCA drivers good enough for the step).

  Generated drivers need a full season behind them before they get one of these rides. The car is restaffed every season. These cars appear as "part time · lower-series drivers" on Rosters. A seat nobody signs for in the offseason becomes one of these cars instead of getting a generated driver. A real free agent already at that level can still make it a full-time car, and a GM can sign anyone for their own.
- **Truck and ARCA.** Part-time cars still get generated drivers, or real rookies (below).

**Real rookies.** Drivers who only appear in a later CSV year enter an older career as rookies:
- **Who.** Those first seen in the data by age 27. Late switches from other kinds of racing are not counted.
- **When.** At 18, or at their age when the career starts if they are 18-23 then. For example, a 2019 career gets Ty Gibbs for 2020 and Carson Hocevar for 2021; a 2008 career starts with Joey Logano at 18.
- **Where.** ARCA or Trucks, with starter ratings and their real ceiling, kept as they move up.
- **Seats.** They take Truck and ARCA fill seats first. Rookies without a ride get a few part-time starts, and teams prefer them over generated drivers for open lower-series seats.

The driver page marks them "real driver, entered early as a rookie".

**Development.** Ratings follow an age curve:
- **Growth (up to about 26).** Young drivers grow fastest, scaled by potential headroom, development rate, team training and seat time.
- **Prime.** A flat stretch around each driver's peak age.
- **Decline.** Losses steepen after 40 and hit qualifying and raw pace before racecraft.
- **Form.** A season that beat the driver's rating adds growth; a poor one costs a little.
- **Surprises.** Young drivers occasionally break out or stall.

The driver page shows each year's change and the reasons behind it.

## How it is built

- `src/engine/` is pure TypeScript with no React. Its main modules:
  - **Season loop and commands:** `season.ts`.
  - **Race simulation:** `race.ts`, seeded with mulberry32 RNG.
  - **Scoring and postseason:** `scoring.ts`.
  - **Editor:** `editor.ts`.
  - **Title targets:** `targeting.ts`.
  - **Offseason:** `offseason.ts`.
  - **Economy:** `finance.ts`, `econ.ts` and `ai.ts`.
  - **Saves:** `save.ts`, which handles versioning and migration.
- Every state transition runs once, guarded by:
  - one committed result per race
  - one close per week
  - keyed ledger posts for money
  - one completion per offseason step
  - one processing per postseason transition

  Re-running a step, double-clicking, or reloading a save cannot apply an effect twice.
- UI commands run on a copy of the state and swap it in only on success (`src/ui/store.tsx`).
- Forced titles resolve through the real competition rules. Before each race commits, `planTargets`:
  - scores trial finishes through the actual points and postseason code;
  - picks the smallest move up for the target that keeps its title path;
  - if that alone is not enough, holds back the rival blocking the path by the smallest amount that works.

  Each changed race is recorded on the target and marked on the race (✎ / "editor" chip). Unreachable targets and conflicting race-win locks are refused with reasons.

## Tested workflows

**Automated (`npm test`, all passing):**

- **Dataset**
  - all 20 year × series combinations load
  - `car_number` stays text with leading zeros
  - blanks stay null
  - era names and formats are correct
  - ARCA is cumulative in every year
- **Season**
  - grids, real seats and unique numbers for every year
  - `0` and `00` can run in the same field
  - one eligible driver per seat
  - a watched race matches the instant result
  - committing a race or closing a week twice has no extra effect
  - a Cup off-week works
  - simming to a selected opener stops the other series where the shared calendar allows (2019, and the 2026 16/12/10 seeding)
- **Scoring fixtures**
  - 2008 Chase reset (5000 + 10 per win)
  - 2012 wildcard Chase (2000 + 3 per win for the top 10)
  - 2016 and 2019 elimination: 16 → 12 → 8 → Championship 4, decided by best finale finish among the finalists
  - 2026 Chase seeds of 2100/2075/2065
  - historical and modern ARCA cumulative points
  - points receipts add up to the standings
- **GM**
  - signing a sponsor pays once and records a commitment, and the offer can't be signed twice
  - an R&D project is credited exactly once
  - a full offseason run step by step and with a save export/reload between steps gives the same result:
    - same seats and history
    - ages +1
    - retirements happen
    - every seat is filled
    - car numbers stay unique
- **Rules years**
  - 2008→2012, 2016→2019 and 2019→2026 roll-ins switch the points format, series names, calendar and grid size, with every seat filled
- **Part-time cars and rookies**
  - in every start year, no Cup or O'Reilly driver is generated for that series; part-time cars are run by lower-series drivers, and nobody is in two cars in one race
  - after offseasons, part-time cars are restaffed from below and those drivers keep their home series and declaration
  - real rookies arrive at 18 (Ty Gibbs for 2020 and Carson Hocevar for 2021 in a 2019 career), keep their real ceiling when moving up, and late-career arrivals are not rookies
- **Driver market and development**
  - no prospect or ARCA driver reaches Cup, in any era
  - better cars end up with better drivers
  - transfers (Cup to Cup included) and buyouts move money between teams, and nobody moves down a series by transfer
  - GM buyouts work for open and for filled seats
  - young drivers grow, drivers in their prime hold, veterans decline, and veterans lose qualifying faster than racecraft
- **Editor**
  - transfers are refused in season and allowed in the offseason, both in validation and in the state command
  - driver and team edits apply
  - a forced race winner works
  - an elimination title target where the target beats the other finalists while a locked non-finalist wins the race
  - a cumulative title target where the points leader is overtaken
  - an unreachable target and conflicting locks are refused
- **Saves**
  - roundtrip
  - migration from older save versions
  - newer or malformed saves are refused

**Browser (Playwright against `npm run preview`):**

- Desktop:
  - started a 2019 and a 2026 GM career
  - watched a race (replay verified)
  - signed a sponsor
  - started R&D
  - simmed to the playoffs
  - opened standings, postseason, calendar, a team page, the office and the editor
- Phone (Pixel 7 profile): in a 2016 GM career, the player could:
  - start the career
  - watch a points race
  - read the points receipt
  - find driver points
  - sign a sponsor
  - apply a driver edit in the editor
- GM offseason (desktop and phone): ran the offseason through free agency, bought out a driver from Contracts → Free agency, and checked the Driver moves card.
- At 360px wide, no screen scrolls sideways: start, home, calendar, race, standings, rosters, history, editor, saves.
- No console errors in any of these runs.

## Data assumptions and coverage notes

- **The calendar is simulated.** No verified event-level schedule ships with the CSV, so the shared four-series calendar is a seeded era template (`CALENDAR_FIXTURE` v3, labeled "Simulated calendar" in the app).
  - Race counts, regular-season length and postseason boundaries come from the CSV SEASON rows.
  - Track order, dates and lap counts are approximations.
- **Team equipment, budgets, staff and economy values are seeded** from team size, driver ratings and series. They are not historical financials.
- **Sponsors are fictional companies.** Real sponsor names are not used.
- **Car numbers.** BIG EVIL Racing numbers are the default everywhere a number appears (tables, the track map, car views); Rosters → Numbers can switch back to the app's own number styles. Cars whose CSV entry links a BIG EVIL Racing number kit (`ber_asset_url`) show that kit's number:
  - Number art is by [BIG EVIL Racing + Designs](https://bigevilracing.com/) (Chad Mikosz and contributors), licensed [CC BY-NC-ND 3.0](https://creativecommons.org/licenses/by-nc-nd/3.0/).
  - Each kit's number layers are rendered as drawn. The kit's preview background and watermark layers are hidden.
  - The images are packed unchanged into eight sprite sheets in `public/ber/` (file names carry a content hash, so a browser never mixes a cached old sheet with a new layout) (about 4.0 MB of WebP), with 32px gutters between kits so no neighbouring number bleeds into a chip. Each kit is drawn clipped to its own cell. `src/data/ber-numbers.json` records where each kit sits. `scripts/ber-numbers/` rebuilds them.
  - 513 of the 520 kits the CSV links are bundled. Three were left out after visual review because their layers did not render cleanly: 318 (#21 Wood Brothers), 1305 (#82 Empire Racing) and 680 (#75 Norm Benning).
  - Four multi-number packs and digit sets (titles without a `#N`) are not bundled, because they cannot go on a single car. A kit is used only when its number matches the car's.
  - Credits appear in Rosters → Numbers, on each car's card and in History → Data details.
  - Some CSV matches are the same team and number from another season or series (the match type is shown).

  A car falls back to the simulator's original number style for its series when it has no kit, when a kit could not be rendered, or when it is renumbered in the editor. Rosters → Numbers can also switch every car to the original styles:
  - Cup: forward-leaning condensed numerals with a double outline (Saira Extra Condensed)
  - O'Reilly: tall block numerals with an offset shadow (Teko)
  - Truck: heavy slab numerals with a 3D extrusion (Bungee)
  - ARCA: retro racing numerals with a speed bar (Racing Sans One)

  These fonts are SIL Open Font License families bundled from npm (`@fontsource/*`). Paint schemes are generated. You can upload your own number art per entry; it is stored only in your save and always wins.
- **Some rules are kept for reference but never fire**, because the sim doesn't create those situations:
  - open exemption provisionals
  - post-race disqualifications
  - approved DNQ
  - rescheduled rainouts
  - eligible competitors without finish points
- **Overtime finishes are not simulated.**
- **2016 has no stage racing**, per the rules rows. The 2016 O'Reilly Dash 4 Cash bonus is not simulated.
- **ARCA points go to the starting driver and the entry**, and part-time entries are flagged.
- **Drivers can run in several series.** Driver points follow each era's declaration rules, and owner points are always by entry.
- **Retirement ages.** The CSV value is used, with one correction. Under `historical_last_regular_campaign_proxy` the CSV gives the age of a driver's last full-time season in real life, which is usually a lost ride rather than a retirement (e.g. Tyler Dippel at 19). Where that proxy is under 38, the sim replaces it with a seeded estimate of 38–45, at least four seasons away. Rides are still lost through the simulated contract market. The driver page shows the CSV value next to the estimate. Announced retirements, deceased drivers and proxies of 38 or more keep the CSV value. Older saves are migrated once (save version 4). Save version 5 adds season points (rebuilt from race receipts when an older save loads) and how each postseason driver qualified. Save version 6 adds the rules year (older saves use their start year). Retirement ages set in the editor are kept. Likely retirements are shown to GMs before the offseason.
- **Rating changes over time are simulated** from the CSV's development and decline rates and potential. Ratings in other series are derived and labeled "derived".

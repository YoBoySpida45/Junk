# Build a NASCAR season and general manager simulator

You are Claude Code working in the project repository. Build a playable, responsive stock-car racing simulator from the supplied CSV. Start by inspecting the repository and the CSV, then implement the core season loop, both play modes, career progression, and the in-game editor. Deliver a working application and short run instructions. Use the existing stack if the project has one. For a new repository, use React, TypeScript, and Vite with local-first saves. Keep the simulation engine independent of the UI.

## 1. Start a career

- Let the player choose **2026, 2019, 2016, 2012, or 2008**, then choose **Watch** or **GM Mode**. Every start year loads all four series into one career. Use the historical series names from the CSV in headings, standings, and race broadcasts.
- Watch mode gives the player a commissioner view with access to all four series, all race broadcasts, standings, season history, and the editor. AI managers run the teams.
- GM Mode lets the player choose an organization, starting from any of the four series. They manage its entries, drivers, sponsors, budget, development, and race strategy. The AI runs the other organizations. The player can still watch any race.
- The year picker selects a historical starting snapshot. Track the starting era and the running career year separately. After the first offseason, carry the world forward into the next calendar year with the contracts, rosters, ratings, and results the player earned. Keep the selected era's scoring and visuals as the career default. Starting from a different historical snapshot creates a separate save.
- Offer a clear new-career flow, named save slots, automatic checkpoints, and resume from the exact race or offseason phase where the player stopped.

## 2. Import the supplied CSV

Use `nascar_simulator_2008_2012_2016_2019_2026.csv` as the source for opening rosters, historical stats, number references, and competition rules. Use a CSV parser that supports quoted fields and commas inside names and notes. Read available rows into typed structures. Keep blank values distinct from zero.

| Record type | Use in the game |
| --- | --- |
| `METHOD` | Import conventions, definitions, and source notes |
| `SEASON` | Series name, race counts, regular-season cut, grid target, and summary counts |
| `DRIVER` | Opening assignments, historical stat lines, ratings, and career parameters |
| `ENTRY` | Historical organization, manufacturer, number, participation, and driver rotation |
| `AUTO_GENERATE`, `FILL_ENTRY` | Default grid shortfall and eligible fill seats in priority order |
| `FINISH_POINTS`, `STAGE_POINTS`, `DUEL_POINTS`, `QUALIFY_POINTS` | Scoring tables indexed by finishing or qualifying rank |
| `POINTS_RULE`, `POINTS_BONUS` | Eligibility, bonuses, tiebreakers, and era-specific exceptions |
| `REGULAR_SEASON_BONUS`, `CHASE_SEED`, `CHASE_ROUND` | Postseason eligibility, seeding, resets, round boundaries, and advancement |

- Validate the 20 season/series combinations. The series IDs are `CUP`, `OREILLY`, `TRUCK`, and `ARCA`. Keep `car_number` as text so `00`, `01`, and `02` stay distinct. Use season, series, organization, and the literal number to identify historical entries. Give careers their own stable organization, entry, race, and contract IDs.
- Use `driver_id` for each person. A driver can have multiple series assignments and series-specific opening ratings. Once a career begins, one driver identity owns their age, contract history, development, and retirement. Store their applicable ratings separately from their seat. A transfer changes the equipment and opportunity available to the driver.
- Handle shared rides and interrupted programs. Seed one driver per starting seat, keep the other known drivers and alternate rides available as appropriate, and allow the same number to belong to different organizations in different races. Require unique active numbers per race. A driver can start in multiple series when eligible and can occupy only one car in a given race.
- Keep archive standings, points, and season wins visible on historical stat screens. Initialize the new simulation's live standings at zero. Use the CSV's eight ratings, age, potential, peak age, retirement age, development rate, and decline rate as opening values. Compute rounded OVR with 24% race pace, 14% qualifying, 16% racecraft, 13% consistency, 12% race completion, 8% short-track skill, 7% superspeedway skill, and 6% road-course skill.
- Use the fixed-grid shortfall and the `FILL_ENTRY` rankings to create fictional drivers where required. Prefer eligible rotating full-schedule seats, then available part-time seats. Use the real organization's number, manufacturer, and applicable art reference. Keep genuine part-time drivers available for the races where they are assigned. Generate the same fictional roster for the same save seed and label fictional drivers in the UI. Default generated drivers use OVR 48–68, potential between their OVR and 88, and age 18–32 subject to series and track eligibility. Assign them stable IDs and full development profiles. Keep a fictional entrant clearly labeled if a later career lacks historical seats.
- Keep historical sources and incomplete records visible in a data details view. Display incomplete statistics as unavailable. Keep unverified historical entrants out of automatic assignments until the player supplies a team or uses a labeled fictional substitute. Team performance, budgets, and initial contracts may use seeded simulation defaults because the CSV supplies historical entries and driver ratings.

## 3. Calendar and time controls

- Build a shared calendar for the four series. Every week shows a tile for each series with its race, multiple races, or off-week status. Give events stable IDs, a date or virtual week and time, a series race index, a track, a track type, laps, eligible field size, and the scoring metadata needed for the event. Support intermediate stages and era-specific qualifying or bonus events where the rules call for them.
- The CSV supplies race counts and postseason boundaries. If a reliable event calendar is available, load it from a separate versioned fixture file and record its source. Otherwise, ship a seeded, clearly labeled simulated calendar for that era with sensible track types, race counts, and cutoff placement. Keep exhibition and qualifying events separate from championship race indices. The CSV remains authoritative for counts and assigned scoring rules.
- **Advance One Week** resolves every pending race in that week, in calendar order, exactly once. Completed races stay visible with results. Update all four series standings, sponsor progress, and team costs before opening the next week. In GM Mode, pause before a managed event only when a required decision needs attention. Offer auto-approval of ordinary lineup and strategy defaults.
- **Sim to Playoffs** targets the earliest upcoming postseason opener by default. Let the player target the Cup, O’Reilly, or Truck opener instead. Calculate each opener separately from that year's series rules. Sim every earlier event across the four series, stop immediately before the targeted opener, and show the qualified field and seed totals. A partially completed week is a valid stopping point. ARCA keeps racing on its ordinary calendar. In seasons with no Chase for the selected division, show its next relevant race or finale as a separate destination.
- Offer **Watch Race**, **Sim Race**, **Sim to Finale**, and **Advance to Offseason** where applicable. For multi-week simulation, show progress, allow canceling at a committed race or week boundary, and keep the app usable. Save at safe points so resuming or clicking twice never duplicates points, results, sponsor payments, or expenses.

## 4. Race simulation and scoring

Build a seeded race engine that returns qualifying, poles, ordered finishers, stage results when applicable, laps led, retirements from the race, fastest lap when applicable, and a stream of race events for replay. Use the same state transition for watched and instant races. Watching, changing playback speed, canceling fast-forward, and reloading should preserve outcomes when the save seed and decisions are identical.

- Build qualifying from the driver's qualifying skill, track fit, equipment, and a bounded seeded performance draw. Run the race through lap or segment updates with track position, traffic, tire and fuel condition, pit decisions, cautions, restarts, passing, and reliability. A lightweight racecast can use a smaller number of simulated segments while reporting credible laps and checkpoints.
- Use all eight CSV skills in complementary parts of the model. Race pace and track-type skill set baseline speed. Qualifying sets the grid. Racecraft influences passing and recovery. Consistency reduces lap-time variance and mistakes. Race completion and team reliability affect mechanical or incident outcomes. Let superspeedway drafting increase volatility. Use general pace on intermediates and reasonable model defaults when a track-specific rating has limited historical support. Race winners, leaders, top finishes, and DNFs should vary across the field and across tracks.
- Use team performance for straight-line speed, grip, durability, pit execution, and track fit. Let the player choose a basic setup, tire and fuel plan, and pit strategy in GM Mode. Explain the tradeoff in the interface. Coaching and practice can help a driver within their rating range. Preserve the difference between outright driver skill and equipment strength.
- Let the player watch a leaderboard synchronized with a compact track map, lap or stage counter, pit and incident log, and running order. Offer pause, resume, speed control, skip to next stage or checkpoint, and jump to the result. Update the finish table and championship picture after the race. Use the same stored replay for a completed race.
- Maintain separate driver, owner/entry, and playoff point ledgers as the era requires. Apply the finish and qualifying tables, intermediate-stage points, Daytona Duel points, fastest-lap bonus, lap-led bonuses, and cumulative participation awards only where the rule profile uses them. Apply event metadata and tie rules. Honor entry eligibility and declared points series, including historical rules that differ from the modern one-series declaration. Use a team's owner ledger for its entry even when a substitute changes its driver ledger treatment.
- Read numeric values and round boundaries from the CSV. Encode prose cases as a typed rules registry keyed by era, series, and `rule_id`. Cover qualification, advance-on-win, elimination, wildcard selection, regular-season bonuses, resets, point carryover, finalist scoring, and tiebreakers. Treat any historical reconstruction marked in the CSV as the selected simulator rule and surface its source note. Produce an itemized scoring receipt that explains each race's points and each reset.
- For **2026**, implement one cumulative Chase with a single seed reset, the top 16 Cup, 12 O’Reilly, and 10 Truck qualifiers, and their separate postseason lengths. For **2016 and 2019**, implement the correct elimination rounds and finals per series, including the different bonus systems. For **2008 and 2012**, implement the period Cup Chase and the full-season formats in the other NASCAR divisions. Use ARCA's season-long points in all five snapshots. Derive scoring details from the matching CSV rows.

## 5. PC, mobile, era themes, and car numbers

Build an original motorsports interface with a persistent year/series switcher. Make Home, Calendar, Race Center, Standings, Rosters, History, and Editor available in both modes. GM Mode adds Office, Contracts, Sponsors, and R&D. Provide context-specific actions and show the next event, phase, and decisions pending on the home screen.

- On PC, use the wider layout for calendar and standings side by side, a sortable timing tower, and a larger racecast. On phones, use a compact navigation bar, stacked calendar cards, collapsible details, and a race view that fits in portrait. Support mouse, keyboard, and touch. Aim for 44 px touch targets, readable contrast, visible focus, reduced-motion support, and usable layouts from 360 px to wide desktop. Keep game actions discoverable without hover.
- Compose five era themes with four series treatments. The era sets typography, colors, cards, and broadcast overlays. The series sets its accent, historical title, and car or truck presentation. Apply the current view's theme to team pages, racecasts, and results. Use the selected starting era's look in later career seasons.

| Era | Visual direction |
| --- | --- |
| 2008 | Bold condensed headings, motorsports program styling, and strong contrasts |
| 2012 | Brushed-metal and dark pit-garage surfaces with bright timing highlights |
| 2016 | Flat broadcast-inspired panels, heavy type, and colorful status indicators |
| 2019 | Dark scoring tower, vivid accents, and a compact timing layout |
| 2026 | Clean live-data interface, crisp timing panels, and clearly separated series colors |

- Render each car or truck with its assigned livery colors, **literal number on the roof and both doors**, and an appropriate body silhouette. Show the same vehicle identity on the grid, replay, team pages, and results. Scale numbers for small track-map vehicles and maintain contrast against the paint. When a driver changes seats, apply the new entry's number and livery.
- Treat `ber_asset_url` as a Big Evil Racing reference page. Provide a visible reference link with the `ber_match`, `ber_asset_year`, and `ber_asset_series` labels. Enable local number artwork uploads or explicitly supplied permitted assets keyed by edition, series, team, and number. Let the player preview placement and adjust scale, contrast, or offsets. Use the car renderer's styled text with an outline when a renderable number file is unavailable, including for an alternate-year reference. A playable race can always render every entry number offline.

## 6. GM decisions during the season

Give the player a modest operating budget and clear weekly decisions. Track commitments and actual payments in a ledger. Use fictional starter sponsor names and era-appropriate categories such as parts, food, automotive services, technology, and regional businesses. Seed each organization's opening equipment and budget and label these values as simulation settings.

| System | Player decisions and outcomes |
| --- | --- |
| Drivers and lineups | Compare drivers, assign rostered drivers, select available substitutes for events, scout prospects, and review morale, experience, salary, and contract term. Store permanent moves for the offseason. |
| Sponsors | Negotiate upfront money, race payments, term, logo slot, exclusivity, and goals such as top tens, points position, Stage wins where applicable, or beating a teammate. Show sponsor confidence and renew, lose, or replace deals based on results. |
| R&D | Pick projects for power, handling, track package, durability, or pit performance. Show cost, completion week, project slots, expected benefit, and risk. Credit completed improvements once and show them in team ratings. |
| Operations | Budget for salaries, event preparation, repairs, and staff. Invest in facilities, scouting, simulator time, pit crew and engineering. Let sponsors and results affect future spending capacity. |
| Race management | Select a setup focus, risk level, and pit strategy. Allow delegated defaults for skipped races. Provide a post-race report that connects key choices, incidents, expenses, and results. |

Protect budgets and active roster capacity. Make valid actions atomic and show why a blocked choice fails. Put significant changes and pending offers on a readable inbox. Use AI driven by the same roster sizes, budget limits, contract terms, and eligibility rules. Give optional management automation to the player who wants to race or skip a week quickly.

## 7. Offseason and career progression

Enter the offseason after all four series have completed their points calendars. Queue each transition so it runs once. Show a season recap and keep championship and race records in the history.

1. **Close the season.** Finalize championships and sponsor objectives, post sponsor and team finance settlements, pay project and contract costs, and mark expiring deals.
2. **Age and develop people.** Advance driver age once, apply the development formula, and evaluate retirements from the saved age curve. Log rating changes and reasons. Release retired drivers from next year's seats and move them into career history.
3. **Review contracts.** Let the player and AI offer extensions or release drivers. Use salary, years, stated role, optional incentives, team prestige and goals, and a buyout when terminating a guaranteed deal. Expiring drivers without an agreement become free agents. Clear next-year seats when a contract ends.
4. **Run free agency and scouting.** Display openings, available veterans, prospects, and comparable offers. Allow lateral moves, movement up or down between series, rookies, veterans without contracts, and return offers after a failed negotiation. Driver decisions should reflect compensation, role, equipment, team fit, and career prospects, with an age and experience bias toward appropriate opportunities. Have the AI compete for talent and use the same transfer validation. Generate eligible prospects where the market needs them.
5. **Plan next season.** Resolve sponsor renewals and new offers, open team upgrades, assign drivers to entries, and validate manufacturer, eligibility, budget, and number rules. Advance the career year when the player confirms the offseason. Reset live ledgers for the new year and retain prior seasons and roster moves.

### Development and retirement defaults

Use a deterministic calculation. Keep fractional development internally and clamp ratings to 1–99. Use the CSV's individual career values when available and seeded era/series defaults where needed. Keep the game's generated outcomes labeled.

| Factor | Recommended implementation |
| --- | --- |
| Driver before or at peak | Let training and seat use be 0–1. For the newly reached age, use `headroom = max(0, potential_ovr - current_ovr)`. Use `age_factor = 0.75 + 0.25 * clamp((peak_age - age) / 6, 0, 1)`. Apply `gain = min(headroom, development_pts_per_year * age_factor * (0.55 + 0.25 * training + 0.20 * seat_use))`. |
| Driver past peak | Apply `loss = decline_pts_per_year * (1 + 0.08 * min(10, age - peak_age))`. A well-funded conditioning plan may reduce that loss by up to 15%. Apply the change to the underlying skills, then calculate OVR. |
| Retirement | When the driver reaches the saved retirement age in offseason aging, retire them and release their seat. Surface likely retirements to GMs before the offseason. Respect changes made through the editor before the aging step. |
| Team | Let staff quality be 0–1 and wear be 0–1. Apply `change = completed_R&D_gain + 1.2 * staff_quality - 0.6 - scheduled_wear` to relevant performance categories and clamp them to 1–99. Charge costs through the finance ledger and carry unfinished projects forward. |
| Sponsor confidence | Use `0.55 * goal_completion + 0.25 * visibility + 0.20 * team_reputation`, with all inputs normalized to 0–1. Use contract terms for payment and renewal decisions. |

Use skill-specific gains or losses and retain fractional progress between seasons. Keep imported or edited OVR and the underlying skills consistent. A long career should produce turnover and varied outcomes as equipment, contracts, age, and results influence one another.

## 8. In-game editor

Make the editor available in Watch and GM Mode for the active save. Preview changes and their impact, require confirmation for consequential edits, and keep a timestamped edit log. Validate at the state-transition layer and again in the UI. Offer undo for pending edits and create a checkpoint before applying an edit that will affect simulated events.

| Editor action | Behavior |
| --- | --- |
| Edit transfers | Enable only in the shared offseason. Move, sign, release, promote, or swap drivers. Apply roster, number, eligibility, contract, and budget validation before committing. The phase guard also applies to any imported editor commands. |
| Edit driver stats | Edit the eight skills, potential, development, age curve, peak and retirement age, and relevant identity fields. Recompute derived OVR and enforce valid ranges. Preserve prior historical and completed-race stat lines. |
| Edit team stats | Edit equipment and pit ratings, staff, reputation, budget, selected sponsor settings, and number artwork. Save the resulting values to the active career. Validate active entry numbers and keep historical race records intact. |
| Force a race win | Select an upcoming eligible race and participant. Place that participant first in the race outcome, keep a valid finishing order, and regenerate or reconcile the corresponding result, race log, winners, and both point ledgers. Offer a preview of possible conflicts such as another locked winner. |
| Force a championship win | Select an eligible driver and series championship, with owner championships available where supported. Schedule a championship target, display if the path is still reachable, and use targeted finish changes only where needed to create a valid title path. Award the title through the selected season's qualification, points, and tiebreaker rules. |

### Championship targeting

- Keep a feasible title path through each qualifying cutoff, elimination round, or cumulative points race. Evaluate scheduled race-win locks and existing results before accepting the target. A driver who can legally qualify through points can take that route. In an elimination finale, the target needs to finish ahead of the other finalists and can finish behind a race winner outside the title field. In a season-long format or the 2026 Chase, use the smallest feasible changes to finishing positions that put the target ahead on actual points or an applicable tiebreaker.
- Prefer the unedited race outcome whenever it preserves the target's title path. Use staged adjustments near a cutoff or finale as needed. Keep individual race-win overrides separate, and reserve an additional victory for a case where the scoring or qualifying constraints actually require one. Record which races were influenced and why.
- Accept one active title target per series, season, and ledger. Show conflicts between driver and owner targets or a previously scheduled race winner. If completed results, eligibility, or earlier locks make the request unreachable, explain the barrier and let the player choose a reachable target or load a pre-cutoff checkpoint. Resolve eligible finish and scoring changes before a race commits so the result screen and championship ledgers agree.

## 9. Save, implementation, and verification

- Use local browser storage suited for structured saves, such as IndexedDB. Include a save version, career seed, rules profile, roster and financial state, pending overrides, event history or compact replay data, checkpoints, and simulation cursor. Provide JSON save export/import for moving between PC and mobile. Open older supported saves through a versioned migration.
- Keep imported historical data and the live world in separate stores. Use stable derived seeds per season, race, and offseason phase. Keep race commits, editor changes, offseason ticks, and sponsor or R&D payouts idempotent. Use a worker or bounded chunks for long batch simulations if needed.
- Implement in this order and keep going through a playable release. First build CSV import, year and mode selection, real flow from calendar to results and points, and the end-of-season path. Then build the responsive racecast and number rendering, complete the GM economy and offseason, and finish editor commands, save recovery, and tests.

### Acceptance checks

- Start each of the five years and confirm that all four series, real driver assignments, era names, and scoring profiles load. Confirm that a 2026 opener seeds fields of 16, 12, and 10 in the national series and that ARCA remains a full-season championship.
- Confirm that `00` and `0` can coexist in a field, that each ready seat has one eligible driver, and that the correct number remains visible on PC and phone during live and instant race flows. Verify the reference-only and missing-art cases.
- Run several shared weeks, including an off-week in one series. Compare a watched race to the same race run instantly. Test cancellation, resume, and double-clicking. Confirm one official result per race and consistent points and finances.
- Run directly to a selected Chase opener and confirm the other series advance only as far as the shared calendar allows. Compare scoring fixtures from the 2008/2012 Cup Chase, the 2016 and 2019 elimination formats, the 2026 Chase, and historical and modern ARCA.
- Play a GM season, sign a sponsor, complete a project, and advance through an offseason. Check budget, contract expirations, firings, free agency, series moves, development, retirement, and seat filling. Reopen a save before and after the transition and verify the recorded effects occur once.
- Verify offseason transfer permissions in the UI and underlying state commands. Test edits to drivers and teams, a single forced race winner, and title targets in at least one elimination and one cumulative championship. Include a fixture where the forced title winner finishes ahead of the other finalists while another driver wins the race. Test an unreachable target and conflicting locks.
- Open the major workflows at mobile and desktop sizes. Verify that the mobile player can start a career, watch a race, find points, sign a sponsor, and use the editor. Run the project's build, type checks, and automated tests. Leave documented run commands, tested workflows, and any unresolved historical or data coverage notes.

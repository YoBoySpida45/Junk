// Typed rules registry keyed by era, series and rule_id. Numeric values and
// round boundaries come from the CSV; prose cases are encoded as typed flags
// derived from the matching rows (with the row's note kept for display).
import { Dataset, RuleRow, seasonInfo } from './dataset';
import { Era, SeriesId } from './types';

export type FormatKind =
  | 'cumulative' // full-season points (ARCA, 2008/2012 O'Reilly & Truck)
  | 'chase_reset' // 2008 Cup Chase: top 12, reset + per-win seed
  | 'chase_wildcard' // 2012 Cup Chase: top 10 + 2 wild cards
  | 'elimination' // 2016/2019 rounds + Championship 4
  | 'chase_cumulative'; // 2026: single seed reset, cumulative Chase

export type TiebreakKind = 'countback' | 'arca' | 'chase_countback';

/** How a regular-season win affects postseason entry (points CSV `win_and_in`). */
export type WinAndIn = 'eligible_wins_prioritized' | 'wild_cards_only' | 'points_qualification' | 'no_postseason';

export interface RoundDef {
  ruleId: string;
  name: string;
  firstRace: number;
  lastRace: number;
  qualifiers: number;
  advance: number;
  resetBase: number;
  final: boolean;
  details: string;
}

export interface BonusDef {
  ruleId: string;
  ledger: string;
  value: number;
  firstRace: number | null;
  lastRace: number | null;
  details: string;
}

export interface RegistryEntry {
  ruleId: string;
  type: string;
  status: string | null;
  details: string;
  sourceUrl: string | null;
  implemented: string; // how the simulator applies it
}

export interface RuleProfile {
  season: Era;
  series: SeriesId;
  seriesName: string;
  scheduledRaces: number;
  regularSeasonRaces: number;
  gridTarget: number;
  format: FormatKind;
  winAndIn: WinAndIn;
  finish: number[];
  stage: number[] | null;
  duel: number[] | null;
  qualify: number[] | null;
  bonuses: BonusDef[];
  rsFinishPlayoff: number[] | null;
  chaseSeedReset: number[] | null;
  rounds: RoundDef[];
  qualifiers: number;
  protectLeader: boolean;
  winnerTopN: number | null;
  winsPriority: boolean;
  wildcards: number;
  seedPerWin: number;
  seedWinsTopTenOnly: boolean;
  playoffPerWin: number;
  playoffPerStageWin: number;
  finaleSuppress: 'none' | 'win_and_lap_bonuses' | 'stage_and_playoff';
  declaration: boolean;
  crossSeriesLimit: number | null;
  tiebreak: TiebreakKind;
  ownerIncludesRsLeader: boolean;
  registry: RegistryEntry[];
  sourceNotes: string[];
}

function table(ds: Dataset, season: Era, series: SeriesId, type: string): number[] | null {
  const rows = ds.points.filter((p) => p.season === season && p.series === series && p.type === type).sort((a, b) => a.rank - b.rank);
  if (!rows.length) return null;
  return rows.map((r) => r.value);
}

function describe(r: RuleRow, p: Partial<RuleProfile>): string {
  switch (r.ruleId) {
    case 'eligible_driver_and_owner':
      return p.declaration ? 'Driver points only in the declared national series; owner points always by entry.' : 'Driver earns points in every series entered; owner points by entry.';
    case 'non_points_events':
      return 'Exhibitions score nothing; Daytona Duels use the DUEL_POINTS table only when present.';
    case 'postrace_disqualification':
      return 'Simulator produces no post-race disqualifications; rule kept for reference.';
    case 'open_exemption_provisional':
      return 'No OEP entries are generated; rule kept for reference.';
    case 'chase_qualification':
      return `Applied at race ${r.lastRace}: ${r.qualifiers} qualifiers.`;
    case 'championship':
      return 'Cumulative points through the finale; no playoff.';
    case 'tiebreak':
      return 'Applied to all standings sorts in this series.';
    case 'cross_series_entry_limit':
      return 'Caps guest starts by experienced Cup-declared drivers.';
    case 'points_to_starter':
      return 'Points go to the starting driver and the registered entry.';
    case 'point_fund':
      return 'Shown on standings; entries below half the races are flagged.';
    case 'eliminated_standings':
      return 'Eliminated drivers keep round-one base + seed + playoff race points.';
    case 'owner_playoffs':
      return 'Owner ledger runs the same postseason on entry results.';
    case 'historical_basis':
      return 'Historical reconstruction flagged in the data details view.';
    default:
      return r.type === 'POINTS_BONUS' ? 'Applied per race when the condition is met.' : 'Applied by the postseason engine.';
  }
}

const cache = new Map<string, RuleProfile>();

export function ruleProfile(ds: Dataset, season: Era, series: SeriesId): RuleProfile {
  const key = `${season}|${series}`;
  const hit = cache.get(key);
  if (hit && (hit as any).__ds === ds) return hit;
  const info = seasonInfo(ds, season, series);
  const rules = ds.rules.filter((r) => r.season === season && r.series === series);
  const find = (type: string, id: string) => rules.find((r) => r.type === type && r.ruleId === id) ?? null;
  const q = find('POINTS_RULE', 'chase_qualification');
  const elig = find('POINTS_RULE', 'eligible_driver_and_owner');
  const tb = find('POINTS_RULE', 'tiebreak');
  const roundsRaw = rules.filter((r) => r.type === 'CHASE_ROUND').sort((a, b) => (a.firstRace ?? 0) - (b.firstRace ?? 0));
  const bonuses: BonusDef[] = rules
    .filter((r) => r.type === 'POINTS_BONUS')
    .map((r) => ({ ruleId: r.ruleId, ledger: r.ledger ?? 'championship', value: r.value ?? 0, firstRace: r.firstRace, lastRace: r.lastRace, details: r.details ?? '' }));
  const bonus = (id: string) => bonuses.find((b) => b.ruleId === id)?.value ?? 0;

  let format: FormatKind = 'cumulative';
  const cf = info.championshipFormat;
  if (cf) {
    // Points & playoffs CSV: championship_format is authoritative.
    if (cf === 'elimination_playoffs') format = 'elimination';
    else if (cf === 'cumulative_chase_with_wild_cards') format = 'chase_wildcard';
    else if (cf === 'cumulative_chase') format = rules.some((r) => r.type === 'CHASE_SEED') ? 'chase_cumulative' : 'chase_reset';
    else if (cf === 'season_long_points') format = 'cumulative';
    else throw new Error(`Unknown championship_format ${cf} for ${season} ${series}`);
  } else if (roundsRaw.some((r) => r.ruleId.startsWith('elimination_round'))) format = 'elimination';
  else if (roundsRaw.some((r) => r.ruleId === 'chase')) {
    if (rules.some((r) => r.type === 'CHASE_SEED')) format = 'chase_cumulative';
    else if (q?.details && /wild card/i.test(q.details)) format = 'chase_wildcard';
    else format = 'chase_reset';
  }
  const winAndIn: WinAndIn = (info.winAndIn as WinAndIn | null) ??
    (format === 'elimination' ? 'eligible_wins_prioritized' : format === 'chase_wildcard' ? 'wild_cards_only' : format === 'cumulative' ? 'no_postseason' : 'points_qualification');

  const rounds: RoundDef[] = roundsRaw.map((r) => ({
    ruleId: r.ruleId,
    name: r.roundName ?? r.ruleId,
    firstRace: r.firstRace ?? 1,
    lastRace: r.lastRace ?? info.scheduledRaces,
    qualifiers: r.qualifiers ?? 0,
    advance: r.advance ?? 0,
    resetBase: r.resetBase ?? 0,
    final: r.ruleId === 'title_final',
    details: r.details ?? '',
  }));

  const finalRound = rounds.find((r) => r.final);
  let finaleSuppress: RuleProfile['finaleSuppress'] = 'none';
  if (finalRound) {
    if (/stage points and playoff/i.test(finalRound.details)) finaleSuppress = 'stage_and_playoff';
    else if (/win and lap/i.test(finalRound.details)) finaleSuppress = 'win_and_lap_bonuses';
  }

  const seedRule = bonuses.find((b) => b.ruleId === 'seeding_per_regular_season_win');
  const tbDetails = tb?.details ?? '';
  const tiebreak: TiebreakKind = /Events entered|Current-year starts/i.test(tbDetails)
    ? 'arca'
    : /Chase title ties|in the Chase/i.test(tbDetails)
      ? 'chase_countback'
      : series === 'ARCA'
        ? 'arca'
        : 'countback';

  const winnerTop = q?.details?.match(/(?:inside|in) the top (\d+)/i);
  const limit = find('POINTS_RULE', 'cross_series_entry_limit')?.details?.match(/limited to (\d+)/i);
  const rsFinish = rules.filter((r) => r.type === 'REGULAR_SEASON_BONUS').sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const seeds = rules.filter((r) => r.type === 'CHASE_SEED').sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const ownerRule = find('POINTS_RULE', 'owner_playoffs');

  const profile: RuleProfile = {
    season,
    series,
    seriesName: info.seriesName,
    scheduledRaces: info.scheduledRaces,
    regularSeasonRaces: format === 'cumulative' ? info.scheduledRaces : info.regularSeasonRaces,
    gridTarget: info.gridTarget,
    format,
    winAndIn,
    finish: table(ds, season, series, 'FINISH_POINTS') ?? [1],
    stage: table(ds, season, series, 'STAGE_POINTS'),
    duel: table(ds, season, series, 'DUEL_POINTS'),
    qualify: table(ds, season, series, 'QUALIFY_POINTS'),
    bonuses,
    rsFinishPlayoff: rsFinish.length ? rsFinish.map((r) => r.value ?? 0) : null,
    chaseSeedReset: seeds.length ? seeds.map((r) => r.value ?? 0) : null,
    rounds,
    qualifiers: q?.qualifiers ?? 0,
    protectLeader: !!q?.details && /leader is protected/i.test(q.details),
    winnerTopN: info.minPointsRankForWin ?? (winnerTop ? Number(winnerTop[1]) : null),
    winsPriority: winAndIn === 'eligible_wins_prioritized',
    wildcards: format === 'chase_wildcard' ? 2 : 0,
    seedPerWin: seedRule?.value ?? 0,
    seedWinsTopTenOnly: !!seedRule && /top ten/i.test(seedRule.details),
    playoffPerWin: bonus('race_win_playoff'),
    playoffPerStageWin: bonus('stage_win_playoff'),
    finaleSuppress,
    declaration: !!elig?.details && /declares/i.test(elig.details),
    crossSeriesLimit: limit ? Number(limit[1]) : null,
    tiebreak,
    ownerIncludesRsLeader: !!ownerRule?.details && /regular-season owner champion (is among the qualifiers|earns a playoff berth)/i.test(ownerRule.details),
    registry: [],
    sourceNotes: [],
  };
  profile.registry = rules.map((r) => ({
    ruleId: r.ruleId,
    type: r.type,
    status: r.ruleStatus,
    details: r.details ?? '',
    sourceUrl: r.sourceUrl,
    implemented: describe(r, profile),
  }));
  profile.sourceNotes = rules.filter((r) => r.ruleStatus).map((r) => `${r.ruleId}: ${r.ruleStatus} — ${r.details ?? ''}`);
  (profile as any).__ds = ds;
  cache.set(key, profile);
  return profile;
}

export function finishPoints(p: RuleProfile, pos: number): number {
  if (pos <= p.finish.length) return p.finish[pos - 1];
  return p.finish[p.finish.length - 1] ?? 0;
}

export function bonusValue(p: RuleProfile, id: string): number {
  return p.bonuses.find((b) => b.ruleId === id)?.value ?? 0;
}

export function formatLabel(p: RuleProfile): string {
  switch (p.format) {
    case 'cumulative':
      return 'Full-season points championship';
    case 'chase_reset':
      return `${p.qualifiers}-driver Chase with points reset`;
    case 'chase_wildcard':
      return `${p.qualifiers}-driver Chase with wild cards`;
    case 'elimination':
      return `${p.qualifiers}-driver elimination playoffs`;
    case 'chase_cumulative':
      return `${p.qualifiers}-driver cumulative Chase`;
  }
}

export function hasPostseason(p: RuleProfile): boolean {
  return p.format !== 'cumulative';
}

/** First race index of the postseason (null when the series has none). */
export function postseasonOpener(p: RuleProfile): number | null {
  return hasPostseason(p) ? p.regularSeasonRaces + 1 : null;
}

export function roundForRace(p: RuleProfile, raceIndex: number) {
  return p.rounds.find((r) => raceIndex >= r.firstRace && raceIndex <= r.lastRace) ?? null;
}

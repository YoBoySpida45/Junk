// CSV import: reads every record_type of the supplied dataset into typed
// structures. Blank fields become `null` (never 0). car_number stays text.
import Papa from 'papaparse';
import { BerRef, Era, ERAS, SERIES, SeriesId, Skills } from './types';

export type RawRow = Record<string, string>;

export interface MethodRow {
  ruleId: string;
  details: string;
  sourceUrl: string | null;
}

export interface SeasonRow {
  season: Era;
  series: SeriesId;
  seriesName: string;
  scheduledRaces: number;
  regularSeasonRaces: number;
  gridTarget: number;
  gridTargetBasis: string | null;
  fullTimeDriverCount: number | null;
  fullTimeEntryCount: number | null;
  rosteredSeedSlots: number | null;
  generateCount: number | null;
  sourceUrl: string | null;
  secondaryUrl: string | null;
  details: string | null;
  /** From the points & playoffs CSV (null when only the main CSV is loaded). */
  championshipFormat: string | null;
  winAndIn: string | null;
  minPointsRankForWin: number | null;
  playoffField: number | null;
}

export interface DriverRow {
  season: Era;
  series: SeriesId;
  seriesName: string;
  driverId: string;
  name: string;
  carNumber: string;
  team: string;
  manufacturer: string;
  rosterStatus: string | null;
  starts: number | null;
  scheduledRaces: number | null;
  regularSeasonRaces: number | null;
  startsSharePct: number | null;
  pointsEligible: boolean | null;
  rank: number | null;
  officialPoints: number | null;
  wins: number | null;
  top5: number | null;
  top10: number | null;
  poles: number | null;
  avgStart: number | null;
  avgFinish: number | null;
  dnfs: number | null;
  lapsLed: number | null;
  primaryEntryStarts: number | null;
  otherEntries: string | null;
  overall: number | null;
  skills: Skills;
  ratingBasis: string | null;
  shortTrackStarts: number | null;
  superspeedwayStarts: number | null;
  roadStarts: number | null;
  age: number | null;
  birthDate: string | null;
  potential: number | null;
  devRate: number | null;
  peakAge: number | null;
  retirementAge: number | null;
  declineRate: number | null;
  ageBasis: string | null;
  peakBasis: string | null;
  peakObservedYear: number | null;
  retirementBasis: string | null;
  careerStartsBefore: number | null;
  lastObservedYear: number | null;
  ber: BerRef;
  knownResults: number | null;
  qualifyingGridRecords: number | null;
  sources: Record<string, string>;
}

export interface EntryRow {
  recordType: 'ENTRY' | 'FILL_ENTRY';
  season: Era;
  series: SeriesId;
  seriesName: string;
  carNumber: string;
  team: string;
  manufacturer: string;
  entryStatus: string | null;
  scheduledRaces: number | null;
  entryStarts: number | null;
  entryStartsEstimate: number | null;
  rotationRaw: string | null;
  rotation: { name: string; starts: number | null }[];
  ber: BerRef;
  fillPriority: number | null;
  entryStatsBasis: string | null;
  details: string | null;
}

export type PointsTableType = 'FINISH_POINTS' | 'STAGE_POINTS' | 'DUEL_POINTS' | 'QUALIFY_POINTS';
export type RuleType = 'POINTS_RULE' | 'POINTS_BONUS' | 'REGULAR_SEASON_BONUS' | 'CHASE_SEED' | 'CHASE_ROUND';

export interface PointsRow {
  type: PointsTableType;
  season: Era;
  series: SeriesId;
  rank: number;
  ruleId: string;
  ledger: string | null;
  value: number;
  details: string | null;
  sourceUrl: string | null;
}

export interface RuleRow {
  type: RuleType;
  season: Era;
  series: SeriesId;
  ruleId: string;
  ledger: string | null;
  value: number | null;
  rank: number | null;
  roundName: string | null;
  firstRace: number | null;
  lastRace: number | null;
  qualifiers: number | null;
  advance: number | null;
  resetBase: number | null;
  ruleStatus: string | null;
  details: string | null;
  sourceUrl: string | null;
  secondaryUrl: string | null;
}

export interface Dataset {
  rowCount: number;
  methods: MethodRow[];
  seasons: SeasonRow[];
  autoGenerate: SeasonRow[];
  drivers: DriverRow[];
  entries: EntryRow[];
  fills: EntryRow[];
  points: PointsRow[];
  rules: RuleRow[];
  /** Worked EXAMPLE rows from the points CSV: shown in rule details, never scored. */
  examples: { season: Era; series: SeriesId; ruleId: string; value: number | null; details: string }[];
  /** Which file supplied the scoring tables and playoff rules. */
  pointsSource: string;
  unknownRecordTypes: string[];
}

export const MAIN_CSV = 'nascar_simulator_2008_2012_2016_2019_2026.csv';
export const POINTS_CSV = 'nascar_points_and_playoffs_2008_2012_2016_2019_2026.csv';

const str = (v: string | undefined): string | null => {
  if (v === undefined) return null;
  const t = v.trim();
  return t === '' ? null : t;
};
export const num = (v: string | undefined): number | null => {
  const s = str(v);
  if (s === null) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const req = (v: number | null, fallback: number) => (v === null ? fallback : v);

function era(v: string): Era {
  const n = Number(v);
  if (!ERAS.includes(n as Era)) throw new Error(`Unknown season ${v}`);
  return n as Era;
}
function series(v: string): SeriesId {
  if (!SERIES.includes(v as SeriesId)) throw new Error(`Unknown series ${v}`);
  return v as SeriesId;
}

function ber(r: RawRow): BerRef {
  return {
    match: str(r.ber_match),
    url: str(r.ber_asset_url),
    title: str(r.ber_asset_title),
    series: str(r.ber_asset_series),
    year: num(r.ber_asset_year),
    categoryUrl: str(r.ber_category_url),
  };
}

/** "Corey Heim (6) | Brandon Jones (4)" -> [{name, starts}] ; names may contain commas. */
export function parseRotation(raw: string | null): { name: string; starts: number | null }[] {
  if (!raw) return [];
  return raw
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(.*?)\s*\((\d+)\)\s*$/);
      return m ? { name: m[1].trim(), starts: Number(m[2]) } : { name: p, starts: null };
    });
}

function seasonRow(r: RawRow): SeasonRow {
  return {
    season: era(r.season),
    series: series(r.series_id),
    seriesName: r.series_name.trim(),
    scheduledRaces: req(num(r.scheduled_races), 0),
    regularSeasonRaces: req(num(r.regular_season_races), req(num(r.scheduled_races), 0)),
    gridTarget: req(num(r.grid_target), 0),
    gridTargetBasis: str(r.grid_target_basis),
    fullTimeDriverCount: num(r.full_time_driver_count),
    fullTimeEntryCount: num(r.full_time_entry_count),
    rosteredSeedSlots: num(r.rostered_seed_slots),
    generateCount: num(r.generate_count),
    sourceUrl: str(r.source_url),
    secondaryUrl: str(r.secondary_source_url),
    details: str(r.details),
    championshipFormat: null,
    winAndIn: null,
    minPointsRankForWin: null,
    playoffField: null,
  };
}

function driverRow(r: RawRow): DriverRow {
  const sk = (k: string) => req(num(r[k]), 50);
  const sources: Record<string, string> = {};
  for (const k of ['stats_source_url', 'roster_source_url', 'bio_source_url', 'retirement_source_url', 'source_url', 'secondary_source_url']) {
    const v = str(r[k]);
    if (v) sources[k] = v;
  }
  const pe = str(r.points_eligible);
  return {
    season: era(r.season),
    series: series(r.series_id),
    seriesName: r.series_name.trim(),
    driverId: r.driver_id.trim(),
    name: r.driver.trim(),
    carNumber: r.car_number.trim(), // text, never numeric
    team: r.team.trim(),
    manufacturer: r.manufacturer.trim(),
    rosterStatus: str(r.roster_status),
    starts: num(r.starts),
    scheduledRaces: num(r.scheduled_races),
    regularSeasonRaces: num(r.regular_season_races),
    startsSharePct: num(r.starts_share_pct),
    pointsEligible: pe === null ? null : pe === '1',
    rank: num(r.rank),
    officialPoints: num(r.official_points),
    wins: num(r.wins),
    top5: num(r.top5),
    top10: num(r.top10),
    poles: num(r.poles),
    avgStart: num(r.avg_start),
    avgFinish: num(r.avg_finish),
    dnfs: num(r.dnfs),
    lapsLed: num(r.laps_led),
    primaryEntryStarts: num(r.primary_entry_starts),
    otherEntries: str(r.other_entries),
    overall: num(r.overall_ovr),
    skills: {
      racePace: sk('race_pace'),
      qualifying: sk('qualifying'),
      racecraft: sk('racecraft'),
      consistency: sk('consistency'),
      raceCompletion: sk('race_completion'),
      shortTrack: sk('short_track'),
      superspeedway: sk('superspeedway'),
      roadCourse: sk('road_course'),
    },
    ratingBasis: str(r.rating_basis),
    shortTrackStarts: num(r.short_track_starts),
    superspeedwayStarts: num(r.superspeedway_starts),
    roadStarts: num(r.road_starts),
    age: num(r.age_at_season_end),
    birthDate: str(r.birth_date),
    potential: num(r.potential_ovr),
    devRate: num(r.development_pts_per_year),
    peakAge: num(r.peak_age),
    retirementAge: num(r.retirement_age),
    declineRate: num(r.decline_pts_per_year),
    ageBasis: str(r.age_basis),
    peakBasis: str(r.peak_basis),
    peakObservedYear: num(r.peak_observed_year),
    retirementBasis: str(r.retirement_basis),
    careerStartsBefore: num(r.career_starts_before_season),
    lastObservedYear: num(r.last_observed_stock_car_year),
    ber: ber(r),
    knownResults: num(r.known_results),
    qualifyingGridRecords: num(r.qualifying_grid_records),
    sources,
  };
}

function entryRow(r: RawRow): EntryRow {
  const rotationRaw = str(r.driver_rotation);
  return {
    recordType: r.record_type === 'FILL_ENTRY' ? 'FILL_ENTRY' : 'ENTRY',
    season: era(r.season),
    series: series(r.series_id),
    seriesName: r.series_name.trim(),
    carNumber: r.car_number.trim(),
    team: r.team.trim(),
    manufacturer: r.manufacturer.trim(),
    entryStatus: str(r.entry_status),
    scheduledRaces: num(r.scheduled_races),
    entryStarts: num(r.entry_starts),
    entryStartsEstimate: num(r.entry_starts_estimate),
    rotationRaw,
    rotation: parseRotation(rotationRaw),
    ber: ber(r),
    fillPriority: num(r.fill_priority),
    entryStatsBasis: str(r.entry_stats_basis),
    details: str(r.details),
  };
}

export function parseCsv(text: string): RawRow[] {
  const res = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: true });
  if (res.errors.length) {
    const fatal = res.errors.filter((e) => e.type !== 'FieldMismatch');
    if (fatal.length) throw new Error(`CSV parse error: ${fatal[0].message} (row ${fatal[0].row})`);
  }
  return res.data;
}

export function buildDataset(text: string, pointsText?: string): Dataset {
  const rows = parseCsv(text);
  const ds: Dataset = {
    rowCount: rows.length,
    methods: [],
    seasons: [],
    autoGenerate: [],
    drivers: [],
    entries: [],
    fills: [],
    points: [],
    rules: [],
    examples: [],
    pointsSource: MAIN_CSV,
    unknownRecordTypes: [],
  };
  for (const r of rows) {
    const t = r.record_type?.trim();
    switch (t) {
      case 'METHOD':
        ds.methods.push({ ruleId: r.rule_id.trim(), details: r.details ?? '', sourceUrl: str(r.source_url) });
        break;
      case 'SEASON':
        ds.seasons.push(seasonRow(r));
        break;
      case 'AUTO_GENERATE':
        ds.autoGenerate.push(seasonRow(r));
        break;
      case 'DRIVER':
        ds.drivers.push(driverRow(r));
        break;
      case 'ENTRY':
        ds.entries.push(entryRow(r));
        break;
      case 'FILL_ENTRY':
        ds.fills.push(entryRow(r));
        break;
      case 'FINISH_POINTS':
      case 'STAGE_POINTS':
      case 'DUEL_POINTS':
      case 'QUALIFY_POINTS':
        ds.points.push(pointsRow(t, r));
        break;
      case 'POINTS_RULE':
      case 'POINTS_BONUS':
      case 'REGULAR_SEASON_BONUS':
      case 'CHASE_SEED':
      case 'CHASE_ROUND':
        ds.rules.push(ruleRow(t, r));
        break;
      default:
        if (t && !ds.unknownRecordTypes.includes(t)) ds.unknownRecordTypes.push(t);
    }
  }
  if (pointsText) applyPointsCsv(ds, pointsText);
  return ds;
}

function pointsRow(t: PointsTableType, r: RawRow): PointsRow {
  return {
    type: t,
    season: era(r.season),
    series: series(r.series_id),
    rank: req(num(r.rank), 0),
    ruleId: r.rule_id.trim(),
    ledger: str(r.ledger),
    value: req(num(r.point_value), 0),
    details: str(r.details),
    sourceUrl: str(r.source_url),
  };
}

function ruleRow(t: RuleType, r: RawRow): RuleRow {
  return {
    type: t,
    season: era(r.season),
    series: series(r.series_id),
    ruleId: r.rule_id.trim(),
    ledger: str(r.ledger),
    value: num(r.point_value),
    rank: num(r.rank),
    roundName: str(r.round_name),
    firstRace: num(r.first_race),
    lastRace: num(r.last_race),
    qualifiers: num(r.qualifiers),
    advance: num(r.advance),
    resetBase: num(r.reset_base),
    ruleStatus: str(r.rule_status),
    details: str(r.details),
    sourceUrl: str(r.source_url),
    secondaryUrl: str(r.secondary_source_url),
  };
}

/**
 * The points & playoffs CSV is the authority for scoring tables and
 * championship rules. Its rows replace the main CSV's rule rows for every
 * season/series it covers, and its SEASON rows add the championship format,
 * the win-and-in policy and the points rank a winner needs.
 */
export function applyPointsCsv(ds: Dataset, text: string) {
  const rows = parseCsv(text);
  const points: PointsRow[] = [];
  const rules: RuleRow[] = [];
  const covered = new Set<string>();
  for (const r of rows) {
    const t = r.record_type?.trim();
    switch (t) {
      case 'METHOD':
        ds.methods.push({ ruleId: `points_csv:${r.rule_id.trim()}`, details: r.details ?? '', sourceUrl: str(r.source_url) });
        break;
      case 'SEASON': {
        const se = era(r.season);
        const sr = series(r.series_id);
        covered.add(`${se}|${sr}`);
        const row = ds.seasons.find((x) => x.season === se && x.series === sr);
        if (!row) throw new Error(`Points CSV has ${se} ${sr}, which the main CSV does not.`);
        const races = num(r.season_races);
        const rs = num(r.regular_season_races);
        if (races !== null && races !== row.scheduledRaces) throw new Error(`Race count differs for ${se} ${sr}: ${races} vs ${row.scheduledRaces}`);
        if (rs !== null) row.regularSeasonRaces = rs;
        row.championshipFormat = str(r.championship_format);
        row.winAndIn = str(r.win_and_in);
        row.minPointsRankForWin = num(r.min_points_rank_for_win);
        row.playoffField = num(r.playoff_field);
        if (str(r.series_name)) row.seriesName = r.series_name.trim();
        break;
      }
      case 'FINISH_POINTS':
      case 'STAGE_POINTS':
      case 'DUEL_POINTS':
      case 'QUALIFY_POINTS':
        points.push(pointsRow(t, r));
        break;
      case 'POINTS_RULE':
      case 'POINTS_BONUS':
      case 'REGULAR_SEASON_BONUS':
      case 'CHASE_SEED':
      case 'CHASE_ROUND':
        rules.push(ruleRow(t, r));
        break;
      case 'EXAMPLE':
        ds.examples.push({ season: era(r.season), series: series(r.series_id), ruleId: r.rule_id.trim(), value: num(r.point_value), details: r.details ?? '' });
        break;
      default:
        if (t && !ds.unknownRecordTypes.includes(t)) ds.unknownRecordTypes.push(t);
    }
  }
  const keep = (x: { season: Era; series: SeriesId }) => !covered.has(`${x.season}|${x.series}`);
  ds.points = [...ds.points.filter(keep), ...points];
  ds.rules = [...ds.rules.filter(keep), ...rules];
  ds.pointsSource = POINTS_CSV;
}

export interface ValidationReport {
  ok: boolean;
  combos: { season: Era; series: SeriesId; drivers: number; entries: number; fills: number; finishRows: number; seriesName: string }[];
  problems: string[];
}

/** Validate the 20 season/series combinations. */
export function validateDataset(ds: Dataset): ValidationReport {
  const problems: string[] = [];
  const combos: ValidationReport['combos'] = [];
  for (const s of ERAS) {
    for (const se of SERIES) {
      const season = ds.seasons.find((x) => x.season === s && x.series === se);
      if (!season) {
        problems.push(`Missing SEASON row for ${s} ${se}`);
        continue;
      }
      const drivers = ds.drivers.filter((x) => x.season === s && x.series === se);
      const entries = ds.entries.filter((x) => x.season === s && x.series === se);
      const fills = ds.fills.filter((x) => x.season === s && x.series === se);
      const finishRows = ds.points.filter((x) => x.season === s && x.series === se && x.type === 'FINISH_POINTS').length;
      if (!ds.autoGenerate.find((x) => x.season === s && x.series === se)) problems.push(`Missing AUTO_GENERATE for ${s} ${se}`);
      if (!drivers.length) problems.push(`No DRIVER rows for ${s} ${se}`);
      if (!finishRows) problems.push(`No FINISH_POINTS for ${s} ${se}`);
      if (season.scheduledRaces <= 0) problems.push(`Invalid race count for ${s} ${se}`);
      combos.push({ season: s, series: se, drivers: drivers.length, entries: entries.length, fills: fills.length, finishRows, seriesName: season.seriesName });
    }
  }
  if (combos.length !== 20) problems.push(`Expected 20 season/series combinations, found ${combos.length}`);
  return { ok: problems.length === 0, combos, problems };
}

export function seasonInfo(ds: Dataset, season: Era, s: SeriesId): SeasonRow {
  const r = ds.seasons.find((x) => x.season === season && x.series === s);
  if (!r) throw new Error(`No season row ${season} ${s}`);
  return r;
}

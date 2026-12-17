// Part-time cars and where young drivers come from.
//
// - Cup and O'Reilly part-time cars without a regular driver are "ride-share"
//   seats: drivers from the series below rotate through them (O'Reilly regulars
//   in Cup; Truck, and ARCA drivers good enough to skip a step, in O'Reilly).
//   They keep their own full-time rides. Truck and ARCA part-time cars still get
//   generated drivers.
// - Real drivers who only appear in a later CSV year enter an older career as
//   rookies: at 18 in ARCA or Trucks (or at their age when the career starts, if
//   18-23), with starter ratings and their real ceiling, and develop from there.
import { Dataset, DriverRow } from './dataset';
import { salaryFor } from './econ';
import { MIN_AGE } from './eligibility';
import { isPlayerOrg } from './finance';
import { normName } from './identity';
import { driverLevel, LEVEL, seriesOvrs } from './market';
import { completeSeriesSkills, driverOvr, ovr, SERIES_OFFSET, skillsForOvr } from './ratings';
import { clamp, Rng } from './rng';
import { ruleProfile } from './rules';
import { CareerState, eraForYear } from './state';
import { Driver, Entry, Era, SeriesId } from './types';
import { addContract, makeFictionalDriver, modelRetirement, ratingNorm } from './world';

/** Series whose part-time cars are run by drivers from below, and where those drivers come from. */
export const RIDE_SHARE_FROM: Partial<Record<SeriesId, SeriesId[]>> = { CUP: ['OREILLY'], OREILLY: ['TRUCK', 'ARCA'] };
export const usesRideShare = (s: SeriesId) => !!RIDE_SHARE_FROM[s];

/**
 * Staff one ride-share car for the running season: two or three drivers from
 * the series below, each with a share of the races (after any part-timers the
 * car already has). Returns the drivers chosen.
 */
export function staffRideShare(state: CareerState, ds: Dataset, e: Entry, rng: Rng, maxDrivers = 3): Driver[] {
  const year = state.year;
  const n = ruleProfile(ds, eraForYear(year), e.series).scheduledRaces;
  const pool = rideSharePool(state, e, rng);
  const k = Math.min(pool.length, Math.max(1, Math.min(maxDrivers, rng.chance(0.55) ? 3 : 2)));
  const picks: Driver[] = [];
  for (let i = 0; i < k; i++) {
    const window = Math.min(pool.length, 10);
    const j = rng.int(0, window - 1);
    picks.push(pool.splice(j, 1)[0].d);
  }
  if (!picks.length) {
    // Nobody below is free: fall back to a labeled generated driver.
    const used = new Set(Object.values(state.drivers).map((d) => d.name));
    const id = `gen-${year}-${e.series}-${e.number}-rs`;
    const d = state.drivers[id] ?? makeFictionalDriver(Rng.from(state.seed, 'rsfill', id), used, { series: e.series, year, id, ageMin: 22, ageMax: 32, ovrMin: ratingNorm(ds, e.series, 0.03), ovrMax: ratingNorm(ds, e.series, 0.25), note: 'Generated for a part-time car when no lower-series driver was free' });
    state.drivers[id] = d;
    picks.push(d);
  }
  const keep = e.guests.filter((g) => !picks.some((p) => p.id === g.driverId));
  const booked = keep.reduce((s, g) => s + g.races, 0);
  const left = Math.max(picks.length, n - booked);
  const share = Math.floor(left / picks.length);
  e.driverId = picks[0].id;
  e.guests = [...keep, ...picks.slice(1).map((d) => ({ driverId: d.id, races: share }))];
  for (const [i, d] of picks.entries()) {
    const races = i === 0 ? left - share * (picks.length - 1) : share;
    addContract(state, {
      driverId: d.id,
      orgId: e.orgId,
      series: e.series,
      entryId: e.id,
      role: 'part_time',
      salary: Math.round(salaryFor(e.series, driverOvr(d, e.series)) * 0.35 * (races / Math.max(1, n)) * 2),
      startYear: year,
      endYear: year,
      guaranteed: false,
      incentive: 0,
      seeded: true,
    });
  }
  return picks;
}

/**
 * The level a driver has raced at, not just signed for: a full season or near
 * it in a series, or the CSV's own data. A driver who moved up this offseason
 * has not proven the new level yet.
 */
function provenLevel(d: Driver): number {
  let lv = -1;
  for (const c of d.careerLines) if (c.starts >= 8) lv = Math.max(lv, LEVEL[c.series]);
  if (!d.fictional) for (const s of d.observedSeries) lv = Math.max(lv, LEVEL[s]);
  return lv < 0 ? Math.min(LEVEL[d.homeSeries], driverLevel(d)) : lv;
}

/**
 * Who could drive a ride-share car: drivers based in a lower series (a ride
 * there this season counts for more), not already racing in this series, and
 * close enough on the ladder. ARCA drivers need to be decent for O'Reilly.
 */
function rideSharePool(state: CareerState, e: Entry, rng: Rng): { d: Driver; score: number }[] {
  const lvl = LEVEL[e.series];
  const inSeries = new Set<string>();
  const seatOf = new Map<string, Entry>();
  for (const x of Object.values(state.entries)) {
    if (!x.active) continue;
    if (x.series === e.series) {
      if (x.driverId) inSeries.add(x.driverId);
      for (const g of x.guests) inSeries.add(g.driverId);
    } else if (x.driverId && !x.rideShare && LEVEL[x.series] < lvl && !seatOf.has(x.driverId)) seatOf.set(x.driverId, x);
  }
  const mine = isPlayerOrg(state, e.orgId);
  const ovrs = seriesOvrs(state, e.series);
  const floor = ovrs.length ? ovrs[Math.floor(ovrs.length * 0.15)] : 0;
  const pool: { d: Driver; score: number }[] = [];
  for (const d of Object.values(state.drivers).sort((a, b) => a.id.localeCompare(b.id))) {
    if (d.retired || inSeries.has(d.id) || d.age < MIN_AGE[e.series] || LEVEL[d.homeSeries] >= lvl) continue;
    const seat = seatOf.get(d.id);
    // AI teams do not borrow the player's drivers.
    if (!mine && seat && isPlayerOrg(state, seat.orgId)) continue;
    // Generated drivers need a season behind them first.
    if (d.fictional && !d.careerLines.length) continue;
    const ovr = driverOvr(d, e.series);
    const gap = lvl - provenLevel(d);
    if (gap >= 3) continue; // nobody from ARCA straight into a Cup car
    // Two steps up (Truck to Cup, ARCA to O'Reilly) is for real drivers who would not be out of place.
    if (gap === 2 && (d.fictional || (lvl === 3 && ovr < floor))) continue;
    const score = ovr + (seat ? 4 : 0) + (d.age <= 25 ? 3 : 0) + (d.fictional ? 0 : 3) - (gap === 2 ? 4 : 0) + rng.normal(0, 3);
    pool.push({ d, score });
  }
  return pool.sort((a, b) => b.score - a.score || a.d.id.localeCompare(b.d.id));
}

/** Staff every ride-share car that has no driver for the running season. */
export function staffRideShares(state: CareerState, ds: Dataset): string[] {
  const log: string[] = [];
  const ents = Object.values(state.entries)
    .filter((e) => e.active && e.rideShare && !e.driverId)
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const [i, e] of ents.entries()) {
    // Spread the drivers below across every part-time car of the series.
    const rng = Rng.from(state.seed, 'rideshare', state.year, e.id);
    const left = ents.slice(i).filter((x) => x.series === e.series).length;
    const maxDrivers = clamp(Math.floor(rideSharePool(state, e, rng).length / left), 1, 3);
    const picks = staffRideShare(state, ds, e, rng, maxDrivers);
    log.push(`${state.orgs[e.orgId]?.name ?? 'Team'} #${e.number} (${e.series}, part-time): ${picks.map((d) => `${d.name} (${d.homeSeries})`).join(', ')}.`);
  }
  return log;
}

// ------------------------------------------------------------- rookies

export interface FutureDriver {
  /** The driver's row in the first later CSV year they appear in. */
  row: DriverRow;
  birthYear: number;
  /** Their best potential in the later data, on the Cup scale. */
  cupPotential: number;
}

const FUTURE = new WeakMap<Dataset, Map<number, FutureDriver[]>>();

/** Real drivers who appear in the CSV only after a career's start year, with birth years. */
export function futureDrivers(ds: Dataset, startEra: Era): FutureDriver[] {
  let byEra = FUTURE.get(ds);
  if (!byEra) FUTURE.set(ds, (byEra = new Map()));
  const hit = byEra.get(startEra);
  if (hit) return hit;
  const startRows = ds.drivers.filter((r) => r.season === startEra);
  const present = new Set([...startRows.map((r) => normName(r.name)), ...startRows.map((r) => r.driverId)]);
  const groups = new Map<string, DriverRow[]>();
  const later = ds.drivers.filter((r) => r.season > startEra).sort((a, b) => a.season - b.season || (b.starts ?? 0) - (a.starts ?? 0) || a.driverId.localeCompare(b.driverId));
  for (const r of later) {
    const key = normName(r.name);
    if (present.has(key) || present.has(r.driverId)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const out: FutureDriver[] = [];
  for (const rows of groups.values()) {
    const row = rows[0];
    const birthYear = row.birthDate ? Number(row.birthDate.slice(0, 4)) : row.age !== null ? row.season - row.age : NaN;
    if (!Number.isFinite(birthYear)) continue;
    // Only drivers who came up young: someone first seen in their late twenties or later
    // (a road racer or a celebrity switching to stock cars) was not a teenage prospect.
    if (row.season - birthYear > 27) continue;
    const cupPotential = Math.max(...rows.map((r) => (r.potential ?? r.overall ?? ovr(r.skills)) - SERIES_OFFSET[r.series]));
    out.push({ row, birthYear, cupPotential });
  }
  out.sort((a, b) => a.row.driverId.localeCompare(b.row.driverId));
  byEra.set(startEra, out);
  return out;
}

export const ROOKIE_AGE = 18;
export const ROOKIE_MAX_AGE = 23;

/** A real future driver as a rookie in `series` for `year`, with starter ratings. */
export function makeRookie(ds: Dataset, f: FutureDriver, series: SeriesId, year: number, rng: Rng): Driver {
  const age = year - f.birthYear;
  const p = f.row;
  // Starter ratings: the lower end of the series, a little higher for older rookies.
  const q = clamp(0.1 + 0.06 * (age - ROOKIE_AGE) + rng.range(-0.04, 0.08), 0.04, 0.5);
  const target = Math.round(ratingNorm(ds, series, q));
  const sk = skillsForOvr(target, () => rng.normal(0, 4));
  const peakAge = p.peakAge ?? 30;
  const ret = modelRetirement(p.driverId, age, peakAge, p.retirementAge, p.retirementBasis);
  return {
    id: p.driverId,
    name: p.name,
    fictional: false,
    historical: true,
    birthYear: f.birthYear,
    age,
    skills: completeSeriesSkills({ [series]: sk }),
    observedSeries: [series],
    homeSeries: series,
    declaredSeries: series,
    pointsEligible: true,
    potential: clamp(Math.round(f.cupPotential + SERIES_OFFSET[series]), target + 3, 99),
    devRate: Math.max(1.3, p.devRate ?? 1.8),
    declineRate: p.declineRate ?? 0.6,
    peakAge,
    retirementAge: ret.age,
    csvRetirementAge: ret.replaced ? p.retirementAge : null,
    retired: false,
    retiredYear: null,
    morale: 70,
    experience: 0,
    trackSamples: { short: 0, superspeedway: 0, road: 0 },
    basis: { age: p.ageBasis ?? 'CSV birth date', peak: p.peakBasis ?? 'unknown', retirement: ret.basis, rating: `starter rating: enters at ${age}, before the ${p.season} data` },
    ber: null,
    careerLines: [],
    ratingLog: [],
    generatedNote: `Real driver from the ${p.season} data (${p.seriesName}), entering in ${year} as a rookie at ${age} with starter ratings. Their real potential is kept.`,
    cupPotential: f.cupPotential,
    rookieFrom: p.season,
  };
}

function known(state: CareerState): Set<string> {
  const s = new Set<string>();
  for (const d of Object.values(state.drivers)) {
    s.add(d.id);
    s.add(normName(d.name));
  }
  return s;
}

/** Rookies of a given age range for a year who are not in the career yet. */
export function rookiesFor(state: CareerState, ds: Dataset, year: number, minAge: number, maxAge: number): FutureDriver[] {
  const have = known(state);
  return futureDrivers(ds, state.startEra).filter((f) => {
    const age = year - f.birthYear;
    return age >= minAge && age <= maxAge && !have.has(f.row.driverId) && !have.has(normName(f.row.name));
  });
}

/** Home series for a rookie with no seat: ARCA at 18-19 most of the time, Trucks more often when older. */
export function rookieSeries(age: number, rng: Rng): SeriesId {
  return rng.chance(age <= 19 ? 0.7 : 0.35) ? 'ARCA' : 'TRUCK';
}

/**
 * Offseason: real drivers who turn 18 next season (or who were too young for
 * the career start and are still a rookie's age) enter the market.
 */
export function addArrivingRookies(state: CareerState, ds: Dataset): Driver[] {
  const next = state.year + 1;
  const out: Driver[] = [];
  for (const f of rookiesFor(state, ds, next, ROOKIE_AGE, ROOKIE_MAX_AGE)) {
    // Only those who were younger than 18 at the start of the career: older ones entered at creation or not at all.
    if (state.startEra - f.birthYear >= ROOKIE_AGE) continue;
    const rng = Rng.from(state.seed, 'rookie', f.row.driverId);
    const age = next - f.birthYear;
    const d = makeRookie(ds, f, rookieSeries(age, rng), next, rng);
    state.drivers[d.id] = d;
    state.offseason?.prospects.push(d.id);
    state.offseason?.log.push(`Rookie: ${d.name} (${d.age}) enters the ${d.homeSeries === 'ARCA' ? 'ARCA' : 'Truck'} ranks.`);
    out.push(d);
  }
  return out;
}

/** Real rookies without a ride this season. */
export function unseatedRookies(state: CareerState): Driver[] {
  const seated = new Set<string>();
  for (const e of Object.values(state.entries)) {
    if (!e.active) continue;
    if (e.driverId) seated.add(e.driverId);
    for (const g of e.guests) seated.add(g.driverId);
  }
  return Object.values(state.drivers)
    .filter((d) => d.rookieFrom && !d.retired && !seated.has(d.id) && d.age <= ROOKIE_MAX_AGE + 2)
    .sort((a, b) => b.potential - a.potential || a.id.localeCompare(b.id));
}

/**
 * Real rookies without a ride get part-time starts in ARCA (and Truck, for
 * those based there) part-time cars, two rookies per car at most.
 */
export function placeRookieGuests(state: CareerState, ds: Dataset): string[] {
  const log: string[] = [];
  const hosts: Record<string, Entry[]> = {};
  const load = new Map<string, number>();
  for (const series of ['ARCA', 'TRUCK'] as SeriesId[]) {
    hosts[series] = Object.values(state.entries)
      .filter((e) => e.active && e.series === series && !isPlayerOrg(state, e.orgId) && (e.fictional || e.status !== 'full_schedule' || e.fillPriority !== null))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  for (const d of unseatedRookies(state)) {
    const series: SeriesId = d.homeSeries === 'TRUCK' && d.age >= MIN_AGE.TRUCK ? 'TRUCK' : 'ARCA';
    const list = (hosts[series].length ? hosts[series] : hosts.ARCA).filter((e) => (load.get(e.id) ?? 0) < 2);
    if (!list.length) continue;
    const rng = Rng.from(state.seed, 'rookieguest', state.year, d.id);
    const e = list[rng.int(0, list.length - 1)];
    const n = ruleProfile(ds, eraForYear(state.year), e.series).scheduledRaces;
    const races = Math.min(Math.max(2, Math.floor(n / 3)), rng.int(4, 8));
    e.guests.push({ driverId: d.id, races });
    load.set(e.id, (load.get(e.id) ?? 0) + 1);
    addContract(state, { driverId: d.id, orgId: e.orgId, series: e.series, entryId: e.id, role: 'part_time', salary: 0, startYear: state.year, endYear: state.year, guaranteed: false, incentive: 0, seeded: true });
    log.push(`${d.name} gets ${races} ${e.series} starts in ${state.orgs[e.orgId]?.name ?? 'a team'}'s #${e.number}.`);
  }
  return log;
}

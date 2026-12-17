// The driver market: who teams want, who is allowed to move up, promotions
// from lower series, and transfers with buyouts (including Cup to Cup).
import { Dataset } from './dataset';
import { ECON, salaryFor } from './econ';
import { MIN_AGE } from './eligibility';
import { inbox, isPlayerOrg, post } from './finance';
import { driverOvr } from './ratings';
import { clamp, Rng } from './rng';
import { CareerState } from './state';
import { Contract, Driver, Entry, SERIES, SeriesId } from './types';

/** The ladder: ARCA → Truck → O'Reilly (Xfinity/Nationwide) → Cup. */
export const LEVEL: Record<SeriesId, number> = { ARCA: 0, TRUCK: 1, OREILLY: 2, CUP: 3 };

/** Car quality of an entry (power, handling, durability). */
export function seatQuality(state: CareerState, e: Entry): number {
  const perf = state.orgs[e.orgId]?.perf[e.series];
  return perf ? (perf.power + perf.handling + perf.durability) / 3 : 50;
}

/** Where an entry ranks in its series, 0 (weakest car) to 1 (best car). */
export function seatTier(state: CareerState, e: Entry): number {
  const q = Object.values(state.entries)
    .filter((x) => x.active && x.series === e.series)
    .map((x) => seatQuality(state, x) + state.orgs[x.orgId].reputation * 10)
    .sort((a, b) => a - b);
  const mine = seatQuality(state, e) + state.orgs[e.orgId].reputation * 10;
  if (q.length < 2) return 0.5;
  const below = q.filter((v) => v < mine).length;
  return below / (q.length - 1);
}

/** OVRs of the drivers in a series' active cars this season, sorted low to high. */
export function seriesOvrs(state: CareerState, series: SeriesId): number[] {
  return Object.values(state.entries)
    .filter((e) => e.active && !e.rideShare && e.series === series && e.driverId && state.drivers[e.driverId])
    .map((e) => driverOvr(state.drivers[e.driverId!], series))
    .sort((a, b) => a - b);
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 60;
  const i = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * The driver level a team expects for a seat: better cars look for better
 * drivers (the series' OVR spread, read at the team's rank in the series).
 */
export function expectedOvr(state: CareerState, e: Entry, ovrs = seriesOvrs(state, e.series)): number {
  return Math.round(quantile(ovrs, 0.12 + 0.78 * seatTier(state, e)));
}

/** The highest series a driver has proven themselves in (a full or near-full season, or a CSV rating there). */
export function driverLevel(d: Driver): number {
  let lv = LEVEL[d.homeSeries];
  for (const s of d.observedSeries) if (!d.fictional) lv = Math.max(lv, LEVEL[s]);
  for (const c of d.careerLines) if (c.starts >= 8) lv = Math.max(lv, LEVEL[c.series]);
  return lv;
}

/**
 * Whether a driver may take a full-time seat in a series: one step up the
 * ladder at a time. A driver clearly good enough for the series may skip one
 * step (e.g. a Truck standout straight to Cup); nobody skips two.
 */
export function ladderAllows(state: CareerState, d: Driver, series: SeriesId): boolean {
  const gap = LEVEL[series] - driverLevel(d);
  if (gap <= 1) return true;
  if (gap >= 3) return false;
  const ovrs = seriesOvrs(state, series);
  return driverOvr(d, series) >= quantile(ovrs, 0.5);
}

/** The contract that holds a driver for next season, if any. */
export function nextSeasonContract(state: CareerState, driverId: string): Contract | undefined {
  return Object.values(state.contracts).find((c) => c.driverId === driverId && c.role === 'full_time' && c.endYear > state.year);
}

/** The entry a driver is set to race for next season. */
export function nextSeasonEntry(state: CareerState, driverId: string): Entry | undefined {
  return Object.values(state.entries).find((e) => e.active && e.nextYearDriverId === driverId);
}

/** What it costs to buy a driver out of a deal for next season ($K). */
export function transferFee(state: CareerState, c: Contract | undefined): number {
  if (!c) return 0;
  const years = Math.max(1, c.endYear - state.year);
  return Math.round(Math.max(c.buyout, c.salary * (0.35 + 0.25 * years)));
}

/** A contracted driver only moves for a step up: a higher series, or a clearly better car in the same series. */
export function wantsMove(state: CareerState, d: Driver, from: Entry | undefined, to: Entry): boolean {
  if (!from) return true;
  if (LEVEL[to.series] !== LEVEL[from.series]) return LEVEL[to.series] > LEVEL[from.series];
  return seatQuality(state, to) + state.orgs[to.orgId].reputation * 10 > seatQuality(state, from) + state.orgs[from.orgId].reputation * 10 + 4;
}

export interface TransferCheck {
  ok: boolean;
  reason: string | null;
  fee: number;
  from: Entry | undefined;
  promotion: boolean;
}

/** Validates moving a driver who is signed elsewhere for next season into an open seat. */
export function checkTransfer(state: CareerState, toEntryId: string, driverId: string, salary: number, opts: { byPlayer?: boolean; ignoreOccupant?: boolean; extraCost?: number } = {}): TransferCheck {
  const fail = (reason: string): TransferCheck => ({ ok: false, reason, fee: 0, from: undefined, promotion: false });
  const o = state.offseason;
  if (state.phase !== 'offseason' || !o?.done.contracts || o.done.free_agency) return fail('Transfers happen in the offseason market, after contract review.');
  const to = state.entries[toEntryId];
  const d = state.drivers[driverId];
  if (!to?.active) return fail('Choose an active entry.');
  if (to.nextYearDriverId && !opts.ignoreOccupant) return fail(`#${to.number} already has a driver for next season.`);
  if (!d || d.retired) return fail('Driver unavailable.');
  if (d.age < MIN_AGE[to.series]) return fail(`${d.name} is too young for this series.`);
  const from = nextSeasonEntry(state, d.id);
  const c = nextSeasonContract(state, d.id);
  if (!from || !c) return fail(`${d.name} is not under contract: make a free-agent offer instead.`);
  if (from.id === to.id) return fail(`${d.name} already drives #${to.number}.`);
  if (o.moves?.some((m) => m.driverId === d.id)) return fail(`${d.name} already moved this offseason.`);
  if (!opts.byPlayer && isPlayerOrg(state, from.orgId)) return fail(`${d.name} is under contract to your team.`);
  if (!ladderAllows(state, d, to.series)) return fail(`${d.name} needs a season in a lower series before ${to.series}.`);
  if (!wantsMove(state, d, from, to)) return fail(`${d.name} would only leave for a higher series or a better car.`);
  const promotion = from.orgId === to.orgId;
  const fee = promotion ? 0 : transferFee(state, c);
  const org = state.orgs[to.orgId];
  if (salary < ECON[to.series].salaryMin) return fail(`Minimum salary in this series is ${ECON[to.series].salaryMin}K.`);
  if (salary < c.salary * 0.9 && LEVEL[to.series] <= LEVEL[from.series]) return fail(`${d.name} earns ${c.salary}K now and wants at least that.`);
  if (org.cash - fee - (opts.extraCost ?? 0) - salary * 0.25 < -0.25 * org.seasonBudget) return fail(`Budget limit: the buyout of ${fee}K plus salary is more than ${org.name} can commit.`);
  return { ok: true, reason: null, fee, from, promotion };
}

/**
 * Move a contracted driver into an open seat for next season. The buying team
 * pays the buyout to the selling team (none for a promotion inside a team);
 * the old deal ends and the driver's old seat opens for the market.
 */
export function transferDriver(
  state: CareerState,
  ds: Dataset,
  sign: (f: { id: string; orgId: string; entryId: string; driverId: string; salary: number; years: number; role: 'full_time'; status: 'accepted'; byPlayer: boolean; round: number }) => void,
  toEntryId: string,
  driverId: string,
  salary: number,
  years: number,
  opts: { byPlayer?: boolean } = {},
): string | null {
  const chk = checkTransfer(state, toEntryId, driverId, salary, opts);
  if (!chk.ok) return chk.reason;
  const o = state.offseason!;
  const to = state.entries[toEntryId];
  const from = chk.from!;
  const d = state.drivers[driverId];
  const buyer = state.orgs[to.orgId];
  const seller = state.orgs[from.orgId];
  for (const c of Object.values(state.contracts)) if (c.driverId === d.id && c.role === 'full_time' && c.endYear > state.year) c.endYear = state.year;
  from.nextYearDriverId = null;
  if (chk.fee) {
    post(state, buyer, `xfer-pay:${d.id}:${state.year}`, 'Driver buyout', -chk.fee, `Bought ${d.name} out of ${seller.name} #${from.number}`);
    post(state, seller, `xfer-get:${d.id}:${state.year}`, 'Driver buyout', chk.fee, `${d.name} bought out by ${buyer.name}`);
  }
  sign({ id: `xfer-${state.year}-${d.id}`, orgId: to.orgId, entryId: to.id, driverId: d.id, salary: Math.round(salary), years, role: 'full_time', status: 'accepted', byPlayer: !!opts.byPlayer, round: o.faRound });
  o.moves = [...(o.moves ?? []), { driverId: d.id, fromEntryId: from.id, toEntryId: to.id, fee: chk.fee, kind: chk.promotion ? 'promotion' : LEVEL[to.series] > LEVEL[from.series] ? 'step_up' : 'transfer' }];
  const what = chk.promotion
    ? `${buyer.name} promotes ${d.name} from #${from.number} (${from.series}) to #${to.number} (${to.series}).`
    : `Transfer: ${d.name} leaves ${seller.name} #${from.number} (${from.series}) for ${buyer.name} #${to.number} (${to.series}), buyout ${chk.fee}K.`;
  o.log.push(what);
  if (isPlayerOrg(state, buyer.id) || isPlayerOrg(state, seller.id)) inbox(state, 'result', chk.promotion ? `Promotion: ${d.name}` : `Transfer: ${d.name}`, what);
  void ds;
  return null;
}

export type CandidateKind = 'free_agent' | 'promotion' | 'transfer';
export interface Candidate {
  d: Driver;
  kind: CandidateKind;
  score: number;
  ovr: number;
  fee: number;
}

/**
 * How an AI team ranks drivers for an open seat. Teams look for drivers at
 * their level: a top team passes on drivers well below what its car deserves
 * and a weak team rarely lands a star (the driver chooses the better ride).
 * Now and then (about one seat in six) a team gambles on youth or experience
 * instead. Own lower-series drivers get first look; drivers under contract
 * elsewhere cost a buyout and only move up.
 */
export function aiCandidates(state: CareerState, e: Entry, pool: Driver[], rng: Rng, transfersLeft: number): Candidate[] {
  const ovrs = seriesOvrs(state, e.series);
  const want = expectedOvr(state, e, ovrs);
  const gamble = rng.chance(0.16);
  const out: Candidate[] = [];
  const base = (d: Driver, ovr: number) => {
    const youth = d.age <= 23 ? Math.max(0, d.potential - ovr) * (gamble ? 0.45 : 0.15) : 0;
    const age = Math.max(0, d.age - 37) * 1.8;
    const short = ovr < want - 4 ? (want - 4 - ovr) * (gamble ? 0.6 : 2.2) : 0; // below the team's level
    return ovr + youth - age - short + rng.range(-2.5, 2.5);
  };
  for (const d of pool) {
    if (d.age < MIN_AGE[e.series] || !ladderAllows(state, d, e.series)) continue;
    const ovr = driverOvr(d, e.series);
    out.push({ d, kind: 'free_agent', score: base(d, ovr), ovr, fee: 0 });
  }
  const moved = new Set((state.offseason?.moves ?? []).map((m) => m.driverId));
  for (const from of Object.values(state.entries)) {
    if (!from.active || !from.nextYearDriverId || from.id === e.id || isPlayerOrg(state, from.orgId)) continue;
    const d = state.drivers[from.nextYearDriverId];
    if (!d || moved.has(d.id) || d.age < MIN_AGE[e.series]) continue;
    const up = LEVEL[e.series] - LEVEL[from.series];
    const same = from.orgId === e.orgId;
    if (up < 0 || (up === 0 && (same || transfersLeft <= 0))) continue;
    if (!ladderAllows(state, d, e.series) || !wantsMove(state, d, from, e)) continue;
    const ovr = driverOvr(d, e.series);
    // Only worth a move if they fit the seat: a step up needs a driver near the team's level
    // (rookies are allowed a little below it), a same-series transfer a driver at or above it.
    if (ovr < want - (up > 0 ? 15 : 3) - (same ? 3 : 0)) continue;
    const fee = same ? 0 : transferFee(state, nextSeasonContract(state, d.id));
    const bonus = same ? 4 : up > 0 ? 0 : -2;
    out.push({ d, kind: same ? 'promotion' : 'transfer', score: base(d, ovr) + bonus - (fee / Math.max(1, ECON[e.series].salaryMin)) * 0.6, ovr, fee });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** A salary offer for a driver in a seat, scaled by series and rating. */
export function offerSalary(e: Entry, d: Driver, rng: Rng): number {
  return Math.round(salaryFor(e.series, driverOvr(d, e.series)) * rng.range(0.92, 1.15));
}

export { SERIES };

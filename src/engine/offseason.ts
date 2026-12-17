// Offseason pipeline. Each step is a queued transition that runs exactly once
// (offseason.done[step]); saves can resume between any two steps.
import { managedByAI } from './ai';
import { Dataset } from './dataset';
import { ECON, salaryFor } from './econ';
import { MIN_AGE, profileFor } from './eligibility';
import { activeSponsors, goalCompletion, inbox, isPlayerOrg, post, sponsorConfidence } from './finance';
import { driverOvr, ovr, ovrRaw, SERIES_OFFSET } from './ratings';
import { Rng, clamp } from './rng';
import { standings } from './scoring';
import { seasonComplete } from './season';
import { CareerState, eraForYear, FAOffer, OFFSEASON_STEPS, OffseasonStep, SeasonHistory, StandingRow } from './state';
import { Contract, Driver, Entry, NATIONAL, SERIES, SeriesId, SKILL_KEYS, SKILL_WEIGHTS } from './types';
import { aiCandidates, checkTransfer, expectedOvr, LEVEL, offerSalary, seatQuality, seatTier, seriesOvrs, transferDriver, wantsMove, ladderAllows } from './market';
import { addContract, addFictionalEntrant, makeFictionalDriver, ratingNorm, prepareSeason, seedSponsors } from './world';
import { formatLabel, ruleProfile } from './rules';
import { addArrivingRookies, placeRookieGuests, staffRideShares, usesRideShare } from './rideshare';

export function canEnterOffseason(state: CareerState): { ok: boolean; reason: string } {
  if (state.phase === 'offseason') return { ok: false, reason: 'Already in the offseason.' };
  if (!seasonComplete(state)) return { ok: false, reason: 'All four series must finish their points calendars first.' };
  return { ok: true, reason: '' };
}

export function enterOffseason(state: CareerState) {
  const c = canEnterOffseason(state);
  if (!c.ok) throw new Error(c.reason);
  state.phase = 'offseason';
  state.offseason = { year: state.year, step: 'close_season', done: {}, log: [], faRound: 0, offers: [], released: [], retired: [], prospects: [] };
}

/** Run the current step's transition (once) and move to the next step. */
export function advanceOffseason(state: CareerState, ds: Dataset): OffseasonStep | 'season' {
  const o = state.offseason;
  if (!o || state.phase !== 'offseason') throw new Error('Not in the offseason.');
  const step = o.step;
  if (!o.done[step]) {
    switch (step) {
      case 'close_season':
        closeSeason(state, ds);
        break;
      case 'development':
        developPeople(state, ds);
        break;
      case 'contracts':
        resolveContracts(state, ds);
        break;
      case 'free_agency':
        while (openings(state).length && o.faRound < 10) runFreeAgencyRound(state, ds);
        fillOpenSeats(state, ds);
        break;
      case 'plan_next':
        planNextSeason(state, ds);
        break;
      case 'confirm':
        startNextSeason(state, ds);
        return 'season';
    }
    o.done[step] = true;
  }
  const idx = OFFSEASON_STEPS.indexOf(step);
  o.step = OFFSEASON_STEPS[Math.min(idx + 1, OFFSEASON_STEPS.length - 1)];
  return o.step;
}

const row = (c: { id: string; name: string; number: string; points: number; wins: number }): StandingRow => ({ id: c.id, name: c.name, number: c.number, points: c.points, wins: c.wins });

// ------------------------------------------------------------ 1. close

export function closeSeason(state: CareerState, ds: Dataset) {
  const o = state.offseason!;
  const h: SeasonHistory = {
    year: state.year,
    era: state.rulesEra,
    seriesNames: {} as SeasonHistory['seriesNames'],
    champions: {} as SeasonHistory['champions'],
    standings: {} as SeasonHistory['standings'],
    winners: [],
    notes: [],
  };
  for (const s of SERIES) {
    const p = profileFor(state, ds, s);
    h.seriesNames[s] = p.seriesName;
    const dl = standings(p, state.ledgers[s].driver);
    const ol = standings(p, state.ledgers[s].owner);
    const champD = state.ledgers[s].driver.post.champion;
    const champO = state.ledgers[s].owner.post.champion;
    h.champions[s] = {
      driver: champD ? row(state.ledgers[s].driver.comps[champD]) : null,
      owner: champO ? row(state.ledgers[s].owner.comps[champO]) : null,
    };
    h.standings[s] = { driver: dl.slice(0, 45).map((x) => row(x.c)), owner: ol.slice(0, 45).map((x) => row(x.c)) };
    // Career stat lines for every starter.
    dl.forEach((x, i) => {
      const d = state.drivers[x.c.id];
      if (!d) return;
      const ent = Object.values(state.entries).find((e) => e.series === s && e.active && e.driverId === d.id);
      d.careerLines.push({
        year: state.year,
        series: s,
        orgName: ent ? state.orgs[ent.orgId].name : '—',
        number: x.c.number,
        starts: x.c.starts,
        wins: x.c.wins,
        top5: x.c.top5,
        top10: x.c.top10,
        poles: x.c.poles,
        lapsLed: x.c.lapsLed,
        dnfs: x.c.dnfs,
        points: x.c.points,
        rank: x.tag === 'ineligible' ? null : i + 1,
        avgFinish: x.c.starts ? Math.round((x.c.sumFinish / x.c.starts) * 10) / 10 : null,
        champion: champD === d.id,
      });
    });
    // Owner points fund for the top ten entries (simulation setting).
    ol.slice(0, 10).forEach((x, i) => {
      const e = state.entries[x.c.id];
      if (!e) return;
      post(state, state.orgs[e.orgId], `close:${state.year}:${e.id}:fund`, 'Points fund', Math.round(ECON[s].prizeWin * (10 - i) * 0.6), `${p.seriesName} owner points P${i + 1}`);
    });
    // Reputation drift from results.
    ol.forEach((x, i) => {
      const e = state.entries[x.c.id];
      if (!e) return;
      const org = state.orgs[e.orgId];
      const perfScore = 1 - i / Math.max(1, ol.length);
      org.reputation = clamp(org.reputation * 0.85 + perfScore * 0.15 * (s === 'CUP' ? 1 : 0.8), 0.03, 0.99);
    });
  }
  for (const rec of Object.values(state.results)) {
    const ev = state.calendar.find((e) => e.id === rec.eventId)!;
    const w = rec.result.cars[0];
    h.winners.push({ eventId: ev.id, series: ev.series, raceIndex: ev.raceIndex, kind: ev.kind, name: ev.name, track: ev.trackName, winnerId: w.driverId, winnerName: state.drivers[w.driverId]?.name ?? w.driverId, number: w.number, influenced: rec.influence.length > 0 });
  }
  h.winners.sort((a, b) => state.calendar.findIndex((e) => e.id === a.eventId) - state.calendar.findIndex((e) => e.id === b.eventId));
  state.history = state.history.filter((x) => x.year !== state.year);
  state.history.push(h);

  // Sponsor objectives: settle bonuses and mark confidence.
  for (const sp of Object.values(state.sponsors)) {
    if (sp.status !== 'active' || sp.startYear > state.year) continue;
    sp.confidence = sponsorConfidence(state, ds, sp);
    const done = goalCompletion(state, ds, sp) >= 1;
    if (done) {
      const value = sp.upfront + sp.perRace * 30;
      post(state, state.orgs[sp.orgId], `close:${state.year}:${sp.id}:goal`, 'Sponsor bonus', Math.round(value * 0.08), `${sp.name} objective met`);
    }
  }
  // Settle outstanding R&D balance commitments are paid on completion; unfinished projects carry forward.
  const expiring = Object.values(state.contracts).filter((c) => c.endYear === state.year);
  o.log.push(`Season ${state.year} closed. ${expiring.length} driver contracts expire.`);
  if (state.mode === 'gm' && state.playerOrgId) {
    const mine = expiring.filter((c) => c.orgId === state.playerOrgId);
    if (mine.length) inbox(state, 'decision', 'Expiring contracts', `${mine.map((c) => state.drivers[c.driverId]?.name).join(', ')} — extend them in Contracts or they become free agents.`);
  }
}

// ---------------------------------------------------------- 2. develop

function seatUse(state: CareerState, d: Driver): number {
  let starts = 0;
  let sched = 0;
  for (const s of SERIES) {
    const c = state.ledgers[s].driver.comps[d.id];
    if (c?.starts) {
      starts = Math.max(starts, c.starts);
      sched = Math.max(sched, state.calendar.filter((e) => e.series === s && e.kind === 'points').length);
    }
  }
  return sched ? clamp(starts / sched, 0, 1) : 0;
}

function trainingFor(state: CareerState, d: Driver) {
  const c = Object.values(state.contracts).find((x) => x.driverId === d.id && x.endYear >= state.year && x.startYear <= state.year);
  const org = c ? state.orgs[c.orgId] : null;
  return { training: org ? org.ops.simulator / 3 : 0.2, conditioning: org ? org.ops.conditioning / 3 : 0 };
}

/**
 * Apply an OVR delta through skill-specific changes (all series scales move
 * together). Young drivers gain most in racecraft, consistency and finishing
 * races; older drivers lose raw pace and qualifying first and keep racecraft.
 */
export function applySkillDelta(d: Driver, delta: number, rng: Rng) {
  const youngShape: Partial<Record<string, number>> = { racecraft: 1.35, consistency: 1.3, raceCompletion: 1.25, racePace: 0.9, qualifying: 0.85 };
  const oldShape: Partial<Record<string, number>> = { racePace: 1.35, qualifying: 1.45, racecraft: 0.55, consistency: 0.75, raceCompletion: 0.9 };
  const shape = delta >= 0 ? youngShape : oldShape;
  const mult: Record<string, number> = {};
  let wsum = 0;
  for (const k of SKILL_KEYS) {
    mult[k] = (shape[k] ?? 1) * (0.6 + rng.next() * 0.8);
    wsum += mult[k] * SKILL_WEIGHTS[k];
  }
  for (const k of SKILL_KEYS) mult[k] /= wsum;
  for (const s of SERIES) for (const k of SKILL_KEYS) d.skills[s][k] = clamp(d.skills[s][k] + delta * mult[k], 1, 99);
}

/**
 * How each driver's season compared with their rating: finishing position in
 * their main series' points against where their OVR ranks among the same
 * drivers. +1 is a big over-achiever, -1 a big under-achiever.
 */
export function seasonPerformance(state: CareerState): Map<string, number> {
  const out = new Map<string, number>();
  for (const series of SERIES) {
    const comps = Object.values(state.ledgers[series]?.driver.comps ?? {}).filter((c) => c.starts >= 6 && state.drivers[c.id]);
    if (comps.length < 6) continue;
    const byPts = [...comps].sort((a, b) => (b.seasonPoints ?? b.points) / Math.max(1, b.starts) - (a.seasonPoints ?? a.points) / Math.max(1, a.starts));
    const byOvr = [...comps].sort((a, b) => driverOvr(state.drivers[b.id], series) - driverOvr(state.drivers[a.id], series));
    const n = comps.length;
    for (const c of comps) {
      const gap = (byOvr.indexOf(c) - byPts.indexOf(c)) / n; // positive: finished above their rating
      const prev = out.get(c.id);
      const sig = clamp(gap * 3, -1, 1);
      // A driver's main series (most starts) decides.
      if (prev === undefined || (state.ledgers[series].driver.comps[c.id]?.starts ?? 0) > 12) out.set(c.id, sig);
    }
  }
  return out;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function developDriver(state: CareerState, d: Driver, rng: Rng, perf = 0): { before: number; after: number; reason: string } {
  const before = ovrRaw(d.skills[d.homeSeries]);
  d.age += 1;
  const { training, conditioning } = trainingFor(state, d);
  const use = seatUse(state, d);
  const parts: string[] = [];
  let delta = 0;
  const past = d.age - d.peakAge;
  if (past <= -2) {
    // Growth years: tapers as the driver nears their potential instead of stopping dead.
    const headroom = Math.max(0, d.potential - before);
    const taper = clamp(headroom / 6, 0, 1);
    const level = 1 + 0.06 * LEVEL[d.homeSeries]; // racing against better drivers teaches more
    const youth = d.age <= 22 ? 1.5 : d.age <= 25 ? 1.2 : 1;
    const base = d.devRate * (0.45 + 0.3 * training + 0.25 * use) * level * youth * taper;
    const form = perf * 0.9 * (0.5 + 0.5 * taper);
    delta = base + form + rng.normal(0, 0.45);
    parts.push(`growth ${r1(base)}`);
    if (Math.abs(form) >= 0.2) parts.push(`${form > 0 ? 'strong' : 'weak'} season ${form > 0 ? '+' : ''}${r1(form)}`);
    if (use < 0.3) parts.push('little seat time');
    // Young drivers sometimes break out, or stall.
    if (d.age <= 25 && rng.chance(0.08)) {
      const jump = rng.range(1.5, 4);
      delta += jump;
      const up = rng.range(2, 5);
      d.potential = clamp(Math.round(d.potential + up), 1, 99);
      if (d.cupPotential !== undefined) d.cupPotential = Math.round(d.cupPotential + up);
      parts.push(`breakout +${r1(jump)}, potential up to ${d.potential}`);
    } else if (d.age <= 25 && rng.chance(0.06)) {
      delta *= 0.3;
      const down = rng.range(2, 5);
      d.potential = clamp(Math.round(Math.max(before + 1, d.potential - down)), 1, 99);
      if (d.cupPotential !== undefined) d.cupPotential = Math.round(d.cupPotential - down);
      parts.push(`stalled, potential down to ${d.potential}`);
    }
    delta = Math.min(delta, headroom + 1.5);
  } else if (past <= 1) {
    // Prime: small gains if there is room, otherwise steady; form still matters a little.
    const headroom = Math.max(0, d.potential - before);
    delta = Math.min(headroom, d.devRate * 0.35) * (0.6 + 0.4 * use) + perf * 0.5 + rng.normal(0, 0.4);
    parts.push('prime years');
    if (Math.abs(perf) >= 0.4) parts.push(perf > 0 ? 'strong season' : 'weak season');
  } else {
    // Decline: slow at first, faster past 38-40; conditioning and a good season slow it.
    const steep = 1 + 0.1 * Math.min(12, past - 1) + (d.age >= 40 ? 0.35 : 0) + (d.age >= 43 ? 0.5 : 0);
    const loss = d.declineRate * steep * (1 - 0.18 * conditioning) * rng.range(0.6, 1.4);
    const form = perf > 0 ? perf * 0.6 : perf * 0.3;
    delta = -loss + form;
    parts.push(`decline ${r1(-loss)} (${past} past peak)`);
    if (conditioning) parts.push(`conditioning ${Math.round(18 * conditioning)}%`);
    if (Math.abs(form) >= 0.2) parts.push(`${form > 0 ? 'strong' : 'weak'} season ${form > 0 ? '+' : ''}${r1(form)}`);
  }
  applySkillDelta(d, delta, rng);
  const after = ovrRaw(d.skills[d.homeSeries]);
  return { before, after, reason: `Age ${d.age}: ${parts.join(', ')}` };
}

export function developPeople(state: CareerState, ds: Dataset) {
  const o = state.offseason!;
  const perf = seasonPerformance(state);
  for (const d of Object.values(state.drivers)) {
    if (d.retired) continue;
    const rng = Rng.from(state.seed, 'develop', state.year, d.id);
    const r = developDriver(state, d, rng, perf.get(d.id) ?? 0);
    if (Math.round(r.before) !== Math.round(r.after) || Math.abs(r.after - r.before) > 0.3) d.ratingLog.push({ year: state.year, before: Math.round(r.before * 10) / 10, after: Math.round(r.after * 10) / 10, reason: r.reason });
    if (d.age >= d.retirementAge) retireDriver(state, d, `Reached retirement age ${d.retirementAge}`);
  }
  // Team development: change = completed R&D (credited in-season) + 1.2*staff - 0.6 - wear.
  for (const org of Object.values(state.orgs)) {
    for (const s of SERIES) {
      const perf = org.perf[s];
      if (!perf) continue;
      const change = 1.2 * org.staffQuality - 0.6 - org.wear[s];
      perf.power = clamp(perf.power + change, 1, 99);
      perf.handling = clamp(perf.handling + change, 1, 99);
      perf.durability = clamp(perf.durability + change, 1, 99);
      perf.pit = clamp(perf.pit + change, 1, 99);
      for (const t of Object.keys(perf.fit) as (keyof typeof perf.fit)[]) perf.fit[t] = clamp(perf.fit[t] + change, 1, 99);
    }
  }
  o.log.push(`Development applied. ${o.retired.length} retirements.`);
  void ds;
}

export function retireDriver(state: CareerState, d: Driver, why: string) {
  if (d.retired) return;
  d.retired = true;
  d.retiredYear = state.year;
  state.offseason?.retired.push(d.id);
  for (const c of Object.values(state.contracts)) if (c.driverId === d.id && c.endYear > state.year) c.endYear = state.year;
  for (const e of Object.values(state.entries)) {
    if (e.nextYearDriverId === d.id) e.nextYearDriverId = null;
    e.guests = e.guests.filter((g) => g.driverId !== d.id);
  }
  state.offseason?.log.push(`${d.name} retired: ${why}.`);
  if (state.mode === 'gm' && Object.values(state.contracts).some((c) => c.driverId === d.id && c.orgId === state.playerOrgId)) inbox(state, 'warning', `${d.name} retires`, why);
}

// --------------------------------------------------------- 3. contracts

export function contractFor(state: CareerState, driverId: string, year: number): Contract | undefined {
  return Object.values(state.contracts).find((c) => c.driverId === driverId && c.startYear <= year && c.endYear >= year && c.role === 'full_time');
}

export function extendContract(state: CareerState, contractId: string, years: number, salary: number): string | null {
  const c = state.contracts[contractId];
  if (!c) return 'Unknown contract.';
  if (state.phase !== 'offseason' || !['close_season', 'development', 'contracts'].includes(state.offseason!.step)) return 'Extensions are offered in the offseason contract review.';
  const d = state.drivers[c.driverId];
  if (d.retired) return `${d.name} has retired.`;
  if (c.endYear > state.year) return 'Contract does not expire this offseason.';
  const org = state.orgs[c.orgId];
  const ask = salaryFor(c.series, driverOvr(d, c.series)) * (0.9 + d.morale / 500);
  if (salary < ask * 0.85) return `${d.name} wants about ${Math.round(ask)}K per season.`;
  if (org.cash - salary * 0.25 < -0.2 * org.seasonBudget) return 'Budget limit: the team cannot commit this salary.';
  c.endYear = state.year + years;
  c.salary = Math.round(salary);
  c.buyout = Math.round(salary * 0.5 * years);
  post(state, org, `ext:${c.id}:${state.year}`, 'Contract commitment', -Math.round(salary * years), `${d.name} extension through ${c.endYear}`, 'commitment');
  const e = c.entryId ? state.entries[c.entryId] : null;
  if (e) e.nextYearDriverId = d.id;
  state.offseason?.log.push(`${org.name} extended ${d.name} through ${c.endYear} at ${Math.round(salary)}K.`);
  return null;
}

export function releaseDriver(state: CareerState, contractId: string): string | null {
  const c = state.contracts[contractId];
  if (!c) return 'Unknown contract.';
  if (state.phase !== 'offseason') return 'Releases happen in the offseason.';
  const org = state.orgs[c.orgId];
  const d = state.drivers[c.driverId];
  const buyout = releaseCost(state, c);
  if (buyout && org.cash - buyout < -0.25 * org.seasonBudget) return `Buyout of ${buyout}K exceeds the team's credit limit.`;
  if (buyout) post(state, org, `release:${c.id}`, 'Buyout', -buyout, `Released ${d.name} (guaranteed deal)`);
  c.endYear = state.year;
  for (const e of Object.values(state.entries)) if (e.nextYearDriverId === d.id && e.orgId === org.id) e.nextYearDriverId = null;
  state.offseason?.released.push(d.id);
  state.offseason?.log.push(`${org.name} released ${d.name}${buyout ? ` (buyout ${buyout}K)` : ''}.`);
  return null;
}


/**
 * When next season reaches a new rules year (2012, 2016, 2019, 2026), series
 * names, points formats and calendars change at the season start. Grid sizes
 * change here, before free agency: the weakest AI entries shut down when a
 * grid shrinks (their drivers become free agents) and fictional entrants join
 * when it grows (their seats go to the market). Player entries are never cut.
 */
export function applyRulesChange(state: CareerState, ds: Dataset): string[] {
  const from = state.rulesEra;
  const to = eraForYear(state.year + 1);
  if (to === from) return [];
  const o = state.offseason;
  const notes: string[] = [];
  for (const series of SERIES) {
    const a = ruleProfile(ds, from, series);
    const b = ruleProfile(ds, to, series);
    if (a.seriesName !== b.seriesName) notes.push(`${a.seriesName} becomes the ${b.seriesName}.`);
    if (formatLabel(a) !== formatLabel(b) || a.finish[0] !== b.finish[0] || !!a.stage !== !!b.stage)
      notes.push(`${b.seriesName}: ${formatLabel(b)}${b.stage ? ', with stage points' : ''} (win worth ${b.finish[0]} points).`);
    if (a.scheduledRaces !== b.scheduledRaces) notes.push(`${b.seriesName}: ${b.scheduledRaces} races (was ${a.scheduledRaces}).`);
    const active = () => Object.values(state.entries).filter((e) => e.series === series && e.active);
    const target = b.gridTarget;
    if (active().length > target) {
      const strength = (e: Entry) => {
        const perf = state.orgs[e.orgId].perf[series];
        return (e.fictional ? -100 : 0) + (perf ? (perf.power + perf.handling) / 2 : 40) + state.orgs[e.orgId].reputation * 20;
      };
      const cut = active()
        .filter((e) => !isPlayerOrg(state, e.orgId))
        .sort((x, y) => strength(x) - strength(y) || x.id.localeCompare(y.id))
        .slice(0, active().length - target);
      for (const e of cut) {
        e.active = false;
        e.nextYearDriverId = null;
        for (const c of Object.values(state.contracts)) if (c.entryId === e.id && c.endYear > state.year) c.endYear = state.year;
        o?.log.push(`${state.orgs[e.orgId].name} closes #${e.number} (${series}): the ${to} grid is ${target} cars.`);
      }
      notes.push(`${b.seriesName}: the field shrinks to ${target} cars; ${cut.length} entr${cut.length === 1 ? 'y closes' : 'ies close'}.`);
    } else if (active().length < target) {
      const add = target - active().length;
      for (let i = 0; i < add; i++) {
        const e = addFictionalEntrant(state, ds, series, to);
        o?.log.push(`New fictional entrant #${e.number} joins ${b.seriesName} for ${state.year + 1}.`);
      }
      notes.push(`${b.seriesName}: the field grows to ${target} cars; ${add} new entr${add === 1 ? 'y' : 'ies'} look for drivers.`);
    }
  }
  if (notes.length) {
    o?.log.push(`Rules change for ${state.year + 1} (${to} rules): ${notes.join(' ')}`);
    inbox(state, 'info', `New rules for ${state.year + 1}`, notes.join(' '));
  }
  return notes;
}

export function resolveContracts(state: CareerState, ds: Dataset) {
  const o = state.offseason!;
  const next = state.year + 1;
  applyRulesChange(state, ds);
  // Real drivers from later CSV years who turn 18 enter the market as rookies.
  addArrivingRookies(state, ds);
  // AI extensions and releases.
  for (const c of Object.values(state.contracts)) {
    const org = state.orgs[c.orgId];
    if (!managedByAI(state, org) || c.role !== 'full_time') continue;
    const d = state.drivers[c.driverId];
    if (d.retired) continue;
    const rng = Rng.from(state.seed, 'aicon', state.year, c.id);
    const rating = driverOvr(d, c.series);
    const e = c.entryId ? state.entries[c.entryId] : null;
    if (c.endYear === state.year && e?.active) {
      const keep = rating >= expectedOvr(state, e) - 5 - (d.fictional ? 0 : 2) + rng.range(-4, 4);
      if (keep || d.fictional === false && rng.chance(0.25)) {
        c.endYear = state.year + rng.int(1, 3);
        c.salary = salaryFor(c.series, rating);
        c.buyout = Math.round(c.salary * 0.5 * (c.endYear - state.year));
        o.log.push(`${org.name} extended ${d.name} (${rating} OVR).`);
      }
    } else if (c.endYear > state.year && e?.active && rating < expectedOvr(state, e) - 12 && rng.chance(0.35)) {
      releaseDriver(state, c.id);
    }
  }
  // Next-year seats.
  for (const e of Object.values(state.entries)) {
    if (!e.active) continue;
    const c = Object.values(state.contracts).find((x) => x.entryId === e.id && x.role === 'full_time' && x.endYear >= next && !state.drivers[x.driverId].retired);
    e.nextYearDriverId = c ? c.driverId : null;
  }
  const fa = freeAgents(state);
  o.log.push(`Contract review complete. ${fa.length} free agents, ${openings(state).length} open seats.`);
  void ds;
}

/**
 * Drivers with a seat, who are never listed as free agents. During the
 * season (and the offseason until contract review settles next year's seats)
 * that is everyone in an active entry, full-time or as a guest; afterwards it
 * is everyone already placed in a seat for next season.
 */
export function seatedDriverIds(state: CareerState): Set<string> {
  const ids = new Set<string>();
  const planning = state.phase === 'offseason' && !!state.offseason?.done.contracts;
  for (const e of Object.values(state.entries)) {
    if (!e.active) continue;
    if (e.nextYearDriverId) ids.add(e.nextYearDriverId);
    if (planning) continue;
    if (e.driverId && !state.offseason?.released.includes(e.driverId)) ids.add(e.driverId);
    for (const g of e.guests) ids.add(g.driverId);
  }
  return ids;
}

/** Drivers free to sign for next season: active, unseated and without a full-time deal beyond this year. */
export function freeAgents(state: CareerState): Driver[] {
  const next = state.year + 1;
  const seated = seatedDriverIds(state);
  const signed = new Set(Object.values(state.contracts).filter((c) => c.role === 'full_time' && c.endYear >= next).map((c) => c.driverId));
  return Object.values(state.drivers).filter((d) => !d.retired && !seated.has(d.id) && !signed.has(d.id));
}

export function openings(state: CareerState): Entry[] {
  return Object.values(state.entries).filter((e) => e.active && !e.nextYearDriverId);
}

// ------------------------------------------------------ 4. free agency

const SERIES_LEVEL: Record<SeriesId, number> = { CUP: 1, OREILLY: 0.7, TRUCK: 0.5, ARCA: 0.25 };

/** How much a driver values an offer (compensation, role, equipment, team fit, career prospects). */
export function offerUtility(state: CareerState, d: Driver, offer: FAOffer, rng: Rng): number {
  const e = state.entries[offer.entryId];
  const org = state.orgs[e.orgId];
  const fair = salaryFor(e.series, driverOvr(d, e.series));
  const comp = clamp(offer.salary / Math.max(1, fair), 0, 2) * 0.3;
  const equip = (seatQuality(state, e) / 100) * 0.25;
  const role = offer.role === 'full_time' ? 0.12 : 0.04;
  const level = SERIES_LEVEL[e.series];
  const homeLevel = SERIES_LEVEL[d.homeSeries];
  // Young drivers chase higher series; a driver still good enough for their own series does not step down.
  const goodEnough = driverOvr(d, d.homeSeries) >= expectedOvr(state, e) - 2;
  const prospects = level > homeLevel ? 0.2 : level === homeLevel ? 0.14 : d.age >= 38 && !goodEnough ? 0.1 : d.age >= 38 ? 0.0 : -0.06;
  const fit = org.reputation * 0.1 + offer.years * 0.015;
  return comp + equip + role + prospects + fit + rng.range(-0.04, 0.04);
}

export function makeOffer(state: CareerState, ds: Dataset, orgId: string, entryId: string, driverId: string, salary: number, years: number, role: FAOffer['role'] = 'full_time', byPlayer = false): string | null {
  const o = state.offseason;
  if (!o || o.step !== 'free_agency') return 'Offers are made during free agency.';
  const e = state.entries[entryId];
  const d = state.drivers[driverId];
  if (!e || e.orgId !== orgId) return 'That entry does not belong to this organization.';
  if (!e.active) return 'Entry is not entered for next season.';
  if (e.nextYearDriverId) return `#${e.number} already has a driver for next season.`;
  if (!d || d.retired) return 'Driver unavailable.';
  if (d.age + 0 < MIN_AGE[e.series]) return `${d.name} is too young for ${profileFor(state, ds, e.series).seriesName} (minimum ${MIN_AGE[e.series]}).`;
  if (!freeAgents(state).includes(d)) return `${d.name} is under contract for next season.`;
  if (!ladderAllows(state, d, e.series)) return `${d.name} needs a season in a lower series before ${profileFor(state, ds, e.series).seriesName}.`;
  const org = state.orgs[orgId];
  if (org.cash - salary * 0.25 < -0.2 * org.seasonBudget) return 'Budget limit: this salary would exceed the credit line.';
  if (salary < ECON[e.series].salaryMin) return `Minimum salary in this series is ${ECON[e.series].salaryMin}K.`;
  if (o.offers.some((x) => x.status === 'pending' && x.entryId === entryId && x.byPlayer === byPlayer && x.driverId === driverId)) return 'An identical offer is already pending.';
  o.offers.push({ id: `fa-${state.year}-${o.offers.length + 1}`, orgId, entryId, driverId, salary: Math.round(salary), years, role, status: 'pending', byPlayer, round: o.faRound + 1 });
  return null;
}

/**
 * Same-series transfers with buyouts: an AI team with a good car and a driver
 * well below its level may buy a better driver out of a weaker team's seat.
 * Its own driver is released (with the buyout a guaranteed deal requires) and
 * joins the market. At most two per series each offseason, and not every
 * team that could will.
 */
function aiUpgrades(state: CareerState, ds: Dataset, rng: Rng) {
  const o = state.offseason!;
  const sign = (f: FAOffer) => signForNextYear(state, ds, f);
  for (const series of ['CUP', 'OREILLY', 'TRUCK'] as SeriesId[]) {
    const ovrs = seriesOvrs(state, series);
    let made = 0;
    const seats = Object.values(state.entries)
      .filter((e) => e.active && e.series === series && e.nextYearDriverId && managedByAI(state, state.orgs[e.orgId]))
      .sort((a, b) => seatTier(state, b) - seatTier(state, a) || a.id.localeCompare(b.id));
    for (const e of seats) {
      if (made >= 2) break;
      const tier = seatTier(state, e);
      if (tier < 0.55) break;
      const cur = state.drivers[e.nextYearDriverId!];
      const want = expectedOvr(state, e, ovrs);
      if (!cur || driverOvr(cur, series) >= want - 4 || !rng.chance(0.5)) continue;
      const target = Object.values(state.entries)
        .filter((x) => x.active && x.series === series && x.nextYearDriverId && x.orgId !== e.orgId && !isPlayerOrg(state, x.orgId) && seatTier(state, x) < tier - 0.15)
        .map((x) => state.drivers[x.nextYearDriverId!])
        .filter((d) => d && !(o.moves ?? []).some((m) => m.driverId === d.id) && driverOvr(d, series) >= Math.max(want - 2, driverOvr(cur, series) + 4) && ladderAllows(state, d, series))
        .sort((a, b) => driverOvr(b, series) - driverOvr(a, series))[0];
      if (!target) continue;
      const from = Object.values(state.entries).find((x) => x.active && x.nextYearDriverId === target.id);
      if (!from || !wantsMove(state, target, from, e)) continue;
      const curC = Object.values(state.contracts).find((c) => c.driverId === cur.id && c.entryId === e.id && c.endYear > state.year);
      if (curC && releaseDriver(state, curC.id)) continue;
      e.nextYearDriverId = null;
      const tc = Object.values(state.contracts).find((c) => c.driverId === target.id && c.role === 'full_time' && c.endYear > state.year);
      const sal = Math.max(offerSalary(e, target, rng), Math.round((tc?.salary ?? 0) * 1.1));
      const err = transferDriver(state, ds, sign, e.id, target.id, sal, rng.int(2, 4));
      if (err) {
        o.log.push(`${state.orgs[e.orgId].name} released ${cur.name} but could not land ${target.name}: ${err}`);
        continue;
      }
      made++;
    }
  }
}

/** The asking salary to move a contracted driver into a seat: the series rate, and never less than they earn now. */
export function transferAsk(state: CareerState, entryId: string, driverId: string): number {
  const e = state.entries[entryId];
  const d = state.drivers[driverId];
  const cur = Object.values(state.contracts).find((c) => c.driverId === driverId && c.role === 'full_time' && c.endYear > state.year);
  return Math.max(ECON[e.series].salaryMin, Math.round(salaryFor(e.series, driverOvr(d, e.series))), Math.round((cur?.salary ?? 0) * 1.05));
}

/** The cost of releasing a contract now: half the guaranteed salary still owed. */
export function releaseCost(state: CareerState, c: Contract): number {
  const guaranteedYears = Math.max(0, c.endYear - state.year);
  return c.guaranteed && guaranteedYears > 0 ? Math.round(c.salary * 0.5 * guaranteedYears) : 0;
}

/**
 * GM: buy a driver out of another team's seat (or promote one of your own) into
 * one of your seats. If the seat already has a driver for next season, that
 * driver is released first (paying any guaranteed money) and joins the free agents.
 */
export function buyOutDriver(state: CareerState, ds: Dataset, entryId: string, driverId: string, salary: number, years: number): string | null {
  const e = state.entries[entryId];
  if (!e || !isPlayerOrg(state, e.orgId)) return 'Choose one of your seats.';
  if (state.offseason?.step !== 'free_agency') return 'Buyouts happen during free agency.';
  const occupant = e.nextYearDriverId ? contractFor(state, e.nextYearDriverId, state.year + 1) : undefined;
  const extraCost = occupant && occupant.orgId === e.orgId ? releaseCost(state, occupant) : 0;
  const chk = checkTransfer(state, entryId, driverId, salary, { byPlayer: true, ignoreOccupant: true, extraCost });
  if (!chk.ok) return chk.reason;
  if (e.nextYearDriverId) {
    if (!occupant || occupant.orgId !== e.orgId) e.nextYearDriverId = null;
    else {
      const err = releaseDriver(state, occupant.id);
      if (err) return err;
      e.nextYearDriverId = null;
    }
  }
  return transferDriver(state, ds, (f) => signForNextYear(state, ds, f as FAOffer), entryId, driverId, salary, Math.max(1, Math.min(4, Math.round(years))), { byPlayer: true });
}

export function runFreeAgencyRound(state: CareerState, ds: Dataset) {
  const o = state.offseason!;
  if (o.step !== 'free_agency') throw new Error('Free agency is not open.');
  o.faRound++;
  const rng = Rng.from(state.seed, 'fa', state.year, o.faRound);
  ensureProspects(state, ds, rng);
  // Top AI teams may first buy a better driver out of a weaker team's car (round 1 only).
  if (o.faRound === 1) aiUpgrades(state, ds, rng);
  // AI teams fill open seats: free agents get offers; promotions and transfers are settled at once.
  const pool = freeAgents(state);
  const sign = (f: FAOffer) => signForNextYear(state, ds, f);
  const targeted = new Map<string, number>();
  const sameSeriesMoves = (series: SeriesId) => (o.moves ?? []).filter((m) => m.kind === 'transfer' && state.entries[m.toEntryId]?.series === series).length;
  const queue = () => openings(state).filter((e) => managedByAI(state, state.orgs[e.orgId])).sort((a, b) => LEVEL[b.series] - LEVEL[a.series] || seatTier(state, b) - seatTier(state, a) || a.id.localeCompare(b.id));
  const done = new Set<string>();
  for (let guard = 0; guard < 400; guard++) {
    const e = queue().find((x) => !done.has(x.id));
    if (!e) break;
    done.add(e.id);
    // A part-time car shared by lower-series drivers only goes full-time for a proven,
    // real free agent at that level (never a generated driver or a transfer).
    const avail = pool.filter((d) => (targeted.get(d.id) ?? 0) < 3 && !seatedDriverIds(state).has(d.id) && (!e.rideShare || (!d.fictional && LEVEL[d.homeSeries] >= LEVEL[e.series])));
    const cands = aiCandidates(state, e, avail, rng, 3 - sameSeriesMoves(e.series)).filter((c) => !e.rideShare || c.kind === 'free_agent');
    for (const c of cands.slice(0, 4)) {
      if (rng.chance(0.25) && c !== cands[cands.length - 1]) continue; // teams do not always take their first choice
      if (c.kind === 'free_agent') {
        targeted.set(c.d.id, (targeted.get(c.d.id) ?? 0) + 1);
        makeOffer(state, ds, e.orgId, e.id, c.d.id, offerSalary(e, c.d, rng), rng.int(1, 3), 'full_time');
        break;
      }
      const cur = Object.values(state.contracts).find((x) => x.driverId === c.d.id && x.role === 'full_time' && x.endYear > state.year);
      const sal = Math.max(offerSalary(e, c.d, rng), Math.round((cur?.salary ?? 0) * 1.05));
      if (!transferDriver(state, ds, sign, e.id, c.d.id, sal, rng.int(2, 3))) break;
    }
  }
  // Drivers choose among pending offers.
  const pending = o.offers.filter((x) => x.status === 'pending');
  const byDriver = new Map<string, FAOffer[]>();
  for (const f of pending) {
    if (!byDriver.has(f.driverId)) byDriver.set(f.driverId, []);
    byDriver.get(f.driverId)!.push(f);
  }
  const filled = new Set<string>();
  for (const [driverId, offers] of [...byDriver.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const d = state.drivers[driverId];
    const drng = Rng.from(state.seed, 'fa-choice', state.year, o.faRound, driverId);
    const scored = offers.filter((f) => !filled.has(f.entryId) && !state.entries[f.entryId].nextYearDriverId).map((f) => ({ f, u: offerUtility(state, d, f, drng) })).sort((a, b) => b.u - a.u);
    const reservation = 0.42 - o.faRound * 0.03;
    const best = scored[0];
    for (const s of scored) if (s !== best) {
      s.f.status = 'rejected';
      s.f.reason = `${d.name} preferred another offer.`;
    }
    if (!best) continue;
    if (best.u < reservation) {
      best.f.status = 'rejected';
      best.f.reason = `${d.name} wants more (utility ${best.u.toFixed(2)} < ${reservation.toFixed(2)}). Improve salary, years or role.`;
      continue;
    }
    best.f.status = 'accepted';
    filled.add(best.f.entryId);
    signForNextYear(state, ds, best.f);
  }
  for (const f of o.offers) if (f.status === 'pending' && (filled.has(f.entryId) || state.entries[f.entryId].nextYearDriverId)) {
    f.status = 'withdrawn';
    f.reason = 'Seat filled.';
  }
  if (state.mode === 'gm') {
    for (const f of o.offers.filter((x) => x.byPlayer && x.round === o.faRound)) inbox(state, f.status === 'accepted' ? 'result' : 'warning', `Offer to ${state.drivers[f.driverId].name}: ${f.status}`, f.reason ?? `Signed through ${state.year + f.years}.`);
  }
  o.log.push(`Free agency round ${o.faRound}: ${filled.size} signings, ${openings(state).length} seats open.`);
}

export function signForNextYear(state: CareerState, ds: Dataset, f: FAOffer) {
  const e = state.entries[f.entryId];
  const d = state.drivers[f.driverId];
  addContract(state, { driverId: d.id, orgId: f.orgId, series: e.series, entryId: e.id, role: f.role, salary: f.salary, startYear: state.year + 1, endYear: state.year + f.years, guaranteed: !d.fictional, incentive: Math.round(ECON[e.series].prizeWin * 0.2), seeded: false });
  e.nextYearDriverId = d.id;
  // Series move: re-home potential on the new series scale.
  if (d.homeSeries !== e.series) {
    const shift = SERIES_OFFSET[e.series] - SERIES_OFFSET[d.homeSeries];
    d.potential = clamp(d.potential + shift, 1, 99);
    // Real rookies keep their real ceiling, which a lower series' 99 cap may have hidden.
    if (d.cupPotential !== undefined) d.potential = clamp(Math.max(d.potential, Math.round(d.cupPotential + SERIES_OFFSET[e.series])), 1, 99);
    state.offseason?.log.push(`${d.name} moves ${SERIES_LEVEL[e.series] > SERIES_LEVEL[d.homeSeries] ? 'up' : 'down'} from ${d.homeSeries} to ${e.series}.`);
    d.homeSeries = e.series;
  }
  if (isPlayerOrg(state, f.orgId)) post(state, state.orgs[f.orgId], `sign:${f.id}`, 'Contract commitment', -f.salary * f.years, `${d.name} signed through ${state.year + f.years}`, 'commitment');
  state.offseason?.log.push(`${state.orgs[f.orgId].name} signed ${d.name} for #${e.number} (${e.series}).`);
}

function ensureProspects(state: CareerState, ds: Dataset, rng: Rng) {
  const o = state.offseason!;
  const need = openings(state).length - freeAgents(state).length + 8;
  const used = new Set(Object.values(state.drivers).map((d) => d.name));
  for (let i = 0; i < need; i++) {
    const series = rng.pick(['ARCA', 'ARCA', 'TRUCK', 'TRUCK', 'TRUCK'] as SeriesId[]); // prospects start low on the ladder
    const id = `pros-${state.year}-${o.faRound}-${i}`;
    if (state.drivers[id]) continue;
    // Prospects come in across the lower half of the series' real rating spread, with room to grow.
    const d = makeFictionalDriver(Rng.from(state.seed, 'prospect', id), used, { series, year: state.year + 1, id, ageMin: series === 'ARCA' ? 16 : 17, ageMax: 22, ovrMin: ratingNorm(ds, series, 0.1), ovrMax: ratingNorm(ds, series, 0.6), potentialMax: Math.min(99, ratingNorm(ds, series, 0.97) + 4), note: `Generated prospect (${state.year} offseason market)` });
    state.drivers[id] = d; // generated at their age for the coming season (aging already ran)
    o.prospects.push(id);
  }
  void ds;
}

/** Any seat still open after the market gets a labeled generated driver. */
export function fillOpenSeats(state: CareerState, ds: Dataset) {
  const used = new Set(Object.values(state.drivers).map((d) => d.name));
  for (const e of openings(state)) {
    // A part-time car keeps rotating lower-series drivers unless someone signed for it.
    if (e.rideShare) continue;
    if (isPlayerOrg(state, e.orgId) && !state.gm.automateManagement) {
      // The player keeps control: use the best free agent willing to take a one-year deal, else generate.
      const fa = freeAgents(state).filter((d) => d.age >= MIN_AGE[e.series] && ladderAllows(state, d, e.series)).sort((a, b) => driverOvr(b, e.series) - driverOvr(a, e.series))[0];
      if (fa) {
        signForNextYear(state, ds, { id: `fill-${e.id}-${state.year}`, orgId: e.orgId, entryId: e.id, driverId: fa.id, salary: salaryFor(e.series, driverOvr(fa, e.series)), years: 1, role: 'full_time', status: 'accepted', byPlayer: true, round: 99 });
        inbox(state, 'warning', `Seat filled: #${e.number}`, `${fa.name} was placed in your open seat on a one-year deal.`);
        continue;
      }
    }
    if (usesRideShare(e.series)) {
      // Cup and O'Reilly: no generated driver; the car runs part-time with drivers from the series below.
      e.rideShare = true;
      e.status = 'part_time';
      state.offseason?.log.push(`${state.orgs[e.orgId].name} #${e.number} (${e.series}) will run part-time with lower-series drivers.`);
      if (isPlayerOrg(state, e.orgId)) inbox(state, 'warning', `#${e.number} runs part-time`, `Nobody signed for #${e.number}, so drivers from the series below will share it next season. Sign a driver in free agency to make it a full-time car.`);
      continue;
    }
    // Truck and ARCA: a real rookie without a ride first, else a generated driver.
    const rookie = !isPlayerOrg(state, e.orgId) || state.gm.automateManagement
      ? freeAgents(state)
          .filter((d) => d.rookieFrom && d.age <= 25 && d.age >= MIN_AGE[e.series] && ladderAllows(state, d, e.series))
          .sort((a, b) => b.potential - a.potential || a.id.localeCompare(b.id))[0]
      : undefined;
    if (rookie) {
      signForNextYear(state, ds, { id: `fill-${e.id}-${state.year}`, orgId: e.orgId, entryId: e.id, driverId: rookie.id, salary: ECON[e.series].salaryMin, years: 2, role: 'full_time', status: 'accepted', byPlayer: false, round: 99 });
      continue;
    }
    const id = `gen-${state.year + 1}-${e.series}-${e.number}-${e.orgId.slice(4, 12)}`;
    // A journeyman at the series' lower end, not a teenager: national seats go to drivers with some miles.
    const lo = ratingNorm(ds, e.series, 0.05);
    const hi = ratingNorm(ds, e.series, 0.35);
    const senior = LEVEL[e.series] >= 2;
    const d = state.drivers[id] ?? makeFictionalDriver(Rng.from(state.seed, 'fill', id), used, { series: e.series, year: state.year + 1, id, ageMin: senior ? 24 : 18, ageMax: senior ? 34 : 26, ovrMin: Math.min(lo, hi), ovrMax: Math.max(lo, hi), note: 'Generated to fill a seat no free agent took' });
    if (!state.drivers[id]) state.drivers[id] = d;
    signForNextYear(state, ds, { id: `fill-${e.id}-${state.year}`, orgId: e.orgId, entryId: e.id, driverId: d.id, salary: ECON[e.series].salaryMin, years: 1, role: 'full_time', status: 'accepted', byPlayer: false, round: 99 });
  }
}

// ------------------------------------------------------- 5. plan next

export function planNextSeason(state: CareerState, ds: Dataset) {
  const o = state.offseason!;
  const next = state.year + 1;
  // Sponsor renewals.
  for (const sp of Object.values(state.sponsors)) {
    if (sp.status !== 'active' || sp.endYear !== state.year) continue;
    const rng = Rng.from(state.seed, 'renew', state.year, sp.id);
    if (sp.confidence >= 0.5 && rng.chance(0.4 + sp.confidence * 0.5)) {
      const f = 0.85 + sp.confidence * 0.35;
      sp.endYear = next + rng.int(0, 1);
      sp.upfront = Math.round(sp.upfront * f);
      sp.perRace = Math.round(sp.perRace * f);
      post(state, state.orgs[sp.orgId], `renew:${sp.id}:${state.year}`, 'Sponsor upfront', sp.upfront, `${sp.name} renewal (confidence ${(sp.confidence * 100).toFixed(0)}%)`);
      o.log.push(`${sp.name} renewed with ${state.orgs[sp.orgId].name}.`);
      if (isPlayerOrg(state, sp.orgId)) inbox(state, 'result', `${sp.name} renewed`, `Through ${sp.endYear} at ×${f.toFixed(2)} value.`);
    } else {
      sp.status = 'expired';
      o.log.push(`${sp.name} left ${state.orgs[sp.orgId].name}.`);
      if (isPlayerOrg(state, sp.orgId)) inbox(state, 'warning', `${sp.name} did not renew`, `Confidence ${(sp.confidence * 100).toFixed(0)}%. Look for replacement offers in Sponsors.`);
    }
  }
  // Validate next-year grid: unique numbers per series and one eligible driver per seat.
  for (const s of SERIES) {
    const ents = Object.values(state.entries).filter((e) => e.active && e.series === s);
    const nums = new Set<string>();
    for (const e of ents) {
      if (nums.has(e.number)) {
        e.active = false;
        o.log.push(`#${e.number} (${state.orgs[e.orgId].name}) withdrawn: duplicate number.`);
      }
      nums.add(e.number);
    }
  }
  const drivers = new Map<string, string>();
  for (const e of Object.values(state.entries).filter((x) => x.active)) {
    const key = `${e.series}|${e.nextYearDriverId}`;
    if (e.nextYearDriverId && drivers.has(key)) {
      o.log.push(`${state.drivers[e.nextYearDriverId].name} was double-booked; seat cleared.`);
      e.nextYearDriverId = null;
    } else if (e.nextYearDriverId) drivers.set(key, e.id);
  }
  if (openings(state).length) fillOpenSeats(state, ds);
  o.log.push(`Next season planned: ${Object.values(state.entries).filter((e) => e.active).length} entries ready.`);
}

// ------------------------------------------------------------ confirm

export function startNextSeason(state: CareerState, ds: Dataset) {
  const next = state.year + 1;
  state.year = next;
  state.seasonNumber++;
  for (const e of Object.values(state.entries)) {
    if (!e.active) continue;
    e.driverId = e.nextYearDriverId;
    e.nextYearDriverId = null;
    e.guests = [];
    if (e.rideShare && e.driverId) e.rideShare = false; // someone signed full-time
  }
  // Declarations follow the driver's full-time seat (highest national tier).
  for (const d of Object.values(state.drivers)) {
    if (d.retired) continue;
    const seats = Object.values(state.entries).filter((e) => e.active && !e.rideShare && e.driverId === d.id).map((e) => e.series);
    const nat = NATIONAL.filter((s) => seats.includes(s));
    if (seats.length) {
      d.declaredSeries = nat[0] ?? seats[0];
      d.homeSeries = seats.sort((a, b) => SERIES.indexOf(a) - SERIES.indexOf(b))[0];
    }
    d.pointsEligible = true;
  }
  // Part-time Cup and O'Reilly cars get their lower-series drivers; rookies without a ride get starts.
  staffRideShares(state, ds);
  placeRookieGuests(state, ds);
  // Drop stale contracts and sponsors to keep the save compact.
  for (const [id, c] of Object.entries(state.contracts)) if (c.endYear < next - 1) delete state.contracts[id];
  for (const [id, s] of Object.entries(state.sponsors)) if (s.status !== 'active' && s.endYear < next - 1) delete state.sponsors[id];
  for (const [id, p] of Object.entries(state.projects)) if (p.status !== 'active' && p.startYear < next - 1) delete state.projects[id];
  // Budgets follow reputation; AI entries without a primary sponsor get a seeded one.
  for (const org of Object.values(state.orgs)) {
    let b = 0;
    for (const e of Object.values(state.entries)) if (e.orgId === org.id && e.active) b += ECON[e.series].budgetPerEntry * (0.6 + 0.8 * org.reputation);
    org.seasonBudget = Math.round(b);
  }
  state.gm.sponsorOffers = [];
  state.gm.reports = {};
  state.overrides.titleTargets = state.overrides.titleTargets.filter((t) => t.status === 'active' || t.year >= next - 1);
  state.offseason = null;
  prepareSeason(state, ds);
  for (const e of Object.values(state.entries)) {
    if (!e.active || !state.orgs[e.orgId].aiControlled) continue;
    if (!activeSponsors(state, e.id).some((s) => s.slot === 'primary')) seedSponsors(state, e, Rng.from(state.seed, 'sponsor', next, e.id));
  }
  const changed = state.history.length && state.history[state.history.length - 1].era !== state.rulesEra;
  inbox(state, 'info', `Season ${next} begins`, changed ? `Ledgers reset. ${next} runs under the ${state.rulesEra} rules: ${SERIES.map((x) => profileFor(state, ds, x).seriesName).join(', ')}.` : `Ledgers reset. The ${state.rulesEra} rules carry forward.`);
  void ovr;
}

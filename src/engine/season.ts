// Season loop: field building, idempotent race commits, weekly ticks and the
// "advance" / "sim to" commands shared by Watch and GM modes.
import { aiStrategy, aiWeekly, managedByAI } from './ai';
import { LAST_WEEK } from './calendar';
import { Dataset } from './dataset';
import { driverEligibleIn, MIN_AGE, profileFor, scoreInputFor } from './eligibility';
import { inbox, raceFinance, sponsorProgress, weeklyFinance, weeklySponsorOffers } from './finance';
import { simulateRace, SimOutput } from './race';
import { driverOvr } from './ratings';
import { clamp, deriveSeed } from './rng';
import { hasPostseason, postseasonOpener } from './rules';
import { postseasonAfterRace, scoreRace } from './scoring';
import { CareerState } from './state';
import { planTargets, settleTargets } from './targeting';
import { Driver, Entry, FieldCar, RaceEvent, RaceInput, RaceRecord, SERIES, SeriesId } from './types';

const r1 = (v: number) => Math.round(v * 10) / 10;
function round1<T extends object>(o: T): T {
  const out = {} as Record<string, number>;
  for (const [k, v] of Object.entries(o)) out[k] = r1(v as number);
  return out as T;
}

export function eventById(state: CareerState, id: string) {
  return state.calendar.find((e) => e.id === id);
}

export function driverAvailable(d: Driver | undefined, series: SeriesId) {
  return !!d && !d.retired && d.age >= MIN_AGE[series];
}

/** Which driver is scheduled in an entry for an event (before conflict resolution). */
export function scheduledDriver(state: CareerState, e: Entry, ev: RaceEvent): string | null {
  const cand = [e.lineupOverrides[ev.id], ev.raceIndex !== null ? e.schedule[ev.raceIndex] : undefined, e.driverId];
  for (const id of cand) if (id && driverAvailable(state.drivers[id], e.series)) return id;
  return null;
}

/** Drivers with no active seat in this series who could substitute. */
export function availableSubstitutes(state: CareerState, ev: RaceEvent, used: Set<string>): Driver[] {
  const seated = new Set(Object.values(state.entries).filter((x) => x.active && x.series === ev.series).map((x) => x.driverId));
  return Object.values(state.drivers)
    .filter((d) => driverAvailable(d, ev.series) && !used.has(d.id) && !seated.has(d.id))
    .sort((a, b) => driverOvr(b, ev.series) - driverOvr(a, ev.series));
}

export interface FieldBuild {
  cars: { entry: Entry; driverId: string; note?: string }[];
  problems: { entryId: string; message: string }[];
}

export function buildField(state: CareerState, ds: Dataset, ev: RaceEvent): FieldBuild {
  let ents = Object.values(state.entries).filter((e) => e.active && e.series === ev.series);
  ents.sort((a, b) => a.id.localeCompare(b.id));
  if (ev.kind === 'exhibition' || ev.kind === 'duel') {
    const rated = ents
      .map((e) => {
        const d = state.drivers[scheduledDriver(state, e, ev) ?? ''];
        const perf = state.orgs[e.orgId].perf[e.series];
        const owner = state.ledgers[e.series].owner.comps[e.id];
        return { e, score: (owner?.wins ?? 0) * 20 + (owner?.points ?? 0) * 0.05 + (d ? driverOvr(d, e.series) : 0) + (perf ? (perf.power + perf.handling) / 4 : 0) };
      })
      .sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id));
    if (ev.kind === 'exhibition') ents = rated.slice(0, ev.fieldSize).map((r) => r.e);
    else {
      const second = ev.name.endsWith('2');
      ents = rated.filter((_, i) => i % 2 === (second ? 1 : 0)).map((r) => r.e);
    }
  }
  const used = new Set<string>();
  const numbers = new Set<string>();
  const out: FieldBuild = { cars: [], problems: [] };
  for (const e of ents) {
    if (numbers.has(e.number)) {
      out.problems.push({ entryId: e.id, message: `Duplicate active number #${e.number}; entry skipped.` });
      continue;
    }
    let id = scheduledDriver(state, e, ev);
    let note: string | undefined;
    if (id && used.has(id)) {
      note = `${state.drivers[id].name} is already in another car this race`;
      id = e.driverId && !used.has(e.driverId) && driverAvailable(state.drivers[e.driverId], e.series) ? e.driverId : null;
    }
    if (!id) {
      const playerOwned = state.mode === 'gm' && state.playerOrgId === e.orgId;
      if (playerOwned && !state.gm.autoApprove) out.problems.push({ entryId: e.id, message: `#${e.number} needs a driver for ${ev.name}.` });
      const sub = availableSubstitutes(state, ev, used)[0];
      if (sub) {
        id = sub.id;
        note = `${note ? note + '; ' : ''}substitute ${sub.name}`;
      }
    }
    if (!id) {
      out.problems.push({ entryId: e.id, message: `#${e.number} has no eligible driver.` });
      continue;
    }
    used.add(id);
    numbers.add(e.number);
    out.cars.push({ entry: e, driverId: id, note });
  }
  void ds;
  return out;
}

export function raceInputFor(state: CareerState, ds: Dataset, ev: RaceEvent): RaceInput {
  const fb = buildField(state, ds, ev);
  const field: FieldCar[] = fb.cars.map(({ entry: e, driverId }) => {
    const d = state.drivers[driverId];
    const org = state.orgs[e.orgId];
    const perf = org.perf[e.series] ?? { power: 50, handling: 50, durability: 50, pit: 50, fit: { short: 50, intermediate: 50, superspeedway: 50, road: 50 } };
    const strategy = managedByAI(state, org) ? aiStrategy(state, e, ev) : { ...e.strategy };
    return {
      entryId: e.id,
      driverId,
      orgId: e.orgId,
      number: e.number,
      driverName: d.name,
      orgName: org.name,
      fictional: d.fictional,
      skills: round1(d.skills[e.series]),
      perf: { power: r1(perf.power), handling: r1(perf.handling), durability: r1(perf.durability), pit: r1(perf.pit), fit: round1(perf.fit) },
      strategy,
      coaching: r1(clamp((org.ops.simulator / 3) * 0.7 + (d.morale - 50) / 250, 0, 1) * 10) / 10,
      manufacturer: e.manufacturer,
    };
  });
  const lock = state.overrides.raceWins[ev.id];
  const lockEntry = lock && field.some((f) => f.entryId === lock.entryId && f.driverId === lock.driverId) ? lock.entryId : lock ? field.find((f) => f.driverId === lock.driverId)?.entryId ?? null : null;
  return {
    eventId: ev.id,
    seed: deriveSeed(state.seed, 'race', ev.id),
    series: ev.series,
    trackType: ev.trackType,
    shape: ev.shape,
    laps: ev.laps,
    lapSec: ev.lapSec,
    stageEnds: ev.stageEnds,
    kind: ev.kind,
    field,
    constraints: { minPosition: {}, maxPosition: {}, forcedWinner: lockEntry, protect: [] },
  };
}

/** Preview what the race would look like right now (does not commit). */
export function previewRace(state: CareerState, ds: Dataset, eventId: string): SimOutput {
  const ev = eventById(state, eventId)!;
  return simulateRace(raceInputFor(state, ds, ev));
}

/** Stored replay for a committed race (regenerated deterministically from the stored input). */
export function replayFor(state: CareerState, eventId: string): SimOutput | null {
  const rec = state.results[eventId];
  if (!rec) return null;
  return simulateRace(rec.input);
}

export function decisionsNeeded(state: CareerState, ds: Dataset, ev: RaceEvent): string[] {
  if (state.mode !== 'gm' || !state.playerOrgId) return [];
  const msgs: string[] = [];
  const mine = Object.values(state.entries).filter((e) => e.active && e.orgId === state.playerOrgId && e.series === ev.series);
  if (!mine.length) return msgs;
  const fb = buildField(state, ds, ev);
  for (const p of fb.problems) if (mine.some((m) => m.id === p.entryId)) msgs.push(p.message);
  if (!state.gm.autoApprove && ev.kind === 'points' && !state.gm.reports[`approved:${ev.id}`]) msgs.push(`Confirm lineup and strategy for ${ev.name}.`);
  return msgs;
}

export function approveEvent(state: CareerState, eventId: string) {
  state.gm.reports[`approved:${eventId}`] = ['approved'];
  if (state.gm.pendingDecision === eventId) state.gm.pendingDecision = null;
}

/** Commit a race exactly once. Re-committing returns the stored record. */
export function commitEvent(state: CareerState, ds: Dataset, eventId: string): RaceRecord {
  const existing = state.results[eventId];
  if (existing) return existing;
  const ev = eventById(state, eventId);
  if (!ev) throw new Error(`Unknown event ${eventId}`);
  if (state.phase !== 'season') throw new Error('Races can only run during the season.');
  const input = raceInputFor(state, ds, ev);
  if (input.field.length < 2) throw new Error(`Not enough cars for ${ev.name}.`);
  let sim = simulateRace(input);
  const influence: string[] = [];
  if (input.constraints.forcedWinner) {
    const d = input.field.find((f) => f.entryId === input.constraints.forcedWinner)!;
    influence.push(`Editor race-win lock: ${d.driverName} (#${d.number}) placed first; finishing order and ledgers reconciled.`);
  }
  // Title targets: smallest finish change that keeps each target's path.
  let plan = planTargets(state, ds, ev, input, sim.result);
  if (plan.needsProtect) {
    // Re-run with the target protected, then re-plan positions on that race.
    input.constraints.protect = plan.constraints.protect;
    sim = simulateRace(input);
    plan = planTargets(state, ds, ev, input, sim.result);
  }
  if (plan.changed) {
    input.constraints = plan.constraints;
    sim = simulateRace(input);
  }
  for (const n of plan.notes) {
    influence.push(`Title target — ${n.reason}`);
    const t = state.overrides.titleTargets.find((x) => x.id === n.targetId);
    t?.influenced.push({ eventId: ev.id, from: n.from, to: n.to, reason: n.reason, subject: n.subject });
  }
  for (const b of plan.barriers) {
    const t = state.overrides.titleTargets.find((x) => x.id === b.targetId);
    t?.notes.push(b.reason);
  }
  const p = profileFor(state, ds, ev.series);
  const led = state.ledgers[ev.series];
  const receipt = scoreRace(led, scoreInputFor(state, ds, ev, input, sim.result));
  if (ev.kind === 'points' && ev.raceIndex !== null) {
    for (const l of [led.driver, led.owner]) {
      const r = postseasonAfterRace(p, l, ev.raceIndex, ev.id);
      if (r) {
        receipt.items.push(...r.items);
        receipt.notes.push(...r.notes.map((n) => `${l.kind === 'driver' ? 'Driver' : 'Owner'} ledger: ${n}`));
      }
    }
  }
  const rec: RaceRecord = { eventId: ev.id, input, result: sim.result, receipt, influence, postRace: [] };
  state.results[ev.id] = rec;
  raceFinance(state, ds, ev, rec);
  if (ev.kind === 'points') sponsorProgress(state, ev, rec);
  // Driver experience and morale.
  for (const r of sim.result.cars) {
    const d = state.drivers[r.driverId];
    if (!d) continue;
    if (ev.kind === 'points') d.experience++;
    d.morale = clamp(d.morale + (r.finish <= 5 ? 3 : r.finish <= 15 ? 1 : r.status !== 'running' ? -3 : -1), 5, 100);
  }
  if (state.overrides.raceWins[ev.id]) delete state.overrides.raceWins[ev.id];
  settleTargets(state, ds, ev);
  // GM post-race report.
  if (state.mode === 'gm' && state.playerOrgId) {
    const mine = sim.result.cars.filter((r) => state.entries[r.entryId]?.orgId === state.playerOrgId);
    for (const r of mine) {
      const f = input.field.find((x) => x.entryId === r.entryId)!;
      const pts = receipt.items.filter((i) => i.competitorId === r.entryId && i.ledger === 'owner').reduce((a, i) => a + i.points, 0);
      const lines = [
        `#${f.number} ${f.driverName}: started P${r.start}, finished P${r.finish}${r.status !== 'running' ? ` (${r.status === 'crash' ? 'crashed' : 'mechanical failure'} on lap ${r.outLap})` : ''}.`,
        `Strategy: ${f.strategy.setup} setup, ${f.strategy.risk} risk, ${f.strategy.pit} pit plan. ${r.pitStops} stops, ${r.incidents} incident(s), ${r.lapsLed} laps led.`,
        `Owner points earned: ${pts}.`,
      ];
      const money = state.gm.ledger.filter((l) => l.key.startsWith(`race:${ev.id}:`) && (l.key.includes(r.entryId) || mine.length === 1));
      if (money.length) lines.push(`Race-day money: ${money.map((m) => `${m.category} ${m.amount >= 0 ? '+' : ''}${Math.round(m.amount)}K`).join(', ')}.`);
      if (rec.influence.length) lines.push(...rec.influence);
      rec.postRace.push(...lines);
    }
    if (mine.length) inbox(state, 'result', `${ev.name}: ${mine.map((r) => `#${r.number} P${r.finish}`).join(', ')}`, rec.postRace.join('\n'));
  }
  state.updatedAt = new Date().toISOString();
  return rec;
}

/** Weekly close: AI managers, team costs, R&D, sponsor offers. Runs once per week. */
export function closeWeek(state: CareerState, ds: Dataset, week: number) {
  if (state.weeksClosed.includes(week)) return;
  aiWeekly(state, ds, week);
  weeklyFinance(state, ds, week);
  weeklySponsorOffers(state, week + 1);
  state.weeksClosed.push(week);
  // Late-season retirement watch for GMs.
  if (week === 30 && state.mode === 'gm' && state.playerOrgId) {
    const mine = Object.values(state.contracts).filter((c) => c.orgId === state.playerOrgId && c.endYear >= state.year).map((c) => state.drivers[c.driverId]);
    const leaving = mine.filter((d) => d && d.age + 1 >= d.retirementAge);
    if (leaving.length) inbox(state, 'warning', 'Likely retirements', `${leaving.map((d) => d.name).join(', ')} will reach retirement age this offseason.`);
  }
}

export function pendingEvents(state: CareerState) {
  return state.calendar.filter((e) => !state.results[e.id]);
}

export function nextEvent(state: CareerState) {
  return state.calendar.find((e) => !state.results[e.id]) ?? null;
}

export function seasonComplete(state: CareerState) {
  return state.calendar.every((e) => !!state.results[e.id]);
}

export type StepOutcome =
  | { kind: 'race'; eventId: string }
  | { kind: 'week'; week: number }
  | { kind: 'paused'; eventId: string; reasons: string[] }
  | { kind: 'done' };

/** Advance the simulation by one committed unit (one race, or one week close). */
export function step(state: CareerState, ds: Dataset, opts: { ignoreDecisions?: boolean } = {}): StepOutcome {
  if (state.phase !== 'season') return { kind: 'done' };
  const next = nextEvent(state);
  if (!next) {
    if (state.week <= LAST_WEEK) {
      closeWeek(state, ds, state.week);
      const w = state.week;
      state.week = LAST_WEEK + 1;
      return { kind: 'week', week: w };
    }
    return { kind: 'done' };
  }
  if (next.week > state.week) {
    const w = state.week;
    closeWeek(state, ds, w);
    state.week = w + 1;
    return { kind: 'week', week: w };
  }
  if (!opts.ignoreDecisions) {
    const reasons = decisionsNeeded(state, ds, next);
    if (reasons.length) {
      state.gm.pendingDecision = next.id;
      return { kind: 'paused', eventId: next.id, reasons };
    }
  }
  commitEvent(state, ds, next.id);
  return { kind: 'race', eventId: next.id };
}

/** Resolve every pending race in the current week, then close the week. */
export function advanceWeek(state: CareerState, ds: Dataset, opts: { ignoreDecisions?: boolean } = {}): StepOutcome[] {
  const out: StepOutcome[] = [];
  const startWeek = state.week;
  for (let guard = 0; guard < 50; guard++) {
    if (state.week !== startWeek || state.phase !== 'season') break;
    const o = step(state, ds, opts);
    out.push(o);
    if (o.kind === 'paused' || o.kind === 'done') break;
  }
  return out;
}

export interface SimTarget {
  label: string;
  eventId: string | null; // stop immediately BEFORE this event (null = to season end)
  series: SeriesId | null;
}

/** Postseason opener per series, or a series' next relevant race/finale when it has no Chase. */
export function playoffTargets(state: CareerState, ds: Dataset): SimTarget[] {
  const out: SimTarget[] = [];
  for (const s of SERIES) {
    const p = profileFor(state, ds, s);
    const opener = postseasonOpener(p);
    if (opener !== null) {
      const ev = state.calendar.find((e) => e.series === s && e.raceIndex === opener);
      if (ev && !state.results[ev.id]) out.push({ label: `${p.seriesName} postseason opener (${ev.name}, week ${ev.week})`, eventId: ev.id, series: s });
    } else {
      const fin = state.calendar.find((e) => e.series === s && e.raceIndex === p.scheduledRaces);
      if (fin && !state.results[fin.id]) out.push({ label: `${p.seriesName} has no Chase — sim to its finale (${fin.name}, week ${fin.week})`, eventId: fin.id, series: s });
    }
  }
  return out;
}

export function defaultPlayoffTarget(state: CareerState, ds: Dataset): SimTarget | null {
  const t = playoffTargets(state, ds).filter((x) => x.series && hasPostseason(profileFor(state, ds, x.series)));
  const idx = (id: string | null) => state.calendar.findIndex((e) => e.id === id);
  t.sort((a, b) => idx(a.eventId) - idx(b.eventId));
  return t[0] ?? null;
}

export function finaleTarget(state: CareerState, ds: Dataset, series: SeriesId): SimTarget | null {
  const p = profileFor(state, ds, series);
  const fin = state.calendar.find((e) => e.series === series && e.raceIndex === p.scheduledRaces);
  if (!fin || state.results[fin.id]) return null;
  return { label: `${p.seriesName} finale`, eventId: fin.id, series };
}

/** Is the next step still before the target event? */
export function beforeTarget(state: CareerState, t: SimTarget): boolean {
  if (!t.eventId) return !seasonComplete(state) || state.week <= LAST_WEEK;
  const next = nextEvent(state);
  if (!next) return false;
  return next.id !== t.eventId;
}

/** Run synchronously to a target (UI uses the chunked variant with cancel). */
export function simTo(state: CareerState, ds: Dataset, t: SimTarget, opts: { ignoreDecisions?: boolean; maxSteps?: number } = {}): StepOutcome[] {
  const out: StepOutcome[] = [];
  for (let i = 0; i < (opts.maxSteps ?? 5000) && beforeTarget(state, t); i++) {
    const o = step(state, ds, opts);
    out.push(o);
    if (o.kind === 'paused' || o.kind === 'done') break;
  }
  return out;
}

export function driverEligibleForSeries(state: CareerState, ds: Dataset, driverId: string, series: SeriesId) {
  return driverEligibleIn(profileFor(state, ds, series), state.drivers[driverId], series);
}

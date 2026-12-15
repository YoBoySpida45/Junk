// Title targets and race-win locks. Targets resolve through the real scoring
// and postseason rules: before each race commits, the planner looks for the
// smallest finishing-position change that keeps the target's title path alive,
// preferring the unedited outcome whenever it already does.
import { Dataset } from './dataset';
import { driverEligibleIn, profileFor, scoreInputFor } from './eligibility';
import { finishPoints, RuleProfile } from './rules';
import { byPoints, postseasonAfterRace, scoreRace } from './scoring';
import { CareerState, Ledger, TitleTarget } from './state';
import { RaceConstraints, RaceEvent, RaceInput, RaceResult, SeriesId } from './types';

type LedgerPair = { driver: Ledger; owner: Ledger };

/** Move one entry to a finishing position (others shift down) — used for trial scoring. */
export function moveTo(result: RaceResult, entryId: string, pos: number): RaceResult {
  const cars = result.cars.map((c) => ({ ...c }));
  const cur = cars.findIndex((c) => c.entryId === entryId);
  if (cur < 0) return result;
  const [c] = cars.splice(cur, 1);
  if (c.status !== 'running') {
    c.status = 'running';
    c.outLap = null;
    c.lapsCompleted = result.totalLaps;
  }
  cars.splice(pos - 1, 0, c);
  cars.forEach((x, i) => (x.finish = i + 1));
  return { ...result, cars };
}

function trialLedgers(state: CareerState, ds: Dataset, ev: RaceEvent, input: RaceInput, result: RaceResult): LedgerPair {
  const p = profileFor(state, ds, ev.series);
  const led: LedgerPair = structuredClone(state.ledgers[ev.series]);
  scoreRace(led, scoreInputFor(state, ds, ev, input, result));
  if (ev.raceIndex !== null) {
    postseasonAfterRace(p, led.driver, ev.raceIndex, ev.id);
    postseasonAfterRace(p, led.owner, ev.raceIndex, ev.id);
  }
  return led;
}

export function swing(p: RuleProfile): number {
  return finishPoints(p, 1) - finishPoints(p, 15) + (p.stage ? 8 : 0);
}

/** Does the target still have a healthy title path after this race (ledger state given)? */
export function pathHealthy(p: RuleProfile, l: Ledger, id: string, raceIndex: number): { ok: boolean; decisive: boolean; why: string } {
  const post = l.post;
  const me = l.comps[id];
  if (!me) return { ok: false, decisive: false, why: 'no starts yet' };
  if (raceIndex === p.scheduledRaces) return { ok: post.champion === id, decisive: true, why: 'finale' };
  if (p.format === 'elimination' && post.status === 'playoffs') {
    if (!post.alive.includes(id)) return { ok: false, decisive: true, why: 'eliminated' };
    const round = p.rounds[post.roundIndex];
    if (!round) return { ok: true, decisive: false, why: '' };
    // Round just closed at this race (alive already updated) -> advancing is enough.
    if (raceIndex === p.rounds[post.roundIndex - 1]?.lastRace) return { ok: true, decisive: true, why: 'advanced' };
    if (round.final) return { ok: true, decisive: false, why: '' };
    if (me.roundFinishes.includes(1)) return { ok: true, decisive: false, why: 'round win' };
    const others = post.alive.filter((x) => x !== id).map((x) => l.comps[x]).sort((a, b) => b.points - a.points);
    const line = others[round.advance - 1]?.points ?? 0;
    const left = round.lastRace - raceIndex;
    return { ok: me.points - line >= -left * swing(p) * 0.45, decisive: false, why: 'round cut line' };
  }
  if (post.status === 'regular' && p.format !== 'cumulative') {
    if (raceIndex === p.regularSeasonRaces) return { ok: post.qualifiers.includes(id), decisive: true, why: 'cut' };
    const ord = byPoints(p, l).filter((c) => c.eligible);
    const rank = ord.findIndex((c) => c.id === id) + 1;
    if (p.format === 'elimination' && me.wins > 0 && (p.winnerTopN === null || rank <= p.winnerTopN)) return { ok: true, decisive: false, why: 'win in hand' };
    const others = ord.filter((c) => c.id !== id);
    const line = others[p.qualifiers - 1]?.points ?? 0;
    const left = p.regularSeasonRaces - raceIndex;
    return { ok: me.points - line >= -left * swing(p) * 0.45, decisive: false, why: 'regular-season cut line' };
  }
  if (post.status === 'regular' && raceIndex === p.regularSeasonRaces && p.format !== 'cumulative') return { ok: post.qualifiers.includes(id), decisive: true, why: 'cut' };
  if (post.status === 'playoffs' && !post.qualifiers.includes(id)) return { ok: false, decisive: true, why: 'not a Chase qualifier' };
  // Cumulative season or cumulative Chase: stay within reach of the leader.
  const pool = post.status === 'playoffs' ? post.qualifiers.map((x) => l.comps[x]) : Object.values(l.comps).filter((c) => c.eligible);
  const leader = pool.filter((c) => c.id !== id).sort((a, b) => b.points - a.points)[0];
  const left = p.scheduledRaces - raceIndex;
  return { ok: !leader || me.points - leader.points >= -left * swing(p) * 0.45, decisive: false, why: 'points gap' };
}

export interface TargetPlan {
  constraints: RaceConstraints;
  changed: boolean;
  needsProtect: boolean;
  notes: { targetId: string; from: number; to: number; reason: string; subject: 'target' | 'rival' }[];
  barriers: { targetId: string; reason: string }[];
}

export function activeTargets(state: CareerState, series: SeriesId) {
  return state.overrides.titleTargets.filter((t) => t.status === 'active' && t.series === series && t.year === state.year).sort((a, b) => (a.ledger === 'driver' ? -1 : 1) - (b.ledger === 'driver' ? -1 : 1));
}

export function planTargets(state: CareerState, ds: Dataset, ev: RaceEvent, input: RaceInput, raw: RaceResult): TargetPlan {
  const plan: TargetPlan = { constraints: structuredClone(input.constraints), changed: false, needsProtect: false, notes: [], barriers: [] };
  if (ev.kind !== 'points' || ev.raceIndex === null) return plan;
  const targets = activeTargets(state, ev.series);
  if (!targets.length) return plan;
  const p = profileFor(state, ds, ev.series);
  let result = raw;
  for (const t of targets) {
    const entryId = t.ledger === 'owner' ? t.competitorId : input.field.find((f) => f.driverId === t.competitorId)?.entryId;
    if (!entryId || !result.cars.some((c) => c.entryId === entryId)) {
      plan.barriers.push({ targetId: t.id, reason: `${t.competitorName} is not entered in ${ev.name}.` });
      continue;
    }
    const lockedWinner = plan.constraints.forcedWinner && plan.constraints.forcedWinner !== entryId ? plan.constraints.forcedWinner : null;
    const best = lockedWinner ? 2 : 1;
    const rawPos = result.cars.find((c) => c.entryId === entryId)!.finish;
    const rawRunning = result.cars.find((c) => c.entryId === entryId)!.status === 'running';
    const check = (res: RaceResult) => {
      const led = trialLedgers(state, ds, ev, input, res);
      return pathHealthy(p, t.ledger === 'driver' ? led.driver : led.owner, t.competitorId, ev.raceIndex!);
    };
    const base = check(result);
    if (base.ok && rawRunning) continue; // unedited outcome preserves the path
    let chosen: number | null = null;
    for (let pos = Math.min(rawPos, result.cars.length); pos >= best; pos--) {
      const h = check(moveTo(result, entryId, pos));
      if (h.ok) {
        chosen = pos;
        break;
      }
    }
    if (chosen === null) {
      chosen = best;
    }
    if (chosen < rawPos || !rawRunning) {
      plan.constraints.minPosition[entryId] = Math.min(chosen, plan.constraints.minPosition[entryId] ?? 99);
      if (!rawRunning) {
        plan.needsProtect = true;
        plan.constraints.protect = [...new Set([...(plan.constraints.protect ?? []), entryId])];
      }
      plan.changed = true;
      plan.notes.push({ targetId: t.id, from: rawPos, to: chosen, reason: `${t.competitorName}: ${base.why || 'title path'} needed P${chosen} (unedited P${rawPos}${rawRunning ? '' : ', out of the race'}).`, subject: 'target' });
      result = moveTo(result, entryId, chosen);
    }
    // Moving the target alone was not enough: push back the rivals who block the path,
    // each by the smallest amount that works, nearest threat first.
    let h = check(result);
    if (!h.ok) {
      const ownLed = (res: RaceResult) => {
        const led = trialLedgers(state, ds, ev, input, res);
        return t.ledger === 'driver' ? led.driver : led.owner;
      };
      const l0 = ownLed(result);
      const myPts = l0.comps[t.competitorId]?.points ?? 0;
      const pool = Object.values(l0.comps).filter((c) => c.id !== t.competitorId && c.eligible && (l0.post.status !== 'playoffs' || (p.format === 'elimination' ? l0.post.alive : l0.post.qualifiers).includes(c.id)));
      const leaderFirst = h.why === 'points gap' || h.why === 'finale';
      const rivals = pool
        .filter((c) => c.points >= myPts - swing(p))
        .sort((a, b) => (leaderFirst ? b.points - a.points : a.points - b.points))
        .slice(0, 6);
      const running = () => result.cars.filter((c) => c.status === 'running').length;
      for (const r of rivals) {
        if (h.ok) break;
        const rEntry = t.ledger === 'owner' ? r.id : input.field.find((f) => f.driverId === r.id)?.entryId;
        if (!rEntry || rEntry === entryId || rEntry === lockedWinner) continue;
        const car = result.cars.find((c) => c.entryId === rEntry);
        if (!car || car.status !== 'running') continue;
        const cur = car.finish;
        const last = running();
        if (cur >= last) continue;
        let q = last;
        for (let pos = cur + 1; pos <= last; pos++) {
          if (check(moveTo(result, rEntry, pos)).ok) {
            q = pos;
            break;
          }
        }
        result = moveTo(result, rEntry, q);
        plan.constraints.maxPosition = { ...(plan.constraints.maxPosition ?? {}), [rEntry]: q };
        plan.changed = true;
        plan.notes.push({ targetId: t.id, from: cur, to: q, reason: `${r.name} held to P${q} (unedited P${cur}) to keep ${t.competitorName}'s ${h.why || 'title path'}.`, subject: 'rival' });
        h = check(result);
      }
      if (!h.ok && h.decisive) plan.barriers.push({ targetId: t.id, reason: `Even with rival finishes changed, ${t.competitorName}'s title path could not be kept at ${ev.name} (${h.why}).` });
    }
  }
  return plan;
}

// ------------------------------------------------------------ previews

export interface Preview {
  ok: boolean;
  reasons: string[];
  warnings: string[];
}

function remainingPoints(state: CareerState, series: SeriesId) {
  return state.calendar.filter((e) => e.series === series && e.kind === 'points' && !state.results[e.id]);
}

export function evaluateTitleTarget(state: CareerState, ds: Dataset, series: SeriesId, ledger: 'driver' | 'owner', competitorId: string, replace = false): Preview {
  const pv: Preview = { ok: true, reasons: [], warnings: [] };
  const p = profileFor(state, ds, series);
  const l = state.ledgers[series][ledger];
  const fail = (r: string) => {
    pv.ok = false;
    pv.reasons.push(r);
  };
  if (state.phase !== 'season') fail('Title targets can only be scheduled during a season.');
  const left = remainingPoints(state, series);
  if (!left.length) fail('This championship is already decided.');
  if (ledger === 'driver') {
    const d = state.drivers[competitorId];
    if (!d) fail('Unknown driver.');
    else {
      if (d.retired) fail(`${d.name} is retired.`);
      if (!driverEligibleIn(p, d, series)) fail(`${d.name} is not eligible for ${p.seriesName} driver points (declared ${d.declaredSeries}).`);
      const seated = Object.values(state.entries).some((e) => e.active && e.series === series && (e.driverId === d.id || Object.values(e.schedule).includes(d.id)));
      if (!seated) fail(`${d.name} has no ${p.seriesName} seat this season.`);
    }
  } else {
    const e = state.entries[competitorId];
    if (!e || !e.active || e.series !== series) fail('Owner targets need an active entry in this series.');
  }
  const existing = state.overrides.titleTargets.find((t) => t.status === 'active' && t.series === series && t.year === state.year && t.ledger === ledger);
  if (existing && !replace) fail(`An active ${ledger} title target already exists (${existing.competitorName}). Cancel it first or choose replace.`);
  const other = state.overrides.titleTargets.find((t) => t.status === 'active' && t.series === series && t.year === state.year && t.ledger !== ledger);
  if (other) {
    const myEntry = ledger === 'owner' ? competitorId : Object.values(state.entries).find((e) => e.active && e.series === series && e.driverId === competitorId)?.id;
    const otherEntry = other.ledger === 'owner' ? other.competitorId : Object.values(state.entries).find((e) => e.active && e.series === series && e.driverId === other.competitorId)?.id;
    if (myEntry !== otherEntry) pv.warnings.push(`Conflict: the ${other.ledger} target (${other.competitorName}) is a different car. Both titles may not be reachable; the driver target is planned first.`);
  }
  const post = l.post;
  if (post.status === 'complete') fail('Championship already complete.');
  if (post.status === 'playoffs') {
    if (!post.qualifiers.includes(competitorId)) fail('Did not qualify for the postseason. Load a pre-cutoff checkpoint to choose this target.');
    else if (p.format === 'elimination' && !post.alive.includes(competitorId)) fail('Already eliminated from the playoffs. Load a checkpoint from before that cutoff.');
  }
  // Mathematical reach for points-based routes.
  const me = l.comps[competitorId];
  const myPts = me?.points ?? 0;
  const maxPer = finishPoints(p, 1) + (p.stage ? 20 : 0) + 6;
  const minPer = finishPoints(p, p.finish.length);
  if (pv.ok && post.status === 'regular' && p.format !== 'elimination') {
    const n = p.format === 'cumulative' ? 1 : p.qualifiers;
    const races = p.format === 'cumulative' ? left.length : Math.max(0, p.regularSeasonRaces - (p.scheduledRaces - left.length));
    const ord = byPoints(p, l).filter((c) => c.eligible && c.id !== competitorId);
    const line = ord[n - 1]?.points ?? 0;
    if (p.format !== 'cumulative' && races === 0) fail('The regular-season cut has passed.');
    else if (myPts + races * maxPer < line + races * minPer) fail(`Out of reach: ${line - myPts} points behind the ${p.format === 'cumulative' ? 'leader' : 'cut line'} with ${races} races left.`);
  }
  if (pv.ok && post.status === 'regular' && p.format === 'elimination') {
    const races = Math.max(0, p.regularSeasonRaces - (p.scheduledRaces - left.length));
    if (races === 0) fail('The regular-season cut has passed.');
    else pv.warnings.push(`Qualification route: a regular-season win (top ${p.winnerTopN ?? 'any'}) or a top-${p.qualifiers} points finish within ${races} races.`);
  }
  if (pv.ok && post.status === 'playoffs' && p.format !== 'elimination' && p.format !== 'cumulative') {
    const leader = post.qualifiers.filter((x) => x !== competitorId).map((x) => l.comps[x]).sort((a, b) => b.points - a.points)[0];
    if (leader && myPts + left.length * maxPer < leader.points + left.length * minPer) fail(`Out of reach: ${leader.points - myPts} points behind with ${left.length} races left.`);
  }
  // Locks that interfere.
  for (const ev of left) {
    const lock = state.overrides.raceWins[ev.id];
    if (!lock) continue;
    const lockIsMe = ledger === 'driver' ? lock.driverId === competitorId : lock.entryId === competitorId;
    if (lockIsMe) continue;
    if (ev.raceIndex === p.scheduledRaces) {
      if (p.format === 'elimination') pv.warnings.push(`Race-win lock at the finale (${state.drivers[lock.driverId]?.name}): fine if that driver is outside the title field; a conflict if they become a finalist.`);
      else pv.warnings.push(`Race-win lock at the finale (${state.drivers[lock.driverId]?.name}) caps the target at P2 there.`);
      const rival = ledger === 'driver' ? lock.driverId : lock.entryId;
      if (p.format === 'elimination' && post.finalists.includes(rival)) fail(`Conflict: ${state.drivers[lock.driverId]?.name} is a locked finale winner and a title finalist.`);
    } else pv.warnings.push(`Race-win lock: ${state.drivers[lock.driverId]?.name} at ${ev.name} (target capped at P2 there).`);
  }
  return pv;
}

export function addTitleTarget(state: CareerState, ds: Dataset, series: SeriesId, ledger: 'driver' | 'owner', competitorId: string, replace = false): TitleTarget {
  const pv = evaluateTitleTarget(state, ds, series, ledger, competitorId, replace);
  if (!pv.ok) throw new Error(pv.reasons.join(' '));
  if (replace)
    for (const t of state.overrides.titleTargets)
      if (t.status === 'active' && t.series === series && t.year === state.year && t.ledger === ledger) {
        t.status = 'cancelled';
        t.notes.push('Replaced by a new target.');
      }
  const name = ledger === 'driver' ? state.drivers[competitorId].name : `${state.orgs[state.entries[competitorId].orgId].name} #${state.entries[competitorId].number}`;
  const t: TitleTarget = { id: `tt-${state.year}-${series}-${ledger}-${competitorId}`, series, year: state.year, ledger, competitorId, competitorName: name, createdAt: new Date().toISOString(), status: 'active', notes: [...pv.warnings], influenced: [] };
  state.overrides.titleTargets = state.overrides.titleTargets.filter((x) => x.id !== t.id);
  state.overrides.titleTargets.push(t);
  return t;
}

/** Update target status after a race commits. */
export function settleTargets(state: CareerState, ds: Dataset, ev: RaceEvent) {
  const p = profileFor(state, ds, ev.series);
  for (const t of activeTargets(state, ev.series)) {
    const l = state.ledgers[ev.series][t.ledger];
    if (l.post.status === 'complete') {
      t.status = l.post.champion === t.competitorId ? 'achieved' : 'failed';
      t.notes.push(t.status === 'achieved' ? `Title awarded at ${ev.name} through ${p.format} rules.` : `Title went to ${l.comps[l.post.champion ?? '']?.name ?? 'another competitor'}.`);
    } else if (l.post.status === 'playoffs' && (!l.post.qualifiers.includes(t.competitorId) || (p.format === 'elimination' && !l.post.alive.includes(t.competitorId)))) {
      t.status = 'failed';
      t.notes.push(`Title path closed at ${ev.name}.`);
    }
  }
}

export function previewRaceWinLock(state: CareerState, ds: Dataset, eventId: string, driverId: string, fieldDrivers: { entryId: string; driverId: string }[]): Preview & { entryId: string | null } {
  const pv: Preview & { entryId: string | null } = { ok: true, reasons: [], warnings: [], entryId: null };
  const ev = state.calendar.find((e) => e.id === eventId);
  const fail = (r: string) => {
    pv.ok = false;
    pv.reasons.push(r);
  };
  if (!ev) {
    fail('Unknown event.');
    return pv;
  }
  if (state.results[eventId]) fail('That race is already complete. Choose an upcoming race.');
  const car = fieldDrivers.find((f) => f.driverId === driverId);
  if (!car) fail(`${state.drivers[driverId]?.name ?? 'Driver'} is not in the field for ${ev.name}.`);
  else pv.entryId = car.entryId;
  const existing = state.overrides.raceWins[eventId];
  if (existing && existing.driverId !== driverId) pv.warnings.push(`Replaces the existing lock for ${state.drivers[existing.driverId]?.name}.`);
  for (const t of activeTargets(state, ev.series)) {
    const isTarget = t.ledger === 'driver' ? t.competitorId === driverId : t.competitorId === pv.entryId;
    if (isTarget) continue;
    const p = profileFor(state, ds, ev.series);
    if (ev.raceIndex === p.scheduledRaces && p.format === 'elimination') {
      if (state.ledgers[ev.series][t.ledger].post.finalists.includes(t.ledger === 'driver' ? driverId : pv.entryId ?? '')) fail(`Conflict: ${state.drivers[driverId]?.name} is a title finalist and the ${t.competitorName} title target must finish ahead of every finalist.`);
      else pv.warnings.push(`A title target exists for ${t.competitorName}; a winner outside the title field is compatible.`);
    } else pv.warnings.push(`Title target ${t.competitorName} will be capped at P2 in this race.`);
  }
  return pv;
}

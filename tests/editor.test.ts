import { describe, expect, test } from 'vitest';
import {
  applyEdit,
  buildField,
  CareerState,
  commitEvent,
  createCareer,
  driverOvr,
  enterOffseason,
  evaluateTitleTarget,
  finaleTarget,
  ruleProfile,
  simTo,
  standings,
  validateEdit,
} from '../src/engine';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

describe('editor guards and stat edits', () => {
  test('transfers are refused during the season and allowed in the offseason', () => {
    const s = createCareer(ds, { era: 2026, mode: 'watch', seed: 1 });
    const d = Object.values(s.entries).find((e) => e.active && e.series === 'CUP')!.driverId!;
    const e2 = Object.values(s.entries).find((e) => e.active && e.series === 'OREILLY')!;
    const v = validateEdit(s, ds, { kind: 'transfer', op: 'move', driverId: d, entryId: e2.id });
    expect(v.ok).toBe(false);
    expect(v.errors.join(' ')).toMatch(/only available in the shared offseason/);
    expect(() => applyEdit(s, ds, { kind: 'transfer', op: 'move', driverId: d, entryId: e2.id })).toThrow();

    const done = completedSeason(2026);
    enterOffseason(done);
    const cupSeat = Object.values(done.entries).find((e) => e.active && e.series === 'CUP' && e.driverId && !done.drivers[e.driverId].retired)!;
    const target = Object.values(done.entries).find((e) => e.active && e.series === 'OREILLY' && !e.nextYearDriverId)!;
    const cmd = { kind: 'transfer' as const, op: 'move' as const, driverId: cupSeat.driverId!, entryId: target.id };
    expect(validateEdit(done, ds, cmd).ok).toBe(true);
    applyEdit(done, ds, cmd);
    expect(done.entries[target.id].nextYearDriverId).toBe(cupSeat.driverId);
    expect(done.editor.log[0].kind).toBe('transfer');
  });

  test('driver and team edits change ratings for future races only', () => {
    const s = completedSeason(2019);
    const d = Object.values(s.drivers).find((x) => x.historical && !x.retired)!;
    const careerBefore = JSON.stringify(s.results);
    applyEdit(s, ds, { kind: 'driver', driverId: d.id, patch: { skills: { racePace: 99, racecraft: 99 }, potential: 95 } });
    expect(s.drivers[d.id].skills[d.homeSeries].racePace).toBe(99);
    expect(driverOvr(s.drivers[d.id])).toBeGreaterThan(0);
    expect(JSON.stringify(s.results)).toBe(careerBefore);
    expect(validateEdit(s, ds, { kind: 'driver', driverId: d.id, patch: { potential: 140 } }).ok).toBe(false);
    const org = Object.values(s.orgs).find((o) => o.perf.CUP)!;
    applyEdit(s, ds, { kind: 'team', orgId: org.id, patch: { series: 'CUP', perf: { power: 90 } } });
    expect(s.orgs[org.id].perf.CUP!.power).toBe(90);
  });

  test('a forced race winner wins and both ledgers follow', () => {
    const s = createCareer(ds, { era: 2026, mode: 'watch', seed: 4 });
    const ev = s.calendar.find((e) => e.series === 'CUP' && e.raceIndex === 3)!;
    simTo(s, ds, { label: 'x', eventId: ev.id, series: 'CUP' });
    const field = buildField(s, ds, ev).cars;
    const weakest = field.map((c) => ({ c, o: driverOvr(s.drivers[c.driverId], 'CUP') })).sort((a, b) => a.o - b.o)[0].c;
    applyEdit(s, ds, { kind: 'raceWin', eventId: ev.id, driverId: weakest.driverId });
    const rec = commitEvent(s, ds, ev.id);
    expect(rec.result.cars[0].driverId).toBe(weakest.driverId);
    expect(rec.result.cars[0].status).toBe('running');
    expect(rec.result.cars[0].lapsLed).toBeGreaterThan(0);
    expect(rec.influence.join(' ')).toMatch(/race-win lock/);
    expect(s.ledgers.CUP.driver.comps[weakest.driverId].wins).toBe(1);
    expect(s.ledgers.CUP.owner.comps[weakest.entry.id].wins).toBe(1);
    expect(s.overrides.raceWins[ev.id]).toBeUndefined();
  });
});

function toFinale(era: 2019 | 2008, series: 'CUP' | 'OREILLY', seed: number): CareerState {
  const s = createCareer(ds, { era, mode: 'watch', seed });
  simTo(s, ds, finaleTarget(s, ds, series)!);
  return s;
}

describe('title targets', () => {
  test('elimination: target finishes ahead of the other finalists while someone else wins the finale', () => {
    const s = toFinale(2019, 'CUP', 6);
    const l = s.ledgers.CUP.driver;
    expect(l.post.finalists).toHaveLength(4);
    const fin = s.calendar.find((e) => e.series === 'CUP' && e.raceIndex === 36)!;
    const field = buildField(s, ds, fin).cars;
    // Weakest finalist is the target; a strong non-finalist is locked to win the race.
    const finalists = [...l.post.finalists].sort((a, b) => driverOvr(s.drivers[a], 'CUP') - driverOvr(s.drivers[b], 'CUP'));
    const target = finalists[0];
    const winner = field.map((c) => c.driverId).filter((id) => !l.post.finalists.includes(id)).sort((a, b) => driverOvr(s.drivers[b], 'CUP') - driverOvr(s.drivers[a], 'CUP'))[0];
    applyEdit(s, ds, { kind: 'raceWin', eventId: fin.id, driverId: winner });
    const v = validateEdit(s, ds, { kind: 'titleTarget', series: 'CUP', ledger: 'driver', competitorId: target });
    expect(v.ok).toBe(true);
    applyEdit(s, ds, { kind: 'titleTarget', series: 'CUP', ledger: 'driver', competitorId: target });
    const rec = commitEvent(s, ds, fin.id);
    expect(rec.result.cars[0].driverId).toBe(winner);
    expect(l.post.champion ?? s.ledgers.CUP.driver.post.champion).toBe(target);
    const pos = (id: string) => rec.result.cars.find((c) => c.driverId === id)!.finish;
    for (const f of s.ledgers.CUP.driver.post.finalists) if (f !== target) expect(pos(target)).toBeLessThan(pos(f));
    const t = s.overrides.titleTargets.find((x) => x.competitorId === target)!;
    expect(t.status).toBe('achieved');
  });

  test('cumulative: a reachable contender is made champion with recorded, minimal changes', () => {
    const s = createCareer(ds, { era: 2008, mode: 'watch', seed: 8 });
    const p = ruleProfile(ds, 2008, 'OREILLY');
    const ev = s.calendar.find((e) => e.series === 'OREILLY' && e.raceIndex === p.scheduledRaces - 3)!;
    simTo(s, ds, { label: 'x', eventId: ev.id, series: 'OREILLY' });
    const st = standings(p, s.ledgers.OREILLY.driver);
    const leader = st[0].c.id;
    const pick = st.slice(1, 6).find((r) => evaluateTitleTarget(s, ds, 'OREILLY', 'driver', r.c.id).ok)!;
    expect(pick).toBeTruthy();
    applyEdit(s, ds, { kind: 'titleTarget', series: 'OREILLY', ledger: 'driver', competitorId: pick.c.id });
    simTo(s, ds, { label: 'end', eventId: null, series: null });
    const l = s.ledgers.OREILLY.driver;
    expect(l.post.champion).toBe(pick.c.id);
    expect(l.post.champion).not.toBe(leader);
    const t = s.overrides.titleTargets.find((x) => x.competitorId === pick.c.id)!;
    expect(t.status).toBe('achieved');
    expect(t.influenced.length).toBeGreaterThan(0);
    // Only the last 4 races could be touched, and every change points the right way:
    // the target moves up, a blocking rival moves back.
    expect(new Set(t.influenced.map((x) => x.eventId)).size).toBeLessThanOrEqual(4);
    for (const x of t.influenced) {
      if (x.subject === 'rival') expect(x.to).toBeGreaterThan(x.from);
      else expect(x.to).toBeLessThan(x.from);
    }
  });

  test('unreachable targets and conflicting locks are reported', () => {
    const s = createCareer(ds, { era: 2008, mode: 'watch', seed: 8 });
    const p = ruleProfile(ds, 2008, 'OREILLY');
    const ev = s.calendar.find((e) => e.series === 'OREILLY' && e.raceIndex === p.scheduledRaces)!;
    simTo(s, ds, { label: 'x', eventId: ev.id, series: 'OREILLY' });
    const st = standings(p, s.ledgers.OREILLY.driver).filter((r) => r.tag !== 'ineligible');
    const far = st[st.length - 1].c.id;
    const pv = evaluateTitleTarget(s, ds, 'OREILLY', 'driver', far);
    expect(pv.ok).toBe(false);
    expect(pv.reasons.join(' ')).toMatch(/Out of reach/);

    const e = toFinale(2019, 'CUP', 6);
    const fin = e.calendar.find((x) => x.series === 'CUP' && x.raceIndex === 36)!;
    const [a, b] = e.ledgers.CUP.driver.post.finalists;
    applyEdit(e, ds, { kind: 'raceWin', eventId: fin.id, driverId: a });
    const conflict = validateEdit(e, ds, { kind: 'titleTarget', series: 'CUP', ledger: 'driver', competitorId: b });
    expect(conflict.ok).toBe(false);
    expect(conflict.errors.join(' ')).toMatch(/Conflict/);
    // And the other direction: a target exists, then a finalist lock is refused.
    const e2 = toFinale(2019, 'CUP', 6);
    applyEdit(e2, ds, { kind: 'titleTarget', series: 'CUP', ledger: 'driver', competitorId: b });
    const lock = validateEdit(e2, ds, { kind: 'raceWin', eventId: fin.id, driverId: a });
    expect(lock.ok).toBe(false);
  });
});

import { describe, expect, test } from 'vitest';
import {
  advanceWeek,
  applyEdit,
  buildField,
  closeWeek,
  commitEvent,
  createCareer,
  defaultPlayoffTarget,
  ERAS,
  nextEvent,
  playoffTargets,
  previewRace,
  replayFor,
  ruleProfile,
  SERIES,
  simTo,
  step,
} from '../src/engine';
import { loadDataset } from './helpers';

const ds = loadDataset();

describe('career setup', () => {
  test.each(ERAS)('%i loads four series with full, uniquely numbered grids', (era) => {
    const s = createCareer(ds, { era, mode: 'watch', seed: 3 });
    expect(s.startEra).toBe(era);
    for (const series of SERIES) {
      const p = ruleProfile(ds, era, series);
      const ents = Object.values(s.entries).filter((e) => e.active && e.series === series);
      expect(ents.length).toBe(p.gridTarget);
      const nums = ents.map((e) => e.number);
      expect(new Set(nums).size).toBe(nums.length);
      // Real driver assignments come from the CSV.
      const historical = ents.filter((e) => e.driverId && s.drivers[e.driverId].historical);
      const gen = ds.autoGenerate.find((r) => r.season === era && r.series === series)!.generateCount ?? 0;
      expect(historical.length).toBeGreaterThanOrEqual(p.gridTarget - gen);
      expect(historical.length).toBeGreaterThan(0);
      expect(s.calendar.filter((e) => e.series === series && e.kind === 'points').length).toBe(p.scheduledRaces);
      // Generated drivers stay in the spec's ranges and are labeled.
      for (const e of ents) {
        const d = s.drivers[e.driverId!];
        if (d.fictional && d.id.startsWith('gen-')) {
          expect(d.age).toBeGreaterThanOrEqual(18);
          expect(d.age).toBeLessThanOrEqual(32);
          expect(d.potential).toBeLessThanOrEqual(88);
          expect(d.generatedNote).toBeTruthy();
        }
      }
    }
  });

  test('every ready seat gets exactly one eligible driver; 0 and 00 coexist', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 3 });
    const cup = Object.values(s.entries).filter((e) => e.active && e.series === 'CUP');
    applyEdit(s, ds, { kind: 'entryNumber', entryId: cup[0].id, number: '0' });
    applyEdit(s, ds, { kind: 'entryNumber', entryId: cup[1].id, number: '00' });
    for (const ev of s.calendar.filter((e) => e.kind === 'points').slice(0, 12)) {
      const fb = buildField(s, ds, ev);
      const drivers = fb.cars.map((c) => c.driverId);
      expect(new Set(drivers).size).toBe(drivers.length);
      expect(fb.problems).toEqual([]);
    }
    const ev = s.calendar.find((e) => e.series === 'CUP' && e.kind === 'points')!;
    const nums = buildField(s, ds, ev).cars.map((c) => c.entry.number);
    expect(nums).toContain('0');
    expect(nums).toContain('00');
    const rec = commitEvent(s, ds, ev.id);
    expect(rec.result.cars.map((c) => c.number)).toEqual(expect.arrayContaining(['0', '00']));
  });
});

describe('race resolution', () => {
  test('watched (replayed) and instant races give the same result', () => {
    const s = createCareer(ds, { era: 2026, mode: 'watch', seed: 9 });
    const ev = s.calendar.find((e) => e.series === 'CUP' && e.raceIndex === 1)!;
    simTo(s, ds, { label: 'x', eventId: ev.id, series: 'CUP' });
    const preview = previewRace(s, ds, ev.id);
    const rec = commitEvent(s, ds, ev.id);
    const replay = replayFor(s, ev.id)!;
    expect(rec.result.hash).toBe(preview.result.hash);
    expect(replay.result.hash).toBe(rec.result.hash);
    expect(replay.replay.snapshots.length).toBeGreaterThan(10);
    expect(rec.result.qualifying.length).toBe(rec.result.cars.length);
    expect(rec.result.stages.length).toBe(ev.stageEnds.length);
    expect(rec.result.fastestLap).not.toBeNull();
  });

  test('double commits and double week closes do nothing', () => {
    const s = createCareer(ds, { era: 2019, mode: 'gm', seed: 5, playerOrgId: 'org-joegibbsracing' });
    s.gm.autoApprove = true;
    const ev = nextEvent(s)!;
    const a = commitEvent(s, ds, ev.id);
    const pts = JSON.stringify(s.ledgers);
    const ledgerLen = s.gm.ledger.length;
    const b = commitEvent(s, ds, ev.id);
    expect(b).toBe(a);
    expect(JSON.stringify(s.ledgers)).toBe(pts);
    expect(s.gm.ledger.length).toBe(ledgerLen);
    closeWeek(s, ds, 1);
    const after = s.gm.ledger.length;
    closeWeek(s, ds, 1);
    expect(s.gm.ledger.length).toBe(after);
    expect(s.weeksClosed.filter((w) => w === 1)).toHaveLength(1);
  });

  test('advancing through a Cup off-week still races the other series once each', () => {
    const s = createCareer(ds, { era: 2026, mode: 'watch', seed: 2 });
    while (s.week < 9) step(s, ds);
    const wk = s.calendar.filter((e) => e.week === 9);
    expect(wk.some((e) => e.series === 'CUP')).toBe(false);
    const before = Object.keys(s.results).length;
    advanceWeek(s, ds);
    expect(s.week).toBe(10);
    for (const e of wk) expect(s.results[e.id]).toBeTruthy();
    expect(Object.keys(s.results).length).toBe(before + wk.length);
    advanceWeek(s, ds); // next week only
    expect(s.week).toBe(11);
  });

  test('sim to a selected opener stops right before it; earlier events all resolve', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 4 });
    const targets = playoffTargets(s, ds);
    const def = defaultPlayoffTarget(s, ds)!;
    expect(def.series).toBe('TRUCK'); // earliest national opener in 2019
    const cup = targets.find((t) => t.series === 'CUP')!;
    expect(targets.find((t) => t.series === 'ARCA')!.label).toMatch(/no Chase/);
    simTo(s, ds, cup);
    const idx = s.calendar.findIndex((e) => e.id === cup.eventId);
    expect(nextEvent(s)!.id).toBe(cup.eventId);
    s.calendar.forEach((e, i) => expect(!!s.results[e.id]).toBe(i < idx));
    expect(s.ledgers.CUP.driver.post.status).toBe('playoffs');
    expect(s.ledgers.CUP.driver.post.qualifiers).toHaveLength(16);
    // ARCA kept racing on the shared calendar up to that week.
    const arcaDone = s.calendar.filter((e) => e.series === 'ARCA' && s.results[e.id]).length;
    expect(arcaDone).toBeGreaterThan(10);
  });
});

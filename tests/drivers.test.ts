import { describe, expect, it } from 'vitest';
import { advanceOffseason, createCareer, enterOffseason, ERAS, freeAgents, OFFSEASON_STEPS, seatedDriverIds } from '../src/engine';
import { buildDataset } from '../src/engine/dataset';
import { validateEdit } from '../src/engine/editor';
import { normName } from '../src/engine/identity';
import { completedSeason, loadDataset } from './helpers';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ds = loadDataset();

function names(s: ReturnType<typeof createCareer>) {
  return Object.values(s.drivers).filter((d) => !d.retired).map((d) => normName(d.name));
}

describe('one driver per name', () => {
  it.each(ERAS)('%i career has no two drivers with the same name', (era) => {
    const s = createCareer(ds, { era, mode: 'watch', seed: 3 });
    const n = names(s);
    expect(new Set(n).size).toBe(n.length);
  });

  it('merges rows that share a name under different driver_ids into one cross-series driver', () => {
    // Re-key one cross-series row so the same person appears under two ids.
    const main = readFileSync(resolve(__dirname, '../data/nascar_simulator_2008_2012_2016_2019_2026.csv'), 'utf8');
    const pts = readFileSync(resolve(__dirname, '../data/nascar_points_and_playoffs_2008_2012_2016_2019_2026.csv'), 'utf8');
    const d0 = buildDataset(main, pts);
    const rows = d0.drivers.filter((r) => r.season === 2019);
    const byId = new Map<string, typeof rows>();
    for (const r of rows) byId.set(r.driverId, [...(byId.get(r.driverId) ?? []), r]);
    const multi = [...byId.values()].find((rs) => new Set(rs.map((r) => r.series)).size > 1)!;
    expect(multi).toBeTruthy();
    const moved = multi[1];
    const d1 = { ...d0, drivers: d0.drivers.map((r) => (r === moved ? { ...r, driverId: `${r.driverId}-dup`, name: r.name.toUpperCase() } : r)) };
    const s = createCareer(d1, { era: 2019, mode: 'watch', seed: 3 });
    const same = Object.values(s.drivers).filter((d) => normName(d.name) === normName(moved.name));
    expect(same).toHaveLength(1);
    expect(s.drivers[`${moved.driverId}-dup`]).toBeUndefined();
    // The driver still runs in both series.
    const seriesRun = new Set(Object.values(s.entries).filter((e) => e.active && (e.driverId === same[0].id || e.guests.some((g) => g.driverId === same[0].id))).map((e) => e.series));
    expect(seriesRun.size).toBeGreaterThan(1);
  });

  it('the editor refuses a rename onto another driver', () => {
    const s = createCareer(ds, { era: 2026, mode: 'watch', seed: 3 });
    const [a, b] = Object.values(s.drivers);
    const r = validateEdit(s, ds, { kind: 'driver', driverId: a.id, patch: { name: ` ${b.name.toLowerCase()} ` } });
    expect(r.errors.length).toBeGreaterThan(0);
  });
});

describe('free agents', () => {
  it.each(ERAS)('%i: nobody racing this season is a free agent', (era) => {
    const s = createCareer(ds, { era, mode: 'watch', seed: 3 });
    const seated = seatedDriverIds(s);
    const fa = freeAgents(s);
    expect(fa.filter((d) => seated.has(d.id))).toEqual([]);
    const faNames = new Set(fa.map((d) => normName(d.name)));
    const seatedNames = [...seated].map((id) => normName(s.drivers[id].name));
    expect(seatedNames.filter((n) => faNames.has(n))).toEqual([]);
  });

  it('through an offseason, free agents are never seated for next season or duplicated', () => {
    const s = completedSeason(2019);
    enterOffseason(s);
    {
      for (const _ of OFFSEASON_STEPS) {
        const fa = freeAgents(s);
        const next = new Set(Object.values(s.entries).filter((e) => e.active && e.nextYearDriverId).map((e) => e.nextYearDriverId));
        expect(fa.filter((d) => next.has(d.id))).toEqual([]);
        const n = fa.map((d) => normName(d.name));
        expect(new Set(n).size).toBe(n.length);
        if (advanceOffseason(s, ds) === 'season') break;
      }
    }
    expect(s.phase).toBe('season');
    const fa = freeAgents(s);
    const seated = seatedDriverIds(s);
    expect(fa.filter((d) => seated.has(d.id))).toEqual([]);
    const all = names(s);
    expect(new Set(all).size).toBe(all.length);
  });
});

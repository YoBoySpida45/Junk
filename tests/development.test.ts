import { describe, expect, it } from 'vitest';
import { advanceOffseason, createCareer, developDriver, driverOvr, enterOffseason, ovrRaw, seasonPerformance } from '../src/engine';
import { Rng } from '../src/engine/rng';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

describe('driver development', () => {
  it('young drivers grow, prime drivers hold, veterans decline', () => {
    const s = completedSeason(2019);
    const before = new Map(Object.values(s.drivers).map((d) => [d.id, ovrRaw(d.skills[d.homeSeries])]));
    enterOffseason(s);
    advanceOffseason(s, ds);
    advanceOffseason(s, ds);
    const band = (lo: number, hi: number) => {
      const v = Object.values(s.drivers).filter((d) => before.has(d.id) && d.age >= lo && d.age <= hi).map((d) => ovrRaw(d.skills[d.homeSeries]) - before.get(d.id)!);
      return v.reduce((t, x) => t + x, 0) / Math.max(1, v.length);
    };
    expect(band(16, 22)).toBeGreaterThan(0.7);
    expect(Math.abs(band(29, 32))).toBeLessThan(0.8);
    expect(band(39, 60)).toBeLessThan(-0.4);
    expect(band(16, 22)).toBeGreaterThan(band(23, 27));
    // Every change is explained.
    for (const d of Object.values(s.drivers)) for (const r of d.ratingLog.filter((x) => x.year === s.year)) expect(r.reason).toMatch(/^Age \d+:/);
  });

  it('a strong season helps and a weak one holds a driver back', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 2 });
    const d = Object.values(s.drivers).find((x) => x.age <= 21 && x.potential - driverOvr(x) > 8)!;
    const good = structuredClone(d);
    const bad = structuredClone(d);
    const a = developDriver(s, good, Rng.from(1, 'x'), 1);
    const b = developDriver(s, bad, Rng.from(1, 'x'), -1);
    expect(a.after - a.before).toBeGreaterThan(b.after - b.before + 0.5);
  });

  it('season performance compares results with ratings', () => {
    const s = completedSeason(2016);
    const perf = seasonPerformance(s);
    expect(perf.size).toBeGreaterThan(50);
    for (const v of perf.values()) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('veterans lose pace and qualifying before racecraft', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 2 });
    const d = structuredClone(Object.values(s.drivers).find((x) => x.age >= 38)!);
    const x0 = { ...d.skills[d.homeSeries] };
    for (let i = 0; i < 4; i++) developDriver(s, d, Rng.from(3, 'v', i), 0);
    const x1 = d.skills[d.homeSeries];
    expect(x0.qualifying - x1.qualifying).toBeGreaterThan(x0.racecraft - x1.racecraft);
  });
});

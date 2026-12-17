import { describe, expect, it } from 'vitest';
import { advanceOffseason, CareerState, createCareer, enterOffseason, LEVEL, normName, signForNextYear, simTo, SERIES_OFFSET } from '../src/engine';
import { loadDataset } from './helpers';

const ds = loadDataset();
const ERAS = [2008, 2012, 2016, 2019, 2026] as const;
const lineup = (s: CareerState, entryId: string) => {
  const e = s.entries[entryId];
  return [e.driverId!, ...e.guests.map((g) => g.driverId)];
};
function nextSeason(s: CareerState) {
  simTo(s, ds, { label: 'end', eventId: null, series: null });
  enterOffseason(s);
  while (advanceOffseason(s, ds) !== 'season');
}

describe('part-time Cup and O\'Reilly cars use lower-series drivers', () => {
  it.each(ERAS)('%i: no driver is generated for a Cup or O\'Reilly part-time car', (era) => {
    const s = createCareer(ds, { era, mode: 'watch', seed: 3 });
    for (const series of ['CUP', 'OREILLY'] as const) {
      const ents = Object.values(s.entries).filter((e) => e.active && e.series === series);
      // Nobody in these series was generated for them.
      for (const e of ents) for (const id of lineup(s, e.id)) {
        const d = s.drivers[id];
        expect(d.fictional && d.homeSeries === series, `${era} ${series} #${e.number} ${d.name}`).toBe(false);
      }
      const rs = ents.filter((e) => e.rideShare);
      expect(rs.length, `${era} ${series}`).toBeGreaterThan(0);
      for (const e of rs) {
        // The regular drivers of a part-time car come from below (CSV part-timers may join them).
        expect(LEVEL[s.drivers[e.driverId!].homeSeries]).toBeLessThan(LEVEL[series]);
        expect(e.status).toBe('part_time');
      }
      // No driver is in two cars in the same race.
      const n = Math.max(...ents.map((e) => Math.max(0, ...Object.keys(e.schedule).map(Number))));
      for (let i = 1; i <= n; i++) {
        const ids = ents.map((e) => e.schedule[i]).filter(Boolean);
        expect(new Set(ids).size, `${era} ${series} race ${i}`).toBe(ids.length);
      }
    }
    // Truck and ARCA part-time cars still get generated drivers (or real rookies).
    const lower = Object.values(s.entries).filter((e) => e.active && (e.series === 'TRUCK' || e.series === 'ARCA'));
    expect(lower.some((e) => e.rideShare)).toBe(false);
    expect(lower.some((e) => s.drivers[e.driverId!].fictional || s.drivers[e.driverId!].rookieFrom)).toBe(true);
  });

  it('across offseasons: part-time cars are re-staffed from below and drivers keep their home series', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 5 });
    for (let y = 0; y < 2; y++) {
      nextSeason(s);
      for (const e of Object.values(s.entries).filter((x) => x.active && x.rideShare)) {
        const main = s.drivers[e.driverId!];
        expect(LEVEL[main.homeSeries], `${s.year} #${e.number}`).toBeLessThan(LEVEL[e.series]);
        expect(LEVEL[main.declaredSeries]).toBeLessThan(LEVEL[e.series]);
      }
      // No newly generated Cup or O'Reilly drivers fill seats nobody signed for.
      const filled = Object.values(s.drivers).filter((d) => d.fictional && (d.homeSeries === 'CUP' || d.homeSeries === 'OREILLY') && /^gen-/.test(d.id) && d.id.startsWith(`gen-${s.year}`));
      expect(filled.map((d) => d.name)).toEqual([]);
    }
  }, 60000);
});

describe('real future drivers enter older careers as rookies', () => {
  it('2019: Ty Gibbs arrives at 18 for 2020, Carson Hocevar at 18 for 2021, with starter ratings', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 2 });
    const find = (name: string) => Object.values(s.drivers).find((d) => normName(d.name) === normName(name));
    expect(find('Ty Gibbs')).toBeUndefined();
    nextSeason(s);
    const gibbs = find('Ty Gibbs')!;
    expect(gibbs).toBeTruthy();
    expect(gibbs.fictional).toBe(false);
    expect(gibbs.rookieFrom).toBe(2026);
    expect(gibbs.age).toBe(18);
    expect(['ARCA', 'TRUCK']).toContain(gibbs.homeSeries);
    expect(gibbs.potential).toBeGreaterThan(90);
    expect(find('Carson Hocevar')).toBeUndefined();
    nextSeason(s);
    const hocevar = find('Carson Hocevar')!;
    expect(hocevar.age).toBe(18);
    expect(['ARCA', 'TRUCK']).toContain(hocevar.homeSeries);
    // Rookies are racing: a seat or part-time starts.
    const racing = (id: string) => Object.values(s.entries).some((e) => e.active && (e.driverId === id || e.guests.some((g) => g.driverId === id)));
    expect(racing(hocevar.id) || racing(gibbs.id)).toBe(true);
  }, 60000);

  it('2008: rookies of 18-23 start in ARCA or Trucks; late-career arrivals are not rookies', () => {
    const s = createCareer(ds, { era: 2008, mode: 'watch', seed: 2 });
    const rookies = Object.values(s.drivers).filter((d) => d.rookieFrom);
    expect(rookies.length).toBeGreaterThan(5);
    for (const d of rookies) {
      expect(d.age).toBeGreaterThanOrEqual(18);
      expect(d.age).toBeLessThanOrEqual(23);
      expect(['ARCA', 'TRUCK']).toContain(d.homeSeries);
    }
    const logano = rookies.find((d) => d.name === 'Joey Logano');
    expect(logano?.age).toBe(18);
    expect(rookies.some((d) => d.name === 'Shane Van Gisbergen')).toBe(false);
    // One identity per name.
    const names = Object.values(s.drivers).map((d) => normName(d.name));
    expect(new Set(names).size).toBe(names.length);
  });

  it('a rookie keeps their real ceiling when moving up', () => {
    const s = createCareer(ds, { era: 2008, mode: 'watch', seed: 2 });
    simTo(s, ds, { label: 'end', eventId: null, series: null });
    enterOffseason(s);
    while (s.offseason!.step !== 'free_agency') advanceOffseason(s, ds);
    const d = Object.values(s.drivers).find((x) => x.rookieFrom && (x.cupPotential ?? 0) >= 85 && x.homeSeries === 'ARCA')!;
    expect(d).toBeTruthy();
    const seat = Object.values(s.entries).find((e) => e.active && e.series === 'OREILLY' && !e.nextYearDriverId)
      ?? Object.values(s.entries).find((e) => e.active && e.series === 'OREILLY')!;
    seat.nextYearDriverId = null;
    signForNextYear(s, ds, { id: 'x', orgId: seat.orgId, entryId: seat.id, driverId: d.id, salary: 500, years: 1, role: 'full_time', status: 'accepted', byPlayer: false, round: 1 });
    expect(d.homeSeries).toBe('OREILLY');
    expect(d.potential).toBe(Math.min(99, Math.round(d.cupPotential! + SERIES_OFFSET.OREILLY)));
  }, 60000);
});

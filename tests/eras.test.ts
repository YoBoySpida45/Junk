import { describe, expect, it } from 'vitest';
import { advanceOffseason, enterOffseason, eraForYear, profileFor, ruleProfile, SERIES, simTo } from '../src/engine';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

function rollInto(start: 2008 | 2019 | 2016, lastYear: number) {
  const s = completedSeason(start);
  // Jump the running year so the next season reaches a new rules year.
  s.year = lastYear;
  for (const h of s.history) h.year = lastYear;
  enterOffseason(s);
  while (advanceOffseason(s, ds) !== 'season');
  return s;
}

describe('rules follow the running year', () => {
  it('maps years to the latest dataset era', () => {
    expect([2008, 2011, 2012, 2015, 2016, 2018, 2019, 2025, 2026, 2031].map(eraForYear)).toEqual([2008, 2008, 2012, 2012, 2016, 2016, 2019, 2019, 2026, 2026]);
  });

  it.each([
    [2008, 2011, 2012],
    [2019, 2025, 2026],
    [2016, 2018, 2019],
  ] as const)('a %i career reaching %i+1 switches to the %i rules', (start, last, era) => {
    const s = rollInto(start, last);
    expect(s.year).toBe(last + 1);
    expect(s.rulesEra).toBe(era);
    expect(s.startEra).toBe(start);
    for (const x of SERIES) {
      const p = profileFor(s, ds, x);
      expect(p).toEqual(ruleProfile(ds, era, x));
      // The grid matches the new rules and the calendar has the new race count.
      expect(Object.values(s.entries).filter((e) => e.active && e.series === x)).toHaveLength(p.gridTarget);
      expect(s.calendar.filter((e) => e.series === x && e.kind === 'points')).toHaveLength(p.scheduledRaces);
      // Every seat has a driver.
      for (const e of Object.values(s.entries)) if (e.active && e.series === x) expect(e.driverId).toBeTruthy();
    }
    // The finished season is archived under its own rules.
    expect(s.history[s.history.length - 1].era).toBe(start);
    expect(s.inbox.some((m) => m.title === `New rules for ${last + 1}`)).toBe(true);
  });

  it('2012 Cup after a 2008 start runs the wild-card Chase and renames nothing it should not', () => {
    const s = rollInto(2008, 2011);
    const p = profileFor(s, ds, 'CUP');
    expect(p.format).toBe('chase_wildcard');
    expect(profileFor(s, ds, 'OREILLY').seriesName).toBe(ruleProfile(ds, 2012, 'OREILLY').seriesName);
    simTo(s, ds, { label: 'end', eventId: null, series: null });
    const post = s.ledgers.CUP.driver.post;
    expect(post.qualifiers).toHaveLength(12);
    expect(Object.values(post.via ?? {}).filter((v) => v === 'wildcard')).toHaveLength(2);
  });

  it('2026 after a 2019 start runs the points-only Chase', () => {
    const s = rollInto(2019, 2025);
    expect(profileFor(s, ds, 'CUP').format).toBe('chase_cumulative');
    expect(profileFor(s, ds, 'CUP').seriesName).toBe('NASCAR Cup Series');
    expect(profileFor(s, ds, 'OREILLY').seriesName).toMatch(/O.Reilly/);
  });

  it('a year without a new rules era keeps the rules', () => {
    const s = rollInto(2019, 2019);
    expect(s.year).toBe(2020);
    expect(s.rulesEra).toBe(2019);
    expect(s.inbox.some((m) => m.title === 'New rules for 2020')).toBe(false);
  });
});

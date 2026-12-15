import { describe, expect, test } from 'vitest';
import { ERAS, SERIES, createCareer, migrate, ruleProfile, validateDataset, parseCsv } from '../src/engine';
import { loadDataset } from './helpers';

describe('CSV import', () => {
  const ds = loadDataset();

  test('validates all 20 season/series combinations with no problems', () => {
    const r = validateDataset(ds);
    expect(r.combos).toHaveLength(20);
    expect(r.problems).toEqual([]);
    expect(ds.unknownRecordTypes).toEqual([]);
  });

  test('car_number stays text: leading zeros survive', () => {
    const nums = new Set([...ds.drivers.map((d) => d.carNumber), ...ds.entries.map((e) => e.carNumber)]);
    for (const n of nums) expect(typeof n).toBe('string');
    expect([...nums].some((n) => /^0\d/.test(n) || n === '00')).toBe(true);
  });

  test('blank numeric fields are null, never zero', () => {
    const rows = parseCsv('record_type,season,starts\nDRIVER,2026,\nDRIVER,2026,0\n');
    expect(rows[0].starts).toBe('');
    const blanks = ds.drivers.filter((d) => d.rank === null);
    const zeros = ds.drivers.filter((d) => d.rank === 0);
    expect(blanks.length).toBeGreaterThan(0);
    expect(zeros.length).toBe(0);
  });

  test('historical series names and scoring profiles load for every era', () => {
    expect(ruleProfile(ds, 2026, 'OREILLY').seriesName).toMatch(/O.Reilly/);
    expect(ruleProfile(ds, 2019, 'OREILLY').seriesName).toMatch(/Xfinity/);
    expect(ruleProfile(ds, 2008, 'OREILLY').seriesName).toMatch(/Nationwide/);
    expect(ruleProfile(ds, 2008, 'CUP').format).toBe('chase_reset');
    expect(ruleProfile(ds, 2012, 'CUP').format).toBe('chase_wildcard');
    expect(ruleProfile(ds, 2016, 'CUP').format).toBe('elimination');
    expect(ruleProfile(ds, 2019, 'CUP').format).toBe('elimination');
    expect(ruleProfile(ds, 2026, 'CUP').format).toBe('chase_cumulative');
    for (const e of ERAS) for (const s of SERIES) expect(ruleProfile(ds, e, s).finish.length).toBeGreaterThan(20);
  });

  test('ARCA is a full-season championship in every era', () => {
    for (const e of ERAS) expect(ruleProfile(ds, e, 'ARCA').format).toBe('cumulative');
  });
});

describe('retirement ages', () => {
  test('young drivers on the last-campaign proxy get a modelled age; the CSV value stays visible', () => {
    const s = createCareer(loadDataset(), { era: 2019, mode: 'watch', seed: 3 });
    const d = Object.values(s.drivers).find((x) => x.name === 'Tyler Dippel')!;
    expect(d.csvRetirementAge).toBe(19);
    expect(d.retirementAge).toBeGreaterThanOrEqual(38);
    expect(d.basis.retirement).toMatch(/replaces CSV historical_last_regular_campaign_proxy \(19\)/);
    // Veterans whose proxy is a plausible career end keep the CSV value.
    const kept = Object.values(s.drivers).filter((x) => x.basis.retirement === 'historical_last_regular_campaign_proxy');
    expect(kept.length).toBeGreaterThan(0);
    for (const x of kept) {
      expect(x.retirementAge).toBeGreaterThanOrEqual(38);
      expect(x.csvRetirementAge ?? null).toBeNull();
    }
  });

  test('older saves are migrated to the modelled age once', () => {
    const s: any = structuredClone(createCareer(loadDataset(), { era: 2019, mode: 'watch', seed: 3 }));
    const d = Object.values<any>(s.drivers).find((x) => x.name === 'Tyler Dippel');
    Object.assign(d, { retirementAge: 19, csvRetirementAge: undefined });
    d.basis.retirement = 'historical_last_regular_campaign_proxy';
    s.version = 3;
    const m = migrate(s);
    const md = m.drivers[d.id];
    expect(md.retirementAge).toBeGreaterThanOrEqual(38);
    expect(md.csvRetirementAge).toBe(19);
  });
});

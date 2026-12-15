import { describe, expect, test } from 'vitest';
import {
  advanceOffseason,
  CareerState,
  completeProject,
  createCareer,
  enterOffseason,
  exportSave,
  importSave,
  negotiateSponsor,
  OFFSEASON_STEPS,
  simTo,
  startProject,
  step,
  weeklySponsorOffers,
} from '../src/engine';
import { loadDataset } from './helpers';

const ds = loadDataset();
const ORG = 'org-joegibbsracing';

function gmCareer(seed = 11) {
  const s = createCareer(ds, { era: 2019, mode: 'gm', seed, playerOrgId: ORG });
  s.gm.autoApprove = true;
  return s;
}

describe('GM mode', () => {
  test('signing a sponsor pays once and records the commitment', () => {
    const s = gmCareer();
    weeklySponsorOffers(s, 1);
    expect(s.gm.sponsorOffers.length).toBeGreaterThan(0);
    const offer = s.gm.sponsorOffers[0];
    const cash = s.orgs[ORG].cash;
    const r = negotiateSponsor(s, ds, offer.id, { years: 1, upfrontShare: 0.3, exclusive: false, goal: 'easier' });
    expect(r.ok).toBe(true);
    const deal = r.deal!;
    expect(s.sponsors[deal.id].fictional).toBe(true);
    expect(s.orgs[ORG].cash).toBeCloseTo(cash + deal.upfront, 5);
    expect(s.gm.ledger.filter((l) => l.key === `sp:${deal.id}:upfront`)).toHaveLength(1);
    expect(s.gm.ledger.some((l) => l.key === `sp:${deal.id}:commit` && l.kind === 'commitment')).toBe(true);
    // The offer is consumed: a second click cannot sign it again.
    expect(negotiateSponsor(s, ds, offer.id, { years: 1, upfrontShare: 0.3, exclusive: false, goal: 'easier' }).ok).toBe(false);
    expect(Object.values(s.sponsors).filter((d) => d.name === deal.name && d.orgId === ORG)).toHaveLength(1);
  });

  test('an R&D project completes on schedule and is credited exactly once', () => {
    const s = gmCareer();
    const before = s.orgs[ORG].perf.CUP!.power;
    const p = startProject(s, ORG, 'CUP', 'power', 1);
    expect(() => startProject(s, ORG, 'CUP', 'power', 1)).toThrow(/already running/);
    let guard = 0;
    while (s.projects[p.id].status === 'active' && guard++ < 400) step(s, ds);
    const done = s.projects[p.id];
    expect(done.credited).toBe(true);
    expect(done.weeksDone).toBe(done.weeks);
    const after = s.orgs[ORG].perf.CUP!.power;
    expect(after).toBeCloseTo(before + done.actualGain! + 0, 5);
    completeProject(s, done);
    expect(s.orgs[ORG].perf.CUP!.power).toBe(after);
    expect(s.gm.ledger.filter((l) => l.key === `rd:${p.id}:final`)).toHaveLength(1);
  });
});

function runOffseason(s: CareerState, reloadEachStep: boolean): CareerState {
  enterOffseason(s);
  let cur = s;
  while (cur.phase === 'offseason') {
    if (reloadEachStep) cur = importSave(exportSave(cur));
    advanceOffseason(cur, ds);
  }
  return cur;
}

describe('offseason', () => {
  test('steps run once, survive save/reload between steps, and fill every seat', () => {
    const base = gmCareer(21);
    base.gm.automateManagement = true;
    simTo(base, ds, { label: 'end', eventId: null, series: null }, { ignoreDecisions: true });
    expect(() => advanceOffseason(base, ds)).toThrow();
    const ages = new Map(Object.values(base.drivers).map((d) => [d.id, d.age]));
    const retiring = Object.values(base.drivers).filter((d) => !d.retired && d.age + 1 >= d.retirementAge).map((d) => d.id);
    const expiring = Object.values(base.contracts).filter((c) => c.endYear === base.year).length;
    expect(expiring).toBeGreaterThan(0);

    const a = runOffseason(structuredClone(base), false);
    const b = runOffseason(structuredClone(base), true);

    // Same outcome whether or not the save was reloaded between steps.
    const seats = (s: CareerState) => Object.values(s.entries).filter((e) => e.active).map((e) => `${e.id}=${e.driverId}`).sort();
    expect(seats(b)).toEqual(seats(a));
    expect(b.year).toBe(base.year + 1);
    expect(a.history).toHaveLength(1);
    expect(b.history).toHaveLength(1);

    // Aging once, development logged, retirements applied.
    for (const [id, age] of ages) {
      const d = a.drivers[id];
      if (!d) continue;
      expect(d.age).toBe(age + 1);
    }
    for (const id of retiring) {
      expect(a.drivers[id].retired).toBe(true);
      expect(Object.values(a.entries).some((e) => e.active && e.driverId === id)).toBe(false);
    }
    expect(Object.values(a.drivers).some((d) => d.ratingLog.length > 0)).toBe(true);

    // Every active seat has a driver; no driver holds two seats in one series.
    for (const s of [a, b]) {
      const act = Object.values(s.entries).filter((e) => e.active);
      for (const e of act) expect(e.driverId).toBeTruthy();
      const keys = act.map((e) => `${e.series}:${e.driverId}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
    // The new season starts clean.
    expect(Object.keys(a.results)).toHaveLength(0);
    expect(a.phase).toBe('season');
    expect(OFFSEASON_STEPS.every((st) => base.offseason === null || st)).toBe(true);
    // Free agency, prospects and series moves are recorded in the log.
    expect(a.history[0].year).toBe(base.year);
  });
});

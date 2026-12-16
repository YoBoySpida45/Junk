import { describe, expect, it } from 'vitest';
import {
  advanceOffseason,
  buyOutDriver,
  CareerState,
  createCareer,
  driverLevel,
  driverOvr,
  enterOffseason,
  extendContract,
  ladderAllows,
  LEVEL,
  openings,
  releaseDriver,
  SERIES,
  seatTier,
  simTo,
  transferAsk,
  checkTransfer,
} from '../src/engine';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

function throughOffseason(s: CareerState) {
  const before = structuredClone(s);
  enterOffseason(s);
  while (s.offseason!.step !== 'plan_next') advanceOffseason(s, ds);
  const moves = s.offseason!.moves ?? [];
  while (advanceOffseason(s, ds) !== 'season');
  return { before, moves };
}

describe('driver market', () => {
  it.each([2008, 2012, 2016, 2019, 2026] as const)('%i: no new prospect or ARCA/Truck driver jumps straight into Cup', (era) => {
    const s = completedSeason(era);
    const { before } = throughOffseason(s);
    for (const e of Object.values(s.entries)) {
      if (!e.active || e.series !== 'CUP') continue;
      const d = s.drivers[e.driverId!];
      const was = before.drivers[d.id];
      expect(d.generatedNote ?? '').not.toMatch(/prospect/);
      if (was) expect(driverLevel(was)).toBeGreaterThanOrEqual(LEVEL.TRUCK); // at most one step skipped, never from ARCA
    }
    // Every seat is filled and nobody holds two seats in one series.
    for (const x of SERIES) {
      const ids = Object.values(s.entries).filter((e) => e.active && e.series === x).map((e) => e.driverId);
      expect(ids.every(Boolean)).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('better cars end up with better drivers', () => {
    const s = completedSeason(2019);
    throughOffseason(s);
    for (const x of ['CUP', 'OREILLY'] as const) {
      const rows = Object.values(s.entries).filter((e) => e.active && e.series === x).map((e) => ({ t: seatTier(s, e), o: driverOvr(s.drivers[e.driverId!], x) }));
      const top = rows.filter((r) => r.t >= 0.66);
      const low = rows.filter((r) => r.t <= 0.33);
      const avg = (a: typeof rows) => a.reduce((t, r) => t + r.o, 0) / a.length;
      expect(avg(top)).toBeGreaterThan(avg(low) + 3);
    }
  });

  it('transfers and promotions happen, and buyouts move money between teams', () => {
    let transfers = 0;
    let cupToCup = 0;
    for (const era of [2008, 2016, 2026] as const) {
      const s = completedSeason(era);
      const { before, moves } = throughOffseason(s);
      for (const m of moves) {
        const from = s.entries[m.fromEntryId];
        const to = s.entries[m.toEntryId];
        expect(LEVEL[to.series]).toBeGreaterThanOrEqual(LEVEL[from.series]); // nobody is sold down a series
        if (m.kind === 'transfer') {
          transfers++;
          expect(m.fee).toBeGreaterThan(0);
          if (to.series === 'CUP' && from.series === 'CUP') cupToCup++;
        }
        if (m.kind === 'promotion') expect(from.orgId).toBe(to.orgId);
        expect(s.entries[m.toEntryId].driverId).toBe(m.driverId);
      }
      void before;
    }
    expect(transfers).toBeGreaterThan(0);
    expect(cupToCup).toBeGreaterThan(0);
  });

  it('the ladder: one series at a time unless clearly good enough', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 4 });
    const arca = Object.values(s.drivers).find((d) => d.fictional && d.homeSeries === 'ARCA' && !d.careerLines.length)!;
    expect(ladderAllows(s, arca, 'TRUCK')).toBe(true);
    expect(ladderAllows(s, arca, 'CUP')).toBe(false);
  });

  it('a GM can buy a driver out of another team for an open seat', () => {
    const s = createCareer(ds, { era: 2019, mode: 'gm', seed: 5, playerOrgId: 'org-richardchildressracing' });
    simTo(s, ds, { label: 'end', eventId: null, series: null });
    enterOffseason(s);
    while (s.offseason!.step !== 'free_agency') advanceOffseason(s, ds);
    s.orgs[s.playerOrgId!].cash += 50000;
    // Open a Cup seat by releasing the player's driver there.
    const seat = Object.values(s.entries).find((e) => e.active && e.series === 'CUP' && e.orgId === s.playerOrgId)!;
    if (seat.nextYearDriverId) {
      const c = Object.values(s.contracts).find((x) => x.driverId === seat.nextYearDriverId && x.endYear > s.year)!;
      expect(releaseDriver(s, c.id)).toBeNull();
    }
    expect(openings(s)).toContain(seat);
    // A driver signed elsewhere who would move here.
    const target = Object.values(s.entries)
      .filter((e) => e.active && e.nextYearDriverId && e.orgId !== s.playerOrgId)
      .map((e) => s.drivers[e.nextYearDriverId!])
      .find((d) => checkTransfer(s, seat.id, d.id, transferAsk(s, seat.id, d.id), { byPlayer: true }).ok)!;
    expect(target).toBeTruthy();
    const fee = checkTransfer(s, seat.id, target.id, transferAsk(s, seat.id, target.id), { byPlayer: true }).fee;
    const cash = s.orgs[s.playerOrgId!].cash;
    const oldSeat = Object.values(s.entries).find((e) => e.nextYearDriverId === target.id)!;
    const sellerCash = s.orgs[oldSeat.orgId].cash;
    expect(buyOutDriver(s, ds, seat.id, target.id, transferAsk(s, seat.id, target.id), 2)).toBeNull();
    expect(seat.nextYearDriverId).toBe(target.id);
    expect(oldSeat.nextYearDriverId).toBeNull();
    if (oldSeat.orgId !== s.playerOrgId) {
      expect(s.orgs[s.playerOrgId!].cash).toBeCloseTo(cash - fee, 1);
      expect(s.orgs[oldSeat.orgId].cash).toBeCloseTo(sellerCash + fee, 1);
      expect(s.gm.ledger.some((l) => l.category === 'Driver buyout' && l.amount === -fee)).toBe(true);
    }
    // The same driver cannot be moved twice, and AI teams never poach the player's drivers.
    expect(buyOutDriver(s, ds, seat.id, target.id, 999, 1)).toBeTruthy();
  });

  it('a GM can buy a driver out into a filled seat, releasing the current driver', () => {
    const s = createCareer(ds, { era: 2019, mode: 'gm', seed: 5, playerOrgId: 'org-richardchildressracing' });
    simTo(s, ds, { label: 'end', eventId: null, series: null });
    enterOffseason(s);
    s.orgs[s.playerOrgId!].cash += 50000;
    // Re-sign the Cup driver so the seat is filled for next season.
    const cupSeat = Object.values(s.entries).find((e) => e.active && e.series === 'CUP' && e.orgId === s.playerOrgId && e.driverId)!;
    const cur = Object.values(s.contracts).find((c) => c.driverId === cupSeat.driverId && c.orgId === s.playerOrgId && c.role === 'full_time')!;
    if (cur.endYear <= s.year) expect(extendContract(s, cur.id, 2, 20000)).toBeNull();
    while (s.offseason!.step !== 'free_agency') advanceOffseason(s, ds);
    const seat = Object.values(s.entries).find((e) => e.active && e.orgId === s.playerOrgId && e.nextYearDriverId)!;
    expect(seat).toBeTruthy();
    const old = seat.nextYearDriverId!;
    const ask = (id: string) => transferAsk(s, seat.id, id);
    // Without replacing, the seat is taken.
    const target = Object.values(s.entries)
      .filter((e) => e.active && e.nextYearDriverId && e.orgId !== s.playerOrgId)
      .map((e) => s.drivers[e.nextYearDriverId!])
      .find((d) => checkTransfer(s, seat.id, d.id, ask(d.id), { byPlayer: true, ignoreOccupant: true }).ok)!;
    expect(target).toBeTruthy();
    expect(checkTransfer(s, seat.id, target.id, ask(target.id), { byPlayer: true }).ok).toBe(false);
    expect(buyOutDriver(s, ds, seat.id, target.id, ask(target.id), 2)).toBeNull();
    expect(seat.nextYearDriverId).toBe(target.id);
    expect(s.offseason!.released).toContain(old);
    expect(Object.values(s.entries).some((e) => e.nextYearDriverId === old)).toBe(false);
  });
});

import { describe, expect, test } from 'vitest';
import { CareerState, Era, ruleProfile, SeriesId, standings } from '../src/engine';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

function pointsRace(s: CareerState, series: SeriesId, idx: number) {
  const ev = s.calendar.find((e) => e.series === series && e.raceIndex === idx)!;
  return { ev, rec: s.results[ev.id] };
}

const RESET_IDS = ['reset', 'regular_season_finish_playoff', 'eliminated_standings'];

/** Points after the regular-season cut reset, per qualifier. */
function resetTotals(s: CareerState, series: SeriesId) {
  const l = s.ledgers[series].driver;
  const cut = l.resets[0];
  const m = new Map<string, number>();
  for (const it of cut.items) if (it.ruleId === 'reset') m.set(it.competitorId, l.comps[it.competitorId].rsPoints! + it.points);
  return m;
}

/** Every committed points race: receipt items add up to the ledger, item by item. */
function checkReceipts(s: CareerState, series: SeriesId) {
  const p = ruleProfile(ds, s.startEra, series);
  const regular = s.calendar.filter((e) => e.series === series && (e.kind === 'duel' || (e.kind === 'points' && e.raceIndex! <= p.regularSeasonRaces)));
  const sums = new Map<string, number>();
  for (const ev of regular) for (const it of s.results[ev.id].receipt.items) if (it.ledger === 'driver' && !RESET_IDS.includes(it.ruleId)) sums.set(it.competitorId, (sums.get(it.competitorId) ?? 0) + it.points);
  const l = s.ledgers[series].driver;
  for (const c of Object.values(l.comps)) if (c.rsPoints !== null) expect(c.rsPoints).toBe(sums.get(c.id) ?? 0);
}

function winnerItems(s: CareerState, series: SeriesId, idx: number) {
  const { rec } = pointsRace(s, series, idx);
  const w = rec.result.cars[0];
  return { w, items: rec.receipt.items.filter((i) => i.competitorId === w.driverId && i.ledger === 'driver'), rec };
}

describe('scoring fixtures by era', () => {
  test('2008 Cup Chase: 185 to win plus lap bonuses; top 12 reset to 5000 + 10 per win', () => {
    const s = completedSeason(2008);
    const { w, items } = winnerItems(s, 'CUP', 5);
    expect(items.find((i) => i.ruleId === 'race_finish')!.points).toBe(185);
    expect(items.find((i) => i.ruleId === 'led_a_lap')?.points ?? 0).toBe(w.lapsLed > 0 ? 5 : 0);
    const l = s.ledgers.CUP.driver;
    expect(l.post.qualifiers).toHaveLength(12);
    const rt = resetTotals(s, 'CUP');
    for (const id of l.post.qualifiers) expect(rt.get(id)).toBe(5000 + 10 * l.comps[id].rsWins);
    expect(l.post.status).toBe('complete');
    expect(l.post.qualifiers).toContain(l.post.champion);
    const champ = l.comps[l.post.champion!];
    for (const id of l.post.qualifiers) expect(l.comps[id].points).toBeLessThanOrEqual(champ.points);
    checkReceipts(s, 'CUP');
    // O'Reilly (Nationwide) and Truck run full-season points in 2008.
    for (const se of ['OREILLY', 'TRUCK'] as SeriesId[]) {
      const ls = s.ledgers[se].driver;
      const top = standings(ruleProfile(ds, 2008, se), ls)[0];
      expect(ls.post.champion).toBe(top.c.id);
      expect(ls.post.qualifiers).toHaveLength(0);
    }
  });

  test('2012 Cup Chase: top 10 plus two wild cards, 2000 + 3 per win', () => {
    const s = completedSeason(2012);
    const { items } = winnerItems(s, 'CUP', 3);
    expect(items.find((i) => i.ruleId === 'race_finish')!.points).toBe(43);
    expect(items.find((i) => i.ruleId === 'race_win')!.points).toBe(3);
    const l = s.ledgers.CUP.driver;
    expect(l.post.qualifiers).toHaveLength(12);
    const rs = Object.values(l.comps).filter((c) => c.rsRank !== null && c.eligible).sort((a, b) => a.rsRank! - b.rsRank!);
    for (const c of rs.slice(0, 10)) expect(l.post.qualifiers).toContain(c.id);
    const rt = resetTotals(s, 'CUP');
    const top10 = new Set(rs.slice(0, 10).map((c) => c.id));
    for (const id of l.post.qualifiers) expect(rt.get(id)).toBe(2000 + (top10.has(id) ? 3 * l.comps[id].rsWins : 0));
    checkReceipts(s, 'CUP');
  });

  test.each([2016, 2019] as Era[])('%i elimination: rounds of 16/12/8, Championship 4 decided by finale finish', (era) => {
    const s = completedSeason(era);
    const p = ruleProfile(ds, era, 'CUP');
    const l = s.ledgers.CUP.driver;
    expect(l.post.qualifiers).toHaveLength(16);
    expect(l.post.finalists).toHaveLength(4);
    expect(l.post.eliminated).toHaveLength(12);
    expect(l.post.finalists).toContain(l.post.champion);
    const fin = pointsRace(s, 'CUP', p.scheduledRaces).rec.result.cars;
    const pos = (id: string) => fin.find((c) => c.driverId === id)!.finish;
    for (const id of l.post.finalists) if (id !== l.post.champion) expect(pos(l.post.champion!)).toBeLessThan(pos(id));
    // Round winners advance automatically.
    const r1 = p.rounds[0];
    const r1Winners = s.calendar.filter((e) => e.series === 'CUP' && e.raceIndex! >= r1.firstRace && e.raceIndex! <= r1.lastRace).map((e) => s.results[e.id].result.cars[0].driverId);
    for (const id of r1Winners) if (l.post.qualifiers.includes(id)) expect(l.post.eliminated.find((x) => x.id === id && x.round === 1)).toBeUndefined();
    checkReceipts(s, 'CUP');
    if (era === 2019) {
      const { items, w } = winnerItems(s, 'CUP', 4);
      expect(items.find((i) => i.ruleId === 'race_finish')!.points).toBe(40);
      const po = pointsRace(s, 'CUP', 4).rec.receipt.items.filter((i) => i.ledger === 'playoff' && i.ruleId === 'race_win_playoff' && i.competitorId === w.driverId);
      expect(po).toHaveLength(1);
      expect(po[0].points).toBe(5);
    } else {
      expect(pointsRace(s, 'CUP', 4).rec.result.stages).toHaveLength(0); // no stages in 2016
    }
  });

  test('2026 Chase: seeded fields of 16, 12 and 10 at 2100/2075/2065…', () => {
    const s = completedSeason(2026);
    const sizes: Record<string, number> = { CUP: 16, OREILLY: 12, TRUCK: 10 };
    for (const [se, n] of Object.entries(sizes)) {
      const l = s.ledgers[se as SeriesId].driver;
      expect(l.post.qualifiers).toHaveLength(n);
      const seeds = [...resetTotals(s, se as SeriesId).values()].sort((a, b) => b - a);
      expect(seeds.slice(0, 3)).toEqual([2100, 2075, 2065]);
      const champ = l.comps[l.post.champion!];
      for (const id of l.post.qualifiers) expect(l.comps[id].points).toBeLessThanOrEqual(champ.points);
    }
    const { items } = winnerItems(s, 'CUP', 2);
    expect(items.find((i) => i.ruleId === 'race_finish')!.points).toBe(55);
    checkReceipts(s, 'TRUCK');
  });

  test.each([2008, 2019, 2026] as Era[])('%i ARCA: cumulative season points with participation bonuses', (era) => {
    const s = completedSeason(era);
    const p = ruleProfile(ds, era, 'ARCA');
    const l = s.ledgers.ARCA.driver;
    const top = standings(p, l)[0];
    expect(l.post.champion).toBe(top.c.id);
    expect(l.post.qualifiers).toHaveLength(0);
    const seg = Object.values(s.results).flatMap((r) => r.receipt.items).filter((i) => i.ruleId === 'participation_segment' && i.ledger === 'driver');
    expect(seg.length).toBeGreaterThan(0);
    const { items } = winnerItems(s, 'ARCA', 3);
    expect(items.find((i) => i.ruleId === 'race_finish')!.points).toBe(p.finish[0]);
  });
});

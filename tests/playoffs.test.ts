import { describe, expect, test } from 'vitest';
import { emptyCompetitor, emptyLedger, ERAS, playoffGrid, ruleProfile, SERIES } from '../src/engine';
import type { Ledger } from '../src/engine';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

/** A regular-season ledger: 40 drivers, descending points, everybody started every race. */
function ledger(races: number, wins: Record<number, number> = {}): Ledger {
  const l = emptyLedger('driver', 'CUP');
  for (let i = 1; i <= 40; i++) {
    const c = emptyCompetitor(`d${i}`, `Driver ${i}`, String(i));
    c.points = 1000 - i * 10;
    c.seasonPoints = c.points;
    c.starts = races;
    c.participation = Array.from({ length: races }, (_, k) => k + 1);
    c.wins = wins[i] ?? 0;
    l.comps[c.id] = c;
  }
  return l;
}

describe('points & playoffs CSV', () => {
  test('is the scoring authority and supplies every season format', () => {
    expect(ds.pointsSource).toMatch(/points_and_playoffs/);
    const want: Record<number, Record<string, [string, string]>> = {
      2008: { CUP: ['chase_reset', 'points_qualification'], OREILLY: ['cumulative', 'no_postseason'], TRUCK: ['cumulative', 'no_postseason'], ARCA: ['cumulative', 'no_postseason'] },
      2012: { CUP: ['chase_wildcard', 'wild_cards_only'], OREILLY: ['cumulative', 'no_postseason'], TRUCK: ['cumulative', 'no_postseason'], ARCA: ['cumulative', 'no_postseason'] },
      2016: { CUP: ['elimination', 'eligible_wins_prioritized'], OREILLY: ['elimination', 'eligible_wins_prioritized'], TRUCK: ['elimination', 'eligible_wins_prioritized'], ARCA: ['cumulative', 'no_postseason'] },
      2019: { CUP: ['elimination', 'eligible_wins_prioritized'], OREILLY: ['elimination', 'eligible_wins_prioritized'], TRUCK: ['elimination', 'eligible_wins_prioritized'], ARCA: ['cumulative', 'no_postseason'] },
      2026: { CUP: ['chase_cumulative', 'points_qualification'], OREILLY: ['chase_cumulative', 'points_qualification'], TRUCK: ['chase_cumulative', 'points_qualification'], ARCA: ['cumulative', 'no_postseason'] },
    };
    for (const era of ERAS)
      for (const s of SERIES) {
        const p = ruleProfile(ds, era, s);
        expect([p.format, p.winAndIn], `${era} ${s}`).toEqual(want[era][s]);
      }
    // min_points_rank_for_win drives the winner points limit.
    expect(ruleProfile(ds, 2019, 'CUP').winnerTopN).toBe(30);
    expect(ruleProfile(ds, 2019, 'OREILLY').winnerTopN).toBe(20);
    expect(ruleProfile(ds, 2019, 'TRUCK').winnerTopN).toBe(20);
    expect(ruleProfile(ds, 2016, 'OREILLY').winnerTopN).toBe(30);
    // 2026 example row: 55 to win, 10 per stage, 1 fastest lap.
    expect(ruleProfile(ds, 2026, 'CUP').finish[0]).toBe(55);
    expect(ds.examples.some((x) => x.ruleId === 'wins_vs_cut')).toBe(true);
  });

  test('2019 Cup: a winner inside the top 30 gets in ahead of a winless driver on points', () => {
    const p = ruleProfile(ds, 2019, 'CUP');
    const grid = playoffGrid(p, ledger(26, { 25: 1, 31: 2 }));
    const ids = grid.map((g) => g.id);
    expect(ids).toHaveLength(16);
    expect(ids).toContain('d25');
    expect(grid.find((g) => g.id === 'd25')!.via).toBe('win');
    expect(ids).not.toContain('d31'); // outside the top 30
    expect(ids).not.toContain('d16'); // bumped by the winner
    expect(grid[0]).toMatchObject({ id: 'd1', via: 'leader' }); // protected points leader
  });

  test('2019 Cup: more winners than spots are ranked by wins, then points', () => {
    const p = ruleProfile(ds, 2019, 'CUP');
    const wins: Record<number, number> = {};
    for (let i = 2; i <= 19; i++) wins[i] = i === 19 ? 2 : 1;
    const ids = playoffGrid(p, ledger(26, wins)).map((g) => g.id);
    expect(ids).toContain('d1'); // leader protected without a win
    expect(ids).toContain('d19'); // two wins beat one
    expect(ids).not.toContain('d18');
  });

  test('2026 Chase: a winless driver ranked 16th qualifies, a winner ranked 17th misses', () => {
    const p = ruleProfile(ds, 2026, 'CUP');
    const grid = playoffGrid(p, ledger(26, { 17: 1 }));
    const ids = grid.map((g) => g.id);
    expect(ids).toContain('d16');
    expect(ids).not.toContain('d17');
    expect(grid.every((g) => g.via === 'points')).toBe(true);
  });

  test('2012 Cup: top 10 plus two wild cards by wins from ranks 11-20', () => {
    const p = ruleProfile(ds, 2012, 'CUP');
    const grid = playoffGrid(p, ledger(26, { 14: 1, 18: 2, 22: 3 }));
    const wc = grid.filter((g) => g.via === 'wildcard').map((g) => g.id);
    expect(grid).toHaveLength(12);
    expect(wc).toEqual(['d18', 'd14']);
    expect(grid.map((g) => g.id)).not.toContain('d22');
  });

  test('2008 Cup: top 12 on points, wins reserve nothing', () => {
    const p = ruleProfile(ds, 2008, 'CUP');
    const ids = playoffGrid(p, ledger(26, { 20: 3 })).map((g) => g.id);
    expect(ids).toEqual(Array.from({ length: 12 }, (_, i) => `d${i + 1}`));
  });

  test('live projection relaxes the attempt rule to races run so far', () => {
    const p = ruleProfile(ds, 2019, 'CUP');
    const l = ledger(5, { 22: 1 });
    expect(playoffGrid(p, l, false).map((g) => g.id)).toContain('d22');
  });

  test.each([2016, 2019] as const)('%i full season: every eligible regular-season winner inside the limit qualifies', (era) => {
    const s = completedSeason(era, 7);
    for (const series of ['CUP', 'OREILLY', 'TRUCK'] as const) {
      const p = ruleProfile(ds, era, series);
      const l = s.ledgers[series].driver;
      const q = new Set(l.post.qualifiers);
      // Regular-season starts (the waiver rule counts races before the cut, not the whole season).
      const rsStarts = new Map<string, number>();
      for (const r of Object.values(s.results)) {
        const ev = s.calendar.find((e) => e.id === r.eventId)!;
        if (ev.series !== series || ev.kind !== 'points' || ev.raceIndex! > p.regularSeasonRaces) continue;
        for (const id of new Set(r.receipt.items.filter((i) => i.ledger === 'driver').map((i) => i.competitorId))) rsStarts.set(id, (rsStarts.get(id) ?? 0) + 1);
      }
      const winners = Object.values(l.comps).filter((c) => c.eligible && c.rsWins > 0 && c.rsRank! <= p.winnerTopN! && (rsStarts.get(c.id) ?? 0) >= p.regularSeasonRaces - 3);
      if (winners.length <= p.qualifiers) for (const w of winners) expect(q.has(w.id), `${era} ${series} ${w.name}`).toBe(true);
      for (const id of q) expect(l.post.via?.[id]).toBeTruthy();
    }
  });

  test('season points are never reset; championship points are', () => {
    const s = completedSeason(2019, 7);
    const l = s.ledgers.CUP.driver;
    const champ = l.comps[l.post.champion!];
    expect(champ.points).toBeGreaterThanOrEqual(5000);
    expect(champ.seasonPoints).toBeLessThan(3000);
    const recomputed = Object.values(s.results)
      .filter((r) => s.calendar.find((e) => e.id === r.eventId)?.series === 'CUP')
      .flatMap((r) => r.receipt.items)
      .filter((i) => i.competitorId === champ.id && i.ledger === 'driver' && !['reset', 'eliminated_standings', 'regular_season_finish_playoff'].includes(i.ruleId))
      .reduce((a, i) => a + i.points, 0);
    expect(champ.seasonPoints).toBe(recomputed);
    // ARCA has no postseason: both totals agree.
    for (const c of Object.values(s.ledgers.ARCA.driver.comps)) expect(c.seasonPoints).toBe(c.points);
  });
});

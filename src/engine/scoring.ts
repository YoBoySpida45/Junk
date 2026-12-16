// Points ledgers, itemized receipts and postseason transitions (cut, seeding,
// resets, eliminations, finale) driven by the RuleProfile built from the CSV.
import { bonusValue, finishPoints, RoundDef, RuleProfile } from './rules';
import { Competitor, Ledger } from './state';
import { RaceEvent, RaceInput, RaceResult, Receipt, ReceiptItem } from './types';
import { emptyCompetitor } from './world';

export interface ScoreInput {
  profile: RuleProfile;
  event: RaceEvent;
  input: RaceInput;
  result: RaceResult;
  driverEligible: (driverId: string) => boolean;
  ownerName: (entryId: string) => string;
}

type LedgerPair = { driver: Ledger; owner: Ledger };

function comp(l: Ledger, id: string, name: string, number: string): Competitor {
  if (!l.comps[id]) l.comps[id] = emptyCompetitor(id, name, number);
  const c = l.comps[id];
  c.name = name;
  c.number = number;
  return c;
}

const countback = (a: Competitor, b: Competitor) => {
  if (b.wins !== a.wins) return b.wins - a.wins;
  for (let i = 1; i < 45; i++) {
    const d = (b.finishes[i] ?? 0) - (a.finishes[i] ?? 0);
    if (d) return d;
  }
  return a.id < b.id ? -1 : 1;
};

const arcaTb = (a: Competitor, b: Competitor) =>
  b.starts - a.starts ||
  b.wins - a.wins ||
  b.top5 - a.top5 ||
  b.top10 - a.top10 ||
  b.poles - a.poles ||
  b.racesLed - a.racesLed ||
  b.lapsLed - a.lapsLed ||
  (a.starts ? a.sumFinish / a.starts : 99) - (b.starts ? b.sumFinish / b.starts : 99) ||
  b.lapsCompleted - a.lapsCompleted ||
  (a.id < b.id ? -1 : 1);

const chaseTb = (a: Competitor, b: Competitor) => {
  if (b.chaseWins !== a.chaseWins) return b.chaseWins - a.chaseWins;
  for (let i = 1; i < 45; i++) {
    const d = (b.chaseFinishes[i] ?? 0) - (a.chaseFinishes[i] ?? 0);
    if (d) return d;
  }
  return countback(a, b);
};

export function compareCompetitors(p: RuleProfile, a: Competitor, b: Competitor, phase: 'regular' | 'title' = 'regular'): number {
  if (b.points !== a.points) return b.points - a.points;
  if (p.tiebreak === 'arca') return arcaTb(a, b);
  if (p.tiebreak === 'chase_countback' && phase === 'title') return chaseTb(a, b);
  return countback(a, b);
}

/** Regular-season style ordering by points + tiebreak. */
export function byPoints(p: RuleProfile, l: Ledger, phase: 'regular' | 'title' = 'regular'): Competitor[] {
  return Object.values(l.comps).sort((a, b) => compareCompetitors(p, a, b, phase));
}

export interface StandingEntry {
  c: Competitor;
  rank: number;
  tag: 'champion' | 'finalist' | 'alive' | 'eliminated' | 'qualified' | 'out' | 'regular' | 'ineligible';
  elimRound: number | null;
  gapToCut: number | null;
}

/** Official standings ordering for the ledger's current phase. */
export function standings(p: RuleProfile, l: Ledger): StandingEntry[] {
  const post = l.post;
  const all = Object.values(l.comps);
  const eligible = all.filter((c) => c.eligible);
  const ineligible = all.filter((c) => !c.eligible).sort((a, b) => compareCompetitors(p, a, b));
  let ordered: { c: Competitor; tag: StandingEntry['tag']; elimRound: number | null }[] = [];
  if (post.status === 'regular') {
    ordered = eligible.sort((a, b) => compareCompetitors(p, a, b)).map((c) => ({ c, tag: 'regular', elimRound: null }));
  } else if (p.format === 'elimination') {
    const q = new Set(post.qualifiers);
    const elimMap = new Map(post.eliminated.map((e) => [e.id, e.round]));
    const finalists = post.finalists.length ? post.finalists : [];
    const champ = post.champion;
    const head: Competitor[] = [];
    if (post.status === 'complete' && champ) {
      const fin = finalists.map((id) => l.comps[id]).filter(Boolean);
      fin.sort((a, b) => (a.id === champ ? -1 : b.id === champ ? 1 : (a.lastFinish ?? 99) - (b.lastFinish ?? 99)));
      head.push(...fin);
      ordered.push(...head.map((c) => ({ c, tag: (c.id === champ ? 'champion' : 'finalist') as StandingEntry['tag'], elimRound: null })));
    } else {
      const alive = post.alive.map((id) => l.comps[id]).filter(Boolean).sort((a, b) => compareCompetitors(p, a, b));
      ordered.push(...alive.map((c) => ({ c, tag: (finalists.includes(c.id) ? 'finalist' : 'alive') as StandingEntry['tag'], elimRound: null })));
    }
    const elim = eligible.filter((c) => elimMap.has(c.id)).sort((a, b) => elimMap.get(b.id)! - elimMap.get(a.id)! || compareCompetitors(p, a, b));
    ordered.push(...elim.map((c) => ({ c, tag: 'eliminated' as const, elimRound: elimMap.get(c.id)! })));
    const rest = eligible.filter((c) => !q.has(c.id)).sort((a, b) => compareCompetitors(p, a, b));
    ordered.push(...rest.map((c) => ({ c, tag: 'out' as const, elimRound: null })));
  } else {
    const q = new Set(post.qualifiers);
    const quals = eligible.filter((c) => q.has(c.id)).sort((a, b) => compareCompetitors(p, a, b, 'title'));
    const rest = eligible.filter((c) => !q.has(c.id)).sort((a, b) => compareCompetitors(p, a, b));
    if (post.status === 'complete' && post.champion) {
      const ci = quals.findIndex((c) => c.id === post.champion);
      if (ci > 0) quals.unshift(...quals.splice(ci, 1));
    }
    if (p.format === 'cumulative') {
      const all2 = eligible.sort((a, b) => compareCompetitors(p, a, b, 'title'));
      ordered = all2.map((c) => ({ c, tag: c.id === post.champion ? 'champion' : 'regular', elimRound: null }));
    } else {
      ordered.push(...quals.map((c) => ({ c, tag: (c.id === post.champion ? 'champion' : 'qualified') as StandingEntry['tag'], elimRound: null })));
      ordered.push(...rest.map((c) => ({ c, tag: 'out' as const, elimRound: null })));
    }
  }
  ordered.push(...ineligible.map((c) => ({ c, tag: 'ineligible' as const, elimRound: null })));
  // Cut-line gap during the regular season.
  const cutN = post.status === 'regular' && p.format !== 'cumulative' ? p.qualifiers : 0;
  const cutPts = cutN && ordered[cutN - 1] ? ordered[cutN - 1].c.points : null;
  const nextPts = cutN && ordered[cutN] ? ordered[cutN].c.points : null;
  return ordered.map((o, i) => ({
    ...o,
    rank: i + 1,
    gapToCut: cutPts === null ? null : i < cutN ? (nextPts === null ? null : o.c.points - nextPts) : o.c.points - cutPts,
  }));
}

function suppressedForFinalist(p: RuleProfile, l: Ledger, id: string, event: RaceEvent) {
  return p.format === 'elimination' && event.raceIndex === p.scheduledRaces && l.post.finalists.includes(id);
}

/** Apply one race to both ledgers and return an itemized receipt (no postseason transitions). */
export function scoreRace(ledgers: LedgerPair, s: ScoreInput): Receipt {
  const { profile: p, event, result, input } = s;
  const receipt: Receipt = { eventId: event.id, items: [], notes: [] };
  const fieldBy = new Map(input.field.map((f) => [f.entryId, f]));
  const isPoints = event.kind === 'points' && event.raceIndex !== null;
  const isDuel = event.kind === 'duel';
  if (event.kind === 'exhibition') {
    receipt.notes.push('Exhibition event: no championship points (non_points_events).');
    return receipt;
  }
  if (isDuel && !p.duel) {
    receipt.notes.push('Daytona qualifying race: no points in this series and season (non_points_events).');
    return receipt;
  }
  const maxLed = Math.max(0, ...result.cars.map((c) => c.lapsLed));
  const ri = event.raceIndex ?? 0;
  const inPlayoffs = (l: Ledger, id: string) => l.post.status === 'playoffs' && l.post.qualifiers.includes(id);

  for (const ledger of [ledgers.driver, ledgers.owner]) {
    const isDriver = ledger.kind === 'driver';
    for (const r of result.cars) {
      const f = fieldBy.get(r.entryId)!;
      const id = isDriver ? r.driverId : r.entryId;
      const name = isDriver ? f.driverName : s.ownerName(r.entryId);
      const eligible = isDriver ? s.driverEligible(r.driverId) : true;
      const c = comp(ledger, id, name, f.number);
      const add = (ruleId: string, label: string, pts: number, led: ReceiptItem['ledger'] = isDriver ? 'driver' : 'owner') => {
        if (!pts) return;
        if (led === 'playoff') c.playoffPoints += pts;
        else {
          c.points += pts;
          c.seasonPoints += pts;
          if (inPlayoffs(ledger, id)) c.playoffEarned += pts;
        }
        receipt.items.push({ competitorId: id, ledger: led, ruleId, label, points: pts });
      };
      if (isDriver && !eligible) {
        c.eligible = false;
        if (isPoints) receipt.notes.push(`${name}: not points-eligible in this series (eligible_driver_and_owner) — owner points still scored.`);
      }
      if (isDuel) {
        if (r.finish <= p.duel!.length && (eligible || !isDriver)) add('daytona_qualifying_duel', `Duel P${r.finish}`, p.duel![r.finish - 1]);
        continue;
      }
      if (!isPoints) continue;
      // Stats
      c.starts++;
      c.participation.push(ri);
      c.finishes[r.finish - 1] = (c.finishes[r.finish - 1] ?? 0) + 1;
      if (r.finish === 1) c.wins++;
      if (r.finish <= 5) c.top5++;
      if (r.finish <= 10) c.top10++;
      if (result.pole === r.entryId) c.poles++;
      c.lapsLed += r.lapsLed;
      if (r.lapsLed > 0) c.racesLed++;
      c.sumFinish += r.finish;
      c.lapsCompleted += r.lapsCompleted;
      if (r.status !== 'running') c.dnfs++;
      c.lastFinish = r.finish;
      if (ledger.post.status === 'playoffs') {
        c.roundFinishes.push(r.finish);
        if (inPlayoffs(ledger, id)) {
          c.chaseFinishes[r.finish - 1] = (c.chaseFinishes[r.finish - 1] ?? 0) + 1;
          if (r.finish === 1) c.chaseWins++;
        }
      }
      if (!eligible) continue;

      const suppress = suppressedForFinalist(p, ledger, id, event);
      add('race_finish', `Finish P${r.finish}`, finishPoints(p, r.finish));
      const winBonus = bonusValue(p, 'race_win');
      if (r.finish === 1 && winBonus && !(suppress && p.finaleSuppress === 'win_and_lap_bonuses')) add('race_win', 'Race win bonus', winBonus);
      const lapSuppressed = suppress && p.finaleSuppress === 'win_and_lap_bonuses';
      if (r.lapsLed > 0 && !lapSuppressed) add('led_a_lap', 'Led a lap', bonusValue(p, 'led_a_lap'));
      if (r.lapsLed > 0 && r.lapsLed === maxLed && !lapSuppressed) add('most_laps_led', 'Led the most laps', bonusValue(p, 'most_laps_led'));
      if (result.fastestLap === r.entryId) add('fastest_race_lap', 'Fastest race lap', bonusValue(p, 'fastest_race_lap'));
      if (result.pole === r.entryId) add('fastest_qualifier', 'Fastest qualifier', bonusValue(p, 'fastest_qualifier'));
      if (p.qualify) {
        const qpos = result.qualifying.indexOf(r.entryId) + 1;
        if (qpos >= 1 && qpos <= p.qualify.length) add('qualifying', `Qualified P${qpos}`, p.qualify[qpos - 1]);
      }
      add('pre_enter_and_compete', 'Pre-entered and competed', bonusValue(p, 'pre_enter_and_compete'));
      if (r.finish > 43) add('after_43rd', 'Classified beyond 43rd', bonusValue(p, 'after_43rd'));
      // Stage points
      if (p.stage && event.stageEnds.length) {
        result.stages.forEach((top, si) => {
          const pos = top.indexOf(r.entryId) + 1;
          if (pos >= 1 && !(suppress && p.finaleSuppress === 'stage_and_playoff')) add('intermediate_stage', `Stage ${si + 1} P${pos}`, p.stage![pos - 1] ?? 0);
          if (pos === 1) {
            c.stageWins++;
            if (p.playoffPerStageWin && !(suppress && p.finaleSuppress === 'stage_and_playoff')) add('stage_win_playoff', `Stage ${si + 1} win (playoff point)`, p.playoffPerStageWin, 'playoff');
          }
        });
      }
      if (r.finish === 1 && p.playoffPerWin && !(suppress && p.finaleSuppress === 'stage_and_playoff')) add('race_win_playoff', 'Race win (playoff points)', p.playoffPerWin, 'playoff');
    }
    if (!isPoints) continue;
    // Participation segments close on their last race.
    for (const b of p.bonuses.filter((x) => x.ruleId === 'participation_segment' && x.lastRace === ri)) {
      for (const c of Object.values(ledger.comps)) {
        if (isDriver && !c.eligible) continue;
        let all = true;
        for (let k = b.firstRace!; k <= b.lastRace!; k++) if (!c.participation.includes(k)) all = false;
        if (all) {
          c.points += b.value;
          c.seasonPoints += b.value;
          receipt.items.push({ competitorId: c.id, ledger: isDriver ? 'driver' : 'owner', ruleId: 'participation_segment', label: `Competed in races ${b.firstRace}–${b.lastRace}`, points: b.value });
        }
      }
    }
  }
  return receipt;
}

// ------------------------------------------------------------ postseason

export type GridVia = 'leader' | 'win' | 'wildcard' | 'points';
export interface GridSpot {
  id: string;
  via: GridVia;
  /** Rank in the eligible points order (1-based). */
  pointsRank: number;
}

/** Points races already scored in this ledger (from participation records). */
export function racesRun(l: Ledger): number {
  let n = 0;
  for (const c of Object.values(l.comps)) for (const r of c.participation) if (r > n) n = r;
  return n;
}

/**
 * The postseason field under the CSV's qualification rule, with the reason
 * each driver is in. At the cut this is the official field; earlier in the
 * season it is the live projection ("if the season ended today").
 *  - eligible_wins_prioritized: protected points leader, then race winners
 *    inside the points rank limit (by wins, then points), then points.
 *  - wild_cards_only: top N-2 on points, two wild cards from the next ranks
 *    by wins, then points.
 *  - points_qualification: top N on points; wins reserve nothing.
 */
export function playoffGrid(p: RuleProfile, l: Ledger, atCut = true): GridSpot[] {
  const order = byPoints(p, l).filter((c) => c.eligible);
  const rank = new Map(order.map((c, i) => [c.id, i + 1]));
  const n = p.qualifiers;
  const spot = (c: Competitor, via: GridVia): GridSpot => ({ id: c.id, via, pointsRank: rank.get(c.id)! });
  switch (p.format) {
    case 'chase_reset':
    case 'chase_cumulative':
      return order.slice(0, n).map((c) => spot(c, 'points'));
    case 'chase_wildcard': {
      const top = order.slice(0, n - p.wildcards);
      const limit = p.winnerTopN ?? 20;
      const pool = order.slice(n - p.wildcards, limit);
      const winners = pool.filter((c) => c.wins > 0).sort((a, b) => b.wins - a.wins || compareCompetitors(p, a, b));
      const wc = winners.slice(0, p.wildcards);
      for (const c of pool) if (wc.length < p.wildcards && !wc.includes(c)) wc.push(c);
      return [...top.map((c) => spot(c, 'points')), ...wc.map((c) => spot(c, 'wildcard'))];
    }
    case 'elimination': {
      // Drivers must attempt every race; the simulator allows three missed
      // races as approved waivers. Owners always qualify on entry results.
      const run = atCut ? p.regularSeasonRaces : racesRun(l);
      const minStarts = Math.max(0, run - 3);
      const elig = order.filter((c) => c.starts >= minStarts || l.kind === 'owner');
      const picked: GridSpot[] = [];
      const has = (c: Competitor) => picked.some((x) => x.id === c.id);
      if ((p.protectLeader || (l.kind === 'owner' && p.ownerIncludesRsLeader)) && elig[0]) picked.push(spot(elig[0], 'leader'));
      const winners = elig
        .filter((c) => c.wins > 0 && (p.winnerTopN === null || rank.get(c.id)! <= p.winnerTopN) && !has(c))
        .sort((a, b) => b.wins - a.wins || compareCompetitors(p, a, b));
      for (const w of winners) if (picked.length < n) picked.push(spot(w, 'win'));
      for (const c of elig) if (picked.length < n && !has(c)) picked.push(spot(c, 'points'));
      return picked;
    }
    default:
      return [];
  }
}

function resetItem(r: Receipt, c: Competitor, ledgerKind: 'driver' | 'owner', ruleId: string, label: string, pts: number) {
  r.items.push({ competitorId: c.id, ledger: ledgerKind, ruleId, label, points: pts });
}

/** Postseason transitions after a points race. Each transition is keyed and runs once. */
export function postseasonAfterRace(p: RuleProfile, l: Ledger, raceIndex: number, eventId: string): Receipt | null {
  const post = l.post;
  const receipt: Receipt = { eventId: `${eventId}:${l.kind}:post`, items: [], notes: [] };
  const once = (key: string) => {
    if (post.processed.includes(key)) return false;
    post.processed.push(key);
    return true;
  };

  if (p.format !== 'cumulative' && raceIndex === p.regularSeasonRaces && once('cut')) {
    const ordered = byPoints(p, l).filter((c) => c.eligible);
    ordered.forEach((c, i) => {
      c.rsPoints = c.points;
      c.rsRank = i + 1;
      c.rsWins = c.wins;
    });
    if (p.rsFinishPlayoff) {
      ordered.slice(0, p.rsFinishPlayoff.length).forEach((c, i) => {
        c.playoffPoints += p.rsFinishPlayoff![i];
        resetItem(receipt, c, l.kind, 'regular_season_finish_playoff', `Regular season P${i + 1} (playoff points)`, p.rsFinishPlayoff![i]);
      });
    }
    const grid = playoffGrid(p, l, true);
    const q = grid.map((x) => x.id);
    post.qualifiers = q;
    post.via = Object.fromEntries(grid.map((x) => [x.id, x.via]));
    post.alive = [...q];
    post.status = 'playoffs';
    receipt.notes.push(`Regular-season cut after race ${raceIndex}: ${q.length} qualifiers (${p.format}).`);
    const topTen = new Set(ordered.slice(0, 10).map((c) => c.id));
    const seeded = q.map((id) => l.comps[id]);
    seeded.forEach((c, i) => {
      const before = c.points;
      let after = before;
      let label = '';
      switch (p.format) {
        case 'chase_reset': {
          const r0 = p.rounds[0];
          c.seedCredit = p.seedPerWin * c.rsWins;
          after = r0.resetBase + c.seedCredit;
          label = `Chase reset to ${r0.resetBase} + ${p.seedPerWin}×${c.rsWins} wins`;
          break;
        }
        case 'chase_wildcard': {
          const r0 = p.rounds[0];
          const credit = p.seedWinsTopTenOnly && !topTen.has(c.id) ? 0 : p.seedPerWin * c.rsWins;
          c.seedCredit = credit;
          after = r0.resetBase + credit;
          label = topTen.has(c.id) ? `Chase reset to ${r0.resetBase} + ${p.seedPerWin}×${c.rsWins} wins` : `Wild card reset to ${r0.resetBase}`;
          break;
        }
        case 'chase_cumulative': {
          const rank = ordered.findIndex((x) => x.id === c.id);
          const seedVal = p.chaseSeedReset![Math.min(i, p.chaseSeedReset!.length - 1)];
          after = seedVal;
          c.seedCredit = seedVal;
          label = `Chase seed ${i + 1} reset (regular season P${rank + 1})`;
          break;
        }
        case 'elimination': {
          const r0 = p.rounds[0];
          const credit = p.playoffPerWin || p.rsFinishPlayoff ? c.playoffPoints : p.seedPerWin * c.rsWins;
          c.seedCredit = credit;
          after = r0.resetBase + credit;
          label = p.rsFinishPlayoff ? `${r0.name} reset ${r0.resetBase} + ${c.playoffPoints} playoff points` : `${r0.name} reset ${r0.resetBase} + ${p.seedPerWin}×${c.rsWins} wins`;
          break;
        }
      }
      c.points = after;
      c.playoffEarned = 0;
      c.roundFinishes = [];
      post.seeds[c.id] = i + 1;
      resetItem(receipt, c, l.kind, 'reset', `${label} (was ${before})`, after - before);
    });
    // Seeds ordered by reset total.
    [...seeded].sort((a, b) => compareCompetitors(p, a, b)).forEach((c, i) => (post.seeds[c.id] = i + 1));
    post.roundIndex = 0;
    if (p.rounds[0]?.final) post.finalists = [...q];
  }

  // Elimination round ends.
  if (p.format === 'elimination' && post.status === 'playoffs') {
    const ri = post.roundIndex;
    const round = p.rounds[ri];
    if (round && !round.final && raceIndex === round.lastRace && once(`round-${ri}`)) {
      const alive = post.alive.map((id) => l.comps[id]);
      const winners = alive.filter((c) => c.roundFinishes.slice(-(round.lastRace - round.firstRace + 1)).includes(1));
      const rest = alive
        .filter((c) => !winners.includes(c))
        .sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points;
          const ab = Math.min(...a.roundFinishes, 99);
          const bb = Math.min(...b.roundFinishes, 99);
          if (ab !== bb) return ab - bb;
          return countback(a, b);
        });
      const adv = [...winners.sort((a, b) => b.points - a.points)].slice(0, round.advance);
      for (const c of rest) if (adv.length < round.advance) adv.push(c);
      const elim = alive.filter((c) => !adv.includes(c));
      const r0 = p.rounds[0];
      for (const c of elim) {
        const before = c.points;
        c.points = r0.resetBase + c.seedCredit + c.playoffEarned;
        post.eliminated.push({ id: c.id, round: ri + 1 });
        resetItem(receipt, c, l.kind, 'eliminated_standings', `Eliminated in ${round.name}: restored to ${r0.resetBase} + seed ${c.seedCredit} + playoff race points ${c.playoffEarned} (was ${before})`, c.points - before);
      }
      const next = p.rounds[ri + 1];
      post.alive = adv.map((c) => c.id);
      post.roundIndex = ri + 1;
      receipt.notes.push(`${round.name} complete: ${winners.length} advanced on wins, ${elim.length} eliminated.`);
      if (next) {
        for (const c of adv) {
          const before = c.points;
          const bonus = next.final ? 0 : p.rsFinishPlayoff || p.playoffPerWin ? c.playoffPoints : 0;
          c.points = next.resetBase + bonus;
          c.roundFinishes = [];
          resetItem(receipt, c, l.kind, 'reset', next.final ? `${next.name}: all finalists start tied at ${next.resetBase} (was ${before})` : `${next.name} reset ${next.resetBase}${bonus ? ` + ${bonus} playoff points` : ' (no win bonus restored)'} (was ${before})`, c.points - before);
        }
        if (next.final) post.finalists = adv.map((c) => c.id);
      }
    }
  }

  // Finale.
  if (raceIndex === p.scheduledRaces && once('final')) {
    let champ: Competitor | undefined;
    if (p.format === 'elimination') {
      const fin = post.finalists.map((id) => l.comps[id]).filter(Boolean);
      champ = fin.sort((a, b) => (a.lastFinish ?? 99) - (b.lastFinish ?? 99))[0];
      receipt.notes.push(`Championship decided by the best finish among the ${fin.length} finalists.`);
    } else if (p.format === 'cumulative') {
      champ = byPoints(p, l, 'title').filter((c) => c.eligible)[0];
      receipt.notes.push('Full-season champion: highest points total after the finale.');
    } else {
      champ = post.qualifiers.map((id) => l.comps[id]).sort((a, b) => compareCompetitors(p, a, b, 'title'))[0];
      receipt.notes.push('Chase champion: highest Chase total after the finale.');
    }
    post.champion = champ?.id ?? null;
    post.status = 'complete';
  }
  if (!receipt.items.length && !receipt.notes.length) return null;
  l.resets.push(receipt);
  return receipt;
}

// ------------------------------------------------------------ standings views

export interface PlayoffRow {
  c: Competitor;
  /** win: clinched by a win this round; above / below the advancement line; title: Chase contender. */
  state: 'win' | 'above' | 'below' | 'title' | 'champion' | 'finalist';
  /** Points to the line (positive above it) or behind the leader for a Chase. */
  gap: number | null;
  seed: number | null;
}

/** The live postseason table: current round of an elimination playoff, or the Chase order. */
export function playoffTable(p: RuleProfile, l: Ledger): { round: RoundDef | null; rows: PlayoffRow[] } {
  const post = l.post;
  if (post.status === 'regular') return { round: null, rows: [] };
  const seed = (id: string) => post.seeds[id] ?? null;
  if (p.format === 'elimination') {
    const round = p.rounds[post.roundIndex] ?? p.rounds[p.rounds.length - 1] ?? null;
    if (post.status === 'complete' || !round || round.final) {
      const fin = post.finalists.map((id) => l.comps[id]).filter(Boolean);
      if (post.status === 'complete') fin.sort((a, b) => (a.id === post.champion ? -1 : b.id === post.champion ? 1 : (a.lastFinish ?? 99) - (b.lastFinish ?? 99)));
      return { round, rows: fin.map((c) => ({ c, state: c.id === post.champion ? 'champion' : 'finalist', gap: null, seed: seed(c.id) })) };
    }
    const alive = post.alive.map((id) => l.comps[id]).filter(Boolean);
    const racesIn = round.lastRace - round.firstRace + 1;
    const won = alive.filter((c) => c.roundFinishes.slice(-racesIn).includes(1));
    const rest = alive.filter((c) => !won.includes(c)).sort((a, b) => b.points - a.points || countback(a, b));
    const spots = Math.max(0, round.advance - won.length);
    const above = rest.slice(0, spots);
    const below = rest.slice(spots);
    const lineAbove = above.length ? above[above.length - 1].points : null;
    const lineBelow = below.length ? below[0].points : null;
    const rows: PlayoffRow[] = [
      ...won.sort((a, b) => b.points - a.points).map((c) => ({ c, state: 'win' as const, gap: null, seed: seed(c.id) })),
      ...above.map((c) => ({ c, state: 'above' as const, gap: lineBelow === null ? null : c.points - lineBelow, seed: seed(c.id) })),
      ...below.map((c) => ({ c, state: 'below' as const, gap: lineAbove === null ? null : c.points - lineAbove, seed: seed(c.id) })),
    ];
    return { round, rows };
  }
  const q = post.qualifiers.map((id) => l.comps[id]).filter(Boolean).sort((a, b) => compareCompetitors(p, a, b, 'title'));
  if (post.status === 'complete' && post.champion) {
    const ci = q.findIndex((c) => c.id === post.champion);
    if (ci > 0) q.unshift(...q.splice(ci, 1));
  }
  const lead = q[0]?.points ?? 0;
  return {
    round: p.rounds[0] ?? null,
    rows: q.map((c, i) => ({ c, state: c.id === post.champion ? 'champion' : 'title', gap: i === 0 ? null : c.points - lead, seed: seed(c.id) })),
  };
}

/** Normal season standings: every point earned on track, no resets, eligible drivers first. */
export function seasonTable(p: RuleProfile, l: Ledger): { c: Competitor; rank: number }[] {
  const all = Object.values(l.comps);
  const cmp = (a: Competitor, b: Competitor) => b.seasonPoints - a.seasonPoints || compareCompetitors(p, { ...a, points: a.seasonPoints }, { ...b, points: b.seasonPoints });
  const elig = all.filter((c) => c.eligible).sort(cmp);
  return elig.map((c, i) => ({ c, rank: i + 1 }));
}

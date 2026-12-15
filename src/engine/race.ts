// Seeded race engine. The same pure function serves instant sims, watched
// racecasts and stored replays: given an identical RaceInput it always returns
// the identical result and replay stream.
import { hashString, Rng } from './rng';
import { trackSkill } from './ratings';
import { CarResult, FieldCar, RaceEventLog, RaceInput, RaceResult, Replay, Snapshot, TrackType } from './types';

interface TrackModel {
  cautionPerCarLap: number;
  debrisPerLap: number;
  passDifficulty: number; // 0 easy .. 1 hard
  tireDeg: number; // share of lap time lost per lap of tire age
  fuelWindow: number; // laps
  pitLoss: number; // share of a lap lost on a green stop (lane)
  ratingSpread: number; // lap-time share per rating point
  noise: number; // lap-time noise share
  powerW: number;
  shuffle: number; // drafting volatility
  multiCar: number; // max cars in an incident
}

const MODELS: Record<TrackType, TrackModel> = {
  short: { cautionPerCarLap: 0.00061, debrisPerLap: 0.00256, passDifficulty: 0.72, tireDeg: 0.00009, fuelWindow: 125, pitLoss: 1.15, ratingSpread: 0.00036, noise: 0.004, powerW: 0.3, shuffle: 0.04, multiCar: 4 },
  intermediate: { cautionPerCarLap: 0.00045, debrisPerLap: 0.00208, passDifficulty: 0.5, tireDeg: 0.00032, fuelWindow: 56, pitLoss: 0.9, ratingSpread: 0.0004, noise: 0.0035, powerW: 0.5, shuffle: 0.05, multiCar: 5 },
  superspeedway: { cautionPerCarLap: 0.00032, debrisPerLap: 0.00160, passDifficulty: 0.15, tireDeg: 0.0001, fuelWindow: 45, pitLoss: 0.7, ratingSpread: 0.00016, noise: 0.0025, powerW: 0.65, shuffle: 0.3, multiCar: 14 },
  road: { cautionPerCarLap: 0.00043, debrisPerLap: 0.00128, passDifficulty: 0.62, tireDeg: 0.0004, fuelWindow: 30, pitLoss: 0.45, ratingSpread: 0.00045, noise: 0.0045, powerW: 0.25, shuffle: 0.06, multiCar: 3 },
};

interface CarState {
  idx: number;
  car: FieldCar;
  rating: number;
  time: number;
  lapsDown: number;
  tireAge: number;
  fuel: number;
  status: 'running' | 'crash' | 'mechanical';
  outLap: number | null;
  bestLap: number;
  stageFinishes: (number | null)[];
  incidents: number;
  pitStops: number;
  damage: number;
  protectedCar: boolean;
  qualTime: number;
  start: number;
  twoTire: number;
  stint: number;
}

const RISK = { low: { pace: -0.6, inc: 0.7, pass: -0.06 }, medium: { pace: 0, inc: 1, pass: 0 }, high: { pace: 0.7, inc: 1.45, pass: 0.08 } };
const SETUP = { qualifying: { qual: 1.6, race: -0.9 }, balanced: { qual: 0, race: 0 }, race: { qual: -1.1, race: 0.9 } };

export function equipmentRating(car: FieldCar, t: TrackType): number {
  const m = MODELS[t];
  const base = m.powerW * car.perf.power + (1 - m.powerW) * car.perf.handling;
  return 0.7 * base + 0.3 * car.perf.fit[t];
}

export function driverRaceRating(car: FieldCar, t: TrackType): number {
  return 0.5 * car.skills.racePace + 0.5 * trackSkill(car.skills, t);
}

export function carRating(car: FieldCar, t: TrackType): number {
  return 0.56 * driverRaceRating(car, t) + 0.44 * equipmentRating(car, t) + SETUP[car.strategy.setup].race + RISK[car.strategy.risk].pace + car.coaching * 0.8;
}

export function qualifyingScore(car: FieldCar, t: TrackType): number {
  const eq = t === 'superspeedway' ? car.perf.power : equipmentRating(car, t);
  const drv = t === 'superspeedway' ? 0.4 : 0.62;
  return drv * car.skills.qualifying + 0.12 * trackSkill(car.skills, t) + (1 - drv - 0.12) * eq + SETUP[car.strategy.setup].qual;
}

export interface SimOutput {
  result: RaceResult;
  replay: Replay;
}

export function simulateRace(input: RaceInput): SimOutput {
  const rng = new Rng(input.seed);
  const t = input.trackType;
  const m = MODELS[t];
  const L = input.laps;
  const lapSec = input.lapSec;
  const field = input.field;
  const n = field.length;
  const protectedIds = new Set([...(input.constraints.protect ?? []), ...(input.constraints.forcedWinner ? [input.constraints.forcedWinner] : [])]);

  // ---------------------------------------------------------------- qualifying
  const cars: CarState[] = field.map((car, idx) => {
    const q = qualifyingScore(car, t) + rng.boundedNormal(0, t === 'superspeedway' ? 1.2 : 2.0);
    // Day form: a bounded per-race draw (setup hit or miss); consistency narrows it.
    const form = rng.boundedNormal(0, 8.4 * (1.35 - car.skills.consistency / 100), 2.2);
    return {
      idx,
      car,
      rating: carRating(car, t) + form,
      time: 0,
      lapsDown: 0,
      tireAge: 0,
      fuel: 0,
      status: 'running',
      outLap: null,
      bestLap: Infinity,
      stageFinishes: input.stageEnds.map(() => null),
      incidents: 0,
      pitStops: 0,
      damage: 0,
      protectedCar: protectedIds.has(car.entryId),
      qualTime: Math.round(lapSec * (1 - 0.0006 * (q - 70)) * 1000) / 1000,
      start: 0,
      twoTire: 0,
      stint: 0,
    };
  });
  const grid = [...cars].sort((a, b) => a.qualTime - b.qualTime || a.idx - b.idx);
  grid.forEach((c, i) => {
    c.start = i + 1;
    c.time = i * 0.18;
  });

  const K = Math.min(L, 90);
  const cpLap = (i: number) => Math.round(((i + 1) * L) / K);
  const snapshots: Snapshot[] = [];
  const events: RaceEventLog[] = [];
  const log = (cp: number, lap: number, type: RaceEventLog['type'], text: string, ids: string[] = []) => events.push({ cp, lap, type, text, entryIds: ids });
  log(-1, 0, 'green', `Green flag. ${field[grid[0].idx].driverName} leads the field from the pole.`, [grid[0].car.entryId]);

  let caution = 0; // laps of caution remaining
  let restartNext = false;
  let cautions = 0;
  let prevLap = 0;
  let stagePtr = 0;
  const minGap = 0.14;

  const running = () => cars.filter((c) => c.status === 'running');
  const order = () =>
    [...running()].sort((a, b) => a.lapsDown - b.lapsDown || a.time - b.time || a.idx - b.idx);

  const knockOut = (c: CarState, lap: number, cp: number, kind: 'crash' | 'mechanical', why: string) => {
    if (c.protectedCar) {
      c.time += lapSec * 0.6;
      c.incidents++;
      log(cp, lap, 'incident', `${c.car.driverName} (#${c.car.number}) ${kind === 'crash' ? 'gets loose but saves it' : 'reports a vibration but stays out'}.`, [c.car.entryId]);
      return false;
    }
    c.status = kind;
    c.outLap = lap;
    log(cp, lap, 'dnf', `${c.car.driverName} (#${c.car.number}) is out: ${why}.`, [c.car.entryId]);
    return true;
  };

  const startCaution = (cp: number, lap: number, reason: string, ids: string[] = []) => {
    if (caution > 0) return;
    caution = rng.int(4, 7);
    cautions++;
    log(cp, lap, 'caution', `Caution: ${reason}.`, ids);
  };

  for (let i = 0; i < K; i++) {
    const lap = cpLap(i);
    const segLaps = Math.max(1, lap - prevLap);
    const pitting: number[] = [];
    let flag: Snapshot['flag'] = 'green';

    if (caution > 0) {
      // ------------------------------------------------------------ yellow
      flag = 'yellow';
      const ord = order();
      const leaderTime = ord[0]?.time ?? 0;
      // Free pass to the first car one lap down.
      const lucky = ord.find((c) => c.lapsDown > 0);
      if (lucky && caution >= 3) {
        lucky.lapsDown--;
        log(i, lap, 'info', `Free pass: ${lucky.car.driverName} gets a lap back.`, [lucky.car.entryId]);
      }
      // Pit cycle under yellow on the first caution checkpoint.
      if (caution >= 3 && lap < L - 2) {
        const stops: { c: CarState; cost: number }[] = [];
        for (const c of ord) {
          const need = c.fuel > m.fuelWindow * 0.35 || c.tireAge > m.fuelWindow * 0.3 || c.damage > 0;
          if (!need) continue;
          const strat = c.car.strategy.pit;
          const stayOut = strat === 'aggressive' && c.fuel < m.fuelWindow * 0.55 && ord.indexOf(c) < 8 && rng.chance(0.55);
          if (stayOut) continue;
          const two = strat === 'aggressive' ? rng.chance(0.7) : strat === 'standard' ? rng.chance(0.15) : false;
          const crew = (c.car.perf.pit - 50) / 50;
          const cost = (two ? 7.5 : 12.5) - crew * 1.6 + Math.abs(rng.boundedNormal(0, 1.4 - crew * 0.4)) + (rng.chance(0.045 - crew * 0.015) ? rng.range(3, lapSec * 0.9) : 0);
          stops.push({ c, cost });
          c.pitStops++;
          c.fuel = 0;
          c.damage = Math.max(0, c.damage - 1);
          if (two) {
            c.tireAge = Math.round(c.tireAge * 0.5);
            c.twoTire = 1;
          } else {
            c.tireAge = 0;
            c.twoTire = 0;
          }
          pitting.push(c.idx);
        }
        if (stops.length) log(i, lap, 'pit', `${stops.length} cars hit pit road under caution.`, stops.slice(0, 6).map((s) => s.c.car.entryId));
        for (const s of stops) s.c.time += s.cost;
      }
      // Bunch the field behind the pace car (lapped cars stay lapped).
      const ord2 = order();
      ord2.forEach((c, k) => {
        c.time = leaderTime + k * 0.22;
        c.fuel += segLaps * 0.4;
      });
      caution -= segLaps;
      if (caution <= 0) {
        caution = 0;
        restartNext = true;
      }
    } else {
      // ------------------------------------------------------------- green
      const restart = restartNext;
      restartNext = false;
      if (restart) log(i, lap, 'restart', `Green flag restart. ${order()[0]?.car.driverName ?? ''} leads.`, [order()[0]?.car.entryId ?? '']);
      const prev = order();
      if (restart || i === 0) for (const c of prev) c.stint = rng.boundedNormal(0, 3.0 * (1.3 - c.car.skills.consistency / 100) + 1.0, 2.2);
      const prov = new Map<number, number>();
      for (const c of prev) {
        const cons = c.car.skills.consistency;
        const deg = lapSec * m.tireDeg * (c.tireAge + segLaps / 2) * (1 + c.twoTire * 0.5);
        const base = lapSec * (1 - m.ratingSpread * (c.rating + c.stint - 70)) + deg + c.damage * lapSec * 0.004;
        const sd = lapSec * m.noise * (1.6 - cons / 100) * (1 - c.car.coaching * 0.15);
        let lt = base + rng.normal(0, sd) / Math.sqrt(segLaps);
        // Drafting: superspeedway pack compresses differences but shuffles positions.
        const best = Math.max(lapSec * 0.9, base - Math.abs(rng.normal(0, sd)) - lapSec * m.tireDeg * c.tireAge * 0.5);
        if (best < c.bestLap) c.bestLap = best;
        prov.set(c.idx, c.time + lt * segLaps);
        c.tireAge += segLaps;
        c.fuel += segLaps;
      }
      // Green-flag pit stops when the fuel window closes.
      for (const c of prev) {
        if (c.fuel >= m.fuelWindow - rng.int(0, 3)) {
          const crew = (c.car.perf.pit - 50) / 50;
          const cost = lapSec * m.pitLoss + 12.5 - crew * 1.6 + Math.abs(rng.boundedNormal(0, 0.9));
          prov.set(c.idx, prov.get(c.idx)! + cost);
          c.fuel = 0;
          c.tireAge = 0;
          c.twoTire = 0;
          c.pitStops++;
          pitting.push(c.idx);
        }
      }
      if (pitting.length >= 3) log(i, lap, 'pit', `Green-flag pit cycle: ${pitting.length} cars stop.`, pitting.slice(0, 6).map((k) => field[k].entryId));

      // Cars that stopped drop back on pit road (no passing needed); the rest keep
      // their running order and must pass on track.
      const effProv = (c: CarState) => prov.get(c.idx)! + c.lapsDown * lapSec;
      const pitSet = new Set(pitting);
      const stayed = prev.filter((c) => !pitSet.has(c.idx));
      const stopped = prev.filter((c) => pitSet.has(c.idx)).sort((a, b) => effProv(a) - effProv(b) || a.idx - b.idx);
      const ord: CarState[] = [];
      let si = 0;
      for (const c of stayed) {
        while (si < stopped.length && effProv(stopped[si]) < effProv(c)) ord.push(stopped[si++]);
        ord.push(c);
      }
      while (si < stopped.length) ord.push(stopped[si++]);
      // Passing with traffic resistance (racecraft vs difficulty).
      const passes = Math.max(1, Math.round(segLaps * (1 - m.passDifficulty) * 1.5));
      for (let p = 0; p < passes; p++) {
        for (let k = 1; k < ord.length; k++) {
          const a = ord[k - 1];
          const b = ord[k];
          if (a.lapsDown !== b.lapsDown) continue;
          if (prov.get(b.idx)! < prov.get(a.idx)! - 0.05) {
            const craft = (b.car.skills.racecraft - a.car.skills.racecraft) / 100;
            const pPass = 1 - m.passDifficulty * 0.8 + craft * 0.6 + RISK[b.car.strategy.risk].pass + (restart ? 0.1 : 0);
            if (rng.chance(Math.min(0.97, Math.max(0.05, pPass)))) {
              ord[k - 1] = b;
              ord[k] = a;
            }
          }
        }
      }
      // Drafting / restart shuffles.
      const shuffle = m.shuffle + (restart ? 0.1 : 0);
      for (let k = 1; k < ord.length; k++) {
        if (rng.chance(shuffle) && ord[k].lapsDown === ord[k - 1].lapsDown) {
          const craft = (ord[k].car.skills.racecraft - ord[k - 1].car.skills.racecraft) / 100;
          if (rng.chance(0.5 + craft)) [ord[k - 1], ord[k]] = [ord[k], ord[k - 1]];
        }
      }
      // Commit monotonic race distance (time + laps down) in the new order.
      let last = -Infinity;
      for (const c of ord) {
        let eff = effProv(c);
        if (eff < last + minGap) eff = last + minGap;
        c.time = eff - c.lapsDown * lapSec;
        last = eff;
      }
      // Laps down are re-derived from the deficit to the leader, so cars lapped
      // during a green-flag pit cycle get the lap back once the leaders stop.
      if (ord.length) {
        const leadEff = ord[0].time + ord[0].lapsDown * lapSec;
        for (const c of ord) {
          const eff = c.time + c.lapsDown * lapSec;
          const ld = Math.max(0, Math.floor((eff - leadEff) / lapSec));
          c.lapsDown = ld;
          c.time = eff - ld * lapSec;
        }
      }

      // Incidents, wrecks and mechanical failures.
      const ordNow = order();
      for (const c of ordNow) {
        if (c.status !== 'running') continue;
        const inc = m.cautionPerCarLap * segLaps * RISK[c.car.strategy.risk].inc * (1 + (70 - c.car.skills.consistency) / 60) * (restart ? 2 : 1);
        if (rng.chance(inc)) {
          const pos = ordNow.indexOf(c);
          const involved = [c];
          const extra = t === 'superspeedway' && pos < 30 ? rng.int(0, m.multiCar) : rng.chance(0.35) ? rng.int(1, m.multiCar) : 0;
          for (let k = 1; k <= extra; k++) {
            const o = ordNow[pos + k];
            if (o && o.status === 'running') involved.push(o);
          }
          const names: string[] = [];
          for (const v of involved) {
            v.incidents++;
            const dnfP = (t === 'superspeedway' ? 0.55 : 0.42) * (1.45 - v.car.skills.raceCompletion / 100) * (1.3 - v.car.perf.durability / 200);
            const dnfRoll = rng.chance(dnfP);
            const dmg = 1 + rng.int(0, 2);
            const loss = lapSec * rng.range(0.2, 1.5);
            if (!dnfRoll || !knockOut(v, lap, i, 'crash', involved.length > 2 ? 'caught in a multi-car crash' : 'heavy contact with the wall')) {
              v.damage += dmg;
              v.time += loss;
            }
            names.push(`#${v.car.number}`);
          }
          if (involved.length > 2) log(i, lap, 'incident', `Big wreck involving ${names.join(', ')}.`, involved.map((v) => v.car.entryId));
          else log(i, lap, 'incident', `${c.car.driverName} (#${c.car.number}) ${involved.length > 1 ? `tangles with ${names.slice(1).join(', ')}` : 'spins'}.`, involved.map((v) => v.car.entryId));
          if (rng.chance(involved.length > 1 ? 0.95 : 0.7)) startCaution(i, lap, involved.length > 2 ? 'multi-car crash' : `incident involving ${names.join(', ')}`, involved.map((v) => v.car.entryId));
        }
        const mech = 0.00008 * segLaps * (1 + (75 - c.car.perf.durability) / 25) * (1 + (75 - c.car.skills.raceCompletion) / 50);
        if (c.status === 'running' && rng.chance(Math.max(0, mech))) {
          const why = rng.pick(['engine failure', 'transmission failure', 'overheating', 'suspension failure', 'electrical problem']);
          const fluid = rng.chance(0.4);
          if (knockOut(c, lap, i, 'mechanical', why) && fluid) startCaution(i, lap, `fluid on track from #${c.car.number}`, [c.car.entryId]);
        }
      }
      if (rng.chance(m.debrisPerLap * segLaps)) startCaution(i, lap, 'debris on the racing surface');
    }

    // Stage ends (top 10 recorded; stage break caution).
    while (stagePtr < input.stageEnds.length && lap >= input.stageEnds[stagePtr]) {
      const ord = order();
      ord.forEach((c, k) => (c.stageFinishes[stagePtr] = k + 1));
      log(i, input.stageEnds[stagePtr], 'stage', `Stage ${stagePtr + 1} ends: ${ord[0].car.driverName} (#${ord[0].car.number}) wins the stage.`, ord.slice(0, 10).map((c) => c.car.entryId));
      stagePtr++;
      if (lap < L) {
        caution = 0;
        startCaution(i, lap, `stage ${stagePtr} break`);
      }
    }

    const ord = order();
    const leadTime = ord[0]?.time ?? 0;
    const out = cars.filter((c) => c.status !== 'running').sort((a, b) => (b.outLap ?? 0) - (a.outLap ?? 0) || a.idx - b.idx);
    snapshots.push({
      lap,
      order: [...ord.map((c) => c.idx), ...out.map((c) => c.idx)],
      gaps: [...ord.map((c) => Math.round((c.lapsDown * lapSec + c.time - leadTime) * 100) / 100), ...out.map(() => -1)],
      flag: lap >= L ? 'checkered' : flag,
      pitting,
      out: out.map((c) => c.idx),
    });
    prevLap = lap;
  }

  // ------------------------------------------------------------ classification
  const finalRun = order();
  const out = cars.filter((c) => c.status !== 'running').sort((a, b) => (b.outLap ?? 0) - (a.outLap ?? 0) || a.idx - b.idx);
  let finalOrder = [...finalRun, ...out];

  // Constraints: forced winner and minimum positions (editor / title targets).
  const cons: [string, number][] = Object.entries(input.constraints.minPosition);
  if (input.constraints.forcedWinner) cons.push([input.constraints.forcedWinner, 1]);
  cons.sort((a, b) => a[1] - b[1]);
  const adjusted = new Set<number>();
  for (const [entryId, pos] of cons) {
    const cur = finalOrder.findIndex((c) => c.car.entryId === entryId);
    if (cur < 0 || cur + 1 <= pos || finalOrder[cur].status !== 'running') continue;
    // Do not displace an earlier constraint holding a better position.
    let target = pos - 1;
    while (target < cur && adjusted.has(finalOrder[target].idx) && finalOrder[target].car.entryId !== entryId) target++;
    const [c] = finalOrder.splice(cur, 1);
    finalOrder.splice(target, 0, c);
    adjusted.add(c.idx);
  }
  // Title-target rival demotions: finish no better than the given position (running cars only).
  for (const [entryId, pos] of Object.entries(input.constraints.maxPosition ?? {})) {
    const cur = finalOrder.findIndex((c) => c.car.entryId === entryId);
    if (cur < 0 || cur + 1 >= pos || finalOrder[cur].status !== 'running') continue;
    const target = Math.min(pos - 1, finalRun.length - 1);
    if (target <= cur) continue;
    const [c] = finalOrder.splice(cur, 1);
    finalOrder.splice(target, 0, c);
    adjusted.add(c.idx);
  }
  if (adjusted.size) {
    // Reconcile replay: move adjusted cars progressively into place over the closing checkpoints.
    const M = Math.min(snapshots.length, Math.max(3, Math.round(snapshots.length * 0.1)));
    const finalIdx = finalOrder.map((c) => c.idx);
    for (let j = snapshots.length - M; j < snapshots.length; j++) {
      const s = snapshots[j];
      const frac = (j - (snapshots.length - M) + 1) / M;
      if (j === snapshots.length - 1) {
        const runningCount = finalRun.length;
        s.order = finalIdx;
        s.gaps = finalIdx.map((_, k) => (k < runningCount ? s.gaps[k] ?? -1 : -1));
        continue;
      }
      for (const idx of adjusted) {
        const from = s.order.indexOf(idx);
        const to = finalIdx.indexOf(idx);
        if (from < 0) continue;
        const target = Math.round(from + (to - from) * frac);
        s.order.splice(from, 1);
        s.order.splice(target, 0, idx);
      }
    }
    log(snapshots.length - 1, L, 'info', 'Closing-lap moves settle the finishing order.', [...adjusted].map((k) => field[k].entryId));
  }

  // Laps led and lead changes come from the (reconciled) replay.
  const lapsLed = new Array(n).fill(0);
  let leadChanges = 0;
  let prevLeader = grid[0].idx;
  let pl = 0;
  snapshots.forEach((s, k) => {
    const leader = s.order[0];
    lapsLed[leader] += s.lap - pl;
    if (leader !== prevLeader) {
      leadChanges++;
      log(k, s.lap, 'lead', `Lead change: ${field[leader].driverName} (#${field[leader].number}) takes the lead.`, [field[leader].entryId]);
      prevLeader = leader;
    }
    pl = s.lap;
  });
  events.sort((a, b) => a.cp - b.cp || a.lap - b.lap);
  const winner = finalOrder[0];
  log(snapshots.length - 1, L, 'finish', `Checkered flag: ${winner.car.driverName} wins in the #${winner.car.number}!`, [winner.car.entryId]);

  const results: CarResult[] = finalOrder.map((c, k) => ({
    entryId: c.car.entryId,
    driverId: c.car.driverId,
    number: c.car.number,
    start: c.start,
    finish: k + 1,
    lapsCompleted: c.status === 'running' ? L - c.lapsDown : c.outLap ?? 0,
    lapsLed: lapsLed[c.idx],
    status: c.status,
    outLap: c.outLap,
    bestLap: Number.isFinite(c.bestLap) ? Math.round(c.bestLap * 1000) / 1000 : lapSec * 2,
    stageFinishes: c.stageFinishes,
    incidents: c.incidents,
    pitStops: c.pitStops,
    qualTime: c.qualTime,
  }));
  const eligibleFast = results.filter((r) => r.status === 'running');
  const fastest = eligibleFast.length ? eligibleFast.reduce((b, r) => (r.bestLap < b.bestLap || (r.bestLap === b.bestLap && r.finish < b.finish) ? r : b)) : null;
  const stages: string[][] = input.stageEnds.map((_, si) =>
    cars
      .filter((c) => c.stageFinishes[si] !== null)
      .sort((a, b) => (a.stageFinishes[si] ?? 99) - (b.stageFinishes[si] ?? 99))
      .slice(0, 10)
      .map((c) => c.car.entryId),
  );
  const result: RaceResult = {
    eventId: input.eventId,
    qualifying: grid.map((c) => c.car.entryId),
    pole: grid[0].car.entryId,
    cars: results,
    stages,
    fastestLap: fastest?.entryId ?? null,
    cautions,
    leadChanges,
    totalLaps: L,
    hash: '',
  };
  result.hash = hashString(results.map((r) => `${r.entryId}:${r.finish}:${r.lapsLed}:${r.status}`).join('|')).toString(16);
  return { result, replay: { snapshots, events } };
}

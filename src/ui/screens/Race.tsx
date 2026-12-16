import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  availableSubstitutes,
  buildField,
  CareerState,
  Dataset,
  driverOvr,
  eventById,
  isPlayerOrg,
  profileFor,
  RaceEvent,
  RaceRecord,
  replayFor,
  scheduledDriver,
  SimOutput,
  standings,
  Strategy,
} from '../../engine';
import { MapCar, TrackMap } from '../TrackMap';
import { berArtFor, useNumberArtPref } from '../berArt';
import { DriverLink, NumChip, seriesName, sortBy, Tabs, TeamLink, useSort } from '../common';
import { useStore } from '../store';

const STRATEGY_HELP: Record<keyof Strategy, Record<string, string>> = {
  setup: {
    qualifying: 'Better grid spot, weaker long-run pace.',
    balanced: 'No tradeoff.',
    race: 'Worse qualifying, stronger long-run pace.',
  },
  risk: {
    low: 'Fewer incidents, slower and fewer passes.',
    medium: 'Neutral.',
    high: 'Faster with more passes, but ~45% more incident exposure.',
  },
  pit: {
    conservative: 'Always four tires: safer, loses track position under yellow.',
    standard: 'Mostly four tires, occasional two-tire calls.',
    aggressive: 'Stays out or takes two tires to gain track position; tires fade faster.',
  },
};

export function RaceCenter() {
  const { ds, state, ui, setUi } = useStore();
  const s = state!;
  const events = s.calendar.filter((e) => e.series === ui.series);
  const fallback = events.find((e) => !s.results[e.id]) ?? events[events.length - 1];
  const ev = (ui.eventId && eventById(s, ui.eventId)) || fallback;
  if (!ev) return <p className="muted">No events.</p>;
  const rec = s.results[ev.id];
  return (
    <>
      <div className="page-title">
        <div>
          <h1>{ev.name}</h1>
          <div className="muted small">
            {seriesName(s, ds, ev.series)} · {ev.trackName} · {ev.laps} laps · {ev.trackType} · week {ev.week}, {ev.date} {ev.time}
            {ev.kind === 'points' ? ` · race ${ev.raceIndex} of ${profileFor(s, ds, ev.series).scheduledRaces}` : ` · ${ev.kind === 'duel' ? 'qualifying duel' : 'exhibition (no points)'}`}
          </div>
        </div>
        <label className="field" style={{ minWidth: 240 }}>
          Event
          <select value={ev.id} onChange={(e) => setUi({ eventId: e.target.value, watch: false, series: eventById(s, e.target.value)!.series })}>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {s.results[e.id] ? '✓ ' : ''}
                {e.kind === 'points' ? `R${e.raceIndex} ` : ''}
                {e.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rec ? <Completed key={ev.id} ev={ev} rec={rec} /> : <PreRace key={ev.id} ev={ev} />}
    </>
  );
}

function PreRace({ ev }: { ev: RaceEvent }) {
  const { ds, state, watchEvent, mutate, notify } = useStore();
  const s = state!;
  const fb = useMemo(() => buildField(s, ds, ev), [s, ds, ev, s.updatedAt]);
  const lock = s.overrides.raceWins[ev.id];
  const mine = fb.cars.filter((c) => s.mode === 'gm' && isPlayerOrg(s, c.entry.orgId));
  return (
    <div className="grid cols-2">
      <section className="card">
        <h2>Race day</h2>
        <p className="small">
          {fb.cars.length} cars · {ev.stageEnds.length ? `stages end laps ${ev.stageEnds.join(', ')}` : 'no stages'} · seeded, deterministic outcome (watching or instant sim give the same result).
        </p>
        {lock ? <p className="chip warn">Race-win lock: {s.drivers[lock.driverId]?.name}</p> : null}
        <div className="row">
          <button className="btn primary" onClick={() => watchEvent(ev.id)}>Watch race</button>
        </div>
        <p className="tiny muted">Earlier pending events are simmed first so the calendar stays in order.</p>
        {fb.problems.length ? <ul className="small">{fb.problems.map((p) => <li key={p.entryId + p.message}>{p.message}</li>)}</ul> : null}
      </section>

      {mine.length ? (
        <section className="card">
          <h2>Your cars</h2>
          {mine.map(({ entry: e, driverId, note }) => {
            const opts = [e.driverId, ...e.guests.map((g) => g.driverId), ...availableSubstitutes(s, ev, new Set()).slice(0, 8).map((d) => d.id)].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
            return (
              <div key={e.id} className="stack" style={{ borderBottom: '1px solid var(--border)', paddingBottom: '.6rem', marginBottom: '.6rem' }}>
                <div className="row"><NumChip entry={e} /> <b>{s.drivers[driverId]?.name}</b> {note ? <span className="small muted">({note})</span> : null}</div>
                <label className="field">
                  Driver for this race
                  <select
                    value={e.lineupOverrides[ev.id] ?? scheduledDriver(s, e, ev) ?? ''}
                    onChange={(x) => {
                      const err = mutate((st) => {
                        st.entries[e.id].lineupOverrides[ev.id] = x.target.value;
                      });
                      if (err) notify(err);
                    }}
                  >
                    {opts.map((id) => (
                      <option key={id} value={id}>
                        {s.drivers[id]?.name} (OVR {driverOvr(s.drivers[id], e.series)})
                      </option>
                    ))}
                  </select>
                </label>
                <StrategyForm strategy={e.strategy} onChange={(st) => mutate((x) => { x.entries[e.id].strategy = st; })} />
              </div>
            );
          })}
        </section>
      ) : null}

      <section className="card">
        <h2>Entry list</h2>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>#</th><th>Driver</th><th>Team</th><th className="num">OVR</th></tr></thead>
            <tbody>
              {fb.cars.map(({ entry: e, driverId, note }) => (
                <tr key={e.id}>
                  <td><NumChip entry={e} /></td>
                  <td><DriverLink id={driverId} />{note ? <span className="tiny muted"> · {note}</span> : null}</td>
                  <td><TeamLink orgId={e.orgId} /></td>
                  <td className="num">{driverOvr(s.drivers[driverId], e.series)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function StrategyForm({ strategy, onChange }: { strategy: Strategy; onChange: (s: Strategy) => void }) {
  const opts: { k: keyof Strategy; label: string; values: string[] }[] = [
    { k: 'setup', label: 'Setup', values: ['qualifying', 'balanced', 'race'] },
    { k: 'risk', label: 'Risk', values: ['low', 'medium', 'high'] },
    { k: 'pit', label: 'Pit plan', values: ['conservative', 'standard', 'aggressive'] },
  ];
  return (
    <div className="grid cols-3">
      {opts.map((o) => (
        <label key={o.k} className="field">
          {o.label}
          <select value={strategy[o.k]} onChange={(e) => onChange({ ...strategy, [o.k]: e.target.value } as Strategy)}>
            {o.values.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <span className="tiny muted">{STRATEGY_HELP[o.k][strategy[o.k]]}</span>
        </label>
      ))}
    </div>
  );
}

function Completed({ ev, rec }: { ev: RaceEvent; rec: RaceRecord }) {
  const { state, ui, setUi } = useStore();
  const s = state!;
  const [tab, setTab] = useState<'result' | 'receipt' | 'picture'>('result');
  const replay = useMemo<SimOutput | null>(() => (ui.watch ? replayFor(s, ev.id) : null), [ui.watch, ev.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showResult, setShowResult] = useState(!ui.watch);
  useEffect(() => setShowResult(!ui.watch), [ui.watch]);
  return (
    <>
      {ui.watch && replay ? <Racecast ev={ev} rec={rec} replay={replay} onFinish={() => setShowResult(true)} /> : null}
      {!ui.watch ? (
        <div className="row" style={{ marginBottom: '.7rem' }}>
          <button className="btn primary" onClick={() => setUi({ watch: true })}>Watch racecast</button>
          {rec.influence.length ? <span className="chip warn" title="Editor influence">Editor influenced: {rec.influence.join(' ')}</span> : null}
        </div>
      ) : null}
      {showResult ? (
        <>
          <Tabs label="Race views" value={tab} onChange={setTab} items={[{ id: 'result', label: 'Result' }, { id: 'receipt', label: 'Points receipt' }, { id: 'picture', label: 'Championship picture' }]} />
          {tab === 'result' ? <ResultTable ev={ev} rec={rec} /> : tab === 'receipt' ? <ReceiptView rec={rec} /> : <Picture ev={ev} />}
          {rec.postRace.length ? (
            <section className="card">
              <h2>Post-race report</h2>
              <ul className="small">{rec.postRace.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </section>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function statusText(c: RaceRecord['result']['cars'][number]) {
  if (c.status === 'running') return 'Running';
  return `${c.status === 'crash' ? 'Accident' : 'Mechanical'} (lap ${c.outLap})`;
}

function ResultTable({ ev, rec }: { ev: RaceEvent; rec: RaceRecord }) {
  const { state } = useStore();
  const s = state!;
  type K = 'fin' | 'start' | 'num' | 'driver' | 'led' | 'laps' | 'pts';
  const { Th, key, dir } = useSort<K>('fin');
  const pts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of rec.receipt.items) if (it.ledger === 'driver') m.set(it.competitorId, (m.get(it.competitorId) ?? 0) + it.points);
    return m;
  }, [rec]);
  const rows = sortBy(rec.result.cars, (c) => (key === 'fin' ? c.finish : key === 'start' ? c.start : key === 'num' ? Number(c.number) : key === 'driver' ? s.drivers[c.driverId]?.name ?? '' : key === 'led' ? -c.lapsLed : key === 'laps' ? -c.lapsCompleted : -(pts.get(c.driverId) ?? 0)), dir);
  const r = rec.result;
  return (
    <section className="card">
      <h2>Official result</h2>
      <p className="small">
        Pole: {s.drivers[r.cars.find((c) => c.entryId === r.pole)?.driverId ?? '']?.name ?? '—'} · Cautions {r.cautions} · Lead changes {r.leadChanges} · Fastest lap: {s.drivers[r.cars.find((c) => c.entryId === r.fastestLap)?.driverId ?? '']?.name ?? '—'}
        {r.stages.length ? ` · Stage winners: ${r.stages.map((st) => s.drivers[r.cars.find((c) => c.entryId === st[0])?.driverId ?? '']?.name ?? '—').join(', ')}` : ''}
      </p>
      <div className="tblwrap">
        <table className="tbl">
          <thead>
            <tr>
              <Th k="fin">Fin</Th>
              <Th k="start">St</Th>
              <Th k="num">#</Th>
              <Th k="driver">Driver</Th>
              <th>Team</th>
              <Th k="laps" num>Laps</Th>
              <Th k="led" num>Led</Th>
              <th>Status</th>
              {r.stages.length ? <th>Stages</th> : null}
              {ev.kind !== 'exhibition' ? <Th k="pts" num>Pts</Th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const e = s.entries[c.entryId];
              return (
                <tr key={c.entryId} className={e && isPlayerOrg(s, e.orgId) && s.mode === 'gm' ? 'mine' : undefined}>
                  <td className="num">{c.finish}</td>
                  <td className="num">{c.start}</td>
                  <td><NumChip number={c.number} livery={e?.livery} entry={e} /></td>
                  <td><DriverLink id={c.driverId} /></td>
                  <td className="small">{e ? <TeamLink orgId={e.orgId} /> : '—'}</td>
                  <td className="num">{c.lapsCompleted}</td>
                  <td className="num">{c.lapsLed}</td>
                  <td className="small">{statusText(c)}</td>
                  {r.stages.length ? <td className="small mono">{c.stageFinishes.map((x) => x ?? '–').join(' / ')}</td> : null}
                  {ev.kind !== 'exhibition' ? <td className="num">{pts.get(c.driverId) ?? 0}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ReceiptView({ rec }: { rec: RaceRecord }) {
  const { state } = useStore();
  const s = state!;
  const [ledger, setLedger] = useState<'driver' | 'owner' | 'playoff'>('driver');
  const groups = useMemo(() => {
    const m = new Map<string, typeof rec.receipt.items>();
    for (const it of rec.receipt.items.filter((i) => i.ledger === ledger)) {
      if (!m.has(it.competitorId)) m.set(it.competitorId, []);
      m.get(it.competitorId)!.push(it);
    }
    return [...m.entries()].map(([id, items]) => ({ id, items, total: items.reduce((a, b) => a + b.points, 0) })).sort((a, b) => b.total - a.total);
  }, [rec, ledger]);
  const nameOf = (id: string) => s.drivers[id]?.name ?? (s.entries[id] ? `${s.orgs[s.entries[id].orgId]?.name} #${s.entries[id].number}` : id);
  return (
    <section className="card">
      <h2>Itemized points receipt</h2>
      <Tabs label="Ledger" value={ledger} onChange={setLedger} items={[{ id: 'driver', label: 'Driver' }, { id: 'owner', label: 'Owner' }, { id: 'playoff', label: 'Playoff' }]} />
      {rec.receipt.notes.length ? <ul className="small">{rec.receipt.notes.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
      {groups.length ? (
        <div className="stack">
          {groups.map((g) => (
            <details key={g.id}>
              <summary>
                <span style={{ flex: 1 }}>{nameOf(g.id)}</span>
                <b className="mono">{g.total > 0 ? '+' : ''}{g.total}</b>
              </summary>
              <table className="tbl">
                <tbody>
                  {g.items.map((it, i) => (
                    <tr key={i}>
                      <td className="small">{it.label}</td>
                      <td className="tiny muted mono">{it.ruleId}</td>
                      <td className="num">{it.points > 0 ? '+' : ''}{it.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      ) : (
        <p className="muted">No {ledger} points awarded in this event.</p>
      )}
    </section>
  );
}

const TAG_CHIP: Record<string, string> = { champion: 'good', finalist: 'good', alive: 'good', qualified: 'good', eliminated: 'bad', out: '', regular: '', ineligible: 'warn' };

function Picture({ ev }: { ev: RaceEvent }) {
  const { ds, state } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ev.series);
  const st = standings(p, s.ledgers[ev.series].driver).slice(0, 16);
  return (
    <section className="card">
      <h2>Championship picture (current)</h2>
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><th>Pos</th><th>#</th><th>Driver</th><th className="num">Pts</th><th className="num">W</th><th>Status</th><th className="num">± cut</th></tr></thead>
          <tbody>
            {st.map((r) => (
              <tr key={r.c.id}>
                <td className="num">{r.rank}</td>
                <td>{r.c.number}</td>
                <td>{r.c.name}</td>
                <td className="num">{r.c.points}</td>
                <td className="num">{r.c.wins}</td>
                <td><span className={`chip ${TAG_CHIP[r.tag]}`}>{r.tag}{r.elimRound ? ` R${r.elimRound}` : ''}</span></td>
                <td className="num">{r.gapToCut === null ? '' : r.gapToCut > 0 ? `+${r.gapToCut}` : r.gapToCut}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ racecast

const SPEEDS = [0.5, 1, 2, 4, 8, 16];

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function Racecast({ ev, rec, replay, onFinish }: { ev: RaceEvent; rec: RaceRecord; replay: SimOutput; onFinish: () => void }) {
  const { state, setUi } = useStore();
  const s = state!;
  const snaps = replay.replay.snapshots;
  const last = snaps.length - 1;
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(2);
  const reduce = useMemo(prefersReducedMotion, []);
  const raf = useRef<number | null>(null);
  const lastT = useRef<number | null>(null);
  const verified = replay.result.hash === rec.result.hash;
  const artPref = useNumberArtPref();

  useEffect(() => {
    if (!playing) return;
    const tick = (t: number) => {
      if (lastT.current !== null) {
        const dt = Math.min(0.25, (t - lastT.current) / 1000);
        setPos((p) => {
          const n = Math.min(last, p + dt * speed * 1.2);
          if (n >= last) setPlaying(false);
          return n;
        });
      }
      lastT.current = t;
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      lastT.current = null;
    };
  }, [playing, speed, last]);

  useEffect(() => {
    if (pos >= last) onFinish();
  }, [pos, last, onFinish]);

  const i0 = Math.floor(pos);
  const i1 = Math.min(last, i0 + 1);
  const t = reduce ? 0 : pos - i0;
  const a = snaps[i0];
  const b = snaps[i1];
  const field = rec.input.field;
  const lap = Math.round(a.lap + (b.lap - a.lap) * t);
  const gapA = new Map(a.order.map((fi, k) => [fi, a.gaps[k]]));
  const gapB = new Map(b.order.map((fi, k) => [fi, b.gaps[k]]));
  const phase = reduce ? 0 : pos * 0.85;
  const outSet = new Set(a.out);
  const pitSet = new Set(a.pitting);
  const cars: MapCar[] = a.order
    .filter((fi) => !outSet.has(fi))
    .map((fi) => {
      const g = (gapA.get(fi) ?? 0) * (1 - t) + (gapB.get(fi) ?? gapA.get(fi) ?? 0) * t;
      const car = field[fi];
      const e = s.entries[car.entryId];
      return {
        key: car.entryId,
        frac: phase - g / ev.lapSec,
        number: car.number,
        fill: e?.livery.primary ?? '#888',
        text: e?.livery.numberFill ?? '#fff',
        stroke: e?.livery.numberStroke ?? '#000',
        highlight: !!e && s.mode === 'gm' && isPlayerOrg(s, e.orgId),
        pitting: pitSet.has(fi),
        ber: artPref === 'ber' && e && e.number === car.number ? berArtFor(e) : null,
      };
    });

  const log = replay.replay.events.filter((x) => x.cp <= i0);
  const cautions = log.filter((x) => x.type === 'caution').length;
  const stageNo = ev.stageEnds.filter((x) => lap > x).length + 1;
  const done = pos >= last;

  const skip = () => {
    const nxt = replay.replay.events.find((x) => x.cp > i0 && (x.type === 'caution' || x.type === 'stage' || x.type === 'finish'));
    setPos(nxt ? Math.min(last, nxt.cp) : last);
  };

  return (
    <section className="racecast" aria-label="Racecast">
      <div className="stack">
        <div className="mapcard">
          <div className="hud">
            <span>Lap {Math.min(lap, ev.laps)}/{ev.laps}</span>
            <span className={`flag ${done ? 'checkered' : a.flag === 'yellow' ? 'yellow' : 'green'}`}>{done ? 'CHECKERED' : a.flag === 'yellow' ? 'CAUTION' : 'GREEN'}</span>
            {ev.stageEnds.length ? <span>Stage {Math.min(stageNo, ev.stageEnds.length + 1)}</span> : null}
            <span className="small">Cautions {cautions}</span>
            {verified ? <span className="chip good" title="Replay regenerated from the stored seed matches the committed result">replay verified</span> : <span className="chip bad">replay mismatch</span>}
          </div>
          <TrackMap shape={ev.shape} cars={cars} flag={done ? 'checkered' : a.flag} label={`${ev.trackName} map, lap ${lap}, leader #${field[a.order[0]]?.number}`} />
          <div className="controls">
            <button className="btn small" onClick={() => setPlaying((p) => !p)} disabled={done} aria-pressed={!playing}>
              {playing ? 'Pause' : 'Play'}
            </button>
            <label className="small row" style={{ gap: '.3rem' }}>
              Speed
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
              </select>
            </label>
            <button className="btn small" onClick={skip} disabled={done}>Skip to next caution/stage</button>
            <button className="btn small" onClick={() => { setPos(last); setPlaying(false); }} disabled={done}>Jump to result</button>
            <button className="btn small ghost" onClick={() => setUi({ watch: false })}>Close racecast</button>
          </div>
          <input type="range" min={0} max={last} step={1} value={i0} aria-label="Race progress" onChange={(e) => { setPos(Number(e.target.value)); }} style={{ width: '100%' }} />
        </div>
        <div className="card">
          <h3>Race log</h3>
          <ul className="log" style={{ listStyle: 'none', padding: 0, margin: 0 }} aria-live="polite">
            {[...log].reverse().slice(0, 60).map((x, k) => (
              <li key={k}>
                <span className="lap mono">L{x.lap}</span>
                {x.type === 'caution' ? '🟨 ' : x.type === 'dnf' ? '✖ ' : x.type === 'lead' ? '▲ ' : x.type === 'stage' ? '🏁 ' : ''}
                {x.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <Tower snap={a} rec={rec} ev={ev} state={s} />
    </section>
  );
}

function Tower({ snap, rec, ev, state: s }: { snap: SimOutput['replay']['snapshots'][number]; rec: RaceRecord; ev: RaceEvent; state: CareerState }) {
  type K = 'pos' | 'num' | 'driver' | 'gap';
  const { Th, key, dir } = useSort<K>('pos');
  const field = rec.input.field;
  const outSet = new Set(snap.out);
  const rows = snap.order.map((fi, k) => ({ fi, pos: k + 1, gap: snap.gaps[k], out: outSet.has(fi), pit: snap.pitting.includes(fi) }));
  const sorted = sortBy(rows, (r) => (key === 'pos' ? r.pos : key === 'num' ? Number(field[r.fi].number) : key === 'driver' ? field[r.fi].driverName : r.gap), dir);
  const fmtGap = (g: number, p: number) => {
    if (p === 1) return 'Leader';
    if (g >= ev.lapSec) return `-${Math.floor(g / ev.lapSec)} L`;
    return `+${g.toFixed(3)}`;
  };
  return (
    <div className="tower">
      <div className="towerscroll">
        <table>
          <thead>
            <tr>
              <Th k="pos">Pos</Th>
              <Th k="num">#</Th>
              <Th k="driver">Driver</Th>
              <th className="hide-sm">Team</th>
              <Th k="gap">Gap</Th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const car = field[r.fi];
              const e = s.entries[car.entryId];
              return (
                <tr key={car.entryId} className={e && s.mode === 'gm' && isPlayerOrg(s, e.orgId) ? 'mine' : undefined} style={r.out ? { opacity: 0.45 } : undefined}>
                  <td className="pos">{r.pos}</td>
                  <td><NumChip number={car.number} livery={e?.livery} entry={e} /></td>
                  <td>{car.driverName}{car.fictional ? <span className="tiny" title="fictional"> *</span> : ''}</td>
                  <td className="hide-sm small">{car.orgName}</td>
                  <td className="mono small">{r.out ? 'OUT' : r.pit ? 'PIT' : fmtGap(r.gap, r.pos)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function useDsState(): [CareerState, Dataset] {
  const { state, ds } = useStore();
  return [state!, ds];
}

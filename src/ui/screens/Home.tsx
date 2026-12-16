import React, { useMemo, useState } from 'react';
import {
  advanceOffseason,
  approveEvent,
  CareerState,
  Competitor,
  Dataset,
  playoffTable,
  profileFor,
  racesRun,
  seasonTable,
  canEnterOffseason,
  decisionsNeeded,
  defaultPlayoffTarget,
  driverOvr,
  enterOffseason,
  eventById,
  finaleTarget,
  nextEvent,
  OFFSEASON_LABEL,
  OFFSEASON_STEPS,
  openings,
  playoffTargets,
  runFreeAgencyRound,
  SERIES,
  SeriesId,
  SimTarget,
} from '../../engine';
import { DriverLink, money, NumChip, SERIES_SHORT, seriesName } from '../common';
import { useStore } from '../store';

export function Home() {
  const { state } = useStore();
  const s = state!;
  return s.phase === 'offseason' ? <OffseasonPanel /> : <SeasonHome />;
}

function SeasonHome() {
  const { ds, state, runWeek, runSim, watchEvent, go, mutate, atomic, notify, setUi } = useStore();
  const s = state!;
  const next = nextEvent(s);
  const targets = useMemo(() => playoffTargets(s, ds), [s, ds, s.calendar.length, Object.keys(s.results).length]);
  const def = defaultPlayoffTarget(s, ds);
  const [targetId, setTargetId] = useState<string>('');
  const [finSeries, setFinSeries] = useState<SeriesId>('CUP');
  const chosen: SimTarget | null = targets.find((t) => t.eventId === targetId) ?? def;
  const decisions = next ? decisionsNeeded(s, ds, next) : [];
  const off = canEnterOffseason(s);
  const done = Object.keys(s.results).length;

  const simNextRace = () => {
    if (!next) return;
    const idx = s.calendar.findIndex((e) => e.id === next.id);
    const after = s.calendar.slice(idx + 1).find((e) => !s.results[e.id]);
    runSim({ label: `Sim ${next.name}`, eventId: after?.id ?? null, series: next.series });
  };

  const toOffseason = async () => {
    if (!off.ok) await runSim({ label: 'Sim to the end of the season', eventId: null, series: null });
    const err = mutate((x) => {
      if (canEnterOffseason(x).ok) enterOffseason(x);
      else throw new Error(canEnterOffseason(x).reason);
    });
    if (err) notify(err);
  };

  const recent = Object.values(s.results)
    .map((r) => ({ r, ev: eventById(s, r.eventId)! }))
    .filter((x) => x.ev)
    .sort((a, b) => s.calendar.indexOf(b.ev) - s.calendar.indexOf(a.ev))
    .slice(0, 8);

  const retiring = Object.values(s.drivers)
    .filter((d) => !d.retired && d.age + 1 >= d.retirementAge && Object.values(s.entries).some((e) => e.active && e.driverId === d.id))
    .sort((a, b) => driverOvr(b) - driverOvr(a))
    .slice(0, 8);

  const thisWeek = s.calendar.filter((e) => e.week === s.week);
  return (
    <>
      <div className="page-title">
        <div>
          <h1>{s.year} Season</h1>
          <div className="muted small">
            Week {Math.min(s.week, 40)} of 40 · {done}/{s.calendar.length} events complete · Simulated calendar (era template)
          </div>
        </div>
        <span className="chip sim">Simulated calendar</span>
      </div>

      {decisions.length && next ? (
        <section className="card" style={{ borderColor: 'var(--warn)' }} aria-live="polite">
          <h2>Decision needed · {next.name}</h2>
          <ul>{decisions.map((d) => <li key={d}>{d}</li>)}</ul>
          <div className="row">
            <button className="btn primary" onClick={() => mutate((x) => approveEvent(x, next.id))}>Approve lineup and strategy</button>
            <button className="btn" onClick={() => go('contracts')}>Review lineups</button>
          </div>
        </section>
      ) : null}

      <div className="grid cols-2">
        <section className="card">
          <h2>Time controls</h2>
          {next ? (
            <p className="small">
              Next: <b>{next.name}</b> ({seriesName(s, ds, next.series)}) · week {next.week}, {next.date} {next.kind !== 'points' ? <span className="chip">{next.kind}</span> : <span className="chip">race {next.raceIndex}</span>}
            </p>
          ) : (
            <p className="small">All events are complete.</p>
          )}
          <div className="timebtns">
            <button className="btn primary" onClick={runWeek} disabled={!next && s.week > 40}>Next week</button>
            <button className="btn" onClick={simNextRace} disabled={!next}>Sim race</button>
            <button className="btn" onClick={() => next && watchEvent(next.id)} disabled={!next}>Watch race</button>
          </div>
          <div className="simrow">
            <label className="field">
              <span>Sim to playoffs <span className="tiny muted">(stops before the opener)</span></span>
              <select value={chosen?.eventId ?? ''} onChange={(e) => setTargetId(e.target.value)}>
                {targets.map((t) => (
                  <option key={t.eventId ?? 'x'} value={t.eventId ?? ''}>
                    {t.eventId === def?.eventId ? '★ ' : ''}
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" disabled={!chosen} onClick={() => chosen && runSim(chosen)}>Go</button>
            <label className="field">
              <span>Sim to finale <span className="tiny muted">(stops before it)</span></span>
              <select value={finSeries} onChange={(e) => setFinSeries(e.target.value as SeriesId)}>
                {SERIES.map((x) => <option key={x} value={x}>{seriesName(s, ds, x)}</option>)}
              </select>
            </label>
            <button
              className="btn"
              onClick={() => {
                const t = finaleTarget(s, ds, finSeries);
                if (t) runSim(t);
                else notify('That finale is already complete.');
              }}
            >
              Go
            </button>
          </div>
          <div className="row" style={{ marginTop: '.5rem' }}>
            <button className="btn" onClick={toOffseason}>{off.ok ? 'Enter offseason' : 'Sim to offseason'}</button>
          </div>
          <p className="tiny muted">Batch sims checkpoint first and can be cancelled; completed races are never re-run.</p>
        </section>

        <section className="card">
          <h2>This week</h2>
          {thisWeek.length ? (
            <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
              {thisWeek.map((ev) => {
                const rec = s.results[ev.id];
                const win = rec?.result.cars[0];
                return (
                  <li key={ev.id} className={`tile s-${ev.series}${rec ? ' done' : ''}`}>
                    <div className="row between">
                      <b>{ev.name}</b>
                      <span className="tiny muted">{SERIES_SHORT[ev.series]} · {ev.date}</span>
                    </div>
                    <div className="row">
                      {win ? (
                        <span className="small">Winner: <DriverLink id={win.driverId} short /> #{win.number}</span>
                      ) : (
                        <span className="small muted">{ev.trackName} · {ev.laps} laps</span>
                      )}
                      <span style={{ flex: 1 }} />
                      <button className="btn small" onClick={() => (rec ? go('race', { eventId: ev.id, series: ev.series }) : watchEvent(ev.id))}>{rec ? 'Result' : 'Watch'}</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No events this week.</p>
          )}
        </section>

        <section className="card">
          <h2>Leaders</h2>
          <ul className="leaders">
            {SERIES.map((x) => {
              const lead = titleLeader(s, ds, x);
              const c = lead?.c;
              const e = c ? Object.values(s.entries).find((en) => en.series === x && en.number === c.number && en.active) : undefined;
              return (
                <li key={x}>
                  <button onClick={() => { setUi({ series: x }); go('standings', { series: x }); }}>
                    <span className={`chip s-${x}`}>{SERIES_SHORT[x]}</span>
                    {c ? <NumChip number={c.number} entry={e} /> : null}
                    <span className="ld-name">{c ? c.name : '—'}<span className="tiny muted">{lead?.note}</span></span>
                    <span className="ld-pts"><b>{c?.points ?? 0}</b><span className="tiny muted"> pts · {c?.wins ?? 0} W</span></span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card">
          <h2>Recent results</h2>
          {recent.length ? (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} className="stack">
              {recent.map(({ r, ev }) => {
                const w = r.result.cars[0];
                const e = s.entries[w.entryId];
                return (
                  <li key={ev.id} className="row">
                    <span className="chip">{SERIES_SHORT[ev.series]}</span>
                    <a href="#" onClick={(x) => { x.preventDefault(); go('race', { eventId: ev.id, series: ev.series }); }}>{ev.name}</a>
                    <span className="small">— <NumChip number={w.number} livery={e?.livery} series={ev.series} entry={e} /> {s.drivers[w.driverId]?.name}</span>
                    {r.influence.length ? <span className="chip warn" title={r.influence.join(' ')}>edited</span> : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No races yet. Use the time controls to start the season.</p>
          )}
        </section>

        {s.mode === 'gm' && s.playerOrgId ? <GMSummary /> : null}

        <section className="card">
          <h2>Likely retirements</h2>
          {retiring.length ? (
            <ul className="small">
              {retiring.map((d) => (
                <li key={d.id}>
                  <DriverLink id={d.id} /> — age {d.age}, retires at {d.retirementAge} <span className="muted">({d.basis.retirement})</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No active driver reaches retirement age this offseason.</p>
          )}
        </section>
      </div>
      <p className="tiny muted" style={{ marginTop: '1rem' }}>
        Atomic commands: every action either fully commits or leaves the career unchanged. {s.mode === 'gm' ? '' : 'Watch mode: all organizations are AI-run.'}
        <button className="btn small ghost" onClick={() => atomic(() => {}, { checkpoint: 'Manual checkpoint' }).then(() => notify('Checkpoint saved.'))}>Save checkpoint</button>
      </p>
    </>
  );
}

/** The driver at the top of the title race, with a note on where the season stands. */
function titleLeader(s: CareerState, ds: Dataset, x: SeriesId): { c: Competitor; note: string } | null {
  const p = profileFor(s, ds, x);
  const l = s.ledgers[x].driver;
  const post = l.post;
  if (post.status === 'complete' && post.champion) return { c: l.comps[post.champion], note: 'Champion' };
  if (post.status === 'playoffs') {
    const t = playoffTable(p, l);
    const c = t.rows[0]?.c;
    return c ? { c, note: t.round ? t.round.name : p.format === 'elimination' ? 'Playoffs' : 'Chase' } : null;
  }
  const c = seasonTable(p, l)[0]?.c;
  if (!c) return null;
  const left = p.format === 'cumulative' ? 0 : Math.max(0, p.regularSeasonRaces - racesRun(l));
  return { c, note: p.format === 'cumulative' ? 'Season points' : `Regular season · ${left} to the cut` };
}

function GMSummary() {
  const { state, go } = useStore();
  const s = state!;
  const org = s.orgs[s.playerOrgId!];
  const unread = s.inbox.filter((m) => !m.read).length;
  return (
    <section className="card">
      <h2>{org.name}</h2>
      <div className="grid cols-3">
        <div className="kpi"><span className="small muted">Cash</span><b>{money(org.cash)}</b></div>
        <div className="kpi"><span className="small muted">Season budget</span><b>{money(org.seasonBudget)}</b></div>
        <div className="kpi"><span className="small muted">Inbox</span><b>{unread} new</b></div>
      </div>
      <div className="row" style={{ marginTop: '.6rem' }}>
        <button className="btn small" onClick={() => go('office')}>Office</button>
        <button className="btn small" onClick={() => go('sponsors')}>Sponsors ({s.gm.sponsorOffers.length} offers)</button>
        <button className="btn small" onClick={() => go('rd')}>R&D</button>
      </div>
    </section>
  );
}

function OffseasonPanel() {
  const { ds, state, atomic, notify, go, mutate } = useStore();
  const s = state!;
  const o = s.offseason!;
  const run = async () => {
    const label = OFFSEASON_LABEL[o.step];
    const err = await atomic((d) => { advanceOffseason(d, ds); }, { checkpoint: `Before offseason: ${label}` });
    if (err) notify(err);
    else notify(o.step === 'confirm' ? `Welcome to ${s.year + 1}.` : `${label} complete.`);
  };
  const faRound = () => {
    const err = mutate((x) => runFreeAgencyRound(x, ds));
    if (err) notify(err);
  };
  const open = openings(s);
  return (
    <>
      <div className="page-title">
        <div>
          <h1>{s.year} Offseason</h1>
          <div className="muted small">Steps run once each, in order. Saves resume at the current step.</div>
        </div>
      </div>
      <div className="grid cols-2">
        <section className="card">
          <h2>Pipeline</h2>
          <ol style={{ listStyle: 'none', padding: 0 }} className="stack">
            {OFFSEASON_STEPS.map((st) => (
              <li key={st} className="row">
                <span className={`chip ${o.done[st] ? 'good' : st === o.step ? 'warn' : ''}`}>{o.done[st] ? 'done' : st === o.step ? 'current' : 'queued'}</span>
                <span style={{ fontWeight: st === o.step ? 800 : 500 }}>{OFFSEASON_LABEL[st]}</span>
              </li>
            ))}
          </ol>
          <div className="row">
            <button className="btn primary" onClick={run}>{o.step === 'confirm' ? `Confirm and start ${s.year + 1}` : `Run: ${OFFSEASON_LABEL[o.step]}`}</button>
            {o.step === 'free_agency' && !o.done.free_agency ? (
              <button className="btn" onClick={faRound} disabled={!open.length}>Run one market round ({open.length} open seats)</button>
            ) : null}
          </div>
          <p className="small muted">
            {o.step === 'contracts' && 'Before running: extend or release your drivers on the Contracts screen. Transfers are open in the Editor.'}
            {o.step === 'free_agency' && 'Make offers on the Contracts screen; AI teams bid for the same drivers each round. Running the step finishes the market and fills every seat.'}
            {o.step === 'plan_next' && 'Sponsors renew by confidence; numbers and lineups are validated.'}
            {o.step === 'confirm' && 'Starts the new running year with the same era rules and visuals.'}
          </p>
          <div className="row">
            {s.mode === 'gm' ? <button className="btn small" onClick={() => go('contracts')}>Contracts & free agency</button> : null}
            <button className="btn small" onClick={() => go('editor')}>Editor (transfers)</button>
          </div>
        </section>
        <section className="card">
          <h2>Offseason log</h2>
          {o.log.length ? (
            <ul className="small log" style={{ maxHeight: 420 }}>
              {[...o.log].reverse().map((l, i) => <li key={i}>{l}</li>)}
            </ul>
          ) : (
            <p className="muted">Nothing yet.</p>
          )}
        </section>
        {o.moves?.length ? (
          <section className="card">
            <h2>Driver moves</h2>
            <ul className="plain small">
              {o.moves.map((m) => {
                const a = s.entries[m.fromEntryId];
                const b = s.entries[m.toEntryId];
                return (
                  <li key={m.driverId}>
                    <span className={`chip ${m.kind === 'transfer' ? 'warn' : 'good'}`}>{m.kind === 'transfer' ? 'Transfer' : m.kind === 'promotion' ? 'Promotion' : 'Step up'}</span>
                    <DriverLink id={m.driverId} />
                    <span className="muted">
                      {SERIES_SHORT[a.series]} {s.orgs[a.orgId]?.name} #{a.number} → {SERIES_SHORT[b.series]} {s.orgs[b.orgId]?.name} #{b.number}
                      {m.fee ? ` · buyout ${money(m.fee)}` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {s.history.length && s.history[s.history.length - 1].year === s.year ? (
          <section className="card">
            <h2>{s.year} champions</h2>
            <ul className="small">
              {SERIES.map((x) => {
                const h = s.history[s.history.length - 1];
                return <li key={x}><b>{h.seriesNames[x]}</b>: {h.champions[x].driver?.name ?? '—'} (driver) · {h.champions[x].owner?.name ?? '—'} (owner)</li>;
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

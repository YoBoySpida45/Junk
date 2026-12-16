import { BER_COUNT, BER_LICENSE_URL } from '../berArt';
import React, { useMemo, useState } from 'react';
import { CALENDAR_FIXTURE, ERAS, SERIES, validateDataset } from '../../engine';
import { DriverLink, SERIES_SHORT, seriesName, Tabs } from '../common';
import { useStore } from '../store';

export function HistoryScreen() {
  const [tab, setTab] = useState<'seasons' | 'winners' | 'archive' | 'data'>('seasons');
  return (
    <>
      <div className="page-title"><h1>History</h1></div>
      <Tabs label="History view" value={tab} onChange={setTab} items={[{ id: 'seasons', label: 'Champions' }, { id: 'winners', label: 'Race winners' }, { id: 'archive', label: 'CSV archive' }, { id: 'data', label: 'Data details' }]} />
      {tab === 'seasons' ? <Seasons /> : tab === 'winners' ? <Winners /> : tab === 'archive' ? <Archive /> : <DataDetails />}
    </>
  );
}

function Seasons() {
  const { state } = useStore();
  const s = state!;
  if (!s.history.length) return <p className="muted">Completed seasons appear here after the offseason closes them.</p>;
  return (
    <div className="grid cols-2">
      {[...s.history].reverse().map((h) => (
        <section key={h.year} className="card">
          <h2>{h.year}</h2>
          <ul className="small">
            {SERIES.map((x) => (
              <li key={x}>
                <b>{h.seriesNames[x]}</b>: {h.champions[x].driver ? `${h.champions[x].driver!.name} (#${h.champions[x].driver!.number}, ${h.champions[x].driver!.wins} wins)` : '—'} · owner {h.champions[x].owner?.name ?? '—'}
              </li>
            ))}
          </ul>
          {h.notes.length ? <ul className="tiny muted">{h.notes.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
          <details>
            <summary>Final standings (top 10 per series)</summary>
            {SERIES.map((x) => (
              <div key={x}>
                <h3>{h.seriesNames[x]}</h3>
                <ol className="small">{h.standings[x].driver.slice(0, 10).map((r) => <li key={r.id}>{r.name} #{r.number} — {r.points} pts, {r.wins} W</li>)}</ol>
              </div>
            ))}
          </details>
        </section>
      ))}
    </div>
  );
}

function Winners() {
  const { state, ui, setUi, go } = useStore();
  const s = state!;
  const years = [s.year, ...[...s.history].reverse().map((h) => h.year)].filter((y, i, a) => a.indexOf(y) === i);
  const [year, setYear] = useState(s.year);
  const list = useMemo(() => {
    if (year === s.year)
      return s.calendar
        .filter((e) => s.results[e.id])
        .map((e) => {
          const w = s.results[e.id].result.cars[0];
          return { eventId: e.id, series: e.series, raceIndex: e.raceIndex, kind: e.kind, name: e.name, track: e.trackName, winnerId: w.driverId, winnerName: s.drivers[w.driverId]?.name ?? '', number: w.number, influenced: s.results[e.id].influence.length > 0 };
        });
    return s.history.find((h) => h.year === year)?.winners ?? [];
  }, [s, year]);
  return (
    <section className="card">
      <div className="row between">
        <h2>Race winners</h2>
        <label className="field">
          Year
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        </label>
      </div>
      <Tabs label="Series" value={ui.series} onChange={(x) => setUi({ series: x })} items={SERIES.map((x) => ({ id: x, label: SERIES_SHORT[x] }))} />
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><th>Race</th><th>Event</th><th>Track</th><th>Winner</th><th>#</th><th /></tr></thead>
          <tbody>
            {list.filter((w) => w.series === ui.series).map((w) => (
              <tr key={w.eventId} className={year === s.year ? 'clickable' : undefined} onClick={() => year === s.year && go('race', { eventId: w.eventId, series: w.series })}>
                <td>{w.kind === 'points' ? w.raceIndex : w.kind}</td>
                <td>{w.name}</td>
                <td className="small">{w.track}</td>
                <td><DriverLink id={w.winnerId} /></td>
                <td>{w.number}</td>
                <td>{w.influenced ? <span className="chip warn" title="Result shaped by an editor race-win lock or title target">editor</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Archive() {
  const { ds, ui, setUi } = useStore();
  const [season, setSeason] = useState<number>(2026);
  const rows = ds.drivers.filter((r) => r.season === season && r.series === ui.series).sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  const v = (x: number | null) => (x === null ? <span className="muted">unavailable</span> : x);
  return (
    <section className="card">
      <div className="row between">
        <h2>Historical archive (CSV)</h2>
        <label className="field">
          Season
          <select value={season} onChange={(e) => setSeason(Number(e.target.value))}>{ERAS.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        </label>
      </div>
      <Tabs label="Series" value={ui.series} onChange={(x) => setUi({ series: x })} items={SERIES.map((x) => ({ id: x, label: SERIES_SHORT[x] }))} />
      <p className="tiny muted">Reference stats from the supplied dataset. Blank source fields are shown as unavailable, never as zero.</p>
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><th className="num">Rank</th><th>Driver</th><th>#</th><th>Team</th><th className="num">Starts</th><th className="num">Pts</th><th className="num">W</th><th className="num">T5</th><th className="num">T10</th><th className="num">Poles</th><th className="num">Led</th><th className="num">OVR</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="num">{v(r.rank)}</td><td>{r.name}</td><td>{r.carNumber}</td><td className="small">{r.team}</td>
                <td className="num">{v(r.starts)}</td><td className="num">{v(r.officialPoints)}</td><td className="num">{v(r.wins)}</td><td className="num">{v(r.top5)}</td><td className="num">{v(r.top10)}</td><td className="num">{v(r.poles)}</td><td className="num">{v(r.lapsLed)}</td><td className="num">{v(r.overall)}</td>
                <td className="small">{r.rosterStatus ?? '—'}{r.pointsEligible === false ? ' · not points eligible' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DataDetails() {
  const { ds, state } = useStore();
  const s = state!;
  const report = useMemo(() => validateDataset(ds), [ds]);
  const incomplete = useMemo(
    () =>
      ds.drivers
        .filter((r) => r.season === s.rulesEra)
        .map((r) => ({ r, missing: (['starts', 'rank', 'officialPoints', 'age', 'avgFinish', 'lapsLed'] as const).filter((k) => r[k] === null) }))
        .filter((x) => x.missing.length),
    [ds, s.rulesEra],
  );
  const fictional = Object.values(s.drivers).filter((d) => d.fictional && !d.retired).length;
  return (
    <>
      <section className="card">
        <h2>Dataset</h2>
        <p className="small">{ds.rowCount} rows · {report.combos.length} season/series combinations · {report.problems.length ? `${report.problems.length} problems` : 'all validated'}{ds.unknownRecordTypes.length ? ` · unknown record types: ${ds.unknownRecordTypes.join(', ')}` : ''}</p>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Season</th><th>Series</th><th className="num">Drivers</th><th className="num">Entries</th><th className="num">Fill entries</th><th className="num">Finish rows</th></tr></thead>
            <tbody>{report.combos.map((c) => <tr key={`${c.season}${c.series}`}><td>{c.season}</td><td>{c.seriesName}</td><td className="num">{c.drivers}</td><td className="num">{c.entries}</td><td className="num">{c.fills}</td><td className="num">{c.finishRows}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <h2>Calendar source</h2>
        <p className="small"><span className="chip sim">{CALENDAR_FIXTURE.label}</span> {CALENDAR_FIXTURE.source}</p>
      </section>
      <section className="card">
        <h2>Season sources ({s.rulesEra})</h2>
        <ul className="small">
          {SERIES.map((x) => {
            const row = ds.seasons.find((r) => r.season === s.rulesEra && r.series === x)!;
            return (
              <li key={x}>
                <b>{seriesName(s, ds, x)}</b>: {row.scheduledRaces} races, grid target {row.gridTarget}{row.gridTargetBasis ? ` (${row.gridTargetBasis})` : ''}.{' '}
                {row.sourceUrl ? <a href={row.sourceUrl} target="_blank" rel="noreferrer noopener">source ↗</a> : <span className="muted">source unavailable</span>}
                {row.secondaryUrl ? <> · <a href={row.secondaryUrl} target="_blank" rel="noreferrer noopener">secondary ↗</a></> : null}
              </li>
            );
          })}
        </ul>
      </section>
      <section className="card">
        <h2>Method notes</h2>
        <ul className="small">
          {ds.methods.map((m) => (
            <li key={m.ruleId}><b className="mono">{m.ruleId}</b>: {m.details} {m.sourceUrl ? <a href={m.sourceUrl} target="_blank" rel="noreferrer noopener">↗</a> : null}</li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2>Generated and seeded content</h2>
        <ul className="small">
          <li>{fictional} active fictional drivers (AUTO_GENERATE / FILL_ENTRY seats, prospects). Each is labeled in rosters.</li>
          <li>Sponsors are fictional companies. Team budgets, cash, equipment and operations levels are seeded simulation settings.</li>
          <li>Paint schemes are generated colors.</li>
        </ul>
      </section>
      <section className="card">
        <h2>Number art credits</h2>
        <p className="small">
          Car numbers for {BER_COUNT} CSV-linked kits are by{' '}
          <a href="https://bigevilracing.com/" target="_blank" rel="noreferrer noopener">BIG EVIL Racing + Designs</a> (Chad Mikosz and contributors), licensed under{' '}
          <a href={BER_LICENSE_URL} target="_blank" rel="noreferrer noopener">Creative Commons Attribution-NonCommercial-NoDerivs 3.0</a>. Each kit&apos;s number layers are shown as drawn; the kit&apos;s preview background and watermark layers are not shown. This simulator is free and non-commercial.
        </p>
        <p className="small muted">Cars without a matching kit, or renumbered in the editor, use the simulator&apos;s original number styles (Rosters → Numbers can switch every car to them).</p>
      </section>
      <section className="card">
        <h2>Incomplete records ({s.rulesEra})</h2>
        <p className="tiny muted">Fields blank in the source are shown as unavailable.</p>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Driver</th><th>Series</th><th>Unavailable fields</th></tr></thead>
            <tbody>{incomplete.slice(0, 200).map((x, i) => <tr key={i}><td>{x.r.name}</td><td>{SERIES_SHORT[x.r.series]}</td><td className="small">{x.missing.join(', ')}</td></tr>)}</tbody>
          </table>
        </div>
        {!incomplete.length ? <p className="muted">No incomplete core fields.</p> : null}
      </section>
    </>
  );
}

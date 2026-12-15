import React, { useEffect, useMemo, useState } from 'react';
import { createCareer, Era, ERAS, formatLabel, importSave, Mode, orgIdFor, ruleProfile, SERIES, SeriesId, validateDataset } from '../../engine';
import { deleteSave, listSaves, loadSave, putSave } from '../../storage/idb';
import type { SaveMeta } from '../../engine/save';
import { ConfirmButton, SERIES_SHORT, Tabs } from '../common';
import { useStore } from '../store';

const ERA_BLURB: Record<Era, string> = {
  2026: 'Chase returns: 16 / 12 / 10 seeded fields, stage racing.',
  2019: 'Stage racing with elimination playoffs and playoff points.',
  2016: 'Elimination Chase, Championship 4 — no stages yet.',
  2012: 'Ten-race Cup Chase with two wild cards.',
  2008: 'Ten-race Cup Chase with a 5000-point reset.',
};

export function Start() {
  const { ds, load, notify } = useStore();
  const [era, setEra] = useState<Era>(2026);
  const [mode, setMode] = useState<Mode>('watch');
  const [org, setOrg] = useState<string | null>(null);
  const [filter, setFilter] = useState<SeriesId | 'ALL'>('ALL');
  const [name, setName] = useState('');
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [saves, setSaves] = useState<SaveMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const report = useMemo(() => validateDataset(ds), [ds]);

  useEffect(() => {
    listSaves().then(setSaves).catch(() => setSaves([]));
  }, []);

  const orgs = useMemo(() => {
    const m = new Map<string, { id: string; name: string; entries: { series: SeriesId; number: string; driver: string }[] }>();
    for (const e of ds.entries.filter((x) => x.season === era)) {
      const id = orgIdFor(e.team);
      if (!m.has(id)) m.set(id, { id, name: e.team, entries: [] });
      const drv = ds.drivers.find((d) => d.season === era && d.series === e.series && d.team === e.team && d.carNumber === e.carNumber);
      m.get(id)!.entries.push({ series: e.series, number: e.carNumber, driver: drv?.name ?? e.rotation[0]?.name ?? 'Open seat' });
    }
    return [...m.values()].filter((o) => filter === 'ALL' || o.entries.some((e) => e.series === filter)).sort((a, b) => b.entries.length - a.entries.length || a.name.localeCompare(b.name));
  }, [ds, era, filter]);

  const start = async () => {
    if (mode === 'gm' && !org) {
      notify('Choose an organization to manage.');
      return;
    }
    setBusy(true);
    await new Promise((r) => setTimeout(r, 0));
    let s;
    try {
      s = createCareer(ds, { era, mode, seed, name: name.trim() || `${era} ${mode === 'gm' ? 'GM' : 'Watch'} career`, playerOrgId: mode === 'gm' ? org : null });
    } catch (e) {
      setBusy(false);
      notify(`Could not build the career: ${(e as Error).message}`);
      return;
    }
    // Open the career first; saving runs after and can never hold up the start.
    load(s);
    putSave(s, 'manual').catch((e) => console.warn('initial save failed', e));
  };

  const importFile = async (f: File) => {
    try {
      const s = importSave(await f.text());
      load(s);
      putSave(s, 'manual').catch((e) => console.warn('save failed', e));
    } catch (e) {
      notify(`Import failed: ${(e as Error).message}`);
    }
  };

  return (
    <main className="main" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <div className="hero">
        <h1>Stock Car Season Simulator</h1>
        <p style={{ margin: 0 }}>Four series, one career. Pick a starting year, then watch as commissioner or run a team as general manager.</p>
      </div>

      {saves.length ? (
        <section className="card">
          <h2>Continue</h2>
          <div className="tblwrap">
            <table className="tbl">
              <thead>
                <tr><th>Career</th><th>Year</th><th>Mode</th><th>Phase</th><th>Saved</th><th /></tr>
              </thead>
              <tbody>
                {saves.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name}</td>
                    <td>{m.year} <span className="muted small">({m.startEra} start)</span></td>
                    <td>{m.mode === 'gm' ? `GM · ${m.playerOrg}` : 'Watch'}</td>
                    <td>{m.phase === 'season' ? `Week ${m.week}` : m.phase.replace('offseason:', 'Offseason · ').replace('_', ' ')}</td>
                    <td className="small">{new Date(m.updatedAt).toLocaleString()}</td>
                    <td className="row">
                      <button className="btn small primary" onClick={async () => { const s = await loadSave(m.id); if (s) load(s); }}>Resume</button>
                      <ConfirmButton label="Delete" question={`Delete "${m.name}"?`} onConfirm={async () => { await deleteSave(m.id); setSaves(await listSaves()); }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="card">
        <h2>1 · Starting year</h2>
        <div className="eracards">
          {ERAS.map((y) => (
            <button key={y} className={`eracard era-${y}`} aria-pressed={era === y} onClick={() => { setEra(y); setOrg(null); }}>
              <span className="yr">{y}</span>
              <span className="small">{ERA_BLURB[y]}</span>
              <span className="tiny muted">{SERIES.map((s) => ruleProfile(ds, y, s).seriesName).join(' · ')}</span>
            </button>
          ))}
        </div>
        <details style={{ marginTop: '.6rem' }}>
          <summary>Formats in {era}</summary>
          <ul className="small">
            {SERIES.map((s) => {
              const p = ruleProfile(ds, era, s);
              return <li key={s}><b>{p.seriesName}</b>: {p.scheduledRaces} races, grid {p.gridTarget}. {formatLabel(p)}</li>;
            })}
          </ul>
        </details>
      </section>

      <section className="card">
        <h2>2 · Mode</h2>
        <div className="grid cols-2">
          <button className="eracard" aria-pressed={mode === 'watch'} onClick={() => setMode('watch')}>
            <span className="yr" style={{ fontSize: '1.4rem' }}>Watch</span>
            <span className="small">Commissioner view. Every team is AI-run; sim, watch and edit anything.</span>
          </button>
          <button className="eracard" aria-pressed={mode === 'gm'} onClick={() => setMode('gm')}>
            <span className="yr" style={{ fontSize: '1.4rem' }}>GM Mode</span>
            <span className="small">Run one organization: budget, sponsors, R&D, contracts and race strategy.</span>
          </button>
        </div>
      </section>

      {mode === 'gm' ? (
        <section className="card">
          <h2>3 · Organization</h2>
          <Tabs label="Filter by series" value={filter} onChange={setFilter} items={[{ id: 'ALL', label: 'All' }, ...SERIES.map((s) => ({ id: s, label: SERIES_SHORT[s] }))]} />
          <div className="grid cols-3" style={{ maxHeight: 420, overflow: 'auto' }}>
            {orgs.map((o) => (
              <button key={o.id} className="eracard" style={{ minHeight: 0 }} aria-pressed={org === o.id} onClick={() => setOrg(o.id)}>
                <b>{o.name}</b>
                <span className="small">
                  {o.entries.slice(0, 6).map((e) => `${SERIES_SHORT[e.series]} #${e.number} ${e.driver}`).join(' · ')}
                  {o.entries.length > 6 ? ` · +${o.entries.length - 6} more` : ''}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="card">
        <h2>{mode === 'gm' ? '4' : '3'} · Save slot</h2>
        <div className="grid cols-2">
          <label className="field">
            Career name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={`${era} ${mode === 'gm' ? 'GM' : 'Watch'} career`} />
          </label>
          <label className="field">
            World seed (same seed + same choices = same results)
            <input inputMode="numeric" value={seed} onChange={(e) => setSeed(Number(e.target.value.replace(/\D/g, '')) || 0)} />
          </label>
        </div>
        <div className="row" style={{ marginTop: '.8rem' }}>
          <button className="btn primary" disabled={busy} onClick={start}>
            {busy ? 'Building world…' : 'Start career'}
          </button>
          <label className="btn ghost">
            Import save (.json)
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          </label>
        </div>
      </section>

      <section className="card">
        <h2>Dataset</h2>
        <p className="small">
          {ds.rowCount} CSV rows loaded · {report.combos.length} season/series combinations validated
          {report.problems.length ? <span className="chip bad" style={{ marginLeft: 6 }}>{report.problems.length} problems</span> : <span className="chip good" style={{ marginLeft: 6 }}>OK</span>}
        </p>
        {report.problems.length ? <ul className="small">{report.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
        <p className="tiny muted">Calendar: simulated era templates (labeled in game). Series names follow each era’s historical naming.</p>
      </section>
    </main>
  );
}

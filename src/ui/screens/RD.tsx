import React, { useState } from 'react';
import { canStartProject, RD_CATEGORIES, RDCategory, rdQuote, rdSlots, SERIES, SeriesId, startProject } from '../../engine';
import { Bar, money, SERIES_SHORT } from '../common';
import { GMOnly } from './Office';
import { useStore } from '../store';

export function RD() {
  return (
    <GMOnly>
      <RDInner />
    </GMOnly>
  );
}

function RDInner() {
  const { state, atomic, notify } = useStore();
  const s = state!;
  const org = s.orgs[s.playerOrgId!];
  const programs = SERIES.filter((x) => org.perf[x]);
  const [series, setSeries] = useState<SeriesId>(programs[0] ?? 'CUP');
  const [cat, setCat] = useState<RDCategory>('power');
  const [tier, setTier] = useState<1 | 2 | 3>(1);
  const projects = Object.values(s.projects).filter((p) => p.orgId === org.id).sort((a, b) => (a.status === 'active' ? -1 : 1) - (b.status === 'active' ? -1 : 1) || b.startYear - a.startYear || b.startWeek - a.startWeek);
  const active = projects.filter((p) => p.status === 'active');
  const q = rdQuote(s, org.id, series, cat, tier);
  const blocked = canStartProject(s, org.id, series, cat, tier);
  const perf = org.perf[series];
  return (
    <>
      <div className="page-title">
        <div>
          <h1>R&D</h1>
          <div className="muted small">{active.length}/{rdSlots(org)} project slots in use · raise Facilities in the Office to add slots</div>
        </div>
      </div>
      <div className="grid cols-2">
        <section className="card">
          <h2>New project</h2>
          <div className="grid cols-3">
            <label className="field">
              Series
              <select value={series} onChange={(e) => setSeries(e.target.value as SeriesId)}>{programs.map((x) => <option key={x} value={x}>{SERIES_SHORT[x]}</option>)}</select>
            </label>
            <label className="field">
              Category
              <select value={cat} onChange={(e) => setCat(e.target.value as RDCategory)}>{RD_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </label>
            <label className="field">
              Scope
              <select value={tier} onChange={(e) => setTier(Number(e.target.value) as 1 | 2 | 3)}>
                <option value={1}>Small</option>
                <option value={2}>Medium</option>
                <option value={3}>Major</option>
              </select>
            </label>
          </div>
          <p className="small muted">{RD_CATEGORIES.find((c) => c.id === cat)?.help}</p>
          <ul className="small">
            <li>Cost {money(q.cost)} (half now, half on completion)</li>
            <li>{q.weeks} weeks · expected gain +{q.expectedGain} · risk {Math.round(q.risk * 100)}%</li>
            {perf ? <li>Current: power {perf.power.toFixed(1)}, handling {perf.handling.toFixed(1)}, durability {perf.durability.toFixed(1)}, pit {perf.pit.toFixed(1)}</li> : null}
          </ul>
          {blocked ? <p className="chip warn" style={{ whiteSpace: 'normal' }}>{blocked}</p> : null}
          <button
            className="btn primary"
            disabled={!!blocked}
            onClick={async () => {
              const err = await atomic((d) => { startProject(d, org.id, series, cat, tier); });
              notify(err ?? 'Project started.');
            }}
          >
            Start project
          </button>
        </section>
        <section className="card">
          <h2>Projects</h2>
          {projects.length ? (
            <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
              {projects.slice(0, 30).map((p) => (
                <li key={p.id}>
                  <div className="row between">
                    <b className="small">{RD_CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category} · {SERIES_SHORT[p.series]}</b>
                    <span className={`chip ${p.status === 'complete' ? 'good' : p.status === 'failed' ? 'bad' : 'warn'}`}>{p.status}</span>
                  </div>
                  <Bar v={p.weeksDone} max={p.weeks} label="Progress" />
                  <div className="tiny muted">
                    {p.startYear} wk {p.startWeek} · {p.weeksDone}/{p.weeks} weeks · {money(p.cost)} · expected +{p.expectedGain}
                    {p.actualGain !== null ? ` · credited +${p.actualGain}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No projects yet.</p>
          )}
        </section>
      </div>
    </>
  );
}

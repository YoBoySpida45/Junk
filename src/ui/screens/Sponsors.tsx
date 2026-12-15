import React, { useState } from 'react';
import { goalCompletion, goalText, negotiateSponsor, SponsorTerms, termsMultiplier } from '../../engine';
import { Bar, money, NumChip, SERIES_SHORT } from '../common';
import { GMOnly } from './Office';
import { useStore } from '../store';

export function Sponsors() {
  return (
    <GMOnly>
      <SponsorsInner />
    </GMOnly>
  );
}

const DEFAULT_TERMS: SponsorTerms = { years: 1, upfrontShare: 0.2, exclusive: false, goal: 'standard' };

function SponsorsInner() {
  const { ds, state, mutate, notify } = useStore();
  const s = state!;
  const deals = Object.values(s.sponsors).filter((d) => d.orgId === s.playerOrgId && d.endYear >= s.year && d.status === 'active');
  const [terms, setTerms] = useState<Record<string, SponsorTerms>>({});
  const offers = s.gm.sponsorOffers;
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Sponsors</h1>
          <div className="muted small">All sponsor companies are fictional. Values in $ thousands.</div>
        </div>
      </div>
      <section className="card">
        <h2>Active deals</h2>
        {deals.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Sponsor</th><th>Car</th><th>Slot</th><th className="num">Per race</th><th>Term</th><th>Goal</th><th>Progress</th><th>Confidence</th></tr></thead>
              <tbody>
                {deals.map((d) => {
                  const e = s.entries[d.entryId];
                  const comp = goalCompletion(s, ds, d);
                  return (
                    <tr key={d.id}>
                      <td>{d.name}<div className="tiny muted">{d.category}{d.exclusive ? ' · exclusive' : ''}</div></td>
                      <td>{e ? <><NumChip number={e.number} livery={e.livery} /> {SERIES_SHORT[e.series]}</> : '—'}</td>
                      <td className="small">{d.slot}</td>
                      <td className="num">{money(d.perRace)}</td>
                      <td className="small">{d.startYear}–{d.endYear}</td>
                      <td className="small" style={{ whiteSpace: 'normal', minWidth: 160 }}>{goalText(d)}</td>
                      <td style={{ minWidth: 90 }}><Bar v={comp * 100} label="Goal completion" /><span className="tiny">{Math.round(comp * 100)}%</span></td>
                      <td style={{ minWidth: 90 }}><Bar v={d.confidence * 100} label="Confidence" /><span className="tiny">{Math.round(d.confidence * 100)}%</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No active deals.</p>
        )}
        <p className="tiny muted">Confidence = 55% goal completion + 25% visibility (results and TV exposure) + 20% team reputation. It drives renewals in the offseason.</p>
      </section>
      <section className="card">
        <h2>Offers ({offers.length})</h2>
        {!offers.length ? <p className="muted">New interest arrives through the season; open slots attract offers each week.</p> : null}
        <div className="grid cols-2">
          {offers.map((o) => {
            const e = s.entries[o.entryId];
            const t = terms[o.id] ?? DEFAULT_TERMS;
            const ask = termsMultiplier(t);
            const set = (p: Partial<SponsorTerms>) => setTerms({ ...terms, [o.id]: { ...t, ...p } });
            return (
              <div key={o.id} className="card">
                <h3>{o.name}</h3>
                <p className="small">
                  {o.category} · {o.slot} on {e ? `#${e.number} ${SERIES_SHORT[e.series]}` : '—'} · base {money(o.baseValue)}/season · expires week {o.expiresWeek} · attempts {o.attempts}/3
                </p>
                <p className="small">Goal: {goalText(o)}</p>
                <div className="grid cols-2">
                  <label className="field">
                    Years
                    <select value={t.years} onChange={(x) => set({ years: Number(x.target.value) as 1 | 2 | 3 })}>{[1, 2, 3].map((y) => <option key={y} value={y}>{y}</option>)}</select>
                  </label>
                  <label className="field">
                    Goal difficulty
                    <select value={t.goal} onChange={(x) => set({ goal: x.target.value as SponsorTerms['goal'] })}>
                      <option value="easier">Easier (−15%)</option>
                      <option value="standard">Standard</option>
                      <option value="stretch">Stretch (+20%)</option>
                    </select>
                  </label>
                  <label className="field">
                    Up front {Math.round(t.upfrontShare * 100)}%
                    <input type="range" min={0} max={0.6} step={0.05} value={t.upfrontShare} onChange={(x) => set({ upfrontShare: Number(x.target.value) })} />
                  </label>
                  <label className="row small"><input type="checkbox" checked={t.exclusive} onChange={(x) => set({ exclusive: x.target.checked })} /> Category exclusivity (+15%)</label>
                </div>
                <p className="small">Asking ×{ask.toFixed(2)} ≈ {money(o.baseValue * ask)}/season</p>
                <button
                  className="btn primary"
                  onClick={() => {
                    let msg = '';
                    const err = mutate((x) => { msg = negotiateSponsor(x, ds, o.id, t).message; });
                    notify(err ?? msg);
                  }}
                >
                  Propose terms
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

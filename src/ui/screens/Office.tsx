import React, { useState } from 'react';
import { OPS_HELP, OPS_KEYS, OPS_LABEL, opsWeeklyCost, orgEntries, SERIES } from '../../engine';
import { money, Tabs } from '../common';
import { useStore } from '../store';

export function GMOnly({ children }: { children: React.ReactNode }) {
  const { state } = useStore();
  if (!state || state.mode !== 'gm' || !state.playerOrgId) return <p className="muted">GM screens are available in GM Mode.</p>;
  return <>{children}</>;
}

export function Office() {
  return (
    <GMOnly>
      <OfficeInner />
    </GMOnly>
  );
}

function OfficeInner() {
  const { state, mutate } = useStore();
  const s = state!;
  const org = s.orgs[s.playerOrgId!];
  const [tab, setTab] = useState<'inbox' | 'ledger' | 'ops'>('inbox');
  const ents = orgEntries(s, org.id);
  const payments = s.gm.ledger.filter((l) => l.kind === 'payment');
  const commitments = s.gm.ledger.filter((l) => l.kind === 'commitment' && l.year >= s.year);
  const income = payments.filter((p) => p.year === s.year && p.amount > 0).reduce((a, b) => a + b.amount, 0);
  const spend = payments.filter((p) => p.year === s.year && p.amount < 0).reduce((a, b) => a + b.amount, 0);
  const weeklyOps = SERIES.reduce((sum, x) => {
    const n = ents.filter((e) => e.series === x).length;
    return sum + OPS_KEYS.reduce((a, k) => a + opsWeeklyCost(x, org.ops[k]) * n, 0);
  }, 0);
  const unread = s.inbox.filter((m) => !m.read).length;
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Office · {org.name}</h1>
          <div className="muted small">{ents.length} active entries · reputation {(org.reputation * 100).toFixed(0)} · staff {(org.staffQuality * 100).toFixed(0)}</div>
        </div>
      </div>
      <div className="grid cols-4">
        <div className="card kpi"><span className="small muted">Cash</span><b style={{ color: org.cash < 0 ? 'var(--bad)' : undefined }}>{money(org.cash)}</b></div>
        <div className="card kpi"><span className="small muted">Season budget</span><b>{money(org.seasonBudget)}</b></div>
        <div className="card kpi"><span className="small muted">{s.year} income / spend</span><b>{money(income)} / {money(-spend)}</b></div>
        <div className="card kpi"><span className="small muted">Operations per week</span><b>{money(weeklyOps)}</b></div>
      </div>
      <p className="tiny muted">{org.seededNote}</p>
      <section className="card">
        <h2>Automation</h2>
        <label className="row small"><input type="checkbox" checked={s.gm.autoApprove} onChange={(e) => mutate((x) => { x.gm.autoApprove = e.target.checked; })} /> Auto-approve lineups and strategy (otherwise sims pause before each of your races)</label>
        <label className="row small"><input type="checkbox" checked={s.gm.automateManagement} onChange={(e) => mutate((x) => { x.gm.automateManagement = e.target.checked; })} /> Let the AI manage sponsors, R&D, operations and contracts with the same rules</label>
      </section>
      <Tabs label="Office view" value={tab} onChange={setTab} items={[{ id: 'inbox', label: `Inbox${unread ? ` (${unread})` : ''}` }, { id: 'ledger', label: 'Budget ledger' }, { id: 'ops', label: 'Operations' }]} />
      {tab === 'inbox' ? (
        <section className="card">
          <div className="row between">
            <h2>Inbox</h2>
            <button className="btn small" disabled={!unread} onClick={() => mutate((x) => x.inbox.forEach((m) => (m.read = true)))}>Mark all read</button>
          </div>
          {s.inbox.length ? (
            <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
              {s.inbox.slice(0, 80).map((m) => (
                <li key={m.id} style={{ borderLeft: `4px solid ${m.read ? 'var(--border)' : 'var(--series)'}`, paddingLeft: '.6rem' }}>
                  <div className="row between">
                    <b className="small">{m.title}</b>
                    <span className="tiny muted">{m.year} wk {m.week} · {m.kind}</span>
                  </div>
                  <div className="small">{m.body}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No messages.</p>
          )}
        </section>
      ) : null}
      {tab === 'ledger' ? (
        <div className="grid cols-2">
          <section className="card">
            <h2>Payments</h2>
            <div className="tblwrap" style={{ maxHeight: 480 }}>
              <table className="tbl">
                <thead><tr><th>Wk</th><th>Category</th><th>Memo</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {[...payments].reverse().slice(0, 200).map((p) => (
                    <tr key={p.key}>
                      <td className="small">{p.year}/{p.week}</td>
                      <td className="small">{p.category}</td>
                      <td className="small" style={{ whiteSpace: 'normal' }}>{p.memo}</td>
                      <td className="num" style={{ color: p.amount < 0 ? 'var(--bad)' : 'var(--good)' }}>{money(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card">
            <h2>Commitments</h2>
            <p className="tiny muted">Signed obligations and expected income (not yet paid).</p>
            <div className="tblwrap" style={{ maxHeight: 480 }}>
              <table className="tbl">
                <thead><tr><th>Category</th><th>Memo</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {[...commitments].reverse().map((p) => (
                    <tr key={p.key}>
                      <td className="small">{p.category}</td>
                      <td className="small" style={{ whiteSpace: 'normal' }}>{p.memo}</td>
                      <td className="num">{money(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
      {tab === 'ops' ? (
        <section className="card">
          <h2>Operations investments</h2>
          <div className="grid cols-3">
            {OPS_KEYS.map((k) => (
              <label key={k} className="field">
                {OPS_LABEL[k]}
                <select value={org.ops[k]} onChange={(e) => mutate((x) => { x.orgs[org.id].ops[k] = Number(e.target.value); })}>
                  {[0, 1, 2, 3].map((v) => (
                    <option key={v} value={v}>
                      Level {v} · {money(SERIES.reduce((a, x) => a + opsWeeklyCost(x, v) * ents.filter((e) => e.series === x).length, 0))}/wk
                    </option>
                  ))}
                </select>
                <span className="tiny muted">{OPS_HELP[k]}</span>
              </label>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

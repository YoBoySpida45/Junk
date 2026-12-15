import React, { useMemo, useState } from 'react';
import {
  applyEdit,
  applyImportedEdits,
  buildField,
  CareerState,
  describeEdit,
  Driver,
  DriverPatch,
  driverOvr,
  EditCheck,
  EditCommand,
  evaluateTitleTarget,
  OPS_KEYS,
  OPS_LABEL,
  profileFor,
  SERIES,
  SeriesId,
  SKILL_KEYS,
  SKILL_LABELS,
  standings,
  TeamPatch,
  validateEdit,
} from '../../engine';
import { entriesFor, SERIES_SHORT, seriesName, SeriesTabs, Tabs } from '../common';
import { useStore } from '../store';

type EdTab = 'driver' | 'team' | 'transfer' | 'race' | 'title' | 'import';

export function EditorScreen() {
  const { ds, state, ui, setUi, atomic, notify } = useStore();
  const s = state!;
  const [tab, setTab] = useState<EdTab>('driver');
  const [queue, setQueue] = useState<EditCommand[]>([]);

  // Validate the queue in order on a scratch copy so each preview reflects earlier edits.
  const checks = useMemo<EditCheck[]>(() => {
    if (!queue.length) return [];
    const draft = structuredClone(s);
    return queue.map((cmd) => {
      const c = validateEdit(draft, ds, cmd);
      if (c.ok) {
        try {
          applyEdit(draft, ds, cmd);
        } catch (e) {
          return { ...c, ok: false, errors: [(e as Error).message] };
        }
      }
      return c;
    });
  }, [queue, s, ds, s.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (cmd: EditCommand) => {
    const c = validateEdit(s, ds, cmd);
    if (!c.ok && queue.length === 0) {
      notify(c.errors.join(' '));
      return;
    }
    setQueue((q) => [...q, cmd]);
  };
  const allOk = checks.length > 0 && checks.every((c) => c.ok);
  const apply = async () => {
    const err = await atomic(
      (d) => {
        for (const cmd of queue) applyEdit(d, ds, cmd);
      },
      { checkpoint: `Before editor changes (${queue.length})` },
    );
    if (err) notify(`Nothing applied: ${err}`);
    else {
      notify(`Applied ${queue.length} edit(s). A checkpoint was saved first.`);
      setQueue([]);
    }
  };

  return (
    <>
      <div className="page-title">
        <div>
          <h1>Editor</h1>
          <div className="muted small">Commissioner tools. Edits are queued, previewed, and applied together after a checkpoint.</div>
        </div>
        <span className={`chip ${s.phase === 'offseason' ? 'good' : 'warn'}`}>{s.phase === 'offseason' ? 'Offseason: transfers open' : 'Season: transfers locked'}</span>
      </div>
      <SeriesTabs value={ui.series} onChange={(x) => setUi({ series: x })} />
      <div className="grid cols-2">
        <section className="card">
          <Tabs<EdTab>
            label="Edit type"
            value={tab}
            onChange={setTab}
            items={[
              { id: 'driver', label: 'Driver' },
              { id: 'team', label: 'Team' },
              { id: 'transfer', label: 'Transfers' },
              { id: 'race', label: 'Race win' },
              { id: 'title', label: 'Title' },
              { id: 'import', label: 'Import' },
            ]}
          />
          {tab === 'driver' ? <DriverForm onAdd={add} series={ui.series} /> : null}
          {tab === 'team' ? <TeamForm onAdd={add} series={ui.series} /> : null}
          {tab === 'transfer' ? <TransferForm onAdd={add} series={ui.series} /> : null}
          {tab === 'race' ? <RaceWinForm onAdd={add} series={ui.series} /> : null}
          {tab === 'title' ? <TitleForm onAdd={add} series={ui.series} /> : null}
          {tab === 'import' ? <ImportForm /> : null}
        </section>
        <section className="card">
          <h2>Pending edits ({queue.length})</h2>
          {queue.length ? (
            <ol className="stack" style={{ paddingLeft: '1.2rem' }}>
              {queue.map((cmd, i) => {
                const c = checks[i];
                return (
                  <li key={i}>
                    <div className="row between">
                      <b className="small">{describeEdit(s, cmd)}</b>
                      <button className="btn small ghost" onClick={() => setQueue((q) => q.filter((_, k) => k !== i))} aria-label="Remove edit">✕</button>
                    </div>
                    {c?.errors.map((e) => <div key={e} className="chip bad" style={{ whiteSpace: 'normal' }}>{e}</div>)}
                    {c?.warnings.map((e) => <div key={e} className="small" style={{ color: 'var(--warn)' }}>⚠ {e}</div>)}
                    {c?.impact.map((e) => <div key={e} className="tiny muted">→ {e}</div>)}
                    {c?.consequential ? <span className="chip warn">consequential</span> : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="muted small">Nothing queued.</p>
          )}
          <div className="row">
            <button className="btn primary" disabled={!allOk} onClick={apply}>Confirm and apply</button>
            <button className="btn" disabled={!queue.length} onClick={() => setQueue((q) => q.slice(0, -1))}>Undo last</button>
            <button className="btn ghost" disabled={!queue.length} onClick={() => setQueue([])}>Clear</button>
          </div>
          {!allOk && queue.length ? <p className="tiny" style={{ color: 'var(--bad)' }}>Fix or remove invalid edits to apply. Nothing is applied partially.</p> : null}
        </section>
        <ActiveOverrides onAdd={add} />
        <section className="card">
          <h2>Edit log</h2>
          {s.editor.log.length ? (
            <ul className="log small" style={{ maxHeight: 320 }}>
              {s.editor.log.slice(0, 120).map((l, i) => (
                <li key={i}>
                  <span className="tiny muted">{new Date(l.ts).toLocaleString()}</span> {l.summary}
                  {l.detail ? <div className="tiny muted">{l.detail}</div> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No edits yet.</p>
          )}
        </section>
      </div>
    </>
  );
}

function useDriverPicker(series: SeriesId, filter?: (d: Driver) => boolean) {
  const { state } = useStore();
  const s = state!;
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const inSeries = new Set<string>();
    for (const e of Object.values(s.entries)) if (e.active && e.series === series) {
      if (e.driverId) inSeries.add(e.driverId);
      if (e.nextYearDriverId) inSeries.add(e.nextYearDriverId);
      e.guests.forEach((g) => inSeries.add(g.driverId));
    }
    return Object.values(s.drivers)
      .filter((d) => !d.retired && (q ? d.name.toLowerCase().includes(q.toLowerCase()) : inSeries.has(d.id) || d.homeSeries === series) && (!filter || filter(d)))
      .sort((a, b) => driverOvr(b, series) - driverOvr(a, series))
      .slice(0, 250);
  }, [s, series, q, filter]);
  return { q, setQ, list };
}

function DriverSelect({ series, value, onChange, label, filter }: { series: SeriesId; value: string; onChange: (id: string) => void; label: string; filter?: (d: Driver) => boolean }) {
  const { q, setQ, list } = useDriverPicker(series, filter);
  return (
    <div className="grid cols-2">
      <label className="field">
        Search drivers
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name (all series)" />
      </label>
      <label className="field">
        {label}
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">— choose —</option>
          {list.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} · {SERIES_SHORT[d.homeSeries]} · OVR {driverOvr(d, series)}{d.fictional ? ' · fictional' : ''}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function NumField({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <label className="field">
      {label}
      <input type="number" step={step} value={Number.isFinite(value) ? value : ''} onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
    </label>
  );
}

function DriverForm({ onAdd, series }: { onAdd: (c: EditCommand) => void; series: SeriesId }) {
  const { state } = useStore();
  const s = state!;
  const [id, setId] = useState('');
  const d = s.drivers[id];
  const [patch, setPatch] = useState<DriverPatch>({});
  const base = d
    ? { name: d.name, age: d.age, potential: d.potential, devRate: d.devRate, declineRate: d.declineRate, peakAge: d.peakAge, retirementAge: d.retirementAge }
    : null;
  const cur = { ...base, ...patch } as Required<Omit<DriverPatch, 'skills'>>;
  const skills = d ? { ...d.skills[d.homeSeries], ...(patch.skills ?? {}) } : null;
  return (
    <div className="stack">
      <DriverSelect series={series} value={id} onChange={(x) => { setId(x); setPatch({}); }} label="Driver" />
      {d && base && skills ? (
        <>
          <div className="grid cols-3">
            <label className="field">Name<input value={cur.name} onChange={(e) => setPatch({ ...patch, name: e.target.value })} /></label>
            <NumField label="Age" value={cur.age} onChange={(v) => setPatch({ ...patch, age: v })} />
            <NumField label="Potential" value={cur.potential} onChange={(v) => setPatch({ ...patch, potential: v })} />
            <NumField label="Development /yr" step={0.1} value={cur.devRate} onChange={(v) => setPatch({ ...patch, devRate: v })} />
            <NumField label="Decline /yr" step={0.1} value={cur.declineRate} onChange={(v) => setPatch({ ...patch, declineRate: v })} />
            <NumField label="Peak age" value={cur.peakAge} onChange={(v) => setPatch({ ...patch, peakAge: v })} />
            <NumField label="Retirement age" value={cur.retirementAge} onChange={(v) => setPatch({ ...patch, retirementAge: v })} />
          </div>
          <h3>Skills ({SERIES_SHORT[d.homeSeries]} scale; other series move by the same amount)</h3>
          <div className="grid cols-4">
            {SKILL_KEYS.map((k) => (
              <NumField key={k} label={SKILL_LABELS[k]} value={Math.round(skills[k])} onChange={(v) => setPatch({ ...patch, skills: { ...(patch.skills ?? {}), [k]: v } })} />
            ))}
          </div>
          <button
            className="btn primary"
            onClick={() => {
              const p: DriverPatch = {};
              for (const k of Object.keys(patch) as (keyof DriverPatch)[]) if (k !== 'skills' && patch[k] !== (base as Record<string, unknown>)[k]) (p as Record<string, unknown>)[k] = patch[k];
              if (patch.skills) {
                const sk: Record<string, number> = {};
                for (const [k, v] of Object.entries(patch.skills)) if (v !== Math.round(d.skills[d.homeSeries][k as keyof typeof skills])) sk[k] = v as number;
                if (Object.keys(sk).length) p.skills = sk;
              }
              if (!Object.keys(p).length) return;
              onAdd({ kind: 'driver', driverId: d.id, patch: p });
              setPatch({});
            }}
          >
            Queue driver edit
          </button>
        </>
      ) : null}
    </div>
  );
}

function TeamForm({ onAdd, series }: { onAdd: (c: EditCommand) => void; series: SeriesId }) {
  const { state } = useStore();
  const s = state!;
  const orgs = useMemo(() => Object.values(s.orgs).filter((o) => o.perf[series] && Object.values(s.entries).some((e) => e.orgId === o.id && e.active && e.series === series)).sort((a, b) => a.name.localeCompare(b.name)), [s, series]);
  const [id, setId] = useState('');
  const org = s.orgs[id];
  const [p, setP] = useState<TeamPatch>({});
  const [num, setNum] = useState<{ entryId: string; number: string }>({ entryId: '', number: '' });
  const perf = org?.perf[series];
  return (
    <div className="stack">
      <label className="field">
        Team
        <select value={id} onChange={(e) => { setId(e.target.value); setP({}); }}>
          <option value="">— choose —</option>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </label>
      {org && perf ? (
        <>
          <h3>{SERIES_SHORT[series]} equipment</h3>
          <div className="grid cols-4">
            {(['power', 'handling', 'durability', 'pit'] as const).map((k) => (
              <NumField key={k} label={k} value={p.perf?.[k] ?? Math.round(perf[k] * 10) / 10} step={0.5} onChange={(v) => setP({ ...p, series, perf: { ...(p.perf ?? {}), [k]: v } })} />
            ))}
          </div>
          <div className="grid cols-4">
            <NumField label="Staff quality (0–1)" step={0.01} value={p.staffQuality ?? Math.round(org.staffQuality * 100) / 100} onChange={(v) => setP({ ...p, staffQuality: v })} />
            <NumField label="Reputation (0–1)" step={0.01} value={p.reputation ?? Math.round(org.reputation * 100) / 100} onChange={(v) => setP({ ...p, reputation: v })} />
            <NumField label="Cash ($K)" value={p.cash ?? Math.round(org.cash)} onChange={(v) => setP({ ...p, cash: v })} />
            <NumField label="Season budget ($K)" value={p.seasonBudget ?? Math.round(org.seasonBudget)} onChange={(v) => setP({ ...p, seasonBudget: v })} />
          </div>
          <div className="grid cols-3">
            {OPS_KEYS.map((k) => <NumField key={k} label={`${OPS_LABEL[k]} (0–3)`} value={p.ops?.[k] ?? org.ops[k]} onChange={(v) => setP({ ...p, ops: { ...(p.ops ?? {}), [k]: v } })} />)}
          </div>
          <button className="btn primary" disabled={!Object.keys(p).length} onClick={() => { onAdd({ kind: 'team', orgId: org.id, patch: p }); setP({}); }}>Queue team edit</button>
          <h3>Car number</h3>
          <div className="grid cols-3">
            <label className="field">
              Entry
              <select value={num.entryId} onChange={(e) => setNum({ ...num, entryId: e.target.value })}>
                <option value="">—</option>
                {Object.values(s.entries).filter((e) => e.orgId === org.id && e.active).map((e) => <option key={e.id} value={e.id}>{SERIES_SHORT[e.series]} #{e.number}</option>)}
              </select>
            </label>
            <label className="field">New number (text: 0, 00, 01…)<input inputMode="numeric" value={num.number} onChange={(e) => setNum({ ...num, number: e.target.value })} /></label>
            <button className="btn" style={{ alignSelf: 'end' }} disabled={!num.entryId || !num.number} onClick={() => onAdd({ kind: 'entryNumber', entryId: num.entryId, number: num.number })}>Queue renumber</button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function TransferForm({ onAdd, series }: { onAdd: (c: EditCommand) => void; series: SeriesId }) {
  const { state } = useStore();
  const s = state!;
  const [op, setOp] = useState<'move' | 'sign' | 'release' | 'swap' | 'promote'>('move');
  const [driverId, setDriver] = useState('');
  const [other, setOther] = useState('');
  const [entryId, setEntry] = useState('');
  const [salary, setSalary] = useState<number>(NaN);
  const [years, setYears] = useState(1);
  if (s.phase !== 'offseason')
    return (
      <div>
        <p><b>Transfers are only available in the shared offseason.</b></p>
        <p className="small muted">Finish the season (Home → Advance to offseason). Driver and team stat edits, race-win locks and title targets stay available during the season.</p>
      </div>
    );
  const ents = SERIES.flatMap((x) => entriesFor(s, x));
  return (
    <div className="stack">
      <label className="field">
        Operation
        <select value={op} onChange={(e) => setOp(e.target.value as typeof op)}>
          <option value="move">Move a contracted driver to another seat</option>
          <option value="sign">Sign a free agent</option>
          <option value="promote">Promote / demote between series</option>
          <option value="swap">Swap two drivers’ next-season seats</option>
          <option value="release">Release from contract</option>
        </select>
      </label>
      <DriverSelect series={series} value={driverId} onChange={setDriver} label="Driver" />
      {op === 'swap' ? <DriverSelect series={series} value={other} onChange={setOther} label="Swap with" /> : null}
      {op !== 'swap' && op !== 'release' ? (
        <>
          <label className="field">
            Destination seat (next season)
            <select value={entryId} onChange={(e) => setEntry(e.target.value)}>
              <option value="">— choose —</option>
              {ents.map((e) => (
                <option key={e.id} value={e.id}>
                  {SERIES_SHORT[e.series]} #{e.number} {s.orgs[e.orgId].name} — {e.nextYearDriverId ? s.drivers[e.nextYearDriverId]?.name : 'OPEN'}
                </option>
              ))}
            </select>
          </label>
          <div className="grid cols-2">
            <NumField label="Salary $K (blank = market)" value={salary} onChange={setSalary} />
            <NumField label="Years" value={years} onChange={setYears} />
          </div>
        </>
      ) : null}
      <button
        className="btn primary"
        disabled={!driverId || (op === 'swap' ? !other : op !== 'release' && !entryId)}
        onClick={() => onAdd({ kind: 'transfer', op, driverId, entryId: entryId || undefined, otherDriverId: other || undefined, salary: Number.isFinite(salary) ? salary : undefined, years: years || 1 })}
      >
        Queue transfer
      </button>
    </div>
  );
}

function RaceWinForm({ onAdd, series }: { onAdd: (c: EditCommand) => void; series: SeriesId }) {
  const { ds, state } = useStore();
  const s = state!;
  const upcoming = s.calendar.filter((e) => e.series === series && !s.results[e.id]);
  const [eventId, setEvent] = useState('');
  const [driverId, setDriver] = useState('');
  const ev = upcoming.find((e) => e.id === eventId);
  const field = useMemo(() => (ev ? buildField(s, ds, ev).cars : []), [s, ds, ev]);
  if (s.phase !== 'season') return <p className="muted">Race-win locks need an upcoming race in a running season.</p>;
  return (
    <div className="stack">
      <label className="field">
        Upcoming race
        <select value={eventId} onChange={(e) => { setEvent(e.target.value); setDriver(''); }}>
          <option value="">— choose —</option>
          {upcoming.map((e) => <option key={e.id} value={e.id}>{e.kind === 'points' ? `R${e.raceIndex} ` : ''}{e.name}{s.overrides.raceWins[e.id] ? ' (locked)' : ''}</option>)}
        </select>
      </label>
      {ev ? (
        <label className="field">
          Winner
          <select value={driverId} onChange={(e) => setDriver(e.target.value)}>
            <option value="">— choose —</option>
            {field.map((c) => <option key={c.entry.id} value={c.driverId}>#{c.entry.number} {s.drivers[c.driverId]?.name}</option>)}
          </select>
        </label>
      ) : null}
      <p className="tiny muted">The locked driver is placed first before the race commits. Laps led, the winners list and both point ledgers are generated from that outcome, and History marks the race as edited.</p>
      <button className="btn primary" disabled={!eventId || !driverId} onClick={() => onAdd({ kind: 'raceWin', eventId, driverId })}>Queue race-win lock</button>
    </div>
  );
}

function TitleForm({ onAdd, series }: { onAdd: (c: EditCommand) => void; series: SeriesId }) {
  const { ds, state } = useStore();
  const s = state!;
  const [ledger, setLedger] = useState<'driver' | 'owner'>('driver');
  const [id, setId] = useState('');
  const [replace, setReplace] = useState(false);
  const p = profileFor(s, ds, series);
  const comps = useMemo(() => {
    if (ledger === 'driver') {
      const st = standings(p, s.ledgers[series].driver).filter((r) => r.tag !== 'ineligible').map((r) => ({ id: r.c.id, label: `${r.rank}. ${r.c.name} (${r.c.points})` }));
      const seen = new Set(st.map((x) => x.id));
      for (const e of entriesFor(s, series)) if (e.driverId && !seen.has(e.driverId)) st.push({ id: e.driverId, label: `${s.drivers[e.driverId].name} (0)` });
      return st;
    }
    return entriesFor(s, series).map((e) => ({ id: e.id, label: `#${e.number} ${s.orgs[e.orgId].name} (${s.ledgers[series].owner.comps[e.id]?.points ?? 0})` }));
  }, [s, series, ledger, p]);
  const pv = id ? evaluateTitleTarget(s, ds, series, ledger, id, replace) : null;
  return (
    <div className="stack">
      <p className="small">
        Forces a {seriesName(s, ds, series)} championship through the {s.startEra} rules ({p.format.replace('_', ' ')}) using the smallest finish changes needed. In an elimination finale the target only has to finish ahead of the other finalists; someone else can still win the race.
      </p>
      <Tabs label="Ledger" value={ledger} onChange={(v) => { setLedger(v); setId(''); }} items={[{ id: 'driver', label: 'Driver title' }, { id: 'owner', label: 'Owner title' }]} />
      <label className="field">
        Competitor
        <select value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">— choose —</option>
          {comps.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
      <label className="row small"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace an existing {ledger} target</label>
      {pv ? (
        <div className="stack">
          {pv.reasons.map((r) => <div key={r} className="chip bad" style={{ whiteSpace: 'normal' }}>{r}</div>)}
          {pv.warnings.map((r) => <div key={r} className="small" style={{ color: 'var(--warn)' }}>⚠ {r}</div>)}
          {pv.ok ? <div className="chip good">Reachable: the target can be scheduled.</div> : null}
        </div>
      ) : null}
      <button className="btn primary" disabled={!id} onClick={() => onAdd({ kind: 'titleTarget', series, ledger, competitorId: id, replace })}>Queue title target</button>
    </div>
  );
}

function ActiveOverrides({ onAdd }: { onAdd: (c: EditCommand) => void }) {
  const { state } = useStore();
  const s = state!;
  const locks = Object.values(s.overrides.raceWins);
  const targets = s.overrides.titleTargets.filter((t) => t.year === s.year || t.status === 'active');
  return (
    <section className="card">
      <h2>Active locks and title targets</h2>
      <h3>Race-win locks</h3>
      {locks.length ? (
        <ul className="small">
          {locks.map((l) => (
            <li key={l.eventId} className="row">
              {s.calendar.find((e) => e.id === l.eventId)?.name}: {s.drivers[l.driverId]?.name}
              <button className="btn small ghost" onClick={() => onAdd({ kind: 'cancelRaceWin', eventId: l.eventId })}>Remove</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None.</p>
      )}
      <h3>Title targets</h3>
      {targets.length ? (
        <ul className="small stack" style={{ listStyle: 'none', padding: 0 }}>
          {targets.map((t) => (
            <li key={t.id}>
              <div className="row">
                <span className={`chip ${t.status === 'achieved' ? 'good' : t.status === 'failed' ? 'bad' : t.status === 'active' ? 'warn' : ''}`}>{t.status}</span>
                <b>{t.competitorName}</b> — {SERIES_SHORT[t.series]} {t.ledger} {t.year}
                {t.status === 'active' ? <button className="btn small ghost" onClick={() => onAdd({ kind: 'cancelTitleTarget', targetId: t.id })}>Cancel</button> : null}
              </div>
              {t.influenced.length ? (
                <details>
                  <summary className="small">{t.influenced.length} influenced race(s)</summary>
                  <ul className="tiny">{t.influenced.map((x, i) => <li key={i}>{s.calendar.find((e) => e.id === x.eventId)?.name ?? x.eventId}: P{x.from} → P{x.to} — {x.reason}</li>)}</ul>
                </details>
              ) : null}
              {t.notes.length ? <ul className="tiny muted">{t.notes.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None.</p>
      )}
    </section>
  );
}

function ImportForm() {
  const { ds, atomic, notify } = useStore();
  const [text, setText] = useState('');
  const [report, setReport] = useState<string | null>(null);
  const run = async () => {
    let cmds: EditCommand[];
    try {
      const parsed = JSON.parse(text);
      cmds = Array.isArray(parsed) ? parsed : parsed.commands;
      if (!Array.isArray(cmds)) throw new Error('Expected an array of commands.');
    } catch (e) {
      setReport(`Invalid JSON: ${(e as Error).message}`);
      return;
    }
    let out: ReturnType<typeof applyImportedEdits> | null = null;
    const err = await atomic((d: CareerState) => { out = applyImportedEdits(d, ds, cmds); }, { checkpoint: 'Before imported edits' });
    if (err) setReport(err);
    else if (out) {
      const o = out as ReturnType<typeof applyImportedEdits>;
      setReport(`Applied ${o.applied}; rejected ${o.rejected.length}${o.rejected.length ? ': ' + o.rejected.map((r) => r.errors.join(' ')).join(' | ') : ''}`);
      notify(`Imported ${o.applied} edit(s).`);
    }
  };
  return (
    <div className="stack">
      <p className="small">Paste a JSON array of editor commands. Each is validated with the same rules and phase guards (transfers only in the offseason).</p>
      <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder='[{"kind":"driver","driverId":"…","patch":{"potential":80}}]' />
      <button className="btn primary" disabled={!text.trim()} onClick={run}>Validate and apply</button>
      {report ? <p className="small">{report}</p> : null}
    </div>
  );
}

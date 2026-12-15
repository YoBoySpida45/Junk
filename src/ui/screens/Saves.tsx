import React, { useEffect, useState } from 'react';
import { exportSave, importSave } from '../../engine';
import type { SaveMeta } from '../../engine/save';
import { CheckpointMeta, deleteSave, listCheckpoints, listSaves, loadCheckpoint, loadSave, putSave } from '../../storage/idb';
import { useStore } from '../store';

export function Saves() {
  const { state, load, saveNow, notify, checkpoint } = useStore();
  const s = state!;
  const [saves, setSaves] = useState<SaveMeta[]>([]);
  const [cps, setCps] = useState<CheckpointMeta[]>([]);
  const refresh = async () => {
    setSaves(await listSaves());
    setCps(await listCheckpoints(s.saveId));
  };
  useEffect(() => {
    refresh().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.saveId]);

  const download = () => {
    const blob = new Blob([exportSave(s)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${s.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${s.year}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const importFile = async (f: File) => {
    try {
      const st = importSave(await f.text());
      await putSave(st, 'manual');
      load(st);
      notify('Save imported.');
    } catch (e) {
      notify(`Import failed: ${(e as Error).message}`);
    }
  };

  return (
    <>
      <div className="page-title">
        <div>
          <h1>Saves</h1>
          <div className="muted small">Stored locally in this browser (IndexedDB). Export JSON to move a career between PC and mobile.</div>
        </div>
      </div>
      <section className="card">
        <h2>Current career</h2>
        <p className="small">{s.name} · started {s.startEra} · now {s.year} · {s.phase === 'season' ? `week ${s.week}` : `offseason: ${s.offseason?.step}`} · seed {s.seed}</p>
        <div className="row">
          <button className="btn primary" onClick={async () => { await saveNow(); refresh(); }}>Save now</button>
          <button className="btn" onClick={async () => { await checkpoint('Manual checkpoint'); refresh(); notify('Checkpoint saved.'); }}>Create checkpoint</button>
          <button className="btn" onClick={download}>Export JSON</button>
          <label className="btn">
            Import JSON
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          </label>
          <button className="btn ghost" onClick={() => load(null)}>New career / switch</button>
        </div>
      </section>
      <section className="card">
        <h2>Checkpoints</h2>
        <p className="tiny muted">Made automatically before batch sims, editor changes and offseason steps (last 12 kept).</p>
        {cps.length ? (
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {cps.map((c) => (
              <li key={c.key} className="row between">
                <span className="small">
                  <b>{c.label}</b> · {c.meta.year} {c.meta.phase === 'season' ? `wk ${c.meta.week}` : c.meta.phase} · {new Date(c.createdAt).toLocaleString()}
                </span>
                <button
                  className="btn small"
                  onClick={async () => {
                    if (!confirm(`Restore "${c.label}"? Progress after it is replaced.`)) return;
                    const st = await loadCheckpoint(c.key);
                    if (st) {
                      load(st);
                      notify('Checkpoint restored.');
                    }
                  }}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">None yet.</p>
        )}
      </section>
      <section className="card">
        <h2>All careers</h2>
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
          {saves.map((m) => (
            <li key={m.id} className="row between">
              <span className="small">
                <b>{m.name}</b> · {m.year} ({m.startEra} start) · {m.mode === 'gm' ? `GM ${m.playerOrg}` : 'Watch'} · {new Date(m.updatedAt).toLocaleString()} {m.id === s.saveId ? <span className="chip good">current</span> : null}
              </span>
              <span className="row">
                {m.id !== s.saveId ? <button className="btn small" onClick={async () => { const st = await loadSave(m.id); if (st) load(st); }}>Load</button> : null}
                {m.id !== s.saveId ? <button className="btn small ghost" onClick={async () => { if (confirm(`Delete ${m.name}?`)) { await deleteSave(m.id); refresh(); } }}>Delete</button> : null}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

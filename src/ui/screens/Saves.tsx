import React, { useEffect, useState } from 'react';
import { exportSave, importSave } from '../../engine';
import type { SaveMeta } from '../../engine/save';
import { CheckpointMeta, deleteSave, listCheckpoints, listSaves, loadCheckpoint, loadSave, putSave, storageIsTemporary } from '../../storage/idb';
import { ConfirmButton } from '../common';
import { useStore } from '../store';

export function Saves() {
  const { state, load, saveNow, notify, checkpoint } = useStore();
  const s = state!;
  const [saves, setSaves] = useState<SaveMeta[]>([]);
  const [cps, setCps] = useState<CheckpointMeta[]>([]);
  const [temporary, setTemporary] = useState(false);
  const [paste, setPaste] = useState('');
  useEffect(() => {
    storageIsTemporary().then(setTemporary).catch(() => setTemporary(true));
  }, []);
  const refresh = async () => {
    setSaves(await listSaves());
    setCps(await listCheckpoints(s.saveId));
  };
  useEffect(() => {
    refresh().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.saveId]);

  const download = () => {
    try {
      const blob = new Blob([exportSave(s)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${s.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${s.year}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch {
      notify('Download is blocked here. Use Copy save JSON instead.');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportSave(s));
      notify('Save JSON copied. Paste it into a text file to keep it.');
    } catch {
      notify('Copy was refused by the browser. Try Download JSON.');
    }
  };
  const importText = async (text: string) => {
    try {
      const st = importSave(text);
      await putSave(st, 'manual');
      load(st);
      setPaste('');
      notify('Save imported.');
    } catch (e) {
      notify(`Import failed: ${(e as Error).message}`);
    }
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
          <div className="muted small">Stored locally in this browser. Copy or download the save JSON to move a career between PC and mobile.</div>
          {temporary ? <p className="chip warn" role="status">This browser blocks storage here: saves last for this visit only. Copy the save JSON to keep your career.</p> : null}
        </div>
      </div>
      <section className="card">
        <h2>Current career</h2>
        <p className="small">{s.name} · started {s.startEra} · now {s.year} · {s.phase === 'season' ? `week ${s.week}` : `offseason: ${s.offseason?.step}`} · seed {s.seed}</p>
        <div className="row">
          <button className="btn primary" onClick={async () => { await saveNow(); refresh(); }}>Save now</button>
          <button className="btn" onClick={async () => { await checkpoint('Manual checkpoint'); refresh(); notify('Checkpoint saved.'); }}>Create checkpoint</button>
          <button className="btn" onClick={copy}>Copy save JSON</button>
          <button className="btn" onClick={download}>Download JSON</button>
          <label className="btn">
            Import JSON file
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          </label>
          <button className="btn ghost" onClick={() => load(null)}>New career / switch</button>
        </div>
        <details style={{ marginTop: '.6rem' }}>
          <summary className="small">Paste a save</summary>
          <label className="field">Save JSON<textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} /></label>
          <button className="btn small primary" disabled={!paste.trim()} onClick={() => importText(paste)}>Import pasted save</button>
        </details>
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
                <ConfirmButton
                  className="btn small"
                  label="Restore"
                  question={`Restore "${c.label}"? Later progress is replaced.`}
                  onConfirm={async () => {
                    const st = await loadCheckpoint(c.key);
                    if (st) {
                      load(st);
                      notify('Checkpoint restored.');
                    }
                  }}
                />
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
                {m.id !== s.saveId ? <ConfirmButton label="Delete" question={`Delete ${m.name}?`} onConfirm={async () => { await deleteSave(m.id); refresh(); }} /> : null}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

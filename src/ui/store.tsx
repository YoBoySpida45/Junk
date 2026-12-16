import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import {
  advanceWeek,
  beforeTarget,
  CareerState,
  commitEvent,
  Dataset,
  eventById,
  SeriesId,
  SimTarget,
  step,
} from '../engine';
import { putCheckpoint, putSave } from '../storage/idb';
import { downloadSave } from './download';

export type Screen = 'home' | 'calendar' | 'race' | 'standings' | 'rosters' | 'history' | 'editor' | 'office' | 'contracts' | 'sponsors' | 'rd' | 'saves';

export interface UiState {
  screen: Screen;
  series: SeriesId;
  eventId: string | null;
  watch: boolean; // racecast playback requested
  teamId: string | null;
  driverId: string | null;
}

export interface SimProgress {
  label: string;
  done: number;
  total: number;
  current: string;
  cancel: boolean;
}

interface Ctx {
  ds: Dataset;
  state: CareerState | null;
  version: number;
  ui: UiState;
  setUi: (p: Partial<UiState>) => void;
  go: (screen: Screen, p?: Partial<UiState>) => void;
  /** Mutate in place (engine transitions are internally idempotent). */
  mutate: (fn: (s: CareerState) => void, opts?: { save?: boolean }) => string | null;
  /** Clone, apply, swap: a failed command leaves no partial changes. */
  atomic: (fn: (draft: CareerState) => void, opts?: { checkpoint?: string }) => Promise<string | null>;
  load: (s: CareerState | null) => void;
  sim: SimProgress | null;
  runSim: (t: SimTarget, opts?: { ignoreDecisions?: boolean }) => Promise<void>;
  runWeek: () => Promise<void>;
  watchEvent: (eventId: string) => Promise<void>;
  cancelSim: () => void;
  checkpoint: (label: string) => Promise<void>;
  saveNow: () => Promise<void>;
  toast: string | null;
  notify: (m: string) => void;
}

const C = createContext<Ctx | null>(null);
export const useStore = () => {
  const c = useContext(C);
  if (!c) throw new Error('store missing');
  return c;
};

const sleep = () => new Promise((r) => setTimeout(r, 0));

export function StoreProvider({ ds, children }: { ds: Dataset; children: React.ReactNode }) {
  const stateRef = useRef<CareerState | null>(null);
  const [version, setVersion] = useState(0);
  const [ui, setUiState] = useState<UiState>({ screen: 'home', series: 'CUP', eventId: null, watch: false, teamId: null, driverId: null });
  const [sim, setSim] = useState<SimProgress | null>(null);
  const simRef = useRef<SimProgress | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const lastSave = useRef(0);

  const bump = () => setVersion((v) => v + 1);
  const persist = useCallback((immediate = false) => {
    const s = stateRef.current;
    if (!s) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    const run = () => {
      lastSave.current = Date.now();
      putSave(stateRef.current!, 'auto').catch((e) => console.error('save failed', e));
    };
    if (immediate) run();
    else saveTimer.current = window.setTimeout(run, 600);
  }, []);

  const notify = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((t) => (t === m ? null : t)), 4200);
  }, []);

  const setUi = useCallback((p: Partial<UiState>) => setUiState((u) => ({ ...u, ...p })), []);
  const go = useCallback((screen: Screen, p: Partial<UiState> = {}) => {
    setUiState((u) => ({ ...u, watch: false, ...p, screen }));
    window.scrollTo?.({ top: 0 });
  }, []);

  const mutate = useCallback(
    (fn: (s: CareerState) => void, opts: { save?: boolean } = {}) => {
      const s = stateRef.current;
      if (!s) return 'No career loaded.';
      try {
        fn(s);
        s.updatedAt = new Date().toISOString();
      } catch (e) {
        return (e as Error).message;
      }
      bump();
      if (opts.save !== false) persist();
      return null;
    },
    [persist],
  );

  const checkpoint = useCallback(async (label: string) => {
    if (stateRef.current) await putCheckpoint(stateRef.current, label).catch((e) => console.error(e));
  }, []);

  const atomic = useCallback(
    async (fn: (d: CareerState) => void, opts: { checkpoint?: string } = {}) => {
      const s = stateRef.current;
      if (!s) return 'No career loaded.';
      if (simRef.current) return 'Wait for the simulation to stop.';
      const draft = structuredClone(s);
      try {
        fn(draft);
      } catch (e) {
        return (e as Error).message;
      }
      if (opts.checkpoint) await checkpoint(opts.checkpoint);
      draft.updatedAt = new Date().toISOString();
      stateRef.current = draft;
      bump();
      persist();
      return null;
    },
    [checkpoint, persist],
  );

  const load = useCallback(
    (s: CareerState | null) => {
      stateRef.current = s;
      if (s) {
        setUiState((u) => ({ ...u, screen: 'home', eventId: null, watch: false, series: s.playerOrgId ? (Object.values(s.entries).find((e) => e.orgId === s.playerOrgId && e.active)?.series ?? 'CUP') : 'CUP' }));
        persist(true);
      }
      bump();
    },
    [persist],
  );

  const runLoop = useCallback(
    async (label: string, total: number, cond: () => boolean, doStep: () => { stop?: string; current?: string }) => {
      const s = stateRef.current;
      if (!s || simRef.current) return;
      const prog: SimProgress = { label, done: 0, total: Math.max(1, total), current: '', cancel: false };
      simRef.current = prog;
      setSim({ ...prog });
      let lastPaint = performance.now();
      try {
        while (cond()) {
          if (simRef.current.cancel) {
            notify('Simulation stopped at a committed boundary.');
            break;
          }
          const r = doStep();
          prog.done++;
          if (r.current) prog.current = r.current;
          if (r.stop) {
            notify(r.stop);
            break;
          }
          if (performance.now() - lastPaint > 60) {
            setSim({ ...prog });
            bump();
            await sleep();
            lastPaint = performance.now();
          }
          if (Date.now() - lastSave.current > 2500) persist(true);
        }
      } catch (e) {
        notify(`Simulation error: ${(e as Error).message}`);
        console.error(e);
      } finally {
        simRef.current = null;
        setSim(null);
        bump();
        persist(true);
      }
    },
    [notify, persist],
  );

  const runSim = useCallback(
    async (t: SimTarget, opts: { ignoreDecisions?: boolean } = {}) => {
      const s = stateRef.current;
      if (!s) return;
      const targetIdx = t.eventId ? s.calendar.findIndex((e) => e.id === t.eventId) : s.calendar.length;
      const total = s.calendar.slice(0, targetIdx).filter((e) => !s.results[e.id]).length + 8;
      await checkpoint(`Before: ${t.label}`);
      await runLoop(t.label, total, () => beforeTarget(stateRef.current!, t), () => {
        const o = step(stateRef.current!, ds, opts);
        if (o.kind === 'paused') return { stop: `Paused: ${o.reasons.join(' ')}` };
        if (o.kind === 'done') return { stop: 'Season complete.' };
        if (o.kind === 'race') return { current: eventById(stateRef.current!, o.eventId)?.name ?? '' };
        return { current: `Week ${o.week} closed` };
      });
    },
    [checkpoint, ds, runLoop],
  );

  const runWeek = useCallback(async () => {
    const s = stateRef.current;
    if (!s || simRef.current) return;
    const w = s.week;
    let paused = false;
    await runLoop(`Week ${w}`, s.calendar.filter((e) => e.week === w && !s.results[e.id]).length + 1, () => !paused && stateRef.current!.week === w && stateRef.current!.phase === 'season', () => {
      const out = advanceWeek(stateRef.current!, ds);
      const p = out.find((o) => o.kind === 'paused');
      paused = true;
      if (p && p.kind === 'paused') return { stop: `Paused before ${eventById(stateRef.current!, p.eventId)?.name}: ${p.reasons.join(' ')}` };
      return {};
    });
  }, [ds, runLoop]);

  const watchEvent = useCallback(
    async (eventId: string) => {
      const s = stateRef.current;
      if (!s) return;
      if (!s.results[eventId]) {
        const ev = eventById(s, eventId)!;
        await runSim({ label: `Run up to ${ev.name}`, eventId, series: ev.series });
        const st = stateRef.current!;
        const next = st.calendar.find((e) => !st.results[e.id]);
        if (!next || next.id !== eventId) return; // paused or cancelled
        const err = mutate((x) => {
          commitEvent(x, ds, eventId);
        });
        if (err) {
          notify(err);
          return;
        }
      }
      const evx = eventById(stateRef.current!, eventId);
      go('race', { eventId, watch: true, ...(evx ? { series: evx.series } : {}) });
    },
    [ds, go, mutate, notify, runSim],
  );

  const cancelSim = useCallback(() => {
    if (simRef.current) simRef.current.cancel = true;
  }, []);

  /** Save in this browser and download the career as a .json file. */
  const saveNow = useCallback(async () => {
    const s = stateRef.current;
    if (!s) return;
    const file = downloadSave(s); // start the download first, inside the click
    let stored = true;
    try {
      await putSave(s, 'manual');
    } catch {
      stored = false;
    }
    const msg = await file;
    notify(stored ? `Saved. ${msg}` : `Browser storage is unavailable. ${msg}`);
  }, [notify]);

  const value = useMemo<Ctx>(
    () => ({ ds, state: stateRef.current, version, ui, setUi, go, mutate, atomic, load, sim, runSim, runWeek, watchEvent, cancelSim, checkpoint, saveNow, toast, notify }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ds, version, ui, sim, toast],
  );
  return <C.Provider value={value}>{children}</C.Provider>;
}

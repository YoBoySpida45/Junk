import { numberFont } from './numberStyle';
import { BerArt, useBerFor } from './berArt';
import React, { useMemo, useState } from 'react';
import {
  CareerState,
  Dataset,
  Driver,
  driverOvr,
  Entry,
  fmtMoney,
  Livery,
  profileFor,
  SERIES,
  SeriesId,
} from '../engine';
import { useStore } from './store';

export const SERIES_SHORT: Record<SeriesId, string> = { CUP: 'Cup', OREILLY: 'O’Reilly', TRUCK: 'Truck', ARCA: 'ARCA' };

export function seriesName(state: CareerState, ds: Dataset, s: SeriesId) {
  return profileFor(state, ds, s).seriesName;
}

export function money(k: number) {
  return fmtMoney(k);
}

/**
 * One kit's cell of a BIG EVIL sprite sheet, fitted inside the given box
 * (SVG units) at its own proportions and centered. The viewport is sized to
 * the cell exactly, so nothing else on the sheet can show around it.
 */
export function BerCell({ ber, x = 0, y = 0, w, h }: { ber: BerArt; x?: number; y?: number; w: number; h: number }) {
  const k = Math.min(w / ber.w, h / ber.h);
  const iw = ber.w * k;
  const ih = ber.h * k;
  return (
    <svg x={x + (w - iw) / 2} y={y + (h - ih) / 2} width={iw} height={ih} viewBox={`${ber.x} ${ber.y} ${ber.w} ${ber.h}`} preserveAspectRatio="none" overflow="hidden" aria-hidden="true">
      <image href={ber.href} x={0} y={0} width={ber.sheetW} height={ber.sheetH} />
    </svg>
  );
}

export function NumChip({ number, livery, title, series, entry }: { number?: string; livery?: Livery; title?: string; series?: SeriesId; entry?: Entry | null }) {
  const num = number ?? entry?.number ?? '';
  const art = useBerFor(entry);
  const ber = art && entry?.number === num ? art : null; // a renumbered car or an old result keeps its own number
  const liv = entry?.livery ?? livery;
  const ser = entry?.series ?? series;
  const style: React.CSSProperties = liv
    ? { background: liv.primary, color: liv.numberFill, ['--numstroke' as string]: liv.numberStroke }
    : { background: '#333', color: '#fff' };
  if (ber) {
    return (
      <span className="numchip ber" style={{ background: liv?.primary ?? '#333' }} title={title ?? `Car #${num} · number art by BIG EVIL Racing`} aria-label={`Car number ${num}`}>
        <svg viewBox="0 0 40 24" width="100%" height="100%" aria-hidden="true"><BerCell ber={ber} x={1} y={1} w={38} h={22} /></svg>
      </span>
    );
  }
  if (ser) style.fontFamily = numberFont(ser);
  return (
    <span className="numchip" style={style} title={title ?? `Car #${num}`} aria-label={`Car number ${num}`}>
      {num}
    </span>
  );
}

export function DriverName({ d, short }: { d: Driver | undefined; short?: boolean }) {
  if (!d) return <span className="muted">—</span>;
  return (
    <span>
      {d.name}
      {d.fictional && !short ? (
        <span className="chip fict" style={{ marginLeft: 4 }} title={d.generatedNote ?? 'Generated fictional driver'}>
          fictional
        </span>
      ) : null}
      {d.retired ? <span className="chip warn" style={{ marginLeft: 4 }}>retired</span> : null}
    </span>
  );
}

export function DriverLink({ id, short }: { id: string | null | undefined; short?: boolean }) {
  const { state, go } = useStore();
  const d = id ? state?.drivers[id] : undefined;
  if (!d) return <span className="muted">—</span>;
  return (
    <a
      href="#"
      onClick={(e) => {
        e.preventDefault();
        go('rosters', { driverId: d.id, teamId: null });
      }}
    >
      <DriverName d={d} short={short} />
    </a>
  );
}

export function TeamLink({ orgId }: { orgId: string }) {
  const { state, go } = useStore();
  const o = state?.orgs[orgId];
  if (!o) return <span className="muted">—</span>;
  return (
    <a
      href="#"
      onClick={(e) => {
        e.preventDefault();
        go('rosters', { teamId: o.id, driverId: null });
      }}
    >
      {o.name}
      {o.fictional ? <span className="chip fict" style={{ marginLeft: 4 }}>fictional</span> : null}
    </a>
  );
}

export function Ovr({ d, series }: { d: Driver; series?: SeriesId }) {
  const v = driverOvr(d, series ?? d.homeSeries);
  return <b className="mono" title={`OVR in ${series ?? d.homeSeries}`}>{v}</b>;
}

export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[]; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map((i) => (
        <button key={i.id} role="tab" aria-selected={value === i.id} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

export function SeriesTabs({ value, onChange }: { value: SeriesId; onChange: (s: SeriesId) => void }) {
  return <Tabs label="Series" value={value} onChange={onChange} items={SERIES.map((s) => ({ id: s, label: SERIES_SHORT[s] }))} />;
}

export type SortDir = 1 | -1;
export function useSort<K extends string>(initial: K, dir: SortDir = 1) {
  const [key, setKey] = useState<K>(initial);
  const [d, setD] = useState<SortDir>(dir);
  const toggle = (k: K) => {
    if (k === key) setD((x) => (x === 1 ? -1 : 1));
    else {
      setKey(k);
      setD(1);
    }
  };
  const Th = ({ k, children, num, className }: { k: K; children: React.ReactNode; num?: boolean; className?: string }) => (
    <th aria-sort={key === k ? (d === 1 ? 'ascending' : 'descending') : 'none'} className={[num ? 'num' : '', className ?? ''].filter(Boolean).join(' ') || undefined}>
      <button onClick={() => toggle(k)}>
        {children}
        {key === k ? (d === 1 ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  );
  return { key, dir: d, toggle, Th };
}

export function sortBy<T>(rows: T[], f: (r: T) => number | string, dir: SortDir) {
  return [...rows].sort((a, b) => {
    const x = f(a);
    const y = f(b);
    if (x < y) return -dir;
    if (x > y) return dir;
    return 0;
  });
}

export function Bar({ v, max = 100, label }: { v: number; max?: number; label?: string }) {
  return (
    <div className="bar" role="meter" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
      <i style={{ width: `${Math.max(0, Math.min(100, (v / max) * 100))}%` }} />
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h2>{title}</h2>
          <button className="btn small ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function entriesFor(state: CareerState, series: SeriesId, activeOnly = true): Entry[] {
  return Object.values(state.entries)
    .filter((e) => e.series === series && (!activeOnly || e.active))
    .sort((a, b) => Number(a.number) - Number(b.number) || a.number.length - b.number.length || a.id.localeCompare(b.id));
}

export function numberArtKey(state: CareerState, e: Entry) {
  return `${state.startEra}|${e.series}|${state.orgs[e.orgId]?.name ?? e.orgId}|${e.number}`;
}

export function BerLink({ ber }: { ber: { url: string | null; title: string | null; match: string | null } | null | undefined }) {
  if (!ber || !ber.url) return <span className="muted small">No BER reference (unavailable)</span>;
  return (
    <a href={ber.url} target="_blank" rel="noreferrer noopener" className="small">
      BER reference: {ber.title ?? 'paint scheme'}{ber.match ? ` (${ber.match.replace(/_/g, ' ')})` : ''} ↗
    </a>
  );
}

export function useEntryOf(state: CareerState | null) {
  return useMemo(() => {
    const m = new Map<string, Entry>();
    if (!state) return m;
    for (const e of Object.values(state.entries)) m.set(e.id, e);
    return m;
  }, [state]);
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="muted">{children}</p>;
}

export function playerEntries(state: CareerState): Entry[] {
  if (!state.playerOrgId) return [];
  return Object.values(state.entries).filter((e) => e.orgId === state.playerOrgId && e.active);
}

/** Two-step button: an in-page confirmation (browser dialogs are blocked in embeds). */
export function ConfirmButton({ label, question, onConfirm, className = 'btn small ghost' }: { label: string; question: string; onConfirm: () => void | Promise<void>; className?: string }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button className={className} onClick={() => setAsk(true)}>{label}</button>;
  return (
    <span className="confirmrow" role="group" aria-label={question}>
      <span className="small">{question}</span>
      <button className="btn small danger" autoFocus onClick={async () => { setAsk(false); await onConfirm(); }}>Yes</button>
      <button className="btn small" onClick={() => setAsk(false)}>Cancel</button>
    </span>
  );
}

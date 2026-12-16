import React, { useEffect, useState } from 'react';
import { SERIES } from '../engine';
import { getKv, loadSave } from '../storage/idb';
import { SERIES_SHORT } from './common';
import { Screen, useStore } from './store';
import { Start } from './screens/Start';
import { Home } from './screens/Home';
import { CalendarScreen } from './screens/Calendar';
import { RaceCenter } from './screens/Race';
import { StandingsScreen } from './screens/Standings';
import { Rosters } from './screens/Rosters';
import { HistoryScreen } from './screens/History';
import { EditorScreen } from './screens/Editor';
import { Office } from './screens/Office';
import { Contracts } from './screens/Contracts';
import { Sponsors } from './screens/Sponsors';
import { RD } from './screens/RD';
import { Saves } from './screens/Saves';
import { ThemeButton, useTheme } from './theme';

interface NavItem {
  id: Screen;
  label: string;
  ico: string;
  gm?: boolean;
}
const NAV: NavItem[] = [
  { id: 'home', label: 'Home', ico: '⌂' },
  { id: 'calendar', label: 'Calendar', ico: '▦' },
  { id: 'race', label: 'Race Center', ico: '⚑' },
  { id: 'standings', label: 'Standings', ico: '≡' },
  { id: 'rosters', label: 'Rosters', ico: '☰' },
  { id: 'history', label: 'History', ico: '⌛' },
  { id: 'editor', label: 'Editor', ico: '✎' },
  { id: 'office', label: 'Office', ico: '$', gm: true },
  { id: 'contracts', label: 'Contracts', ico: '✍', gm: true },
  { id: 'sponsors', label: 'Sponsors', ico: '★', gm: true },
  { id: 'rd', label: 'R&D', ico: '⚙', gm: true },
  { id: 'saves', label: 'Saves', ico: '⤓' },
];
const MOBILE_MAIN: Screen[] = ['home', 'calendar', 'race', 'standings'];

export function App() {
  const { state, ui, load, sim, cancelSim, toast } = useStore();
  const { mode } = useTheme();
  const [boot, setBoot] = useState(true);

  // Resume the last played save at its exact race/offseason phase.
  useEffect(() => {
    (async () => {
      try {
        const last = await getKv<string>('lastSave');
        if (last) {
          const s = await loadSave(last);
          if (s) load(s);
        }
      } catch (e) {
        console.warn('resume failed', e);
      }
      setBoot(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new or loaded career opens at the top of its home screen.
  useEffect(() => {
    window.scrollTo?.({ top: 0 });
  }, [state?.saveId]);

  const era = state?.rulesEra ?? state?.startEra ?? 2026;
  const cls = `app era-${era} series-${ui.series} mode-${mode}`;
  if (boot) return <div className={cls} style={{ placeItems: 'center' }}><p className="muted">Loading…</p></div>;
  if (!state)
    return (
      <div className={cls}>
        <div className="startbar"><ThemeButton /></div>
        <Start />
        {toast ? (
          <div className="toast" role="status" aria-live="polite">
            {toast}
          </div>
        ) : null}
      </div>
    );
  return (
    <div className={cls}>
      <Shell />
      {sim ? (
        <div className="overlay" role="alertdialog" aria-modal="true" aria-label="Simulation in progress">
          <div className="modal">
            <h2>Simulating</h2>
            <p className="small">{sim.label}</p>
            <div className="progress" aria-hidden>
              <div style={{ width: `${Math.min(100, (sim.done / sim.total) * 100)}%` }} />
            </div>
            <p className="small muted" aria-live="polite">
              {sim.done} / ~{sim.total} steps · {sim.current}
            </p>
            <button className="btn danger" onClick={cancelSim} autoFocus>
              Cancel after this step
            </button>
          </div>
        </div>
      ) : null}
      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function Shell() {
  const { state, ui, setUi, go, saveNow } = useStore();
  const [more, setMore] = useState(false);
  const s = state!;
  const nav = NAV.filter((n) => !n.gm || s.mode === 'gm');
  const Screen = SCREENS[ui.screen];
  const yearLabel = s.year === s.rulesEra ? `${s.year}` : `${s.year} · ${s.rulesEra} rules`;
  return (
    <>
      <header className="topbar">
        <div className="brand">
          Stock Car Season Sim
          <small>{s.mode === 'gm' ? `GM · ${s.orgs[s.playerOrgId ?? '']?.name ?? ''}` : 'Watch mode · commissioner'}</small>
        </div>
        <span className="yearchip" title={`Running year ${s.year}; rules and look from ${s.rulesEra} (career started ${s.startEra})`}>
          {yearLabel}
          {s.phase === 'offseason' ? ' · Offseason' : ` · Wk ${Math.min(s.week, 40)}`}
        </span>
        <div className="switcher" role="group" aria-label="Series">
          {SERIES.map((x) => (
            <button key={x} aria-pressed={ui.series === x} onClick={() => setUi({ series: x })}>
              {SERIES_SHORT[x]}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <ThemeButton />
        <button className="btn small ghost" style={{ color: 'inherit' }} onClick={saveNow} title="Save in this browser and download a .json save file">
          Save
        </button>
      </header>
      <div className="layout">
        <nav className="sidenav" aria-label="Main">
          {nav.map((n, i) => (
            <React.Fragment key={n.id}>
              {n.gm && !nav[i - 1]?.gm ? <div className="navsep">General manager</div> : null}
              {n.id === 'saves' ? <div className="navsep">Career</div> : null}
              <button aria-current={ui.screen === n.id ? 'page' : undefined} onClick={() => go(n.id)}>
                <span aria-hidden>{n.ico}</span>
                {n.label}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <main className="main" id="main">
          <Screen />
        </main>
      </div>
      <nav className="bottomnav" aria-label="Main (mobile)">
        {MOBILE_MAIN.map((id) => {
          const n = NAV.find((x) => x.id === id)!;
          return (
            <button key={id} aria-current={ui.screen === id ? 'page' : undefined} onClick={() => { setMore(false); go(id); }}>
              <span className="ico" aria-hidden>{n.ico}</span>
              {n.label.replace(' Center', '')}
            </button>
          );
        })}
        <button aria-expanded={more} aria-current={!MOBILE_MAIN.includes(ui.screen) ? 'page' : undefined} onClick={() => setMore((m) => !m)}>
          <span className="ico" aria-hidden>⋯</span>More
        </button>
      </nav>
      {more ? (
        <div className="moresheet" role="menu">
          {nav
            .filter((n) => !MOBILE_MAIN.includes(n.id))
            .map((n) => (
              <button key={n.id} role="menuitem" className="btn" onClick={() => { setMore(false); go(n.id); }}>
                {n.label}
              </button>
            ))}
        </div>
      ) : null}
    </>
  );
}

const SCREENS: Record<Screen, () => React.ReactElement | null> = {
  home: Home,
  calendar: CalendarScreen,
  race: RaceCenter,
  standings: StandingsScreen,
  rosters: Rosters,
  history: HistoryScreen,
  editor: EditorScreen,
  office: Office,
  contracts: Contracts,
  sponsors: Sponsors,
  rd: RD,
  saves: Saves,
};

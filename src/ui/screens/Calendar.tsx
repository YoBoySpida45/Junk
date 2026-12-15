import React, { useEffect, useRef } from 'react';
import { CUP_OFF_WEEKS, eventsByWeek, LAST_WEEK, SERIES } from '../../engine';
import { SERIES_SHORT, seriesName } from '../common';
import { useStore } from '../store';

export function CalendarScreen() {
  const { ds, state, go, watchEvent } = useStore();
  const s = state!;
  const byWeek = eventsByWeek(s.calendar);
  const cur = useRef<HTMLDivElement>(null);
  useEffect(() => {
    cur.current?.scrollIntoView?.({ block: 'center' });
  }, []);
  const weeks = Array.from({ length: LAST_WEEK }, (_, i) => i + 1);
  return (
    <>
      <div className="page-title">
        <div>
          <h1>{s.year} Calendar</h1>
          <div className="muted small">Shared four-series calendar · one tile per series per week</div>
        </div>
        <span className="chip sim" title="No verified event-level schedule ships with the CSV">Simulated calendar — race counts and cut points from the CSV</span>
      </div>
      <div className="week" aria-hidden style={{ marginBottom: '.4rem' }}>
        <span />
        {SERIES.map((x) => <b key={x} className="small">{seriesName(s, ds, x)}</b>)}
      </div>
      <div className="weeks">
        {weeks.map((w) => {
          const evs = byWeek.get(w) ?? [];
          const current = s.phase === 'season' && w === s.week;
          return (
            <div key={w} className={`week${current ? ' current' : ''}`} ref={current ? cur : undefined}>
              <div className="wk">
                Wk {w}
                <span className="tiny" style={{ fontWeight: 400 }}>{evs[0]?.date ?? ''}</span>
              </div>
              {SERIES.map((x) => {
                const list = evs.filter((e) => e.series === x);
                if (!list.length)
                  return (
                    <div key={x} className={`tile off s-${x}`}>
                      <span className="tiny">{SERIES_SHORT[x]}</span>
                      <span className="small">{x === 'CUP' && CUP_OFF_WEEKS.includes(w) ? 'Off week' : 'No race'}</span>
                    </div>
                  );
                return (
                  <div key={x} className={`tile s-${x}${list.every((e) => s.results[e.id]) ? ' done' : ''}`}>
                    {list.map((e) => {
                      const rec = s.results[e.id];
                      const win = rec?.result.cars[0];
                      return (
                        <button key={e.id} onClick={() => go('race', { eventId: e.id, series: e.series })} aria-label={`${e.name}${rec ? ', complete' : ''}`}>
                          <div className="tiny muted">{SERIES_SHORT[x]} · {e.kind === 'points' ? `R${e.raceIndex}` : e.kind}</div>
                          <div className="small" style={{ fontWeight: 700 }}>{e.name}</div>
                          {win ? <div className="small win">🏁 #{win.number} {s.drivers[win.driverId]?.name}{rec.influence.length ? ' ✎' : ''}</div> : null}
                        </button>
                      );
                    })}
                    {!list.every((e) => s.results[e.id]) && list[0] === s.calendar.find((e) => !s.results[e.id]) ? (
                      <button className="btn small primary" onClick={() => watchEvent(list[0].id)}>
                        Watch
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}

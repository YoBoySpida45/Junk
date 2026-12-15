import React, { useState } from 'react';
import { formatLabel, isPlayerOrg, profileFor, standings } from '../../engine';
import { NumChip, seriesName, SeriesTabs, sortBy, Tabs, useSort } from '../common';
import { useStore } from '../store';

const TAG_CHIP: Record<string, string> = { champion: 'good', finalist: 'good', alive: 'good', qualified: 'good', eliminated: 'bad', out: '', regular: '', ineligible: 'warn' };

export function StandingsScreen() {
  const { ds, state, ui, setUi } = useStore();
  const s = state!;
  const [tab, setTab] = useState<'driver' | 'owner' | 'playoff' | 'rules'>('driver');
  const p = profileFor(s, ds, ui.series);
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Standings</h1>
          <div className="muted small">{seriesName(s, ds, ui.series)} · {s.year} · {formatLabel(p)}</div>
        </div>
      </div>
      <SeriesTabs value={ui.series} onChange={(x) => setUi({ series: x })} />
      <Tabs label="Ledger" value={tab} onChange={setTab} items={[{ id: 'driver', label: 'Driver' }, { id: 'owner', label: 'Owner' }, { id: 'playoff', label: 'Postseason' }, { id: 'rules', label: 'Rules registry' }]} />
      {tab === 'driver' || tab === 'owner' ? <LedgerTable kind={tab} /> : tab === 'playoff' ? <Postseason /> : <Registry />}
    </>
  );
}

function LedgerTable({ kind }: { kind: 'driver' | 'owner' }) {
  const { ds, state, ui, go } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  const l = s.ledgers[ui.series][kind];
  const rows = standings(p, l);
  type K = 'rank' | 'pts' | 'wins' | 'top5' | 'top10' | 'starts' | 'led' | 'avg' | 'stage' | 'ppts' | 'name';
  const { Th, key, dir } = useSort<K>('rank');
  const sorted = sortBy(
    rows,
    (r) => {
      const c = r.c;
      switch (key) {
        case 'rank': return r.rank;
        case 'pts': return -c.points;
        case 'wins': return -c.wins;
        case 'top5': return -c.top5;
        case 'top10': return -c.top10;
        case 'starts': return -c.starts;
        case 'led': return -c.lapsLed;
        case 'avg': return c.starts ? c.sumFinish / c.starts : 99;
        case 'stage': return -c.stageWins;
        case 'ppts': return -c.playoffPoints;
        case 'name': return c.name;
      }
    },
    dir,
  );
  const cutRank = l.post.status === 'regular' && p.format !== 'cumulative' ? p.qualifiers : 0;
  const leader = rows[0]?.c.points ?? 0;
  const races = s.calendar.filter((e) => e.series === ui.series && e.kind === 'points').length;
  const showPlayoff = p.playoffPerWin > 0 || p.playoffPerStageWin > 0;
  return (
    <section className="card">
      <h2>{kind === 'driver' ? 'Driver' : 'Owner'} points</h2>
      {!rows.length ? <p className="muted">No points yet.</p> : null}
      <div className="tblwrap">
        <table className="tbl">
          <thead>
            <tr>
              <Th k="rank">Pos</Th>
              <th>#</th>
              <Th k="name">{kind === 'driver' ? 'Driver' : 'Entry'}</Th>
              <Th k="pts" num>Pts</Th>
              <th className="num">Behind</th>
              <Th k="starts" num>Starts</Th>
              <Th k="wins" num>Wins</Th>
              <Th k="top5" num>T5</Th>
              <Th k="top10" num>T10</Th>
              {p.stage ? <Th k="stage" num>Stg W</Th> : null}
              <Th k="led" num>Led</Th>
              <Th k="avg" num>Avg</Th>
              {showPlayoff ? <Th k="ppts" num>PO pts</Th> : null}
              <th>Status</th>
              {cutRank ? <th className="num">± cut</th> : null}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const c = r.c;
              const ent = kind === 'owner' ? s.entries[c.id] : undefined;
              const mine = s.mode === 'gm' && (kind === 'owner' ? ent && isPlayerOrg(s, ent.orgId) : Object.values(s.entries).some((e) => e.active && e.series === ui.series && e.driverId === c.id && isPlayerOrg(s, e.orgId)));
              const lowPart = kind === 'owner' && c.starts < races / 2;
              const cls = [mine ? 'mine' : '', key === 'rank' && r.rank === cutRank ? 'cut' : '', 'clickable'].filter(Boolean).join(' ');
              return (
                <tr key={c.id} className={cls} onClick={() => (kind === 'driver' ? go('rosters', { driverId: c.id, teamId: null }) : ent && go('rosters', { teamId: ent.orgId, driverId: null }))}>
                  <td className="num">{r.rank}</td>
                  <td><NumChip number={c.number} livery={ent?.livery ?? Object.values(s.entries).find((e) => e.series === ui.series && e.number === c.number && e.active)?.livery} /></td>
                  <td>
                    {c.name}
                    {lowPart ? <span className="chip warn" title="Below half the races: point-fund eligibility flag" style={{ marginLeft: 4 }}>part-time</span> : null}
                  </td>
                  <td className="num"><b>{c.points}</b></td>
                  <td className="num muted">{r.rank === 1 ? '—' : c.points - leader}</td>
                  <td className="num">{c.starts}</td>
                  <td className="num">{c.wins}</td>
                  <td className="num">{c.top5}</td>
                  <td className="num">{c.top10}</td>
                  {p.stage ? <td className="num">{c.stageWins}</td> : null}
                  <td className="num">{c.lapsLed}</td>
                  <td className="num">{c.starts ? (c.sumFinish / c.starts).toFixed(1) : '—'}</td>
                  {showPlayoff ? <td className="num">{c.playoffPoints}</td> : null}
                  <td><span className={`chip ${TAG_CHIP[r.tag]}`}>{r.tag}{r.elimRound ? ` R${r.elimRound}` : ''}</span></td>
                  {cutRank ? <td className="num">{r.gapToCut === null ? '' : r.gapToCut > 0 ? `+${r.gapToCut}` : r.gapToCut}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cutRank ? <p className="tiny muted">Thick line marks the postseason cut ({cutRank}). {p.winnerTopN ? `Regular-season winners inside the top ${p.winnerTopN} get priority.` : ''}</p> : null}
    </section>
  );
}

function Postseason() {
  const { ds, state, ui } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  const [kind, setKind] = useState<'driver' | 'owner'>('driver');
  const l = s.ledgers[ui.series][kind];
  const post = l.post;
  const name = (id: string) => l.comps[id]?.name ?? id;
  return (
    <section className="card">
      <h2>Postseason</h2>
      <Tabs label="Ledger" value={kind} onChange={setKind} items={[{ id: 'driver', label: 'Driver' }, { id: 'owner', label: 'Owner' }]} />
      <p className="small">{formatLabel(p)}</p>
      {p.format === 'cumulative' ? <p className="muted">This series runs on cumulative season points: no postseason.</p> : null}
      {p.rounds.length ? (
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Round</th><th>Races</th><th className="num">Field</th><th className="num">Advance</th><th className="num">Reset base</th></tr></thead>
            <tbody>
              {p.rounds.map((r, i) => (
                <tr key={r.ruleId} className={post.status === 'playoffs' && post.roundIndex === i ? 'mine' : undefined}>
                  <td>{r.name}</td>
                  <td>{r.firstRace}–{r.lastRace}</td>
                  <td className="num">{r.qualifiers}</td>
                  <td className="num">{r.advance}</td>
                  <td className="num">{r.resetBase}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p>
        Status: <b>{post.status}</b>
        {post.champion ? <> · Champion: <b>{name(post.champion)}</b></> : null}
      </p>
      {post.qualifiers.length ? (
        <div className="grid cols-2">
          <div>
            <h3>Qualifiers and seeds</h3>
            <ol className="small">
              {[...post.qualifiers].sort((a, b) => (post.seeds[b] ?? 0) - (post.seeds[a] ?? 0)).map((id) => (
                <li key={id}>
                  {name(id)} — seed {post.seeds[id] ?? '—'}
                  {post.alive.includes(id) ? <span className="chip good" style={{ marginLeft: 4 }}>alive</span> : null}
                  {post.eliminated.find((e) => e.id === id) ? <span className="chip bad" style={{ marginLeft: 4 }}>out R{post.eliminated.find((e) => e.id === id)!.round}</span> : null}
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>Resets</h3>
            {l.resets.length ? (
              l.resets.map((r) => (
                <details key={r.eventId}>
                  <summary>After {s.calendar.find((e) => e.id === r.eventId)?.name ?? r.eventId}</summary>
                  <ul className="small">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                  <ul className="tiny">{r.items.slice(0, 40).map((it, i) => <li key={i}>{name(it.competitorId)}: {it.label} ({it.points >= 0 ? '+' : ''}{it.points})</li>)}</ul>
                </details>
              ))
            ) : (
              <p className="muted small">No resets yet.</p>
            )}
          </div>
        </div>
      ) : p.format !== 'cumulative' ? (
        <p className="muted">The field is set after race {p.regularSeasonRaces}.</p>
      ) : null}
    </section>
  );
}

function Registry() {
  const { ds, state, ui } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  return (
    <section className="card">
      <h2>Rules registry · {p.seriesName} ({s.startEra} rules)</h2>
      <p className="small">
        Finish points: {p.finish.slice(0, 10).join(', ')}{p.finish.length > 10 ? `, … (${p.finish.length} positions)` : ''}.
        {p.stage ? ` Stage points top ${p.stage.length}: ${p.stage.join(', ')}.` : ' No stage points.'}
        {p.duel ? ` Duel points: ${p.duel.join(', ')}.` : ''}
        {p.qualify ? ` Qualifying points: ${p.qualify.join(', ')}.` : ''} Tiebreak: {p.tiebreak}.
      </p>
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><th>Rule</th><th>Type</th><th>Status</th><th>Implementation</th><th>Source</th></tr></thead>
          <tbody>
            {p.registry.map((r) => (
              <tr key={r.type + r.ruleId}>
                <td className="mono small">{r.ruleId}</td>
                <td className="small">{r.type}</td>
                <td className="small">{r.status ?? '—'}</td>
                <td className="small" style={{ whiteSpace: 'normal', minWidth: 260 }}>{r.implemented}<div className="tiny muted">{r.details}</div></td>
                <td className="small">{r.sourceUrl ? <a href={r.sourceUrl} target="_blank" rel="noreferrer noopener">source ↗</a> : <span className="muted">unavailable</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

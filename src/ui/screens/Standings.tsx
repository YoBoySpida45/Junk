import React, { useState } from 'react';
import {
  byPoints,
  CareerState,
  Competitor,
  Entry,
  formatLabel,
  GridVia,
  isPlayerOrg,
  Ledger,
  playoffGrid,
  playoffTable,
  profileFor,
  racesRun,
  RuleProfile,
  seasonTable,
  SeriesId,
} from '../../engine';
import { NumChip, sortBy, Tabs, useSort } from '../common';
import { useStore } from '../store';

type View = 'season' | 'post' | 'rules';
type Kind = 'driver' | 'owner';

const VIA_LABEL: Record<GridVia, string> = { leader: 'Leader', win: 'Win', wildcard: 'Wild card', points: 'Points' };
const VIA_CHIP: Record<GridVia, string> = { leader: 'good', win: 'good', wildcard: 'sim', points: '' };

/** "Playoffs" for the elimination era, "Chase" for the Chase formats, null for season-long points. */
export function postLabel(p: RuleProfile): string | null {
  if (p.format === 'cumulative') return null;
  return p.format === 'elimination' ? 'Playoffs' : 'Chase';
}

export function StandingsScreen() {
  const { ds, state, ui } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  const post = postLabel(p);
  const started = s.ledgers[ui.series].driver.post.status !== 'regular';
  const [view, setView] = useState<View>(post && started ? 'post' : 'season');
  const [kind, setKind] = useState<Kind>('driver');
  const v: View = view === 'post' && !post ? 'season' : view;
  const items: { id: View; label: string }[] = [{ id: 'season', label: 'Season points' }];
  if (post) items.push({ id: 'post', label: post });
  items.push({ id: 'rules', label: 'Rules' });
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Standings</h1>
          <div className="muted small">{p.seriesName} · {s.year} · {formatLabel(p)}</div>
        </div>
      </div>
      <div className="standings-bar">
        <Tabs label="Standings view" value={v} onChange={setView} items={items} />
        {v !== 'rules' ? (
          <div className="seg" role="radiogroup" aria-label="Ledger">
            {(['driver', 'owner'] as Kind[]).map((k) => (
              <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
                {k === 'driver' ? 'Drivers' : 'Owners'}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {v === 'season' ? <SeasonView kind={kind} /> : v === 'post' ? <PostView kind={kind} /> : <Registry />}
    </>
  );
}

// ------------------------------------------------------------ helpers

function entryFor(s: CareerState, series: SeriesId, kind: Kind, c: Competitor): Entry | undefined {
  if (kind === 'owner') return s.entries[c.id];
  const ents = Object.values(s.entries).filter((e) => e.series === series && e.number === c.number);
  return ents.find((e) => e.active && e.driverId === c.id) ?? ents.find((e) => e.active) ?? ents[0];
}

function isMine(s: CareerState, series: SeriesId, kind: Kind, c: Competitor): boolean {
  if (s.mode !== 'gm') return false;
  if (kind === 'owner') {
    const e = s.entries[c.id];
    return !!e && isPlayerOrg(s, e.orgId);
  }
  return Object.values(s.entries).some((e) => e.active && e.series === series && e.driverId === c.id && isPlayerOrg(s, e.orgId));
}

function useRowNav(kind: Kind) {
  const { state, go } = useStore();
  const s = state!;
  return (c: Competitor) => {
    if (kind === 'driver') go('rosters', { driverId: c.id, teamId: null });
    else {
      const e = s.entries[c.id];
      if (e) go('rosters', { teamId: e.orgId, driverId: null });
    }
  };
}

function signed(n: number | null): string {
  if (n === null) return '';
  return n > 0 ? `+${n}` : String(n);
}

function Name({ c, kind, s }: { c: Competitor; kind: Kind; s: CareerState }) {
  // Owner rows show the entry and, underneath, who drove it most recently.
  const e = kind === 'owner' ? s.entries[c.id] : undefined;
  const d = e?.driverId ? s.drivers[e.driverId] : undefined;
  return (
    <>
      <span className="nm">{c.name}</span>
      {kind === 'owner' && d && d.name !== c.name ? <div className="tiny muted">{d.name}</div> : null}
    </>
  );
}

// ------------------------------------------------------------ season points

function SeasonView({ kind }: { kind: Kind }) {
  const { ds, state, ui } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  const l = s.ledgers[ui.series][kind];
  const rows = seasonTable(p, l);
  const nav = useRowNav(kind);
  type K = 'rank' | 'wins' | 'top5' | 'top10' | 'starts' | 'led' | 'avg' | 'stage' | 'name';
  const { Th, key, dir } = useSort<K>('rank');
  const sorted = sortBy(
    rows,
    (r) => {
      const c = r.c;
      switch (key) {
        case 'rank': return r.rank;
        case 'wins': return -c.wins;
        case 'top5': return -c.top5;
        case 'top10': return -c.top10;
        case 'starts': return -c.starts;
        case 'led': return -c.lapsLed;
        case 'avg': return c.starts ? c.sumFinish / c.starts : 99;
        case 'stage': return -c.stageWins;
        case 'name': return c.name;
      }
    },
    dir,
  );
  const leader = rows[0]?.c.seasonPoints ?? 0;
  const races = racesRun(l);
  const postName = postLabel(p);
  const inPost = new Set(l.post.qualifiers);
  const ineligible = Object.values(l.comps).filter((c) => !c.eligible && c.starts > 0).sort((a, b) => b.wins - a.wins || b.top5 - a.top5 || a.name.localeCompare(b.name));
  return (
    <section className="card">
      <div className="card-head">
        <h2>{kind === 'driver' ? 'Driver' : 'Owner'} points</h2>
        <span className="muted small">{races} of {p.scheduledRaces} races</span>
      </div>
      <p className="tiny muted">
        Every point scored on track this season, with no {postName ? `${postName.toLowerCase()} ` : ''}resets.
        {postName ? ` The ${postName} view has the title order.` : ''}
      </p>
      {!rows.length ? <p className="muted">No points yet.</p> : null}
      {rows.length ? (
        <div className="tblwrap">
          <table className="tbl standings">
            <thead>
              <tr>
                <Th k="rank">Pos</Th>
                <th>#</th>
                <Th k="name">{kind === 'driver' ? 'Driver' : 'Entry'}</Th>
                <th className="num">Pts</th>
                <th className="num">Gap</th>
                <Th k="wins" num>W</Th>
                <Th k="top5" num className="hide-sm">T5</Th>
                <Th k="top10" num>T10</Th>
                <Th k="starts" num className="hide-sm">Sts</Th>
                {p.stage ? <Th k="stage" num className="hide-sm">Stg W</Th> : null}
                <Th k="led" num className="hide-sm">Led</Th>
                <Th k="avg" num className="hide-sm">Avg</Th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const c = r.c;
                const champ = l.post.champion === c.id;
                const cls = [isMine(s, ui.series, kind, c) ? 'mine' : '', inPost.has(c.id) ? 'po' : '', 'clickable'].filter(Boolean).join(' ');
                const lowPart = kind === 'owner' && races > 4 && c.starts < races / 2;
                return (
                  <tr key={c.id} className={cls} onClick={() => nav(c)}>
                    <td className="num">{r.rank}</td>
                    <td><NumChip number={c.number} entry={entryFor(s, ui.series, kind, c)} /></td>
                    <td className="namecell">
                      <Name c={c} kind={kind} s={s} />
                      {champ ? <span className="chip good">Champion</span> : null}
                      {lowPart ? <span className="chip warn" title="Started fewer than half the races">part-time</span> : null}
                    </td>
                    <td className="num"><b>{c.seasonPoints}</b></td>
                    <td className="num muted">{r.rank === 1 ? '—' : c.seasonPoints - leader}</td>
                    <td className="num">{c.wins}</td>
                    <td className="num hide-sm">{c.top5}</td>
                    <td className="num">{c.top10}</td>
                    <td className="num hide-sm">{c.starts}</td>
                    {p.stage ? <td className="num hide-sm">{c.stageWins}</td> : null}
                    <td className="num hide-sm">{c.lapsLed}</td>
                    <td className="num hide-sm">{c.starts ? (c.sumFinish / c.starts).toFixed(1) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {inPost.size ? <p className="tiny muted"><span className="po-key" /> In the {postName}.</p> : null}
      {ineligible.length ? (
        <details className="ineligible">
          <summary>{ineligible.length} {kind === 'driver' ? 'drivers' : 'entries'} ran without scoring {p.seriesName} points</summary>
          <p className="tiny muted">They declared for points in another series (or a part-time entry was not entered for owner points), so their finishes score nothing here.</p>
          <table className="tbl">
            <thead><tr><th>#</th><th>{kind === 'driver' ? 'Driver' : 'Entry'}</th><th className="num">Sts</th><th className="num">W</th><th className="num">T5</th><th className="num">T10</th></tr></thead>
            <tbody>
              {ineligible.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => nav(c)}>
                  <td><NumChip number={c.number} entry={entryFor(s, ui.series, kind, c)} /></td>
                  <td>{c.name}</td>
                  <td className="num">{c.starts}</td>
                  <td className="num">{c.wins}</td>
                  <td className="num">{c.top5}</td>
                  <td className="num">{c.top10}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------ playoffs / Chase

function qualifyRule(p: RuleProfile, kind: Kind): string {
  const n = p.qualifiers;
  switch (p.format) {
    case 'elimination':
      return kind === 'owner'
        ? `${n} entries qualify: the regular-season points leader${p.ownerIncludesRsLeader ? '' : ' (if protected)'}, then race winners inside the top ${p.winnerTopN ?? n} in points, then points.`
        : `Win and you're in: a race win puts a driver in the field if they are inside the top ${p.winnerTopN ?? n} in points and attempt every race (up to three approved misses). ${p.protectLeader ? 'The regular-season points leader is locked in. ' : ''}More winners than spots are ranked by wins, then points. Open spots go to the highest-ranked winless drivers.`;
    case 'chase_wildcard':
      return `The top ${n - p.wildcards} in points make the Chase, plus ${p.wildcards} wild cards: the drivers ranked ${n - p.wildcards + 1}–${p.winnerTopN ?? 20} with the most wins (points break ties). Wins do not guarantee a spot otherwise.`;
    default:
      return `The top ${n} in points after race ${p.regularSeasonRaces} make the Chase. Wins do not reserve a spot; they only count toward seeding${p.seedPerWin ? ` (+${p.seedPerWin} per win)` : ''}.`;
  }
}

function PostView({ kind }: { kind: Kind }) {
  const { ds, state, ui } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  const l = s.ledgers[ui.series][kind];
  return l.post.status === 'regular' ? <Projection p={p} l={l} kind={kind} /> : <PostTable p={p} l={l} kind={kind} />;
}

function Projection({ p, l, kind }: { p: RuleProfile; l: Ledger; kind: Kind }) {
  const { state, ui } = useStore();
  const s = state!;
  const nav = useRowNav(kind);
  const name = postLabel(p)!;
  const grid = playoffGrid(p, l, false);
  const run = racesRun(l);
  const left = Math.max(0, p.regularSeasonRaces - run);
  const inGrid = new Set(grid.map((g) => g.id));
  const order = seasonOrder(p, l);
  // The last spot filled on points sets the cut line; with every spot taken by a win, the last spot does.
  const pointsSpots = grid.filter((g) => g.via === 'points');
  const cutComp = l.comps[(pointsSpots[pointsSpots.length - 1] ?? grid[grid.length - 1])?.id];
  const outside = order.filter((c) => !inGrid.has(c.id));
  const firstOut = outside[0];
  const bubble = outside.slice(0, 8);
  const minStarts = p.format === 'elimination' && kind === 'driver' ? Math.max(0, run - 3) : 0;
  const showVia = p.format === 'elimination' || p.format === 'chase_wildcard'; // points-only Chases need no reason column
  return (
    <section className="card">
      <div className="card-head">
        <h2>{name} picture</h2>
        <span className="muted small">{run ? (left ? `${left} race${left === 1 ? '' : 's'} to the cut` : 'Field set after this race') : 'Before the first race'}</span>
      </div>
      <p className="small">{qualifyRule(p, kind)}</p>
      {!run ? <p className="muted">The projection starts after the first race.</p> : (
        <div className="tblwrap">
          <table className="tbl standings">
            <thead>
              <tr>
                <th className="num">Spot</th>
                <th>#</th>
                <th>{kind === 'driver' ? 'Driver' : 'Entry'}</th>
                {showVia ? <th>In by</th> : null}
                <th className="num">Pts</th>
                <th className="num hide-sm">W</th>
                <th className="num">± cut</th>
                <th className="num hide-sm">Pts rank</th>
              </tr>
            </thead>
            <tbody>
              {grid.map((g, i) => {
                const c = l.comps[g.id];
                const last = i === grid.length - 1;
                const gap = g.via === 'points' && firstOut ? c.points - firstOut.points : null;
                return (
                  <tr key={g.id} className={[isMine(s, ui.series, kind, c) ? 'mine' : '', last ? 'cut' : '', 'clickable'].filter(Boolean).join(' ')} onClick={() => nav(c)}>
                    <td className="num">{i + 1}</td>
                    <td><NumChip number={c.number} entry={entryFor(s, ui.series, kind, c)} /></td>
                    <td className="namecell"><Name c={c} kind={kind} s={s} /></td>
                    {showVia ? <td>{g.via === 'points' ? <span className="muted small">Points</span> : <span className={`chip ${VIA_CHIP[g.via]}`} title={g.via === 'leader' ? 'Regular-season points leader' : undefined}>{VIA_LABEL[g.via]}{g.via === 'win' && c.wins > 1 ? ` ×${c.wins}` : ''}</span>}</td> : null}
                    <td className="num"><b>{c.points}</b></td>
                    <td className="num hide-sm">{c.wins}</td>
                    <td className="num">{gap === null ? <span className="muted">—</span> : signed(gap)}</td>
                    <td className="num hide-sm muted">{g.pointsRank}</td>
                  </tr>
                );
              })}
              {bubble.map((c) => {
                const rank = order.indexOf(c) + 1;
                const missed = minStarts && c.starts < minStarts;
                const winOutside = c.wins > 0 && p.format === 'elimination' && p.winnerTopN !== null && rank > p.winnerTopN;
                return (
                  <tr key={c.id} className={[isMine(s, ui.series, kind, c) ? 'mine' : '', 'out', 'clickable'].filter(Boolean).join(' ')} onClick={() => nav(c)}>
                    <td className="num muted">—</td>
                    <td><NumChip number={c.number} entry={entryFor(s, ui.series, kind, c)} /></td>
                    <td className="namecell"><Name c={c} kind={kind} s={s} /></td>
                    {showVia ? <td>
                      {missed ? <span className="chip warn" title={`Needs ${minStarts}+ starts so far`}>Missed races</span>
                        : winOutside ? <span className="chip warn">Win, outside top {p.winnerTopN}</span>
                        : c.wins ? <span className="muted small">{c.wins} W</span> : <span className="muted small">Out</span>}
                    </td> : null}
                    <td className="num">{c.points}</td>
                    <td className="num hide-sm">{c.wins}</td>
                    <td className="num bad-t">{cutComp ? signed(c.points - cutComp.points) : ''}</td>
                    <td className="num hide-sm muted">{rank}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {run ? <p className="tiny muted">If the regular season ended today. The thick line is the cut. "± cut" is the margin over the first driver out, or the deficit to the last driver in on points; winners and the leader are locked in (—).</p> : null}
      <FormatDetails p={p} l={l} />
    </section>
  );
}

/** Eligible competitors in points order (live, so it matches the projection). */
function seasonOrder(p: RuleProfile, l: Ledger): Competitor[] {
  return byPoints(p, l).filter((c) => c.eligible);
}

function PostTable({ p, l, kind }: { p: RuleProfile; l: Ledger; kind: Kind }) {
  const { state, ui } = useStore();
  const s = state!;
  const nav = useRowNav(kind);
  const name = postLabel(p)!;
  const { round, rows } = playoffTable(p, l);
  const post = l.post;
  const run = racesRun(l);
  const champ = post.champion ? l.comps[post.champion] : null;
  const elim = p.format === 'elimination';
  const lastAbove = rows.map((r) => r.state).lastIndexOf('above');
  const showLine = elim && rows.some((r) => r.state === 'below');
  const winsLabel = (c: Competitor) => (elim ? c.roundFinishes.filter((f) => f === 1).length : c.wins);
  let heading = name;
  let sub = '';
  if (post.status === 'complete') {
    heading = `${s.year} ${name} final`;
  } else if (round) {
    heading = round.name;
    const left = Math.max(0, round.lastRace - run);
    sub = elim && !round.final ? `Races ${round.firstRace}–${round.lastRace} · ${round.advance} advance · ${left ? `${left} race${left === 1 ? '' : 's'} left in the round` : 'round decided'}` : `${Math.max(0, p.scheduledRaces - run)} races left`;
  }
  return (
    <section className="card">
      <div className="card-head">
        <h2>{heading}</h2>
        {sub ? <span className="muted small">{sub}</span> : null}
      </div>
      {champ ? (
        <div className="champ-banner">
          <NumChip number={champ.number} entry={entryFor(s, ui.series, kind, champ)} />
          <div><div className="tiny muted">{s.year} {p.seriesName} {kind === 'owner' ? 'owner ' : ''}champion</div><b>{champ.name}</b></div>
        </div>
      ) : null}
      {elim && round && !round.final && post.status === 'playoffs' ? (
        <p className="small">A win in this round advances a driver automatically. The rest advance on points; the bottom {round.qualifiers - round.advance} are eliminated.</p>
      ) : null}
      {elim && round?.final && post.status === 'playoffs' ? <p className="small">The {post.finalists.length} finalists start level: the best finisher in the finale is champion.</p> : null}
      {!elim && post.status === 'playoffs' ? <p className="small">The {post.qualifiers.length} Chase drivers race for the title on points through the finale.</p> : null}
      <div className="tblwrap">
        <table className="tbl standings">
          <thead>
            <tr>
              <th className="num">Pos</th>
              <th>#</th>
              <th>{kind === 'driver' ? 'Driver' : 'Entry'}</th>
              <th className="num">Pts</th>
              <th>{elim ? 'Status' : 'Gap'}</th>
              <th className={`num${elim ? ' hide-sm' : ''}`}>{elim ? 'Rd W' : 'W'}</th>
              {elim && p.playoffPerWin ? <th className="num hide-sm">PO pts</th> : null}
              <th className="num hide-sm">Seed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const c = r.c;
              const cls = [isMine(s, ui.series, kind, c) ? 'mine' : '', showLine && i === lastAbove ? 'cut' : '', r.state === 'below' ? 'out' : '', 'clickable'].filter(Boolean).join(' ');
              return (
                <tr key={c.id} className={cls} onClick={() => nav(c)}>
                  <td className="num">{i + 1}</td>
                  <td><NumChip number={c.number} entry={entryFor(s, ui.series, kind, c)} /></td>
                  <td className="namecell"><Name c={c} kind={kind} s={s} /></td>
                  <td className="num"><b>{c.points}</b></td>
                  <td>
                    {r.state === 'champion' ? <span className="chip good">Champion</span>
                      : r.state === 'finalist' ? <span className="chip">{post.status === 'complete' ? `P${c.lastFinish ?? '—'} in finale` : 'Finalist'}</span>
                      : r.state === 'win' ? <span className="chip good">Clinched (win)</span>
                      : r.state === 'above' ? <span className="chip good">{r.gap === null ? 'Advancing' : `+${r.gap}`}</span>
                      : r.state === 'below' ? <span className="chip bad">{r.gap === null ? 'Below' : r.gap}</span>
                      : <span className="muted">{r.gap === null ? 'Leader' : r.gap}</span>}
                  </td>
                  <td className={`num${elim ? ' hide-sm' : ''}`}>{winsLabel(c)}</td>
                  {elim && p.playoffPerWin ? <td className="num hide-sm">{c.playoffPoints}</td> : null}
                  <td className="num hide-sm muted">{r.seed ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {showLine ? <p className="tiny muted">The thick line is the advancement line; gaps are points to it.</p> : null}
      {elim && post.eliminated.length ? <Eliminated p={p} l={l} kind={kind} /> : null}
      <FormatDetails p={p} l={l} />
    </section>
  );
}

function Eliminated({ p, l, kind }: { p: RuleProfile; l: Ledger; kind: Kind }) {
  const { state, ui } = useStore();
  const s = state!;
  const nav = useRowNav(kind);
  const byRound = new Map<number, Competitor[]>();
  for (const e of l.post.eliminated) {
    const c = l.comps[e.id];
    if (!c) continue;
    if (!byRound.has(e.round)) byRound.set(e.round, []);
    byRound.get(e.round)!.push(c);
  }
  return (
    <div className="elim">
      {[...byRound.entries()].sort((a, b) => b[0] - a[0]).map(([round, cs]) => (
        <details key={round}>
          <summary>Out in the {p.rounds[round - 1]?.name ?? `round ${round}`} ({cs.length})</summary>
          <ul className="plain">
            {cs.sort((a, b) => b.points - a.points).map((c) => (
              <li key={c.id} className="clickable" onClick={() => nav(c)}>
                <NumChip number={c.number} entry={entryFor(s, ui.series, kind, c)} /> {c.name} <span className="muted small">· {c.points} pts</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

function FormatDetails({ p, l }: { p: RuleProfile; l: Ledger }) {
  const { state } = useStore();
  const s = state!;
  const name = (id: string) => l.comps[id]?.name ?? id;
  return (
    <details className="fmt">
      <summary>Format and resets</summary>
      <p className="small">{formatLabel(p)}. Field set after race {p.regularSeasonRaces} of {p.scheduledRaces}.</p>
      {p.rounds.length ? (
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Round</th><th>Races</th><th className="num">Field</th><th className="num">Advance</th><th className="num">Reset</th></tr></thead>
            <tbody>
              {p.rounds.map((r, i) => (
                <tr key={r.ruleId} className={l.post.status === 'playoffs' && l.post.roundIndex === i ? 'mine' : undefined}>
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
      {l.resets.length ? (
        l.resets.map((r) => (
          <details key={r.eventId}>
            <summary className="small">After {s.calendar.find((e) => e.id === r.eventId.split(':')[0])?.name ?? r.eventId}</summary>
            <ul className="small">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            <ul className="tiny">{r.items.slice(0, 40).map((it, i) => <li key={i}>{name(it.competitorId)}: {it.label} ({it.points >= 0 ? '+' : ''}{it.points})</li>)}</ul>
          </details>
        ))
      ) : (
        <p className="muted small">No resets yet.</p>
      )}
    </details>
  );
}

// ------------------------------------------------------------ rules

function Registry() {
  const { ds, state, ui } = useStore();
  const s = state!;
  const p = profileFor(s, ds, ui.series);
  return (
    <section className="card">
      <h2>Rules · {p.seriesName} ({s.startEra} rules)</h2>
      <p className="small">
        Finish points: {p.finish.slice(0, 10).join(', ')}{p.finish.length > 10 ? `, … (${p.finish.length} positions)` : ''}.
        {p.stage ? ` Stage points top ${p.stage.length}: ${p.stage.join(', ')}.` : ' No stage points.'}
        {p.duel ? ` Duel points: ${p.duel.join(', ')}.` : ''}
        {p.qualify ? ` Qualifying points: ${p.qualify.join(', ')}.` : ''} Tiebreak: {p.tiebreak}.
      </p>
      {postLabel(p) ? <p className="small"><b>{postLabel(p)} qualifying:</b> {qualifyRule(p, 'driver')}</p> : <p className="small">Season-long points: the points leader after the finale is champion.</p>}
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><th>Rule</th><th>Type</th><th className="hide-sm">Status</th><th>Implementation</th><th className="hide-sm">Source</th></tr></thead>
          <tbody>
            {p.registry.map((r) => (
              <tr key={r.type + r.ruleId}>
                <td className="mono small">{r.ruleId}</td>
                <td className="small">{r.type}</td>
                <td className="small hide-sm">{r.status ?? '—'}</td>
                <td className="small" style={{ whiteSpace: 'normal', minWidth: 220 }}>{r.implemented}<div className="tiny muted">{r.details}</div></td>
                <td className="small hide-sm">{r.sourceUrl ? <a href={r.sourceUrl} target="_blank" rel="noreferrer noopener">source ↗</a> : <span className="muted">unavailable</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

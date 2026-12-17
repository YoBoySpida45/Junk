import React, { useMemo, useState } from 'react';
import {
  activeSponsors,
  applyEdit,
  Driver,
  driverOvr,
  Entry,
  freeAgents,
  goalText,
  NumberArt,
  SERIES,
  SeriesId,
  SKILL_KEYS,
  SKILL_LABELS,
  TRACK_TYPES,
} from '../../engine';
import { CarSvg, CarViews } from '../CarSvg';
import { NUMBER_STYLES } from '../numberStyle';
import { BER_COUNT, BER_CREDIT, BER_LICENSE_URL, berArtFor, setNumberArtPref, useNumberArtPref } from '../berArt';
import { Bar, BerLink, DriverLink, entriesFor, money, NumChip, numberArtKey, SERIES_SHORT, seriesName, sortBy, Tabs, TeamLink, useSort } from '../common';
import { useStore } from '../store';

export function Rosters() {
  const { ui } = useStore();
  if (ui.driverId) return <DriverPage id={ui.driverId} />;
  if (ui.teamId) return <TeamPage id={ui.teamId} />;
  return <RosterLists />;
}

function RosterLists() {
  const { ds, state, ui, setUi, go } = useStore();
  const s = state!;
  const [tab, setTab] = useState<'entries' | 'numbers' | 'drivers' | 'fa'>('entries');
  const ents = entriesFor(s, ui.series);
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Rosters</h1>
          <div className="muted small">{seriesName(s, ds, ui.series)} · {ents.length} active entries</div>
        </div>
      </div>
      <Tabs label="Roster view" value={tab} onChange={setTab} items={[{ id: 'entries', label: 'Entries' }, { id: 'numbers', label: 'Numbers' }, { id: 'drivers', label: 'Drivers' }, { id: 'fa', label: s.phase === 'offseason' ? 'Free agents' : 'Unsigned drivers' }]} />
      {tab === 'entries' ? (
        <section className="card">
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>#</th><th>Team</th><th>Make</th><th>Driver</th><th className="num">OVR</th><th>Guests</th><th>Status</th>{s.phase === 'offseason' ? <th>Next season</th> : null}</tr></thead>
              <tbody>
                {ents.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => go('rosters', { teamId: e.orgId, driverId: null })}>
                    <td><NumChip entry={e} /></td>
                    <td><TeamLink orgId={e.orgId} /></td>
                    <td className="small">{e.manufacturer}</td>
                    <td><DriverLink id={e.driverId} /></td>
                    <td className="num">{e.driverId ? driverOvr(s.drivers[e.driverId], e.series) : '—'}</td>
                    <td className="small">{e.guests.map((g) => `${s.drivers[g.driverId]?.name} (${g.races})`).join(', ') || '—'}</td>
                    <td className="small">{e.status.replace(/_/g, ' ')}{e.rideShare ? <span className="chip" style={{ marginLeft: 4 }} title="No regular driver: drivers from the series below share this car and keep their own rides">lower-series drivers</span> : null}{e.fictional ? <span className="chip fict" style={{ marginLeft: 4 }}>fictional</span> : null}</td>
                    {s.phase === 'offseason' ? <td className="small">{e.nextYearDriverId ? s.drivers[e.nextYearDriverId]?.name : <span className="chip warn">open</span>}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === 'numbers' ? (
        <NumbersGallery entries={ents} />
      ) : (
        tab === 'drivers' ? <DriverTable drivers={driversIn(s, ui.series)} series={ui.series} /> : <FreeAgentList />
      )}
    </>
  );
}

function FreeAgentList() {
  const { state, ui } = useStore();
  const s = state!;
  const fa = freeAgents(s);
  const off = s.phase === 'offseason';
  if (!fa.length)
    return (
      <section className="card">
        <p className="muted">
          {off && !s.offseason?.done.contracts ? 'The market opens at contract review: drivers whose deals are not renewed become free agents then.' : off ? 'No free agents right now: every active driver has a seat for next season.' : 'Every active driver has a ride this season. Drivers whose deals end this year reach the market in the offseason.'}
        </p>
      </section>
    );
  return (
    <>
      <p className="small muted">{off ? 'Drivers without a seat for next season' : 'Active drivers without a ride this season'} · all series, rated for {SERIES_SHORT[ui.series]}.</p>
      <DriverTable drivers={fa} series={ui.series} />
    </>
  );
}

function driversIn(s: ReturnType<typeof useStore>['state'] & object, series: SeriesId) {
  const ids = new Set<string>();
  for (const e of Object.values(s.entries)) if (e.active && e.series === series) {
    if (e.driverId) ids.add(e.driverId);
    e.guests.forEach((g) => ids.add(g.driverId));
  }
  return [...ids].map((id) => s.drivers[id]).filter(Boolean);
}

function DriverTable({ drivers, series }: { drivers: Driver[]; series: SeriesId }) {
  const { go } = useStore();
  type K = 'name' | 'ovr' | 'age' | 'pot' | 'pace';
  const { Th, key, dir } = useSort<K>('ovr');
  const rows = sortBy(drivers, (d) => (key === 'name' ? d.name : key === 'ovr' ? -driverOvr(d, series) : key === 'age' ? d.age : key === 'pot' ? -d.potential : -d.skills[series].racePace), dir);
  return (
    <section className="card">
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><Th k="name">Driver</Th><Th k="ovr" num>OVR</Th><Th k="pace" num>Pace</Th><Th k="age" num>Age</Th><Th k="pot" num>Pot</Th><th>Home</th></tr></thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id} className="clickable" onClick={() => go('rosters', { driverId: d.id, teamId: null })}>
                <td><DriverLink id={d.id} /></td>
                <td className="num"><b>{driverOvr(d, series)}</b></td>
                <td className="num">{Math.round(d.skills[series].racePace)}</td>
                <td className="num">{d.age}</td>
                <td className="num">{d.potential}</td>
                <td className="small">{SERIES_SHORT[d.homeSeries]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length ? <p className="muted">No drivers.</p> : null}
    </section>
  );
}

function DriverPage({ id }: { id: string }) {
  const { ds, state, go } = useStore();
  const s = state!;
  const d = s.drivers[id];
  const [series, setSeries] = useState<SeriesId>(d?.homeSeries ?? 'CUP');
  const archive = useMemo(() => ds.drivers.filter((r) => r.driverId === id), [ds, id]);
  if (!d) return <p>Unknown driver.</p>;
  const seats = Object.values(s.entries).filter((e) => e.active && (e.driverId === d.id || e.guests.some((g) => g.driverId === d.id)));
  const contracts = Object.values(s.contracts).filter((c) => c.driverId === d.id && c.endYear >= s.year);
  const sk = d.skills[series];
  const v = (x: number | null | undefined, suf = '') => (x === null || x === undefined ? <span className="muted">unavailable</span> : `${x}${suf}`);
  return (
    <>
      <div className="page-title">
        <div>
          <button className="btn small ghost" onClick={() => go('rosters', { driverId: null })}>← Rosters</button>
          <h1>{d.name}</h1>
          <div className="muted small">
            Age {d.age} · home series {SERIES_SHORT[d.homeSeries]} · declared {SERIES_SHORT[d.declaredSeries]} {d.pointsEligible ? '' : '· not driver-points eligible'}
            {d.fictional ? ' · fictional (generated)' : d.rookieFrom ? ` · real driver, entered early as a rookie (CSV ${d.rookieFrom})` : d.historical ? ' · historical (CSV)' : ''}
          </div>
        </div>
        <div className="kpi" style={{ textAlign: 'right' }}>
          <span className="small muted">OVR ({SERIES_SHORT[series]})</span>
          <b>{driverOvr(d, series)}</b>
        </div>
      </div>
      {d.generatedNote ? <p className={d.fictional ? 'chip fict' : 'chip'}>{d.generatedNote}</p> : null}
      <div className="grid cols-2">
        <section className="card">
          <h2>Ratings</h2>
          <Tabs label="Series ratings" value={series} onChange={setSeries} items={SERIES.map((x) => ({ id: x, label: `${SERIES_SHORT[x]}${d.observedSeries.includes(x) ? '' : ' (derived)'}` }))} />
          <div className="skillgrid">
            {SKILL_KEYS.map((k) => (
              <React.Fragment key={k}>
                <span>{SKILL_LABELS[k]}<Bar v={sk[k]} label={SKILL_LABELS[k]} /></span>
                <b className="mono">{Math.round(sk[k])}</b>
              </React.Fragment>
            ))}
          </div>
          <p className="tiny muted">Ratings are series-specific. Series not in the CSV are derived with calibration offsets. Basis: {d.basis.rating}</p>
        </section>
        <section className="card">
          <h2>Career profile</h2>
          <ul className="small">
            <li>Potential {d.potential} · development {d.devRate}/yr · decline {d.declineRate}/yr</li>
            <li>Peak age {d.peakAge} <span className="muted">({d.basis.peak})</span></li>
            <li>Retirement age {d.retirementAge} <span className="muted">({d.basis.retirement})</span></li>
            <li>Age basis: <span className="muted">{d.basis.age}</span></li>
            <li>Morale {Math.round(d.morale)} · experience {d.experience} starts</li>
            <li>Track samples: short {d.trackSamples.short}, superspeedway {d.trackSamples.superspeedway}, road {d.trackSamples.road}</li>
          </ul>
          <h3>Seats</h3>
          <ul className="small">
            {seats.map((e) => <li key={e.id}><NumChip entry={e} /> <TeamLink orgId={e.orgId} /> ({SERIES_SHORT[e.series]}){e.driverId !== d.id ? ' — guest' : ''}</li>)}
            {!seats.length ? <li className="muted">No active seat.</li> : null}
          </ul>
          <h3>Contracts</h3>
          <ul className="small">
            {contracts.map((c) => <li key={c.id}>{s.orgs[c.orgId]?.name} · {c.role.replace('_', ' ')} · {money(c.salary)}/yr · {c.startYear}–{c.endYear}{c.guaranteed ? ' · guaranteed' : ''}{c.seeded ? ' · seeded setting' : ''}</li>)}
            {!contracts.length ? <li className="muted">None.</li> : null}
          </ul>
          <BerLink ber={d.ber} />
        </section>
      </div>
      <section className="card">
        <h2>Career lines (simulated)</h2>
        {d.careerLines.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Year</th><th>Series</th><th>Team</th><th>#</th><th className="num">Starts</th><th className="num">W</th><th className="num">T5</th><th className="num">T10</th><th className="num">Led</th><th className="num">Pts</th><th className="num">Rank</th></tr></thead>
              <tbody>
                {d.careerLines.map((c, i) => (
                  <tr key={i}>
                    <td>{c.year}{c.champion ? ' 🏆' : ''}</td><td>{SERIES_SHORT[c.series]}</td><td className="small">{c.orgName}</td><td>{c.number}</td>
                    <td className="num">{c.starts}</td><td className="num">{c.wins}</td><td className="num">{c.top5}</td><td className="num">{c.top10}</td><td className="num">{c.lapsLed}</td><td className="num">{c.points}</td><td className="num">{c.rank ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">Lines are written when a season closes.</p>
        )}
        {d.ratingLog.length ? (
          <>
            <h3>Rating changes</h3>
            <ul className="small">{d.ratingLog.map((r, i) => <li key={i}>{r.year}: {r.before} → {r.after} ({r.reason})</li>)}</ul>
          </>
        ) : null}
      </section>
      <section className="card">
        <h2>CSV archive</h2>
        {archive.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Season</th><th>Series</th><th>#</th><th>Team</th><th className="num">Starts</th><th className="num">Rank</th><th className="num">Pts</th><th className="num">W</th><th className="num">T5</th><th className="num">T10</th><th className="num">Poles</th><th className="num">Avg fin</th><th className="num">Led</th><th className="num">DNF</th></tr></thead>
              <tbody>
                {archive.map((r, i) => (
                  <tr key={i}>
                    <td>{r.season}</td><td className="small">{r.seriesName}</td><td>{r.carNumber}</td><td className="small">{r.team}</td>
                    <td className="num">{v(r.starts)}</td><td className="num">{v(r.rank)}</td><td className="num">{v(r.officialPoints)}</td><td className="num">{v(r.wins)}</td><td className="num">{v(r.top5)}</td><td className="num">{v(r.top10)}</td><td className="num">{v(r.poles)}</td><td className="num">{v(r.avgFinish)}</td><td className="num">{v(r.lapsLed)}</td><td className="num">{v(r.dnfs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">No historical rows: this driver was generated by the simulator.</p>
        )}
      </section>
    </>
  );
}

function TeamPage({ id }: { id: string }) {
  const { ds, state, go } = useStore();
  const s = state!;
  const org = s.orgs[id];
  if (!org) return <p>Unknown team.</p>;
  const ents = Object.values(s.entries).filter((e) => e.orgId === id && e.active).sort((a, b) => SERIES.indexOf(a.series) - SERIES.indexOf(b.series) || a.number.localeCompare(b.number));
  const showMoney = s.mode === 'watch' || s.playerOrgId === id;
  return (
    <>
      <div className="page-title">
        <div>
          <button className="btn small ghost" onClick={() => go('rosters', { teamId: null })}>← Rosters</button>
          <h1>{org.name}</h1>
          <div className="muted small">{org.manufacturer} · reputation {(org.reputation * 100).toFixed(0)} · staff {(org.staffQuality * 100).toFixed(0)}{org.fictional ? ' · fictional organization' : ''}</div>
        </div>
        {showMoney ? <div className="kpi" style={{ textAlign: 'right' }}><span className="small muted">Cash</span><b>{money(org.cash)}</b></div> : null}
      </div>
      <p className="tiny muted">{org.seededNote}</p>
      <section className="card">
        <h2>Equipment</h2>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Series</th><th className="num">Power</th><th className="num">Handling</th><th className="num">Durability</th><th className="num">Pit</th>{TRACK_TYPES.map((t) => <th key={t} className="num">{t}</th>)}</tr></thead>
            <tbody>
              {SERIES.filter((x) => org.perf[x]).map((x) => {
                const p = org.perf[x]!;
                return (
                  <tr key={x}>
                    <td>{seriesName(s, ds, x)}</td>
                    <td className="num">{p.power.toFixed(1)}</td><td className="num">{p.handling.toFixed(1)}</td><td className="num">{p.durability.toFixed(1)}</td><td className="num">{p.pit.toFixed(1)}</td>
                    {TRACK_TYPES.map((t) => <td key={t} className="num">{p.fit[t].toFixed(1)}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="tiny muted">Team performance is modeled separately from driver skill (seeded simulation setting, not historical data).</p>
      </section>
      {ents.map((e) => <EntryCard key={e.id} e={e} />)}
    </>
  );
}

function BerCredit() {
  return (
    <p className="tiny muted">
      {BER_CREDIT.replace(', CC BY-NC-ND 3.0', '')} ·{' '}
      <a href={BER_LICENSE_URL} target="_blank" rel="noreferrer noopener">CC BY-NC-ND 3.0</a>. Number layers from each kit are shown unmodified; the kits&apos; preview backgrounds and watermarks are not shown.
    </p>
  );
}

function NumbersGallery({ entries }: { entries: Entry[] }) {
  const { state, ui, go } = useStore();
  const s = state!;
  const pref = useNumberArtPref();
  const withKit = entries.filter((e) => berArtFor(e)).length;
  return (
    <section className="card">
      <h2>Car numbers</h2>
      <div className="row" role="group" aria-label="Number art">
        <button className="btn small" aria-pressed={pref === 'ber'} onClick={() => setNumberArtPref('ber')}>BIG EVIL Racing numbers</button>
        <button className="btn small" aria-pressed={pref === 'generated'} onClick={() => setNumberArtPref('generated')}>Original styles</button>
      </div>
      <p className="small muted">
        {pref === 'ber'
          ? `${withKit} of ${entries.length} ${SERIES_SHORT[ui.series]} cars use the BIG EVIL Racing number kit linked in the CSV (${BER_COUNT} kits bundled). The rest use the original ${NUMBER_STYLES[ui.series].name} style.`
          : `Every ${SERIES_SHORT[ui.series]} car uses the original ${NUMBER_STYLES[ui.series].name} style.`}{' '}
        Your own uploaded artwork always wins. Select a car to open its team.
      </p>
      <div className="numgrid">
        {entries.map((e) => {
          const ber = pref === 'ber' ? berArtFor(e) : null;
          return (
            <button key={e.id} className="numcell" onClick={() => go('rosters', { teamId: e.orgId, driverId: null })} aria-label={`#${e.number} ${s.orgs[e.orgId]?.name ?? ''}`}>
              <CarSvg number={e.number} livery={e.livery} series={e.series} view="left" art={s.numberArt[numberArtKey(s, e)] ?? null} ber={ber} width={200} />
              <span className="small"><b>#{e.number}</b> {s.orgs[e.orgId]?.name}</span>
              <span className="tiny muted">{ber ? ber.title : 'Original style'}</span>
            </button>
          );
        })}
      </div>
      {pref === 'ber' ? <BerCredit /> : null}
    </section>
  );
}

function EntryCard({ e }: { e: Entry }) {
  const { ds, state, atomic, notify } = useStore();
  const s = state!;
  const key = numberArtKey(s, e);
  const saved = s.numberArt[key] ?? null;
  const [draft, setDraft] = useState<NumberArt | null>(null);
  const art = draft ?? saved;
  const ber = useNumberArtPref() === 'ber' ? berArtFor(e) : null;
  const canEdit = s.mode === 'watch' || s.playerOrgId === e.orgId;
  const sponsors = activeSponsors(s, e.id);
  const onFile = (f: File) => {
    if (f.size > 1_500_000) {
      notify('Image too large (max 1.5 MB).');
      return;
    }
    const r = new FileReader();
    r.onload = () => setDraft({ key, dataUrl: String(r.result), scale: 1, offsetX: 0, offsetY: 0, contrast: 'auto', label: f.name });
    r.readAsDataURL(f);
  };
  const save = async (a: NumberArt | null) => {
    const err = await atomic((d) => { applyEdit(d, ds, { kind: 'numberArt', key, art: a }); });
    if (err) notify(err);
    else {
      setDraft(null);
      notify(a ? 'Number artwork saved locally.' : 'Number artwork removed.');
    }
  };
  return (
    <section className="card">
      <h2>
        <NumChip entry={e} /> {seriesName(s, ds, e.series)} · {e.manufacturer}
      </h2>
      <CarViews number={e.number} livery={e.livery} series={e.series} art={art} ber={ber} />
      <div className="grid cols-2" style={{ marginTop: '.6rem' }}>
        <div className="small stack">
          <div>Driver: <DriverLink id={e.driverId} />{e.guests.length ? <> · guests: {e.guests.map((g) => s.drivers[g.driverId]?.name).join(', ')}</> : null}</div>
          <div>Sponsors: {sponsors.length ? sponsors.map((sp) => `${sp.name} (${sp.slot}${sp.goal ? `, goal: ${goalText(sp)}` : ''})`).join('; ') : '—'} <span className="chip fict">fictional</span></div>
          <div><BerLink ber={e.ber} /></div>
          {e.historical ? <div className="tiny muted">CSV entry: {e.historical.season} {e.historical.team} #{e.historical.number}{e.historical.rotation ? ` · rotation ${e.historical.rotation}` : ''}</div> : null}
          <div className="tiny muted">Number: {art ? 'your uploaded artwork' : ber ? `BIG EVIL Racing kit “${ber.title}”` : `${NUMBER_STYLES[e.series].name} (original style)`}. Paint uses generated team colors.</div>
          {ber && !art ? <BerCredit /> : null}
        </div>
        {canEdit ? (
          <div className="stack">
            <label className="btn small">
              Upload number art (local only)
              <input type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" className="sr-only" onChange={(x) => x.target.files?.[0] && onFile(x.target.files[0])} />
            </label>
            {art ? (
              <>
                <label className="field">Scale {art.scale.toFixed(2)}<input type="range" min={0.3} max={2.5} step={0.05} value={art.scale} onChange={(x) => setDraft({ ...art, scale: Number(x.target.value) })} /></label>
                <label className="field">Offset X {art.offsetX}%<input type="range" min={-50} max={50} value={art.offsetX} onChange={(x) => setDraft({ ...art, offsetX: Number(x.target.value) })} /></label>
                <label className="field">Offset Y {art.offsetY}%<input type="range" min={-50} max={50} value={art.offsetY} onChange={(x) => setDraft({ ...art, offsetY: Number(x.target.value) })} /></label>
                <label className="field">
                  Contrast panel
                  <select value={art.contrast} onChange={(x) => setDraft({ ...art, contrast: x.target.value as NumberArt['contrast'] })}>
                    <option value="auto">Auto (no panel)</option>
                    <option value="light">Light panel</option>
                    <option value="dark">Dark panel</option>
                  </select>
                </label>
                <div className="row">
                  {draft ? <button className="btn small primary" onClick={() => save(draft)}>Save artwork</button> : null}
                  {draft ? <button className="btn small" onClick={() => setDraft(null)}>Discard</button> : null}
                  {saved ? <button className="btn small ghost" onClick={() => save(null)}>Remove saved art</button> : null}
                </div>
              </>
            ) : (
              <p className="tiny muted">Without artwork the number is drawn as outlined text with automatic contrast.</p>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

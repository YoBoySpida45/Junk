import React, { useMemo, useState } from 'react';
import {
  buyOutDriver,
  checkTransfer,
  driverOvr,
  transferAsk,
  ECON,
  Driver,
  Entry,
  extendContract,
  FAOffer,
  freeAgents,
  makeOffer,
  MIN_AGE,
  orgEntries,
  releaseDriver,
  runFreeAgencyRound,
  salaryFor,
  scheduledDriver,
} from '../../engine';
import { ConfirmButton, DriverLink, money, NumChip, SERIES_SHORT, Tabs } from '../common';
import { StrategyForm } from './Race';
import { GMOnly } from './Office';
import { useStore } from '../store';

export function Contracts() {
  return (
    <GMOnly>
      <ContractsInner />
    </GMOnly>
  );
}

function ContractsInner() {
  const { state } = useStore();
  const s = state!;
  const [tab, setTab] = useState<'roster' | 'contracts' | 'fa'>(s.phase === 'offseason' ? 'contracts' : 'roster');
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Contracts & lineups</h1>
          <div className="muted small">{s.orgs[s.playerOrgId!].name}</div>
        </div>
      </div>
      <Tabs label="Contracts view" value={tab} onChange={setTab} items={[{ id: 'roster', label: 'Lineups & strategy' }, { id: 'contracts', label: 'Contracts' }, { id: 'fa', label: 'Free agency' }]} />
      {tab === 'roster' ? <Lineups /> : tab === 'contracts' ? <ContractList /> : <FreeAgency />}
    </>
  );
}

function Lineups() {
  const { state, mutate } = useStore();
  const s = state!;
  const ents = orgEntries(s, s.playerOrgId!);
  return (
    <>
      {ents.map((e) => {
        const upcoming = s.calendar.filter((ev) => ev.series === e.series && !s.results[ev.id]).slice(0, 6);
        const options = [e.driverId, ...e.guests.map((g) => g.driverId)].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
        return (
          <section key={e.id} className="card">
            <h2><NumChip entry={e} /> {SERIES_SHORT[e.series]} · <DriverLink id={e.driverId} /></h2>
            <h3>Default race strategy</h3>
            <StrategyForm strategy={e.strategy} onChange={(st) => mutate((x) => { x.entries[e.id].strategy = st; })} />
            <h3 style={{ marginTop: '.8rem' }}>Upcoming lineup</h3>
            <div className="tblwrap">
              <table className="tbl">
                <thead><tr><th>Event</th><th>Driver</th></tr></thead>
                <tbody>
                  {upcoming.map((ev) => (
                    <tr key={ev.id}>
                      <td className="small">{ev.kind === 'points' ? `R${ev.raceIndex} ` : ''}{ev.name}</td>
                      <td>
                        <select
                          aria-label={`Driver for ${ev.name}`}
                          value={e.lineupOverrides[ev.id] ?? scheduledDriver(s, e, ev) ?? ''}
                          onChange={(x) => mutate((st) => { st.entries[e.id].lineupOverrides[ev.id] = x.target.value; })}
                        >
                          {options.map((id) => <option key={id} value={id}>{s.drivers[id]?.name}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}

function ContractList() {
  const { state, mutate, notify } = useStore();
  const s = state!;
  const list = Object.values(s.contracts).filter((c) => c.orgId === s.playerOrgId && c.endYear >= s.year).sort((a, b) => a.endYear - b.endYear);
  const [ext, setExt] = useState<Record<string, { years: number; salary: number }>>({});
  const canExtend = s.phase === 'offseason' && ['close_season', 'development', 'contracts'].includes(s.offseason!.step);
  return (
    <section className="card">
      <h2>Contracts</h2>
      {!canExtend ? <p className="small muted">Extensions open in the offseason (through the contract review step). Releases are available any time in the offseason.</p> : null}
      <div className="tblwrap">
        <table className="tbl">
          <thead><tr><th>Driver</th><th>Seat</th><th>Role</th><th className="num">Salary</th><th>Term</th><th className="num">OVR</th><th>Age</th><th>Actions</th></tr></thead>
          <tbody>
            {list.map((c) => {
              const d = s.drivers[c.driverId];
              const e = c.entryId ? s.entries[c.entryId] : null;
              const ask = Math.round(salaryFor(c.series, driverOvr(d, c.series)) * (0.9 + d.morale / 500));
              const form = ext[c.id] ?? { years: 2, salary: ask };
              const expiring = c.endYear <= s.year;
              return (
                <tr key={c.id}>
                  <td><DriverLink id={d.id} /></td>
                  <td>{e ? <><NumChip entry={e} /> {SERIES_SHORT[e.series]}</> : SERIES_SHORT[c.series]}</td>
                  <td className="small">{c.role.replace('_', ' ')}</td>
                  <td className="num">{money(c.salary)}</td>
                  <td className="small">{c.startYear}–{c.endYear}{expiring ? <span className="chip warn" style={{ marginLeft: 4 }}>expiring</span> : null}{c.guaranteed ? ' · guaranteed' : ''}</td>
                  <td className="num">{driverOvr(d, c.series)}</td>
                  <td className="small">{d.age}{d.age + 1 >= d.retirementAge ? ' · retiring' : ''}</td>
                  <td>
                    {s.phase === 'offseason' ? (
                      <div className="row">
                        {expiring && canExtend ? (
                          <>
                            <input aria-label="Years" type="number" min={1} max={4} value={form.years} style={{ width: 56 }} onChange={(x) => setExt({ ...ext, [c.id]: { ...form, years: Number(x.target.value) } })} />
                            <input aria-label="Salary $K" type="number" value={form.salary} style={{ width: 90 }} onChange={(x) => setExt({ ...ext, [c.id]: { ...form, salary: Number(x.target.value) } })} />
                            <button className="btn small" onClick={() => { let err: string | null = null; const m = mutate((st) => { err = extendContract(st, c.id, form.years, form.salary); }); notify(m ?? err ?? `${d.name} extended.`); }}>Extend</button>
                          </>
                        ) : null}
                        {!expiring ? (
                          <ConfirmButton label="Release" question={`Release ${d.name}?`} onConfirm={() => { let err: string | null = null; const m = mutate((st) => { err = releaseDriver(st, c.id); }); notify(m ?? err ?? `${d.name} released.`); }} />
                        ) : null}
                      </div>
                    ) : (
                      <span className="tiny muted">ask ≈ {money(ask)}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FreeAgency() {
  const { ds, state, mutate, notify } = useStore();
  const s = state!;
  const o = s.offseason;
  const open = orgEntries(s, s.playerOrgId!).filter((e) => !e.nextYearDriverId);
  const [entryId, setEntry] = useState<string>(open[0]?.id ?? '');
  const entry: Entry | undefined = s.entries[entryId] ?? open[0];
  const pool = useMemo(() => (entry ? freeAgents(s).filter((d) => d.age >= MIN_AGE[entry.series]).sort((a, b) => driverOvr(b, entry.series) - driverOvr(a, entry.series)).slice(0, 80) : []), [s, entry]);
  const [terms, setTerms] = useState<Record<string, { salary: number; years: number; role: FAOffer['role'] }>>({});
  if (!o || o.step !== 'free_agency' || o.done.free_agency)
    return (
      <section className="card">
        <h2>Free agency</h2>
        <p className="muted">The market opens at the offseason’s free-agency step{o?.done.free_agency ? ' (completed for this offseason)' : ''}.</p>
        {o ? <OfferList offers={o.offers.filter((f) => f.byPlayer)} /> : null}
      </section>
    );
  return (
    <>
      <section className="card">
        <div className="row between">
          <h2>Free agency · round {o.faRound + 1}</h2>
          <button className="btn" onClick={() => { const err = mutate((x) => runFreeAgencyRound(x, ds)); if (err) notify(err); }}>Run market round</button>
        </div>
        {open.length ? (
          <label className="field">
            Seat to fill
            <select value={entry?.id ?? ''} onChange={(e) => setEntry(e.target.value)}>
              {open.map((e) => <option key={e.id} value={e.id}>{SERIES_SHORT[e.series]} #{e.number}{e.rideShare ? ' (part-time car)' : ''}</option>)}
            </select>
          </label>
        ) : (
          <p className="small">All your seats are filled for next season.</p>
        )}
        {entry?.rideShare ? <p className="small"><span className="chip">Part-time car</span> Drivers from the series below share #{entry.number}. Leave it open to keep it that way, or sign a driver to make it a full-time car.</p> : null}
        <p className="tiny muted">Drivers weigh pay, equipment, role, team reputation and career prospects. AI teams bid in the same rounds; prospects are generated (fictional) as needed.</p>
      </section>
      {entry && open.length ? (
        <section className="card">
          <h2>Available drivers for #{entry.number}</h2>
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Driver</th><th className="num">OVR</th><th className="num">Pot</th><th className="num">Age</th><th>Offer</th></tr></thead>
              <tbody>
                {pool.map((d) => {
                  const fair = salaryFor(entry.series, driverOvr(d, entry.series));
                  const t = terms[d.id] ?? { salary: Math.max(ECON[entry.series].salaryMin, fair), years: 2, role: 'full_time' as const };
                  return (
                    <tr key={d.id}>
                      <td><DriverLink id={d.id} /></td>
                      <td className="num">{driverOvr(d, entry.series)}</td>
                      <td className="num">{d.potential}</td>
                      <td className="num">{d.age}</td>
                      <td>
                        <div className="row">
                          <input aria-label="Salary $K" type="number" style={{ width: 90 }} value={t.salary} onChange={(x) => setTerms({ ...terms, [d.id]: { ...t, salary: Number(x.target.value) } })} />
                          <input aria-label="Years" type="number" min={1} max={4} style={{ width: 56 }} value={t.years} onChange={(x) => setTerms({ ...terms, [d.id]: { ...t, years: Number(x.target.value) } })} />
                          <button
                            className="btn small primary"
                            onClick={() => {
                              let err: string | null = null;
                              const m = mutate((st) => { err = makeOffer(st, ds, st.playerOrgId!, entry.id, d.id, t.salary, t.years, t.role, true); });
                              notify(m ?? err ?? `Offer sent to ${d.name}. Run a market round for an answer.`);
                            }}
                          >
                            Offer
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      <TransferMarket defaultEntryId={entry?.id} />
      <section className="card">
        <h2>Your offers</h2>
        <OfferList offers={o.offers.filter((f) => f.byPlayer)} />
      </section>
    </>
  );
}

/** Drivers signed elsewhere for next season who would move to this seat, with the buyout it costs. */
function TransferMarket({ defaultEntryId }: { defaultEntryId?: string }) {
  const { ds, state, mutate, notify } = useStore();
  const s = state!;
  const mine = orgEntries(s, s.playerOrgId!).filter((e) => e.active);
  const [entryId, setEntry] = useState<string>(defaultEntryId ?? mine[0]?.id ?? '');
  const entry: Entry | undefined = s.entries[entryId] ?? mine[0];
  const occupant = entry?.nextYearDriverId ? s.drivers[entry.nextYearDriverId] : undefined;
  const [years, setYears] = useState(2);
  const rows = useMemo(() => {
    const out: { d: Driver; from: Entry; ask: number; fee: number; promotion: boolean }[] = [];
    if (!entry) return out;
    for (const from of Object.values(s.entries)) {
      if (!from.active || !from.nextYearDriverId || from.id === entry.id) continue;
      const d = s.drivers[from.nextYearDriverId];
      if (!d) continue;
      const ask = transferAsk(s, entry.id, d.id);
      const chk = checkTransfer(s, entry.id, d.id, ask, { byPlayer: true, ignoreOccupant: true });
      if (chk.ok) out.push({ d, from, ask, fee: chk.fee, promotion: chk.promotion });
    }
    return out.sort((a, b) => driverOvr(b.d, entry.series) - driverOvr(a.d, entry.series)).slice(0, 40);
  }, [s, entry]);
  if (!entry) return null;
  return (
    <section className="card">
      <h2>Buyouts and promotions</h2>
      <p className="small muted">Drivers already signed for next season who would move to this seat: a higher series, or a better car in the same series. You pay their current team the buyout; your own drivers move up for free. AI teams make these moves too.</p>
      <div className="row wrap">
        <label className="field">
          Seat
          <select value={entry.id} onChange={(x) => setEntry(x.target.value)}>
            {mine.map((e) => <option key={e.id} value={e.id}>{SERIES_SHORT[e.series]} #{e.number}{e.nextYearDriverId ? ` · ${s.drivers[e.nextYearDriverId]?.name ?? ''}` : e.rideShare ? ' · part-time car' : ' · open'}</option>)}
          </select>
        </label>
        <label className="field" style={{ maxWidth: 140 }}>
          Contract years
          <input type="number" min={1} max={4} value={years} onChange={(x) => setYears(Number(x.target.value))} />
        </label>
      </div>
      {occupant ? <p className="small"><span className="chip warn">Replaces</span> {occupant.name} is signed to #{entry.number} for next season. Buying someone else out releases {occupant.name} (any guaranteed money is paid) to free agency.</p> : null}
      {rows.length ? (
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Driver</th><th>Now</th><th className="num">OVR</th><th className="num">Age</th><th className="num">Buyout</th><th className="num">Salary</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.d.id}>
                  <td><DriverLink id={r.d.id} /></td>
                  <td className="small"><NumChip entry={r.from} /> {SERIES_SHORT[r.from.series]} · {s.orgs[r.from.orgId]?.name}</td>
                  <td className="num">{driverOvr(r.d, entry.series)}</td>
                  <td className="num">{r.d.age}</td>
                  <td className="num">{r.promotion ? 'none' : money(r.fee)}</td>
                  <td className="num">{money(r.ask)}</td>
                  <td>
                    {(() => {
                      const go = () => {
                        let err: string | null = null;
                        const m = mutate((st) => { err = buyOutDriver(st, ds, entry.id, r.d.id, r.ask, years); });
                        notify(m ?? err ?? (r.promotion ? `${r.d.name} promoted to #${entry.number}.` : `${r.d.name} bought out for ${money(r.fee)} and signed for #${entry.number}.`));
                      };
                      const label = r.promotion ? 'Promote' : 'Buy out';
                      return occupant ? (
                        <ConfirmButton className="btn small primary" label={label} question={`Release ${occupant.name}?`} onConfirm={go} />
                      ) : (
                        <button className="btn small primary" onClick={go}>{label}</button>
                      );
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">No signed driver would move to this seat right now.</p>
      )}
    </section>
  );
}

function OfferList({ offers }: { offers: FAOffer[] }) {
  const { state } = useStore();
  const s = state!;
  if (!offers.length) return <p className="muted small">No offers.</p>;
  return (
    <ul className="small">
      {offers.map((f) => (
        <li key={f.id}>
          <span className={`chip ${f.status === 'accepted' ? 'good' : f.status === 'pending' ? 'warn' : 'bad'}`}>{f.status}</span> {s.drivers[f.driverId]?.name} → #{s.entries[f.entryId]?.number} · {money(f.salary)} × {f.years}y (round {f.round}){f.reason ? ` — ${f.reason}` : ''}
        </li>
      ))}
    </ul>
  );
}

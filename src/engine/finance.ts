// GM economy: ledger with idempotent keys, race-day money, weekly costs,
// sponsors (confidence, negotiation) and R&D projects.
import { Dataset } from './dataset';
import { ECON, opsWeeklyCost, OPS_KEYS } from './econ';
import { fictionalSponsor } from './identity';
import { Rng, clamp } from './rng';
import { ruleProfile } from './rules';
import { standings } from './scoring';
import { CareerState, nextId } from './state';
import { Entry, Org, RaceEvent, RaceRecord, RDCategory, RDProject, SERIES, SeriesId, SponsorDeal, SponsorOffer, TRACK_TYPES } from './types';
import { goalFor } from './world';

export const WEEKS_PER_SEASON = 40;

export function isPlayerOrg(state: CareerState, orgId: string) {
  return state.mode === 'gm' && state.playerOrgId === orgId;
}

/** Post a money movement. Player-org items are keyed so a retried transition can never double-post. */
export function post(state: CareerState, org: Org, key: string, category: string, amount: number, memo: string, kind: 'payment' | 'commitment' = 'payment'): boolean {
  if (isPlayerOrg(state, org.id)) {
    if (state.gm.ledger.some((l) => l.key === key)) return false;
    state.gm.ledger.push({ key, year: state.year, week: state.week, kind, category, amount: Math.round(amount * 10) / 10, memo });
  }
  if (kind === 'payment') {
    org.cash += amount;
    if (amount >= 0) org.finance.revenue += amount;
    else org.finance.expenses -= amount;
  }
  return true;
}

export function activeSponsors(state: CareerState, entryId: string): SponsorDeal[] {
  return Object.values(state.sponsors).filter((s) => s.entryId === entryId && s.status === 'active' && s.startYear <= state.year && s.endYear >= state.year);
}

export function orgEntries(state: CareerState, orgId: string, activeOnly = true): Entry[] {
  return Object.values(state.entries).filter((e) => e.orgId === orgId && (!activeOnly || e.active));
}

/** Race-day money for every car in a committed event. */
export function raceFinance(state: CareerState, ds: Dataset, ev: RaceEvent, rec: RaceRecord) {
  const field = rec.input.field.length;
  for (const r of rec.result.cars) {
    const e = state.entries[r.entryId];
    if (!e) continue;
    const org = state.orgs[e.orgId];
    const econ = ECON[ev.series];
    const ex = ev.kind !== 'points';
    const prize = Math.round((ex ? 0.5 : 1) * prizeForPos(ev.series, r.finish, field));
    post(state, org, `race:${ev.id}:${e.id}:prize`, 'Prize money', prize, `${ev.name}: P${r.finish}`);
    post(state, org, `race:${ev.id}:${e.id}:prep`, 'Event preparation', -econ.prep * (ex ? 0.5 : 1), `${ev.name} preparation #${e.number}`);
    if (!ex) post(state, org, `race:${ev.id}:${e.id}:support`, 'Owner support', econ.ownerSupport, `Charter/manufacturer support #${e.number}`);
    if (r.status === 'crash' || r.incidents > 0) {
      const cost = r.status === 'crash' ? econ.repairCrash : econ.repairCrash * 0.25 * r.incidents;
      post(state, org, `race:${ev.id}:${e.id}:repair`, 'Repairs', -cost, `${r.status === 'crash' ? 'Crash damage' : 'Incident damage'} #${e.number}`);
      org.wear[ev.series] = clamp(org.wear[ev.series] + (r.status === 'crash' ? 0.03 : 0.01), 0, 1);
    }
    if (ev.kind === 'points') {
      for (const s of activeSponsors(state, e.id)) post(state, org, `race:${ev.id}:${s.id}:sponsor`, 'Sponsor race payment', s.perRace, `${s.name} (${s.slot})`);
      const winBonus = Object.values(state.contracts).find((c) => c.entryId === e.id && c.driverId === r.driverId && c.startYear <= state.year && c.endYear >= state.year);
      if (r.finish === 1 && winBonus?.incentive) post(state, org, `race:${ev.id}:${e.id}:incentive`, 'Driver incentive', -winBonus.incentive, `Win incentive for ${state.drivers[r.driverId]?.name}`);
    }
  }
}

function prizeForPos(series: SeriesId, pos: number, field: number) {
  const e = ECON[series];
  if (pos === 1) return e.prizeWin;
  const t = (pos - 1) / Math.max(1, field - 1);
  return e.prizeLast + (e.prizeWin * 0.55 - e.prizeLast) * (1 - t) ** 1.6;
}

/** Sponsor goal progress after a points race. */
export function sponsorProgress(state: CareerState, ev: RaceEvent, rec: RaceRecord) {
  for (const r of rec.result.cars) {
    for (const s of activeSponsors(state, r.entryId)) {
      switch (s.goal.type) {
        case 'top10s':
          if (r.finish <= 10) s.progress++;
          break;
        case 'wins':
          if (r.finish === 1) s.progress++;
          break;
        case 'stage_wins':
          if (rec.result.stages.some((st) => st[0] === r.entryId)) s.progress++;
          break;
        default:
          break;
      }
    }
  }
  void ev;
}

export function goalCompletion(state: CareerState, ds: Dataset, s: SponsorDeal): number {
  const e = state.entries[s.entryId];
  if (!e) return 0;
  const prof = ruleProfile(ds, state.startEra, e.series);
  const done = Object.values(state.results).filter((r) => {
    const ev = state.calendar.find((c) => c.id === r.eventId);
    return ev && ev.series === e.series && ev.kind === 'points';
  }).length;
  const frac = clamp(done / prof.scheduledRaces, 0.05, 1);
  const owner = standings(prof, state.ledgers[e.series].owner);
  const pos = owner.findIndex((x) => x.c.id === e.id) + 1 || owner.length + 1;
  switch (s.goal.type) {
    case 'points_position':
      return pos <= s.goal.target ? 1 : clamp(1 - (pos - s.goal.target) / 12, 0, 1);
    case 'beat_teammate': {
      const mates = Object.values(state.entries).filter((x) => x.orgId === e.orgId && x.series === e.series && x.active && x.id !== e.id);
      if (!mates.length) return pos <= 20 ? 1 : 0.5;
      const matePos = Math.min(...mates.map((m) => owner.findIndex((x) => x.c.id === m.id) + 1 || 99));
      return pos < matePos ? 1 : 0.3;
    }
    default:
      return clamp(s.progress / Math.max(0.5, s.goal.target * frac), 0, 1);
  }
}

export function visibility(state: CareerState, ds: Dataset, entryId: string): number {
  const e = state.entries[entryId];
  if (!e) return 0;
  const c = state.ledgers[e.series].owner.comps[entryId];
  if (!c || !c.starts) return 0.4;
  const field = ruleProfile(ds, state.startEra, e.series).gridTarget;
  const avg = c.sumFinish / c.starts;
  return clamp(0.75 * (1 - (avg - 1) / field) + 0.25 * Math.min(1, c.lapsLed / 300), 0, 1);
}

/** Sponsor confidence = 0.55 goal completion + 0.25 visibility + 0.20 team reputation (all 0..1). */
export function sponsorConfidence(state: CareerState, ds: Dataset, s: SponsorDeal): number {
  const org = state.orgs[s.orgId];
  return clamp(0.55 * goalCompletion(state, ds, s) + 0.25 * visibility(state, ds, s.entryId) + 0.2 * (org?.reputation ?? 0.3), 0, 1);
}

// ------------------------------------------------------------- weekly tick

export function weeklyFinance(state: CareerState, ds: Dataset, week: number) {
  for (const org of Object.values(state.orgs)) {
    const ents = orgEntries(state, org.id);
    if (!ents.length) continue;
    for (const s of SERIES) {
      const n = ents.filter((e) => e.series === s).length;
      if (!n) continue;
      post(state, org, `wk:${state.year}:${week}:${org.id}:${s}:staff`, 'Staff', -ECON[s].staffWeekly * n, `${s} crew and staff (${n} entr${n > 1 ? 'ies' : 'y'})`);
      let ops = 0;
      for (const k of OPS_KEYS) ops += opsWeeklyCost(s, org.ops[k]) * n;
      if (ops) post(state, org, `wk:${state.year}:${week}:${org.id}:${s}:ops`, 'Operations', -ops, `${s} operations investments`);
    }
    const salaries = Object.values(state.contracts).filter((c) => c.orgId === org.id && c.startYear <= state.year && c.endYear >= state.year);
    const total = salaries.reduce((a, c) => a + c.salary, 0) / WEEKS_PER_SEASON;
    if (total) post(state, org, `wk:${state.year}:${week}:${org.id}:salary`, 'Salaries', -total, `Driver salaries (${salaries.length} contracts)`);
    // Pit crew investment gradually improves pit execution.
    for (const s of SERIES) {
      const perf = org.perf[s];
      if (perf && org.ops.pitCrew >= 2) perf.pit = clamp(perf.pit + 0.02 * (org.ops.pitCrew - 1), 1, 99);
    }
    org.staffQuality = clamp(org.staffQuality + 0.0015 * (org.ops.engineering + org.ops.pitCrew - 2), 0.05, 0.99);
  }
  // R&D progress
  for (const p of Object.values(state.projects)) {
    if (p.status !== 'active') continue;
    p.weeksDone++;
    if (p.weeksDone >= p.weeks) completeProject(state, p);
  }
  // Sponsor confidence refresh
  for (const s of Object.values(state.sponsors)) if (s.status === 'active' && s.startYear <= state.year) s.confidence = sponsorConfidence(state, ds, s);
}

// --------------------------------------------------------------------- R&D

export const RD_CATEGORIES: { id: RDCategory; label: string; help: string }[] = [
  { id: 'power', label: 'Power', help: 'Engine and aero efficiency. Strongest at superspeedways and intermediates.' },
  { id: 'handling', label: 'Handling', help: 'Mechanical grip. Matters most at short tracks and road courses.' },
  { id: 'durability', label: 'Durability', help: 'Fewer mechanical failures and crash DNFs.' },
  { id: 'pit', label: 'Pit performance', help: 'Faster stops and fewer pit-road mistakes.' },
  ...TRACK_TYPES.map((t) => ({ id: `track:${t}` as RDCategory, label: `Track package: ${t}`, help: `Track-specific fit for ${t} events.` })),
];

export function rdSlots(org: Org) {
  return 1 + org.ops.facilities;
}

export function rdQuote(state: CareerState, orgId: string, series: SeriesId, category: RDCategory, tier: 1 | 2 | 3) {
  const org = state.orgs[orgId];
  const base = ECON[series].rdBase;
  const cost = Math.round(base * [0, 1, 2.1, 3.4][tier]);
  const weeks = [0, 4, 7, 11][tier];
  const expectedGain = [0, 1.2, 2.4, 3.8][tier] * (category.startsWith('track:') ? 1.4 : 1);
  const risk = clamp([0, 0.12, 0.2, 0.3][tier] - org.staffQuality * 0.1, 0.03, 0.5);
  return { cost, weeks, expectedGain: Math.round(expectedGain * 10) / 10, risk: Math.round(risk * 100) / 100 };
}

export function canStartProject(state: CareerState, orgId: string, series: SeriesId, category: RDCategory, tier: 1 | 2 | 3): string | null {
  const org = state.orgs[orgId];
  if (!org) return 'Unknown organization.';
  if (!org.perf[series]) return `${org.name} has no ${series} program.`;
  const active = Object.values(state.projects).filter((p) => p.orgId === orgId && p.status === 'active');
  if (active.length >= rdSlots(org)) return `All ${rdSlots(org)} project slots are in use. Raise Facilities to add slots.`;
  if (active.some((p) => p.series === series && p.category === category)) return 'A project in this category is already running for this series.';
  const q = rdQuote(state, orgId, series, category, tier);
  if (org.cash - q.cost * 0.5 < -0.1 * org.seasonBudget) return `Not enough cash: the first installment of ${Math.round(q.cost * 0.5)}K would exceed the credit limit.`;
  if (state.phase !== 'season') return 'Projects start during the season.';
  return null;
}

export function startProject(state: CareerState, orgId: string, series: SeriesId, category: RDCategory, tier: 1 | 2 | 3): RDProject {
  const err = canStartProject(state, orgId, series, category, tier);
  if (err) throw new Error(err);
  const q = rdQuote(state, orgId, series, category, tier);
  const p: RDProject = {
    id: nextId(state, 'rd'),
    orgId,
    series,
    category,
    cost: q.cost,
    weeks: q.weeks,
    startYear: state.year,
    startWeek: state.week,
    completeWeek: state.week + q.weeks,
    weeksDone: 0,
    risk: q.risk,
    expectedGain: q.expectedGain,
    status: 'active',
    credited: false,
    actualGain: null,
  };
  state.projects[p.id] = p;
  const org = state.orgs[orgId];
  post(state, org, `rd:${p.id}:start`, 'R&D', -q.cost * 0.5, `${category} project (${series}) first installment`);
  post(state, org, `rd:${p.id}:commit`, 'R&D', -q.cost * 0.5, `${category} project balance due on completion`, 'commitment');
  return p;
}

export function completeProject(state: CareerState, p: RDProject) {
  if (p.credited) return;
  const rng = Rng.from(state.seed, 'rd', p.id);
  const failed = rng.chance(p.risk);
  const gain = failed ? Math.round(p.expectedGain * 0.25 * 10) / 10 : Math.round(p.expectedGain * rng.range(0.85, 1.2) * 10) / 10;
  const org = state.orgs[p.orgId];
  const perf = org.perf[p.series];
  if (perf) {
    if (p.category.startsWith('track:')) {
      const t = p.category.slice(6) as keyof typeof perf.fit;
      perf.fit[t] = clamp(perf.fit[t] + gain, 1, 99);
    } else {
      const k = p.category as 'power' | 'handling' | 'durability' | 'pit';
      perf[k] = clamp(perf[k] + gain, 1, 99);
    }
  }
  p.actualGain = gain;
  p.status = failed ? 'failed' : 'complete';
  p.credited = true;
  post(state, org, `rd:${p.id}:final`, 'R&D', -p.cost * 0.5, `${p.category} project (${p.series}) final installment`);
  if (isPlayerOrg(state, org.id)) inbox(state, failed ? 'warning' : 'result', `R&D ${failed ? 'fell short' : 'complete'}: ${p.category} (${p.series})`, `Credited +${gain} to team ratings${failed ? ' (risk outcome: partial gain).' : '.'}`);
}

// ---------------------------------------------------------------- sponsors

export function inbox(state: CareerState, kind: 'info' | 'decision' | 'offer' | 'warning' | 'result', title: string, body: string) {
  state.inbox.unshift({ id: nextId(state, 'msg'), year: state.year, week: state.week, kind, title, body, read: false });
  if (state.inbox.length > 200) state.inbox.length = 200;
}

export function sponsorSlotsFree(state: CareerState, entryId: string) {
  const deals = activeSponsors(state, entryId);
  return { primary: deals.some((d) => d.slot === 'primary') ? 0 : 1, associate: Math.max(0, 3 - deals.filter((d) => d.slot === 'associate').length) };
}

export function makeSponsorOffer(state: CareerState, entry: Entry, rng: Rng, slot: 'primary' | 'associate'): SponsorOffer {
  const org = state.orgs[entry.orgId];
  // Don't pitch a category another sponsor holds exclusively for this team.
  const locked = new Set(Object.values(state.sponsors).filter((d) => d.orgId === org.id && d.status === 'active' && d.endYear >= state.year && d.exclusive).map((d) => d.category));
  let sp = fictionalSponsor(rng);
  for (let i = 0; i < 12 && locked.has(sp.category); i++) sp = fictionalSponsor(rng);
  const base = ECON[entry.series].sponsorPrimary * (slot === 'primary' ? 1 : 0.2) * (0.5 + 0.9 * org.reputation) * rng.range(0.8, 1.2);
  const types = ['top10s', 'points_position', 'beat_teammate', 'wins', 'stage_wins'] as const;
  return {
    id: nextId(state, 'offer'),
    entryId: entry.id,
    name: sp.name,
    category: sp.category,
    slot,
    baseValue: Math.round(base),
    willingness: Math.round(rng.range(0.92, 1.35) * 100) / 100,
    goal: goalFor(rng.pick(types), org.reputation),
    expiresWeek: state.week + 4,
    attempts: 0,
  };
}

export interface SponsorTerms {
  years: 1 | 2 | 3;
  upfrontShare: number; // 0..0.6
  exclusive: boolean;
  goal: 'easier' | 'standard' | 'stretch';
}

export function termsMultiplier(t: SponsorTerms) {
  return 1 + (t.exclusive ? 0.15 : 0) + (t.goal === 'stretch' ? 0.2 : t.goal === 'easier' ? -0.15 : 0) + (t.years - 1) * 0.04 + t.upfrontShare * 0.12;
}

export function negotiateSponsor(state: CareerState, ds: Dataset, offerId: string, t: SponsorTerms): { ok: boolean; message: string; deal?: SponsorDeal } {
  const offer = state.gm.sponsorOffers.find((o) => o.id === offerId);
  if (!offer) return { ok: false, message: 'Offer no longer available.' };
  const entry = state.entries[offer.entryId];
  const org = state.orgs[entry.orgId];
  const slots = sponsorSlotsFree(state, entry.id);
  if (offer.slot === 'primary' && !slots.primary) return { ok: false, message: `#${entry.number} already has a primary sponsor for ${state.year}.` };
  if (offer.slot === 'associate' && !slots.associate) return { ok: false, message: `#${entry.number} has no free associate logo slots.` };
  const orgDeals = Object.values(state.sponsors).filter((s) => s.orgId === org.id && s.status === 'active' && s.endYear >= state.year);
  if (orgDeals.some((s) => s.category === offer.category && s.exclusive)) return { ok: false, message: `An existing ${offer.category} sponsor holds category exclusivity.` };
  if (t.exclusive && orgDeals.some((s) => s.category === offer.category)) return { ok: false, message: `Exclusivity is impossible: the team already carries a ${offer.category} sponsor.` };
  const ask = termsMultiplier(t);
  offer.attempts++;
  if (ask > offer.willingness) {
    const remaining = 3 - offer.attempts;
    if (remaining <= 0) {
      state.gm.sponsorOffers = state.gm.sponsorOffers.filter((o) => o.id !== offer.id);
      return { ok: false, message: `${offer.name} walked away after three rounds.` };
    }
    return { ok: false, message: `${offer.name} declined these terms (ask ×${ask.toFixed(2)}). They signal a ceiling near ×${(offer.willingness - 0.03).toFixed(2)}. ${remaining} attempt(s) left.` };
  }
  const value = offer.baseValue * ask;
  const races = ruleProfile(ds, state.startEra, entry.series).scheduledRaces;
  const goal = { ...offer.goal, target: t.goal === 'stretch' ? Math.ceil(offer.goal.target * 1.4) : t.goal === 'easier' ? Math.max(1, Math.floor(offer.goal.target * 0.7)) : offer.goal.target };
  if (offer.goal.type === 'points_position') goal.target = t.goal === 'stretch' ? Math.max(1, Math.floor(offer.goal.target * 0.7)) : t.goal === 'easier' ? Math.ceil(offer.goal.target * 1.3) : offer.goal.target;
  const deal: SponsorDeal = {
    id: nextId(state, 'sp'),
    orgId: org.id,
    entryId: entry.id,
    name: offer.name,
    category: offer.category,
    slot: offer.slot,
    upfront: Math.round(value * t.upfrontShare),
    perRace: Math.round((value * (1 - t.upfrontShare)) / races),
    startYear: state.year,
    endYear: state.year + t.years - 1,
    exclusive: t.exclusive,
    goal,
    progress: 0,
    confidence: 0.6,
    fictional: true,
    status: 'active',
  };
  state.sponsors[deal.id] = deal;
  state.gm.sponsorOffers = state.gm.sponsorOffers.filter((o) => o.id !== offer.id);
  post(state, org, `sp:${deal.id}:upfront`, 'Sponsor upfront', deal.upfront, `${deal.name} signing payment`);
  post(state, org, `sp:${deal.id}:commit`, 'Sponsor commitment', Math.round(deal.perRace * races * t.years), `${deal.name}: ${deal.perRace}K per race through ${deal.endYear}`, 'commitment');
  inbox(state, 'result', `Signed ${deal.name}`, `${deal.slot} sponsor on #${entry.number} through ${deal.endYear}. Goal: ${goalText(deal)}.`);
  return { ok: true, message: `Deal signed with ${deal.name}.`, deal };
}

export function goalText(s: { goal: SponsorDeal['goal'] }) {
  switch (s.goal.type) {
    case 'top10s':
      return `${s.goal.target} top-10 finishes`;
    case 'points_position':
      return `finish ${s.goal.target}th or better in owner points`;
    case 'wins':
      return `${s.goal.target} win${s.goal.target > 1 ? 's' : ''}`;
    case 'stage_wins':
      return `${s.goal.target} stage win${s.goal.target > 1 ? 's' : ''}`;
    case 'beat_teammate':
      return 'finish ahead of a teammate in owner points';
  }
}

export function weeklySponsorOffers(state: CareerState, week: number) {
  if (state.mode !== 'gm' || !state.playerOrgId) return;
  state.gm.sponsorOffers = state.gm.sponsorOffers.filter((o) => o.expiresWeek >= week);
  const rng = Rng.from(state.seed, 'offers', state.year, week);
  for (const e of orgEntries(state, state.playerOrgId)) {
    const slots = sponsorSlotsFree(state, e.id);
    const pending = state.gm.sponsorOffers.filter((o) => o.entryId === e.id);
    if (pending.length >= 2) continue;
    const slot = slots.primary ? 'primary' : slots.associate ? 'associate' : null;
    if (!slot) continue;
    if (week === 1 || rng.chance(slot === 'primary' ? 0.6 : 0.3)) {
      const o = makeSponsorOffer(state, e, rng, slot);
      state.gm.sponsorOffers.push(o);
      inbox(state, 'offer', `Sponsor interest: ${o.name}`, `${o.category} company offering a ${slot} deal on #${e.number} worth about ${o.baseValue}K/season. Expires week ${o.expiresWeek}.`);
    }
  }
}

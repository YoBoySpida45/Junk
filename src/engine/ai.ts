// AI managers. They follow the same budget, roster and eligibility rules as the
// player and use the same commands (startProject, sponsor deals...).
import { Dataset } from './dataset';
import { ECON } from './econ';
import { activeSponsors, canStartProject, makeSponsorOffer, orgEntries, post, rdQuote, sponsorSlotsFree, startProject } from './finance';
import { Rng } from './rng';
import { CareerState } from './state';
import { DEFAULT_STRATEGY, Entry, Org, RaceEvent, RDCategory, SERIES, SponsorDeal, Strategy } from './types';

export function managedByAI(state: CareerState, org: Org) {
  return org.aiControlled || (state.mode === 'gm' && state.playerOrgId === org.id && state.gm.automateManagement);
}

/** AI race strategy: track-aware defaults with seeded variety. */
export function aiStrategy(state: CareerState, entry: Entry, ev: RaceEvent): Strategy {
  const rng = Rng.from(state.seed, 'strat', ev.id, entry.id);
  const s: Strategy = { ...DEFAULT_STRATEGY };
  if (ev.trackType === 'short' || ev.trackType === 'road') s.setup = rng.chance(0.4) ? 'qualifying' : 'balanced';
  else s.setup = rng.chance(0.3) ? 'race' : 'balanced';
  s.pit = ev.trackType === 'superspeedway' || ev.trackType === 'road' ? (rng.chance(0.5) ? 'aggressive' : 'standard') : rng.chance(0.2) ? 'conservative' : 'standard';
  s.risk = rng.chance(0.15) ? 'high' : rng.chance(0.15) ? 'low' : 'medium';
  return s;
}

function signAiSponsor(state: CareerState, ds: Dataset, e: Entry, rng: Rng) {
  const slots = sponsorSlotsFree(state, e.id);
  const slot = slots.primary ? 'primary' : slots.associate && rng.chance(0.3) ? 'associate' : null;
  if (!slot) return;
  const offer = makeSponsorOffer(state, e, rng, slot);
  const races = SERIES.includes(e.series) ? state.calendar.filter((c) => c.series === e.series && c.kind === 'points').length : 30;
  const remaining = Math.max(1, state.calendar.filter((c) => c.series === e.series && c.kind === 'points' && !state.results[c.id]).length);
  const value = offer.baseValue * (remaining / Math.max(1, races));
  const deal: SponsorDeal = {
    id: offer.id.replace('offer', 'sp'),
    orgId: e.orgId,
    entryId: e.id,
    name: offer.name,
    category: offer.category,
    slot,
    upfront: Math.round(value * 0.25),
    perRace: Math.round((value * 0.75) / remaining),
    startYear: state.year,
    endYear: state.year + rng.int(0, 1),
    exclusive: false,
    goal: offer.goal,
    progress: 0,
    confidence: 0.6,
    fictional: true,
    status: 'active',
  };
  state.sponsors[deal.id] = deal;
  post(state, state.orgs[e.orgId], `sp:${deal.id}:upfront`, 'Sponsor upfront', deal.upfront, `${deal.name} signing payment`);
}

export function aiWeekly(state: CareerState, ds: Dataset, week: number) {
  for (const org of Object.values(state.orgs)) {
    if (!managedByAI(state, org)) continue;
    const ents = orgEntries(state, org.id);
    if (!ents.length) continue;
    const rng = Rng.from(state.seed, 'ai', state.year, week, org.id);
    for (const e of ents) if (!activeSponsors(state, e.id).some((s) => s.slot === 'primary') && rng.chance(0.3)) signAiSponsor(state, ds, e, rng);
    // R&D: shore up the weakest category when cash allows.
    if (week <= 34 && org.cash > 0.15 * org.seasonBudget && rng.chance(0.12)) {
      const e = rng.pick(ents);
      const perf = org.perf[e.series];
      if (!perf) continue;
      const cats: [RDCategory, number][] = [
        ['power', perf.power],
        ['handling', perf.handling],
        ['durability', perf.durability],
        ['pit', perf.pit],
      ];
      cats.sort((a, b) => a[1] - b[1]);
      const tier = (org.cash > 0.5 * org.seasonBudget ? 2 : 1) as 1 | 2;
      if (!canStartProject(state, org.id, e.series, cats[0][0], tier)) startProject(state, org.id, e.series, cats[0][0], tier);
    }
    // Cost control: trim operations when cash runs low.
    if (org.cash < -0.05 * org.seasonBudget) {
      for (const k of ['simulator', 'scouting', 'conditioning'] as const) if (org.ops[k] > 0) org.ops[k]--;
    } else if (org.cash > 0.6 * org.seasonBudget && week % 8 === 0) {
      const k = rng.pick(['pitCrew', 'engineering', 'facilities'] as const);
      if (org.ops[k] < 3) org.ops[k]++;
    }
  }
  void ECON;
  void rdQuote;
}

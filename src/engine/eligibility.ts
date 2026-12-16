import { Dataset } from './dataset';
import { RuleProfile, ruleProfile } from './rules';
import { ScoreInput } from './scoring';
import { CareerState } from './state';
import { Driver, RaceEvent, RaceInput, RaceResult, SeriesId } from './types';

/** Minimum driver age by series (simulator eligibility setting). */
export const MIN_AGE: Record<SeriesId, number> = { CUP: 18, OREILLY: 18, TRUCK: 16, ARCA: 15 };

export function driverEligibleIn(p: RuleProfile, d: Driver | undefined, series: SeriesId): boolean {
  if (!d) return false;
  if (series === 'ARCA') return true; // ARCA points go to the starter (points_to_starter)
  if (!d.pointsEligible) return false;
  if (p.declaration) return d.declaredSeries === series;
  return true;
}

export function profileFor(state: CareerState, ds: Dataset, series: SeriesId) {
  return ruleProfile(ds, state.rulesEra ?? state.startEra, series);
}

export function ownerName(state: CareerState, entryId: string): string {
  const e = state.entries[entryId];
  if (!e) return entryId;
  return `${state.orgs[e.orgId]?.name ?? 'Team'} #${e.number}`;
}

export function scoreInputFor(state: CareerState, ds: Dataset, ev: RaceEvent, input: RaceInput, result: RaceResult): ScoreInput {
  const p = profileFor(state, ds, ev.series);
  return {
    profile: p,
    event: ev,
    input,
    result,
    driverEligible: (id) => driverEligibleIn(p, state.drivers[id], ev.series),
    ownerName: (id) => ownerName(state, id),
  };
}

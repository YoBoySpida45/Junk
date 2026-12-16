import { clamp } from './rng';
import { Driver, SeriesId, SERIES, SKILL_KEYS, SKILL_WEIGHTS, Skills, TrackType } from './types';

/** Calibration offsets from the CSV METHOD ratings_calibration row (simulator settings). */
// Rating gap between series scales, from drivers the CSV rates in two series (a Cup rating sits about 6 below the
// same driver's O'Reilly rating and further below Truck and ARCA ones).
export const SERIES_OFFSET: Record<SeriesId, number> = { CUP: 0, OREILLY: 7, TRUCK: 12, ARCA: 20 };

export function ovrRaw(s: Skills): number {
  let t = 0;
  for (const k of SKILL_KEYS) t += s[k] * SKILL_WEIGHTS[k];
  return t;
}
/** Rounded OVR: 24% pace, 14% qualifying, 16% racecraft, 13% consistency, 12% completion, 8% short, 7% SS, 6% road. */
export function ovr(s: Skills): number {
  return Math.round(ovrRaw(s));
}

export function clampSkills(s: Skills): Skills {
  const out = { ...s };
  for (const k of SKILL_KEYS) out[k] = clamp(out[k], 1, 99);
  return out;
}

export function shiftSkills(s: Skills, delta: number): Skills {
  const out = { ...s };
  for (const k of SKILL_KEYS) out[k] = clamp(out[k] + delta, 1, 99);
  return out;
}

/** Convert ratings from one series scale to another with the calibration offsets. */
export function convertSkills(s: Skills, from: SeriesId, to: SeriesId): Skills {
  return shiftSkills(s, SERIES_OFFSET[to] - SERIES_OFFSET[from]);
}

/** Fill in series not observed in the CSV from the nearest observed series. */
export function completeSeriesSkills(observed: Partial<Record<SeriesId, Skills>>): Record<SeriesId, Skills> {
  const have = SERIES.filter((s) => observed[s]);
  const out = {} as Record<SeriesId, Skills>;
  for (const s of SERIES) {
    if (observed[s]) out[s] = { ...observed[s]! };
    else {
      const src = have.reduce((best, h) => (Math.abs(SERIES_OFFSET[h] - SERIES_OFFSET[s]) < Math.abs(SERIES_OFFSET[best] - SERIES_OFFSET[s]) ? h : best), have[0]);
      out[s] = convertSkills(observed[src]!, src, s);
    }
  }
  return out;
}

export function driverOvr(d: Driver, s: SeriesId = d.homeSeries): number {
  return ovr(d.skills[s]);
}

/**
 * Track-type skill with shrinkage toward race pace when historical support is thin.
 * Intermediates use general race pace.
 */
export function trackSkill(s: Skills, t: TrackType, samples?: { short: number; superspeedway: number; road: number }): number {
  if (t === 'intermediate') return s.racePace;
  const raw = t === 'short' ? s.shortTrack : t === 'superspeedway' ? s.superspeedway : s.roadCourse;
  if (!samples) return raw;
  const n = t === 'short' ? samples.short : t === 'superspeedway' ? samples.superspeedway : samples.road;
  const w = n / (n + 2); // limited support -> lean on race pace
  return raw * (0.5 + 0.5 * w) + s.racePace * (0.5 - 0.5 * w);
}

/** Build skills with a target rounded OVR (used by the fictional driver generator). */
export function skillsForOvr(target: number, jitter: (k: string) => number): Skills {
  const s = {} as Skills;
  for (const k of SKILL_KEYS) s[k] = clamp(target + jitter(k), 1, 99);
  // Normalize so the weighted score rounds to the target.
  for (let i = 0; i < 6; i++) {
    const diff = target - ovrRaw(s);
    if (Math.abs(diff) < 0.3) break;
    for (const k of SKILL_KEYS) s[k] = clamp(s[k] + diff, 1, 99);
  }
  for (const k of SKILL_KEYS) s[k] = Math.round(s[k] * 10) / 10;
  return s;
}

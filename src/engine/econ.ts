// Seeded economy settings. These are SIMULATION SETTINGS (the CSV supplies no
// team budgets) and are labeled as such in the UI. Money is in $ thousands.
import { clamp } from './rng';
import { SeriesId } from './types';

export interface SeriesEcon {
  prep: number; // per entry per race
  prizeWin: number;
  prizeLast: number;
  sponsorPrimary: number; // per season, average primary deal
  staffWeekly: number; // per active entry
  salaryTop: number;
  salaryMin: number;
  budgetPerEntry: number;
  repairCrash: number;
  ownerSupport: number; // per race (charter / manufacturer support)
  rdBase: number; // base R&D project cost
}

export const ECON: Record<SeriesId, SeriesEcon> = {
  CUP: { prep: 110, prizeWin: 420, prizeLast: 85, sponsorPrimary: 6200, staffWeekly: 55, salaryTop: 6000, salaryMin: 350, budgetPerEntry: 15000, repairCrash: 240, ownerSupport: 95, rdBase: 420 },
  OREILLY: { prep: 38, prizeWin: 115, prizeLast: 26, sponsorPrimary: 2100, staffWeekly: 17, salaryTop: 1200, salaryMin: 110, budgetPerEntry: 4200, repairCrash: 70, ownerSupport: 26, rdBase: 140 },
  TRUCK: { prep: 22, prizeWin: 66, prizeLast: 15, sponsorPrimary: 1050, staffWeekly: 9.5, salaryTop: 650, salaryMin: 55, budgetPerEntry: 2200, repairCrash: 42, ownerSupport: 14, rdBase: 80 },
  ARCA: { prep: 9, prizeWin: 28, prizeLast: 5, sponsorPrimary: 300, staffWeekly: 3.6, salaryTop: 140, salaryMin: 12, budgetPerEntry: 650, repairCrash: 14, ownerSupport: 4, rdBase: 28 },
};

export function salaryFor(series: SeriesId, ovr: number): number {
  const e = ECON[series];
  const t = clamp((ovr - 50) / 45, 0, 1);
  return Math.round(e.salaryMin + (e.salaryTop - e.salaryMin) * t * t);
}

export function prizeFor(series: SeriesId, pos: number, field: number): number {
  const e = ECON[series];
  if (pos === 1) return e.prizeWin;
  const t = (pos - 1) / Math.max(1, field - 1);
  return Math.round(e.prizeLast + (e.prizeWin * 0.55 - e.prizeLast) * (1 - t) ** 1.6);
}

export const OPS_KEYS = ['pitCrew', 'engineering', 'scouting', 'simulator', 'facilities', 'conditioning'] as const;
export const OPS_LABEL: Record<(typeof OPS_KEYS)[number], string> = {
  pitCrew: 'Pit crew',
  engineering: 'Engineering',
  scouting: 'Scouting',
  simulator: 'Simulator time',
  facilities: 'Facilities',
  conditioning: 'Driver conditioning',
};
export const OPS_HELP: Record<(typeof OPS_KEYS)[number], string> = {
  pitCrew: 'Raises pit execution over the season and staff quality.',
  engineering: 'Raises staff quality, which drives offseason team improvement.',
  scouting: 'Reveals prospect potential and improves free-agent offers.',
  simulator: 'Training input for driver development; small race-day coaching boost.',
  facilities: 'Adds R&D project slots (1 + level).',
  conditioning: 'Reduces post-peak driver decline up to 15%.',
};
/** Weekly cost per ops level as a share of series staff cost per entry. */
export function opsWeeklyCost(series: SeriesId, level: number): number {
  return ECON[series].staffWeekly * 0.18 * level;
}

export const fmtMoney = (k: number) => {
  const neg = k < 0;
  const a = Math.abs(k);
  const s = a >= 1000 ? `$${(a / 1000).toFixed(a >= 10000 ? 1 : 2)}M` : `$${Math.round(a)}K`;
  return neg ? `−${s}` : s;
};

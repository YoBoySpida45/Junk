import {
  Contract,
  Driver,
  Entry,
  Era,
  InboxItem,
  LedgerItem,
  Mode,
  Org,
  RaceEvent,
  RaceRecord,
  RDProject,
  Receipt,
  SeriesId,
  SponsorDeal,
  SponsorOffer,
} from './types';

export const SAVE_VERSION = 6;

export interface Competitor {
  id: string;
  name: string;
  number: string;
  /** Official championship total (playoff resets applied). */
  points: number;
  /** Every point earned on track this season, never reset: the normal season standings. */
  seasonPoints: number;
  wins: number;
  finishes: number[]; // finishes[p-1] = count of p-th place finishes
  starts: number;
  top5: number;
  top10: number;
  poles: number;
  lapsLed: number;
  racesLed: number;
  sumFinish: number;
  lapsCompleted: number;
  stageWins: number;
  playoffPoints: number;
  dnfs: number;
  chaseWins: number;
  chaseFinishes: number[];
  roundFinishes: number[];
  playoffEarned: number;
  seedCredit: number;
  rsPoints: number | null;
  rsRank: number | null;
  rsWins: number;
  lastFinish: number | null;
  participation: number[];
  eligible: boolean;
}

export interface PostState {
  status: 'regular' | 'playoffs' | 'complete';
  qualifiers: string[];
  seeds: Record<string, number>;
  roundIndex: number;
  alive: string[];
  eliminated: { id: string; round: number }[];
  champion: string | null;
  finalists: string[];
  processed: string[];
  /** How each qualifier earned the spot at the cut (points leader, race win, wild card, points). */
  via?: Record<string, 'leader' | 'win' | 'wildcard' | 'points'>;
}

export interface Ledger {
  kind: 'driver' | 'owner';
  series: SeriesId;
  comps: Record<string, Competitor>;
  post: PostState;
  resets: Receipt[];
}

export interface TitleTarget {
  id: string;
  series: SeriesId;
  year: number;
  ledger: 'driver' | 'owner';
  competitorId: string;
  competitorName: string;
  createdAt: string;
  status: 'active' | 'achieved' | 'failed' | 'cancelled';
  notes: string[];
  influenced: { eventId: string; from: number; to: number; reason: string; subject?: 'target' | 'rival' }[];
}

export interface RaceWinLock {
  eventId: string;
  entryId: string;
  driverId: string;
  createdAt: string;
}

export interface EditLogEntry {
  ts: string;
  kind: string;
  summary: string;
  detail?: string;
}

export type OffseasonStep = 'close_season' | 'development' | 'contracts' | 'free_agency' | 'plan_next' | 'confirm';
export const OFFSEASON_STEPS: OffseasonStep[] = ['close_season', 'development', 'contracts', 'free_agency', 'plan_next', 'confirm'];
export const OFFSEASON_LABEL: Record<OffseasonStep, string> = {
  close_season: '1. Close the season',
  development: '2. Age and develop people',
  contracts: '3. Review contracts',
  free_agency: '4. Free agency and scouting',
  plan_next: '5. Plan next season',
  confirm: 'Confirm and start next season',
};

export interface FAOffer {
  id: string;
  orgId: string;
  entryId: string;
  driverId: string;
  salary: number;
  years: number;
  role: 'full_time' | 'part_time' | 'reserve';
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn';
  byPlayer: boolean;
  round: number;
  reason?: string;
}

export interface OffseasonState {
  year: number;
  step: OffseasonStep;
  done: Partial<Record<OffseasonStep, boolean>>;
  log: string[];
  faRound: number;
  offers: FAOffer[];
  released: string[];
  retired: string[];
  prospects: string[];
  /** Drivers who changed teams under contract this offseason (promotions, step-ups, same-series transfers). */
  moves?: { driverId: string; fromEntryId: string; toEntryId: string; fee: number; kind: 'promotion' | 'step_up' | 'transfer' }[];
}

export interface GMState {
  autoApprove: boolean;
  automateManagement: boolean;
  ledger: LedgerItem[];
  sponsorOffers: SponsorOffer[];
  reports: Record<string, string[]>;
  pendingDecision: string | null;
}

export interface StandingRow {
  id: string;
  name: string;
  number: string;
  points: number;
  wins: number;
}

export interface SeasonHistory {
  year: number;
  era: Era;
  seriesNames: Record<SeriesId, string>;
  champions: Record<SeriesId, { driver: StandingRow | null; owner: StandingRow | null }>;
  standings: Record<SeriesId, { driver: StandingRow[]; owner: StandingRow[] }>;
  winners: { eventId: string; series: SeriesId; raceIndex: number | null; kind: string; name: string; track: string; winnerId: string; winnerName: string; number: string; influenced: boolean }[];
  notes: string[];
}

export interface NumberArt {
  key: string; // era|series|team|number
  dataUrl: string;
  scale: number;
  offsetX: number;
  offsetY: number;
  contrast: 'auto' | 'light' | 'dark';
  label: string;
}

export interface CareerState {
  version: number;
  saveId: string;
  name: string;
  seed: number;
  startEra: Era;
  /** The rules year in force this season: the latest dataset era reached (2008, 2012, 2016, 2019, 2026). */
  rulesEra: Era;
  year: number;
  seasonNumber: number;
  mode: Mode;
  playerOrgId: string | null;
  calendarSource: string;
  drivers: Record<string, Driver>;
  orgs: Record<string, Org>;
  entries: Record<string, Entry>;
  contracts: Record<string, Contract>;
  sponsors: Record<string, SponsorDeal>;
  projects: Record<string, RDProject>;
  calendar: RaceEvent[];
  results: Record<string, RaceRecord>;
  ledgers: Record<SeriesId, { driver: Ledger; owner: Ledger }>;
  week: number;
  weeksClosed: number[];
  phase: 'season' | 'offseason';
  offseason: OffseasonState | null;
  overrides: { raceWins: Record<string, RaceWinLock>; titleTargets: TitleTarget[] };
  editor: { log: EditLogEntry[] };
  gm: GMState;
  inbox: InboxItem[];
  history: SeasonHistory[];
  numberArt: Record<string, NumberArt>;
  counter: number;
  createdAt: string;
  updatedAt: string;
}

export function nextId(state: CareerState, prefix: string): string {
  state.counter += 1;
  return `${prefix}-${state.year}-${state.counter}`;
}

/** The dataset era whose rules apply in a given year: the latest era on or before it. */
export function eraForYear(year: number): Era {
  const eras = ([2008, 2012, 2016, 2019, 2026] as Era[]).filter((e) => e <= year);
  return eras.length ? eras[eras.length - 1] : 2008;
}

// Save format, versioned migrations and JSON export/import (PC <-> mobile).
import { CareerState, SAVE_VERSION } from './state';
import { modelRetirement, RETIREMENT_PROXY } from './world';

export interface SaveMeta {
  id: string;
  name: string;
  startEra: number;
  year: number;
  mode: string;
  phase: string;
  week: number;
  updatedAt: string;
  playerOrg: string | null;
  version: number;
  slotKind: 'manual' | 'auto' | 'checkpoint';
  label?: string;
}

export interface ExportFile {
  format: 'stockcar-season-sim-save';
  exportedAt: string;
  version: number;
  meta: SaveMeta;
  state: CareerState;
}

export function metaFor(state: CareerState, slotKind: SaveMeta['slotKind'] = 'manual', label?: string): SaveMeta {
  return {
    id: state.saveId,
    name: state.name,
    startEra: state.startEra,
    year: state.year,
    mode: state.mode,
    phase: state.phase === 'offseason' ? `offseason:${state.offseason?.step}` : 'season',
    week: state.week,
    updatedAt: state.updatedAt,
    playerOrg: state.playerOrgId ? state.orgs[state.playerOrgId]?.name ?? null : null,
    version: state.version,
    slotKind,
    label,
  };
}

type Migration = (s: any) => any;

/** v1 -> v2: title targets & race locks moved under `overrides`; number art added. */
const v1to2: Migration = (s) => {
  s.overrides = s.overrides ?? { raceWins: s.raceWinLocks ?? {}, titleTargets: s.titleTargets ?? [] };
  delete s.raceWinLocks;
  delete s.titleTargets;
  s.numberArt = s.numberArt ?? {};
  s.version = 2;
  return s;
};
/** v2 -> v3: GM pending decision + R&D weeksDone progress field. */
const v2to3: Migration = (s) => {
  s.gm = { autoApprove: true, automateManagement: false, ledger: [], sponsorOffers: [], reports: {}, pendingDecision: null, ...(s.gm ?? {}) };
  for (const p of Object.values<any>(s.projects ?? {})) if (p.weeksDone === undefined) p.weeksDone = Math.max(0, (s.week ?? 1) - (p.startWeek ?? 1));
  s.editor = s.editor ?? { log: [] };
  s.version = 3;
  return s;
};

/** v3 -> v4: young drivers on the CSV's last-campaign retirement proxy get a modelled retirement age. */
const v3to4: Migration = (s) => {
  for (const d of Object.values<any>(s.drivers ?? {})) {
    if (d.retired || d.basis?.retirement !== RETIREMENT_PROXY || d.retirementAge >= 38) continue;
    const r = modelRetirement(d.id, d.age, d.peakAge ?? 31, d.retirementAge, RETIREMENT_PROXY);
    d.csvRetirementAge = d.retirementAge;
    d.retirementAge = r.age;
    d.basis.retirement = r.basis;
  }
  s.version = 4;
  return s;
};

/** v4 -> v5: normal season standings (points never reset) rebuilt from the stored race receipts. */
const NOT_EARNED = new Set(['reset', 'eliminated_standings', 'regular_season_finish_playoff']);
const v4to5: Migration = (s) => {
  const seriesOf = new Map<string, string>((s.calendar ?? []).map((e: any) => [e.id, e.series]));
  for (const [series, pair] of Object.entries<any>(s.ledgers ?? {})) {
    for (const l of [pair.driver, pair.owner]) {
      if (!l) continue;
      for (const c of Object.values<any>(l.comps)) c.seasonPoints = 0;
      for (const [eventId, rec] of Object.entries<any>(s.results ?? {})) {
        if (seriesOf.get(eventId) !== series) continue;
        for (const it of rec.receipt?.items ?? []) {
          if (it.ledger !== l.kind || NOT_EARNED.has(it.ruleId)) continue;
          const c = l.comps[it.competitorId];
          if (c) c.seasonPoints += it.points;
        }
      }
      if (l.post && !l.post.via) l.post.via = Object.fromEntries((l.post.qualifiers ?? []).map((id: string) => [id, 'points']));
    }
  }
  s.version = 5;
  return s;
};

/** v5 -> v6: the rules year is stored per season (it moves on as the years pass); the season in progress keeps its rules. */
const v5to6: Migration = (s) => {
  s.rulesEra = s.rulesEra ?? s.startEra;
  s.version = 6;
  return s;
};

const MIGRATIONS: Record<number, Migration> = { 1: v1to2, 2: v2to3, 3: v3to4, 4: v4to5, 5: v5to6 };

export function migrate(raw: any): CareerState {
  if (!raw || typeof raw !== 'object') throw new Error('Not a save file.');
  let s = raw;
  let v = typeof s.version === 'number' ? s.version : 1;
  if (v > SAVE_VERSION) throw new Error(`Save version ${v} is newer than this app (${SAVE_VERSION}).`);
  while (v < SAVE_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`No migration from save version ${v}.`);
    s = m(s);
    v = s.version;
  }
  for (const k of ['drivers', 'orgs', 'entries', 'calendar', 'ledgers', 'seed', 'startEra']) if (!(k in s)) throw new Error(`Save is missing "${k}".`);
  return s as CareerState;
}

export function exportSave(state: CareerState): string {
  const f: ExportFile = { format: 'stockcar-season-sim-save', exportedAt: new Date().toISOString(), version: SAVE_VERSION, meta: metaFor(state), state };
  return JSON.stringify(f);
}

export function importSave(text: string): CareerState {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('File is not valid JSON.');
  }
  const raw = parsed?.format === 'stockcar-season-sim-save' ? parsed.state : parsed;
  return migrate(raw);
}

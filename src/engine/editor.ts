// In-game editor. Every command is validated here (state-transition layer) and
// again in the UI. applyEdit throws on invalid input; callers apply it to a
// cloned draft so a failed command never leaves partial changes.
import { Dataset } from './dataset';
import { salaryFor } from './econ';
import { normName } from './identity';
import { MIN_AGE } from './eligibility';
import { freeAgents, releaseDriver, signForNextYear } from './offseason';
import { clampSkills, convertSkills, driverOvr, ovr } from './ratings';
import { buildField, eventById } from './season';
import { CareerState, NumberArt } from './state';
import { addTitleTarget, evaluateTitleTarget, previewRaceWinLock } from './targeting';
import { OpsLevels, SERIES, SeriesId, SKILL_KEYS, Skills, TeamPerf, TrackType } from './types';

export interface DriverPatch {
  name?: string;
  age?: number;
  skills?: Partial<Skills>;
  potential?: number;
  devRate?: number;
  declineRate?: number;
  peakAge?: number;
  retirementAge?: number;
}
export interface TeamPatch {
  series?: SeriesId;
  perf?: Partial<Omit<TeamPerf, 'fit'>> & { fit?: Partial<Record<TrackType, number>> };
  staffQuality?: number;
  reputation?: number;
  cash?: number;
  seasonBudget?: number;
  ops?: Partial<OpsLevels>;
  sponsor?: { dealId: string; name?: string; perRace?: number };
}

export type EditCommand =
  | { kind: 'driver'; driverId: string; patch: DriverPatch }
  | { kind: 'team'; orgId: string; patch: TeamPatch }
  | { kind: 'entryNumber'; entryId: string; number: string }
  | { kind: 'transfer'; op: 'move' | 'sign' | 'release' | 'swap' | 'promote'; driverId: string; entryId?: string; otherDriverId?: string; salary?: number; years?: number }
  | { kind: 'raceWin'; eventId: string; driverId: string }
  | { kind: 'cancelRaceWin'; eventId: string }
  | { kind: 'titleTarget'; series: SeriesId; ledger: 'driver' | 'owner'; competitorId: string; replace?: boolean }
  | { kind: 'cancelTitleTarget'; targetId: string }
  | { kind: 'numberArt'; key: string; art: NumberArt | null };

export interface EditCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
  impact: string[];
  consequential: boolean;
  affectsSim: boolean;
}

const inRange = (v: number | undefined, lo: number, hi: number) => v === undefined || (Number.isFinite(v) && v >= lo && v <= hi);

export function describeEdit(state: CareerState, cmd: EditCommand): string {
  switch (cmd.kind) {
    case 'driver':
      return `Edit driver ${state.drivers[cmd.driverId]?.name ?? cmd.driverId}: ${Object.keys(cmd.patch).join(', ')}`;
    case 'team':
      return `Edit team ${state.orgs[cmd.orgId]?.name ?? cmd.orgId}: ${Object.keys(cmd.patch).join(', ')}`;
    case 'entryNumber':
      return `Renumber ${state.entries[cmd.entryId]?.number ?? '?'} → #${cmd.number}`;
    case 'transfer':
      return `Transfer (${cmd.op}) ${state.drivers[cmd.driverId]?.name ?? cmd.driverId}${cmd.entryId ? ` → #${state.entries[cmd.entryId]?.number} ${state.orgs[state.entries[cmd.entryId]?.orgId ?? '']?.name ?? ''}` : ''}${cmd.otherDriverId ? ` ⇄ ${state.drivers[cmd.otherDriverId]?.name}` : ''}`;
    case 'raceWin':
      return `Force ${state.drivers[cmd.driverId]?.name} to win ${eventById(state, cmd.eventId)?.name}`;
    case 'cancelRaceWin':
      return `Remove race-win lock at ${eventById(state, cmd.eventId)?.name}`;
    case 'titleTarget':
      return `Title target: ${cmd.ledger === 'driver' ? state.drivers[cmd.competitorId]?.name : state.entries[cmd.competitorId] ? `#${state.entries[cmd.competitorId].number}` : cmd.competitorId} (${cmd.series} ${cmd.ledger})`;
    case 'cancelTitleTarget':
      return `Cancel title target ${cmd.targetId}`;
    case 'numberArt':
      return `${cmd.art ? 'Set' : 'Remove'} number artwork ${cmd.key}`;
  }
}

export function validateEdit(state: CareerState, ds: Dataset, cmd: EditCommand): EditCheck {
  const c: EditCheck = { ok: true, errors: [], warnings: [], impact: [], consequential: false, affectsSim: state.phase === 'season' };
  const err = (m: string) => {
    c.ok = false;
    c.errors.push(m);
  };
  switch (cmd.kind) {
    case 'driver': {
      const d = state.drivers[cmd.driverId];
      if (!d) {
        err('Unknown driver.');
        break;
      }
      const p = cmd.patch;
      if (p.name !== undefined && !p.name.trim()) err('Name cannot be empty.');
      else if (p.name !== undefined) {
        const twin = Object.values(state.drivers).find((x) => x.id !== d.id && normName(x.name) === normName(p.name!));
        if (twin) err(`${twin.name} already exists: one name is one driver, who can race in more than one series.`);
      }
      if (!inRange(p.age, 14, 70)) err('Age must be 14–70.');
      if (!inRange(p.potential, 1, 99)) err('Potential must be 1–99.');
      if (!inRange(p.devRate, 0, 6)) err('Development rate must be 0–6 points/year.');
      if (!inRange(p.declineRate, 0, 6)) err('Decline rate must be 0–6 points/year.');
      if (!inRange(p.peakAge, 18, 45)) err('Peak age must be 18–45.');
      if (!inRange(p.retirementAge, 18, 70)) err('Retirement age must be 18–70.');
      for (const [k, v] of Object.entries(p.skills ?? {})) {
        if (!SKILL_KEYS.includes(k as keyof Skills)) err(`Unknown skill ${k}.`);
        else if (!inRange(v, 1, 99)) err(`${k} must be 1–99.`);
      }
      if (!c.ok) break;
      const before = driverOvr(d);
      const sk = clampSkills({ ...d.skills[d.homeSeries], ...(p.skills ?? {}) });
      const after = ovr(sk);
      if (p.skills) c.impact.push(`OVR (${d.homeSeries}) ${before} → ${after}`);
      const maxDelta = Math.max(0, ...Object.entries(p.skills ?? {}).map(([k, v]) => Math.abs((v as number) - d.skills[d.homeSeries][k as keyof Skills])));
      if (maxDelta >= 10) c.consequential = true;
      const age = p.age ?? d.age;
      const ret = p.retirementAge ?? d.retirementAge;
      if (ret <= age + 1) c.warnings.push(`${d.name} will retire at the next offseason aging step (age ${age + 1} ≥ ${ret}).`);
      if (p.age !== undefined || p.retirementAge !== undefined) c.consequential = true;
      if ((p.potential ?? d.potential) < after) c.warnings.push('Potential is below current OVR: no further growth.');
      c.impact.push('Completed race results and historical stat lines are preserved.');
      break;
    }
    case 'team': {
      const org = state.orgs[cmd.orgId];
      if (!org) {
        err('Unknown organization.');
        break;
      }
      const p = cmd.patch;
      if (p.perf) {
        if (!p.series || !org.perf[p.series]) err('Choose a series this organization runs.');
        for (const [k, v] of Object.entries(p.perf)) {
          if (k === 'fit') for (const [t, fv] of Object.entries(v as object)) !inRange(fv as number, 1, 99) && err(`Track fit ${t} must be 1–99.`);
          else if (!inRange(v as number, 1, 99)) err(`${k} must be 1–99.`);
        }
      }
      if (!inRange(p.staffQuality, 0, 1)) err('Staff quality must be 0–1.');
      if (!inRange(p.reputation, 0, 1)) err('Reputation must be 0–1.');
      if (!inRange(p.cash, -1e6, 1e6)) err('Cash out of range.');
      if (!inRange(p.seasonBudget, 0, 1e6)) err('Budget must be ≥ 0.');
      for (const [k, v] of Object.entries(p.ops ?? {})) if (!inRange(v, 0, 3)) err(`${k} level must be 0–3.`);
      if (p.sponsor) {
        const sp = state.sponsors[p.sponsor.dealId];
        if (!sp || sp.orgId !== org.id) err('Sponsor deal not found on this team.');
        if (p.sponsor.name !== undefined && !p.sponsor.name.trim()) err('Sponsor name cannot be empty.');
        if (!inRange(p.sponsor.perRace, 0, 1e5)) err('Per-race payment out of range.');
      }
      if (p.cash !== undefined && Math.abs(p.cash - org.cash) > org.seasonBudget * 0.5) c.consequential = true;
      if (p.perf) c.impact.push('Equipment ratings change future races only; completed results stay intact.');
      break;
    }
    case 'entryNumber': {
      const e = state.entries[cmd.entryId];
      if (!e) {
        err('Unknown entry.');
        break;
      }
      const n = cmd.number.trim();
      if (!/^\d{1,3}$/.test(n)) err('Numbers are 1–3 digits (leading zeros allowed, e.g. 00 or 01).');
      const clash = Object.values(state.entries).find((x) => x.id !== e.id && x.active && x.series === e.series && x.number === n);
      if (clash) err(`#${n} is already active in ${e.series} (${state.orgs[clash.orgId].name}).`);
      c.impact.push('Owner points stay with the entry; completed results keep the number they raced with.');
      c.consequential = true;
      break;
    }
    case 'transfer': {
      if (state.phase !== 'offseason') {
        err('Transfers are only available in the shared offseason.');
        break;
      }
      const d = state.drivers[cmd.driverId];
      if (!d || d.retired) {
        err('Driver unavailable (unknown or retired).');
        break;
      }
      c.consequential = true;
      const fa = freeAgents(state).some((x) => x.id === d.id);
      if (cmd.op === 'release') {
        const con = Object.values(state.contracts).find((x) => x.driverId === d.id && x.endYear > state.year);
        if (!con) err(`${d.name} has no contract beyond ${state.year}.`);
        else if (con.guaranteed) c.warnings.push(`Guaranteed deal: buyout ≈ ${Math.round(con.salary * 0.5 * (con.endYear - state.year))}K charged to ${state.orgs[con.orgId].name}.`);
        break;
      }
      if (cmd.op === 'swap') {
        const o = state.drivers[cmd.otherDriverId ?? ''];
        const e1 = Object.values(state.entries).find((e) => e.active && e.nextYearDriverId === d.id);
        const e2 = Object.values(state.entries).find((e) => e.active && e.nextYearDriverId === o?.id);
        if (!o || o.retired) err('Choose a second, active driver.');
        else if (!e1 || !e2) err('Both drivers need a seat for next season to swap.');
        else {
          if (d.age < MIN_AGE[e2.series]) err(`${d.name} is too young for ${e2.series}.`);
          if (o.age < MIN_AGE[e1.series]) err(`${o.name} is too young for ${e1.series}.`);
          c.impact.push(`${d.name} → #${e2.number} ${state.orgs[e2.orgId].name}; ${o.name} → #${e1.number} ${state.orgs[e1.orgId].name}`);
        }
        break;
      }
      const e = state.entries[cmd.entryId ?? ''];
      if (!e || !e.active) {
        err('Choose an active entry for next season.');
        break;
      }
      if (cmd.op === 'sign' && !fa) err(`${d.name} is not a free agent. Use move to transfer a contracted driver.`);
      if (e.nextYearDriverId && e.nextYearDriverId !== d.id) err(`#${e.number} already has ${state.drivers[e.nextYearDriverId]?.name} for next season. Release or swap first.`);
      if (d.age < MIN_AGE[e.series]) err(`${d.name} is too young for ${e.series} (minimum ${MIN_AGE[e.series]}).`);
      const org = state.orgs[e.orgId];
      const salary = cmd.salary ?? salaryFor(e.series, driverOvr(d, e.series));
      if (org.cash - salary * 0.25 < -0.2 * org.seasonBudget) err(`${org.name} cannot afford ${Math.round(salary)}K (budget limit).`);
      const sameSeries = Object.values(state.entries).find((x) => x.id !== e.id && x.active && x.series === e.series && x.nextYearDriverId === d.id);
      if (sameSeries) c.impact.push(`Frees #${sameSeries.number} ${state.orgs[sameSeries.orgId].name}.`);
      c.impact.push(`${d.name} → #${e.number} ${org.name} (${e.series}) at ${Math.round(salary)}K for ${cmd.years ?? 1} season(s). Number and livery follow the entry.`);
      break;
    }
    case 'raceWin': {
      const ev = eventById(state, cmd.eventId);
      if (!ev) {
        err('Unknown event.');
        break;
      }
      if (state.phase !== 'season') err('Race-win locks need an upcoming race in the running season.');
      const fb = buildField(state, ds, ev).cars.map((x) => ({ entryId: x.entry.id, driverId: x.driverId }));
      const pv = previewRaceWinLock(state, ds, cmd.eventId, cmd.driverId, fb);
      if (!pv.ok) pv.reasons.forEach(err);
      c.warnings.push(...pv.warnings);
      c.impact.push('Winner placed first before the race commits; results, laps led, winners list and both point ledgers are generated from that outcome.');
      c.consequential = true;
      break;
    }
    case 'cancelRaceWin':
      if (!state.overrides.raceWins[cmd.eventId]) err('No lock on that event.');
      break;
    case 'titleTarget': {
      const pv = evaluateTitleTarget(state, ds, cmd.series, cmd.ledger, cmd.competitorId, cmd.replace);
      if (!pv.ok) pv.reasons.forEach(err);
      c.warnings.push(...pv.warnings);
      c.impact.push('Targeted finish changes are made only where the title path needs them; each influenced race is recorded.');
      c.consequential = true;
      break;
    }
    case 'cancelTitleTarget':
      if (!state.overrides.titleTargets.some((t) => t.id === cmd.targetId && t.status === 'active')) err('No active target with that id.');
      break;
    case 'numberArt':
      if (cmd.art && !/^data:image\/(png|svg\+xml|jpeg|webp);/.test(cmd.art.dataUrl)) err('Artwork must be a local PNG, SVG, JPEG or WebP image.');
      if (cmd.art && !inRange(cmd.art.scale, 0.3, 2.5)) err('Scale must be 0.3–2.5.');
      c.affectsSim = false;
      break;
  }
  return c;
}

export function applyEdit(state: CareerState, ds: Dataset, cmd: EditCommand): EditCheck {
  const check = validateEdit(state, ds, cmd);
  if (!check.ok) throw new Error(check.errors.join(' '));
  switch (cmd.kind) {
    case 'driver': {
      const d = state.drivers[cmd.driverId];
      const p = cmd.patch;
      if (p.name) d.name = p.name.trim();
      if (p.age !== undefined) {
        d.birthYear += d.age - p.age;
        d.age = p.age;
      }
      if (p.skills) {
        // Edits are entered on the home-series scale; other series move by the same delta,
        // preserving each series' own calibration.
        const old = d.skills[d.homeSeries];
        const home = clampSkills({ ...old, ...p.skills });
        for (const s of SERIES) {
          if (s === d.homeSeries) continue;
          for (const k of SKILL_KEYS) d.skills[s][k] = Math.max(1, Math.min(99, d.skills[s][k] + (home[k] - old[k])));
        }
        d.skills[d.homeSeries] = home;
        void convertSkills;
      }
      if (p.potential !== undefined) d.potential = p.potential;
      if (p.devRate !== undefined) d.devRate = p.devRate;
      if (p.declineRate !== undefined) d.declineRate = p.declineRate;
      if (p.peakAge !== undefined) d.peakAge = p.peakAge;
      if (p.retirementAge !== undefined) {
        d.retirementAge = p.retirementAge;
        d.basis.retirement = 'set in editor';
      }
      break;
    }
    case 'team': {
      const org = state.orgs[cmd.orgId];
      const p = cmd.patch;
      if (p.perf && p.series) {
        const perf = org.perf[p.series]!;
        const { fit, ...rest } = p.perf;
        Object.assign(perf, rest);
        if (fit) Object.assign(perf.fit, fit);
      }
      if (p.staffQuality !== undefined) org.staffQuality = p.staffQuality;
      if (p.reputation !== undefined) org.reputation = p.reputation;
      if (p.cash !== undefined) org.cash = p.cash;
      if (p.seasonBudget !== undefined) org.seasonBudget = p.seasonBudget;
      if (p.ops) Object.assign(org.ops, p.ops);
      if (p.sponsor) {
        const sp = state.sponsors[p.sponsor.dealId];
        if (p.sponsor.name) sp.name = p.sponsor.name.trim();
        if (p.sponsor.perRace !== undefined) sp.perRace = p.sponsor.perRace;
      }
      break;
    }
    case 'entryNumber':
      state.entries[cmd.entryId].number = cmd.number.trim();
      break;
    case 'transfer': {
      const d = state.drivers[cmd.driverId];
      if (cmd.op === 'release') {
        const con = Object.values(state.contracts).find((x) => x.driverId === d.id && x.endYear > state.year)!;
        const e2 = releaseDriver(state, con.id);
        if (e2) throw new Error(e2);
        break;
      }
      if (cmd.op === 'swap') {
        const o = state.drivers[cmd.otherDriverId!];
        const e1 = Object.values(state.entries).find((e) => e.active && e.nextYearDriverId === d.id)!;
        const e2 = Object.values(state.entries).find((e) => e.active && e.nextYearDriverId === o.id)!;
        const c1 = Object.values(state.contracts).filter((x) => x.driverId === d.id && x.entryId === e1.id && x.endYear > state.year);
        const c2 = Object.values(state.contracts).filter((x) => x.driverId === o.id && x.entryId === e2.id && x.endYear > state.year);
        for (const x of c1) Object.assign(x, { entryId: e2.id, orgId: e2.orgId, series: e2.series });
        for (const x of c2) Object.assign(x, { entryId: e1.id, orgId: e1.orgId, series: e1.series });
        e1.nextYearDriverId = o.id;
        e2.nextYearDriverId = d.id;
        break;
      }
      const e = state.entries[cmd.entryId!];
      // End next-year commitments elsewhere (commissioner transfer, no buyout).
      for (const x of Object.values(state.contracts)) if (x.driverId === d.id && x.endYear > state.year) x.endYear = state.year;
      for (const x of Object.values(state.entries)) if (x.nextYearDriverId === d.id) x.nextYearDriverId = null;
      const salary = cmd.salary ?? salaryFor(e.series, driverOvr(d, e.series));
      signForNextYear(state, ds, { id: `edit-${state.year}-${state.editor.log.length}`, orgId: e.orgId, entryId: e.id, driverId: d.id, salary, years: cmd.years ?? 1, role: 'full_time', status: 'accepted', byPlayer: false, round: 0 });
      break;
    }
    case 'raceWin': {
      const ev = eventById(state, cmd.eventId)!;
      const car = buildField(state, ds, ev).cars.find((x) => x.driverId === cmd.driverId)!;
      state.overrides.raceWins[cmd.eventId] = { eventId: cmd.eventId, entryId: car.entry.id, driverId: cmd.driverId, createdAt: new Date().toISOString() };
      break;
    }
    case 'cancelRaceWin':
      delete state.overrides.raceWins[cmd.eventId];
      break;
    case 'titleTarget':
      addTitleTarget(state, ds, cmd.series, cmd.ledger, cmd.competitorId, cmd.replace);
      break;
    case 'cancelTitleTarget': {
      const t = state.overrides.titleTargets.find((x) => x.id === cmd.targetId)!;
      t.status = 'cancelled';
      t.notes.push('Cancelled in the editor.');
      break;
    }
    case 'numberArt':
      if (cmd.art) state.numberArt[cmd.key] = cmd.art;
      else delete state.numberArt[cmd.key];
      break;
  }
  state.editor.log.unshift({ ts: new Date().toISOString(), kind: cmd.kind, summary: describeEdit(state, cmd), detail: [...check.impact, ...check.warnings].join(' ') || undefined });
  if (state.editor.log.length > 500) state.editor.log.length = 500;
  state.updatedAt = new Date().toISOString();
  return check;
}

/** Apply a batch of imported editor commands with the same validation and phase guards. */
export function applyImportedEdits(state: CareerState, ds: Dataset, cmds: EditCommand[]): { applied: number; rejected: { cmd: EditCommand; errors: string[] }[] } {
  let applied = 0;
  const rejected: { cmd: EditCommand; errors: string[] }[] = [];
  for (const cmd of cmds) {
    const v = validateEdit(state, ds, cmd);
    if (!v.ok) {
      rejected.push({ cmd, errors: v.errors });
      continue;
    }
    applyEdit(state, ds, cmd);
    applied++;
  }
  return { applied, rejected };
}

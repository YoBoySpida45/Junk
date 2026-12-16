import { describe, expect, test } from 'vitest';
import { createCareer, exportSave, importSave, migrate, SAVE_VERSION, SERIES } from '../src/engine';
import { completedSeason, loadDataset } from './helpers';

const ds = loadDataset();

describe('saves', () => {
  test('JSON export/import round-trips the whole career', () => {
    const s = createCareer(ds, { era: 2012, mode: 'gm', seed: 2, playerOrgId: 'org-hendrickmotorsports' });
    const back = importSave(exportSave(s));
    expect(back).toEqual(s);
    expect(JSON.parse(exportSave(s)).format).toBe('stockcar-season-sim-save');
  });

  test('a version-1 save migrates to the current version', () => {
    const s: any = structuredClone(createCareer(ds, { era: 2016, mode: 'watch', seed: 2 }));
    s.version = 1;
    s.raceWinLocks = { x: { eventId: 'x', entryId: 'e', driverId: 'd', createdAt: '' } };
    s.titleTargets = [];
    delete s.overrides;
    delete s.numberArt;
    delete s.editor;
    s.gm = { ledger: [] };
    s.projects = { p: { startWeek: 1 } };
    s.week = 5;
    const m = migrate(s);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.overrides.raceWins.x.driverId).toBe('d');
    expect(m.numberArt).toEqual({});
    expect(m.editor.log).toEqual([]);
    expect(m.gm.autoApprove).toBe(true);
    expect((m.projects as any).p.weeksDone).toBe(4);
  });

  test('a version-4 save rebuilds season points from the race receipts', () => {
    const done = completedSeason(2019);
    const old: any = structuredClone(done);
    old.version = 4;
    for (const x of SERIES) for (const k of ['driver', 'owner'] as const) {
      for (const c of Object.values(old.ledgers[x][k].comps) as any[]) delete c.seasonPoints;
      delete old.ledgers[x][k].post.via;
    }
    const m = migrate(old);
    expect(m.version).toBe(SAVE_VERSION);
    for (const x of SERIES) for (const k of ['driver', 'owner'] as const) {
      const l = m.ledgers[x][k];
      for (const c of Object.values(l.comps)) expect(c.seasonPoints).toBe(done.ledgers[x][k].comps[c.id].seasonPoints);
      for (const id of l.post.qualifiers) expect(l.post.via?.[id]).toBe('points');
    }
  });

  test('newer or malformed saves are refused', () => {
    expect(() => migrate({ version: SAVE_VERSION + 1 })).toThrow(/newer/);
    expect(() => importSave('not json')).toThrow(/valid JSON/);
    expect(() => migrate({ version: SAVE_VERSION })).toThrow(/missing/);
  });
});

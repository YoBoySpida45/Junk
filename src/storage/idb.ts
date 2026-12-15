// Local-first persistence in IndexedDB. Historical data is bundled with the
// app (separate from saves); only the live career world is stored here.
import type { CareerState } from '../engine/state';
import { metaFor, migrate, SaveMeta } from '../engine/save';

const DB_NAME = 'stockcar-season-sim';
const DB_VERSION = 1;
const MAX_CHECKPOINTS = 12;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('saves')) db.createObjectStore('saves', { keyPath: 'meta.id' });
      if (!db.objectStoreNames.contains('checkpoints')) {
        const s = db.createObjectStore('checkpoints', { keyPath: 'key' });
        s.createIndex('saveId', 'saveId');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        const r = fn(s);
        let result: T;
        if (r) r.onsuccess = () => (result = r.result);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export interface StoredSave {
  meta: SaveMeta;
  state: CareerState;
}

export async function putSave(state: CareerState, kind: SaveMeta['slotKind'] = 'manual'): Promise<void> {
  const rec: StoredSave = { meta: metaFor(state, kind), state };
  await tx('saves', 'readwrite', (s) => s.put(rec));
  await setKv('lastSave', state.saveId);
}

export async function listSaves(): Promise<SaveMeta[]> {
  const all = await tx<StoredSave[]>('saves', 'readonly', (s) => s.getAll() as IDBRequest<StoredSave[]>);
  return (all ?? []).map((x) => x.meta).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadSave(id: string): Promise<CareerState | null> {
  const rec = await tx<StoredSave | undefined>('saves', 'readonly', (s) => s.get(id) as IDBRequest<StoredSave | undefined>);
  return rec ? migrate(rec.state) : null;
}

export async function deleteSave(id: string): Promise<void> {
  await tx('saves', 'readwrite', (s) => s.delete(id));
  const cps = await listCheckpoints(id);
  for (const c of cps) await tx('checkpoints', 'readwrite', (s) => s.delete(c.key));
}

export interface CheckpointMeta {
  key: string;
  saveId: string;
  label: string;
  createdAt: string;
  meta: SaveMeta;
}

export async function putCheckpoint(state: CareerState, label: string): Promise<void> {
  const createdAt = new Date().toISOString();
  const key = `${state.saveId}:${createdAt}`;
  await tx('checkpoints', 'readwrite', (s) => s.put({ key, saveId: state.saveId, label, createdAt, meta: metaFor(state, 'checkpoint', label), state }));
  const list = await listCheckpoints(state.saveId);
  for (const old of list.slice(MAX_CHECKPOINTS)) await tx('checkpoints', 'readwrite', (s) => s.delete(old.key));
}

export async function listCheckpoints(saveId: string): Promise<CheckpointMeta[]> {
  const all = await tx<any[]>('checkpoints', 'readonly', (s) => s.index('saveId').getAll(saveId) as IDBRequest<any[]>);
  return (all ?? []).map(({ key, saveId: sid, label, createdAt, meta }) => ({ key, saveId: sid, label, createdAt, meta })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function loadCheckpoint(key: string): Promise<CareerState | null> {
  const rec = await tx<any>('checkpoints', 'readonly', (s) => s.get(key));
  return rec ? migrate(rec.state) : null;
}

export async function setKv(key: string, value: unknown) {
  await tx('kv', 'readwrite', (s) => s.put(value, key));
}
export async function getKv<T>(key: string): Promise<T | undefined> {
  return tx<T>('kv', 'readonly', (s) => s.get(key) as IDBRequest<T>);
}

// Local-first persistence in IndexedDB. Historical data is bundled with the
// app (separate from saves); only the live career world is stored here.
import type { CareerState } from '../engine/state';
import { metaFor, migrate, SaveMeta } from '../engine/save';

const DB_NAME = 'stockcar-season-sim';
const DB_VERSION = 1;
const MAX_CHECKPOINTS = 12;

let dbPromise: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    try {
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
      req.onblocked = () => reject(new Error('blocked'));
    } catch (e) {
      reject(e);
    }
  });
  return dbPromise;
}

// When IndexedDB is unavailable (private modes, sandboxed embeds) saves live in
// memory for this visit; export/copy JSON keeps them.
const mem = { saves: new Map<string, any>(), checkpoints: new Map<string, any>(), kv: new Map<string, any>() };
let memoryOnly: boolean | null = null;
async function backend(): Promise<'idb' | 'mem'> {
  if (memoryOnly === null) {
    try {
      await Promise.race([open(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))]);
      memoryOnly = false;
    } catch {
      memoryOnly = true;
    }
  }
  return memoryOnly ? 'mem' : 'idb';
}
/** True when saves only last for this visit (no browser storage). */
export async function storageIsTemporary() {
  return (await backend()) === 'mem';
}

function idbTx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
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

type Op = { put?: [any, string?]; get?: string; del?: string; all?: true; bySave?: string };
async function tx<T>(store: 'saves' | 'checkpoints' | 'kv', op: Op): Promise<T> {
  if ((await backend()) === 'idb') {
    try {
      return await Promise.race([
        idbOp<T>(store, op),
        new Promise<T>((_, rej) => setTimeout(() => rej(new Error('storage timed out')), 3000)),
      ]);
    } catch (e) {
      // Storage that opens but then fails or never answers (some embedded or
      // private browsers) must never block the game: keep going in memory.
      console.warn('Browser storage unavailable, keeping saves in memory for this visit.', e);
      memoryOnly = true;
    }
  }
  return memOp<T>(store, op);
}

function idbOp<T>(store: 'saves' | 'checkpoints' | 'kv', op: Op): Promise<T> {
  {
    const mode: IDBTransactionMode = op.put || op.del ? 'readwrite' : 'readonly';
    return idbTx<T>(store, mode, (s) => {
      if (op.put) return (op.put[1] !== undefined ? s.put(op.put[0], op.put[1]) : s.put(op.put[0])) as unknown as IDBRequest<T>;
      if (op.get !== undefined) return s.get(op.get) as IDBRequest<T>;
      if (op.del !== undefined) return s.delete(op.del) as unknown as IDBRequest<T>;
      if (op.bySave !== undefined) return s.index('saveId').getAll(op.bySave) as unknown as IDBRequest<T>;
      return s.getAll() as unknown as IDBRequest<T>;
    });
  }
}

function memOp<T>(store: 'saves' | 'checkpoints' | 'kv', op: Op): T {
  const m = mem[store];
  if (op.put) {
    const v = structuredClone(op.put[0]);
    const k = op.put[1] ?? (store === 'saves' ? v.meta.id : v.key);
    m.set(k, v);
    return undefined as T;
  }
  if (op.get !== undefined) return structuredClone(m.get(op.get)) as T;
  if (op.del !== undefined) {
    m.delete(op.del);
    return undefined as T;
  }
  const all = [...m.values()].map((x) => structuredClone(x));
  return (op.bySave !== undefined ? all.filter((x) => x.saveId === op.bySave) : all) as T;
}

export interface StoredSave {
  meta: SaveMeta;
  state: CareerState;
}

export async function putSave(state: CareerState, kind: SaveMeta['slotKind'] = 'manual'): Promise<void> {
  const rec: StoredSave = { meta: metaFor(state, kind), state };
  await tx('saves', { put: [rec] });
  await setKv('lastSave', state.saveId);
}

export async function listSaves(): Promise<SaveMeta[]> {
  const all = await tx<StoredSave[]>('saves', { all: true });
  return (all ?? []).map((x) => x.meta).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadSave(id: string): Promise<CareerState | null> {
  const rec = await tx<StoredSave | undefined>('saves', { get: id });
  return rec ? migrate(rec.state) : null;
}

export async function deleteSave(id: string): Promise<void> {
  await tx('saves', { del: id });
  const cps = await listCheckpoints(id);
  for (const c of cps) await tx('checkpoints', { del: c.key });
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
  await tx('checkpoints', { put: [{ key, saveId: state.saveId, label, createdAt, meta: metaFor(state, 'checkpoint', label), state }] });
  const list = await listCheckpoints(state.saveId);
  for (const old of list.slice(MAX_CHECKPOINTS)) await tx('checkpoints', { del: old.key });
}

export async function listCheckpoints(saveId: string): Promise<CheckpointMeta[]> {
  const all = await tx<any[]>('checkpoints', { bySave: saveId });
  return (all ?? []).map(({ key, saveId: sid, label, createdAt, meta }) => ({ key, saveId: sid, label, createdAt, meta })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function loadCheckpoint(key: string): Promise<CareerState | null> {
  const rec = await tx<any>('checkpoints', { get: key });
  return rec ? migrate(rec.state) : null;
}

export async function setKv(key: string, value: unknown) {
  await tx('kv', { put: [value, key] });
}
export async function getKv<T>(key: string): Promise<T | undefined> {
  return tx<T>('kv', { get: key });
}

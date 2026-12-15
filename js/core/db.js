// Capa de almacenamiento local (IndexedDB).
// Es la fuente de verdad en el dispositivo: la app funciona sin conexión y,
// cuando se conecte Supabase (ver supabase/schema.sql), estas mismas tablas
// se sincronizan con PostgreSQL. Cada store refleja una tabla del esquema SQL.

export const DB_NAME = 'music-atril';
export const DB_VERSION = 4; // v2: atril (standDocs, annotations) · v3: cifrados (charts) · v4: ensayo (rehearsals, waveforms)

const SCHEMA = {
  users: { keyPath: 'id', indexes: [['email', 'email', { unique: true }]] },
  credentials: { keyPath: 'userId' },
  sessions: { keyPath: 'id', indexes: [['userId', 'userId']] },
  churches: { keyPath: 'id' },
  memberships: {
    keyPath: 'id',
    indexes: [['churchId', 'churchId'], ['userId', 'userId'], ['church_user', ['churchId', 'userId'], { unique: true }]],
  },
  invites: { keyPath: 'code', indexes: [['churchId', 'churchId']] },
  songs: { keyPath: 'id', indexes: [['churchId', 'churchId']] },
  arrangements: { keyPath: 'id', indexes: [['songId', 'songId'], ['churchId', 'churchId']] },
  files: { keyPath: 'id', indexes: [['songId', 'songId'], ['churchId', 'churchId']] },
  activity: { keyPath: 'id', indexes: [['churchId', 'churchId']] },
  notifications: { keyPath: 'id', indexes: [['userId', 'userId']] },
  standDocs: { keyPath: 'id', indexes: [['churchId', 'churchId'], ['fileId', 'fileId']] },
  annotations: { keyPath: 'id', indexes: [['docId', 'docId']] },
  charts: { keyPath: 'id', indexes: [['songId', 'songId'], ['churchId', 'churchId'], ['arrangementId', 'arrangementId']] },
  rehearsals: { keyPath: 'id', indexes: [['songId', 'songId'], ['churchId', 'churchId']] },
  waveforms: { keyPath: 'id' }, // caché local de picos de audio, no se sincroniza
};

export const STORES = Object.keys(SCHEMA);

let dbPromise = null;

/** El navegador no deja guardar datos (Safari con cookies bloqueadas, modo privado antiguo, etc.). */
export class StorageBlockedError extends Error {
  constructor(cause) {
    super('Este navegador no permite guardar datos para esta página.');
    this.name = 'StorageBlockedError';
    this.cause = cause;
  }
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export function openDB(name = DB_NAME) {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let r;
    try {
      if (!globalThis.indexedDB) throw new Error('sin IndexedDB');
      r = indexedDB.open(name, DB_VERSION);
    } catch (e) {
      dbPromise = null;
      return reject(new StorageBlockedError(e));
    }
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const [store, def] of Object.entries(SCHEMA)) {
        if (db.objectStoreNames.contains(store)) continue;
        const os = db.createObjectStore(store, { keyPath: def.keyPath });
        for (const [idx, path, opts] of def.indexes || []) os.createIndex(idx, path, opts || {});
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      dbPromise = null;
      const e = r.error;
      reject(e && (e.name === 'SecurityError' || e.name === 'InvalidStateError' || e.name === 'UnknownError') ? new StorageBlockedError(e) : e);
    };
    r.onblocked = () => reject(new Error('La base de datos está abierta en otra pestaña con una versión anterior.'));
  });
  return dbPromise;
}

/** Solo para pruebas: cierra y olvida la conexión. */
export async function resetDB(name = DB_NAME) {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
  await req(indexedDB.deleteDatabase(name));
}

export async function get(store, key) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).getAll());
}

export async function byIndex(store, index, value) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).index(index).getAll(value));
}

export async function oneByIndex(store, index, value) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).index(index).get(value));
}

export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await done(tx);
  return value;
}

export async function add(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).add(value);
  await done(tx);
  return value;
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await done(tx);
}

/** Ejecuta varias escrituras en una sola transacción atómica. */
export async function atomic(stores, fn) {
  const db = await openDB();
  const tx = db.transaction(stores, 'readwrite');
  const api = {
    put: (s, v) => tx.objectStore(s).put(v),
    add: (s, v) => tx.objectStore(s).add(v),
    del: (s, k) => tx.objectStore(s).delete(k),
    get: (s, k) => req(tx.objectStore(s).get(k)),
  };
  const result = await fn(api);
  await done(tx);
  return result;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transacción cancelada'));
  });
}

export function uid() {
  return crypto.randomUUID();
}

export function now() {
  return new Date().toISOString();
}

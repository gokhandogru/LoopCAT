import { getStarterCatalog, isSpellingWithdrawn } from "./distribution.js";
import { spellingWords } from "../assignments/assignment-spelling.js";

const STORE = "records";
function openDatabase(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open("loopcat-spelling-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function read(db, key) {
  return new Promise((resolve, reject) => {
    const q = db.transaction(STORE).objectStore(STORE).get(key);
    q.onerror = () => reject(q.error);
    q.onsuccess = () => resolve(q.result);
  });
}

// Read the current index inside the write transaction. A second window
// cannot roll back a withdrawal or install a conflicting version by racing us.
function write(db, mutate) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite"),
      store = tx.objectStore(STORE);
    const q = store.get("index");
    let next;
    tx.onabort = () => reject(tx.error || Error("Spelling storage failed."));
    tx.oncomplete = () => resolve(next);
    q.onsuccess = () => {
      try {
        next = mutate(q.result, store);
        store.put(next, "index");
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}
function mergeCatalog(catalog, older) {
  if (!older) return catalog;
  const a = catalog.checkpoint,
    b = older.checkpoint;
  if (a.sequence < b.sequence || (a.sequence === b.sequence && a.digest !== b.digest))
    throw Error("The catalogue has changed. Refresh and retry.");
  for (const [key, digest] of Object.entries(a.bindings))
    if (b.bindings[key] && b.bindings[key] !== digest) throw Error("Dictionary version conflict.");
  return {
    ...catalog,
    checkpoint: {
      ...a,
      bindings: { ...b.bindings, ...a.bindings },
      revoked: [...new Set([...b.revoked, ...a.revoked])],
      revokedKeys: [...new Set([...b.revokedKeys, ...a.revokedKeys])]
    }
  };
}
function bind(catalog, item) {
  if (isSpellingWithdrawn(item, catalog.checkpoint)) throw Error("This dictionary was withdrawn.");
  const key = item.id + "@" + item.version;
  const known = catalog.checkpoint.bindings[key];
  if (known && known !== item.sha256) throw Error("Dictionary version conflict.");
  catalog.checkpoint.bindings[key] = item.sha256;
}
const temporaryError = (e) =>
  [
    "QuotaExceededError",
    "SecurityError",
    "InvalidStateError",
    "NotAllowedError",
    "UnknownError",
    "ReadOnlyError"
  ].includes(e?.name);

/** @param {{factory?: IDBFactory, seed?: Awaited<ReturnType<typeof getStarterCatalog>>, onChange?: (error?: Error) => void, channel?: BroadcastChannel | null}} [options] */
export async function createPackRepository({ factory, seed, onChange = () => {}, channel = null } = {}) {
  const starter = seed || (await getStarterCatalog());
  let db, index;
  const temporary = new Map(),
    sessionWords = new Map();
  function normalize(current) {
    const previous = current?.catalog;
    const catalog =
      previous && previous.sequence >= starter.sequence
        ? mergeCatalog(previous, starter)
        : mergeCatalog(starter, previous);
    return { catalog, installed: current?.installed || {}, personal: current?.personal || {} };
  }
  async function reload() {
    index = normalize(db ? await read(db, "index") : index);
    for (const { item } of temporary.values())
      if (!isSpellingWithdrawn(item, index.catalog.checkpoint)) bind(index.catalog, item);
  }
  try {
    db = await openDatabase(factory || globalThis.indexedDB);
    db.onversionchange = () => db.close();
  } catch {
    db = null;
  }
  try {
    await reload();
  } catch (e) {
    if (!temporaryError(e)) throw e;
    db?.close();
    db = null;
    await reload();
  }
  if (channel)
    channel.onmessage = () => {
      if (db)
        void reload()
          .then(() => onChange())
          .catch((e) => onChange(e));
    };
  async function commit(fn) {
    if (!db) throw new DOMException("Private storage unavailable", "SecurityError");
    index = await write(db, (value, store) => fn(normalize(value), store));
    channel?.postMessage("changed");
  }
  function installed() {
    const items = new Map(Object.values(index.installed).map((item) => [item.id, item]));
    for (const [id, { item }] of temporary) items.set(id, { ...item, temporary: true });
    return [...items.values()];
  }
  return {
    installed,
    get catalog() {
      return index.catalog;
    },
    get persistent() {
      return Boolean(db);
    },
    words: (lang) => sessionWords.get(lang) || index.personal[lang] || [],
    async setWords(lang, words) {
      const next = spellingWords(words);
      try {
        await commit((state) => {
          state.personal[lang] = next;
          return state;
        });
        sessionWords.delete(lang);
        return true;
      } catch (e) {
        if (!temporaryError(e)) throw e;
        sessionWords.set(lang, next);
        return false;
      }
    },
    async update(catalog) {
      const change = (state) => ({ ...state, catalog: mergeCatalog(catalog, state.catalog) });
      if (db) await commit(change);
      else index = change(index);
    },
    async install(item, bytes) {
      bind(index.catalog, item);
      try {
        await commit((state, store) => {
          bind(state.catalog, item);
          state.installed[item.id] = item;
          store.put(bytes, "pack:" + item.id);
          return state;
        });
        temporary.delete(item.id);
        return true;
      } catch (e) {
        if (!temporaryError(e)) throw e;
        temporary.set(item.id, { item, bytes });
        return false;
      }
    },
    async bytes(id) {
      return temporary.get(id)?.bytes || (db ? await read(db, "pack:" + id) : null);
    },
    async remove(id) {
      if (db && index.installed[id])
        await commit((state, store) => {
          delete state.installed[id];
          store.delete("pack:" + id);
          return state;
        });
      temporary.delete(id);
    },
    close() {
      db?.close();
      channel?.close();
    }
  };
}

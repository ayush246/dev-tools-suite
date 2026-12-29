/**
 * Moves data saved under the app's old name to its new one. This is the only place the old name
 * is still needed: delete this file (and its two imports) once everyone has opened the new version.
 */
const OLD_PREFIX = 'bloom.';
const NEW_PREFIX = 'app.';
const OLD_NOTES_DB = 'bloom-notepad';

/** Settings, tasks, calendar and the rest of localStorage. Data already saved under the new name wins. */
export function migrateLocalStorage(): void {
  try {
    for (const oldKey of Object.keys(localStorage).filter(k => k.startsWith(OLD_PREFIX))) {
      const newKey = NEW_PREFIX + oldKey.slice(OLD_PREFIX.length), value = localStorage.getItem(oldKey);
      if (value === null || localStorage.getItem(newKey) !== null) continue;
      // Remove first: holding both copies could go over the browser's storage limit.
      localStorage.removeItem(oldKey);
      try { localStorage.setItem(newKey, value); } catch { localStorage.setItem(oldKey, value); }
    }
  } catch { /* storage blocked: nothing to move */ }
}

const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = tx.onabort = () => rej(tx.error);
});

/** Opens the old notes database, or gives null when there is none (without creating it). */
const openOld = () => new Promise<IDBDatabase | null>(resolve => {
  const open = indexedDB.open(OLD_NOTES_DB);
  open.onupgradeneeded = () => open.transaction!.abort();
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => resolve(null);
});

/**
 * Copies old notes into `db`, then empties the old database once the copy is saved. On any failure
 * the old notes stay where they are and the next visit tries again. The empty database is kept:
 * deleting it would wait for, and could hang on, a tab still running the old version.
 */
export async function migrateNotes(db: IDBDatabase, stores: string[]): Promise<void> {
  let old: IDBDatabase | null = null;
  try {
    old = await openOld();
    if (!old) return;
    const read = old.transaction(stores), found = stores.map(s => read.objectStore(s).getAll());
    await done(read);
    if (found.every(r => !r.result.length)) return;

    const write = db.transaction(stores, 'readwrite');
    stores.forEach((s, i) => {
      const store = write.objectStore(s);
      for (const row of found[i].result) {
        const has = store.getKey(row.id);
        has.onsuccess = () => { if (has.result === undefined) store.put(row); };
      }
    });
    await done(write);

    const clear = old.transaction(stores, 'readwrite');
    for (const s of stores) clear.objectStore(s).clear();
    await done(clear);
  } catch (e) {
    console.error('Could not move notes from the old database', e);
  } finally {
    old?.close();
  }
}

// Runs on import, so it is finished before any other module reads its settings.
migrateLocalStorage();

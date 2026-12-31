"use client";
/**
 * Optional "keep unlocked on this device": stores the data key in IndexedDB as a
 * non-extractable CryptoKey. Page scripts can use it but can't read its bytes out,
 * and it never leaves this browser.
 */
const DB = "secretary-keys";
const STORE = "keys";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** Remember the key for this user on this device. */
export async function rememberKey(userId: string, key: CryptoKey): Promise<void> {
  if (key.extractable) throw new Error("Only non-extractable keys can be remembered.");
  await run("readwrite", (s) => s.put(key, userId));
}

/** The remembered key, if any. */
export async function recallKey(userId: string): Promise<CryptoKey | null> {
  try {
    const k = await run<CryptoKey | undefined>("readonly", (s) => s.get(userId) as IDBRequest<CryptoKey | undefined>);
    return k ?? null;
  } catch {
    return null;
  }
}

/** Forget the remembered key on this device. */
export async function forgetKey(userId: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(userId));
  } catch {
    /* nothing stored */
  }
}

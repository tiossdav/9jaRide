/**
 * A copy of a form in progress, kept in this browser (IndexedDB) so it survives a refresh, a closed tab or a lost connection.
 * It is a convenience, never a backup: the browser can clear it at any time, so every function here may fail quietly and the caller must cope.
 * Records are keyed by the signed-in person, so another person on the same device never sees them, and they expire.
 */
export interface LocalDraft {
  /** What was typed, without the identity numbers (they only ever go to our server, never into browser storage). */
  data: Record<string, unknown>;
  step: number;
  /** The server version this copy was made from (0 if the server has never had one). */
  baseVersion: number;
  /** True while this copy holds changes the server has not confirmed. */
  dirty: boolean;
  savedAt: number;
  expiresAt: number;
  /** The copy that was set aside when a device copy and an online copy disagreed, kept so the driver can switch back. */
  previous?: { data: Record<string, unknown>; step: number; savedAt: number; from: "device" | "online" };
}

export const LOCAL_DAYS = 30;
const DB_NAME = "9jaride-forms";
const STORE = "drafts";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("no IndexedDB")); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
}

/** Some browsers (private windows, in-app browsers, a blocked profile) never answer an open request. The form must not wait for one. */
const within = <T,>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("storage did not answer")), ms))]);

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await within(open(), 3000);
  try {
    return await within(new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("aborted")); // a full disk or an over-quota browser ends here
    }), 4000);
  } finally { db.close(); }
}

const keyOf = (owner: string, form: string) => `${form}:${owner}`;

function valid(v: unknown): v is LocalDraft {
  const r = v as LocalDraft | null;
  return !!r && typeof r === "object" && !!r.data && typeof r.data === "object" && !Array.isArray(r.data)
    && Number.isInteger(r.step) && Number.isInteger(r.baseVersion) && typeof r.dirty === "boolean"
    && typeof r.savedAt === "number" && typeof r.expiresAt === "number";
}

/** The stored copy, or null when there is none, it expired, it is damaged, or the browser would not open storage. */
export async function readLocal(owner: string, form: string): Promise<LocalDraft | null> {
  try {
    const v = await run("readonly", (s) => s.get(keyOf(owner, form)));
    if (!valid(v)) { if (v !== undefined) void removeLocal(owner, form); return null; }
    if (v.expiresAt <= Date.now()) { void removeLocal(owner, form); return null; }
    return v;
  } catch { return null; }
}

/** True only when the browser confirmed the write. False means it did NOT keep it (private mode, no space, storage blocked). */
export async function writeLocal(owner: string, form: string, d: Omit<LocalDraft, "savedAt" | "expiresAt">): Promise<boolean> {
  try {
    const now = Date.now();
    await run("readwrite", (s) => s.put({ ...d, savedAt: now, expiresAt: now + LOCAL_DAYS * 86_400_000 } satisfies LocalDraft, keyOf(owner, form)));
    return true;
  } catch { return false; }
}

export async function removeLocal(owner: string, form: string): Promise<void> {
  try { await run("readwrite", (s) => s.delete(keyOf(owner, form))); } catch { /* nothing to remove, or storage is unavailable */ }
}

/** Removes every expired or damaged copy, for any person, so abandoned forms do not pile up on a shared device. */
export async function purgeExpired(): Promise<void> {
  try {
    const db = await open();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        const cur = tx.objectStore(STORE).openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) return;
          if (!valid(c.value) || c.value.expiresAt <= Date.now()) c.delete();
          c.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } finally { db.close(); }
  } catch { /* storage unavailable: nothing to clean */ }
}

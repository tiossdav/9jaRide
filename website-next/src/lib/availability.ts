/**
 * Asking the server "is this NIN / LASDRI / licence number already registered to another driver?" without asking twice.
 *
 *  - An answer is remembered for a few minutes, so opening a step again, or going back and forth, does not ask again.
 *  - The same question asked by two parts of the page at once is sent once and shared.
 *  - When nobody is waiting for an answer any more (the person kept typing), the question that is still travelling is called back.
 *  - When asking fails (no connection, too many questions), the page is told "unknown" and nothing is asked again for a short while,
 *    so a bad connection is never answered with a storm of retries. The server checks again when the application is sent.
 */
export type AvailabilityKind = "nin" | "lassdri" | "drivers_licence";
/** true: free for this driver. false: held by another driver. null: could not be found out. */
export type Answer = boolean | null;
export type Asker = (kind: AvailabilityKind, value: string, signal: AbortSignal) => Promise<boolean>;

export const ANSWER_TTL_MS = 5 * 60_000;
export const FAILURE_TTL_MS = 20_000;

interface Known { answer: Answer; at: number; ttl: number }
interface Pending { promise: Promise<Answer>; controller: AbortController; waiting: number }

const known = new Map<string, Known>();
const pending = new Map<string, Pending>();
let clock = () => Date.now();
/** For tests. */
export const setClock = (f: () => number) => { clock = f; };

const keyOf = (kind: AvailabilityKind, value: string) => `${kind}:${value}`;

/** What is already known about this number: true, false, null (a recent failure), or undefined (nothing known, or the answer is old). */
export function remembered(kind: AvailabilityKind, value: string): Answer | undefined {
  const k = known.get(keyOf(kind, value));
  if (!k || clock() - k.at > k.ttl) return undefined; // reading changes nothing, so a page can ask while drawing itself
  return k.answer;
}

/** Drops answers that have gone stale, so the memory does not grow for as long as a tab stays open. */
function prune() {
  if (known.size < 64) return;
  const now = clock();
  for (const [key, k] of known) if (now - k.at > k.ttl) known.delete(key);
}

/** Forget everything (a different driver is using this browser, or the person signed out). */
export function forgetAvailability() {
  known.clear();
  for (const p of pending.values()) p.controller.abort();
  pending.clear();
}

/**
 * Finds out, asking the server only if nothing is known and nobody has already asked. `cancel` says "I no longer need this answer".
 * The result never rejects: a failure is `null`.
 */
export function startCheck(kind: AvailabilityKind, value: string, ask: Asker): { result: Promise<Answer>; cancel: () => void } {
  const key = keyOf(kind, value);
  const hit = remembered(kind, value);
  if (hit !== undefined) return { result: Promise.resolve(hit), cancel: () => undefined };
  prune();

  let entry = pending.get(key);
  if (!entry) {
    const controller = new AbortController();
    const created: Pending = { controller, waiting: 0, promise: Promise.resolve(null) };
    created.promise = (async () => ask(kind, value, controller.signal))().then(
      (free): Answer => { known.set(key, { answer: free, at: clock(), ttl: ANSWER_TTL_MS }); return free; },
      (): Answer => {
        // a call that was taken back is not a failure of the connection: nothing is remembered about it
        if (!controller.signal.aborted) known.set(key, { answer: null, at: clock(), ttl: FAILURE_TTL_MS });
        return null;
      },
    ).finally(() => { if (pending.get(key) === created) pending.delete(key); });
    pending.set(key, created);
    entry = created;
  }
  const shared = entry;
  shared.waiting++;
  let released = false;
  return {
    result: shared.promise,
    cancel: () => {
      if (released) return;
      released = true;
      shared.waiting--;
      if (shared.waiting <= 0 && pending.get(key) === shared) { shared.controller.abort(); pending.delete(key); }
    },
  };
}

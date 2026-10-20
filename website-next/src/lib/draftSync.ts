import { ApiError, deleteDraft, getDraft, putDraft } from "./driverApi";
import type { ServerDraft } from "./driverApi";
import { readLocal, removeLocal, writeLocal } from "./localDrafts";
import type { LocalDraft } from "./localDrafts";

/**
 * Keeps one form's progress in two places and tells the truth about each:
 *  - this device (IndexedDB), written a moment after every change;
 *  - our server, written a little later, one request at a time, each saying which version it was made from, so an older request can never overwrite a
 *    newer one and a copy saved from another tab or device is noticed instead of overwritten.
 * "Saved online" is only reported after the server answered success for exactly the latest change.
 */
export interface Snapshot { data: Record<string, unknown>; step: number }
export interface Versions { device: Snapshot & { at: number }; online: Snapshot & { at: number } }

export type LoadResult =
  | { kind: "none" }
  | { kind: "restore"; data: Record<string, unknown>; step: number; from: "device" | "online" }
  | { kind: "conflict"; device: Snapshot & { at: number }; online: Snapshot & { at: number } };

export type Phase = "idle" | "saving" | "synced" | "offline" | "error" | "signin" | "conflict";
export interface SyncState {
  phase: Phase;
  /** When the server last confirmed the latest change (ms), or null. */
  onlineAt: number | null;
  /** False when the browser refused to keep the latest change. */
  deviceOk: boolean;
  /** The other copy set aside after a disagreement, if any: the driver can switch back to it. */
  hasPrevious: boolean;
}

const LOCAL_DELAY = 400;
const SERVER_DELAY = 1500;
const MAX_BACKOFF = 60_000;

export interface SyncOptions {
  owner: string;
  form: string;
  /** Fields that go to the server but never into this browser's storage. */
  offDevice: string[];
  onChange: (s: SyncState) => void;
  /**
   * The server refused a save because it does not know some of the uploaded pictures the form lists (the kinds are named). The form takes them off, which
   * makes the next save carry the corrected list. Without this, a single unknown picture would make every later save fail the same way.
   */
  onMissingFiles?: (kinds: string[]) => void;
  /** Injected for tests. */
  api?: { get: typeof getDraft; put: typeof putDraft; del: typeof deleteDraft };
  store?: { read: typeof readLocal; write: typeof writeLocal; remove: typeof removeLocal };
}

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "00000000-0000-4000-8000-" + Math.random().toString(16).slice(2, 14).padEnd(12, "0"));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class DraftSync {
  private readonly api;
  private readonly store;
  private base = 0;             // the server version our latest saved copy was made from
  private latest: Snapshot | null = null;
  private rev = 0;              // goes up with every change, so a finished request can tell whether newer changes arrived while it was away
  private syncedRev = 0;        // the rev the server last confirmed
  private saveId: string | null = null;
  private inflight = false;
  private attempts = 0;
  private localTimer: ReturnType<typeof setTimeout> | undefined;
  private serverTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private ready = false;
  private waiting: { device: Snapshot & { at: number }; online: ServerDraft } | null = null;
  private previous: LocalDraft["previous"];
  private state: SyncState = { phase: "idle", onlineAt: null, deviceOk: true, hasPrevious: false };

  /** Whose draft this is: signing back in as the same person keeps the form (and what was typed since the last save) instead of reloading it. */
  get owner() { return this.o.owner; }

  constructor(private readonly o: SyncOptions) {
    this.api = o.api ?? { get: getDraft, put: putDraft, del: deleteDraft };
    this.store = o.store ?? { read: readLocal, write: writeLocal, remove: removeLocal };
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      window.addEventListener("pagehide", this.onHide);
      document.addEventListener("visibilitychange", this.onVisibility);
    }
  }

  // ---- loading
  /** Reads both copies and decides what to show. Never throws: a copy that cannot be read is treated as absent. */
  async load(): Promise<LoadResult> {
    const r = await this.read();
    this.ready = true; // from here on the form may be written; before it, an empty or stale form must not overwrite what is saved
    return r;
  }

  private async read(): Promise<LoadResult> {
    const [local, server] = await Promise.all([
      this.store.read(this.o.owner, this.o.form),
      Promise.race([this.api.get(), new Promise<never>((_, reject) => setTimeout(() => reject(new ApiError(0, "The saved copy did not answer.")), 10_000))]).then((d) => ({ ok: true as const, d }), (e: unknown) => ({ ok: false as const, e })),
    ]);
    this.previous = local?.previous;
    this.set({ hasPrevious: !!this.previous });
    if (!server.ok) {
      this.noteFailure(server.e);
      if (!local) return { kind: "none" };
      this.base = local.baseVersion;
      return this.adopt(local.data, local.step, "device", local.dirty);
    }
    const online = server.d;
    if (!local && !online) { this.base = 0; return { kind: "none" }; }
    if (!local && online) { this.base = online.version; this.set({ phase: "synced", onlineAt: Date.parse(online.updatedAt) }); return { kind: "restore", data: online.data, step: online.step, from: "online" }; }
    if (local && !online) { this.base = 0; return this.adopt(local.data, local.step, "device", true); } // the server copy is gone (expired, or submitted elsewhere): ours still counts
    if (local && online) {
      if (local.baseVersion > online.version) { this.base = online.version; return this.adopt(local.data, local.step, "device", true); } // the server lost versions: keep ours and push it
      if (local.baseVersion === online.version) {
        this.base = online.version;
        if (!local.dirty) { this.set({ phase: "synced", onlineAt: Date.parse(online.updatedAt) }); return { kind: "restore", data: online.data, step: online.step, from: "online" }; }
        // our unsaved changes sit on top of the server's latest: keep them, and the identity numbers the device never stored come back from the server
        const merged = { ...local.data };
        for (const k of this.o.offDevice) if (merged[k] === undefined && online.data[k] !== undefined) merged[k] = online.data[k];
        return this.adopt(merged, local.step, "device", true);
      }
      // the server has moved on since this device last synced
      const deviceSnap = { data: this.withOffDevice(local.data, online.data), step: local.step, at: local.savedAt };
      if (!local.dirty || same(stripOff(deviceSnap.data, this.o.offDevice), stripOff(online.data, this.o.offDevice))) {
        this.base = online.version; this.set({ phase: "synced", onlineAt: Date.parse(online.updatedAt) });
        return { kind: "restore", data: online.data, step: online.step, from: "online" };
      }
      this.waiting = { device: deviceSnap, online };
      this.base = online.version;
      this.set({ phase: "conflict" });
      return { kind: "conflict", device: deviceSnap, online: { data: online.data, step: online.step, at: Date.parse(online.updatedAt) } };
    }
    return { kind: "none" };
  }

  private withOffDevice(data: Record<string, unknown>, online: Record<string, unknown>) {
    const merged = { ...data };
    for (const k of this.o.offDevice) if (merged[k] === undefined && online[k] !== undefined) merged[k] = online[k];
    return merged;
  }

  private adopt(data: Record<string, unknown>, step: number, from: "device", dirty: boolean): LoadResult {
    if (dirty) { this.latest = { data, step }; this.rev++; this.queueServer(0); this.set({ phase: "saving" }); }
    return { kind: "restore", data, step, from };
  }

  /**
   * The form was filled from a loaded or chosen copy and shows these values (the same information, with the form's own defaults filled in).
   * Remembered as the latest copy without counting as a change, so showing a restored form never causes a save by itself.
   */
  shown(data: Record<string, unknown>, step: number) {
    this.latest = { data, step }; // a later identical update() is recognised as no change; anything already queued still goes out
  }

  /** The driver picked a version after a disagreement. The other one is kept on this device so they can switch back. */
  resolve(choice: "device" | "online"): Snapshot | null {
    const w = this.waiting;
    if (!w) return null;
    this.waiting = null;
    const chosen: Snapshot = choice === "device" ? { data: w.device.data, step: w.device.step } : { data: w.online.data, step: w.online.step };
    const other = choice === "device"
      ? { data: w.online.data, step: w.online.step, savedAt: Date.parse(w.online.updatedAt), from: "online" as const }
      : { data: w.device.data, step: w.device.step, savedAt: w.device.at, from: "device" as const };
    this.previous = { ...other, data: stripOff(other.data, this.o.offDevice) };
    this.set({ hasPrevious: true, phase: "idle" });
    this.base = w.online.version;
    this.latest = chosen; this.rev++; this.saveId = null;
    if (choice === "online") {
      // the online copy was chosen: the server already has exactly this, so there is nothing to send, only the device copy to bring in line
      this.syncedRev = this.rev;
      this.set({ phase: "synced", onlineAt: Date.parse(w.online.updatedAt) });
      void this.writeDevice(false);
    } else {
      this.queueLocal(); this.queueServer(0); this.set({ phase: "saving" });
    }
    return chosen;
  }

  /** Switches to the copy that was set aside, which becomes the current one (and the one it replaces is set aside in turn). */
  swapPrevious(): Snapshot | null {
    const p = this.previous;
    if (!p || !this.latest) return null;
    const back = { data: this.withOffDevice(p.data, this.latest.data), step: p.step };
    this.previous = { data: stripOff(this.latest.data, this.o.offDevice), step: this.latest.step, savedAt: Date.now(), from: p.from === "online" ? "device" : "online" };
    this.latest = back; this.rev++; this.saveId = null;
    this.queueLocal(); this.queueServer(0); this.set({ phase: "saving" });
    return back;
  }

  // ---- saving
  /** Called with the whole form after every change (and the step it is on). Cheap: it only records and schedules. */
  update(data: Record<string, unknown>, step: number) {
    if (this.stopped || this.waiting || !this.ready) return; // before load() has finished nothing is written; while a disagreement is unresolved nothing is written
    if (this.latest && this.latest.step === step && same(this.latest.data, data)) return;
    this.latest = { data, step };
    this.rev++; this.saveId = null; // new content gets a new save id; a retry of the same content keeps its id
    this.queueLocal();
    this.queueServer(SERVER_DELAY);
    this.set({ phase: "saving" });
  }

  private queueLocal() {
    clearTimeout(this.localTimer);
    this.localTimer = setTimeout(() => void this.writeDevice(true), LOCAL_DELAY);
  }

  private async writeDevice(dirty: boolean) {
    const snap = this.latest;
    if (!snap || this.stopped) return;
    const rev = this.rev;
    const ok = await this.store.write(this.o.owner, this.o.form, { data: stripOff(snap.data, this.o.offDevice), step: snap.step, baseVersion: this.base, dirty, previous: this.previous });
    if (rev === this.rev) this.set({ deviceOk: ok });
  }

  private queueServer(delay: number) {
    clearTimeout(this.serverTimer);
    this.serverTimer = setTimeout(() => void this.push(), delay);
  }

  private async push() {
    if (this.stopped || this.inflight || this.waiting || !this.latest || this.rev === this.syncedRev) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) { this.set({ phase: "offline" }); return; } // the "online" event brings us back
    this.inflight = true;
    const snap = this.latest;
    const rev = this.rev;
    const id = (this.saveId ??= newId());
    try {
      const r = await this.api.put({ data: snap.data, step: snap.step, baseVersion: this.base, saveId: id });
      this.base = r.version; this.attempts = 0; this.syncedRev = rev;
      if (rev === this.rev) {
        this.set({ phase: "synced", onlineAt: Date.parse(r.updatedAt) });
        void this.writeDevice(false); // nothing newer is waiting: the device copy is now exactly what the server has
      } else {
        this.saveId = null;
        this.queueServer(0); // changes arrived while this one was on its way: send them next, never in parallel
      }
    } catch (e) {
      this.inflight = false;
      this.fail(e);
      return;
    }
    this.inflight = false;
  }

  private fail(e: unknown) {
    if (e instanceof ApiError && e.code === "draft_conflict") {
      const cur = (e.body?.current ?? null) as ServerDraft | null;
      if (!cur || cur.version === 0 || !this.latest) { this.base = 0; this.saveId = null; this.queueServer(0); return; } // the server copy was deleted: start a new one
      this.waiting = { device: { ...this.latest, at: Date.now() }, online: cur };
      this.base = cur.version;
      this.set({ phase: "conflict" }); // the form notices through the state and asks pendingConflict()
      return;
    }
    if (e instanceof ApiError && e.code === "draft_files_missing" && this.o.onMissingFiles) {
      const kinds = Array.isArray(e.body?.kinds) ? (e.body.kinds as unknown[]).filter((k): k is string => typeof k === "string") : [];
      if (kinds.length) { this.saveId = null; this.o.onMissingFiles(kinds); return; } // the corrected form triggers the next save by itself
    }
    this.noteFailure(e);
    if (e instanceof ApiError && e.code === "session_ended") return;
    if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) return; // the server will never accept this content: retrying only repeats the refusal
    const delay = Math.min(MAX_BACKOFF, 2000 * 2 ** this.attempts++) * (0.75 + Math.random() * 0.5);
    this.queueServer(delay);
  }

  private noteFailure(e: unknown) {
    if (e instanceof ApiError && e.code === "session_ended") this.set({ phase: "signin" });
    else if (e instanceof ApiError && e.isNetwork) this.set({ phase: "offline" });
    else this.set({ phase: "error" });
  }

  /** The two versions waiting for the driver to choose, if a save found a disagreement. */
  pendingConflict(): Versions | null {
    const w = this.waiting;
    return w ? { device: w.device, online: { data: w.online.data, step: w.online.step, at: Date.parse(w.online.updatedAt) } } : null;
  }

  /** Try again now (the person pressed the button, the network came back, or they signed in again). */
  retryNow() { this.attempts = 0; this.queueServer(0); }

  // ---- leaving
  /** Writes whatever is pending to the device straight away and starts the server save: for a tab that is being hidden or closed. */
  flush() {
    if (this.stopped || !this.latest || this.waiting) return;
    clearTimeout(this.localTimer);
    void this.writeDevice(this.rev !== this.syncedRev);
    if (this.rev !== this.syncedRev) { this.queueServer(0); }
  }

  /** The application was sent: the draft has done its job. The server removed its own copy when the application arrived, so only this device's copy is cleared. */
  async finish() {
    this.stop();
    await this.store.remove(this.o.owner, this.o.form);
  }

  /** The driver chose to begin again. */
  async discard() {
    this.stop();
    await this.store.remove(this.o.owner, this.o.form);
    await this.api.del(); // this one is allowed to fail loudly: the caller must not say "cleared" when the online copy is still there
  }

  /** Signing out: the online copy stays for next time. The device copy goes too, unless it holds changes the server never received. */
  async signOut() {
    if (this.latest && this.rev !== this.syncedRev && !this.waiting) {
      clearTimeout(this.serverTimer);
      await this.push();
    }
    const unsynced = !!this.latest && this.rev !== this.syncedRev;
    this.stop();
    if (!unsynced) await this.store.remove(this.o.owner, this.o.form);
    return !unsynced;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.localTimer); clearTimeout(this.serverTimer);
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("pagehide", this.onHide);
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
  }

  private onOnline = () => { if (this.state.phase === "offline" || this.state.phase === "error") this.retryNow(); };
  private onHide = () => this.flush();
  private onVisibility = () => { if (document.visibilityState === "hidden") this.flush(); };

  private set(p: Partial<SyncState>) {
    this.state = { ...this.state, ...p };
    this.o.onChange({ ...this.state });
  }
}

function stripOff(data: Record<string, unknown>, off: string[]): Record<string, unknown> {
  const copy = { ...data };
  for (const k of off) delete copy[k];
  return copy;
}

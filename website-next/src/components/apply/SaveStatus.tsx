"use client";

import { useSyncExternalStore } from "react";
import type { SyncState, Versions } from "@/lib/draftSync";
import { Btn, Buttons, Card, CardHead } from "./ui";

const INITIAL: SyncState = { phase: "idle", onlineAt: null, deviceOk: true, hasPrevious: false };

/** Holds the latest save status outside React state, so a "Saving..." to "Saved" change redraws the status line and not the whole form. */
export function createStatusStore() {
  let state = INITIAL;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next: SyncState) { state = next; listeners.forEach((l) => l()); },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}
export type StatusStore = ReturnType<typeof createStatusStore>;

const clock = (ms: number) => new Date(ms).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * One quiet line that says where the progress is kept. "Saved online" appears only once the server confirmed the latest change; until then the line
 * says it is saving, or that it is on this device only, and why.
 */
export function SaveStatus({ store, onRetry, onSignIn, onStartOver, onSwap }: { store: StatusStore; onRetry: () => void; onSignIn: () => void; onStartOver: () => void; onSwap: () => void }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  let text: string;
  let retry = false;
  if (!state.deviceOk && state.phase !== "synced") text = "Not saved yet. Your browser would not keep this form, so please stay on this page until it is saved online.";
  else switch (state.phase) {
    case "synced": text = state.onlineAt ? `Saved online, ${clock(state.onlineAt)}.` : "Saved online."; break;
    case "saving": text = "Saving..."; break;
    case "offline": text = "No connection. Kept on this device and will be saved online when you are back."; retry = true; break;
    case "error": text = "Kept on this device, but we could not save it online yet. We will try again."; retry = true; break;
    case "signin": text = "Your sign-in expired. Sign in again to save online; what you typed is kept."; break;
    default: return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted" role="status" aria-live="polite">
      <span>{text}</span>
      {retry ? <button type="button" className="text-neon underline-offset-2 hover:underline" onClick={onRetry}>Try now</button> : null}
      {state.phase === "signin" ? <button type="button" className="text-neon underline-offset-2 hover:underline" onClick={onSignIn}>Sign in again</button> : null}
      {state.hasPrevious ? <button type="button" className="text-neon underline-offset-2 hover:underline" onClick={onSwap}>Switch to the other saved version</button> : null}
      <button type="button" className="underline-offset-2 hover:text-white hover:underline" onClick={onStartOver}>Start over</button>
    </div>
  );
}

/** Shown only when the copy on this device and the copy saved online disagree: the one case where we must ask. Nothing is lost whichever is chosen. */
export function ResumeChoice({ versions, onChoose }: { versions: Versions; onChoose: (c: "device" | "online") => void }) {
  return (
    <Card>
      <CardHead title="Which version should we carry on with?" intro="Your application was saved in two places and they differ, probably because you used it on another device or tab. Pick the one to resume. The other is kept, and you can switch back." />
      <div className="flex flex-col gap-3 text-[14px] text-muted">
        <p><span className="text-white">On this device</span>, saved {clock(versions.device.at)}.</p>
        <p><span className="text-white">Saved online</span>, {clock(versions.online.at)}.</p>
      </div>
      <Buttons>
        <Btn kind="ghost" onClick={() => onChoose("device")}>Use this device&apos;s version</Btn>
        <Btn onClick={() => onChoose("online")}>Use the online version</Btn>
      </Buttons>
    </Card>
  );
}

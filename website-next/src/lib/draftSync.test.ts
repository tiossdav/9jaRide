import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftSync } from "./draftSync";
import type { SyncState } from "./draftSync";
import { ApiError } from "./driverApi";
import type { ServerDraft } from "./driverApi";

const server = (version: number, data: Record<string, unknown> = {}): ServerDraft => ({ data, step: 0, version, updatedAt: new Date(1_700_000_000_000).toISOString() });

function make(over: { put?: (p: { data: Record<string, unknown>; step: number; baseVersion: number; saveId: string }) => Promise<ServerDraft>; onMissingFiles?: (k: string[]) => void } = {}) {
  const states: SyncState[] = [];
  const put = vi.fn(over.put ?? (async (p: { baseVersion: number }) => server(p.baseVersion + 1)));
  const del = vi.fn(async () => undefined);
  const get = vi.fn(async () => null);
  const remove = vi.fn(async () => undefined);
  const write = vi.fn<(owner: string, form: string, copy: unknown) => Promise<boolean>>(async () => true);
  const read = vi.fn(async () => null);
  const sync = new DraftSync({
    owner: "driver-1", form: "driver_application", offDevice: ["nin", "lassdri"], onChange: (s) => states.push(s), onMissingFiles: over.onMissingFiles,
    api: { get, put, del }, store: { read, write, remove },
  });
  return { sync, put, del, remove, write, states };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("saving progress", () => {
  it("saves a moment after the last change, one request at a time, each saying which version it was made from", async () => {
    const t = make();
    await t.sync.load();
    t.sync.update({ address: "1 Marina" }, 1);
    t.sync.update({ address: "1 Marina Road" }, 1);
    t.sync.update({ address: "1 Marina Road, Lagos" }, 1);
    await vi.advanceTimersByTimeAsync(1600);
    expect(t.put).toHaveBeenCalledTimes(1); // three changes in a burst, one save
    expect(t.put.mock.calls[0][0]).toMatchObject({ data: { address: "1 Marina Road, Lagos" }, step: 1, baseVersion: 0 });

    t.sync.update({ address: "2 Marina Road, Lagos" }, 1);
    await vi.advanceTimersByTimeAsync(1600);
    expect(t.put).toHaveBeenCalledTimes(2);
    expect(t.put.mock.calls[1][0]).toMatchObject({ baseVersion: 1 });
    t.sync.stop();
  });

  it("does not save when nothing changed", async () => {
    const t = make();
    await t.sync.load();
    t.sync.update({ address: "x" }, 0);
    await vi.advanceTimersByTimeAsync(1600);
    t.sync.update({ address: "x" }, 0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.put).toHaveBeenCalledTimes(1);
    t.sync.stop();
  });

  it("keeps the identity numbers off the device but sends them to the server", async () => {
    const t = make();
    await t.sync.load();
    t.sync.update({ address: "x", nin: "12345678901", lassdri: "LAS-1" }, 1);
    await vi.advanceTimersByTimeAsync(1600);
    expect(t.put.mock.calls[0][0].data).toMatchObject({ nin: "12345678901", lassdri: "LAS-1" });
    const stored = t.write.mock.calls.at(-1)?.[2] as unknown as { data: Record<string, unknown> };
    expect(stored.data).not.toHaveProperty("nin");
    expect(stored.data).not.toHaveProperty("lassdri");
    t.sync.stop();
  });
});

describe("a picture the server does not know", () => {
  it("is taken off the form instead of making every later save fail, and the corrected form is saved", async () => {
    let first = true;
    const missing: string[][] = [];
    const t = make({
      put: async (p) => {
        if (first) { first = false; throw new ApiError(422, "a file in the draft is not yours", "draft_files_missing", { kinds: ["drivers_licence"] }); }
        return server(p.baseVersion + 1);
      },
      onMissingFiles: (kinds) => missing.push(kinds),
    });
    await t.sync.load();
    const uploads = { drivers_licence: { id: "gone", name: "licence.jpg" }, selfie: { id: "ok", name: "me.jpg" } };
    t.sync.update({ uploads }, 4);
    await vi.advanceTimersByTimeAsync(1600);
    expect(missing).toEqual([["drivers_licence"]]);
    expect(t.put).toHaveBeenCalledTimes(1);

    // no retry loop of the same content
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.put).toHaveBeenCalledTimes(1);

    // the form removed the picture, and the corrected form goes out
    t.sync.update({ uploads: { selfie: uploads.selfie } }, 4);
    await vi.advanceTimersByTimeAsync(1600);
    expect(t.put).toHaveBeenCalledTimes(2);
    expect(t.put.mock.calls[1][0].data).toEqual({ uploads: { selfie: uploads.selfie } });
    expect(t.states.at(-1)?.phase).toBe("synced");
    t.sync.stop();
  });

  it("is treated like any other refusal when nobody is listening (no endless retries)", async () => {
    const t = make({ put: async () => { throw new ApiError(422, "no", "draft_files_missing", { kinds: ["selfie"] }); } });
    await t.sync.load();
    t.sync.update({ uploads: { selfie: { id: "x", name: "me.jpg" } } }, 1);
    await vi.advanceTimersByTimeAsync(1600);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(t.put).toHaveBeenCalledTimes(1);
    expect(t.states.at(-1)?.phase).toBe("error");
    t.sync.stop();
  });
});

describe("finishing and starting over", () => {
  it("after the application is sent, only this device's copy is cleared: the server removed its own", async () => {
    const t = make();
    await t.sync.load();
    await t.sync.finish();
    expect(t.remove).toHaveBeenCalledTimes(1);
    expect(t.del).not.toHaveBeenCalled();
  });

  it("starting over clears the copy on the server too", async () => {
    const t = make();
    await t.sync.load();
    await t.sync.discard();
    expect(t.remove).toHaveBeenCalledTimes(1);
    expect(t.del).toHaveBeenCalledTimes(1);
  });
});

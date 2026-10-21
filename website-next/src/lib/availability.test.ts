import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANSWER_TTL_MS, FAILURE_TTL_MS, forgetAvailability, remembered, setClock, startCheck } from "./availability";
import type { Asker } from "./availability";

/** An ask that waits for the test to answer it, so the order in which answers arrive can be chosen. */
function controlled() {
  const calls: { kind: string; value: string; signal: AbortSignal; reply: (free: boolean) => void; fail: (e?: unknown) => void }[] = [];
  const ask: Asker = (kind, value, signal) => new Promise<boolean>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("aborted")));
    calls.push({ kind, value, signal, reply: resolve, fail: (e) => reject(e ?? new Error("no connection")) });
  });
  return { ask, calls };
}

let now = 1_000_000;
beforeEach(() => { now = 1_000_000; setClock(() => now); forgetAvailability(); });
afterEach(() => forgetAvailability());

describe("asking whether a number is taken", () => {
  it("asks the server once and remembers the answer for a few minutes", async () => {
    const { ask, calls } = controlled();
    const first = startCheck("drivers_licence", "ABC123", ask);
    calls[0].reply(true);
    expect(await first.result).toBe(true);

    const again = startCheck("drivers_licence", "ABC123", ask);
    expect(await again.result).toBe(true);
    expect(calls).toHaveLength(1); // coming back to the step did not ask again
    expect(remembered("drivers_licence", "ABC123")).toBe(true);

    now += ANSWER_TTL_MS + 1;
    expect(remembered("drivers_licence", "ABC123")).toBeUndefined(); // stale: asked afresh next time
    const stale = startCheck("drivers_licence", "ABC123", ask);
    expect(calls).toHaveLength(2);
    calls[1].reply(false);
    expect(await stale.result).toBe(false);
  });

  it("keeps the answers for different numbers apart", async () => {
    const { ask, calls } = controlled();
    const a = startCheck("nin", "11111111111", ask);
    const b = startCheck("lassdri", "11111111111", ask);
    expect(calls).toHaveLength(2);
    calls[0].reply(false); calls[1].reply(true);
    expect(await a.result).toBe(false);
    expect(await b.result).toBe(true);
  });

  it("sends one question when two parts of the page ask at the same moment", async () => {
    const { ask, calls } = controlled();
    const a = startCheck("nin", "22222222222", ask);
    const b = startCheck("nin", "22222222222", ask);
    expect(calls).toHaveLength(1);
    calls[0].reply(true);
    expect(await Promise.all([a.result, b.result])).toEqual([true, true]);
  });

  it("calls the question back when nobody is waiting for the answer any more", async () => {
    const { ask, calls } = controlled();
    const c = startCheck("nin", "33333333333", ask);
    c.cancel();
    expect(calls[0].signal.aborted).toBe(true);
    expect(await c.result).toBeNull();
    expect(remembered("nin", "33333333333")).toBeUndefined(); // a question taken back is not a failure to remember
  });

  it("keeps the question going while someone else still wants the answer", async () => {
    const { ask, calls } = controlled();
    const a = startCheck("nin", "44444444444", ask);
    const b = startCheck("nin", "44444444444", ask);
    a.cancel();
    expect(calls[0].signal.aborted).toBe(false);
    calls[0].reply(true);
    expect(await b.result).toBe(true);
    b.cancel(); // cancelling after the answer came is harmless
  });

  it("reports a failure as 'unknown' and does not ask again straight away", async () => {
    const { ask, calls } = controlled();
    const c = startCheck("drivers_licence", "FAIL1", ask);
    calls[0].fail();
    expect(await c.result).toBeNull();
    expect(remembered("drivers_licence", "FAIL1")).toBeNull();

    const soon = startCheck("drivers_licence", "FAIL1", ask);
    expect(await soon.result).toBeNull();
    expect(calls).toHaveLength(1); // a bad connection is not answered with a storm of retries

    now += FAILURE_TTL_MS + 1;
    const later = startCheck("drivers_licence", "FAIL1", ask);
    expect(calls).toHaveLength(2); // after a short wait it may try again
    calls[1].reply(true);
    expect(await later.result).toBe(true);
  });

  it("an answer that arrives late cannot replace the answer for the number now in the box", async () => {
    // the person types AB1, then AB12. The reply for AB1 (slow) arrives after the reply for AB12.
    const { ask, calls } = controlled();
    const old = startCheck("lassdri", "AB1", ask);
    const current = startCheck("lassdri", "AB12", ask);
    calls[1].reply(true);
    expect(await current.result).toBe(true);
    calls[0].reply(false);
    expect(await old.result).toBe(false);
    // each number keeps its own answer; nothing about AB12 was overwritten
    expect(remembered("lassdri", "AB12")).toBe(true);
    expect(remembered("lassdri", "AB1")).toBe(false);
  });

  it("forgets everything when a different driver uses the browser", async () => {
    const { ask, calls } = controlled();
    const c = startCheck("nin", "55555555555", ask);
    calls[0].reply(false);
    await c.result;
    forgetAvailability();
    expect(remembered("nin", "55555555555")).toBeUndefined();
    const fresh = startCheck("nin", "55555555555", ask);
    expect(calls).toHaveLength(2);
    calls[1].reply(true);
    expect(await fresh.result).toBe(true);
  });

  it("survives an ask that throws before it even returns a promise", async () => {
    const boom: Asker = () => { throw new Error("broken"); };
    const c = startCheck("nin", "66666666666", boom);
    expect(await c.result).toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";
import { ServerError } from "@nyte-ai/sdk/server";
import { requestPairing } from "../src/computers/pairing.ts";
import type { AskToPair } from "../src/computers/pairing.ts";
import { outboxStore } from "../src/store/saved.ts";
import type { KeyValue } from "../src/store/saved.ts";

type Answer = "waiting" | "paired" | "rejected" | "closed";
type Step =
  | { readonly kind: "event"; readonly state: Answer; readonly code?: string }
  | { readonly kind: "fail"; readonly error: Error }
  | { readonly kind: "hang" };
type Script = readonly Step[];

const event = (state: Answer, code?: string): Step => ({ kind: "event", state, code });
const fail = (error: Error): Step => ({ kind: "fail", error });
const HANG: Step = { kind: "hang" };

function fakeServer(script: Script) {
  const asked: unknown[] = [];
  const ask: AskToPair = async function* (params, signal) {
    asked.push(params);
    for (const step of script) {
      if (step.kind === "hang") {
        await new Promise<void>((_, reject) =>
          signal.addEventListener("abort", () =>
            reject(new ServerError("canceled", "The call was canceled.")),
          ),
        );
      } else if (step.kind === "fail") {
        throw step.error;
      } else {
        yield step.code === undefined
          ? { state: step.state }
          : { state: step.state, code: step.code };
      }
    }
  };
  return { ask, asked };
}

function pair(script: Script, signal = new AbortController().signal, answerWithinMs = 1000) {
  const { ask, asked } = fakeServer(script);
  const codes: string[] = [];
  const outcome = requestPairing(ask, {
    token: "T0K3N",
    name: "Kim’s iPhone",
    signal,
    onCode: (code) => codes.push(code),
    answerWithinMs,
  });
  return { outcome, codes, asked };
}

describe("requestPairing", () => {
  it("shows the code, then pairs once the owner confirms it on the Mac", async () => {
    const { outcome, codes, asked } = pair([event("waiting", "042137"), event("paired")]);

    expect(await outcome).toEqual({ kind: "paired" });
    expect(codes).toEqual(["042137"]);
    expect(asked).toEqual([{ token: "T0K3N", name: "Kim’s iPhone" }]);
  });

  it.each(["rejected", "closed"] as const)("ends %s as the server says", async (state) => {
    const { outcome } = pair([event("waiting", "1"), event(state)]);
    expect(await outcome).toEqual({ kind: state });
  });

  it("passes on the server's words for a used or stale link", async () => {
    const message = "This pairing link isn't the server's open one.";
    const { outcome, codes } = pair([fail(new ServerError("denied", message))]);
    expect(await outcome).toEqual({ kind: "denied", message });
    expect(codes).toEqual([]);
  });

  it("gives up as unreachable when the server never answers", async () => {
    const { outcome } = pair([HANG], new AbortController().signal, 20);
    expect(await outcome).toEqual({ kind: "unreachable", message: "The server didn’t answer." });
  });

  it("keeps waiting for the owner past the answer time once the code is shown", async () => {
    vi.useFakeTimers();
    try {
      const owner = new AbortController();
      const shown = Promise.withResolvers<string>();
      const outcome = requestPairing(fakeServer([event("waiting", "7"), HANG]).ask, {
        token: "t",
        name: "n",
        signal: owner.signal,
        onCode: shown.resolve,
        answerWithinMs: 20,
      });
      expect(await shown.promise).toBe("7");
      await vi.advanceTimersByTimeAsync(1000);
      owner.abort();
      expect(await outcome).toEqual({ kind: "cancelled" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a dropped socket as unreachable", async () => {
    const { outcome } = pair([fail(new ServerError("unavailable", "The connection closed."))]);
    expect(await outcome).toEqual({ kind: "unreachable", message: "The connection closed." });
  });
});

describe("outboxStore", () => {
  function memory(): KeyValue {
    const values = new Map<string, string>();
    return {
      getString: (key) => values.get(key),
      set: (key, value) => void values.set(key, value),
      remove: (key) => values.delete(key),
    };
  }

  it("keeps queued messages in order across a restart, and a resave in its place", () => {
    const records = memory();
    const first = outboxStore(records);
    first.save({ kind: "send", id: "e1", chat: "c", text: "one" });
    first.save({ kind: "send", id: "e2", chat: "c", text: "two" });
    first.save({ kind: "send", id: "e1", chat: "c", text: "one", delivery: "queue" });
    first.save({ kind: "edit", id: "e3", chat: "c", text: "three", entry: "e0" });
    first.remove("e2");

    expect(outboxStore(records).load()).toEqual([
      { kind: "send", id: "e1", chat: "c", text: "one", delivery: "queue" },
      { kind: "edit", id: "e3", chat: "c", text: "three", entry: "e0" },
    ]);
  });

  it("drops what it can't read", () => {
    const records = memory();
    records.set(
      "outbox",
      JSON.stringify([
        { kind: "send", id: 1 },
        { kind: "edit", id: "x" },
      ]),
    );
    expect(outboxStore(records).load()).toEqual([]);
  });
});

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createWarmPool } from "../src/harness/session.ts";
import type { WarmEntry } from "../src/harness/session.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function session(closed: string[], name: string, isBusy = () => false): WarmEntry {
  return {
    cwd: "/repo",
    lastEntry: "entry_1",
    hasExited: () => false,
    isBusy,
    close: async () => void closed.push(name),
  };
}

test("resumable sessions wait two minutes, then for the last viewer, up to eight minutes total", async () => {
  const closed: string[] = [];
  const pool = createWarmPool<WarmEntry>();
  const left = Promise.withResolvers<void>();
  const watched = vi.fn(
    (signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  );

  pool.park("away", session(closed, "away"), async () => undefined);
  pool.park("reading", session(closed, "reading"), () => left.promise);
  pool.park("stays", session(closed, "stays"), watched);
  pool.park("no-resume", session(closed, "no-resume"));
  await vi.advanceTimersByTimeAsync(119_999);
  expect(closed).toEqual([]);
  expect(watched).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(closed).toEqual(["away"]);
  expect(watched).toHaveBeenCalledOnce();
  left.resolve();
  await vi.advanceTimersByTimeAsync(359_999);
  expect(closed).toEqual(["away", "reading"]);
  await vi.advanceTimersByTimeAsync(1);
  expect(closed).toEqual(["away", "reading", "stays"]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(closed).toEqual(["away", "reading", "stays", "no-resume"]);
});

test("a viewer leaving cannot close a reused session or interrupt new background work", async () => {
  const closed: string[] = [];
  const pool = createWarmPool<WarmEntry>();
  const left = Promise.withResolvers<void>();
  const watching = vi.fn(() => left.promise);
  let busy = false;
  const first = session(closed, "first");

  pool.park("first", first, watching);
  pool.park(
    "second",
    session(closed, "second", () => busy),
    watching,
  );
  await vi.advanceTimersByTimeAsync(120_000);
  expect(watching).toHaveBeenCalledTimes(2);
  expect(pool.take("first")).toBe(first);
  pool.park("first", first, watching);
  busy = true;
  left.resolve();
  await vi.advanceTimersByTimeAsync(119_999);
  expect(closed).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(closed).toEqual(["first"]);
  busy = false;
  await vi.advanceTimersByTimeAsync(120_000);
  expect(closed).toEqual(["first", "second"]);
});

test("background work protects a viewed session past eight minutes without restarting the viewing window", async () => {
  const pool = createWarmPool<WarmEntry>();
  const closed: string[] = [];
  let busy = true;
  const reading = Promise.withResolvers<void>();

  pool.park(
    "chat",
    session(closed, "chat", () => busy),
    () => reading.promise,
  );
  await vi.advanceTimersByTimeAsync(8 * 60_000);
  expect(closed).toEqual([]);
  busy = false;
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(closed).toEqual(["chat"]);
});

test("an idle session closes after its wait, and one with a subagent at work only once that ends", async () => {
  const closed: string[] = [];
  let working = true;
  const pool = createWarmPool<WarmEntry>(1000);

  pool.park("idle", session(closed, "idle"));
  pool.park(
    "busy",
    session(closed, "busy", () => working),
  );
  await vi.advanceTimersByTimeAsync(5000);
  expect(closed).toEqual(["idle"]);

  working = false;
  await vi.advanceTimersByTimeAsync(1000);
  expect(closed).toEqual(["idle", "busy"]);
});

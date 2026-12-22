import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { expectCollected } from "../../../test/collectable.ts";
import { openTerminal, restoreSession } from "./vt/test/harness.ts";
import { restTerminal } from "./resting-terminal.ts";
import type { RestingTerminal } from "./resting-terminal.ts";

const encoder = new TextEncoder();

let shown = false;
let resting: RestingTerminal | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  shown = false;
});

afterEach(() => {
  resting?.dispose();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

async function rest(): Promise<RestingTerminal> {
  const { terminal } = await openTerminal();

  resting = restTerminal(terminal, {
    shown: () => shown,
    restore: async (snapshot) => (await restoreSession(snapshot)).terminal,
    woken: () => undefined,
  });

  return resting;
}

function rows(count: number): Uint8Array {
  return encoder.encode(
    Array.from(
      { length: count },
      (_, row) => `\u001B[3${String(row % 8)}mrow ${String(row)}\r\n`,
    ).join(""),
  );
}

function top({ terminal }: RestingTerminal): string {
  terminal.frame(true);

  return Array.from({ length: 10 }, (_, column) => terminal.screen.text(column))
    .join("")
    .trim();
}

test("a hidden, quiet terminal sleeps and wakes with its whole history where it was scrolled", async () => {
  const kept = await rest();
  kept.terminal.write(rows(5000));
  kept.terminal.scroll(-3000);
  const before = { top: top(kept), bar: kept.terminal.scrollbar() };

  vi.advanceTimersByTime(30_000);
  expect(kept.asleep()).toBe(true);
  await kept.wake();

  expect(kept.asleep()).toBe(false);
  expect({ top: top(kept), bar: kept.terminal.scrollbar() }).toEqual(before);
  kept.terminal.write(encoder.encode("more"));
});

async function restWeakly(): Promise<WeakRef<object>> {
  const { terminal } = await openTerminal();

  resting = restTerminal(terminal, {
    shown: () => false,
    restore: async (snapshot) => (await restoreSession(snapshot)).terminal,
    woken: () => undefined,
  });

  return new WeakRef(terminal);
}

test("a sleeping terminal lets its emulator go", async () => {
  const emulator = await restWeakly();

  vi.advanceTimersByTime(30_000);
  expect(resting?.asleep()).toBe(true);

  await expectCollected({ emulator });
});

test("a terminal in use, on screen or with a selection stays awake", async () => {
  const kept = await rest();

  vi.advanceTimersByTime(29_000);
  kept.used();
  vi.advanceTimersByTime(29_000);
  expect(kept.asleep()).toBe(false);

  shown = true;
  vi.advanceTimersByTime(60_000);
  expect(kept.asleep()).toBe(false);

  shown = false;
  kept.used();
  vi.advanceTimersByTime(30_000);
  expect(kept.asleep()).toBe(true);
});

test("waking twice at once restores one screen", async () => {
  const kept = await rest();
  vi.advanceTimersByTime(30_000);
  const first = kept.wake();

  expect(kept.wake()).toBe(first);
  await first;
  expect(kept.wake()).toBeUndefined();
});

test("a new snapshot replaces a sleeping screen", async () => {
  const kept = await rest();
  kept.terminal.write(encoder.encode("old"));
  vi.advanceTimersByTime(30_000);
  const next = await openTerminal();
  next.terminal.write(encoder.encode("new"));

  await kept.replace(() => Promise.resolve(next.terminal));

  expect(kept.asleep()).toBe(false);
  expect(top(kept)).toBe("new");
});

test("closing a terminal while it wakes keeps nothing", async () => {
  const kept = await rest();
  vi.advanceTimersByTime(30_000);
  const waking = kept.wake();
  kept.dispose();
  await waking;

  expect(() => kept.terminal.scrollbar()).toThrow("terminal is asleep");
});

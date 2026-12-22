// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  RECENT_RUNNING,
  RECENT_STILL,
  RUNNING_GAP_MS,
  useWarmRecentChats,
} from "./use-warm-recent-chats.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function row(id: string, sequence: number, extra: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: id,
    created_at: "2026-12-11T10:00:00.000Z",
    updated_at: "2026-12-11T10:00:05.000Z",
    sequence: String(sequence),
    ...extra,
  };
}

function warming() {
  const read: string[] = [];
  let going = 0;
  let most = 0;
  let rows: readonly ChatsRow[] = [];
  const failing = new Set<string>();
  const stub = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    call: async (_method: string, { chat }: { readonly chat: string }) => {
      read.push(chat);
      most = Math.max(most, (going += 1));
      await new Promise((resolve) => setTimeout(resolve, 10));
      going -= 1;
      if (failing.has(chat)) throw new Error("no such chat");
      const { sequence } = rows.find((one) => one.id === chat) ?? row(chat, 0);

      return { sequence, read_through: sequence, runs: [], turns: [] };
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the reads the hook makes.
  const connection = stub as unknown as Connection;
  function Probe({ shown }: { readonly shown: readonly ChatsRow[] }) {
    useWarmRecentChats(connection, shown);
    return null;
  }
  const root = createRoot(document.createElement("div"));

  return {
    failing,
    most: () => most,
    show: async (next: readonly ChatsRow[], ms: number): Promise<readonly string[]> => {
      read.length = 0;
      rows = next;
      act(() => root.render(<Probe shown={next} />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

      return [...read];
    },
    end: () => act(() => root.unmount()),
  };
}

test("the recent chats are read once each, one at a time, then only the ones that move, and one that fails doesn't hold up the rest", async () => {
  const warm = warming();
  const rows = Array.from({ length: RECENT_STILL + 3 }, (_, index) => row(`c${String(index)}`, 50));
  warm.failing.add("c1");
  const first = await warm.show(rows, 1000);

  expect(first).toEqual(rows.slice(0, RECENT_STILL).map((one) => one.id));
  expect(warm.most()).toBe(1);
  expect(await warm.show([row("c5", 60), ...rows.filter((one) => one.id !== "c5")], 1000)).toEqual([
    "c5",
  ]);
  warm.end();
});

test("the 8 most recent running chats take turns, one a gap, and one whose run ends is read at once", async () => {
  const warm = warming();
  const running = (sequence: number) =>
    Array.from({ length: RECENT_RUNNING + 2 }, (_, index) =>
      row(`r${String(index)}`, sequence + index, { status: "running" }),
    );
  const round = RECENT_RUNNING * (RUNNING_GAP_MS + 20);
  const recent = Array.from({ length: RECENT_RUNNING }, (_, index) => `r${String(index)}`);

  expect(await warm.show(running(100), RUNNING_GAP_MS / 2)).toEqual(["r0"]);
  expect(await warm.show(running(100), round)).toEqual(recent.slice(1));
  expect((await warm.show(running(300), round)).toSorted()).toEqual(recent);

  expect(
    await warm.show([row("r3", 400), ...running(400).filter((one) => one.id !== "r3")], 100),
  ).toContain("r3");
  warm.end();
});

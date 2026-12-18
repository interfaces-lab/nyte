import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createExpansionMemory } from "./explorer-expansion.ts";
import type { ExpansionSource } from "./explorer-expansion.ts";

interface FakeRow {
  readonly path: string;
  readonly isExpanded: boolean;
}

function fakeTree(rows: FakeRow[]): {
  readonly tree: ExpansionSource;
  readonly change: () => void;
} {
  const listeners = new Set<() => void>();
  const tree: ExpansionSource = {
    getVisibleCount: () => rows.length,
    getVisibleRows: () => rows.map((row) => ({ ...row, kind: "directory" as const })),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    tree,
    change: () => {
      for (const listener of listeners) listener();
    },
  };
}

describe("createExpansionMemory", () => {
  const stored = new Map<string, string>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
      addEventListener: () => undefined,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    stored.clear();
  });

  test("starts with nothing open for a folder it has never seen", () => {
    expect(createExpansionMemory("/repo").keepOpen(["src/main.ts"])).toEqual([]);
  });

  test("keeps what was opened across a remount of the same folder", () => {
    const rows = [
      { path: "src/", isExpanded: true },
      { path: "docs/", isExpanded: false },
    ];
    const { tree, change } = fakeTree(rows);
    const first = createExpansionMemory("/repo");
    const stop = first.attach(tree);

    change();
    vi.runAllTimers();
    stop();

    const paths = ["src/main.ts", "docs/readme.md"];

    expect(createExpansionMemory("/repo").keepOpen(paths)).toEqual(["src/"]);
    expect(createExpansionMemory("/other").keepOpen(paths)).toEqual([]);
  });

  test("remembers a folder under a closed parent and forgets folders that are gone", () => {
    const rows = [
      { path: "src/", isExpanded: true },
      { path: "src/lib/", isExpanded: true },
    ];
    const { tree } = fakeTree(rows);
    const memory = createExpansionMemory("/repo");
    const stop = memory.attach(tree);

    memory.keepOpen(["src/lib/a.ts"]);
    rows.splice(0, rows.length, { path: "src/", isExpanded: false });

    expect(memory.keepOpen(["src/lib/a.ts"])).toEqual(["src/lib/"]);
    expect(memory.keepOpen(["other.ts"])).toEqual([]);
    stop();
  });

  test("clear forgets every folder", () => {
    const { tree } = fakeTree([{ path: "src/", isExpanded: true }]);
    const memory = createExpansionMemory("/repo");
    const stop = memory.attach(tree);

    memory.keepOpen(["src/a.ts"]);
    stop();
    memory.clear();

    expect(createExpansionMemory("/repo").keepOpen(["src/a.ts"])).toEqual([]);
  });
});

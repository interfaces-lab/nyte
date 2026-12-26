import { expect, test } from "vitest";
import { createLayout, frontDocument, focusedPane, openTab, terminalTabs } from "./split-layout.ts";
import { keptTerminals } from "./kept-terminals.ts";
import { withKeptTerminals } from "./terminals.tsx";

function memory() {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

let next = 0;
const newId = (): string => `node-${String((next += 1))}`;

test("a reload finds the window's terminal tabs on the shells they showed, in order", () => {
  const area = memory();
  const before = keptTerminals(area, "/work/repo");

  before.keep({ kind: "terminal", id: "a", title: "Terminal 1" }, "term_a");
  before.keep({ kind: "terminal", id: "b", title: "Terminal 2" }, "term_b");
  before.retitle("a", "pnpm dev");
  before.keep({ kind: "terminal", id: "b", title: "Terminal 2" }, "term_b2");

  const after = keptTerminals(area, "/work/repo");

  expect(after.read()).toEqual({
    away: false,
    terminals: [
      { tab: { kind: "terminal", id: "a", title: "pnpm dev" }, terminal: "term_a" },
      { tab: { kind: "terminal", id: "b", title: "Terminal 2" }, terminal: "term_b2" },
    ],
  });
  expect(after.terminal("b")).toBe("term_b2");
  expect(
    terminalTabs(withKeptTerminals(createLayout(newId), after, newId)).map((tab) => tab.id),
  ).toEqual(["a", "b"]);
});

test("a closed tab and one put away come back as they were left", () => {
  const area = memory();
  const kept = keptTerminals(area, "/work/repo");

  kept.keep({ kind: "terminal", id: "a", title: "Terminal 1" }, "term_a");
  kept.keep({ kind: "terminal", id: "b", title: "Terminal 2" }, "term_b");
  kept.forget("a");
  kept.putAway(true);

  const after = keptTerminals(area, "/work/repo");

  expect(after.read()).toEqual({
    away: true,
    terminals: [{ tab: { kind: "terminal", id: "b", title: "Terminal 2" }, terminal: "term_b" }],
  });
  expect(after.terminal("a")).toBeUndefined();
  expect(terminalTabs(withKeptTerminals(createLayout(newId), after, newId))).toEqual([]);
});

test("another folder's terminals, or storage that can't be read, keep nothing", () => {
  const area = memory();

  keptTerminals(area, "/work/repo").keep({ kind: "terminal", id: "a", title: "T" }, "term_a");

  expect(keptTerminals(area, "/work/other").read().terminals).toEqual([]);

  area.setItem("nyte.code.window:terminals", "{not json");
  expect(keptTerminals(area, "/work/repo").read()).toEqual({ away: false, terminals: [] });
  expect(keptTerminals(undefined, "/work/repo").read().terminals).toEqual([]);
});

test("a reload leaves the focus on the file, and the file stays the one a reload opens", () => {
  const kept = keptTerminals(memory(), "/work/repo");

  kept.keep({ kind: "terminal", id: "a", title: "Terminal 1" }, "term_a");
  const file = { kind: "file", path: "src/main.ts" } as const;
  const layout = withKeptTerminals(openTab(createLayout(newId), file), kept, newId);

  expect(terminalTabs(layout)).toHaveLength(1);
  expect(focusedPane(layout).content.tabs).toEqual([file]);
  expect(frontDocument(layout)).toEqual(file);
});

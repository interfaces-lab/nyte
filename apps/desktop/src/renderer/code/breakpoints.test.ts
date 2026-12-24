import type { DebugRow } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { listenerSet } from "../lib/listener-set.ts";
import { adapterFor, Breakpoints, breakpointDetail, MOST_BREAKPOINTS } from "./breakpoints.ts";
import type { KeptDebug } from "./breakpoints.ts";

const FOLDER = "/repo";

function memory() {
  const listeners = listenerSet();
  let kept: KeptDebug = {};

  return {
    get: () => kept,
    set: (next: KeptDebug) => {
      kept = next;
      listeners.notify();
    },
    subscribe: listeners.subscribe,
  };
}

const lines = (held: Breakpoints): readonly string[] =>
  held.get().breakpoints.map(({ path, line }) => `${path}:${String(line)}`);

const newline = (line: number) => [
  {
    range: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 0 } },
    text: "\n",
  },
];

test("breakpoints are kept for the folder, move with one pane's edits however many show the file, and go with their line", () => {
  const store = memory();
  const held = new Breakpoints(FOLDER, store);
  const panes = [{}, {}] as const;
  const close = panes.map((pane) => held.opened("a.go", pane, "one\ntwo\nthree\n"));

  held.set({ path: "a.go", line: 2, text: "two" }, { condition: "i == 1", hits: 3 });
  held.set({ path: "b.go", line: 2, text: "b" });
  for (const pane of panes) held.edited("a.go", pane, newline(1), () => "two");
  expect(lines(held)).toEqual(["a.go:3", "b.go:2"]);
  expect(lines(new Breakpoints(FOLDER, store))).toEqual(["a.go:3", "b.go:2"]);
  expect(new Breakpoints("/other", store).get().breakpoints).toEqual([]);

  close[0]?.();
  held.edited("a.go", panes[1], newline(1), () => "two");
  expect(lines(held)).toEqual(["a.go:4", "b.go:2"]);
  held.edited(
    "a.go",
    panes[1],
    [{ range: { start: { line: 2, character: 0 }, end: { line: 4, character: 0 } }, text: "" }],
    () => "",
  );
  expect(lines(held)).toEqual(["b.go:2"]);
});

test("a breakpoint that is off stays off when what it does is changed", () => {
  const held = new Breakpoints(FOLDER, memory());

  held.set({ path: "pkg/a.go", line: 2 });
  held.enable(new Set(held.get().breakpoints.map(({ id }) => id)), false);
  held.set({ path: "pkg/a.go", line: 2 }, { condition: "i == 1" });
  expect(held.at("pkg/a.go", 2)).toMatchObject({ condition: "i == 1", disabled: true });
});

test("breakpoints go with their file, or its folder, to another name", () => {
  const held = new Breakpoints(FOLDER, memory());

  held.set({ path: "pkg/a.go", line: 2 });
  held.set({ path: "pkg2/a.go", line: 2 });
  held.renamed("pkg/", "cart/");
  held.renamed("cart/a.go", "cart/b.go");
  expect(lines(held).toSorted()).toEqual(["cart/b.go:2", "pkg2/a.go:2"]);
});

test("a file that changed while it was closed has its breakpoints at the nearest line with their text", () => {
  const store = memory();
  const held = new Breakpoints(FOLDER, store);

  held.set({ path: "a.go", line: 2, text: "  sum += line" });
  held.set({ path: "a.go", line: 3, text: "gone" });
  held.opened("a.go", {}, "sum += line\n\n\nx\nsum += line\n");
  expect(lines(held)).toEqual(["a.go:1", "a.go:3"]);
});

test("another window's breakpoints are taken, and the lines of a file this one has open are its own", () => {
  const store = memory();
  const here = new Breakpoints(FOLDER, store);
  const there = new Breakpoints(FOLDER, store);

  here.start();
  there.start();
  here.set({ path: "a.go", line: 2, text: "two" });
  expect(lines(there)).toEqual(["a.go:2"]);
  const pane = {};

  here.opened("a.go", pane, "one\ntwo\n");
  here.edited("a.go", pane, newline(1), () => "two");
  expect(lines(there)).toEqual(["a.go:3"]);
  there.set({ path: "c.go", line: 1 });
  expect(lines(here)).toEqual(["a.go:3", "c.go:1"]);
  there.remove(new Set(there.get().breakpoints.map(({ id }) => id)));
  expect(lines(here)).toEqual([]);
});

test("a folder has as many breakpoints as a launch takes, and one more is refused", () => {
  const held = new Breakpoints(FOLDER, memory());

  for (let line = 1; line <= MOST_BREAKPOINTS; line += 1) held.set({ path: "a.go", line });
  expect(held.set({ path: "a.go", line: MOST_BREAKPOINTS + 1 })).toBe(false);
  expect(held.set({ path: "a.go", line: 1 }, { log: "x" })).toBe(true);
});

test("a file's adapter is the first whose names match it, and a breakpoint says what it does", () => {
  const rows: DebugRow[] = [
    { name: "dlv", files: ["*.go"], state: "ready", launches: ["test"] },
    { name: "js-debug", files: ["*.ts", "*.mjs"], state: "missing", launches: ["program"] },
  ];

  expect(
    ["a/b.go", "a/b.test.ts", "b.mjs", "b.md", "b.go.txt", "bgo"].map(
      (path) => adapterFor(rows, path)?.name,
    ),
  ).toEqual(["dlv", "js-debug", "js-debug", undefined, undefined, undefined]);
  expect(breakpointDetail({ condition: "i > 1", hits: 2, log: "i={i}" })).toBe(
    "when i > 1, at hit 2, logs i={i}",
  );
});

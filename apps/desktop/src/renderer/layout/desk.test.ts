import { existsSync, readFileSync } from "node:fs";
import type { DesksDesk, DesksOp } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import { applyDeskOps, rebase } from "./desk.ts";
import type {
  Bench,
  BenchTab,
  ChatPaneContent,
  Desk,
  DeskErrorCode,
  DeskLayout,
  DeskLayoutTarget,
  DeskOp,
  DeskTab,
} from "./desk.ts";
import { readDesk, readOp } from "./desk-wire.ts";
import type { Edge, LayoutNode, PaneNode, PaneSize, SplitChild } from "./tree.ts";

const chat = (id: string, chatId = id): PaneNode<ChatPaneContent> => ({
  kind: "pane",
  id,
  content: { kind: "chat", chat: chatId },
});

const split = <C>(
  id: string,
  direction: "row" | "column",
  ...children: readonly SplitChild<C>[]
): LayoutNode<C> => {
  const [first, second, ...rest] = children;

  if (first === undefined || second === undefined) throw new Error("A split needs two children");

  return { kind: "split", id, direction, children: [first, second, ...rest] };
};

const child = <C>(node: LayoutNode<C>, size: PaneSize = 1): SplitChild<C> => ({ node, size });

const tab = (id: string, root: LayoutNode<ChatPaneContent>): DeskTab => ({
  id,
  preview: false,
  layout: { root },
});

const makeDesk = (tabs: readonly DeskTab[], benches: readonly Bench[] = []): Desk => ({
  id: "d1",
  label: "Desk",
  revision: 3,
  tabs,
  benches,
});

const t1 = (): Desk => makeDesk([tab("t1", chat("p1", "c1"))]);

const inTab: DeskLayoutTarget = { tab: "t1" };

const toBench: DeskLayoutTarget = { bench: "/repo" };

function applied(desk: Desk, ...ops: DeskOp[]): Desk {
  const result = applyDeskOps(desk, ops);

  if (result.kind === "error") throw new Error(`Op ${String(result.op)} failed: ${result.code}`);

  return result.desk;
}

function refused(
  desk: Desk,
  ...ops: DeskOp[]
): { readonly code: DeskErrorCode; readonly op: number } {
  const result = applyDeskOps(desk, ops);

  if (result.kind === "ok") throw new Error("The batch applied");

  return { code: result.code, op: result.op };
}

function readTabLayout(desk: Desk, id = "t1"): DeskLayout<ChatPaneContent> {
  const found = desk.tabs.find((entry) => entry.id === id);

  if (found === undefined) throw new Error(`No tab ${id}`);

  return found.layout;
}

function findBench(desk: Desk, folder = "/repo"): Bench {
  const found = desk.benches.find((entry) => entry.folder === folder);

  if (found === undefined) throw new Error(`No bench ${folder}`);

  return found;
}

function shape<C>(node: LayoutNode<C>, label: (content: C) => string): string {
  if (node.kind === "pane") return label(node.content);

  if (node.kind === "stack") {
    return `[${node.panes.map((pane) => `${label(pane.content)}${pane.id === node.active ? "*" : ""}`).join(" ")}]`;
  }

  return `${node.direction}(${node.children
    .map((entry) => `${shape(entry.node, label)}${entry.collapsed === true ? "_" : ""}`)
    .join(" ")})`;
}

const chatLabel = (content: ChatPaneContent): string =>
  content.kind === "chat" ? content.chat : content.draft;

const show = (desk: Desk, id = "t1"): string => shape(readTabLayout(desk, id).root, chatLabel);

const showBench = (desk: Desk, folder = "/repo"): string => {
  const { layout } = findBench(desk, folder);

  return layout === undefined ? "none" : shape(layout.root, (slot) => slot);
};

const sizes = (node: LayoutNode<unknown>): readonly PaneSize[] =>
  node.kind === "split" ? node.children.map((entry) => entry.size) : [];

const open = (
  id: string,
  target: string,
  edge: Edge = "end",
): Extract<DeskOp, { readonly kind: "pane.open" }> => ({
  kind: "pane.open",
  layout: inTab,
  new_pane: { id, content: { kind: "chat", chat: `c${id.slice(1)}` } },
  place: { kind: "beside", target, edge },
});

const three = (): Desk => applied(t1(), open("p2", "p1"), open("p3", "p2"));

describe("tabs", () => {
  test("tab.open adds a tab at the end or at an index, and tab.move and tab.set change it", () => {
    const desk = applied(
      t1(),
      { kind: "tab.open", new_tab: tab("t2", chat("p2", "c2")) },
      { kind: "tab.open", new_tab: tab("t0", chat("p0", "c0")), index: 0 },
      { kind: "tab.move", tab: "t0", index: 9 },
      { kind: "tab.set", tab: "t1", preview: true },
    );

    expect(desk.tabs.map((entry) => entry.id)).toEqual(["t1", "t2", "t0"]);
    expect(desk.tabs[0]?.preview).toBe(true);
    expect(desk.revision).toBe(3);
  });

  test("tab.open checks the layout it is given", () => {
    const stacked: DeskTab = {
      id: "t2",
      preview: false,
      layout: { root: { kind: "stack", id: "s", panes: [chat("a"), chat("b")], active: "a" } },
    };

    expect(refused(t1(), { kind: "tab.open", new_tab: tab("p1", chat("x", "c9")) }).code).toBe(
      "id_in_use",
    );
    expect(refused(t1(), { kind: "tab.open", new_tab: tab("t2", chat("p1", "c9")) }).code).toBe(
      "id_in_use",
    );
    expect(refused(t1(), { kind: "tab.open", new_tab: tab("t2", chat("p2", "c1")) }).code).toBe(
      "already_open",
    );
    expect(refused(t1(), { kind: "tab.open", new_tab: stacked }).code).toBe("invalid");
    expect(
      refused(t1(), {
        kind: "tab.open",
        new_tab: { ...tab("t2", chat("p2", "c2")), layout: { root: chat("p2", "c2"), zoom: "x" } },
      }).code,
    ).toBe("invalid");
  });

  test("tab ops name a tab that exists", () => {
    expect(refused(t1(), { kind: "tab.close", tab: "t9" }).code).toBe("not_found");
    expect(refused(t1(), { kind: "tab.move", tab: "t9", index: 0 }).code).toBe("not_found");
    expect(refused(t1(), { kind: "tab.set", tab: "t9", preview: true }).code).toBe("not_found");
  });
});

describe("pane.move", () => {
  test("a move ends the zoom, as in the kit", () => {
    const desk = applied(
      three(),
      { kind: "pane.zoom", layout: inTab, pane: "p2" },
      {
        kind: "pane.move",
        layout: inTab,
        pane: "p1",
        place: { kind: "beside", target: "p3", edge: "end" },
      },
    );

    expect(readTabLayout(desk)).not.toHaveProperty("zoom");
  });
});

describe("replace, resize, zoom, collapse, activate", () => {
  test("pane.replace swaps the content, and refuses a chat open elsewhere", () => {
    const desk = applied(three(), {
      kind: "pane.replace",
      layout: inTab,
      pane: "p2",
      content: { kind: "chat", chat: "c9" },
    });

    expect(show(desk)).toBe("row(c1 c9 c3)");
    expect(
      refused(desk, {
        kind: "pane.replace",
        layout: inTab,
        pane: "p2",
        content: { kind: "chat", chat: "c1" },
      }).code,
    ).toBe("already_open");
    expect(
      applied(desk, {
        kind: "pane.replace",
        layout: inTab,
        pane: "p2",
        content: { kind: "chat", chat: "c9" },
      }),
    ).toEqual(desk);
  });

  test("pane.resize takes one valid size per child of a split", () => {
    const desk = three();
    const id = readTabLayout(desk).root.id;
    const resize = (target: string, values: readonly PaneSize[]): DeskOp => ({
      kind: "pane.resize",
      layout: inTab,
      split: target,
      sizes: values,
    });

    expect(sizes(readTabLayout(applied(desk, resize(id, [{ px: 300 }, 1, 2]))).root)).toEqual([
      { px: 300 },
      1,
      2,
    ]);
    expect(refused(desk, resize(id, [1, 1])).code).toBe("invalid_sizes");
    expect(refused(desk, resize(id, [1, -1, 1])).code).toBe("invalid_sizes");
    expect(refused(desk, resize("p1", [1, 1, 1])).code).toBe("invalid");
    expect(refused(desk, resize("nope", [1, 1, 1])).code).toBe("not_found");
  });

  test("collapse keeps the zoom, and activate unfolds and ends a zoom on another group", () => {
    const desk = applied(
      three(),
      { kind: "pane.zoom", layout: inTab, pane: "p1" },
      { kind: "pane.collapse", layout: inTab, node: "p3", collapsed: true },
    );

    expect(show(desk)).toBe("row(c1 c2 c3_)");
    expect(readTabLayout(desk).zoom).toBe("p1");
    const activated = applied(desk, { kind: "pane.activate", layout: inTab, pane: "p3" });

    expect(show(activated)).toBe("row(c1 c2 c3)");
    expect(readTabLayout(activated)).not.toHaveProperty("zoom");
  });

  test("activating the first pane still ends a zoom on another group", () => {
    const desk = applied(
      three(),
      { kind: "pane.zoom", layout: inTab, pane: "p2" },
      {
        kind: "pane.activate",
        layout: inTab,
        pane: "p1",
      },
    );

    expect(readTabLayout(desk)).not.toHaveProperty("zoom");
  });

  test("a collapsed zoomed pane stays folded", () => {
    const desk = applied(
      three(),
      { kind: "pane.zoom", layout: inTab, pane: "p3" },
      { kind: "pane.collapse", layout: inTab, node: "p3", collapsed: true },
    );

    expect(show(desk)).toBe("row(c1 c2 c3_)");
  });

  test("collapse of the root changes nothing, and of a node that isn't there is not_found", () => {
    const desk = t1();

    expect(
      applied(desk, { kind: "pane.collapse", layout: inTab, node: "p1", collapsed: true }),
    ).toEqual(desk);
    expect(
      refused(three(), { kind: "pane.collapse", layout: inTab, node: "x", collapsed: true }).code,
    ).toBe("not_found");
  });
});

const terminal = (id: string): BenchTab => ({
  id,
  kind: "terminal",
  terminal: `term-${id}`,
  owner: "user",
});

const file = (id: string, path: string): BenchTab => ({ id, kind: "file", path });

const add = (
  tabToAdd: BenchTab,
  extra: Partial<Extract<DeskOp, { kind: "bench.add" }>> = {},
): DeskOp => ({
  kind: "bench.add",
  folder: "/repo",
  bench_tab: tabToAdd,
  ...extra,
});

describe("benches", () => {
  test("a place puts the new slot's pane; the group of its kind wins over the first group", () => {
    const desk = applied(
      makeDesk([]),
      add(file("b1", "/repo/a.ts"), { pane: "ed" }),
      add(terminal("b2"), { place: { kind: "beside", target: "ed", edge: "bottom" } }),
      add(terminal("b3")),
      add({ id: "b4", kind: "side" }),
    );

    expect(showBench(desk)).toBe("column([editor b4*] [b2 b3*])");
  });

  test("a bench's panes come and go with its tabs", () => {
    const desk = applied(makeDesk([]), add(terminal("b1")));

    expect(refused(desk, { kind: "pane.close", layout: toBench, pane: "pane-b1" }).code).toBe(
      "invalid",
    );
    expect(refused(desk, { kind: "pane.close", layout: toBench, pane: "x" }).code).toBe(
      "not_found",
    );
  });

  test("bench.set patches only the fields its kind has", () => {
    const desk = applied(makeDesk([]), add(file("b1", "/a")));
    const set = (patch: Extract<DeskOp, { kind: "bench.set" }>["patch"]): DeskOp => ({
      kind: "bench.set",
      folder: "/repo",
      tab: "b1",
      patch,
    });

    expect(findBench(applied(desk, set({ path: "/b", preview: true }))).tabs[0]).toEqual({
      id: "b1",
      kind: "file",
      path: "/b",
      preview: true,
    });
    expect(findBench(applied(desk, set({ preview: false }))).tabs[0]).toEqual({
      id: "b1",
      kind: "file",
      path: "/a",
    });
    expect(refused(desk, set({ url: "https://x" })).code).toBe("invalid");
    expect(refused(desk, set({})).code).toBe("invalid");
    expect(refused(desk, set({ path: "relative" })).code).toBe("invalid");
  });

  test("bench tabs are checked by kind, and their IDs are unique across the desk", () => {
    expect(refused(t1(), add(terminal("p1"))).code).toBe("id_in_use");
    expect(refused(t1(), add(file("b1", "a.ts"))).code).toBe("invalid");
    expect(refused(t1(), add({ id: "editor", kind: "editor" })).code).toBe("invalid");
  });

  test("bench.open opens a bench whole, once", () => {
    const bench: Bench = {
      folder: "/repo",
      tabs: [terminal("b1"), file("b2", "/repo/a.ts")],
      layout: {
        root: split(
          "s",
          "row",
          child({ kind: "pane", id: "x1", content: "b1" }),
          child({ kind: "pane", id: "x2", content: "editor" }),
        ),
      },
    };
    const desk = applied(t1(), { kind: "bench.open", bench });

    expect(findBench(desk)).toEqual(bench);
    expect(refused(desk, { kind: "bench.open", bench }).code).toBe("already_open");
    expect(
      refused(t1(), { kind: "bench.open", bench: { ...bench, tabs: [terminal("b1")] } }).code,
    ).toBe("invalid");
  });
});

describe("rebase", () => {
  test("pending batches apply on top of the confirmed desk, and a batch that no longer applies drops", () => {
    const confirmed = applied(t1(), open("p2", "p1"));
    const result = rebase(confirmed, [
      [open("p3", "p2")],
      [open("p2", "p1")],
      [{ kind: "pane.close", layout: inTab, pane: "p1" }],
    ]);

    expect(show(result)).toBe("row(c2 c3)");
  });
});

const fixtures = new URL("../../../../../server/modules/desks/testdata/ops.json", import.meta.url);

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);

  if (typeof value !== "object" || value === null) return value;

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, entry]) => entry !== undefined && key !== "revision")
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonical(entry)]),
  );
}

describe("conformance with the server", () => {
  test.skipIf(!existsSync(fixtures))("every case in server/modules/desks/testdata/ops.json", () => {
    const cases: readonly {
      readonly name: string;
      readonly desk: DesksDesk;
      readonly ops: readonly DesksOp[];
      readonly want: DesksDesk | { readonly error: DeskErrorCode };
    }[] = JSON.parse(readFileSync(fixtures, "utf8"));
    const failures: string[] = [];

    for (const { name, desk, ops, want } of cases) {
      const result = applyDeskOps(readDesk(desk), ops.map(readOp));

      if ("error" in want) {
        if (result.kind !== "error" || result.code !== want.error) {
          failures.push(`${name}: want ${want.error}, got ${JSON.stringify(result)}`);
        }
      } else if (result.kind === "error") {
        failures.push(`${name}: want a desk, got ${result.code} at op ${String(result.op)}`);
      } else {
        const expected = JSON.stringify(canonical(want));
        const got = JSON.stringify(canonical(result.desk));

        if (got !== expected) failures.push(`${name}:\n  want ${expected}\n  got  ${got}`);
      }
    }

    expect(failures).toEqual([]);
    expect(cases.length).toBeGreaterThan(0);
  });
});

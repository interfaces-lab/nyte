import { describe, expect, test } from "vitest";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { applyDeskOps } from "../layout/desk.ts";
import type { Bench, Desk, DeskOp } from "../layout/desk.ts";
import { readOp, writeOp } from "../layout/desk-wire.ts";
import { findGroup } from "../layout/tree.ts";
import type { LayoutNode } from "../layout/tree.ts";
import type { DeskSnapshot, DeskStore } from "../layout/desk-store.ts";
import "../browser/browser-kind.ts";
import "../terminal/terminal-kind.ts";
import type { WorkbenchTab, WorkbenchViewState } from "./model.ts";
import { createWorkbenchStore } from "./store.ts";
import type { WorkbenchStore } from "./store.ts";
import type { WorkbenchViewAction } from "./view-reducer.ts";

const FOLDER = "/repo";

const TERMINAL: IdTerminal = "term_00000001-0000-4000-8000-000000000000";

const EMPTY_DESK: Desk = { id: "main", label: "Main", revision: 1, tabs: [], benches: [] };

const diff: WorkbenchTab = {
  id: "diff",
  kind: "changes",
  scope: { kind: "uncommitted" },
  selectedPath: null,
  pathRevealRevision: 0,
  scrollTop: 0,
};

const shell: WorkbenchTab = { id: "t1", kind: "terminal", terminal: TERMINAL, owner: "user" };

const page: WorkbenchTab = { id: "page", kind: "browser", url: "about:blank", surface: null };

const add = (tab: WorkbenchTab, activate = true): WorkbenchViewAction => ({
  kind: "add",
  tab,
  activate,
});

const bench = { bench: FOLDER };

function fakeServer(initial: Desk = EMPTY_DESK) {
  let desk = initial;
  const batches: DeskOp[][] = [];
  const devices = new Set<() => void>();

  const device = (options: { readonly loading?: boolean } = {}) => {
    const listeners = new Set<() => void>();
    let loading = options.loading === true;
    const read = (): DeskSnapshot =>
      loading ? { status: "loading" } : { status: "ready", desk, pending: 0 };
    let snapshot = read();

    const refresh = (): void => {
      snapshot = read();

      for (const listener of listeners) listener();
    };

    devices.add(refresh);

    const store: DeskStore = {
      subscribe: (listener) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
      getSnapshot: () => snapshot,
      change: (ops) => {
        if (loading) return false;
        const sent = ops.map((op) => readOp(JSON.parse(JSON.stringify(writeOp(op)))));
        const result = applyDeskOps(desk, sent);

        if (result.kind === "error") return false;
        batches.push(sent);
        desk = { ...result.desk, revision: desk.revision + 1 };

        for (const notice of devices) notice();

        return true;
      },
      flushed: () => Promise.resolve(),
      close: () => devices.delete(refresh),
    };

    return {
      store,
      load: () => {
        loading = false;
        refresh();
      },
    };
  };

  return {
    device,
    batches: () => batches,
    takeBatches: () => batches.splice(0),
    desk: () => desk,
    bench: (): Bench | undefined => desk.benches.find((entry) => entry.folder === FOLDER),
  };
}

function connected(server: ReturnType<typeof fakeServer>): WorkbenchStore {
  const store = createWorkbenchStore();
  store.connect(server.device().store);

  return store;
}

function show(view: WorkbenchViewState): string {
  if (view.layout === null) return "none";

  const node = (entry: LayoutNode<string>): string => {
    if (entry.kind === "pane") return entry.id;

    if (entry.kind === "stack") {
      return `[${entry.panes.map((pane) => (pane.id === entry.active ? `*${pane.id}` : pane.id)).join(" ")}]`;
    }

    return `${entry.direction}(${entry.children.map((child) => `${child.collapsed === true ? "-" : ""}${node(child.node)}`).join(" ")})`;
  };

  return `${node(view.layout.root)} @${view.layout.focus[0]}`;
}

function findGroupId(view: WorkbenchViewState, slot: string): string {
  const group = view.layout === null ? undefined : findGroup(view.layout.root, slot);

  if (group === undefined) throw new Error(`no group holds ${slot}`);

  return group.id;
}

describe("workbench actions as desk ops", () => {
  test("adding tabs sends bench.add, into the focused group, and a tab added behind keeps its group's tab", () => {
    const server = fakeServer();
    const store = connected(server);

    store.dispatch(FOLDER, add(diff));
    expect(server.takeBatches()).toEqual([
      [
        {
          kind: "bench.add",
          folder: FOLDER,
          bench_tab: { id: "diff", kind: "changes", state: { scope: { kind: "uncommitted" } } },
        },
      ],
    ]);
    expect(server.bench()?.layout).toEqual({
      root: { kind: "pane", id: "pane-diff", content: "diff" },
    });

    store.dispatch(FOLDER, add(shell));
    expect(server.takeBatches()).toEqual([
      [
        {
          kind: "bench.add",
          folder: FOLDER,
          bench_tab: {
            id: "t1",
            kind: "terminal",
            refs: { terminal: TERMINAL },
            state: { owner: "user" },
          },
          place: { kind: "into", target: "pane-diff" },
        },
      ],
    ]);

    store.dispatch(FOLDER, add(page, false));
    expect(server.takeBatches()).toEqual([
      [
        {
          kind: "bench.add",
          folder: FOLDER,
          bench_tab: { id: "page", kind: "browser", state: { url: "about:blank" } },
          place: { kind: "into", target: "stack-pane-t1" },
        },
        { kind: "pane.activate", layout: bench, pane: "pane-t1" },
      ],
    ]);
    expect(server.bench()?.layout?.root).toEqual({
      kind: "stack",
      id: "stack-pane-t1",
      panes: [
        { kind: "pane", id: "pane-diff", content: "diff" },
        { kind: "pane", id: "pane-t1", content: "t1" },
        { kind: "pane", id: "pane-page", content: "page" },
      ],
      active: "pane-t1",
    });
    expect(show(store.getView(FOLDER))).toBe("[diff *t1 page] @t1");
  });

  test("focusing a tab its stack hides sends pane.activate; focusing the one it shows sends nothing", () => {
    const server = fakeServer();
    const store = connected(server);

    for (const action of [add(diff), add(shell), add(page, false)]) store.dispatch(FOLDER, action);
    server.takeBatches();

    store.dispatch(FOLDER, { kind: "activate", id: "page" });
    expect(server.takeBatches()).toEqual([
      [{ kind: "pane.activate", layout: bench, pane: "pane-page" }],
    ]);
    store.dispatch(FOLDER, { kind: "activate", id: "page" });
    store.dispatch(FOLDER, { kind: "layout", action: { kind: "focus", pane: "page" } });
    expect(server.batches()).toEqual([]);
    expect(store.getView(FOLDER).active).toBe("page");
  });

  test("layout actions become pane ops named by the desk's IDs, and the focus they leave stays here", () => {
    const server = fakeServer();
    const store = connected(server);

    for (const action of [add(diff), add(shell), add(page, false)]) store.dispatch(FOLDER, action);
    server.takeBatches();
    const target = findGroupId(store.getView(FOLDER), "t1");

    store.dispatch(FOLDER, {
      kind: "layout",
      action: { kind: "move", pane: "t1", place: { kind: "beside", target, edge: "bottom" } },
    });
    expect(server.takeBatches()).toEqual([
      [
        {
          kind: "pane.move",
          layout: bench,
          pane: "pane-t1",
          place: { kind: "beside", target: "stack-pane-t1", edge: "bottom" },
        },
      ],
    ]);
    expect(show(store.getView(FOLDER))).toBe("column([diff *page] t1) @t1");
    const split = server.bench()?.layout?.root;

    expect(split?.kind).toBe("split");
    const splitId = split?.id ?? "";

    store.dispatch(FOLDER, { kind: "move-tab", id: "page", index: 0 });
    store.dispatch(FOLDER, {
      kind: "layout",
      action: { kind: "resize", split: splitId, sizes: [3, 1] },
    });
    store.dispatch(FOLDER, { kind: "layout", action: { kind: "zoom", pane: "t1" } });
    store.dispatch(FOLDER, { kind: "layout", action: { kind: "zoom", pane: null } });
    store.dispatch(FOLDER, {
      kind: "layout",
      action: { kind: "collapse", node: "t1", collapsed: true },
    });
    store.dispatch(FOLDER, { kind: "activate", id: "t1" });

    expect(server.takeBatches()).toEqual([
      [{ kind: "pane.reorder", layout: bench, pane: "pane-page", index: 0 }],
      [{ kind: "pane.resize", layout: bench, split: splitId, sizes: [3, 1] }],
      [{ kind: "pane.zoom", layout: bench, pane: "pane-t1" }],
      [{ kind: "pane.zoom", layout: bench }],
      [{ kind: "pane.collapse", layout: bench, node: "pane-t1", collapsed: true }],
      [{ kind: "pane.activate", layout: bench, pane: "pane-t1" }],
    ]);
    expect(show(store.getView(FOLDER))).toBe("column([*page diff] t1) @t1");
    expect(store.getView(FOLDER).active).toBe("t1");
  });

  test("patches of what the desk shares send bench.set; this device's Changes position sends nothing", () => {
    const server = fakeServer();
    const store = connected(server);

    store.dispatch(FOLDER, add(diff));
    store.dispatch(FOLDER, add(page));
    store.dispatch(FOLDER, {
      kind: "open-file",
      tab: { id: "f1", kind: "file", path: "/repo/a.ts", preview: true },
      replace: undefined,
    });
    server.takeBatches();

    store.dispatch(FOLDER, {
      kind: "patch",
      id: "diff",
      change: (tab) =>
        tab.kind === "changes" ? { ...tab, selectedPath: "a.ts", scrollTop: 40 } : tab,
    });
    expect(server.batches()).toEqual([]);
    store.dispatch(FOLDER, {
      kind: "patch",
      id: "diff",
      change: (tab) =>
        tab.kind === "changes" ? { ...tab, scope: { kind: "turn", turnId: "run_1" } } : tab,
    });
    store.dispatch(FOLDER, {
      kind: "patch",
      id: "page",
      change: (tab) => (tab.kind === "browser" ? { ...tab, url: "https://a.test/" } : tab),
    });
    store.dispatch(FOLDER, {
      kind: "patch",
      id: "f1",
      change: (tab) => (tab.kind === "file" ? { ...tab, preview: false } : tab),
    });

    expect(server.takeBatches()).toEqual([
      [
        {
          kind: "bench.set",
          folder: FOLDER,
          tab: "diff",
          patch: { state: { scope: { kind: "turn", turn_id: "run_1" } } },
        },
      ],
      [
        {
          kind: "bench.set",
          folder: FOLDER,
          tab: "page",
          patch: { state: { url: "https://a.test/" } },
        },
      ],
      [{ kind: "bench.set", folder: FOLDER, tab: "f1", patch: { state: { preview: null } } }],
    ]);
    expect(store.getView(FOLDER).tabs).toEqual([
      {
        id: "diff",
        kind: "changes",
        scope: { kind: "turn", turnId: "run_1" },
        selectedPath: "a.ts",
        pathRevealRevision: 0,
        scrollTop: 40,
      },
      { id: "page", kind: "browser", url: "https://a.test/", surface: null },
      { id: "f1", kind: "file", path: "/repo/a.ts", preview: false },
    ]);
  });

  test("a preview file replaced by the next sends bench.add then bench.close, and the Editor keeps its pane", () => {
    const server = fakeServer();
    const store = connected(server);
    const file = (id: string, path: string): WorkbenchViewAction => ({
      kind: "open-file",
      tab: { id, kind: "file", path, preview: true },
      replace: store.getView(FOLDER).tabs.find((tab) => tab.kind === "file" && tab.preview)?.id,
    });

    store.dispatch(FOLDER, file("f1", "/repo/a.ts"));
    store.dispatch(FOLDER, file("f2", "/repo/b.ts"));

    expect(server.takeBatches()).toEqual([
      [
        {
          kind: "bench.add",
          folder: FOLDER,
          bench_tab: {
            id: "f1",
            kind: "file",
            slot: "editor",
            state: { path: "/repo/a.ts", preview: true },
          },
        },
      ],
      [
        {
          kind: "bench.add",
          folder: FOLDER,
          bench_tab: {
            id: "f2",
            kind: "file",
            slot: "editor",
            state: { path: "/repo/b.ts", preview: true },
          },
        },
        { kind: "bench.close", folder: FOLDER, tab: "f1" },
      ],
    ]);
    expect(server.bench()?.layout?.root).toEqual({
      kind: "pane",
      id: "pane-f1",
      content: "editor",
    });
    expect(store.getView(FOLDER)).toMatchObject({ active: "f2", file: "f2" });
  });

  test("closing sends bench.close, and the last close leaves the bench empty", () => {
    const server = fakeServer();
    const store = connected(server);

    store.dispatch(FOLDER, add(diff));
    store.dispatch(FOLDER, add(shell));
    server.takeBatches();
    store.dispatch(FOLDER, { kind: "close", id: "t1" });
    store.dispatch(FOLDER, { kind: "close", id: "diff" });

    expect(server.takeBatches()).toEqual([
      [{ kind: "bench.close", folder: FOLDER, tab: "t1" }],
      [{ kind: "bench.close", folder: FOLDER, tab: "diff" }],
    ]);
    expect(server.bench()).toEqual({ folder: FOLDER, tabs: [] });
    expect(store.getView(FOLDER)).toMatchObject({ tabs: [], layout: null, active: null });
  });

  test("the panel's width, maximize, sidebars and showing stay on this device", () => {
    const server = fakeServer();
    const store = connected(server);

    store.dispatch(FOLDER, add(diff));
    server.takeBatches();

    for (const action of [
      { kind: "toggle" },
      { kind: "toggle" },
      { kind: "set-width", pixels: 640 },
      { kind: "toggle-sidebar", slot: "diff" },
      { kind: "toggle-maximized" },
    ] satisfies WorkbenchViewAction[]) {
      store.dispatch(FOLDER, action);
    }

    expect(server.batches()).toEqual([]);
    expect(store.getView(FOLDER)).toMatchObject({
      width: { pixels: 640 },
      sidebars: ["diff"],
      maximized: true,
      expanded: true,
    });
  });
});

describe("two devices on one desk", () => {
  test("they show one arrangement, and each keeps its own focus", () => {
    const server = fakeServer();
    const mac = connected(server);
    const laptop = connected(server);

    for (const action of [add(diff), add(shell)]) mac.dispatch(FOLDER, action);
    mac.dispatch(FOLDER, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: { kind: "beside", target: findGroupId(mac.getView(FOLDER), "t1"), edge: "end" },
      },
    });

    mac.dispatch(FOLDER, { kind: "activate", id: "diff" });
    laptop.dispatch(FOLDER, { kind: "activate", id: "t1" });

    expect(mac.getView(FOLDER).tabs).toEqual(laptop.getView(FOLDER).tabs);
    expect(mac.getView(FOLDER).layout?.root).toEqual(laptop.getView(FOLDER).layout?.root);
    expect(show(mac.getView(FOLDER))).toBe("row(diff t1) @diff");
    expect(show(laptop.getView(FOLDER))).toBe("row(diff t1) @t1");
    expect(mac.getView(FOLDER).expanded).toBe(true);
  });

  test("a tab one device opens shows on the other behind its focus, and one it closes moves the other's focus", () => {
    const server = fakeServer();
    const mac = connected(server);
    const laptop = connected(server);

    mac.dispatch(FOLDER, add(diff));
    laptop.dispatch(FOLDER, { kind: "activate", id: "diff" });
    mac.dispatch(FOLDER, add(page, false));

    expect(laptop.getView(FOLDER)).toMatchObject({ active: "diff" });
    expect(show(laptop.getView(FOLDER))).toBe("[*diff page] @diff");

    mac.dispatch(FOLDER, { kind: "close", id: "diff" });
    expect(laptop.getView(FOLDER).active).toBe("page");
  });

  test("the tab a stack shows is shared, so the other device's focus follows it", () => {
    const server = fakeServer();
    const mac = connected(server);
    const laptop = connected(server);

    for (const action of [add(diff), add(page)]) mac.dispatch(FOLDER, action);
    laptop.dispatch(FOLDER, { kind: "activate", id: "diff" });

    expect(mac.getView(FOLDER).active).toBe("diff");
    expect(server.desk().benches[0]?.layout?.root).toMatchObject({ active: "pane-diff" });
  });

  test("a device's own tabs move onto the desk once when it loads, and a desk that has the folder keeps its own", () => {
    const server = fakeServer();
    const first = createWorkbenchStore();
    const device = server.device({ loading: true });

    first.dispatch(FOLDER, add(diff));
    first.dispatch(FOLDER, add(shell, false));
    first.connect(device.store);
    first.dispatch(FOLDER, add(page, false));
    const before = first.getView(FOLDER);

    expect(server.batches()).toEqual([]);
    device.load();

    expect(server.takeBatches().map((batch) => batch.map((op) => op.kind))).toEqual([
      ["bench.open"],
    ]);
    expect(server.bench()?.tabs.map((tab) => tab.id)).toEqual(["diff", "t1", "page"]);
    expect(first.getView(FOLDER)).toEqual(before);
    expect(first.serverHolds(FOLDER)).toBe(true);

    const second = createWorkbenchStore();
    second.dispatch(FOLDER, add({ ...page, id: "other" }));
    second.connect(server.device().store);

    expect(server.batches()).toEqual([]);
    expect(second.getView(FOLDER).tabs.map((tab) => tab.id)).toEqual(["diff", "t1", "page"]);
  });

  test("disconnecting keeps the desk's tabs on this device", () => {
    const server = fakeServer();
    const store = createWorkbenchStore();
    const disconnect = store.connect(server.device().store);

    store.dispatch(FOLDER, add(diff));
    const before = store.getView(FOLDER);
    disconnect();

    expect(store.serverHolds(FOLDER)).toBe(false);
    expect(store.getView(FOLDER)).toEqual(before);
    store.dispatch(FOLDER, add(shell));
    expect(server.bench()?.tabs.map((tab) => tab.id)).toEqual(["diff"]);
    expect(store.getView(FOLDER).tabs.map((tab) => tab.id)).toEqual(["diff", "t1"]);
  });

  test("a kind this version doesn't know shows as unsupported and goes back as it came", () => {
    const notebook = { id: "n1", kind: "notebook", state: { cells: [1] } };
    const server = fakeServer({
      ...EMPTY_DESK,
      benches: [
        {
          folder: FOLDER,
          tabs: [notebook, { id: "w1", kind: "browser", state: { url: 4 } }],
          layout: {
            root: {
              kind: "stack",
              id: "s1",
              panes: [
                { kind: "pane", id: "p1", content: "n1" },
                { kind: "pane", id: "p2", content: "w1" },
              ],
              active: "p1",
            },
          },
        },
      ],
    });
    const store = connected(server);

    expect(store.getView(FOLDER).tabs).toMatchObject([
      { id: "n1", kind: "unsupported", stored: notebook },
      { id: "w1", kind: "unsupported" },
    ]);
    store.dispatch(FOLDER, add(diff));
    expect(server.bench()?.tabs[0]).toEqual(notebook);
    store.dispatch(FOLDER, { kind: "close", id: "n1" });
    expect(server.bench()?.tabs.map((tab) => tab.id)).toEqual(["w1", "diff"]);
  });
});

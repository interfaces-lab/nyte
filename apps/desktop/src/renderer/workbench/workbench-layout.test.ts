import { describe, expect, test } from "vitest";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { findGroup, listGroups, visibleGroups } from "../layout/tree.ts";
import type { Layout, LayoutNode } from "../layout/tree.ts";
import { EDITOR_SLOT } from "./model.ts";
import type { WorkbenchTab, WorkbenchViewState } from "./model.ts";
import "../browser/browser-kind.ts";
import "../side-chat/side-chat-kind.ts";
import { toggleTerminal } from "../terminal/toggle-terminal.ts";
import { createWorkbenchStore, workbench } from "./store.ts";
import { coversChat, narrowStage } from "./workbench-frame.ts";
import type { ViewMemory } from "./persistence.ts";
import type { WorkbenchViewAction } from "./view-reducer.ts";
import { DEFAULT_WIDTH } from "./width.ts";
import { groupSlots, primaryGroup } from "./workbench-layout.ts";

const TERMINAL: IdTerminal = "term_00000001-0000-4000-8000-000000000000";

const changes: WorkbenchTab = {
  id: "diff",
  kind: "changes",
  scope: { kind: "uncommitted" },
  selectedPath: null,
  pathRevealRevision: 0,
  scrollTop: 0,
};

const shell = (id: string): WorkbenchTab => ({
  id,
  kind: "terminal",
  terminal: TERMINAL,
  owner: "user",
});

const page: WorkbenchTab = {
  id: "page",
  kind: "browser",
  url: "about:blank",
  surface: null,
};

const FOLDER = "/repo";

interface Played {
  readonly actions: readonly WorkbenchViewAction[];
  readonly view: WorkbenchViewState;
}

const FRESH: Played = { actions: [], view: createWorkbenchStore().getView(FOLDER) };

function run(from: Played, ...actions: WorkbenchViewAction[]): Played {
  const store = createWorkbenchStore();
  const all = [...from.actions, ...actions];

  for (const action of all) store.dispatch(FOLDER, action);

  return { actions: all, view: store.getView(FOLDER) };
}

function add(tab: WorkbenchTab, activate = true): WorkbenchViewAction {
  return { kind: "add", tab, activate };
}

function show(layout: Layout<string> | null): string {
  if (layout === null) return "none";

  const node = (entry: LayoutNode<string>): string => {
    if (entry.kind === "pane") return entry.id;

    if (entry.kind === "stack") {
      return `[${entry.panes.map((pane) => (pane.id === entry.active ? `*${pane.id}` : pane.id)).join(" ")}]`;
    }

    return `${entry.direction}(${entry.children.map((child) => `${child.collapsed === true ? "-" : ""}${node(child.node)}`).join(" ")})`;
  };

  return `${node(layout.root)} @${layout.focus[0]}`;
}

function readLayout({ view }: Played): Layout<string> {
  if (view.layout === null) throw new Error("the view has no layout");

  return view.layout;
}

function groupId(played: Played, slot: string): string {
  const group = findGroup(readLayout(played).root, slot);

  if (group === undefined) throw new Error(`no group holds ${slot}`);

  return group.id;
}

const three = run(FRESH, add(changes), add(shell("t1")), add(page, false));

describe("the workbench layout", () => {
  test("a fresh view has no layout, and its tabs gather in one stack that follows the active tab", () => {
    expect(FRESH.view.layout).toBeNull();
    expect(show(three.view.layout)).toBe("[diff *t1 page] @t1");
    expect(show(run(three, { kind: "activate", id: "page" }).view.layout)).toBe(
      "[diff t1 *page] @page",
    );
  });

  test("files and the Editor share one pane, and the layout goes when the last tab closes", () => {
    const files = run(
      FRESH,
      {
        kind: "open-file",
        tab: { id: "f1", kind: "file", path: "/a.ts", preview: false },
        replace: undefined,
      },
      {
        kind: "open-file",
        tab: { id: "f2", kind: "file", path: "/b.ts", preview: false },
        replace: undefined,
      },
      add(changes),
    );

    expect(show(files.view.layout)).toBe(`[${EDITOR_SLOT} *diff] @diff`);
    const closed = run(files, { kind: "close", id: "f1" }, { kind: "close", id: "f2" });

    expect(show(closed.view.layout)).toBe("diff @diff");
    expect(run(closed, { kind: "close", id: "diff" }).view.layout).toBeNull();
  });

  test("Split Right moves a slot into a new group beside its own, and the focus stays on it", () => {
    const split = run(three, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: { kind: "beside", target: groupId(three, "t1"), edge: "end" },
      },
    });

    expect(show(split.view.layout)).toBe("row([diff *page] t1) @t1");
    expect(split.view.active).toBe("t1");
  });

  test("Split Down puts the slot below, and focusing a group's pane makes its tab active", () => {
    const split = run(three, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: { kind: "beside", target: groupId(three, "t1"), edge: "bottom" },
      },
    });

    expect(show(split.view.layout)).toBe("column([diff *page] t1) @t1");
    const focused = run(split, {
      kind: "layout",
      action: { kind: "focus", pane: "diff" },
    });

    expect(focused.view.active).toBe("diff");
    expect(show(focused.view.layout)).toBe("column([*diff page] t1) @diff");
  });

  test("a new terminal joins the group the first terminal moved to, and other tabs join the focused group", () => {
    const docked = run(three, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: { kind: "beside", target: groupId(three, "t1"), edge: "bottom" },
      },
    });
    const more = run(docked, { kind: "activate", id: "diff" }, add(shell("t2")));

    expect(show(more.view.layout)).toBe("column([*diff page] [t1 *t2]) @t2");
    const browser = run(more, add({ ...page, id: "page2", url: "https://a.test/" }));

    expect(show(browser.view.layout)).toBe("column([diff page *page2] [t1 *t2]) @page2");
    const side = run(browser, { kind: "activate", id: "t1" }, add({ id: "side", kind: "side" }));

    expect(show(side.view.layout)).toBe("column([diff page *page2] [t1 t2 *side]) @side");
  });

  test("closing the last tab of a group closes the group and shows the group focused before", () => {
    const split = run(three, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "page",
        place: { kind: "beside", target: groupId(three, "page"), edge: "end" },
      },
    });

    expect(show(split.view.layout)).toBe("row([diff *t1] page) @page");
    const closed = run(split, { kind: "close", id: "page" });

    expect(show(closed.view.layout)).toBe("[diff *t1] @t1");
    expect(closed.view.active).toBe("t1");
  });

  test("closing the active tab shows its neighbour in its own group", () => {
    const split = run(
      three,
      {
        kind: "layout",
        action: {
          kind: "move",
          pane: "diff",
          place: {
            kind: "beside",
            target: groupId(three, "diff"),
            edge: "end",
          },
        },
      },
      { kind: "activate", id: "t1" },
    );

    expect(show(split.view.layout)).toBe("row([*t1 page] diff) @t1");
    expect(run(split, { kind: "close", id: "t1" }).view.active).toBe("page");
  });

  test("move-tab reorders a slot within its group", () => {
    const store = createWorkbenchStore();

    for (const action of three.actions) store.dispatch(FOLDER, action);
    store.dispatch(FOLDER, { kind: "move-tab", id: "page", index: 0 });
    const moved = store.getView(FOLDER);

    expect(show(moved.layout)).toBe("[page diff *t1] @t1");
    store.dispatch(FOLDER, { kind: "move-tab", id: "page", index: 0 });
    expect(store.getView(FOLDER)).toBe(moved);
  });

  test("a group past the fourth is refused", () => {
    const tabs = ["a", "b", "c", "d", "e"].map((id) => shell(id));
    let view = run(FRESH, ...tabs.map((tab) => add(tab)));

    for (const id of ["b", "c", "d", "e"]) {
      view = run(view, {
        kind: "layout",
        action: {
          kind: "move",
          pane: id,
          place: { kind: "beside", target: groupId(view, id), edge: "end" },
        },
      });
    }

    expect(listGroups(readLayout(view).root)).toHaveLength(4);
    expect(
      groupSlots(primaryGroup(readLayout(view)) ?? { kind: "pane", id: "", content: "" }),
    ).toEqual(["a", "e"]);
  });

  test("collapse folds a group away and moves the focus; activating its tab brings it back", () => {
    const split = run(three, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: { kind: "beside", target: groupId(three, "t1"), edge: "bottom" },
      },
    });
    const folded = run(split, {
      kind: "layout",
      action: { kind: "collapse", node: groupId(split, "t1"), collapsed: true },
    });

    expect(show(folded.view.layout)).toBe("column([diff *page] -t1) @page");
    expect(folded.view.active).toBe("page");
    const back = run(folded, { kind: "activate", id: "t1" });

    expect(visibleGroups(readLayout(back))).toHaveLength(2);
    expect(back.view.active).toBe("t1");
  });

  test("toggle-maximized shows the workbench over the chat and back, and the store keeps it per folder", () => {
    const writes: [string, number, boolean][] = [];
    const memory: ViewMemory = {
      read: (folder) => (folder === "/kept" ? { width: 700, maximized: true } : undefined),
      write: (folder, view) => writes.push([folder, view.width, view.maximized]),
    };
    const store = createWorkbenchStore(memory);

    expect(store.getView("/kept")).toMatchObject({
      width: { pixels: 700 },
      maximized: true,
    });
    expect(store.getView("/kept")).toBe(store.getView("/kept"));
    store.dispatch("/new", { kind: "toggle-maximized" });
    expect(store.getView("/new")).toMatchObject({
      maximized: true,
      expanded: true,
    });
    store.dispatch("/new", { kind: "set-width", pixels: 640 });
    store.dispatch("/new", { kind: "toggle-maximized" });
    expect(store.getView("/new").maximized).toBe(false);
    expect(writes).toEqual([
      ["/new", DEFAULT_WIDTH.pixels, true],
      ["/new", 640, true],
      ["/new", 640, false],
    ]);
  });

  test("a folder's panel comes back open on the tab it showed", () => {
    const saved = new Map<string, Parameters<ViewMemory["write"]>[1]>();
    const memory: ViewMemory = {
      read: (folder) => saved.get(folder),
      write: (folder, view) => saved.set(folder, view),
    };
    const open = (store: ReturnType<typeof createWorkbenchStore>): void => {
      for (const id of ["one", "two"]) {
        store.dispatch("/work", {
          kind: "add",
          tab: { id, kind: "browser", url: "about:blank", surface: null },
          activate: false,
        });
      }
    };
    const before = createWorkbenchStore(memory);

    open(before);
    before.dispatch("/work", { kind: "activate", id: "one" });
    const after = createWorkbenchStore(memory);

    expect(after.getView("/work").expanded).toBe(false);
    open(after);
    expect(after.getView("/work")).toMatchObject({ expanded: true, active: "one" });

    before.dispatch("/work", { kind: "toggle" });
    expect(createWorkbenchStore(memory).getView("/work").expanded).toBe(false);
  });

  test("zooming a group and focusing back follow the layout", () => {
    const split = run(three, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: { kind: "beside", target: groupId(three, "t1"), edge: "end" },
      },
    });
    const zoomed = run(split, {
      kind: "layout",
      action: { kind: "zoom", pane: "t1" },
    });

    expect(readLayout(zoomed).zoom).toBe("t1");
    const other = run(zoomed, { kind: "activate", id: "diff" });

    expect(readLayout(other).zoom).toBeNull();
  });

  test("Ctrl+` folds the terminal group away while it has the focus, and shows and focuses it after", () => {
    const view = "/toggle-terminal";

    for (const action of [add(changes), add(shell("t1"))]) workbench.dispatch(view, action);
    workbench.dispatch(view, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "t1",
        place: {
          kind: "beside",
          target: groupId({ actions: [], view: workbench.getView(view) }, "t1"),
          edge: "bottom",
        },
      },
    });
    toggleTerminal(view);
    expect(show(workbench.getView(view).layout)).toBe("column(diff -t1) @diff");
    expect(workbench.getView(view).active).toBe("diff");
    toggleTerminal(view);
    expect(show(workbench.getView(view).layout)).toBe("column(diff t1) @t1");
    workbench.dispatch(view, { kind: "activate", id: "diff" });
    toggleTerminal(view);
    expect(workbench.getView(view).active).toBe("t1");
  });

  test("the workbench covers the chat while maximized, or while the stage has no room for both", () => {
    const frame = { stage: 1400, chatMin: 360, body: undefined, drop: null };

    expect(narrowStage(frame)).toBe(false);
    expect(narrowStage({ ...frame, stage: 600 })).toBe(true);
    expect(coversChat(three.view, frame)).toBe(false);
    expect(coversChat(run(three, { kind: "toggle-maximized" }).view, frame)).toBe(true);
    expect(coversChat(three.view, { ...frame, stage: 600 })).toBe(true);
    expect(coversChat(run(three, { kind: "toggle" }).view, { ...frame, stage: 600 })).toBe(false);
  });
});

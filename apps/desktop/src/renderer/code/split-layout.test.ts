import { describe, expect, test } from "vitest";
import {
  MAX_PANES,
  activateTab,
  activeTab,
  closePane,
  closeTab,
  createLayout,
  detachTab,
  documentPane,
  fileTab,
  findPane,
  focusedPane,
  frontDocument,
  hideTerminals,
  insertTab,
  listPanes,
  moveTab,
  moveTabToSplit,
  openTab,
  pinTab,
  renameTerminal,
  restoreTerminals,
  setTabDiffStyle,
  showTerminals,
  splitPane,
  splitPaneAtEdge,
  stepTab,
  tabFolder,
  tabKey,
  terminalTabs,
  toggleZoomPane,
  totalTabCount,
} from "./split-layout.ts";
import type { Tab, TerminalTab } from "./split-layout.ts";

function named(tab: Tab | undefined): string | undefined {
  return tab === undefined ? undefined : tab.kind === "terminal" ? tab.id : tab.path;
}

function terminal(id: string): TerminalTab {
  return { kind: "terminal", id, title: `Terminal ${id}` };
}

function counter(): () => string {
  let next = 0;

  return () => {
    next += 1;

    return `id-${String(next)}`;
  };
}

describe("split layout", () => {
  test("a file's staged and unstaged diffs are tabs of their own", () => {
    let layout = openTab(createLayout(counter()), {
      kind: "diff",
      path: "a.ts",
      style: "unified",
      scope: "staged",
    });
    layout = openTab(layout, { kind: "diff", path: "a.ts", style: "unified", scope: "unstaged" });
    layout = openTab(layout, { kind: "diff", path: "a.ts", style: "unified", scope: "staged" });

    expect(focusedPane(layout).content).toMatchObject({
      tabs: [{ scope: "staged" }, { scope: "unstaged" }],
      activeKey: "staged:a.ts",
    });
  });

  test("a file outside the folder keeps the file that led there, through another one outside and when its tab is pinned", () => {
    const library = "/go/src/testing/testing.go";
    const first = fileTab(library, { line: 7, preview: true }, { kind: "file", path: "a_test.go" });
    const next = fileTab("/go/src/fmt/print.go", {}, first);
    let layout = openTab(createLayout(counter()), first);

    expect(next).toEqual({ kind: "file", path: "/go/src/fmt/print.go", from: "a_test.go" });
    layout = pinTab(layout, focusedPane(layout).id, tabKey(first));
    expect(activeTab(focusedPane(layout))).toEqual({
      kind: "file",
      path: library,
      from: "a_test.go",
      line: 7,
    });
    expect(fileTab("b.go", {}, first)).toEqual({ kind: "file", path: "b.go" });
  });

  test("opens, activates, and closes tabs inside the focused pane", () => {
    const ids = counter();
    let layout = createLayout(ids);

    layout = openTab(layout, { kind: "file", path: "README.md" });
    layout = openTab(layout, { kind: "file", path: "src/main.ts" });

    const pane = focusedPane(layout);

    expect(pane.content.tabs.map(named)).toEqual(["README.md", "src/main.ts"]);
    expect(named(activeTab(pane))).toBe("src/main.ts");

    layout = activateTab(layout, pane.id, tabKey({ kind: "file", path: "README.md" }));
    expect(named(activeTab(focusedPane(layout)))).toBe("README.md");

    layout = closeTab(layout, pane.id, tabKey({ kind: "file", path: "README.md" }));
    expect(named(activeTab(focusedPane(layout)))).toBe("src/main.ts");
  });

  test("splits right and down, zooms, and collapses cleanly when closed", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focus[0];

    expect(toggleZoomPane(layout, firstId).zoom).toBeNull();

    layout = openTab(layout, { kind: "file", path: "a.go" });
    layout = splitPane(layout, firstId, "right", ids);
    const secondId = layout.focus[0];

    expect(listPanes(layout.root)).toHaveLength(2);
    expect(named(activeTab(focusedPane(layout)))).toBe("a.go");

    layout = toggleZoomPane(layout, secondId);
    expect(layout.zoom).toBe(secondId);

    layout = splitPane(layout, secondId, "down", ids, {
      kind: "diff",
      path: "b.go",
      style: "unified",
    });
    const thirdId = layout.focus[0];

    expect(layout.zoom).toBeNull();
    expect(listPanes(layout.root)).toHaveLength(3);

    layout = setTabDiffStyle(layout, thirdId, tabKey({ kind: "diff", path: "b.go" }), "split");
    expect(activeTab(focusedPane(layout))).toEqual({
      kind: "diff",
      path: "b.go",
      style: "split",
    });

    layout = closePane(layout, thirdId);
    layout = closePane(layout, secondId);
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(layout.focus[0]).toBe(firstId);
  });

  test("preview tabs replace each other in place and promote on pin or permanent open", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const paneId = layout.focus[0];

    layout = openTab(layout, { kind: "file", path: "a.ts", preview: true });
    expect(focusedPane(layout).content.tabs).toEqual([
      { kind: "file", path: "a.ts", preview: true },
    ]);

    layout = openTab(layout, { kind: "file", path: "b.ts", preview: true });
    expect(focusedPane(layout).content.tabs).toEqual([
      { kind: "file", path: "b.ts", preview: true },
    ]);

    layout = pinTab(layout, paneId, tabKey({ kind: "file", path: "b.ts" }));
    expect(focusedPane(layout).content.tabs).toEqual([{ kind: "file", path: "b.ts" }]);

    layout = openTab(layout, { kind: "file", path: "b.ts", preview: true });
    expect(focusedPane(layout).content.tabs).toEqual([{ kind: "file", path: "b.ts" }]);

    layout = openTab(layout, { kind: "file", path: "c.ts", preview: true });
    layout = openTab(layout, { kind: "file", path: "d.ts", preview: true });
    expect(focusedPane(layout).content.tabs).toEqual([
      { kind: "file", path: "b.ts" },
      { kind: "file", path: "d.ts", preview: true },
    ]);

    layout = openTab(layout, { kind: "file", path: "d.ts" });
    expect(focusedPane(layout).content.tabs).toEqual([
      { kind: "file", path: "b.ts" },
      { kind: "file", path: "d.ts" },
    ]);
  });

  test("counts tabs across panes and inserts tabs at exact slots without duplicates", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const paneId = layout.focus[0];

    expect(totalTabCount(layout)).toBe(0);

    layout = insertTab(layout, paneId, { kind: "file", path: "a.ts", preview: true });
    layout = insertTab(layout, paneId, { kind: "file", path: "c.ts" });
    layout = insertTab(
      layout,
      paneId,
      { kind: "file", path: "b.ts" },
      tabKey({ kind: "file", path: "c.ts" }),
    );

    expect(focusedPane(layout).content.tabs).toEqual([
      { kind: "file", path: "a.ts" },
      { kind: "file", path: "b.ts" },
      { kind: "file", path: "c.ts" },
    ]);
    expect(named(activeTab(focusedPane(layout)))).toBe("b.ts");
    expect(totalTabCount(layout)).toBe(3);

    layout = insertTab(
      layout,
      paneId,
      { kind: "file", path: "c.ts", line: 42 },
      tabKey({ kind: "file", path: "a.ts" }),
    );
    expect(focusedPane(layout).content.tabs).toEqual([
      { kind: "file", path: "c.ts", line: 42 },
      { kind: "file", path: "a.ts" },
      { kind: "file", path: "b.ts" },
    ]);

    layout = insertTab(
      layout,
      paneId,
      { kind: "file", path: "c.ts", line: 42 },
      tabKey({ kind: "file", path: "c.ts" }),
    );
    expect(focusedPane(layout).content.tabs.map(named)).toEqual(["c.ts", "a.ts", "b.ts"]);
  });

  test("moves tabs within a pane and across panes, collapsing empty source panes", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focus[0];

    layout = openTab(layout, { kind: "file", path: "a.ts" });
    layout = openTab(layout, { kind: "file", path: "b.ts" });
    layout = openTab(layout, { kind: "file", path: "c.ts" });

    layout = moveTab(
      layout,
      firstId,
      tabKey({ kind: "file", path: "a.ts" }),
      firstId,
      tabKey({ kind: "file", path: "c.ts" }),
    );
    expect(findPane(layout, firstId)?.content.tabs.map(named)).toEqual(["b.ts", "a.ts", "c.ts"]);

    layout = moveTab(layout, firstId, tabKey({ kind: "file", path: "b.ts" }), firstId);
    expect(findPane(layout, firstId)?.content.tabs.map(named)).toEqual(["a.ts", "c.ts", "b.ts"]);

    layout = splitPane(layout, firstId, "right", ids, { kind: "file", path: "d.ts" });
    const secondId = layout.focus[0];

    expect(totalTabCount(layout)).toBe(4);

    layout = moveTab(
      layout,
      secondId,
      tabKey({ kind: "file", path: "d.ts" }),
      firstId,
      tabKey({ kind: "file", path: "c.ts" }),
    );
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(layout.focus[0]).toBe(firstId);
    expect(findPane(layout, firstId)?.content.tabs.map(named)).toEqual([
      "a.ts",
      "d.ts",
      "c.ts",
      "b.ts",
    ]);
  });

  test("detaching the only tab of the only pane leaves it empty", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focus[0];

    layout = openTab(layout, { kind: "file", path: "a.ts" });
    layout = detachTab(layout, firstId, tabKey({ kind: "file", path: "a.ts" }));
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(findPane(layout, firstId)?.content.tabs).toEqual([]);
    expect(findPane(layout, firstId)?.content.activeKey).toBeNull();
    expect(totalTabCount(layout)).toBe(0);
  });

  test("splits on left, right, top, and bottom edges via moveTabToSplit and respects MAX_PANES", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focus[0];

    layout = openTab(layout, { kind: "file", path: "a.ts" });
    expect(
      moveTabToSplit(
        layout,
        firstId,
        tabKey({ kind: "file", path: "a.ts" }),
        firstId,
        "start",
        ids,
      ),
    ).toBe(layout);

    layout = openTab(layout, { kind: "file", path: "b.ts" });
    layout = moveTabToSplit(
      layout,
      firstId,
      tabKey({ kind: "file", path: "b.ts" }),
      firstId,
      "start",
      ids,
    );
    expect(layout.root.kind).toBe("split");
    if (layout.root.kind === "split") {
      expect(layout.root.direction).toBe("row");
      const firstChild = layout.root.children[0].node;
      const secondChild = layout.root.children[1].node;

      expect(firstChild.kind === "pane" ? firstChild.content.tabs.map(named) : []).toEqual([
        "b.ts",
      ]);
      expect(secondChild.kind === "pane" ? secondChild.content.tabs.map(named) : []).toEqual([
        "a.ts",
      ]);
    }

    const leftPaneId = layout.focus[0];

    layout = moveTabToSplit(
      layout,
      leftPaneId,
      tabKey({ kind: "file", path: "b.ts" }),
      firstId,
      "top",
      ids,
    );
    expect(layout.root.kind).toBe("split");
    if (layout.root.kind === "split") {
      expect(layout.root.direction).toBe("column");
      expect(listPanes(layout.root).map((pane) => pane.content.tabs.map(named))).toEqual([
        ["b.ts"],
        ["a.ts"],
      ]);
    }

    for (let index = 0; index < MAX_PANES; index += 1) {
      layout = splitPaneAtEdge(layout, firstId, "end", ids, {
        kind: "file",
        path: `extra-${String(index)}.ts`,
      });
    }
    expect(listPanes(layout.root)).toHaveLength(MAX_PANES);
    expect(
      findPane(layout, firstId)?.content.tabs.some(
        (tab) => named(tab) === `extra-${String(MAX_PANES - 1)}.ts`,
      ),
    ).toBe(true);
  });

  describe("terminals", () => {
    test("show in a pane of their own along the bottom edge of the whole layout", () => {
      const ids = counter();
      let layout = openTab(createLayout(ids), { kind: "file", path: "a.ts" });
      const editor = layout.focus[0];

      layout = splitPane(layout, editor, "right", ids);
      layout = showTerminals(layout, [terminal("1"), terminal("2")], ids);

      const root = layout.root;

      expect(root.kind === "split" && root.direction).toBe("column");
      const below = root.kind === "split" ? root.children.at(-1)?.node : undefined;

      expect(below?.kind === "pane" ? below.content.tabs.map(named) : []).toEqual(["1", "2"]);
      expect(named(activeTab(focusedPane(layout)))).toBe("2");
    });

    test("hide closes the panes that held nothing else and leaves files alone", () => {
      const ids = counter();
      let layout = openTab(createLayout(ids), { kind: "file", path: "a.ts" });
      const editor = layout.focus[0];

      layout = showTerminals(layout, [terminal("1")], ids);
      layout = insertTab(layout, editor, terminal("2"));
      layout = hideTerminals(layout);

      expect(listPanes(layout.root).map((pane) => pane.content.tabs.map(named))).toEqual([
        ["a.ts"],
      ]);
    });

    test("a split of a terminal's pane never shows the same terminal twice", () => {
      const ids = counter();
      let layout = showTerminals(createLayout(ids), [terminal("1")], ids);
      const shell = layout.focus[0];

      layout = splitPane(layout, shell, "right", ids);
      expect(terminalTabs(layout).map((tab) => tab.id)).toEqual(["1"]);

      layout = splitPane(layout, shell, "right", ids, terminal("2"));
      expect(
        terminalTabs(layout)
          .map((tab) => tab.id)
          .toSorted(),
      ).toEqual(["1", "2"]);
    });

    test("take the title their shell gives them", () => {
      const ids = counter();
      const layout = renameTerminal(
        showTerminals(createLayout(ids), [terminal("1")], ids),
        "1",
        "zsh",
      );

      expect(terminalTabs(layout).map((tab) => tab.title)).toEqual(["zsh"]);
      expect(renameTerminal(layout, "1", "zsh")).toBe(layout);
    });
  });
});

describe("files and terminals side by side", () => {
  test("a file opens in the pane of files used last, not over a terminal", () => {
    const ids = counter();
    let layout = openTab(createLayout(ids), { kind: "file", path: "a.ts" });
    const files = layout.focus[0];

    layout = showTerminals(layout, [terminal("1")], ids);
    expect(layout.focus[0]).not.toBe(files);
    expect(documentPane(layout).id).toBe(files);
    expect(frontDocument(layout)).toEqual({ kind: "file", path: "a.ts" });

    layout = openTab(layout, { kind: "file", path: "b.ts" });
    expect(layout.focus[0]).toBe(files);
    expect(findPane(layout, files)?.content.tabs.map(named)).toEqual(["a.ts", "b.ts"]);
    expect(terminalTabs(layout)).toHaveLength(1);
  });

  test("terminals put away come back to their panes, with what was in front", () => {
    const ids = counter();
    let shown = openTab(createLayout(ids), { kind: "file", path: "a.ts" });
    const files = shown.focus[0];

    shown = showTerminals(shown, [terminal("1"), terminal("2")], ids);
    const first = shown.focus[0];

    shown = splitPane(shown, first, "right", ids, terminal("3"));
    const second = shown.focus[0];

    shown = activateTab(shown, first, tabKey(terminal("1")));
    const hidden = hideTerminals(shown);
    const all = [terminal("1"), { ...terminal("2"), title: "vim" }, terminal("3")];
    const later = openTab(hidden, { kind: "file", path: "b.ts" });
    const back = restoreTerminals(later, all, { shown, hidden }, ids);

    expect(findPane(back, first)?.content.tabs).toEqual([
      terminal("1"),
      { ...terminal("2"), title: "vim" },
    ]);
    expect(findPane(back, second)?.content.tabs.map(named)).toEqual(["3"]);
    expect(back.focus[0]).toBe(first);
    expect(named(activeTab(focusedPane(back)))).toBe("1");
    expect(findPane(back, files)?.content.tabs.map(named)).toEqual(["a.ts", "b.ts"]);

    const changed = splitPane(hidden, files, "right", ids);
    const together = restoreTerminals(changed, all, { shown, hidden }, ids);

    expect(focusedPane(together).content.tabs.map(named)).toEqual(["1", "2", "3"]);
    expect(listPanes(together.root)).toHaveLength(3);
  });
});

test("the next, the previous, and the last used tab come to the front", () => {
  let layout = createLayout(counter());

  for (const path of ["a.ts", "b.ts", "c.ts"]) layout = openTab(layout, { kind: "file", path });
  const front = (next: typeof layout): string | undefined => named(activeTab(focusedPane(next)));

  expect(front(stepTab(layout, 1))).toBe("a.ts");
  expect(front(stepTab(layout, -1))).toBe("b.ts");

  const back = stepTab(stepTab(layout, 1), "last");

  expect(front(back)).toBe("c.ts");
  expect(front(stepTab(back, "last"))).toBe("a.ts");
});

test("tabs with one name are told apart by the end of their folders", () => {
  const file = (path: string): Tab => ({ kind: "file", path });
  const folder = (path: string, ...others: readonly string[]): string | undefined =>
    tabFolder(file(path), [path, ...others].map(file));

  expect(folder("a/index.ts", "b/main.ts")).toBeUndefined();
  expect(folder("a/index.ts", "b/index.ts")).toBe("a");
  expect(folder("x/a/index.ts", "y/a/index.ts")).toBe("x/a");
  expect(folder("index.ts", "a/index.ts")).toBe("./");
  expect(
    tabFolder(file("a.ts"), [file("a.ts"), { kind: "diff", path: "a.ts", style: "split" }]),
  ).toBe(undefined);
});

import { describe, expect, test } from "vitest";
import {
  MAX_PANES,
  activateTab,
  activeTab,
  closePane,
  closeTab,
  createLayout,
  detachTab,
  findPane,
  focusedPane,
  insertTab,
  listPanes,
  moveTab,
  moveTabToSplit,
  openTab,
  pinTab,
  resizeSplit,
  setTabDiffStyle,
  splitPane,
  splitPaneAtEdge,
  tabKey,
  toggleZoomPane,
  totalTabCount,
} from "./split-layout.ts";

function counter(): () => string {
  let next = 0;

  return () => {
    next += 1;

    return `id-${String(next)}`;
  };
}

describe("split layout", () => {
  test("opens, activates, and closes tabs inside the focused pane", () => {
    const ids = counter();
    let layout = createLayout(ids);

    layout = openTab(layout, { kind: "file", path: "README.md" });
    layout = openTab(layout, { kind: "file", path: "src/main.ts" });

    const pane = focusedPane(layout);

    expect(pane.tabs.map((tab) => tab.path)).toEqual(["README.md", "src/main.ts"]);
    expect(activeTab(pane)?.path).toBe("src/main.ts");

    layout = activateTab(layout, pane.id, tabKey({ kind: "file", path: "README.md" }));
    expect(activeTab(focusedPane(layout))?.path).toBe("README.md");

    layout = closeTab(layout, pane.id, tabKey({ kind: "file", path: "README.md" }));
    expect(activeTab(focusedPane(layout))?.path).toBe("src/main.ts");
  });

  test("splits right and down, zooms, resizes, and collapses cleanly when closed", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focusedId;

    expect(toggleZoomPane(layout, firstId).zoomedId).toBeNull();
    expect(closePane(layout, firstId)).toBe(layout);

    layout = openTab(layout, { kind: "file", path: "a.go" });
    layout = splitPane(layout, firstId, "right", ids);
    const secondId = layout.focusedId;

    expect(listPanes(layout.root)).toHaveLength(2);
    expect(activeTab(focusedPane(layout))?.path).toBe("a.go");

    layout = toggleZoomPane(layout, secondId);
    expect(layout.zoomedId).toBe(secondId);

    layout = splitPane(layout, secondId, "down", ids, {
      kind: "diff",
      path: "b.go",
      style: "unified",
    });
    const thirdId = layout.focusedId;

    expect(layout.zoomedId).toBeNull();
    expect(listPanes(layout.root)).toHaveLength(3);

    layout = setTabDiffStyle(layout, thirdId, tabKey({ kind: "diff", path: "b.go" }), "split");
    expect(activeTab(focusedPane(layout))).toEqual({
      kind: "diff",
      path: "b.go",
      style: "split",
    });

    if (layout.root.kind === "split") {
      layout = resizeSplit(layout, layout.root.id, [0.3, 0.7]);
      expect(layout.root.kind === "split" ? layout.root.children[0].weight : 0).toBeCloseTo(0.3);
    }

    layout = closePane(layout, thirdId);
    layout = closePane(layout, secondId);
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(layout.focusedId).toBe(firstId);
  });

  test("preview tabs replace each other in place and promote on pin or permanent open", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const paneId = layout.focusedId;

    layout = openTab(layout, { kind: "file", path: "a.ts", preview: true });
    expect(focusedPane(layout).tabs).toEqual([{ kind: "file", path: "a.ts", preview: true }]);

    layout = openTab(layout, { kind: "file", path: "b.ts", preview: true });
    expect(focusedPane(layout).tabs).toEqual([{ kind: "file", path: "b.ts", preview: true }]);

    layout = pinTab(layout, paneId, tabKey({ kind: "file", path: "b.ts" }));
    expect(focusedPane(layout).tabs).toEqual([{ kind: "file", path: "b.ts" }]);

    layout = openTab(layout, { kind: "file", path: "b.ts", preview: true });
    expect(focusedPane(layout).tabs).toEqual([{ kind: "file", path: "b.ts" }]);

    layout = openTab(layout, { kind: "file", path: "c.ts", preview: true });
    layout = openTab(layout, { kind: "file", path: "d.ts", preview: true });
    expect(focusedPane(layout).tabs).toEqual([
      { kind: "file", path: "b.ts" },
      { kind: "file", path: "d.ts", preview: true },
    ]);

    layout = openTab(layout, { kind: "file", path: "d.ts" });
    expect(focusedPane(layout).tabs).toEqual([
      { kind: "file", path: "b.ts" },
      { kind: "file", path: "d.ts" },
    ]);
  });

  test("counts tabs across panes and inserts tabs at exact slots without duplicates", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const paneId = layout.focusedId;

    expect(totalTabCount(layout)).toBe(0);

    layout = insertTab(layout, paneId, { kind: "file", path: "a.ts", preview: true });
    layout = insertTab(layout, paneId, { kind: "file", path: "c.ts" });
    layout = insertTab(
      layout,
      paneId,
      { kind: "file", path: "b.ts" },
      tabKey({ kind: "file", path: "c.ts" }),
    );

    expect(focusedPane(layout).tabs).toEqual([
      { kind: "file", path: "a.ts" },
      { kind: "file", path: "b.ts" },
      { kind: "file", path: "c.ts" },
    ]);
    expect(activeTab(focusedPane(layout))?.path).toBe("b.ts");
    expect(totalTabCount(layout)).toBe(3);

    layout = insertTab(
      layout,
      paneId,
      { kind: "file", path: "c.ts", line: 42 },
      tabKey({ kind: "file", path: "a.ts" }),
    );
    expect(focusedPane(layout).tabs).toEqual([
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
    expect(focusedPane(layout).tabs.map((tab) => tab.path)).toEqual(["c.ts", "a.ts", "b.ts"]);
  });

  test("moves tabs within a pane and across panes, collapsing empty source panes", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focusedId;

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
    expect(findPane(layout, firstId)?.tabs.map((tab) => tab.path)).toEqual([
      "b.ts",
      "a.ts",
      "c.ts",
    ]);

    layout = moveTab(layout, firstId, tabKey({ kind: "file", path: "b.ts" }), firstId);
    expect(findPane(layout, firstId)?.tabs.map((tab) => tab.path)).toEqual([
      "a.ts",
      "c.ts",
      "b.ts",
    ]);

    layout = splitPane(layout, firstId, "right", ids, { kind: "file", path: "d.ts" });
    const secondId = layout.focusedId;

    expect(totalTabCount(layout)).toBe(4);

    layout = moveTab(
      layout,
      secondId,
      tabKey({ kind: "file", path: "d.ts" }),
      firstId,
      tabKey({ kind: "file", path: "c.ts" }),
    );
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(layout.focusedId).toBe(firstId);
    expect(findPane(layout, firstId)?.tabs.map((tab) => tab.path)).toEqual([
      "a.ts",
      "d.ts",
      "c.ts",
      "b.ts",
    ]);
  });

  test("detaches tabs, keeping the last single pane empty and collapsing empty split panes", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focusedId;

    layout = openTab(layout, { kind: "file", path: "a.ts" });
    layout = splitPane(layout, firstId, "right", ids, { kind: "file", path: "b.ts" });
    const secondId = layout.focusedId;

    layout = detachTab(layout, secondId, tabKey({ kind: "file", path: "b.ts" }));
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(layout.focusedId).toBe(firstId);

    layout = detachTab(layout, firstId, tabKey({ kind: "file", path: "a.ts" }));
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(findPane(layout, firstId)?.tabs).toEqual([]);
    expect(findPane(layout, firstId)?.activeKey).toBeNull();
    expect(totalTabCount(layout)).toBe(0);
  });

  test("splits on left, right, top, and bottom edges via moveTabToSplit and respects MAX_PANES", () => {
    const ids = counter();
    let layout = createLayout(ids);
    const firstId = layout.focusedId;

    layout = openTab(layout, { kind: "file", path: "a.ts" });
    expect(
      moveTabToSplit(layout, firstId, tabKey({ kind: "file", path: "a.ts" }), firstId, "left", ids),
    ).toBe(layout);

    layout = openTab(layout, { kind: "file", path: "b.ts" });
    layout = moveTabToSplit(
      layout,
      firstId,
      tabKey({ kind: "file", path: "b.ts" }),
      firstId,
      "left",
      ids,
    );
    expect(layout.root.kind).toBe("split");
    if (layout.root.kind === "split") {
      expect(layout.root.direction).toBe("right");
      const firstChild = layout.root.children[0].node;
      const secondChild = layout.root.children[1].node;

      expect(firstChild.kind === "pane" ? firstChild.tabs.map((tab) => tab.path) : []).toEqual([
        "b.ts",
      ]);
      expect(secondChild.kind === "pane" ? secondChild.tabs.map((tab) => tab.path) : []).toEqual([
        "a.ts",
      ]);
    }

    const leftPaneId = layout.focusedId;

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
      expect(layout.root.direction).toBe("down");
      expect(listPanes(layout.root).map((pane) => pane.tabs.map((tab) => tab.path))).toEqual([
        ["b.ts"],
        ["a.ts"],
      ]);
    }

    for (let index = 0; index < MAX_PANES; index += 1) {
      layout = splitPaneAtEdge(layout, firstId, "right", ids, {
        kind: "file",
        path: `extra-${String(index)}.ts`,
      });
    }
    expect(listPanes(layout.root)).toHaveLength(MAX_PANES);
    expect(
      findPane(layout, firstId)?.tabs.some(
        (tab) => tab.path === `extra-${String(MAX_PANES - 1)}.ts`,
      ),
    ).toBe(true);
  });
});

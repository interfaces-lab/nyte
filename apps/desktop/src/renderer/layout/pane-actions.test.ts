import { describe, expect, test } from "vitest";
import { availablePaneActions, resolvePaneAction } from "./pane-actions.ts";
import type { PaneLimits } from "./pane-actions.ts";
import { createLayout, reduceLayout } from "./tree.ts";
import type { Layout, LayoutAction, LayoutRules } from "./tree.ts";

let next = 0;

const RULES: LayoutRules<string> = {
  identify: () => undefined,
  newId: () => `n${String(++next)}`,
  canPlace: () => true,
};

const OWNER: PaneLimits = { splits: true, maxGroups: 3 };

const NO_OWNER: PaneLimits = { splits: false, maxGroups: undefined };

function run(layout: Layout<string>, ...actions: LayoutAction<string>[]): Layout<string> {
  return actions.reduce((current, action) => reduceLayout(current, action, RULES), layout);
}

function findPaneShowing(layout: Layout<string>, content: string): string {
  const stack = [layout.root];

  for (const node of stack) {
    if (node.kind === "pane" && node.content === content) return node.id;

    if (node.kind === "stack") stack.push(...node.panes);

    if (node.kind === "split") stack.push(...node.children.map((child) => child.node));
  }

  throw new Error(`No pane shows ${content}`);
}

const one = (): Layout<string> => createLayout("a", "a");

const row = (): Layout<string> =>
  run(one(), { kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } });

describe("a lone pane", () => {
  test("offers a split when its owner makes panes, and nothing that needs a second pane", () => {
    expect(availablePaneActions(one(), "a", OWNER)).toEqual([
      "pane.focus",
      "pane.split.right",
      "pane.split.down",
    ]);
    expect(availablePaneActions(one(), "a", NO_OWNER)).toEqual(["pane.focus"]);
  });
});

describe("two panes", () => {
  test("every action is on offer until the layout is full", () => {
    const layout = row();
    const b = findPaneShowing(layout, "b");

    expect(availablePaneActions(layout, b, OWNER)).toEqual([
      "pane.focus",
      "pane.focus_next",
      "pane.focus_previous",
      "pane.split.right",
      "pane.split.down",
      "pane.zoom",
      "pane.close",
      "pane.collapse",
    ]);

    const full = run(layout, {
      kind: "open",
      content: "c",
      place: { kind: "beside", target: b, edge: "bottom" },
    });

    expect(availablePaneActions(full, b, OWNER)).not.toContain("pane.split.right");
    expect(availablePaneActions(full, b, { ...OWNER, maxGroups: undefined })).toContain(
      "pane.split.right",
    );
  });

  test("focus steps from the pane named, in visual order, and wraps", () => {
    const layout = row();
    const b = findPaneShowing(layout, "b");

    expect(resolvePaneAction(layout, "pane.focus_next", "a", OWNER)).toEqual({
      kind: "focus",
      pane: b,
    });
    expect(resolvePaneAction(layout, "pane.focus_next", b, OWNER)).toEqual({
      kind: "focus",
      pane: "a",
    });
    expect(resolvePaneAction(layout, "pane.focus_previous", "a", OWNER)).toEqual({
      kind: "focus",
      pane: b,
    });
  });

  test("collapse folds the pane's group, ending a zoom first", () => {
    const layout = row();
    const b = findPaneShowing(layout, "b");

    expect(resolvePaneAction(layout, "pane.collapse", b, OWNER)).toEqual({
      kind: "tree",
      changes: [{ kind: "collapse", node: b, collapsed: true }],
    });

    const zoomed = run(layout, { kind: "zoom", pane: b });
    const outcome = resolvePaneAction(zoomed, "pane.collapse", b, OWNER);

    expect(outcome).toEqual({
      kind: "tree",
      changes: [
        { kind: "zoom", pane: null },
        { kind: "collapse", node: b, collapsed: true },
      ],
    });
  });
});

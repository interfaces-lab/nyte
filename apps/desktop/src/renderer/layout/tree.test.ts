import { describe, expect, test } from "vitest";
import {
  canPlaceIn,
  createLayout,
  focusedPane,
  listGroups,
  reduceLayout,
  stepPane,
  topGroups,
  visibleGroups,
} from "./tree.ts";
import type { Layout, LayoutAction, LayoutNode, LayoutRules } from "./tree.ts";

type Note = string;

let next = 0;

function rules(limit = 6): LayoutRules<Note> {
  return {
    identify: (content) => (content.startsWith("#") ? content : undefined),
    newId: () => `n${String(++next)}`,
    canPlace: ({ root, place }) => place.kind === "into" || listGroups(root).length < limit,
  };
}

function shape(node: LayoutNode<Note>): string {
  if (node.kind === "pane") return node.content;

  if (node.kind === "stack") {
    return `[${node.panes.map((pane) => `${pane.content}${pane.id === node.active ? "*" : ""}`).join(" ")}]`;
  }

  return `${node.direction}(${node.children
    .map((child) => `${shape(child.node)}${child.collapsed === true ? "_" : ""}`)
    .join(" ")})`;
}

function show(layout: Layout<Note>): string {
  return `${shape(layout.root)} @${focusedPane(layout).content}${layout.zoom === null ? "" : " zoomed"}`;
}

function run(layout: Layout<Note>, ...actions: LayoutAction<Note>[]): Layout<Note> {
  const r = rules();

  return actions.reduce((current, action) => reduceLayout(current, action, r), layout);
}

function paneId(layout: Layout<Note>, content: Note): string {
  const found = listGroups(layout.root)
    .flatMap((group) => (group.kind === "pane" ? [group] : group.panes))
    .find((pane) => pane.content === content);

  if (found === undefined) throw new Error(`No pane shows ${content}`);

  return found.id;
}

const start = (): Layout<Note> => createLayout("a", "a");

describe("splits", () => {
  test.each([
    { edge: "end", expected: "row(a b) @b" },
    { edge: "start", expected: "row(b a) @b" },
    { edge: "top", expected: "column(b a) @b" },
    { edge: "bottom", expected: "column(a b) @b" },
  ] as const)("a pane beside the only pane at its $edge edge", ({ edge, expected }) => {
    const layout = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge },
    });

    expect(show(layout)).toBe(expected);
  });

  test("a split along the row's axis joins the row and halves the target, with no nested row", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const three = run(two, {
      kind: "open",
      content: "c",
      place: { kind: "beside", target: paneId(two, "b"), edge: "end" },
    });

    expect(show(three)).toBe("row(a b c) @c");
    expect(three.root.kind === "split" && three.root.children.map((child) => child.size)).toEqual([
      1, 0.5, 0.5,
    ]);
  });

  test("a split across the row's axis wraps the target in a column", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });

    expect(
      show(
        run(two, {
          kind: "open",
          content: "c",
          place: { kind: "beside", target: paneId(two, "b"), edge: "bottom" },
        }),
      ),
    ).toBe("row(a column(b c)) @c");
  });

  test("beside the root of a row opens a new column at the layout's edge", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const docked = run(two, {
      kind: "open",
      content: "t",
      place: { kind: "beside", target: two.root.id, edge: "bottom", size: { px: 240 } },
    });

    expect(show(docked)).toBe("column(row(a b) t) @t");
  });

  test("the place rule refuses a pane past the limit, and the layout stays the same object", () => {
    const r = rules(2);
    const two = reduceLayout(
      start(),
      { kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } },
      r,
    );
    const refused = reduceLayout(
      two,
      { kind: "open", content: "c", place: { kind: "beside", target: "a", edge: "end" } },
      r,
    );

    expect(refused).toBe(two);
  });
});

describe("open", () => {
  test("content that shows once focuses its pane in place of a second copy", () => {
    const two = run(createLayout("#x", "x"), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "x", edge: "end" },
    });
    const again = run(two, {
      kind: "open",
      content: "#x",
      place: { kind: "beside", target: paneId(two, "b"), edge: "end" },
    });

    expect(show(again)).toBe("row(#x b) @#x");
  });

  test("with no place, content replaces the focused pane's and keeps the pane", () => {
    const layout = run(start(), { kind: "open", content: "z", place: null });

    expect(show(layout)).toBe("z @z");
    expect(layout.root.id).toBe("a");
  });
});

describe("close", () => {
  test("a closed pane's share goes to the sibling before it, and focus goes back to the last focused pane", () => {
    const three = run(
      start(),
      { kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } },
      { kind: "open", content: "c", place: { kind: "beside", target: "a", edge: "end" } },
    );
    const closed = run(three, { kind: "close", pane: paneId(three, "c") });

    expect(show(closed)).toBe("row(a b) @b");
    expect(closed.root.kind === "split" && closed.root.children.map((child) => child.size)).toEqual(
      [1, 1],
    );
  });

  test("closing one side of a nested split folds it, and the same-direction parent absorbs what is left", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const layout = run(two, {
      kind: "open",
      content: "c",
      place: { kind: "beside", target: paneId(two, "b"), edge: "bottom" },
    });

    expect(show(layout)).toBe("row(a column(b c)) @c");
    expect(show(run(layout, { kind: "close", pane: paneId(layout, "c") }))).toBe("row(a b) @b");
  });

  test("the last pane doesn't close", () => {
    const layout = start();

    expect(run(layout, { kind: "close", pane: "a" })).toBe(layout);
  });
});

describe("stacks", () => {
  const stacked = (): Layout<Note> =>
    run(
      start(),
      { kind: "open", content: "b", place: { kind: "into", target: "a" } },
      { kind: "open", content: "c", place: { kind: "into", target: "a" } },
    );

  test("panes into a pane make a stack that shows the newest", () => {
    expect(show(stacked())).toBe("[a b c*] @c");
  });

  test("focusing a tab shows it, and reorder moves it among the tabs", () => {
    const layout = stacked();
    const focused = run(
      layout,
      { kind: "focus", pane: "a" },
      { kind: "reorder", pane: "a", index: 2 },
    );

    expect(show(focused)).toBe("[b c a*] @a");
  });

  test("closing the shown tab shows its neighbour, and a stack of one gives way to its pane", () => {
    const layout = stacked();
    const once = run(layout, { kind: "close", pane: paneId(layout, "c") });

    expect(show(once)).toBe("[a b*] @b");
    expect(show(run(once, { kind: "close", pane: paneId(once, "b") }))).toBe("a @a");
  });

  test("a pane moved out beside its own stack keeps the rest stacked", () => {
    const layout = stacked();
    const moved = run(layout, {
      kind: "move",
      pane: paneId(layout, "c"),
      place: { kind: "beside", target: "a", edge: "bottom" },
    });

    expect(show(moved)).toBe("column([a b*] c) @c");
  });

  test("a pane moved out of a stack of two leaves the other pane where the stack was", () => {
    const two = run(start(), { kind: "open", content: "b", place: { kind: "into", target: "a" } });
    const moved = run(two, {
      kind: "move",
      pane: paneId(two, "b"),
      place: { kind: "beside", target: "a", edge: "end" },
    });

    expect(show(moved)).toBe("row(a b) @b");
  });

  test("a pane moved into another pane's group joins its tabs", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const joined = run(two, {
      kind: "move",
      pane: paneId(two, "b"),
      place: { kind: "into", target: "a" },
    });

    expect(show(joined)).toBe("[a b*] @b");
  });
});

describe("move", () => {
  test("a pane moves to another edge, and the split it left folds", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const layout = run(two, {
      kind: "open",
      content: "c",
      place: { kind: "beside", target: paneId(two, "b"), edge: "end" },
    });
    const moved = run(layout, {
      kind: "move",
      pane: "a",
      place: { kind: "beside", target: paneId(layout, "c"), edge: "bottom" },
    });

    expect(show(moved)).toBe("row(b column(c a)) @a");
  });

  test("a pane can't move beside itself", () => {
    const layout = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const r = rules();

    const b = paneId(layout, "b");

    expect(
      canPlaceIn(layout, focusedPane(layout), { kind: "beside", target: b, edge: "start" }, r),
    ).toBe(false);
    expect(
      run(layout, { kind: "move", pane: b, place: { kind: "beside", target: b, edge: "start" } }),
    ).toBe(layout);
  });
});

describe("collapse and zoom", () => {
  const docked = (): Layout<Note> =>
    run(start(), {
      kind: "open",
      content: "t",
      place: { kind: "beside", target: "a", edge: "bottom", size: { px: 200 } },
    });

  test("a collapsed child hides, gives its focus away, and a focus on it unfolds it", () => {
    const layout = docked();
    const folded = run(layout, { kind: "collapse", node: paneId(layout, "t"), collapsed: true });

    expect(show(folded)).toBe("column(a t_) @a");
    expect(visibleGroups(folded).map((group) => group.id)).toEqual(["a"]);
    expect(show(run(folded, { kind: "focus", pane: paneId(layout, "t") }))).toBe("column(a t) @t");
  });

  test("a zoomed pane is the only group that shows, and focusing another pane ends the zoom", () => {
    const layout = docked();
    const zoomed = run(layout, { kind: "zoom", pane: "a" });

    expect(show(zoomed)).toBe("column(a t) @a zoomed");
    expect(visibleGroups(zoomed).map((group) => group.id)).toEqual(["a"]);
    expect(show(run(zoomed, { kind: "focus", pane: paneId(layout, "t") }))).toBe("column(a t) @t");
  });

  test("the top edge is the first row's groups from the start, a column's first child, and the zoomed group alone", () => {
    const two = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const three = run(two, {
      kind: "open",
      content: "c",
      place: { kind: "beside", target: paneId(two, "b"), edge: "bottom" },
    });
    const top = (layout: Layout<Note>): Note[] =>
      topGroups(layout).map((group) => (group.kind === "pane" ? group.content : group.id));

    expect(show(three)).toBe("row(a column(b c)) @c");
    expect(top(three)).toEqual(["a", "b"]);
    expect(top(run(three, { kind: "zoom", pane: paneId(three, "c") }))).toEqual(["c"]);
    expect(top(docked())).toEqual(["a"]);
  });

  test("a zoomed pane that closes ends the zoom", () => {
    const layout = run(docked(), { kind: "zoom", pane: "a" });

    expect(run(layout, { kind: "close", pane: "a" }).zoom).toBeNull();
  });
});

describe("resize and focus order", () => {
  test("resize takes one size per child, and a wrong count changes nothing", () => {
    const layout = run(start(), {
      kind: "open",
      content: "b",
      place: { kind: "beside", target: "a", edge: "end" },
    });
    const split = layout.root.id;
    const resized = run(layout, { kind: "resize", split, sizes: [{ px: 300 }, 1] });

    expect(resized.root.kind === "split" && resized.root.children[0].size).toEqual({ px: 300 });
    expect(run(layout, { kind: "resize", split, sizes: [1] })).toBe(layout);
  });

  test("F6 order walks the shown groups in visual order and wraps", () => {
    const layout = run(
      start(),
      { kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } },
      { kind: "open", content: "c", place: { kind: "beside", target: "a", edge: "bottom" } },
    );

    expect(show(layout)).toBe("row(column(a c) b) @c");
    expect(stepPane(layout, 1)).toBe(paneId(layout, "b"));
    expect(stepPane(layout, -1)).toBe("a");
  });

  test("an action that changes nothing returns the same layout", () => {
    const layout = start();

    expect(run(layout, { kind: "focus", pane: "a" })).toBe(layout);
    expect(run(layout, { kind: "zoom", pane: null })).toBe(layout);
  });
});

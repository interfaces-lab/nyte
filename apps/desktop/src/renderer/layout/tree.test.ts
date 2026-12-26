import { describe, expect, test } from "vitest";
import {
  createLayout,
  focusedPane,
  listGroups,
  reduceLayout,
  stepPane,
  topGroups,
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

  test("closing the shown tab shows its neighbour, and a stack of one gives way to its pane", () => {
    const layout = stacked();
    const once = run(layout, { kind: "close", pane: paneId(layout, "c") });

    expect(show(once)).toBe("[a b*] @b");
    expect(show(run(once, { kind: "close", pane: paneId(once, "b") }))).toBe("a @a");
  });
});

describe("collapse and zoom", () => {
  test("a zoomed group is alone on the top edge", () => {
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
    expect(top(run(three, { kind: "zoom", pane: paneId(three, "c") }))).toEqual(["c"]);
  });
});

describe("resize and focus order", () => {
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

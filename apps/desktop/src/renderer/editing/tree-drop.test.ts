// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { FileTree } from "@nyte-ai/ui/trees";
import type { FileTreeDropResult } from "@nyte-ai/ui/trees";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createTreeFeed } from "../code/tree-feed.ts";
import { createDragHold, droppedRows } from "./tree-drop.ts";

function tree(paths: readonly string[]): FileTree {
  return new FileTree({ paths, initialExpansion: "open" });
}

function listed(model: FileTree): readonly string[] {
  return model
    .getVisibleRows(0, model.getVisibleCount())
    .map((row) => row.path)
    .toSorted();
}

function dropped(
  draggedPaths: readonly string[],
  directoryPath: string | null,
): FileTreeDropResult {
  return {
    draggedPaths,
    operation: draggedPaths.length === 1 ? "move" : "batch",
    target: {
      kind: directoryPath === null ? "root" : "directory",
      directoryPath,
      flattenedSegmentPath: null,
      hoveredPath: directoryPath,
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

test("a drop moves each row into the folder, or to the top, a folder with its slash, and leaves out one already there", () => {
  expect(droppedRows(dropped(["src/a.ts", "docs/", "lib/b.ts"], "lib/"))).toEqual([
    { path: "src/a.ts", to: "lib/a.ts" },
    { path: "docs/", to: "lib/docs/" },
  ]);
  expect(droppedRows(dropped(["src/deep/a.ts"], null))).toEqual([
    { path: "src/deep/a.ts", to: "a.ts" },
  ]);
});

describe("a held tree feed", () => {
  const delta = (files: readonly string[], removed: readonly string[] = []) => ({
    snapshot: false,
    files,
    ignored: [],
    removed,
  });

  test("keeps listings out of the tree until the drag ends, then applies them in order", () => {
    vi.useFakeTimers();
    const model = tree(["a.ts"]);
    const drag = createDragHold();
    const feed = createTreeFeed(model, "/repo", { drag });

    drag.hold();
    feed.files(delta(["b.ts"]));
    feed.files(delta([], ["b.ts"]));
    feed.files(delta(["c.ts"]));

    expect(listed(model)).toEqual(["a.ts"]);

    window.dispatchEvent(new Event("drop"));
    expect(listed(model)).toEqual(["a.ts"]);

    vi.runAllTimers();
    expect(listed(model)).toEqual(["a.ts", "c.ts"]);
    expect(drag.held).toBe(false);
  });

  test("a snapshot during the drag replaces what waited before it", () => {
    vi.useFakeTimers();
    const model = tree(["a.ts"]);
    const drag = createDragHold();
    const feed = createTreeFeed(model, "/repo", { drag });

    drag.hold();
    feed.files(delta(["b.ts"]));
    feed.files({ snapshot: true, files: ["x.ts"], ignored: [], removed: [] });
    feed.files(delta(["y.ts"]));
    window.dispatchEvent(new Event("dragend"));
    vi.runAllTimers();

    expect(listed(model)).toEqual(["x.ts", "y.ts"]);
  });

  test("a pointer move ends the hold only once no button is down", () => {
    vi.useFakeTimers();
    const model = tree([]);
    const drag = createDragHold();
    const feed = createTreeFeed(model, "/repo", { drag });

    drag.hold();
    feed.files(delta(["a.ts"]));
    window.dispatchEvent(new PointerEvent("pointermove", { buttons: 1 }));
    vi.runAllTimers();
    expect(listed(model)).toEqual([]);

    window.dispatchEvent(new PointerEvent("pointermove", { buttons: 0 }));
    vi.runAllTimers();
    expect(listed(model)).toEqual(["a.ts"]);
  });
});

// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { toast } from "@nyte-ai/ui/toast";
import { FileTree } from "@nyte-ai/ui/trees";
import type { FileTreeDropResult } from "@nyte-ai/ui/trees";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createTreeFeed } from "../code/tree-feed.ts";
import { createDragHold, saveDrop } from "./tree-drop.ts";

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
  toast.close();
  vi.useRealTimers();
});

describe("saveDrop", () => {
  test("saves each move without trailing slashes, saying which are folders", async () => {
    const model = tree(["src/a.ts", "lib/", "docs/b.md"]);

    model.move("src/a.ts", "lib/");
    model.move("docs/", "lib/");
    const save = vi.fn<(move: object, entryKind: string) => Promise<undefined>>(
      async () => undefined,
    );

    const moves = await saveDrop(model, dropped(["src/a.ts", "docs/"], "lib/"), save);

    expect(moves).toEqual([
      { from: "src/a.ts", to: "lib/a.ts" },
      { from: "docs", to: "lib/docs" },
    ]);
    expect(save.mock.calls).toEqual([
      [{ from: "src/a.ts", to: "lib/a.ts" }, "file"],
      [{ from: "docs", to: "lib/docs" }, "folder"],
    ]);
  });

  test("a drop at the root moves entries to the top", async () => {
    const model = tree(["src/deep/a.ts"]);

    model.move("src/deep/a.ts", "a.ts");

    const moves = await saveDrop(model, dropped(["src/deep/a.ts"], null), async () => undefined);

    expect(moves).toEqual([{ from: "src/deep/a.ts", to: "a.ts" }]);
  });

  test("a refused move puts back its rows and the ones after it, and keeps the saved ones", async () => {
    const model = tree(["src/a.ts", "src/b.ts", "docs/c/d.md", "lib/"]);

    model.move("src/a.ts", "lib/");
    model.move("src/b.ts", "lib/");
    model.move("docs/c/", "lib/");
    const add = vi.spyOn(toast, "add");

    const moves = await saveDrop(
      model,
      dropped(["src/a.ts", "src/b.ts", "docs/c/"], "lib/"),
      async (move) => {
        if (move.from !== "src/a.ts") throw new Error("Permission denied");
      },
    );

    expect(moves).toEqual([{ from: "src/a.ts", to: "lib/a.ts" }]);
    expect(listed(model)).toEqual(listed(tree(["src/b.ts", "docs/c/d.md", "lib/a.ts"])));
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't move 2 items", description: "Permission denied" }),
    );
  });
});

test("a drop that isn't allowed saves nothing and puts every row back, unless a listing did", async () => {
  const model = tree(["src/a.ts", "docs/c/d.md", "lib/"]);
  const save = vi.fn(async () => undefined);
  const add = vi.spyOn(toast, "add");
  const event = dropped(["src/a.ts", "docs/c/"], "lib/");
  const drop = (allow: () => Promise<boolean>) => {
    model.move("src/a.ts", "lib/");
    model.move("docs/c/", "lib/");

    return saveDrop(model, event, save, allow);
  };
  const before = listed(tree(["src/a.ts", "docs/c/d.md", "lib/"]));

  add.mockClear();
  expect(await drop(async () => false)).toEqual([]);
  expect(listed(model)).toEqual(before);

  await drop(async () => {
    model.resetPaths(["src/a.ts", "docs/c/d.md", "lib/"]);

    return false;
  });
  expect(model.getItem("src/a.ts")).not.toBeNull();
  expect(model.getItem("lib/a.ts")).toBeNull();
  expect(save).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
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

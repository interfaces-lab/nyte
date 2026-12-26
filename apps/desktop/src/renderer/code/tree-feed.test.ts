// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events, Result } from "@nyte-ai/sdk/server";
import { FileTree } from "@nyte-ai/ui/trees";
import type { FileTreeGitStatusPatch, GitStatusEntry } from "@nyte-ai/ui/trees";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createTreeFeed } from "./tree-feed.ts";
import type { TreeFeed } from "./tree-feed.ts";
import { createWorkspaceFeed } from "./workspace-feed.ts";

type FilesEvent = Events<"files.watch">;

function statusTree(onExpandedChange?: (path: string, expanded: boolean) => void): {
  readonly model: FileTree;
  readonly status: (path: string) => GitStatusEntry["status"] | undefined;
} {
  const model = new FileTree({
    paths: [],
    initialExpansion: "closed",
    ...(onExpandedChange === undefined ? {} : { onExpandedChange }),
  });
  const statuses = new Map<string, GitStatusEntry["status"]>();
  const set = model.setGitStatus.bind(model);
  const patch = model.applyGitStatusPatch.bind(model);

  model.setGitStatus = (entries) => {
    statuses.clear();
    for (const entry of entries ?? []) statuses.set(entry.path, entry.status);
    set(entries);
  };
  model.applyGitStatusPatch = (change: FileTreeGitStatusPatch) => {
    for (const path of change.remove ?? []) statuses.delete(path);
    for (const entry of change.set ?? []) statuses.set(entry.path, entry.status);
    patch(change);
  };

  return { model, status: (path) => statuses.get(path) };
}

function paths(model: FileTree): readonly string[] {
  return model
    .getVisibleRows(0, model.getVisibleCount())
    .map((row) => row.path)
    .toSorted();
}

function expand(model: FileTree, path: string): void {
  const item = model.getItem(path);

  if (item === null || !("expand" in item)) throw new Error(`${path} is not a folder`);
  item.expand();
}

function fakeConnection(folders: Readonly<Record<string, Result<"files.list">>>): {
  readonly connection: Connection;
  readonly send: (event: FilesEvent) => void;
} {
  const queue: FilesEvent[] = [];
  let wake: (() => void) | undefined;

  async function* rootEvents(signal: AbortSignal | undefined): AsyncGenerator<FilesEvent> {
    while (signal?.aborted !== true) {
      const next = queue.shift();

      if (next !== undefined) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }

  const watch = async function* (
    method: string,
    _params: unknown,
    options?: { readonly signal?: AbortSignal },
  ): AsyncGenerator<FilesEvent> {
    if (method !== "files.watch") return;
    yield* rootEvents(options?.signal);
  };
  const call = async (_method: string, { folder }: { readonly folder: string }) =>
    folders[folder] ?? new Promise(() => {});

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the one stream the feeds open.
    connection: { watch, call } as unknown as Connection,
    send(event) {
      queue.push(event);
      wake?.();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ignored folders in the tree feed", () => {
  test("an ignored folder is listed unloaded, and opening it reads its children dimmed", async () => {
    const { model, status } = statusTree();
    const list = vi.fn(async (directory: string) =>
      directory === "dist/" ? ["dist/app.js", "dist/assets/"] : ["dist/assets/logo.svg"],
    );

    const feed = createTreeFeed(model, "/repo", { list });

    feed.files({ snapshot: true, files: ["src/", "src/a.ts"], ignored: ["dist/"], removed: [] });

    expect(model.getDirectoryLoadState("dist/")).toBe("unloaded");
    expect(status("dist/")).toBe("ignored");

    expand(model, "dist/");
    await vi.waitFor(() => expect(model.getDirectoryLoadState("dist/")).toBe("loaded"));

    expect(list).toHaveBeenCalledWith("dist/", expect.any(AbortSignal));
    expect(paths(model)).toEqual(["dist/", "dist/app.js", "dist/assets/", "src/"]);
    expect(status("dist/app.js")).toBe("ignored");
    expect(status("dist/assets/")).toBe("ignored");
    expect(model.getDirectoryLoadState("dist/assets/")).toBe("unloaded");

    expand(model, "dist/assets/");
    await vi.waitFor(() => expect(model.getDirectoryLoadState("dist/assets/")).toBe("loaded"));
    expect(model.getItem("dist/assets/logo.svg")).not.toBeNull();
    expect(status("dist/assets/logo.svg")).toBe("ignored");
  });

  test("a folder git starts ignoring is emptied and read on demand", async () => {
    const { model, status } = statusTree();
    const feed = createTreeFeed(model, "/repo", { list: async () => ["out/fresh.js"] });

    feed.files({ snapshot: true, files: ["out/", "out/old.js"], ignored: [], removed: [] });
    feed.files({ snapshot: false, files: [], ignored: ["out/"], removed: ["out/old.js"] });

    expect(model.getDirectoryLoadState("out/")).toBe("unloaded");
    expect(status("out/")).toBe("ignored");

    expand(model, "out/");
    await vi.waitFor(() => expect(model.getItem("out/fresh.js")).not.toBeNull());
  });

  test("a folder git stops ignoring becomes a listed folder, without dimmed leftovers", async () => {
    const { model, status } = statusTree();
    const feed = createTreeFeed(model, "/repo", {
      list: async () => ["dist/app.js", "dist/stale.js"],
    });

    feed.files({ snapshot: true, files: ["a.ts"], ignored: ["dist/"], removed: [] });
    expand(model, "dist/");
    await vi.waitFor(() => expect(model.getItem("dist/stale.js")).not.toBeNull());

    feed.files({ snapshot: false, files: ["dist/", "dist/app.js"], ignored: [], removed: [] });

    expect(model.getDirectoryLoadState("dist/")).toBe("loaded");
    expect(model.getItem("dist/stale.js")).toBeNull();
    expect(paths(model)).toEqual(["a.ts", "dist/", "dist/app.js"]);
    expect(status("dist/")).toBeUndefined();
    expect(status("dist/app.js")).toBeUndefined();
  });

  test("reopening a read ignored folder reads it again", async () => {
    const opened: { feed?: TreeFeed } = {};
    const { model } = statusTree((path, expanded) => opened.feed?.expanded(path, expanded));
    let listing = ["dist/a.js"];
    const feed = createTreeFeed(model, "/repo", { list: async () => listing });

    opened.feed = feed;
    feed.files({ snapshot: true, files: [], ignored: ["dist/"], removed: [] });
    expand(model, "dist/");
    await vi.waitFor(() => expect(model.getItem("dist/a.js")).not.toBeNull());

    const item = model.getItem("dist/");

    if (item === null || !("collapse" in item)) throw new Error("dist/ is not a folder");
    item.collapse();
    listing = ["dist/b.js"];
    item.expand();

    await vi.waitFor(() => expect(model.getItem("dist/b.js")).not.toBeNull());
    expect(model.getItem("dist/a.js")).toBeNull();
  });

  test("a change in a read ignored folder reads the nearest one that is there again", async () => {
    const { model, status } = statusTree();
    let listing = ["dist/a.js"];
    const list = vi.fn(async () => listing);
    const feed = createTreeFeed(model, "/repo", { list });

    feed.files({ snapshot: true, files: ["src/", "src/a.ts"], ignored: ["dist/"], removed: [] });
    feed.changed("dist/a.js");
    feed.changed("src/a.ts");
    feed.changed("a.ts");
    expect(list).not.toHaveBeenCalled();

    expand(model, "dist/");
    await vi.waitFor(() => expect(model.getItem("dist/a.js")).not.toBeNull());

    listing = ["dist/new/"];
    feed.changed("dist/new/deep/b.js");
    await vi.waitFor(() => expect(model.getItem("dist/new/")).not.toBeNull());
    expect(model.getItem("dist/a.js")).toBeNull();
    expect(status("dist/new/")).toBe("ignored");
    expect(status("dist/a.js")).toBeUndefined();
  });

  test("an ignored folder that a file was dropped into before it was read lists all it holds", async () => {
    const { model } = statusTree();
    const feed = createTreeFeed(model, "/repo", { list: async () => ["dist/a.js", "dist/z.txt"] });

    feed.files({ snapshot: true, files: ["z.txt"], ignored: ["dist/"], removed: [] });
    model.move("z.txt", "dist/z.txt");
    expand(model, "dist/");

    await vi.waitFor(() =>
      expect(["loaded", "error"]).toContain(model.getDirectoryLoadState("dist/")),
    );
    expect(model.getDirectoryLoadState("dist/")).toBe("loaded");
    expect(paths(model)).toEqual(["dist/", "dist/a.js", "dist/z.txt"]);
  });
});

describe("a workspace feed with an ignored folder read open", () => {
  test("a full listing again keeps what was read until the folder is gone", async () => {
    vi.stubGlobal("requestIdleCallback", () => 0);
    const { connection, send } = fakeConnection({
      "/repo/dist": {
        files: ["sub/"],
        ignored: ["app.js"],
      },
    });
    const workspace = createWorkspaceFeed(connection, "/repo");
    const { model, status } = statusTree();
    const feed = createTreeFeed(model, "/repo", { list: workspace.listFolder });

    workspace.attachTree(feed);
    const stop = workspace.start();

    send({ cursor: "1", root: "/repo", files: ["src/", "src/a.ts"], ignored: ["dist/"] });
    await vi.waitFor(() => expect(model.getItem("dist/")).not.toBeNull());
    expand(model, "dist/");
    await vi.waitFor(() => expect(model.getItem("dist/app.js")).not.toBeNull());
    expect(model.getItem("dist/sub/")).not.toBeNull();

    send({
      cursor: "2",
      root: "/repo",
      files: ["src/", "src/a.ts", "src/b.ts"],
      ignored: ["dist/"],
    });
    await vi.waitFor(() => expect(model.getItem("src/b.ts")).not.toBeNull());
    expect(model.getItem("dist/app.js")).not.toBeNull();
    expect(status("dist/app.js")).toBe("ignored");

    send({ cursor: "3", root: "/repo", files: ["src/", "src/a.ts"] });
    await vi.waitFor(() => expect(model.getItem("dist/")).toBeNull());
    expect(model.getItem("dist/app.js")).toBeNull();
    expect(status("dist/app.js")).toBeUndefined();

    stop();
  });
});

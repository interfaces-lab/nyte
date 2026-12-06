import { afterAll, beforeAll, expect, it } from "vitest";
import { FileTree } from "@nyte-ai/ui/trees";
import type { FileTreeGitStatusPatch, GitStatusEntry } from "@nyte-ai/ui/trees";
import { createTreeFeed } from "../src/editor/tree-feed.ts";
import { makeRepo, SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestRepo, TestServer } from "@nyte-ai/sdk/server/testing";

let running: TestServer;
let repo: TestRepo;

class WatchedTree extends FileTree {
  readonly statuses = new Map<string, GitStatusEntry["status"]>();

  override setGitStatus(entries?: readonly GitStatusEntry[]): void {
    this.statuses.clear();

    for (const entry of entries ?? []) this.statuses.set(entry.path, entry.status);
    super.setGitStatus(entries === undefined ? undefined : [...entries]);
  }

  override applyGitStatusPatch(patch: FileTreeGitStatusPatch): void {
    for (const path of patch.remove ?? []) this.statuses.delete(path);

    for (const entry of patch.set ?? []) this.statuses.set(entry.path, entry.status);
    super.applyGitStatusPatch(patch);
  }

  rows(): readonly string[] {
    return this.getVisibleRows(0, this.getVisibleCount()).map((row) => row.path);
  }
}

beforeAll(async () => {
  running = await startServer();
  repo = makeRepo();
  repo.write(".gitignore", "node_modules/\n*.log\n");
  repo.write("README.md", "# Read me\n");
  repo.write("src/app/main.ts", "export const main = 1;\n");
  repo.write("src/util.ts", "export const util = 2;\n");
  repo.git("add", "-A");
  repo.git("commit", "-qm", "first");
  repo.write("node_modules/dep/index.js", "module.exports = 1;\n");
  repo.write("debug.log", "noise\n");
  repo.write("src/util.ts", "export const util = 3;\n");
}, SERVER_START_MS);

afterAll(() => running.stop());

it("draws a folder in a tree from files.watch and git.watch, and keeps it drawn", async () => {
  const model = new WatchedTree({ paths: [], initialExpansion: "open" });
  const folder = `${repo.dir}/src`;
  const feed = createTreeFeed(model, folder);
  const stop = new AbortController();

  const follow = async <E>(events: AsyncIterable<E>, apply: (event: E) => void): Promise<void> => {
    for await (const event of events) apply(event);
  };

  const watched = { signal: stop.signal };

  const wholeTree = new WatchedTree({ paths: [], initialExpansion: "open" });
  const wholeFeed = createTreeFeed(wholeTree, repo.dir);
  const following = Promise.all([
    follow(running.server.watch("files.watch", { folder }, watched), (event) => feed.files(event)),
    follow(running.server.watch("git.watch", { folder }, watched), (event) => feed.status(event)),
    follow(running.server.watch("files.watch", { folder: repo.dir }, watched), (event) =>
      wholeFeed.files(event),
    ),
    follow(running.server.watch("git.watch", { folder: repo.dir }, watched), (event) =>
      wholeFeed.status(event),
    ),
  ]);

  await expect
    .poll(() => ({ rows: wholeTree.rows(), statuses: Object.fromEntries(wholeTree.statuses) }))
    .toEqual({
      rows: [
        "node_modules/",
        "src/",
        "src/app/",
        "src/app/main.ts",
        "src/util.ts",
        ".gitignore",
        "debug.log",
        "README.md",
      ],
      statuses: { "node_modules/": "ignored", "debug.log": "ignored", "src/util.ts": "modified" },
    });

  await expect
    .poll(() => ({ rows: model.rows(), statuses: Object.fromEntries(model.statuses) }))
    .toEqual({ rows: ["app/", "app/main.ts", "util.ts"], statuses: { "util.ts": "modified" } });

  const made = await running.server.call("files.write", {
    folder,
    path: "new/deep/file.ts",
    text: "export {};\n",
    expect: "absent",
  });

  await running.server.call("files.move", { folder, from: "app", to: "core" });
  await running.server.call("files.mkdir", { folder, path: "empty" });
  repo.write("src/trace.log", "ignored where it is made\n");

  await expect
    .poll(() => ({ rows: model.rows(), statuses: Object.fromEntries(model.statuses) }))
    .toEqual({
      rows: [
        "core/",
        "core/main.ts",
        "empty/",
        "new/deep/",
        "new/deep/file.ts",
        "trace.log",
        "util.ts",
      ],
      statuses: {
        "app/main.ts": "deleted",
        "core/main.ts": "untracked",
        "new/deep/file.ts": "untracked",
        "trace.log": "ignored",
        "util.ts": "modified",
      },
    });

  const read = await running.server.call("files.read", { folder, path: "new/deep/file.ts" });

  expect(read).toMatchObject({ text: "export {};\n", version: made.version });

  await running.server.call("files.write", {
    folder,
    path: "new/deep/file.ts",
    text: "export const saved = true;\n",
    expect: made.version,
  });

  await expect(
    running.server.call("files.write", {
      folder,
      path: "new/deep/file.ts",
      text: "stale",
      expect: made.version,
    }),
  ).rejects.toMatchObject({ code: "conflict" });

  const found: string[] = [];

  for await (const file of running.server.watch("files.search", {
    folder: repo.dir,
    query: "export const",
  })) {
    found.push(...file.matches.map((match) => `${file.path}:${match.line}:${match.column}`));
  }

  expect(found.sort()).toEqual([
    "src/core/main.ts:1:1",
    "src/new/deep/file.ts:1:1",
    "src/util.ts:1:1",
  ]);

  stop.abort();
  await following;
  model.cleanUp();
  wholeTree.cleanUp();
});

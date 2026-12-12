import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createMentionSuggestionRanking } from "../composer/suggestion-ranking.ts";
import { mentionFile } from "../feeds/use-folder-files.ts";
import { tabSlot } from "../workbench/model.ts";
import { absolutePath, fileAddress } from "../workbench/paths.ts";
import { createWorkbenchStore } from "../workbench/store.ts";
import { workbenchStripTabs } from "../workbench/workbench-tab-strip.tsx";
import { fileDocument } from "./file-reads.ts";
import { createFileTabStore } from "./file-store.ts";
import { worktreeFiles } from "./worktree-files.ts";

const key = "/workspace";

describe("the Editor in the workbench", () => {
  test("files show as one Editor tab beside Changes, which opens the file it showed last", () => {
    const workbench = createWorkbenchStore();
    const files = createFileTabStore(workbench);
    files.actions.open(key, { path: "/workspace/a.ts" });
    files.actions.open(key, { path: "/workspace/b.ts" });
    workbench.dispatch(key, {
      kind: "open-changes",
      id: "changes",
      scope: { kind: "uncommitted" },
      path: null,
    });
    const view = workbench.getView(key);
    const b = view.tabs.find((tab) => tab.kind === "file" && tab.path === "/workspace/b.ts");

    const strip = workbenchStripTabs(view);

    assert.deepEqual(
      strip.map((tab) => [tab.kind, tab.id]),
      [
        ["editor", "editor"],
        ["changes", "changes"],
      ],
    );
    assert.equal(view.active, "changes");
    assert.equal(strip[0]?.kind === "editor" ? strip[0].target : undefined, b?.id);
    assert.equal(files.getView(key).active?.path, "/workspace/b.ts");
  });

  test("closing the shown file hands the Editor to its neighbour, and the last to the empty Editor", () => {
    const workbench = createWorkbenchStore();
    const files = createFileTabStore(workbench);
    workbench.dispatch(key, {
      kind: "open",
      tab: { id: "empty", kind: "editor" },
      activate: true,
    });
    files.actions.open(key, { path: "/workspace/a.ts" });
    files.actions.open(key, { path: "/workspace/b.ts" });
    const [a, b] = files.getView(key).tabs;
    assert.ok(a !== undefined && b !== undefined);

    files.actions.close(key, b.id);
    assert.equal(workbench.getView(key).active, a.id);
    files.actions.close(key, a.id);
    assert.equal(workbench.getView(key).active, "empty");
    assert.equal(workbench.getView(key).expanded, true);
    assert.deepEqual(workbench.getView(key).tabs.map(tabSlot), ["editor"]);
  });

  test("a path from a chat resolves against its folder, and the server gets a folder it may read", () => {
    assert.equal(absolutePath("src/a.ts", "/workspace"), "/workspace/src/a.ts");
    assert.equal(absolutePath("./src/../b.ts", "/workspace/"), "/workspace/b.ts");
    assert.equal(absolutePath("/elsewhere/c.ts", "/workspace"), "/elsewhere/c.ts");
    assert.deepEqual(fileAddress("/workspace/src/a.ts", key), {
      folder: "/workspace",
      path: "src/a.ts",
    });
    assert.deepEqual(fileAddress("/elsewhere/c.ts", key), { folder: "/elsewhere", path: "c.ts" });
  });

  test("files.read content becomes text, binary, too large or missing", () => {
    assert.deepEqual(fileDocument("/w/a", { text: "hi", size: 2, version: "v1" }), {
      kind: "text",
      path: "/w/a",
      contents: "hi",
      version: "v1",
    });
    assert.deepEqual(fileDocument("/w/e", { size: 0, version: "v0" }), {
      kind: "text",
      path: "/w/e",
      contents: "",
      version: "v0",
    });
    assert.equal(fileDocument("/w/b", { binary: true, size: 9, version: "v" }).kind, "binary");
    assert.deepEqual(fileDocument("/w/l", { size: 99, limit: 10 }), {
      kind: "large",
      path: "/w/l",
      size: 99,
      limit: 10,
    });
    assert.equal(fileDocument("/w/m", { absent: true, size: 0 }).kind, "missing");
  });

  test("git paths from the repository's root become paths in a folder inside it", () => {
    assert.deepEqual(
      worktreeFiles(
        {
          cursor: "1",
          repository: { root: "/repo" },
          files: [
            { id: "1", path: "app/a.ts", status: "modified" },
            { id: "2", path: "other/b.ts", status: "added" },
          ],
        },
        "/repo/app",
      ),
      [{ path: "a.ts", kind: "modified" }],
    );
  });

  test("the @-menu ranks files open in the Editor first and marks them recent", () => {
    const files = ["a.ts", "b.ts", "c.ts"].map((path) =>
      mentionFile("/workspace", { path, kind: "file" }),
    );
    const rank = createMentionSuggestionRanking(files);
    const rows = rank("", false, { accepted: [], opened: ["/workspace/c.ts"] });

    assert.deepEqual(
      rows.map((row) => [row.label, row.kind === "file" && row.recent === true]),
      [
        ["c.ts", true],
        ["a.ts", false],
        ["b.ts", false],
      ],
    );
  });
});

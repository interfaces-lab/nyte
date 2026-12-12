import { expect, test } from "vitest";
import type { ChatsRunView, WorkspaceChange } from "../../src/server/client.ts";
import {
  changedStatus,
  EMPTY_TREE,
  patchContent,
  runComparison,
  scopeFiles,
  threadComparison,
  worktreeComparison,
} from "../../src/view/git-changes.ts";

const SNAPSHOT: WorkspaceChange = {
  cursor: "c1",
  repository: { root: "/repo", head: "abc" },
  files: [
    { id: "1", path: "staged.ts", status: "modified", index: "modified" },
    { id: "2", path: "both.ts", status: "modified", index: "modified", worktree: "modified" },
    { id: "3", path: "new.ts", status: "untracked", worktree: "untracked" },
    { id: "4", path: "clash.ts", status: "conflicted", conflict: "both" },
  ],
};

test("a working-tree scope lists the files git.watch puts in it", () => {
  expect(scopeFiles(SNAPSHOT, "staged")?.map((file) => file.path)).toEqual([
    "staged.ts",
    "both.ts",
  ]);
  expect(scopeFiles(SNAPSHOT, "unstaged")).toEqual([
    { path: "both.ts", kind: "modified" },
    { path: "new.ts", kind: "untracked" },
    { path: "clash.ts", kind: "conflicted" },
  ]);
  expect(scopeFiles({ cursor: "c", files: [] }, "uncommitted")).toBeUndefined();
});

test("a repository without commits compares against the empty tree", () => {
  expect(worktreeComparison(SNAPSHOT, "uncommitted")).toEqual({ old: "HEAD", new: "worktree" });
  expect(worktreeComparison({ ...SNAPSHOT, repository: { root: "/r" } }, "staged")).toEqual({
    old: EMPTY_TREE,
    new: "index",
  });
  expect(worktreeComparison(SNAPSHOT, "unstaged")).toEqual({ old: "index", new: "worktree" });
});

test("a patch says why it has no text", () => {
  const base = { path: "a", status: "modified", id: "x", added: 0, removed: 0 };

  expect(patchContent({ ...base, binary: true })).toEqual({ kind: "binary" });
  expect(patchContent({ ...base, limit: 10 })).toEqual({ kind: "too_large", limit: 10 });
  expect(patchContent({ ...base, status: "conflicted" })).toEqual({ kind: "conflicted" });
  expect(patchContent({ ...base, patch: "" })).toEqual({ kind: "empty" });
  expect(patchContent({ ...base, patch: "@@" })).toEqual({ kind: "text", patch: "@@" });
  expect(changedStatus({ status: "added", untracked: true })).toBe("untracked");
});

test("a chat compares its first run's before with its last run's after", () => {
  const run = (id: string, at: string, before?: string, after?: string): ChatsRunView => ({
    id,
    created_at: at,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  });
  const second = run("b", "2", "t2", "t3");
  const running = run("c", "3", "t3");

  expect(runComparison(second)).toEqual({ old: "t2", new: "t3" });
  expect(runComparison(running)).toBeUndefined();
  expect(threadComparison([second, run("a", "1", "t1", "t2"), running])).toEqual({
    old: "t1",
    new: "t3",
  });
});

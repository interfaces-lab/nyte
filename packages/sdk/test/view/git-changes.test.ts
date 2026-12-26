import { expect, test } from "vitest";
import type { ChatsRunView, WorkspaceChange, WorkspaceFile } from "../../src/server/client.ts";
import {
  changedStatus,
  EMPTY_TREE,
  discardFile,
  namesRepository,
  patchContent,
  revertConfirmation,
  revertPaths,
  revertTarget,
  runComparison,
  scopeFiles,
  stagedState,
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
  expect(scopeFiles(SNAPSHOT, "uncommitted")).toEqual([
    { path: "staged.ts", kind: "modified" },
    { path: "both.ts", kind: "modified" },
    { path: "new.ts", kind: "untracked" },
    { path: "clash.ts", kind: "conflicted" },
  ]);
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

test("a run compares its before with its after once it has both", () => {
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
});

const changed = (file: Partial<WorkspaceFile>): WorkspaceFile => ({
  id: "1",
  path: "a.ts",
  status: "modified",
  ...file,
});

test("reverting under Unstaged keeps the staged version", () => {
  const both = changed({ index: "modified", worktree: "modified" });
  const unstaged = revertTarget(both, "unstaged");

  expect(unstaged).toMatchObject({ staged: false, keepsStaged: true });
  expect(revertConfirmation(unstaged).description).toBe(
    "a.ts goes back to its staged version, and what changed after it was staged is lost. This can’t be undone.",
  );

  const whole = revertTarget(both, "uncommitted");

  expect(whole.staged).toBe(true);
  expect(revertConfirmation(whole).description).toContain("goes back to the last commit");
  expect(revertTarget(changed({ worktree: "modified" }), "unstaged")).toMatchObject({
    keepsStaged: false,
  });
});

test("reverting a conflicted, renamed or uncached file unstages it first", () => {
  const clash = revertTarget(
    changed({ status: "conflicted", conflict: "both_modified" }),
    "unstaged",
  );

  expect(clash.staged).toBe(true);
  expect(revertConfirmation(clash).description).toContain("the incoming changes are dropped");
  expect(
    revertConfirmation(
      revertTarget(changed({ status: "conflicted", conflict: "deleted_by_us" }), "uncommitted"),
    ).title,
  ).toBe("Delete File");

  const renamed = revertTarget(
    changed({ status: "renamed", index: "renamed", from: "old.ts" }),
    "uncommitted",
  );

  expect(renamed.staged).toBe(true);
  expect(revertPaths(renamed)).toEqual(["a.ts", "old.ts"]);

  const uncached = revertTarget(
    changed({ index: "deleted", worktree: "untracked" }),
    "uncommitted",
  );

  expect(uncached).toMatchObject({ staged: true, untracked: false });
  expect(revertConfirmation(uncached).title).toBe("Revert Changes");
});

test("a file staged and changed again is partly staged", () => {
  expect(stagedState(changed({ index: "modified" }))).toBe("staged");
  expect(stagedState(changed({ index: "modified", worktree: "modified" }))).toBe("partly");
  expect(stagedState(changed({ worktree: "modified" }))).toBe("unstaged");
  expect(stagedState(changed({ conflict: "both_modified" }))).toBe("conflicted");
});

test("an untracked repository is told apart by its slash", () => {
  expect(namesRepository("nested/")).toBe(true);
  expect(namesRepository("nested/a.ts")).toBe(false);
});

test("a staged file is reverted in one call, and not at all by a server that takes two", async () => {
  const calls: unknown[] = [];
  const server = (takes: boolean) => ({
    call: async (method: string, params: unknown) => {
      calls.push([method, params]);

      return { cursor: "1" };
    },
    supports: () => takes,
  });
  const revert = async (takes: boolean, staged: boolean) =>
    discardFile(server(takes), "/r", ["a"], staged);

  expect(await revert(true, true)).toBeUndefined();
  expect(await revert(true, false)).toBeUndefined();
  expect(await revert(false, false)).toBeUndefined();
  expect(await revert(false, true)).toContain("needs a newer Nyte server");
  expect(calls).toEqual([
    ["git.discard", { folder: "/r", paths: ["a"], staged: true }],
    ["git.discard", { folder: "/r", paths: ["a"] }],
    ["git.discard", { folder: "/r", paths: ["a"] }],
  ]);
});

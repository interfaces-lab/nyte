import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { ChatsRunView, WorkspaceChange } from "@nyte-ai/sdk/server";
import {
  branchReadout,
  branchScopeOption,
  commitScopeOptions,
  turnChangeOptions,
  vcsRequestForScope,
} from "./change-scopes.ts";
import {
  changeRows,
  changeTotals,
  changesEmptyState,
  resolveChangesScope,
} from "./changes-model.ts";
import { openChanges, repositoryPath, togglesWorkbench, toggleWorkbench } from "./commands.ts";
import { EMPTY_TREE } from "@nyte-ai/sdk/view";
import { changesScopeValue } from "./model.ts";
import { createWorkbenchStore, workbench } from "./store.ts";

const status: WorkspaceChange = {
  cursor: "7",
  repository: {
    root: "/repo",
    head: "abc1234def",
    branch: "main",
    upstream: { name: "origin/main", ahead: 2, behind: 0 },
  },
  files: [
    { id: "1", path: "a.ts", status: "modified", worktree: "modified" },
    { id: "2", path: "b.ts", status: "added", index: "added" },
    { id: "3", path: "c.ts", status: "modified", index: "modified", worktree: "modified" },
    { id: "4", path: "d.md", status: "untracked", worktree: "untracked" },
  ],
};

const run = (id: string, at: string, before?: string, after?: string): ChatsRunView => ({
  id: `run_${id}`,
  created_at: at,
  ...(before === undefined ? {} : { before }),
  ...(after === undefined ? {} : { after }),
  changes: {
    files: before === undefined ? [] : [{ path: `${id}.ts`, added: 1, removed: 0 }],
    added: 1,
    removed: 0,
  },
});

describe("Changes scopes over the new git methods", () => {
  test("working tree scopes compare HEAD, the index and the work tree", () => {
    assert.deepEqual(vcsRequestForScope({ kind: "uncommitted" }, status), {
      old: "HEAD",
      new: "worktree",
    });
    assert.deepEqual(vcsRequestForScope({ kind: "staged" }, status), { old: "HEAD", new: "index" });
    assert.deepEqual(vcsRequestForScope({ kind: "unstaged" }, status), {
      old: "index",
      new: "worktree",
    });
  });

  test("a branch with no commits compares against the empty tree", () => {
    const unborn = { ...status, repository: { root: "/repo", branch: "main" } };

    assert.deepEqual(vcsRequestForScope({ kind: "uncommitted" }, unborn), {
      old: EMPTY_TREE,
      new: "worktree",
    });
    assert.deepEqual(branchReadout(unborn), { kind: "unborn", label: "main" });
  });

  test("a commit compares against its first parent, and a root commit against the empty tree", () => {
    const [child, root] = commitScopeOptions(
      [
        { id: "c2", parents: ["c1"], author: "A", email: "a@x", time: 2, subject: "second" },
        { id: "c1", parents: [], author: "A", email: "a@x", time: 1, subject: "first" },
      ],
      new Map(),
    );

    assert.ok(child?.scope.kind === "commit" && root?.scope.kind === "commit");
    assert.deepEqual(vcsRequestForScope(child.scope, status), { old: "c1", new: "c2" });
    assert.deepEqual(vcsRequestForScope(root.scope, status), { old: EMPTY_TREE, new: "c1" });
    assert.equal(changesScopeValue(child.scope), "commit:c2:c1");
  });

  test("a branch compares its merge base with the work tree, and has no scope on its own base", () => {
    const option = branchScopeOption("origin/main", "topic");

    assert.ok(option !== undefined);
    assert.equal(option.label, "Since origin/main");
    assert.equal(changesScopeValue(option.scope), "branch:origin/main");
    assert.deepEqual(vcsRequestForScope(option.scope, status), {
      old: "origin/main...",
      new: "worktree",
    });
    assert.equal(resolveChangesScope(option.scope, [], undefined).rows, "commit");
    assert.equal(branchScopeOption("main", "main"), undefined);
    assert.equal(branchScopeOption(undefined, "topic"), undefined);
  });

  test("the branch readout carries the upstream drift", () => {
    assert.deepEqual(branchReadout(status), {
      kind: "attached",
      label: "main",
      upstream: "origin/main",
      ahead: 2,
      behind: 0,
    });
    assert.deepEqual(branchReadout({ ...status, repository: { root: "/r", head: "1234567890" } }), {
      kind: "detached",
      label: "1234567",
    });
  });

  test("runs become turns newest first, and one with no snapshots has no comparison", () => {
    const runs = [
      run("b", "2026-01-02", "t1", "t2"),
      run("a", "2026-01-01", "t0", "t1"),
      run("c", "2026-01-03"),
    ];
    const options = turnChangeOptions(runs);

    assert.deepEqual(
      options.map((option) => option.label),
      ["Latest", "Turn 2", "Turn 1"],
    );
    assert.deepEqual(options[2]?.comparison, { old: "t0", new: "t1" });
    assert.equal(options[0]?.comparison, undefined);
    assert.deepEqual(
      turnChangeOptions(runs, ["run_x", "run_y", "run_a", "run_b"]).map((option) => option.label),
      ["Latest", "Turn 4", "Turn 3"],
    );
  });

  test("a chat scope with no snapshots falls back to Uncommitted", () => {
    assert.equal(resolveChangesScope({ kind: "thread" }, [], undefined).scope.kind, "uncommitted");
    const resolved = resolveChangesScope({ kind: "thread" }, [], { old: "t0", new: "t2" });
    assert.equal(resolved.rows, "recorded");
    assert.deepEqual(resolved.recorded, { old: "t0", new: "t2" });
    assert.equal(resolveChangesScope({ kind: "thread" }, [], undefined, true).scope.kind, "thread");
  });
});

describe("Changes rows", () => {
  test("recorded and commit rows read git.changes, untracked files included", () => {
    const answer = {
      files: [
        { path: "a.ts", status: "modified", id: "1", added: 2, removed: 1 },
        { path: "n.md", status: "added", untracked: true, id: "2", added: 3, removed: 0 },
        { path: "img.png", status: "modified", binary: true, id: "3", added: 0, removed: 0 },
      ],
    };

    assert.deepEqual(changeRows("recorded", [], undefined, answer), [
      { source: "recorded", path: "a.ts", added: 2, removed: 1 },
      { source: "recorded", path: "n.md", added: 3, removed: 0 },
      { source: "recorded", path: "img.png", added: 0, removed: 0 },
    ]);
    assert.deepEqual(
      changeRows("commit", [], answer, undefined).map((row) =>
        row.source === "recorded" ? row.path : `${row.status} ${row.path}`,
      ),
      ["modified a.ts", "untracked n.md", "modified img.png"],
    );
  });

  test("a folder outside a repository says so", () => {
    const idle = { isError: false, isLoading: false, error: null };

    assert.deepEqual(
      changesEmptyState({
        resolved: resolveChangesScope({ kind: "uncommitted" }, [], undefined),
        snapshot: { cursor: "1", files: [] },
        manifest: idle,
        recorded: idle,
      }),
      { text: "Not a Git repository", icon: "git-branch" },
    );
  });

  test("a repository that can't be read says why", () => {
    const idle = { isError: false, isLoading: false, error: null };

    assert.deepEqual(
      changesEmptyState({
        resolved: resolveChangesScope({ kind: "uncommitted" }, [], undefined),
        snapshot: undefined,
        snapshotError: "index file corrupt",
        manifest: idle,
        recorded: idle,
      }),
      { text: "Couldn’t read the changes.", detail: "index file corrupt" },
    );
  });

  test("files left out of the list are counted, with no line counts for them", () => {
    const rows = [{ source: "working", path: "a.ts", status: "modified" }] as const;

    assert.deepEqual(changeTotals(rows, undefined, 100), { fileCount: 101, stats: undefined });
  });
});

describe("workbench view", () => {
  test("open-changes adds one Changes tab and reveals a path on each later open", () => {
    const store = createWorkbenchStore();
    store.dispatch("/repo", {
      kind: "open-changes",
      id: "changes",
      scope: { kind: "uncommitted" },
      path: null,
    });
    store.dispatch("/repo", {
      kind: "open-changes",
      id: "other",
      scope: { kind: "thread" },
      path: "src/a.ts",
    });

    const view = store.getView("/repo");
    assert.equal(view.tabs.length, 1);
    assert.equal(view.active, "changes");
    assert.equal(view.expanded, true);
    assert.deepEqual(view.tabs[0], {
      id: "changes",
      kind: "changes",
      scope: { kind: "thread" },
      selectedPath: "src/a.ts",
      pathRevealRevision: 1,
      scrollTop: 0,
    });
    assert.equal(store.getView("/other").tabs.length, 0);
  });

  test("the toggle opens and closes the panel whether or not the folder has a tab", () => {
    toggleWorkbench("/toggle");
    assert.equal(workbench.getView("/toggle").expanded, true);
    assert.equal(workbench.getView("/toggle").tabs.length, 0);
    toggleWorkbench("/toggle");
    assert.equal(workbench.getView("/toggle").expanded, false);
    openChanges("/toggle", { kind: "staged" }, null);
    assert.equal(workbench.getView("/toggle").expanded, true);
    assert.equal(workbench.getView("/toggle").tabs.length, 1);
    toggleWorkbench("/toggle");
    assert.equal(workbench.getView("/toggle").expanded, false);
    assert.equal(workbench.getView("/toggle").tabs.length, 1);
  });

  test("⌘⌥B toggles on a Mac and Ctrl+Alt+B elsewhere", () => {
    const key = { code: "KeyB", isComposing: false, shiftKey: false, altKey: true };

    assert.equal(togglesWorkbench({ ...key, metaKey: true, ctrlKey: false }, true), true);
    assert.equal(togglesWorkbench({ ...key, metaKey: false, ctrlKey: true }, true), false);
    assert.equal(togglesWorkbench({ ...key, metaKey: false, ctrlKey: true }, false), true);
    assert.equal(
      togglesWorkbench({ ...key, metaKey: true, ctrlKey: false, altKey: false }, true),
      false,
    );
  });

  test("a card path is read inside the repository, whichever root it starts with", () => {
    assert.equal(
      repositoryPath("/private/tmp/r/src/a.ts", ["/private/tmp/r", "/tmp/r"]),
      "src/a.ts",
    );
    assert.equal(repositoryPath("/tmp/r/src/a.ts", ["/private/tmp/r", "/tmp/r"]), "src/a.ts");
    assert.equal(repositoryPath("src/a.ts", [undefined, "/tmp/r"]), "src/a.ts");
  });
});

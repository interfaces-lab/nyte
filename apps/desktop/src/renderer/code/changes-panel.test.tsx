// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { WorkspaceChange, WorkspaceFile } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { setCommitMessage, showGitResult } from "../shared/git-actions.ts";
import { ChangesPanel, commitPlan } from "./changes-panel.tsx";
import { DiffDocumentView } from "./diff-document.tsx";
import { deviceSettings } from "./settings/device.ts";
import { GitBranchMenu } from "./git-branch-menu.tsx";
import { createWorkspaceFeed } from "./workspace-feed.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const REPOSITORY = {
  root: "/repo",
  head: "abc1234",
  branch: "topic",
  upstream: { name: "origin/topic", ahead: 0, behind: 0 },
};

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(28);
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setCommitMessage("/repo", "");
  showGitResult("/repo", undefined);
  document.body.innerHTML = "";
});

const file = (path: string, changes: Partial<WorkspaceFile> = {}): WorkspaceFile => ({
  id: path,
  path,
  status: "modified",
  worktree: "modified",
  ...changes,
});

type Answer = (params: Record<string, unknown>) => unknown;

function gitServer(
  answers: Record<string, Answer> = {},
  options: { readonly supportsStage?: boolean } = {},
) {
  const calls: { readonly method: string; readonly params: Record<string, unknown> }[] = [];
  const watches: { send(change: Partial<WorkspaceChange>): void; fail(cause: Error): void }[] = [];
  const stateListeners = new Set<() => void>();
  let supportsStage = options.supportsStage ?? true;
  let state: { readonly kind: "open" } = { kind: "open" };

  const connection = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        stateListeners.add(listener);

        return () => stateListeners.delete(listener);
      },
    },
    supports: (method: string, param?: string) =>
      method === "git.commit" && param === "stage" ? supportsStage : true,
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });

      return answers[method]?.(params) ?? { cursor: "1", branches: [], remotes: [] };
    },
    watch: (method: string) => {
      const waiting = Promise.withResolvers<IteratorResult<unknown>>();
      let next = waiting;

      if (method === "git.watch") {
        watches.push({
          send(change) {
            const { resolve } = next;
            next = Promise.withResolvers();
            resolve({ done: false, value: { cursor: "1", files: [], ...change } });
          },
          fail: (cause) => next.reject(cause),
        });
      }

      return { [Symbol.asyncIterator]: () => ({ next: () => next.promise }) };
    },
  };

  return {
    calls,
    watches,
    setSupportsStage(next: boolean) {
      supportsStage = next;
      state = { kind: "open" };
      for (const listener of stateListeners) listener();
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the git calls the Changes view makes.
    connection: connection as unknown as Connection,
  };
}

async function draw(element: ReactElement): Promise<() => void> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const unmount = (): void => act(() => root.unmount());
  act(() => root.render(element));
  await settle();
  unmounts.push(unmount);

  return unmount;
}

async function openChanges(server: ReturnType<typeof gitServer>, change: Partial<WorkspaceChange>) {
  const feed = createWorkspaceFeed(server.connection, "/repo");
  const opened = vi.fn();
  unmounts.push(feed.start());

  const panel = (): Promise<() => void> =>
    draw(
      <ChangesPanel
        connection={server.connection}
        feed={feed}
        folder="/repo"
        active={undefined}
        onOpenDiff={opened}
      />,
    );

  const unmount = await panel();
  await act(async () => server.watches[0]?.send({ repository: REPOSITORY, ...change }));
  await settle();

  return { feed, unmount, reopen: panel, opened };
}

function button(name: string | RegExp): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((candidate) => {
    const label = candidate.getAttribute("aria-label") ?? candidate.textContent;

    return typeof name === "string" ? label === name : name.test(label);
  });

  if (found === undefined) throw new Error(`no button ${String(name)}`);

  return found;
}

function field(): HTMLTextAreaElement {
  const found = document.querySelector<HTMLTextAreaElement>('[aria-label="Commit message"]');

  if (found === null) throw new Error("no commit message field");

  return found;
}

const plan = (
  changes: readonly WorkspaceFile[],
  git: {
    readonly outside?: readonly WorkspaceFile[];
    readonly unlisted?: number;
    readonly unlistedStaged?: number;
  } = {},
  folder = "/repo/src",
) =>
  commitPlan({
    folder,
    repository: REPOSITORY,
    changes,
    git: {
      outside: git.outside ?? [],
      unlisted: git.unlisted ?? 0,
      unlistedStaged: git.unlistedStaged ?? 0,
    },
  });

test("a commit in a subfolder stages that folder and says which staged files go with it", () => {
  const outside = [file("docs/notes.md", { index: "modified", worktree: undefined })];

  expect(plan([file("a.ts")], { outside })).toEqual({
    label: "Commit 2 Files",
    stage: ["src"],
    conflicted: [],
    notes: ["The commit includes 1 staged file outside src."],
  });
  expect(plan([file("a.ts", { index: "modified" })], { outside })).toMatchObject({
    label: "Commit 2 Staged",
    stage: undefined,
  });
  expect(plan([], { outside: [file("docs/notes.md")] })).toMatchObject({
    label: "Commit",
    notes: ["1 changed file is outside src."],
  });
});

test("files the server left out of its list are counted and committed", () => {
  expect(plan([file("a.ts")], { unlisted: 100 }, "/repo")).toEqual({
    label: "Commit 101 Files",
    stage: ["."],
    conflicted: [],
    notes: ["100 more changed files aren’t listed."],
  });
  expect(plan([file("a.ts")], { unlisted: 100 })).toMatchObject({
    label: "Commit All Changes",
    stage: ["src"],
  });
});

test("a staged file past the end of the list is the one committed", async () => {
  expect(plan([file("a.ts")], { unlisted: 100, unlistedStaged: 1 }, "/repo")).toEqual({
    label: "Commit Staged Changes",
    stage: undefined,
    conflicted: [],
    notes: ["100 more changed files aren’t listed, 1 of them staged."],
  });

  const server = gitServer();
  await openChanges(server, { files: [file("a.ts")], more: 100, more_staged: 1 });
  act(() => setCommitMessage("/repo", "Ship it"));
  await act(async () => button(/^Commit/u).click());
  expect(server.calls.find((call) => call.method === "git.commit")?.params).toEqual({
    folder: "/repo",
    message: "Ship it",
  });
});

test("the commit is off while a file is in conflict, and names it", async () => {
  const server = gitServer();
  await openChanges(server, {
    files: [file("f.txt", { status: "conflicted", conflict: "both_modified" })],
  });
  act(() => setCommitMessage("/repo", "Merge"));

  expect(button(/^Commit 1 File/u).getAttribute("aria-disabled")).toBe("true");
  expect(document.body.textContent).toContain(
    "f.txt has a conflict. Resolve and stage it to commit.",
  );
});

test("a commit message and a running commit outlive the view, and so does its failure", async () => {
  const committing = Promise.withResolvers<unknown>();
  const server = gitServer({ "git.commit": () => committing.promise });
  const { unmount, reopen } = await openChanges(server, { files: [file("a.ts")] });
  act(() => setCommitMessage("/repo", "Ship it"));
  await act(async () => button("Commit 1 File").click());
  expect(server.calls.find((call) => call.method === "git.commit")?.params).toEqual({
    folder: "/repo",
    message: "Ship it",
    stage: ["."],
  });

  unmount();
  await reopen();
  expect(field().value).toBe("Ship it");
  await act(async () => button(/Commit 1 File/u).click());
  expect(server.calls.filter((call) => call.method === "git.commit")).toHaveLength(1);

  await act(async () => committing.reject(new ServerError("conflict", "line one\nline two")));
  await settle();
  const alert = document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("The commit didn’t go through.");
  expect(alert?.textContent).toContain("line one\nline two");
  expect(field().value).toBe("Ship it");

  await act(async () => button("Dismiss").click());
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test("Trust and Commit trusts the named folder and makes the same commit, or says why not", async () => {
  let refusal: string | undefined = "Trust this folder first.";
  let state = "s1";
  const server = gitServer({
    "git.check_commit": () => ({ folder: "/repo", commit: ["hook pre-commit"], push: [], state }),
    "workspace.trust": () => {
      refusal = "the hook says no";

      return {};
    },
    "git.commit": () => {
      if (refusal !== undefined) throw new ServerError("conflict", refusal);

      return { cursor: "2" };
    },
  });
  await openChanges(server, { files: [file("a.ts")] });
  act(() => setCommitMessage("/repo", "Ship it"));

  const commit = async (name: string): Promise<void> => {
    await act(async () => button(name).click());
    await settle();
  };

  const trusts = (): number =>
    server.calls.filter((call) => call.method === "workspace.trust").length;

  await commit("Commit 1 File");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Git would use the hook pre-commit here, which the repository sets up. Nyte leaves that off until /repo is trusted.",
  );
  state = "s2";
  await commit("Trust and Commit");
  expect(trusts()).toBe(0);
  expect(document.body.textContent).toContain("Nothing was committed.");
  expect(field().value).toBe("Ship it");

  await commit("Commit 1 File");
  await commit("Trust and Commit");
  expect(trusts()).toBe(1);
  expect(document.body.textContent).toContain("the hook says no");
  expect(() => button("Trust and Commit")).toThrow();
  expect(field().value).toBe("Ship it");
  expect(document.activeElement).toBe(field());
});

test("a commit leaves the caret in the message field", async () => {
  const server = gitServer();
  await openChanges(server, { files: [file("a.ts")] });
  act(() => setCommitMessage("/repo", "Ship it"));
  const press = button("Commit 1 File");
  press.focus();
  await act(async () => press.click());
  await settle();

  expect(field().value).toBe("");
  expect(document.activeElement).toBe(field());
});

test("a partly staged file is under Staged and under Changes, and each row opens its own diff", async () => {
  const server = gitServer();
  const { opened } = await openChanges(server, {
    files: [file("a.ts", { index: "modified", worktree: "modified" }), file("b.ts")],
  });
  const rows = [...document.querySelectorAll('[role="listitem"]')].map((row) => row.textContent);

  expect(rows).toEqual(["Staged1Unstage All", "a.tsM", "Changes2Stage All", "a.tsM", "b.tsM"]);
  expect(button("Commit 1 Staged")).toBeDefined();

  const box = (name: string) => document.querySelector<HTMLElement>(`[aria-label="${name}"]`);
  expect(box("Unstage a.ts")?.getAttribute("aria-checked")).toBe("true");
  expect(box("Stage a.ts")?.getAttribute("aria-checked")).toBe("false");
  await act(async () => box("Stage a.ts")?.click());
  expect(server.calls.at(-1)).toEqual({
    method: "git.stage",
    params: { folder: "/repo", paths: ["a.ts"] },
  });
  await act(async () => box("Unstage a.ts")?.click());
  expect(server.calls.at(-1)).toEqual({
    method: "git.unstage",
    params: { folder: "/repo", paths: ["a.ts"] },
  });

  await act(async () => button("Open staged diff for a.ts").click());
  await act(async () => button("Open unstaged diff for a.ts").click());
  expect(opened.mock.calls).toEqual([
    ["a.ts", { scope: "staged", inSplit: false, preview: true }],
    ["a.ts", { scope: "unstaged", inSplit: false, preview: true }],
  ]);
});

test("a renamed file is unstaged and discarded under both its names", async () => {
  const server = gitServer();
  await openChanges(server, {
    files: [
      file("lib/new.ts", {
        status: "renamed",
        index: "renamed",
        worktree: undefined,
        from: "old.ts",
      }),
    ],
  });
  expect(document.querySelector("[data-change-key]")?.textContent).toContain(
    "new.tslib · was old.ts",
  );
  await act(async () =>
    document.querySelector<HTMLElement>('[aria-label="Unstage lib/new.ts"]')?.click(),
  );
  const both = { folder: "/repo", paths: ["lib/new.ts", "old.ts"] };
  expect(server.calls.at(-1)).toEqual({ method: "git.unstage", params: both });

  await act(async () => button("Discard changes in lib/new.ts").click());
  await act(async () => button("Revert Changes").click());
  await settle();
  expect(server.calls.at(-1)).toEqual({
    method: "git.discard",
    params: { ...both, staged: true },
  });
});

test("staging a renamed file doesn't name what is at its old path", async () => {
  const server = gitServer();
  await openChanges(server, {
    files: [
      file("new.ts", {
        status: "renamed",
        index: "renamed",
        worktree: "modified",
        from: "old.ts",
      }),
    ],
  });
  await act(async () =>
    document.querySelector<HTMLElement>('[aria-label="Stage new.ts"]')?.click(),
  );
  expect(server.calls.at(-1)).toEqual({
    method: "git.stage",
    params: { folder: "/repo", paths: ["new.ts"] },
  });
});

test("a repository inside the folder can't be discarded", async () => {
  await openChanges(gitServer(), {
    files: [file("nested/", { status: "untracked", worktree: "untracked" })],
  });

  expect(button("Discard changes in nested/").getAttribute("aria-disabled")).toBe("true");
});

test("a branch without an upstream can be pushed when there is a remote", async () => {
  const server = gitServer({
    "git.refs": () => ({ branches: [], remotes: ["origin"] }),
    "git.push": () => ({ outcome: "pushed" }),
  });
  await openChanges(server, {
    repository: { root: "/repo", head: "abc", branch: "topic" },
    files: [],
  });
  await act(async () => button("Push").click());

  expect(server.calls.at(-1)?.method).toBe("git.push");
});

test("a repository that can't be read says why, and is followed again", async () => {
  const server = gitServer();
  await openChanges(server, { files: [] });
  expect(document.body.textContent).toContain("Working tree is clean");

  vi.useFakeTimers();
  await act(async () => server.watches[0]?.fail(new Error("index file corrupt")));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(document.body.textContent).toContain("index file corrupt");
  expect(document.body.textContent).not.toContain("Working tree is clean");

  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(server.watches).toHaveLength(2);
  await act(async () =>
    server.watches[1]?.send({ repository: REPOSITORY, files: [file("later.ts")] }),
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(document.body.textContent).not.toContain("index file corrupt");
  expect(document.body.textContent).toContain("later.ts");
});

test("a diff in a subfolder of the repository is asked for by its path in the repository", async () => {
  const answer = {
    patches: [
      { path: "a.ts", patch: "old mode 1\n" },
      { path: "src/a.ts", patch: "" },
    ],
  };
  const server = gitServer({ "git.patches": () => answer });
  const feed = createWorkspaceFeed(server.connection, "/repo/src");
  unmounts.push(feed.start());
  await act(async () =>
    server.watches[0]?.send({ repository: REPOSITORY, files: [file("src/a.ts")] }),
  );
  await draw(
    <DiffDocumentView
      connection={server.connection}
      feed={feed}
      folder="/repo/src"
      path="a.ts"
      diffStyle="unified"
      settings={deviceSettings}
      onOpenFile={() => undefined}
    />,
  );

  expect(server.calls.find((call) => call.method === "git.patches")?.params).toEqual({
    folder: "/repo/src",
    old: "HEAD",
    new: "worktree",
    paths: ["src/a.ts"],
  });
  expect(document.body.textContent).toContain("The file is empty.");
});

test("a push that fails after its popover closed is told in a toast", async () => {
  const { toast } = await import("@nyte-ai/ui/toast");
  const told = vi.spyOn(toast, "add").mockReturnValue("");
  const pushing = Promise.withResolvers<unknown>();
  const server = gitServer({
    "git.refs": () => ({ branches: [], remotes: ["origin"] }),
    "git.push": () => pushing.promise,
  });
  await draw(
    <GitBranchMenu
      connection={server.connection}
      folder="/repo"
      repository={{ ...REPOSITORY, upstream: { name: "origin/topic", ahead: 1, behind: 0 } }}
    />,
  );
  await act(async () => button(/^topic/u).click());
  await settle();
  await act(async () => button("Push ↑1").click());
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await settle();
  await act(async () => pushing.resolve({ outcome: "rejected", detail: "fetch first" }));
  await settle();

  expect(told).toHaveBeenCalledWith({
    type: "error",
    title: "The push didn’t go through.",
    description: "fetch first",
  });
  told.mockRestore();
});

test("Cmd+A in the list selects all file rows and batches staging, while Cmd+A in the message field stays native", async () => {
  vi.stubGlobal("nyteShell", { ...getShellBridge(), platform: "darwin" });
  const server = gitServer();
  await openChanges(server, {
    files: [file("a.ts", { index: "modified", worktree: "modified" }), file("b.ts"), file("c.ts")],
  });

  const message = field();
  act(() => {
    message.focus();
  });
  const inField = new KeyboardEvent("keydown", {
    key: "a",
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    message.dispatchEvent(inField);
  });
  expect(inField.defaultPrevented).toBe(false);
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(0);

  const rowButton = button("Open unstaged diff for b.ts");
  act(() => {
    rowButton.focus();
  });
  const inList = new KeyboardEvent("keydown", {
    key: "a",
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    rowButton.dispatchEvent(inList);
  });
  expect(inList.defaultPrevented).toBe(true);
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(4);

  const stageB = document.querySelector<HTMLElement>('[aria-label="Stage b.ts"]');
  await act(async () => stageB?.click());
  expect(server.calls.at(-1)).toEqual({
    method: "git.stage",
    params: { folder: "/repo", paths: ["a.ts", "b.ts", "c.ts"] },
  });

  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => {
    rowButton.dispatchEvent(escape);
  });
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(0);
});

test("Cmd+Click and Shift+Click multi-select rows without opening diffs and batch discard", async () => {
  vi.stubGlobal("nyteShell", { ...getShellBridge(), platform: "darwin" });
  const server = gitServer();
  const { opened } = await openChanges(server, {
    files: [file("a.ts"), file("b.ts"), file("c.ts")],
  });

  await act(async () => button("Open unstaged diff for a.ts").click());
  expect(opened).toHaveBeenCalledTimes(1);

  await act(async () => {
    button("Open unstaged diff for c.ts").dispatchEvent(
      new MouseEvent("click", { shiftKey: true, bubbles: true, cancelable: true }),
    );
  });
  expect(opened).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(3);

  await act(async () => {
    button("Open unstaged diff for b.ts").dispatchEvent(
      new MouseEvent("click", { metaKey: true, bubbles: true, cancelable: true }),
    );
  });
  expect(opened).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(2);

  await act(async () => button("Discard changes in a.ts").click());
  await act(async () => button("Revert 2 Files").click());
  await settle();
  expect(server.calls.at(-1)).toEqual({
    method: "git.discard",
    params: { folder: "/repo", paths: ["a.ts", "c.ts"] },
  });
});

test("ArrowDown and Shift+ArrowDown step and extend row selection", async () => {
  const server = gitServer();
  await openChanges(server, {
    files: [file("a.ts"), file("b.ts"), file("c.ts")],
  });

  const first = button("Open unstaged diff for a.ts");
  await act(async () => first.click());
  act(() => {
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  expect(document.activeElement).toBe(button("Open unstaged diff for b.ts"));
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(1);

  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(button("Open unstaged diff for c.ts"));
  expect(document.querySelectorAll("[data-change-key][data-selected]")).toHaveLength(2);
});

test("Stage All and Unstage All on section headers act on the folder pathspec", async () => {
  const server = gitServer();
  await openChanges(server, {
    files: [file("a.ts", { index: "modified", worktree: "modified" }), file("b.ts")],
  });

  await act(async () => button("Stage All").click());
  expect(server.calls.at(-1)).toEqual({
    method: "git.stage",
    params: { folder: "/repo", paths: ["."] },
  });

  await act(async () => button("Unstage All").click());
  expect(server.calls.at(-1)).toEqual({
    method: "git.unstage",
    params: { folder: "/repo", paths: ["."] },
  });
});

test("an older server shows a visible notice for Commit and enables once the server updates", async () => {
  const server = gitServer({}, { supportsStage: false });
  await openChanges(server, { files: [file("a.ts")] });
  act(() => setCommitMessage("/repo", "progress"));

  expect(button("Commit 1 File").getAttribute("aria-disabled")).toBe("true");
  expect(document.body.textContent).toContain(
    "Committing everything needs a newer Nyte server. Stage the files to commit them.",
  );

  act(() => server.setSupportsStage(true));
  expect(button("Commit 1 File").getAttribute("aria-disabled")).toBeNull();
  expect(document.body.textContent).not.toContain(
    "Committing everything needs a newer Nyte server. Stage the files to commit them.",
  );
});

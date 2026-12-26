// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsRunView, WorkspaceChange } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { setCommitMessage, showGitResult } from "../shared/git-actions.ts";
import { ChangesPanel } from "./changes-panel.tsx";
import type { WorkbenchChangesScope } from "./model.ts";
import { WorkbenchWorkspaceContext } from "./workbench-workspace.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const REPOSITORY = {
  root: "/r",
  head: "abc1234",
  branch: "main",
  upstream: { name: "origin/main", ahead: 0, behind: 0 },
};

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.useRealTimers();
  setCommitMessage("/r", "");
  showGitResult("/r", undefined);
  document.body.innerHTML = "";
});

function gitServer(answers: Record<string, unknown> = {}) {
  const calls: { readonly method: string; readonly params: Record<string, unknown> }[] = [];
  const watches: PromiseWithResolvers<IteratorResult<WorkspaceChange>>[] = [];

  const connection = {
    state: { get: () => ({ kind: "open", server: {} }), subscribe: () => () => undefined },
    supports: () => true,
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });

      const answer = answers[method];

      if (typeof answer === "function") return answer(params);

      return (
        answer ?? { cursor: "1", files: [], patches: [], branches: [], remotes: [], commits: [] }
      );
    },
    watch: () => {
      const first = Promise.withResolvers<IteratorResult<WorkspaceChange>>();
      let sent = false;
      watches.push(first);

      return {
        [Symbol.asyncIterator]: () => ({
          next: () => {
            if (sent) return new Promise<never>(() => undefined);
            sent = true;

            return first.promise;
          },
        }),
      };
    },
  };

  return {
    calls,
    watches,
    send: (change: Partial<WorkspaceChange>) =>
      act(async () => {
        watches.at(-1)?.resolve({
          done: false,
          value: { cursor: "1", repository: REPOSITORY, files: [], ...change },
        });
        await settle();
      }),
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the git calls the Changes tab makes.
    connection: connection as unknown as Connection,
  };
}

async function open(
  connection: Connection,
  scope: WorkbenchChangesScope,
  runs?: readonly ChatsRunView[],
): Promise<(next: WorkbenchChangesScope) => Promise<void>> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  unmounts.push(() => act(() => root.unmount()));

  const show = (next: WorkbenchChangesScope): Promise<void> =>
    act(async () => {
      root.render(
        <TooltipProvider>
          <WorkbenchWorkspaceContext
            value={{
              kind: "ready",
              workspace: { path: "/r", name: "r" },
              isChatFolder: true,
              connection,
            }}
          >
            <ChangesPanel
              scope={next}
              selectedPath={undefined}
              revealPathRevision={0}
              scrollTop={0}
              fileTreeVisible={false}
              chat={runs === undefined ? undefined : "chat_1"}
              runs={runs}
              onScopeChange={() => undefined}
              onToggleFileTree={() => undefined}
              onScrollTop={() => undefined}
            />
          </WorkbenchWorkspaceContext>
        </TooltipProvider>,
      );
      await settle();
    });

  await show(scope);

  return show;
}

const message = (): HTMLTextAreaElement | null =>
  document.querySelector<HTMLTextAreaElement>('[aria-label="Commit message"]');

test("a repository that can't be read says why, and Try Again follows it again", async () => {
  const server = gitServer();
  await open(server.connection, { kind: "uncommitted" });
  await act(async () => {
    server.watches[0]?.reject(new Error("index file corrupt"));
    await settle();
  });

  expect(document.querySelector('[role="alert"]')?.textContent).toContain("index file corrupt");
  expect(document.body.textContent).not.toContain("0 files");

  await act(async () => {
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Try Again")
      ?.click();
    await settle();
  });
  expect(server.watches).toHaveLength(2);
  await server.send({});
  expect(document.body.textContent).toContain("Working tree is clean");
});

test("a commit message outlives a look at another scope", async () => {
  const server = gitServer();
  const show = await open(server.connection, { kind: "uncommitted" });
  await server.send({});
  act(() => setCommitMessage("/r", "Ship it"));
  expect(message()?.value).toBe("Ship it");

  await show({ kind: "branch", base: "origin/dev" });
  expect(message()).toBeNull();
  await show({ kind: "uncommitted" });
  expect(message()?.value).toBe("Ship it");
});

test("a staged file past the end of the list is the one committed", async () => {
  const server = gitServer();
  await open(server.connection, { kind: "uncommitted" });
  await server.send({
    files: [{ id: "1", path: "a.ts", status: "modified", worktree: "modified" }],
    more: 100,
    more_staged: 1,
  });
  act(() => setCommitMessage("/r", "Ship it"));
  await act(async () => {
    message()?.form?.requestSubmit();
    await settle();
  });

  expect(server.calls.find((call) => call.method === "git.commit")?.params).toEqual({
    folder: "/r",
    message: "Ship it",
  });
});

test("a merge in progress is named", async () => {
  const server = gitServer();
  await open(server.connection, { kind: "uncommitted" });
  await server.send({ repository: { ...REPOSITORY, operation: "merge" } });

  expect(document.body.textContent).toContain("Merge in progress.");
});

test("This Chat compares what the server says the whole chat changed", async () => {
  const run = (id: string, at: string, files: number): ChatsRunView => ({
    id,
    created_at: at,
    changes: {
      files: Array.from({ length: files }, () => ({ path: "b.ts", added: 1, removed: 0 })),
      added: files,
      removed: 0,
      before: `before ${id}`,
      after: `after ${id}`,
    },
  });
  const server = gitServer({
    "chats.changes": { runs: ["run_0", "run_1", "run_2"], before: "first", after: "last" },
  });
  await open(server.connection, { kind: "thread" }, [
    run("run_1", "2026-01-01", 1),
    run("run_2", "2026-01-02", 0),
  ]);
  await server.send({});

  expect(server.calls.find((call) => call.method === "chats.changes")?.params).toEqual({
    chat: "chat_1",
  });
  expect(server.calls.findLast((call) => call.method === "git.changes")?.params).toMatchObject({
    old: "first",
    new: "last",
  });
  expect(document.body.textContent).toContain("This chat made no file changes");
});

test("what Git goes without in an untrusted folder is said, with a button that trusts it", async () => {
  const server = gitServer();
  await open(server.connection, { kind: "uncommitted" });
  await server.send({ files: [] });
  expect(document.body.textContent).not.toContain("isn’t trusted");

  const other = gitServer();
  await open(other.connection, { kind: "uncommitted" });
  await other.send({
    repository: { ...REPOSITORY, withheld: ["filter git-crypt", "hook pre-commit"] },
  });
  expect(document.body.textContent).toContain(
    "This folder isn’t trusted, so Git runs without its filter git-crypt and hook pre-commit.",
  );

  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Trust Folder",
  );
  await act(async () => {
    button?.click();
    await settle();
  });
  expect(other.calls).toContainEqual({
    method: "workspace.trust",
    params: { folder: "/r", trusted: true },
  });
});

const button = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === name);

function untrustedServer() {
  let trusted = false;

  return gitServer({
    "git.check_commit": { folder: "/r", commit: ["hook pre-commit"], push: [], state: "s1" },
    "workspace.trust": () => {
      trusted = true;

      return {};
    },
    "git.commit": () => {
      if (!trusted) throw new ServerError("conflict", "Trust this folder first.");

      return { cursor: "2" };
    },
  });
}

test("Trust and Commit names what would run, trusts by its click alone and makes the commit", async () => {
  const server = untrustedServer();
  await open(server.connection, { kind: "uncommitted" });
  await server.send({
    files: [{ id: "1", path: "a.ts", status: "modified", worktree: "modified" }],
  });
  act(() => setCommitMessage("/r", "Ship it"));

  const methods = (): string[] =>
    server.calls
      .map((call) => call.method)
      .filter((method) => ["git.commit", "workspace.trust"].includes(method));

  const enter = async (metaKey: boolean): Promise<void> =>
    act(async () => {
      message()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", metaKey, bubbles: true, cancelable: true }),
      );
      await settle();
    });

  await enter(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Git would use the hook pre-commit here, which the repository sets up. Nyte leaves that off until /r is trusted.",
  );
  await enter(false);
  await enter(true);
  expect(methods()).toEqual(["git.commit", "git.commit"]);
  expect(document.activeElement?.textContent).not.toBe("Trust and Commit");

  await act(async () => {
    button("Trust and Commit")?.click();
    await settle();
  });
  expect(methods()).toEqual(["git.commit", "git.commit", "workspace.trust", "git.commit"]);
  expect(server.calls.findLast((call) => call.method === "git.commit")?.params).toEqual({
    folder: "/r",
    message: "Ship it",
    stage: ["."],
    expect: "s1",
  });
  expect(message()?.value).toBe("");
  expect(button("Trust and Commit")).toBeUndefined();
});

test("another message takes Trust and Commit away", async () => {
  const server = untrustedServer();
  await open(server.connection, { kind: "uncommitted" });
  await server.send({
    files: [{ id: "1", path: "a.ts", status: "modified", worktree: "modified" }],
  });
  act(() => setCommitMessage("/r", "Ship it"));
  await act(async () => {
    message()?.form?.requestSubmit();
    await settle();
  });
  expect(button("Trust and Commit")).toBeDefined();
  act(() => setCommitMessage("/r", "Ship it now"));
  expect(button("Trust and Commit")).toBeUndefined();
});

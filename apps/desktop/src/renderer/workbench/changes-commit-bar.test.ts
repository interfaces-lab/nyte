import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import {
  commitActionDisabledReason,
  commitTargetFor,
  runCommitAction,
} from "./changes-commit-bar.tsx";

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function fakeServer(answers: Record<string, (params: Record<string, unknown>) => unknown>) {
  const calls: Call[] = [];

  const call = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    calls.push({ method, params });
    const answer = answers[method];

    if (answer === undefined) return { cursor: "1" };

    return answer(params);
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the git calls the commit bar makes.
  return { calls, connection: { call } as unknown as Connection };
}

const settled = {
  onBranchCreated: () => undefined,
  onCommitted: () => undefined,
  options: {},
} as const;

describe("commit bar actions on the new git methods", () => {
  test("Commit and Push commits every change in one step and pushes once with a fresh id", async () => {
    const server = fakeServer({
      "git.push": (params) => ({
        id: params["id"],
        root: "/r",
        branch: "main",
        remote: "origin",
        ref: "refs/heads/main",
        new: "abc",
        outcome: "pushed",
      }),
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-push",
      message: "Ship it",
      files: { kind: "all" },
    });

    assert.equal(result.tone, "success");
    assert.equal(result.text.trim(), "Committed. Pushed.");
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.commit", "git.push"],
    );
    assert.deepEqual(server.calls[0]?.params, { folder: "/r", message: "Ship it", stage: ["."] });
    assert.match(String(server.calls[1]?.params["id"]), /^push_[0-9a-f-]{36}$/u);
  });

  test("committing what is staged commits without staging", async () => {
    const server = fakeServer({});

    await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit",
      message: "Staged only",
      files: { kind: "staged" },
    });

    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.commit"],
    );
  });

  test("what git refuses comes back with what git said", async () => {
    const server = fakeServer({
      "git.commit": () => {
        throw new ServerError("conflict", "nothing added to commit");
      },
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit",
      message: "Nothing",
      files: { kind: "staged" },
    });

    assert.deepEqual(result, {
      tone: "error",
      text: "The commit didn’t go through.",
      detail: "nothing added to commit",
    });
  });

  test("a push from a repository with no remote says to add one", async () => {
    const server = fakeServer({
      "git.push": () => {
        throw new ServerError("conflict", "fatal: No configured push destination.");
      },
      "git.refs": () => ({ branches: [], remotes: [] }),
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "push",
      message: "",
      files: { kind: "all" },
    });

    assert.equal(result.tone, "error");
    assert.equal(result.text, "This repository has no remote to push to.");
  });

  test("a failed push from a repository with no remote says to add one too", async () => {
    const server = fakeServer({
      "git.push": (params) => ({
        id: params["id"],
        root: "/r",
        branch: "main",
        remote: "origin",
        ref: "refs/heads/main",
        new: "abc",
        outcome: "failed",
        detail: "fatal: 'origin' does not appear to be a git repository",
      }),
      "git.refs": () => ({ branches: [], remotes: [] }),
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "push",
      message: "",
      files: { kind: "all" },
    });

    assert.equal(result.text, "This repository has no remote to push to.");
  });

  test("a rejected push reports the remote's answer", async () => {
    const server = fakeServer({
      "git.refs": () => ({ branches: [], remotes: ["origin"] }),
      "git.push": (params) => ({
        id: params["id"],
        root: "/r",
        branch: "main",
        remote: "origin",
        ref: "refs/heads/main",
        new: "abc",
        outcome: "rejected",
        detail: "! [rejected] main -> main (fetch first)",
      }),
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "push",
      message: "",
      files: { kind: "all" },
    });

    assert.deepEqual(result, {
      tone: "error",
      text: "The push didn’t go through.",
      detail: "! [rejected] main -> main (fetch first)",
    });
  });

  test("pull requests and pushing a detached HEAD are refused before anything runs", () => {
    const state = {
      scope: { kind: "uncommitted" },
      fileCount: 1,
      message: "x",
      branch: { kind: "detached", label: "abc1234" },
      github: { gh: "missing" },
      conflicted: [],
      pushesToDefault: undefined,
      stagesFirst: false,
    } as const;

    assert.equal(
      commitActionDisabledReason("commit-pull-request", state),
      "Install the GitHub CLI (gh) to open pull requests",
    );
    assert.equal(
      commitActionDisabledReason("pull-request", { ...state, github: { gh: "signed_out" } }),
      "Sign in to the GitHub CLI to open pull requests",
    );
    assert.equal(
      commitActionDisabledReason("pull-request", { ...state, github: { gh: "ready" } }),
      "This repository has no GitHub remote",
    );
    assert.equal(
      commitActionDisabledReason("commit-push", state),
      "HEAD is detached, so there is no branch",
    );
    assert.equal(commitActionDisabledReason("commit", state), undefined);
  });

  const onMain = {
    branch: "main",
    branches: [{ name: "main", commit: "1", upstream: "origin/main" }],
    remotes: ["origin"],
    default: "origin/main",
  };

  test("a pull request from the default branch is refused before the commit and the push", async () => {
    const server = fakeServer({ "git.refs": () => onMain });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "all" },
    });

    assert.equal(result.tone, "error");
    assert.match(result.text, /pushes to main, the default branch/u);
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.refs"],
    );
  });

  const ready = {
    scope: { kind: "uncommitted" },
    fileCount: 2,
    message: "x",
    branch: { kind: "attached", label: "main", upstream: "origin/main", ahead: 0, behind: 0 },
    github: {
      gh: "ready",
      repository: { owner: "a", name: "b", remote: "origin", url: "https://github.com/a/b" },
    },
    conflicted: [],
    pushesToDefault: undefined,
    stagesFirst: false,
  } as const;

  test("the pull request rows are off on the default branch, and committing to it is not", () => {
    const state = { ...ready, pushesToDefault: "This branch pushes to main." };

    assert.equal(commitActionDisabledReason("pull-request", state), "This branch pushes to main.");
    assert.equal(
      commitActionDisabledReason("commit-pull-request", state),
      "This branch pushes to main.",
    );
    assert.equal(commitActionDisabledReason("commit-push", state), undefined);
  });

  test("a conflicted file turns every commit off and is named", () => {
    const state = { ...ready, conflicted: ["src/a.ts", "src/b.ts"] };

    for (const action of ["commit", "commit-push", "branch-commit"] as const) {
      assert.equal(
        commitActionDisabledReason(action, state),
        "Resolve and stage src/a.ts and 1 more first",
      );
    }
    assert.equal(commitActionDisabledReason("push", state), undefined);
  });

  test("files staged by hand are the ones Uncommitted commits", () => {
    assert.deepEqual(commitTargetFor({ kind: "uncommitted" }, true), { kind: "staged" });
    assert.deepEqual(commitTargetFor({ kind: "uncommitted" }, false), { kind: "all" });
    assert.deepEqual(commitTargetFor({ kind: "staged" }, false), { kind: "staged" });
    assert.deepEqual(commitTargetFor({ kind: "unstaged" }, true), { kind: "all" });
  });

  test("Commit and Create Pull Request pushes, then opens one titled by the message", async () => {
    const server = fakeServer({
      "git.refs": () => ({
        branch: "topic",
        branches: [{ name: "topic", commit: "1" }],
        remotes: ["origin"],
        default: "origin/main",
      }),
      "git.push": (params) => ({
        id: params["id"],
        root: "/r",
        branch: "topic",
        remote: "origin",
        ref: "refs/heads/topic",
        new: "abc",
        outcome: "pushed",
      }),
      "github.create_pull_request": () => ({
        outcome: "created",
        number: 7,
        url: "https://github.com/acme/widgets/pull/7",
      }),
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "staged" },
    });

    assert.deepEqual(result, {
      tone: "success",
      text: "Committed. Pushed. Opened a pull request.",
      url: "https://github.com/acme/widgets/pull/7",
    });
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.refs", "git.commit", "git.push", "github.create_pull_request"],
    );
    assert.deepEqual(server.calls[3]?.params, { folder: "/r", title: "Close tabs" });
  });

  test("a pull request GitHub refuses says what gh said", async () => {
    const server = fakeServer({
      "git.refs": () => ({ branches: [], remotes: ["origin"] }),
      "git.push": (params) => ({ id: params["id"], outcome: "up_to_date" }),
      "github.create_pull_request": () => {
        throw new ServerError("conflict", "No commits between main and topic");
      },
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "pull-request",
      message: "",
      files: { kind: "all" },
    });

    assert.deepEqual(result, {
      tone: "error",
      text: "Nothing to push. Couldn’t open the pull request.",
      detail: "No commits between main and topic",
    });
    assert.deepEqual(server.calls.at(-1)?.params, { folder: "/r" });
  });
});

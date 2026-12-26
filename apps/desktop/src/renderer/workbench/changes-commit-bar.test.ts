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
  return { calls, connection: { call, supports: () => true } as unknown as Connection };
}

const settled = {
  onBranchCreated: () => undefined,
  onCommitted: () => undefined,
  options: {},
  branch: "topic",
  remote: "origin",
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
      pushBlocker: undefined,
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

  const onTopic = (upstream?: string) => ({
    branch: "topic",
    branches: [{ name: "topic", commit: "1", ...(upstream === undefined ? {} : { upstream }) }],
    remotes: ["origin", "upstream"],
    default: "origin/main",
  });

  test("a pull request from a branch that tracks another remote's main commits and pushes nothing", async () => {
    const server = fakeServer({ "git.refs": () => onTopic("upstream/main") });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "all" },
    });

    assert.match(result.detail ?? "", /topic tracks upstream\/main/u);
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.refs"],
    );
  });

  const fork = {
    branch: "main",
    branches: [{ name: "main", commit: "1", upstream: "fork/main" }],
    remotes: ["origin", "fork"],
    default: "origin/main",
  };

  const refuses = () => {
    throw new ServerError("conflict", "main is the default branch of fork.");
  };

  const fromMain = {
    ...settled,
    branch: "main",
    folder: "/r",
    action: "commit-pull-request",
    message: "Close tabs",
    files: { kind: "all" },
  } as const;

  test("a push only the server knows to refuse is refused before the commit", async () => {
    const server = fakeServer({ "git.refs": () => fork, "git.check_push": refuses });

    assert.deepEqual(await runCommitAction({ ...fromMain, connection: server.connection }), {
      tone: "error",
      text: "Nothing was committed or pushed.",
      detail: "main is the default branch of fork.",
    });
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.refs", "git.check_push", "git.check_commit"],
    );
  });

  test("a push refused after the commit says that the commit was made", async () => {
    const server = fakeServer({ "git.refs": () => fork, "git.push": refuses });

    assert.deepEqual(await runCommitAction({ ...fromMain, connection: server.connection }), {
      tone: "error",
      text: "Committed. Nothing was pushed.",
      detail: "main is the default branch of fork.",
    });
  });

  test("a branch switched while the commit runs isn't pushed", async () => {
    let switched = false;
    const server = fakeServer({
      "git.refs": () => (switched ? onMain : onTopic()),
      "git.commit": () => {
        switched = true;

        return { cursor: "1" };
      },
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "all" },
    });

    assert.deepEqual(result, {
      tone: "error",
      text: "Committed. Nothing was pushed.",
      detail: "topic is no longer checked out.",
    });
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.refs", "git.check_push", "git.commit", "git.refs"],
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
    pushBlocker: undefined,
    stagesFirst: false,
  } as const;

  test("the pull request rows are off on the default branch, and committing to it is not", () => {
    const state = { ...ready, pushBlocker: "This branch pushes to main." };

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
      [
        "git.refs",
        "git.check_push",
        "git.commit",
        "git.refs",
        "git.push",
        "github.create_pull_request",
      ],
    );
    assert.equal(server.calls[4]?.params["pull_request"], "topic");
    assert.deepEqual(server.calls[5]?.params, {
      folder: "/r",
      branch: "topic",
      title: "Close tabs",
    });
  });

  const untrusted = {
    "git.check_commit": () => ({
      folder: "/r",
      commit: ["hook pre-commit"],
      push: ["hook pre-push"],
      state: "s1",
    }),
  };

  const waits = () => {
    throw new ServerError("conflict", "Trust this folder first.");
  };

  test("a commit that waits for trust says what would run, and trusts nothing", async () => {
    const server = fakeServer({ ...untrusted, "git.commit": waits });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-push",
      message: "Close tabs",
      files: { kind: "all" },
    });

    assert.deepEqual(result, {
      tone: "error",
      text: "The commit didn’t go through.",
      detail:
        "Git would use the hook pre-commit and the hook pre-push here, which the repository sets up. Nyte leaves that off until /r is trusted.",
      trust: { folder: "/r", runs: ["hook pre-commit", "hook pre-push"], state: "s1" },
    });
    assert.deepEqual(
      server.calls.map((call) => call.method),
      ["git.commit", "git.check_commit"],
    );
    assert.deepEqual(server.calls[1]?.params, { folder: "/r", stage: ["."], push: true });
  });

  test("a pull request's check that waits for trust offers it before the commit", async () => {
    const server = fakeServer({
      ...untrusted,
      "git.refs": () => onTopic(),
      "git.check_push": waits,
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "all" },
    });

    assert.equal(result.text, "Nothing was committed or pushed.");
    assert.equal(result.trust?.folder, "/r");

    const onDefault = fakeServer({ ...untrusted, "git.refs": () => onMain });

    const refused = await runCommitAction({
      ...settled,
      branch: "main",
      connection: onDefault.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "all" },
    });

    assert.equal(refused.trust, undefined);
    assert.deepEqual(
      onDefault.calls.map((call) => call.method),
      ["git.refs"],
    );
  });

  test("a trusted commit goes on with the same files, message and pull request", async () => {
    const server = fakeServer({
      ...untrusted,
      "git.refs": () => onTopic(),
      "git.push": (params) => ({ id: params["id"], outcome: "pushed" }),
      "github.create_pull_request": () => ({ outcome: "created", number: 7, url: "u" }),
    });

    const result = await runCommitAction({
      ...settled,
      connection: server.connection,
      folder: "/r",
      action: "commit-pull-request",
      message: "Close tabs",
      files: { kind: "all" },
      trust: { folder: "/r", runs: ["hook pre-commit", "hook pre-push"], state: "s1" },
    });

    assert.equal(result.tone, "success");
    assert.deepEqual(
      server.calls.map((call) => call.method),
      [
        "git.check_commit",
        "workspace.trust",
        "git.check_commit",
        "git.refs",
        "git.check_push",
        "git.commit",
        "git.refs",
        "git.push",
        "github.create_pull_request",
      ],
    );
    assert.deepEqual(server.calls[5]?.params, {
      folder: "/r",
      message: "Close tabs",
      stage: ["."],
      expect: "s1",
    });
  });

  test("a pull request GitHub refuses says what gh said", async () => {
    const server = fakeServer({
      "git.refs": () => ({
        branch: "topic",
        branches: [{ name: "topic", commit: "1" }],
        remotes: ["origin"],
        default: "origin/main",
      }),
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
    assert.deepEqual(server.calls.at(-1)?.params, { folder: "/r", branch: "topic" });
  });
});

import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { commitActionDisabledReason, runCommitAction } from "./changes-commit-bar.tsx";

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
  test("Commit and Push stages every change, commits it and pushes once with a fresh id", async () => {
    const server = fakeServer({
      "git.status": () => ({
        cursor: "1",
        files: [
          { id: "1", path: "a.ts", status: "modified" },
          { id: "2", path: "new.ts", status: "renamed", from: "old.ts" },
        ],
      }),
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
      ["git.status", "git.stage", "git.commit", "git.push"],
    );
    assert.deepEqual(server.calls[1]?.params, {
      folder: "/r",
      paths: ["a.ts", "new.ts", "old.ts"],
    });
    assert.deepEqual(server.calls[2]?.params, { folder: "/r", message: "Ship it" });
    assert.match(String(server.calls[3]?.params["id"]), /^push_[0-9a-f-]{36}$/u);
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
    } as const;

    assert.equal(
      commitActionDisabledReason("commit-pull-request", state),
      "Pull requests need GitHub on the server",
    );
    assert.equal(
      commitActionDisabledReason("commit-push", state),
      "HEAD is detached, so there is no branch",
    );
    assert.equal(commitActionDisabledReason("commit", state), undefined);
  });
});

import { expect, test } from "vitest";
import type { Connection } from "../../src/connect/index.ts";
import { ServerError } from "../../src/server/client.ts";
import {
  commitChanges,
  openPullRequest,
  pullRequestPushBlocker,
  pushForPullRequest,
} from "../../src/view/pull-request.ts";

function answering(answers: Record<string, (params: unknown) => unknown>) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];

  const call = async (method: string, params: unknown): Promise<unknown> => {
    calls.push({ method, params });

    return answers[method]?.(params) ?? { cursor: "1" };
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the git calls a commit makes.
  return { calls, connection: { call } as unknown as Pick<Connection, "call"> };
}

test("a commit whose answer was lost says what the latest commit is", async () => {
  const lost = (): never => {
    throw new ServerError("unknown", "The connection dropped before the server answered.");
  };

  const found = answering({
    "git.commit": lost,
    "git.log": () => ({ commits: [{ id: "0123456789", subject: "Ship it" }], more: false }),
  });

  expect(await commitChanges(found.connection, "/r", "Ship it", ["."])).toEqual({
    tone: "error",
    text: "The connection dropped before the server answered the commit.",
    detail: "The latest commit is now 0123456, “Ship it”.",
  });
  expect(found.calls[0]?.params).toEqual({ folder: "/r", message: "Ship it", stage: ["."] });

  const unread = answering({ "git.commit": lost, "git.log": lost });
  const result = await commitChanges(unread.connection, "/r", "Ship it");

  expect(result.text).not.toContain("didn’t go through");
  expect(result.detail).toBeUndefined();
});

const refs = (
  branch: string,
  upstream: string | undefined,
  base: string | undefined,
  remotes = ["origin", "upstream", "fork"],
) => ({
  branch,
  branches: [
    { name: branch, commit: "1", ...(upstream === undefined ? {} : { upstream }) },
    { name: "local/base", commit: "1" },
  ],
  remotes,
  ...(base === undefined ? {} : { default: base }),
});

test.each([
  ["the default branch", "main", "origin/main", "origin/main"],
  ["the default branch without an upstream", "main", undefined, "origin/main"],
  ["a default branch with a slash", "release/1", "origin/release/1", "origin/release/1"],
  ["a branch made from the default one", "topic", "origin/main", "origin/main"],
  ["a branch made from another remote's main", "topic", "upstream/main", "origin/main"],
  ["a branch made from another branch", "topic", "origin/topic1", "origin/main"],
  ["a branch that tracks something unknown", "topic", "gone/topic", "origin/main"],
  ["no known default", "topic", "origin/topic", undefined],
  ["a local main as the guess", "topic", "origin/topic", "main"],
])("a pull request is refused: %s", (_, branch, upstream, base) => {
  expect(pullRequestPushBlocker(refs(branch, upstream, base), "origin")).toBeDefined();
});

test("a fork's main can't be pushed over the main it goes into", () => {
  expect(
    pullRequestPushBlocker(refs("main", "upstream/main", "origin/main"), "upstream"),
  ).toContain("the default branch");
});

test.each([
  ["a first push", "topic", undefined],
  ["its own branch", "topic", "origin/topic"],
  ["its own branch on another remote", "topic", "fork/topic"],
  ["a fork's main", "main", "fork/main"],
  ["a branch made from a local one", "topic", "local/base"],
])("a pull request can push: %s", (_, branch, upstream) => {
  expect(pullRequestPushBlocker(refs(branch, upstream, "origin/main"), "origin")).toBeUndefined();
});

test("a remote whose name has a slash is told from its branch", () => {
  const remotes = ["team", "team/a"];

  expect(
    pullRequestPushBlocker(refs("topic", "team/a/topic", "team/a/main", remotes), "team/a"),
  ).toBeUndefined();
  expect(
    pullRequestPushBlocker(refs("main", "team/a/main", "team/a/main", remotes), "team/a"),
  ).toBeDefined();
});

test("a pull request's push names the branch it is for, when the server takes it", async () => {
  const on = { folder: "/r", branch: "topic", remote: "origin", id: "push_1" } as const;
  const server = (branch: string, takes: boolean) => {
    const { calls, connection } = answering({
      "git.refs": () => refs(branch, undefined, "origin/main"),
      "git.push": () => ({ outcome: "pushed" }),
    });

    return { calls, connection: { ...connection, supports: () => takes } };
  };

  const current = server("topic", true);

  expect((await pushForPullRequest(current.connection, on)).tone).toBe("success");
  expect(current.calls.at(-1)).toEqual({
    method: "git.push",
    params: { folder: "/r", id: "push_1", pull_request: "topic" },
  });

  const older = server("topic", false);

  expect((await pushForPullRequest(older.connection, on)).tone).toBe("success");
  expect(older.calls.at(-1)?.params).toEqual({ folder: "/r", id: "push_1" });

  const switched = server("other", false);

  expect(await pushForPullRequest(switched.connection, on)).toEqual({
    tone: "error",
    text: "Nothing was pushed.",
    detail: "topic is no longer checked out.",
  });
  expect(switched.calls.map((call) => call.method)).toEqual(["git.refs"]);
});

test("a pull request names the branch it is for, when the server takes it", async () => {
  const { calls, connection } = answering({
    "github.create_pull_request": () => ({ outcome: "created", number: 7, url: "u" }),
  });
  const on = { folder: "/r", branch: "topic", title: "Close tabs" };

  await openPullRequest({ ...connection, supports: () => true }, on);
  await openPullRequest({ ...connection, supports: () => false }, on);

  expect(calls.map((call) => call.params)).toEqual([on, { folder: "/r", title: "Close tabs" }]);
});

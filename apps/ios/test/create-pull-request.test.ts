import { expect, it } from "vitest";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { Result } from "@nyte-ai/sdk/server";
import { createPullRequest } from "../src/changes/create-pull-request.ts";

function refs(
  branch: string,
  upstream: string | undefined,
  base: string | undefined,
): Result<"git.refs"> {
  return {
    branch,
    branches: [{ name: branch, commit: "1", ...(upstream === undefined ? {} : { upstream }) }],
    remotes: ["origin", "upstream", "fork"],
    ...(base === undefined ? {} : { default: base }),
  };
}

async function create(answer: () => Result<"git.refs">, remote = "origin", branch = "topic") {
  const calls: string[] = [];
  let opened: unknown;

  const call = async (method: string, params: unknown): Promise<unknown> => {
    calls.push(method);

    if (method === "github.create_pull_request") opened = params;

    if (method === "git.refs") return answer();

    return method === "git.push" ? { outcome: "pushed" } : { outcome: "created", url: "u" };
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls a pull request makes.
  const connection = { call, supports: () => true } as unknown as Pick<
    Connection,
    "call" | "supports"
  >;
  const push = "push_1";
  const result = await createPullRequest(connection, {
    folder: "/r",
    branch,
    remote,
    draft: false,
    push,
  });

  return { calls, result, opened };
}

it.each([
  ["on the default branch", refs("main", "origin/main", "origin/main"), "origin"],
  ["on a default branch without an upstream", refs("main", undefined, "origin/main"), "origin"],
  ["on a topic branch that tracks it", refs("topic", "origin/main", "origin/main"), "origin"],
  ["when no default branch is known", refs("trunk", "origin/trunk", undefined), "origin"],
  ["when a local main is the guess", refs("develop", "origin/develop", "main"), "origin"],
  [
    "on the default of the repository a fork is from",
    refs("main", "upstream/main", "origin/main"),
    "upstream",
  ],
  ["to another remote's main", refs("topic", "upstream/main", "origin/main"), "origin"],
  ["to the branch it was made from", refs("topic", "origin/topic1", "origin/main"), "origin"],
])("pushes nothing %s", async (_, answer, remote) => {
  const { calls, result } = await create(() => answer, remote, answer.branch);

  expect(calls).toEqual(["git.refs"]);
  expect(result).toMatchObject({ tone: "error", text: "Nothing was pushed." });
});

it("pushes nothing once another branch is checked out than the one confirmed", async () => {
  const { calls, result } = await create(() => refs("other", undefined, "origin/main"));

  expect(calls).toEqual(["git.refs"]);
  expect(result.detail).toBe("topic is no longer checked out.");
});

it("pushes nothing when the branch can't be checked", async () => {
  const { calls, result } = await create(() => {
    throw new Error("Not a repository.");
  });

  expect(calls).toEqual(["git.refs"]);
  expect(result.detail).toBe("Not a repository.");
});

it.each([
  [refs("topic", undefined, "origin/main"), "origin"],
  [refs("topic", "origin/topic", "origin/main"), "upstream"],
  [refs("main", "fork/main", "origin/main"), "origin"],
])("pushes a topic branch, then opens its pull request", async (answer, remote) => {
  const { calls, result, opened } = await create(() => answer, remote, answer.branch);

  expect(calls).toEqual(["git.refs", "git.push", "github.create_pull_request"]);
  expect(result.tone).toBe("success");
  expect(opened).toEqual({ folder: "/r", branch: answer.branch });
});

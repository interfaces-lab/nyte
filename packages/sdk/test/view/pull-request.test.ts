import { expect, test } from "vitest";
import type { Connection } from "../../src/connect/index.ts";
import { ServerError } from "../../src/server/client.ts";
import { commitChanges, defaultBranchBlocker } from "../../src/view/pull-request.ts";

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

test("a branch that pushes to the default one can't have a pull request", () => {
  const blocked = (branch: string, upstream: string | undefined, base: string | undefined) =>
    defaultBranchBlocker({
      branch,
      branches: [{ name: branch, commit: "1", ...(upstream === undefined ? {} : { upstream }) }],
      remotes: ["origin"],
      ...(base === undefined ? {} : { default: base }),
    }) !== undefined;

  expect(blocked("main", "origin/main", "origin/main")).toBe(true);
  expect(blocked("main", undefined, "origin/main")).toBe(true);
  expect(blocked("main", undefined, "main")).toBe(true);
  expect(blocked("topic", "origin/main", "origin/main")).toBe(true);
  expect(blocked("topic", "origin/main", "main")).toBe(true);
  expect(blocked("topic", undefined, "origin/main")).toBe(false);
  expect(blocked("topic", "origin/topic", "main")).toBe(false);
  expect(blocked("main", "fork/main", "origin/main")).toBe(false);
  expect(blocked("release/1", "origin/release/1", "origin/release/1")).toBe(true);
  expect(blocked("topic", undefined, undefined)).toBe(false);
});

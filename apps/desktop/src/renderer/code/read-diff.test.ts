// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { readDiff } from "./diff-document.tsx";

const change = (changes: Partial<WorkspaceChanged>): WorkspaceChanged => ({
  id: "1",
  path: "a.ts",
  status: "modified",
  added: 0,
  removed: 0,
  ...changes,
});

function answering(change: WorkspaceChanged | undefined, sides: unknown = {}) {
  const calls: unknown[] = [];

  const connection = {
    call: async (method: string, params: unknown) => {
      calls.push(params);

      return method === "git.file" ? sides : { patches: change === undefined ? [] : [change] };
    },
  };

  return {
    calls,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the two reads a diff makes.
    connection: connection as unknown as Pick<Connection, "call">,
  };
}

const read = (change: WorkspaceChanged | undefined, sides?: unknown, path = "a.ts") =>
  readDiff(answering(change, sides).connection, {
    folder: "/r",
    path,
    old: "HEAD",
    new: "worktree",
  });

test("a diff without lines says why", async () => {
  expect(await read(undefined)).toEqual({ kind: "unchanged" });
  expect(
    await read(change({ patch: "diff --git a/a.ts b/a.ts\nold mode 100644\nnew mode 100755\n" })),
  ).toEqual({ kind: "notice", text: "Only the file’s permissions changed." });
  expect(
    await read(
      change({
        status: "added",
        patch: "diff --git a/a.ts b/a.ts\nnew file mode 100644\nindex 0000000..e69de29\n",
      }),
    ),
  ).toEqual({ kind: "notice", text: "The file is empty." });
  expect(await read(undefined, undefined, "nested/")).toEqual({
    kind: "notice",
    text: "This folder is a Git repository of its own.",
  });
});

test("a diff the server or a conflict cuts short isn't shown as whole", async () => {
  const large = { kind: "notice", text: "This diff is larger than 4 MB, so it isn’t shown." };

  expect(await read(change({ limit: 4 << 20 }))).toEqual(large);
  expect(
    await read(change({ status: "conflicted" }), { new: { text: "x", truncated: true } }),
  ).toEqual(large);
  expect(
    await read(change({ status: "conflicted" }), { old: { text: "a\n" }, new: { text: "b\n" } }),
  ).toMatchObject({ kind: "ready", id: "1" });
});

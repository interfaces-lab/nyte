import { expect, test } from "vitest";
import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { changesHref, changesScope } from "../src/changes/changes-scope.ts";
import { agentFiles } from "../src/changes/diff-lines.ts";

const TURN = { old: "tree1", new: "tree2" };

test("an edit that kept its blobs opens that edit's diff", () => {
  const href = changesHref({
    chat: "chat_1",
    path: "/repo/a.ts",
    comparison: TURN,
    edit: { status: "modified", old: "blob1", new: "blob2" },
  });

  expect(href.params).toEqual({
    id: "chat_1",
    path: "/repo/a.ts",
    oldBlob: "blob1",
    newBlob: "blob2",
  });
  expect(changesScope(href.params)).toEqual({
    kind: "edit",
    path: "/repo/a.ts",
    old: "blob1",
    new: "blob2",
  });
});

test("an edit missing a side it needs opens its turn, and a turn without snapshots the chat", () => {
  const lost = changesHref({
    chat: "chat_1",
    path: "a.ts",
    comparison: TURN,
    edit: { status: "modified", new: "blob2" },
  });

  expect(changesScope(lost.params)).toEqual({ kind: "turn", comparison: TURN });
  expect(changesScope(changesHref({ chat: "chat_1", path: "a.ts" }).params)).toEqual({
    kind: "chat",
  });
});

test("a new file's edit needs only its new blob", () => {
  const made = changesHref({ chat: "c", path: "n.ts", edit: { status: "added", new: "blob" } });

  expect(changesScope(made.params)).toEqual({
    kind: "edit",
    path: "n.ts",
    old: undefined,
    new: "blob",
  });
});

test("a file edited in several runs lists once per run, numbered", () => {
  const entry = (path: string, patch: string): WorkspaceChanged => ({
    path,
    status: "modified",
    id: patch,
    added: 1,
    removed: 0,
    patch,
  });
  const patch = "@@ -1 +1,2 @@\n a\n+b\n";
  const files = agentFiles([[entry("a.ts", patch), entry("b.ts", patch)], [entry("a.ts", patch)]]);

  expect(files.map((file) => [file.path, file.detail, file.lineCount])).toEqual([
    ["a.ts", "Edit 1 of 2", 3],
    ["a.ts", "Edit 2 of 2", 3],
    ["b.ts", undefined, 3],
  ]);
  expect(new Set(files.map((file) => file.key)).size).toBe(3);
});

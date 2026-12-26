import { expect, it } from "vitest";
import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { missingReads, withMissing } from "../src/changes/changes-view.ts";
import type { ChangesView } from "../src/changes/changes-view.ts";
import { agentFiles } from "../src/changes/diff-lines.ts";

const CHANGED: WorkspaceChanged = {
  path: "a.ts",
  status: "modified",
  id: "1",
  added: 1,
  removed: 0,
  patch: "@@ -0,0 +1 @@\n+one\n",
};

const FILES: ChangesView = {
  kind: "files",
  groups: [{ title: undefined, files: agentFiles([{ run: "run_1", entries: [CHANGED] }]) }],
  updated: undefined,
  refresh: () => Promise.resolve(),
};

it("says beside the files it has that a subagent's runs are loading or didn't load", () => {
  const retried: string[] = [];
  const read = (name: string, kind: "read" | "pending" | "failed") => ({
    isPending: kind === "pending",
    isError: kind === "failed",
    error: kind === "failed" ? new Error(`${name} is locked.`) : null,
    refetch: () => Promise.resolve(retried.push(name)),
  });

  expect(withMissing(FILES, missingReads([read("a", "read")]))).toBe(FILES);
  expect(withMissing(FILES, missingReads([read("a", "read"), read("b", "pending")]))).toEqual({
    ...FILES,
    missing: { kind: "loading" },
  });

  const missing = missingReads([read("a", "failed"), read("b", "pending"), read("c", "failed")]);
  expect(withMissing(FILES, missing)).toMatchObject({
    kind: "files",
    missing: { kind: "failed", message: "a is locked." },
  });
  expect(withMissing({ kind: "empty", description: "" }, missing)).toBe(missing);

  if (missing?.kind === "failed") missing.retry?.();
  expect(retried).toEqual(["a", "c"]);
});

it("keeps each file's key when an earlier run arrives", () => {
  const keys = (...runs: string[]) =>
    agentFiles(runs.map((run) => ({ run, entries: [CHANGED] }))).map((file) => file.key);
  const [first, second] = keys("run_1", "run_2");

  expect(keys("run_1", "run_below", "run_2")).toEqual([first, expect.any(String), second]);
  expect(new Set(keys("run_1", "run_below", "run_2")).size).toBe(3);
});

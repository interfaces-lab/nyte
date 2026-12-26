import { expect, it } from "vitest";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceChange, WorkspaceFile } from "@nyte-ai/sdk/server";
import { loadAllChanges, loadChatFiles } from "../src/changes/worktree-changes.ts";

const call = async (_method: string, params: { readonly paths?: readonly string[] }) => ({
  patches: (params.paths ?? []).map((path) => ({
    path,
    status: "modified",
    id: "1",
    added: 1,
    removed: 0,
    patch: "",
  })),
});
// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for git.patches.
const connection = { call } as unknown as Connection;

function snapshot(...files: WorkspaceFile[]): WorkspaceChange {
  return { cursor: "1", repository: { root: "/r", head: "1" }, files };
}

it("unstages a conflicted file before it goes back to the last commit", async () => {
  const clash = snapshot({
    id: "1",
    path: "f.txt",
    status: "conflicted",
    conflict: "both_modified",
  });
  const target = { path: "f.txt", staged: true, conflicted: true };
  const mac = await loadChatFiles({ connection, folder: "/r", snapshot: clash, paths: ["f.txt"] });
  const all = await loadAllChanges({ connection, folder: "/r", snapshot: clash });

  expect(mac[0]?.files[0]?.revert).toMatchObject(target);
  expect(all.map((group) => group.title)).toEqual(["Unstaged"]);
  expect(all[0]?.files[0]?.revert).toMatchObject(target);
});

it("keeps the staged version of a file reverted under Unstaged", async () => {
  const both = snapshot({
    id: "1",
    path: "f.txt",
    status: "modified",
    index: "modified",
    worktree: "modified",
  });
  const groups = await loadAllChanges({ connection, folder: "/r", snapshot: both });

  expect(groups.map((group) => [group.title, group.files[0]?.revert?.staged])).toEqual([
    ["Staged", true],
    ["Unstaged", false],
  ]);
});

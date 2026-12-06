import { chmodSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { preloadFileTree } from "@nyte-ai/ui/trees";
import { fileDiff, patchDiffs, treeStatus } from "../src/diff/git-pierre.ts";
import { makeRepo, SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestRepo, TestServer } from "@nyte-ai/sdk/server/testing";

const FILES = [
  { path: "edit.txt", status: "modified", change: "modified", diffs: ["change"] },
  {
    path: "pure-to.txt",
    from: "pure-from.txt",
    status: "renamed",
    change: "renamed",
    diffs: ["rename-pure"],
  },
  {
    path: "moved-to.txt",
    from: "moved-from.txt",
    status: "renamed",
    change: "renamed",
    diffs: ["rename-changed"],
  },
  { path: "mode.sh", status: "modified", change: "modified", diffs: ["change"] },
  { path: "image.bin", status: "modified", change: "modified", diffs: ["change"] },
  { path: "no-newline.txt", status: "modified", change: "modified", diffs: ["change"] },
  { path: "crlf.txt", status: "modified", change: "modified", diffs: ["change"] },
  { path: "empty.txt", status: "added", change: "added", diffs: ["new"] },
  { path: "sp ace.txt", status: "modified", change: "modified", diffs: ["change"] },
  { path: "dir/ünï 文.txt", status: "modified", change: "modified", diffs: ["change"] },
  { path: 'ta\tb "q".txt', status: "modified", change: "modified", diffs: ["change"] },
  { path: "untracked.txt", status: "untracked", change: "added", diffs: ["new"] },
  { path: "type.txt", status: "modified", change: "type_changed", diffs: ["deleted", "new"] },
  { path: "conflict.txt", status: "conflicted", change: "conflicted", diffs: [] },
  { path: "mod", status: "modified", change: "modified", diffs: ["change"] },
  { path: "gone.txt", status: "deleted", change: "deleted", diffs: ["deleted"] },
] as const;

const HEAD_TO_WORKTREE = { old: "HEAD", new: "worktree" };

let running: TestServer;
let repo: TestRepo;

function awkwardRepo(): TestRepo {
  const submodule = makeRepo();
  submodule.write("inner.txt", "one\n");
  submodule.git("add", "-A");
  submodule.git("commit", "-qm", "inner");

  const made = makeRepo();
  made.write("edit.txt", "one\ntwo\nthree\n");
  made.write("pure-from.txt", "a file that only moves\n");
  made.write("moved-from.txt", "first\nsecond\nthird\nfourth\nfifth\n");
  made.write("mode.sh", "#!/bin/sh\n");
  made.write("image.bin", new Uint8Array([0, 1, 2, 3]));
  made.write("no-newline.txt", "kept\nlast");
  made.write("crlf.txt", "one\r\ntwo\r\n");
  made.write("sp ace.txt", "x\n");
  made.write("dir/ünï 文.txt", "u\n");
  made.write('ta\tb "q".txt', "t\n");
  made.write("type.txt", "a file that becomes a link\n");
  made.write("conflict.txt", "a\nb\nc\n");
  made.write("gone.txt", "going\n");
  made.git("add", "-A");
  made.git("commit", "-qm", "base");
  made.git("-c", "protocol.file.allow=always", "submodule", "-q", "add", submodule.dir, "mod");
  made.git("commit", "-qm", "submodule");

  made.git("checkout", "-qb", "theirs");
  made.write("conflict.txt", "a\ntheirs\nc\n");
  made.git("commit", "-qam", "theirs");
  made.git("checkout", "-q", "main");
  made.write("conflict.txt", "a\nours\nc\n");
  made.git("commit", "-qam", "ours");
  expect(() => made.git("merge", "theirs")).toThrow();

  made.write("edit.txt", "one\n2\nthree\nfour\n");
  made.git("mv", "pure-from.txt", "pure-to.txt");
  made.git("mv", "moved-from.txt", "moved-to.txt");
  made.write("moved-to.txt", "first\nsecond\n3\nfourth\nfifth\n");
  chmodSync(join(made.dir, "mode.sh"), 0o755);
  made.write("image.bin", new Uint8Array([0, 9, 9, 9]));
  made.write("no-newline.txt", "kept\nchanged");
  made.write("crlf.txt", "one\r\n2\r\nthree\r\n");
  made.write("empty.txt", "");
  made.git("add", "empty.txt");
  made.write("sp ace.txt", "x\ny\n");
  made.write("dir/ünï 文.txt", "u2\n");
  made.write('ta\tb "q".txt', "t2\n");
  made.write("untracked.txt", "new\n");
  rmSync(join(made.dir, "type.txt"));
  symlinkSync("edit.txt", join(made.dir, "type.txt"));
  rmSync(join(made.dir, "gone.txt"));
  made.git("-C", "mod", "commit", "-qam", "inner two", "--allow-empty");

  return made;
}

function lines(text: string): readonly string[] {
  return text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
}

beforeAll(async () => {
  running = await startServer();
  repo = awkwardRepo();
}, SERVER_START_MS);

afterAll(() => running.stop());

describe("git.* answers through Pierre", () => {
  it("lists every awkward file with its status", async () => {
    const [status, { files: changes }] = await Promise.all([
      running.server.call("git.status", { folder: repo.dir }),
      running.server.call("git.changes", { folder: repo.dir, ...HEAD_TO_WORKTREE }),
    ]);

    const byPath = (a: { readonly path: string }, b: { readonly path: string }): number =>
      a.path < b.path ? -1 : 1;

    expect(status.files.map(({ path, status, from }) => ({ path, status, from }))).toEqual(
      FILES.map((file) => ({
        path: file.path,
        status: file.status,
        from: "from" in file ? file.from : undefined,
      })).sort(byPath),
    );
    expect(changes.map(({ path, status, from }) => ({ path, status, from }))).toEqual(
      FILES.map((file) => ({
        path: file.path,
        status: file.change,
        from: "from" in file ? file.from : undefined,
      })).sort(byPath),
    );
  });

  it.each(FILES)("parses the patch of $path", async (file) => {
    const comparison = { folder: repo.dir, ...HEAD_TO_WORKTREE };
    const { patches } = await running.server.call("git.patches", {
      ...comparison,
      paths: [file.path],
    });

    const [change] = patches;

    if (change === undefined) throw new Error(`git.patches left out ${file.path}`);
    const diffs = patchDiffs(change, "test");

    expect(diffs.map((diff) => diff.type)).toEqual(file.diffs);

    for (const diff of diffs) {
      expect(diff.name).toBe(file.path);
      expect(diff.prevName).toBe("from" in file ? file.from : undefined);
    }

    const hunks = diffs.flatMap((diff) => diff.hunks);

    expect({
      added: hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0),
      removed: hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0),
    }).toEqual({ added: change.added, removed: change.removed });

    const sides = await running.server.call("git.file", { ...comparison, path: file.path });
    const after = diffs.at(-1);

    if (after !== undefined && after.type !== "deleted" && sides.new?.text !== undefined) {
      const disk = lines(sides.new.text);

      for (const hunk of after.hunks) {
        expect(
          after.additionLines.slice(
            hunk.additionLineIndex,
            hunk.additionLineIndex + hunk.additionCount,
          ),
        ).toEqual(disk.slice(hunk.additionStart - 1, hunk.additionStart - 1 + hunk.additionCount));
      }
    }

    const full = fileDiff(change, sides, "test");

    expect(full.additionLines.join("")).toBe(sides.new?.text ?? "");
    expect(full.deletionLines.join("")).toBe(sides.old?.text ?? "");
  });

  it("reads a conflicted file with its markers, which is what Pierre draws a conflict from", async () => {
    const sides = await running.server.call("git.file", {
      folder: repo.dir,
      old: "index",
      new: "worktree",
      path: "conflict.txt",
    });

    expect(sides.new?.text).toBe("a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> theirs\nc\n");
  });

  it("never sends a patch Pierre can't parse, whatever is compared", async () => {
    for (const comparison of [
      { old: "index", new: "worktree" },
      { old: "HEAD", new: "index" },
      { old: "HEAD~1", new: "HEAD" },
    ]) {
      const { files: changes } = await running.server.call("git.changes", {
        folder: repo.dir,
        ...comparison,
      });

      const { patches } = await running.server.call("git.patches", {
        folder: repo.dir,
        ...comparison,
        paths: changes.map((change) => change.path),
      });

      expect(patches.map((change) => change.path)).toEqual(changes.map((change) => change.path));

      for (const change of patches) {
        expect(patchDiffs(change, "test").length > 0).toBe(change.status !== "conflicted");
      }
    }
  });

  it("gives every awkward path a status the tree draws", async () => {
    const status = await running.server.call("git.status", { folder: repo.dir });

    const drawn = preloadFileTree({
      paths: status.files.map((file) => file.path),
      initialExpansion: "open",
      gitStatus: status.files.map(treeStatus),
    }).shadowHtml;

    const drawnAs = (drawn.match(/<[^>]*data-item-type="file"[^>]*>/gu) ?? []).flatMap(
      (row) => /data-item-git-status="([a-z]+)"/u.exec(row)?.[1] ?? [],
    );

    const inOrder = (left: string, right: string): number => left.localeCompare(right);

    expect(drawnAs.toSorted(inOrder)).toEqual(
      FILES.map((file) => (file.status === "conflicted" ? "modified" : file.status)).toSorted(
        inOrder,
      ),
    );
  });
});

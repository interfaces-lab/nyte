import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { createOpenWith, openedFolder } from "./open-with.ts";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function temporary(prefix: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  folders.push(folder);

  return folder;
}

test.each([
  { name: "a folder opens itself", path: "/work/app/src", folder: true, opened: "/work/app/src" },
  { name: "a file opens its folder", path: "/notes/today.md", folder: false, opened: "/notes" },
])("$name", ({ path, folder, opened }) => {
  expect(openedFolder({ path, folder })).toBe(opened);
});

test("a folder handed over before any window is ready waits for one, and opens one", async () => {
  const root = await temporary("nyte-open-with-");
  const folder = join(root, "project");
  await mkdir(folder);
  await writeFile(join(folder, "readme.md"), "hi");

  let ready = false;
  const sent: string[] = [];
  const opened = Promise.withResolvers<void>();
  const refused = Promise.withResolvers<string>();
  const both = Promise.withResolvers<void>();
  const openWith = createOpenWith({
    send: (path) => {
      if (!ready) return false;
      sent.push(path);
      if (sent.length === 2) both.resolve();

      return true;
    },
    open: () => opened.resolve(),
    failed: (path) => refused.resolve(path),
  });

  openWith.add(folder);
  await opened.promise;
  openWith.add(join(root, "missing"));
  expect(await refused.promise).toBe(join(root, "missing"));
  expect(sent).toEqual([]);

  ready = true;
  openWith.ready();
  openWith.add(join(folder, "readme.md"));
  await both.promise;
  expect(sent).toEqual([folder, folder]);
});

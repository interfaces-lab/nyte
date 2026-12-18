import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { ShellApp } from "../shared/bridge-contract.ts";
import { createOpenWith, openedFolder, openedItem, pathInside } from "./open-with.ts";
import type { OpenedItem } from "./open-with.ts";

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
    route: () => "nyte",
    code: () => {
      throw new Error("Nyte Code was never chosen");
    },
    send: (path) => {
      if (!ready) return false;
      sent.push(path);
      if (sent.length === 2) both.resolve();

      return true;
    },
    open: () => opened.resolve(),
    failed: (path) => refused.resolve(path),
  });

  expect(openWith.asked()).toBe(false);
  openWith.add(folder);
  expect(openWith.asked()).toBe(true);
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

test.each([
  {
    name: "a folder opens on its own",
    path: "/work/app",
    folder: true,
    item: { folder: "/work/app" },
  },
  {
    name: "a file opens in its folder",
    path: "/work/app/main.go",
    folder: false,
    item: { folder: "/work/app", file: "/work/app/main.go" },
  },
])("$name in Nyte Code", ({ path, folder, item }) => {
  expect(openedItem({ path, folder })).toEqual(item);
});

test.each([
  { folder: "/work/app", file: "/work/app/src/main.ts", inside: "src/main.ts" },
  { folder: "/work/app/", file: "/work/app/main.ts", inside: "main.ts" },
  { folder: "/work/app", file: "/work/apple/main.ts", inside: undefined },
  { folder: "/work/app", file: "/work/main.ts", inside: undefined },
  { folder: "/work/app", file: "/work/app", inside: undefined },
])("$file is $inside inside $folder", ({ folder, file, inside }) => {
  expect(pathInside(folder, file)).toBe(inside);
});

test("each path goes to the app chosen when it arrives, and Nyte Code's wait for it to start", async () => {
  const root = await temporary("nyte-open-with-");
  const folder = join(root, "project");
  const file = join(folder, "main.go");
  await mkdir(folder);
  await writeFile(file, "package main");

  let app: ShellApp = "code";
  let started = false;
  let refused = 0;
  const bothWaiting = Promise.withResolvers<void>();
  const coded: OpenedItem[] = [];
  const sent: string[] = [];
  const settled = Promise.withResolvers<void>();
  const openWith = createOpenWith({
    route: () => app,
    code: (item) => {
      if (!started) {
        refused += 1;
        if (refused === 3) bothWaiting.resolve();

        return false;
      }
      coded.push(item);

      return true;
    },
    send: (path) => {
      sent.push(path);
      settled.resolve();

      return true;
    },
    open: () => {
      throw new Error("A Nyte window was ready");
    },
    failed: (path, message) => {
      throw new Error(`${path}: ${message}`);
    },
  });

  openWith.add(folder);
  openWith.add(file);
  await bothWaiting.promise;
  expect(coded).toEqual([]);

  started = true;
  openWith.ready();
  expect(coded).toEqual([{ folder }, { folder, file }]);

  app = "nyte";
  openWith.add(file);
  await settled.promise;
  expect(sent).toEqual([folder]);
  expect(coded).toHaveLength(2);
});

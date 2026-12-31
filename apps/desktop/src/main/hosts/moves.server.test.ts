import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { startLocalProxy } from "../local-proxy.ts";
import type { ServerRoute } from "./hosts.ts";
import { bring, changesHere, clone, land, moveChat } from "./moves.ts";

const cleanups: (() => Promise<void> | void)[] = [];
let folder: string;
let origin: string;
let mac: ServerRoute;
let air: ServerRoute;

const IDENTITY = ["-c", "user.name=Ada", "-c", "user.email=ada@example.com"];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", [...IDENTITY, ...args], { cwd, encoding: "utf8" });
}

const status = (cwd: string): string => git(cwd, "status", "--porcelain");

const read = (cwd: string, name: string): string => readFileSync(join(cwd, name), "utf8");

async function startRoute(): Promise<ServerRoute> {
  const server = await startServer();
  const proxy = await startLocalProxy({
    socketPath: server.socket,
    renderers: { bundled: { kind: "bundle", folder } },
  });
  const connection = open(localSocket(server.socket));

  cleanups.push(async () => {
    connection.close();
    await proxy.close();
    await server.stop();
  });

  return { connection, proxy };
}

async function addProject(route: ServerRoute, path: string): Promise<string> {
  git(folder, "clone", "-q", origin, path);
  git(path, "config", "user.name", "Ada");
  git(path, "config", "user.email", "ada@example.com");
  await route.connection.call("workspaces.add", {
    id: `workspace_${crypto.randomUUID()}`,
    path,
  });

  return path;
}

beforeAll(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-moves-")));
  origin = join(folder, "origin.git");
  git(folder, "init", "-q", "--bare", "-b", "main", origin);
  const seed = join(folder, "seed");

  git(folder, "clone", "-q", origin, seed);
  writeFileSync(join(seed, "a.txt"), "a0\n");
  writeFileSync(join(seed, "b.txt"), "b0\n");
  writeFileSync(
    join(seed, "shared.txt"),
    Array.from({ length: 20 }, (_, at) => `line ${String(at + 1)}\n`).join(""),
  );
  writeFileSync(join(seed, ".gitignore"), ".env\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "base");
  git(seed, "push", "-q", "origin", "main");
  mac = await startRoute();
  air = await startRoute();
}, 2 * SERVER_START_MS);

afterAll(async () => {
  for (const cleanup of cleanups.toReversed()) await cleanup();
  rmSync(folder, { recursive: true, force: true });
});

test("change B travels uncommitted, change A comes back alone, and B's later edits here survive", async () => {
  const here = await addProject(mac, join(folder, "mac"));
  const there = await addProject(air, join(folder, "air"));

  writeFileSync(join(here, "c.txt"), "unpushed\n");
  git(here, "add", "c.txt");
  git(here, "commit", "-qm", "not pushed");
  writeFileSync(join(here, "b.txt"), "b1\n");
  git(here, "add", "b.txt");
  writeFileSync(join(here, "b.txt"), "b2\n");
  writeFileSync(join(here, "new.txt"), "new\n");
  writeFileSync(join(here, ".env"), "SECRET=1\n");
  writeFileSync(join(here, "shared.txt"), read(here, "shared.txt").replace("line 2\n", "two B\n"));
  const before = status(here);

  expect(await changesHere(mac, air, there)).toEqual({ folder: here, files: 3 });

  const chat = `chat_${crypto.randomUUID()}` as const;
  const brought = await bring(mac, air, { chat, from: here, to: there });

  expect(brought.left).toEqual([]);
  expect(status(brought.folder)).toBe(before);
  expect(status(here)).toBe(before);
  expect(status(there)).toBe("");
  expect(read(brought.folder, "c.txt")).toBe("unpushed\n");
  expect(() => read(brought.folder, ".env")).toThrow("ENOENT");

  writeFileSync(join(brought.folder, "a.txt"), "a1\n");
  writeFileSync(
    join(brought.folder, "shared.txt"),
    read(brought.folder, "shared.txt").replace("line 18\n", "eighteen A\n"),
  );
  writeFileSync(join(here, "b.txt"), "b3\n");

  const landed = await land(air, mac, brought.folder);

  if (landed.kind !== "landed") throw new Error("the project wasn't found here");
  expect(landed).toMatchObject({ folder: here, files: 2, mixed: false, left: [] });
  expect(status(here)).toBe(before);
  expect(git(here, "diff", "--stat", "HEAD", landed.branch, "--", "b.txt", "new.txt")).toBe("");
  expect(git(here, "show", `${landed.branch}:a.txt`)).toBe("a1\n");
  expect(git(here, "show", `${landed.branch}:shared.txt`)).toContain("line 2\n");

  expect(await mac.connection.call("moves.apply", { id: landed.move, folder: here })).toEqual({
    kind: "applied",
    files: ["a.txt", "shared.txt"],
  });
  expect([read(here, "a.txt"), read(here, "b.txt"), read(here, "new.txt")]).toEqual([
    "a1\n",
    "b3\n",
    "new\n",
  ]);
  expect(read(here, "shared.txt")).toContain("two B\n");
  expect(read(here, "shared.txt")).toContain("eighteen A\n");
}, 60_000);

test("a chat goes on where the project had to be cloned first, and is settled here", async () => {
  const empty = await startRoute();
  const project = await addProject(mac, join(folder, "second"));
  const chat = `chat_${crypto.randomUUID()}` as const;

  appendFileSync(join(project, "a.txt"), "uncommitted\n");
  await mac.connection.call("chats.create", { id: chat, folder: project, title: "Fix the parser" });
  const asked = await moveChat(mac, empty, { chat, folder: project });

  if (asked.kind !== "no-project") throw new Error("the project was found on an empty host");
  expect(asked.remote).toBe(origin);
  expect(asked.path.endsWith("/origin")).toBe(true);

  const cloned = join(folder, "cloned", "origin");

  mkdirSync(join(folder, "cloned"));
  await clone(empty, { url: asked.remote, path: cloned });
  const moved = await moveChat(mac, empty, { chat, folder: project });

  if (moved.kind !== "moved") throw new Error("the clone wasn't found");
  const { chats } = await first(empty.connection, "chats.watch", {});
  const arrived = chats.find(({ id }) => id === moved.chat);

  expect(arrived?.title).toBe("Fix the parser");
  expect(read(arrived?.folder ?? "", "a.txt")).toBe("a0\nuncommitted\n");
  expect(status(cloned)).toBe("");
}, 60_000);

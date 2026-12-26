import { randomUUIDv7 } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { IdChat } from "@nyte-ai/sdk/server";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { codexModel, FAKE_CODEX, readLog, tempFolder, toolResults } from "./agents.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const CODEX_HOME = tempFolder();
const CONFIG = join(CODEX_HOME, "config.toml");
const LOG = join(CODEX_HOME, "log.jsonl");

let rig: Rig;

beforeAll(async () => {
  rig = await startRig((link) => [
    harnessEngine({
      link,
      env: { ...process.env, CODEX_HOME, FAKE_CODEX_LOG: LOG },
      harnesses: [codex({ executable: FAKE_CODEX })],
      log: () => undefined,
    }),
  ]);
  await rig.published((providers) => providers.some(({ id }) => id === "codex-cli"));
}, SERVER_START_MS);

afterAll(() => rig.stop());

const config = (): string => (existsSync(CONFIG) ? readFileSync(CONFIG, "utf8") : "");

const calls = (method: string) =>
  readLog(LOG)
    .filter((message) => message.method === method)
    .map((message) => message.params ?? {});

const startedFor = (chat: IdChat): number =>
  calls("started").filter((params) => params["NYTE_CHAT"] === chat).length;

const trust = (folder: string, trusted: boolean) =>
  rig.server.call("workspace.trust", { folder, trusted });

async function compacted(chat: IdChat): Promise<void> {
  await rig.server.call("chats.compact", { chat, id: `entry_${randomUUIDv7()}` });
  await expect
    .poll(async () => (await rig.server.call("chats.read", { chat })).runs.at(-1)?.status)
    .toBe("completed");
}

test("in a folder the owner doesn't trust, nothing has Codex mark it as trusted, and it works there all the same", async () => {
  const folder = tempFolder();
  writeFileSync(join(folder, "edit.txt"), "one\ntwo\n");
  writeFileSync(join(folder, "gone.txt"), "bye\n");
  writeFileSync(join(folder, "old-name.txt"), "was here\n");
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });

  await rig.ask(chat, events, "hello");
  expect((await rig.ask(chat, events, "patch")).run.status).toBe("completed");
  await compacted(chat);
  const copy: IdChat = `chat_${randomUUIDv7()}`;
  await rig.server.call("chats.fork", { chat, id: copy });
  await compacted(copy);

  expect(config()).toBe("");
  expect(calls("thread/start")).toHaveLength(2);
  for (const params of calls("thread/start")) expect(params).not.toHaveProperty("cwd");
  expect(
    calls("started")
      .slice(1)
      .map((params) => params["cwd"]),
  ).toEqual([folder, folder]);
  expect(new Set(calls("turn/start").map((params) => params["cwd"]))).toEqual(new Set([folder]));
  expect(readFileSync(join(folder, "added.txt"), "utf8")).toBe("fresh\n");
  const edited = (await toolResults(rig, chat)).flatMap(({ edits }) => edits ?? []);
  expect(edited.map(({ path }) => path)).toContain(join(folder, "added.txt"));
});

test("a folder is marked once the owner trusts it, and no session is kept over a change of mind", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });

  await rig.ask(chat, events, "hello");
  await rig.ask(chat, events, "again");
  expect(startedFor(chat)).toBe(1);

  await trust(folder, true);
  await rig.ask(chat, events, "trusted now");
  expect(startedFor(chat)).toBe(2);
  const fresh = await rig.newChat({ model: codexModel(), folder });
  await rig.ask(fresh.chat, fresh.events, "hello");
  expect(config()).toContain(`[projects."${folder}"]`);

  await trust(folder, false);
  await compacted(chat);
  expect(startedFor(chat)).toBe(3);
  await rig.ask(chat, events, "and now");
  expect(startedFor(chat)).toBe(3);
});

test("trusting a folder of a repository doesn't have Codex mark the repository", async () => {
  const repo = tempFolder();
  mkdirSync(join(repo, ".git"));
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  mkdirSync(join(repo, "app"));
  await trust(join(repo, "app"), true);
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: join(repo, "app") });

  expect((await rig.ask(chat, events, "hello")).run.status).toBe("completed");
  expect(config()).not.toContain(repo);
});

function project(folder: string): string {
  mkdirSync(join(folder, ".codex"), { recursive: true });
  writeFileSync(join(folder, ".codex", "config.toml"), '[mcp_servers.own]\ncommand = "own"\n');

  return folder;
}

function repository(folder: string): string {
  mkdirSync(join(folder, ".git"), { recursive: true });
  writeFileSync(join(folder, ".git", "HEAD"), "ref: refs/heads/main\n");

  return project(folder);
}

const marks = (folder: string): void =>
  appendFileSync(CONFIG, `[projects.${JSON.stringify(folder)}]\ntrust_level = "trusted"\n`);

async function loadedBy(work: () => Promise<unknown>): Promise<unknown[]> {
  const before = calls("loaded").length;

  await work();

  return calls("loaded")
    .slice(before)
    .map((params) => params["loaded"]);
}

test("a folder the owner denied never loads its Codex config, though Codex trusts it, and keeps Codex's file as it is", async () => {
  const repo = repository(join(tempFolder(), 'my."repo"'));
  const folder = project(join(repo, "app"));
  marks(repo);
  marks(folder);
  const kept = config();
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });

  expect(await loadedBy(() => rig.ask(chat, events, "undecided"))).toEqual([[folder, repo]]);

  await trust(folder, false);
  expect(await loadedBy(() => rig.ask(chat, events, "denied, resumed"))).toEqual([[]]);
  const fresh = await rig.newChat({ model: codexModel(), folder });
  expect(await loadedBy(() => rig.ask(fresh.chat, fresh.events, "denied, started"))).toEqual([[]]);
  const copy: IdChat = `chat_${randomUUIDv7()}`;
  await rig.server.call("chats.fork", { chat, id: copy });
  expect(await loadedBy(() => compacted(copy))).toEqual([[]]);
  expect(config()).toBe(kept);
});

test("a denied folder behind a link, in a repository Codex trusts, loads nothing when its chat is resumed", async () => {
  const repo = repository(join(tempFolder(), "repo"));
  const out = project(join(tempFolder(), "Out"));
  const folder = join(repo, "link");
  symlinkSync(out, folder);
  marks(repo);
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });

  await rig.ask(chat, events, "hello");
  await trust(out, false);
  expect(await loadedBy(() => rig.ask(chat, events, "denied, resumed"))).toEqual([[]]);
});

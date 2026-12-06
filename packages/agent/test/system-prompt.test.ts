import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { modelEngine, runManager } from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import { followNewChat, sendTo, settle } from "./chats.ts";
import { assistantMessage, fakeModel } from "./fake-model.ts";

const fake = fakeModel(() => assistantMessage([{ type: "text", text: "Done." }]));

const stopping = new AbortController();

let rig: TestServer;

let managed: Promise<void>;

beforeAll(async () => {
  rig = await startServer();
  await rig.server.call("models.set_default", { model: { provider: "fake", id: "fake-1" } });

  managed = runManager({
    socket: rig.engineSocket,
    engines: [modelEngine({ models: fake.models })],
    version: VERSION,
    signal: stopping.signal,
    log: () => undefined,
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await managed;
  await rig.stop();
});

async function trustedFolder(files: Readonly<Record<string, string>>): Promise<string> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-prompt-")));

  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }

  await rig.server.call("workspace.trust", { folder, trusted: true });

  return folder;
}

async function systemPromptIn(folder: string): Promise<unknown> {
  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });

  await sendTo(rig.server, chat, "hello");
  expect((await settle(rig.server, chat, events)).run).toMatchObject({ status: "completed" });

  const system = fake.transcripts.at(-1)?.[0];

  expect(system?.role).toBe("system");

  return system?.role === "system" ? system.content : undefined;
}

test("the system prompt holds the base sentence, the project context, the skills and the workspace root, each in its tag", async () => {
  const folder = await trustedFolder({
    "AGENTS.md": "Project rules.\n",
    ".agents/skills/review/SKILL.md": "---\nname: review\ndescription: Reviews diffs.\n---\n",
  });

  expect(await systemPromptIn(folder)).toBe(
    [
      "<0000-system-prompt>\nYou are a coding agent running inside Nyte, working in the user's workspace.\n</0000-system-prompt>",
      `<0010-project-context>\nInstructions from the user and the project, in order; later files are more specific:\n\n# ${folder}/AGENTS.md\n\nProject rules.\n</0010-project-context>`,
      `<0090-skills>\nSkills: read a skill's file when its description matches the task.\n- review: Reviews diffs. (${folder}/.agents/skills/review/SKILL.md)\n</0090-skills>`,
      `<0100-cwd>\nThe workspace root is ${folder}. Tool paths are relative to it.\n</0100-cwd>`,
    ].join("\n\n"),
  );
});

test("a folder's SYSTEM.md replaces the system prompt and its APPEND_SYSTEM.md follows it", async () => {
  const folder = await trustedFolder({
    "AGENTS.md": "Project rules.\n",
    ".nyte/SYSTEM.md": "Only this.",
    ".nyte/APPEND_SYSTEM.md": "And this.",
  });

  expect(await systemPromptIn(folder)).toBe("Only this.\n\nAnd this.");
});

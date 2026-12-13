import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { StoreModel } from "@nyte-ai/sdk/server";
import type { AcpAgent } from "../src/acp/agents.ts";
import { acpEngine } from "../src/acp/engine.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

const dir = mkdtempSync(join(tmpdir(), "nyte-acp-sessions-"));

const LOG = join(dir, "received.jsonl");

function fake(id: string, resume: string): AcpAgent {
  return {
    id,
    name: id,
    command: process.execPath,
    args: [FAKE],
    env: {
      FAKE_ACP_NAME: id,
      FAKE_ACP_LOG: LOG,
      FAKE_ACP_SESSIONS: join(dir, `${id}-sessions.json`),
      FAKE_ACP_RESUME: resume,
    },
  };
}

function received(agent: string, method: string): { params?: Record<string, unknown> }[] {
  if (!existsSync(LOG)) return [];

  return readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): { agent: string; method?: string; params?: Record<string, unknown> } =>
      JSON.parse(line),
    )
    .filter((message) => message.agent === agent && message.method === method);
}

let rig: Rig;

beforeAll(async () => {
  rig = await startRig((link) => [
    acpEngine({
      link,
      warmMs: 0,
      agents: [fake("cold-resume", "resume"), fake("cold-load", "load"), fake("cold-none", "none")],
      log: () => undefined,
    }),
  ]);
  await rig.published(
    (providers) => providers.filter((provider) => provider.id.startsWith("cold-")).length === 3,
  );
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
});

const sessionIn = (line: string | undefined): string | undefined =>
  /session=(\S+)/u.exec(line ?? "")?.[1];

async function twoTurns(provider: string): Promise<{ first: string; second: string[] }> {
  const model: StoreModel = { provider, id: "m-fast" };
  const { chat, events } = await rig.newChat({ model });
  const first = (await rig.ask(chat, events, "one")).landed.at(-1) ?? "";
  const second = await rig.ask(chat, events, "two");

  expect(second.run.status).toBe("completed");

  return { first, second: second.landed };
}

test("a session whose process has gone is resumed from its checkpoint, without a replay", async () => {
  const { first, second } = await twoTurns("cold-resume");
  const session = sessionIn(first);

  expect(sessionIn(second.at(-1))).toBe(session);
  expect(second.at(-1)).not.toContain("replayed");
  expect(
    received("cold-resume", "session/resume").map((message) => message.params?.["sessionId"]),
  ).toEqual([session]);
});

test("an agent that can only load a session has the history it replays dropped", async () => {
  const { first, second } = await twoTurns("cold-load");

  expect(sessionIn(second.at(-1))).toBe(sessionIn(first));
  expect(second.join("\n")).not.toContain("OLD HISTORY");
  expect(received("cold-load", "session/load")).toHaveLength(1);
});

test("an agent that can't resume gets a new session with the chat replayed", async () => {
  const { first, second } = await twoTurns("cold-none");

  expect(sessionIn(second.at(-1))).not.toBe(sessionIn(first));
  expect(second.at(-1)).toContain("replayed");
});

test("a refresh while another is going joins it: each agent is started once for both", async () => {
  const before = received("cold-resume", "initialize").length;
  const stopping = new AbortController();

  await Promise.all([
    rig.providers.refresh(stopping.signal),
    rig.providers.refresh(stopping.signal),
  ]);

  expect(received("cold-resume", "initialize").length - before).toBe(1);
});

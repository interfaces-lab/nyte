import { join } from "node:path";
import { expect, test } from "vitest";
import { codex } from "../src/harness/codex.ts";
import { FAKE_CODEX, readLog, tempFolder } from "./agents.ts";

const REQUEST = { system: "Name the chat.", text: "Why does fetch time out?" };

async function open(env: NodeJS.ProcessEnv = {}) {
  const log = join(tempFolder(), "codex.jsonl");
  const subagents: string[] = [];
  const session = await codex({ executable: FAKE_CODEX }).open({
    cwd: tempFolder(),
    env: { ...process.env, FAKE_CODEX_LOG: log, ...env },
    model: { id: "fake-mini", modes: [] },
    events: {
      subagent: (id) => {
        subagents.push(id);
        throw new Error("no subagent was started");
      },
      background: () => undefined,
      commandEnded: () => undefined,
      limits: () => undefined,
      woke: () => undefined,
    },
    log: () => undefined,
  });

  return {
    session,
    subagents,
    sent: (method: string) => readLog(log).filter((message) => message.method === method),
  };
}

test("a small model names the chat in an isolated thread, and absent small models fall back", async () => {
  const { session, sent, subagents } = await open({ FAKE_CODEX_LUNA: "1" });
  const main = session.id;

  expect(await session.title?.(REQUEST, AbortSignal.timeout(10_000))).toBe("Fetch timeout on CI");
  expect(sent("thread/start")[1]?.params).toMatchObject({
    model: "gpt-5.6-luna",
    ephemeral: true,
    isolatedDynamicTools: true,
    baseInstructions: REQUEST.system,
  });
  expect(sent("thread/start")[1]?.params).not.toHaveProperty("cwd");
  await expect.poll(() => sent("thread/unsubscribe").length).toBe(1);
  expect({ id: session.id, at: session.at, busy: session.busy, subagents }).toEqual({
    id: main,
    at: undefined,
    busy: false,
    subagents: [],
  });
  await session.close();

  const fallback = await open();

  expect(await fallback.session.title?.(REQUEST, AbortSignal.timeout(10_000))).toBeUndefined();
  expect(fallback.sent("thread/start")).toHaveLength(1);
  await fallback.session.close();
});

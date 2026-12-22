import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ChatsRunView, IdChat, StoreModel } from "@nyte-ai/sdk/server";
import { startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { apiEngine } from "../src/api/engine.ts";
import { fakeProvider } from "./api/fake-provider.ts";
import type { FakeProvider } from "./api/fake-provider.ts";
import { claudeCode } from "../src/harness/claude-code.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { claudeModel, FAKE_CLAUDE, tempFolder } from "./agents.ts";
import { sendTo, transcript } from "./chats.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const claude = fakeClaude();
const lastPrompt = (): string => claude.sessions.at(-1)?.prompts.at(-1) ?? "";
const API_MODEL: StoreModel = { provider: "acme", id: "m-1" };
const LONG = 30_000;
let provider: FakeProvider;
let server: TestServer;
let rig: Rig;

async function createChat(model: StoreModel): Promise<IdChat> {
  const chat: IdChat = `chat_${randomUUIDv7()}`;

  await server.server.call("chats.create", {
    id: chat,
    title: "A chat",
    folder: tempFolder(),
    model,
  });

  return chat;
}

const readRuns = async (chat: IdChat): Promise<readonly ChatsRunView[]> =>
  (await server.server.call("chats.read", { chat })).runs ?? [];

beforeAll(async () => {
  provider = await fakeProvider((asked) =>
    asked.last === "tool"
      ? { text: `The tool said: ${asked.said.trim()}` }
      : {
          text: "Running it.",
          calls: [{ id: "c1", name: "shell", input: { command: asked.said } }],
        },
  );
  const home = mkdtempSync(join(tmpdir(), "nyte-restart-test-"));

  writeFileSync(
    join(home, "models.json"),
    JSON.stringify({
      providers: {
        acme: {
          name: "Acme",
          baseUrl: `${provider.url}/v1`,
          api: "anthropic-messages",
          apiKey: "none",
          models: [{ id: "m-1" }],
        },
      },
    }),
  );
  server = await startServer();
  rig = await startRig(
    (link) => [
      apiEngine({
        link,
        home,
        env: {},
        catalogUrl: "http://127.0.0.1:1/catalog.json",
        log: () => undefined,
      }),
      harnessEngine({
        harnesses: [claudeCode({ executable: FAKE_CLAUDE, query: claude.query, uid: () => 501 })],
        log: () => undefined,
      }),
    ],
    server,
  );
  await rig.published((providers) =>
    ["acme", "claude-code"].every((id) => providers.some((provider) => provider.id === id)),
  );
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
  await provider.close();
});

test(
  "a restart in the middle of a command and of an agent's turn goes on with both runs",
  async () => {
    const api = await createChat(API_MODEL);
    const agent = await createChat(claudeModel());

    await sendTo(server.server, api, "echo begun; sleep 60");
    await sendTo(server.server, agent, "sleep a while");
    await expect
      .poll(async () => (await transcript(server.server, api)).length, { timeout: LONG })
      .toBeGreaterThan(1);
    await expect.poll(() => lastPrompt(), { timeout: LONG }).toBe("sleep a while");
    const before = [await readRuns(api), await readRuns(agent)].map((runs) => runs[0]?.id);

    await server.restart();

    for (const [index, chat] of [api, agent].entries()) {
      await expect
        .poll(() => readRuns(chat), { timeout: LONG })
        .toMatchObject([{ id: before[index], status: "completed" }]);
    }

    expect((await transcript(server.server, api)).at(-1)).toContain(
      "The Nyte server stopped before this finished",
    );
    expect(lastPrompt()).toMatch(
      /User: sleep a while[\s\S]*The Nyte server restarted and cut you off/u,
    );
  },
  2 * LONG,
);

import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ChatsStep, IdChat, ModelsProvider, StoreModel } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { ACP_AGENTS } from "../../src/acp/agents.ts";
import { acpHarness } from "../../src/acp/harness.ts";
import { harnessEngine } from "../../src/harness/engine.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";
const TURN_MS = 5 * 60_000;
const MODELS: readonly StoreModel[] = [
  { provider: "claude-code", id: "haiku" },
  { provider: "codex-cli", id: "" },
  { provider: "antigravity", id: "gemini-4-hydrogen" },
  { provider: "opencode-acp", id: "opencode/muse-ember-1.1-free" },
];

let rig: Rig | undefined;
let providers: ModelsProvider[] = [];

beforeAll(async () => {
  if (!live) return;
  rig = await startRig(() => [
    harnessEngine(),
    harnessEngine({ kind: "acp", harnesses: ACP_AGENTS.map((agent) => acpHarness(agent)) }),
  ]);
  providers = await rig.published((listed) =>
    MODELS.every(({ provider }) => listed.some((each) => each.id === provider)),
  );
}, SERVER_START_MS + 120_000);

afterAll(async () => {
  await rig?.stop();
});

const tempFolder = (): string => realpathSync(mkdtempSync(join(tmpdir(), "nyte-handoff-live-")));
const word = (): string => `w${randomUUIDv7().slice(-6)}`;

function signedIn(): StoreModel[] {
  return MODELS.flatMap(({ provider, id }) => {
    const listed = providers.find((each) => each.id === provider);
    const model = listed?.models.find((each) => each.id === id) ?? listed?.models[0];

    return listed?.configured === true && model !== undefined ? [{ provider, id: model.id }] : [];
  });
}

async function toolSteps(started: Rig, chat: IdChat): Promise<ChatsStep[]> {
  const turn = (await started.server.call("chats.read", { chat })).turns?.at(-1);

  if (turn === undefined) return [];
  const { steps } = await started.server.call("work.list", { chat, turn: turn.id });

  return (steps ?? []).filter((step) => step.kind === "tool");
}

test.runIf(live).for(MODELS.map(({ provider }) => provider))(
  "%s hands work to the next harness, gets its report, and links the subagent",
  { timeout: TURN_MS },
  async (provider, context) => {
    const models = signedIn();
    const at = models.findIndex((each) => each.provider === provider);
    const model = models[at];
    const child = models[(at + 1) % models.length];

    if (rig === undefined || model === undefined || child === undefined) {
      return context.skip(`${provider} isn't signed in here.`);
    }
    const said = word();
    const { chat, events } = await rig.newChat({ model, folder: tempFolder() });
    const input = { task: `Reply with exactly ${said} and nothing else.`, model: child };
    const { landed, run } = await rig.ask(
      chat,
      events,
      `Call the "delegate" tool of the "nyte" MCP server once, with exactly this JSON input: ${JSON.stringify(input)}. Don't use your own subagent tool. Then reply with exactly what the tool returned.`,
    );
    const { chats } = await rig.server.call("chats.list", { parent: chat });
    const steps = await toolSteps(rig, chat);
    const delegated = steps.flatMap((step) => [step, ...(step.calls ?? [])]);

    expect(run.status, run.error).toBe("completed");
    expect(chats).toHaveLength(1);
    expect(chats[0]?.model).toEqual(child);
    expect(landed.at(-1)).toContain(said);
    expect(delegated.filter((step) => step.name === "delegate")).toMatchObject([
      { child: chats[0]?.id, outcome: "ok" },
    ]);
  },
);

test.runIf(live)(
  "one chat goes through every harness and back, each told what the others said, and the first goes on in its own session",
  async (context) => {
    const models = signedIn();
    const [first] = models;

    if (rig === undefined || first === undefined) {
      return context.skip("No harness is signed in here.");
    }
    const { chat, events } = await rig.newChat({ model: first, folder: tempFolder() });
    const words: string[] = [];
    const engine = dial(rig.test.engineSocket);
    const session = async (): Promise<unknown> => {
      const { value } = await engine.call("blobs.read", {
        name: `sessions/${first.provider}/${chat}`,
      });
      const kept: { readonly session?: string } = JSON.parse(value ?? "{}");

      return kept.session;
    };

    try {
      let started: unknown;

      for (const model of models) {
        await rig.server.call("chats.update", { chat, model });
        const said = word();
        const asked = await rig.ask(
          chat,
          events,
          `Remember the word ${said}. Reply with every word I have asked you to remember in this chat, in order, separated by spaces, and nothing else.`,
        );

        words.push(said);
        expect(asked.run.status, `${model.provider}: ${asked.run.error}`).toBe("completed");
        expect(asked.landed.at(-1), model.provider).toContain(words.join(" "));
        started ??= await session();
      }

      await rig.server.call("chats.update", { chat, model: first });
      const back = await rig.ask(
        chat,
        events,
        "Reply with every word I asked you to remember in this chat, in order, separated by spaces, and nothing else.",
      );

      expect(back.run.status, back.run.error).toBe("completed");
      expect(back.landed.at(-1)).toContain(words.join(" "));
      expect(started).toEqual(expect.any(String));
      expect(await session()).toBe(started);
    } finally {
      engine.close();
    }
  },
  TURN_MS * 2,
);

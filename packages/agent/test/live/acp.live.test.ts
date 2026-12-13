import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ActivityRecord, ModelsProvider, ModelsStep } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { acpEngine } from "../../src/acp/engine.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";

const TURN_MS = 5 * 60_000;

let rig: Rig | undefined;

let providers: ModelsProvider[] = [];

beforeAll(async () => {
  if (!live) return;
  rig = await startRig((link) => [acpEngine({ link })]);
  providers = await rig.published((listed) =>
    ["antigravity", "opencode-acp"].every((id) => listed.some((provider) => provider.id === id)),
  );
}, SERVER_START_MS + 120_000);

afterAll(async () => {
  await rig?.stop();
});

async function shellTurn(started: Rig, provider: string, model: string): Promise<void> {
  const token = randomUUIDv7().slice(-8);
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-live-")));
  const { chat, events } = await started.newChat({ model: { provider, id: model }, folder });
  const watching = new AbortController();
  const blocked: ActivityRecord[] = [];
  const watched = (async () => {
    for await (const { records } of started.server.watch(
      "activity.watch",
      {},
      { signal: watching.signal },
    )) {
      blocked.push(
        ...records.filter((record) => record.chat === chat && record.state === "blocked"),
      );
    }
  })().catch(() => undefined);

  const { landed, run } = await started.ask(
    chat,
    events,
    `Run the shell command "echo nyte-live-${token}" with your shell tool and reply with exactly what it printed.`,
  );

  watching.abort();
  await watched;
  console.log(`${provider} ${model}:\n${landed.join("\n")}`);

  expect(run.status).toBe("completed");
  expect(
    landed.some(
      (line) => line.startsWith("assistant: ") && line.includes(`echo nyte-live-${token}`),
    ),
  ).toBe(true);
  expect(
    landed.some((line) => line.startsWith("tool ok: ") && line.includes(`nyte-live-${token}`)),
  ).toBe(true);
  expect(landed.at(-1)).toContain(`nyte-live-${token}`);
  expect(blocked).toEqual([]);
}

test.runIf(live)(
  "OpenCode does a real turn that runs a shell command",
  async () => {
    const opencode = providers.find((provider) => provider.id === "opencode-acp");

    expect(opencode).toMatchObject({ kind: "acp", configured: true });
    const model = "opencode/muse-ember-1.1-free";

    console.log(`Using ${model}: OpenCode's own default for a new session, and free.`);

    expect(opencode?.models.some((each) => each.id === model)).toBe(true);
    if (rig !== undefined) await shellTurn(rig, "opencode-acp", model);
  },
  TURN_MS,
);

test.runIf(live)(
  "Antigravity is listed as it is: signed out with its sign-in methods to choose from, or signed in and doing a real turn",
  async () => {
    const antigravity = providers.find((provider) => provider.id === "antigravity");

    expect(antigravity).toMatchObject({ kind: "acp" });
    if (rig === undefined || antigravity === undefined) return;

    if (antigravity.configured) {
      console.log("Antigravity is signed in here: doing a real turn.");
      const flash = antigravity.models.find((each) => each.id.includes("flash"));
      const model = flash ?? antigravity.models[0];

      console.log(
        flash === undefined
          ? `Using ${model?.id}: Antigravity lists no Flash model here, so its first.`
          : `Using ${flash.id}: a Flash model is the cheapest Antigravity offers.`,
      );

      expect(model).toBeDefined();
      await shellTurn(rig, "antigravity", model?.id ?? "");

      return;
    }

    console.log(
      "Antigravity isn't signed in here: checking the sign-in it offers, then cancelling it.",
    );
    expect(antigravity).toMatchObject({
      configured: false,
      sign_in: [{ method: "agent", name: "Sign in with Antigravity" }],
      models: [],
    });

    const id = `login_${randomUUIDv7()}`;
    let choose: ModelsStep | undefined;

    try {
      for await (const step of rig.server.watch("accounts.login", {
        id,
        provider: "antigravity",
        method: "agent",
        browser: "elsewhere",
      })) {
        if (step.type !== "choose") continue;
        choose = step;
        await rig.server.call("accounts.cancel", { id });
      }
    } catch (error) {
      console.log(
        `The cancelled sign-in ended with: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    console.log(`Antigravity offered: ${JSON.stringify(choose?.options)}`);
    expect(choose?.options?.map((option) => option.id)).toEqual(
      expect.arrayContaining([
        "oauth-personal",
        "gemini-api-key",
        "agent-platform",
        "terminal-login",
      ]),
    );
  },
  TURN_MS,
);

test.runIf(live)(
  "two ACP agents in one chat keep separate sessions, and each is told what the other said",
  async (context) => {
    const opencode = providers.find((provider) => provider.id === "opencode-acp");
    const antigravity = providers.find((provider) => provider.id === "antigravity");

    if (rig === undefined || opencode?.configured !== true || antigravity?.configured !== true) {
      context.skip("Both agents must be signed in on this machine.");

      return;
    }

    const word = `nyte${randomUUIDv7().slice(-6)}`;
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-live-")));
    const first = { provider: "opencode-acp", id: "opencode/muse-ember-1.1-free" };
    const second = { provider: "antigravity", id: antigravity.models[0]?.id ?? "" };
    const { chat, events } = await rig.newChat({ model: first, folder });
    const remembered = await rig.ask(
      chat,
      events,
      `Remember this word: ${word}. Reply with the single word ok.`,
    );

    expect(remembered.run.status, remembered.run.error).toBe("completed");

    await rig.server.call("chats.update", { chat, model: second });
    const recalled = await rig.ask(
      chat,
      events,
      "Which word did I ask you to remember? Reply with that word only.",
    );

    console.log(`antigravity, after opencode:\n${recalled.landed.join("\n")}`);
    expect(recalled.run.status, recalled.run.error).toBe("completed");
    expect(recalled.landed.at(-1)).toContain(word);

    await rig.server.call("chats.update", { chat, model: first });
    const again = await rig.ask(chat, events, "Say that word once more, and nothing else.");

    console.log(`opencode, after antigravity:\n${again.landed.join("\n")}`);
    expect(again.run.status, again.run.error).toBe("completed");
    expect(again.landed.at(-1)).toContain(word);

    const engine = dial(rig.test.engineSocket);

    try {
      const kept = await Promise.all(
        [first.provider, second.provider].map(async (provider) => {
          const blob = await engine.call("blobs.read", { name: `sessions/${provider}/${chat}` });
          const session: unknown = JSON.parse(blob.value ?? "{}");

          return typeof session === "object" && session !== null && "session" in session
            ? String(session.session)
            : "";
        }),
      );

      console.log(`sessions kept for ${chat}: opencode-acp ${kept[0]}, antigravity ${kept[1]}`);
      expect(kept[0]).not.toBe("");
      expect(kept[1]).not.toBe("");
      expect(kept[0]).not.toBe(kept[1]);
    } finally {
      engine.close();
    }
  },
  TURN_MS * 2,
);

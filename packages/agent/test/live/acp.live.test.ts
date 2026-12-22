import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ActivityRecord, ModelsProvider, ModelsStep } from "@nyte-ai/sdk/server";
import { ACP_AGENTS } from "../../src/acp/agents.ts";
import { acpHarness } from "../../src/acp/harness.ts";
import { harnessEngine } from "../../src/harness/engine.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";
const TURN_MS = 5 * 60_000;
const OPENCODE_MODEL = "opencode/muse-ember-1.1-free";

let rig: Rig | undefined;
let providers: ModelsProvider[] = [];

beforeAll(async () => {
  if (!live) return;
  rig = await startRig(() => [
    harnessEngine({ kind: "acp", harnesses: ACP_AGENTS.map((agent) => acpHarness(agent)) }),
  ]);
  providers = await rig.published((listed) =>
    ["antigravity", "opencode-acp"].every((id) => listed.some((provider) => provider.id === id)),
  );
}, SERVER_START_MS + 120_000);

afterAll(async () => {
  await rig?.stop();
});

const tempFolder = (): string => realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-live-")));
const providerNamed = (id: string): ModelsProvider | undefined =>
  providers.find((provider) => provider.id === id);

async function shellTurn(started: Rig, provider: string, model: string): Promise<void> {
  const token = randomUUIDv7().slice(-8);
  const { chat, events } = await started.newChat({
    model: { provider, id: model },
    folder: tempFolder(),
  });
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

  expect(run.status).toBe("completed");
  expect(
    landed.some((l) => l.startsWith("assistant: ") && l.includes(`echo nyte-live-${token}`)),
  ).toBe(true);
  expect(landed.some((l) => l.startsWith("tool ok: ") && l.includes(`nyte-live-${token}`))).toBe(
    true,
  );
  expect(landed.at(-1)).toContain(`nyte-live-${token}`);
  expect(blocked).toEqual([]);
}

test.runIf(live)(
  "OpenCode does a real turn that runs a shell command",
  async () => {
    const opencode = providerNamed("opencode-acp");
    expect(opencode).toMatchObject({ kind: "acp", configured: true });
    expect(opencode?.models.some((each) => each.id === OPENCODE_MODEL)).toBe(true);
    if (rig !== undefined) await shellTurn(rig, "opencode-acp", OPENCODE_MODEL);
  },
  TURN_MS,
);

test.runIf(live)(
  "Antigravity is listed as it is: signed out with its sign-in methods to choose from, or signed in and doing a real turn",
  async () => {
    const antigravity = providerNamed("antigravity");
    expect(antigravity).toMatchObject({ kind: "acp" });
    if (rig === undefined || antigravity === undefined) return;

    if (antigravity.configured) {
      const model =
        antigravity.models.find((each) => each.id.includes("flash")) ?? antigravity.models[0];
      expect(model).toBeDefined();
      await shellTurn(rig, "antigravity", model?.id ?? "");
      return;
    }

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
    } catch {}

    expect(choose?.options?.map((o) => o.id)).toEqual(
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

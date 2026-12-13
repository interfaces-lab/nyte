import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { apiEngine } from "../../src/api/engine.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";

const TURN_MS = 3 * 60 * 1000;

interface Keyed {
  readonly provider: string;
  readonly env: string;
  readonly cheap: RegExp;
}

const KEYED: readonly Keyed[] = [
  { provider: "anthropic", env: "ANTHROPIC_API_KEY", cheap: /haiku/u },
  { provider: "openai", env: "OPENAI_API_KEY", cheap: /luna|mini|nano/u },
  { provider: "opencode", env: "OPENCODE_API_KEY", cheap: /free|luna|mini|haiku|flash/u },
  { provider: "openrouter", env: "OPENROUTER_API_KEY", cheap: /:free$|mini|flash|haiku/u },
];

describe.runIf(live)("the API engine against the real catalog and a real provider", () => {
  let rig: Rig;
  let providers: ModelsProvider[];

  beforeAll(async () => {
    rig = await startRig((link) => [
      apiEngine({ link, home: realpathSync(mkdtempSync("/tmp/nyte-live-home-")) }),
    ]);
    providers = await rig.published((listed) => listed.some((each) => each.id === "opencode"));
  }, SERVER_START_MS + TURN_MS);

  afterAll(async () => {
    await rig?.stop();
  });

  test("the real catalog lists api providers, and only one with a key lists models", () => {
    expect(providers.length).toBeGreaterThan(20);
    expect(providers.every((each) => each.kind === "api")).toBe(true);
    expect(providers.find((each) => each.id === "opencode")).toMatchObject({ kind: "api" });

    for (const each of providers) {
      expect(each.models.length > 0, each.id).toBe(each.configured);
    }
  });

  for (const keyed of KEYED) {
    test(
      `${keyed.provider} does a real turn that runs a tool on the server`,
      async (context) => {
        if ((process.env[keyed.env] ?? "") === "") context.skip(`${keyed.env} isn't set here.`);
        const provider = providers.find((each) => each.id === keyed.provider);
        const model = provider?.models.find(
          (each) => each.variant === undefined && keyed.cheap.test(each.id),
        );

        expect(provider, keyed.provider).toMatchObject({ configured: true });
        expect(model, `${keyed.provider} lists a cheap model`).toBeDefined();

        const token = `nyte-live-${randomBytes(4).toString("hex")}`;
        const { chat, events } = await rig.newChat({
          model: { provider: keyed.provider, id: model?.id ?? "" },
          folder: realpathSync(mkdtempSync("/tmp/nyte-live-")),
          thinking: "low",
        });
        const { landed, run } = await rig.ask(
          chat,
          events,
          `Run the shell command "echo ${token}" with the shell tool and reply with exactly what it printed.`,
        );

        console.log(`${keyed.provider}/${model?.id}:\n${landed.join("\n")}`);
        expect(run.status, run.error).toBe("completed");
        expect(landed.some((line) => line.startsWith("tool ok:") && line.includes(token))).toBe(
          true,
        );
        expect(landed.at(-1)).toContain(token);
      },
      TURN_MS,
    );
  }
});

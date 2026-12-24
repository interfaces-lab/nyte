import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { CODE_SKILL_SECTION, codeExtension } from "../../src/extensions/code.ts";
import { harnessEngine } from "../../src/harness/engine.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";
const TURN_MS = 5 * 60 * 1000;

const CHEAP = [
  { provider: "claude-code", model: /haiku/u },
  { provider: "codex-cli", model: /luna|mini/u },
] as const;

describe.runIf(live)("the code skill against the agents installed here", () => {
  const stopping = new AbortController();
  let scratch: string;
  let skill: string;
  let rig: Rig;
  let hosted: Promise<unknown>;
  let providers: ModelsProvider[];

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "nyte-code-skill-live-")));
    skill = join(scratch, "skills", "nyte-code", "SKILL.md");
    rig = await startRig((link) => [
      harnessEngine({ link, sections: [CODE_SKILL_SECTION], idleMs: 4000 }),
    ]);
    const host = extensionHost();
    const worker = dial(rig.test.engineSocket, { extension: host.service });

    host.add(
      codeExtension(join(scratch, "skills", "nyte-code"), (next) => {
        host.add(next);
      }),
    );
    hosted = host.register(worker, stopping.signal).finally(() => worker.close());
    providers = await rig.published((published) =>
      CHEAP.every((cheap) => published.some((provider) => provider.id === cheap.provider)),
    );
    for await (const { skills } of rig.server.watch("catalog.watch", {}, { signal: rig.signal })) {
      if (skills.some((listed) => listed.path === skill)) break;
    }
  }, SERVER_START_MS + TURN_MS);

  afterAll(async () => {
    stopping.abort();
    await hosted;
    await rig?.stop();
    rmSync(scratch, { recursive: true, force: true });
  });

  test.each(CHEAP)(
    "$provider names nyte code refs before a rename, and reads the skill it was pointed at",
    async (cheap) => {
      const listed = providers.find((provider) => provider.id === cheap.provider);
      const model = listed?.models.find((offered) => cheap.model.test(offered.id))?.id;

      expect(model, `${cheap.provider} lists a cheap model`).toBeDefined();
      const { chat, events } = await rig.newChat({
        model: { provider: cheap.provider, id: model ?? "" },
        thinking: "low",
        folder: mkdtempSync(join(scratch, "chat-")),
      });

      const first = await rig.ask(
        chat,
        events,
        "I am about to rename a function named handle that other files call. Change nothing and run nothing. Reply with only the one command you would run first to list what the rename touches.",
      );

      console.log(
        `${cheap.provider} (${model ?? ""}), asked what to run first:\n${first.landed.join("\n")}`,
      );
      expect(first.run.status, first.run.error).toBe("completed");
      expect(first.landed.at(-1)).toContain("nyte code refs");

      const second = await rig.ask(
        chat,
        events,
        "Read the skill file for that command now. Reply with only the exit code it gives for a partial answer.",
      );

      console.log(`${cheap.provider}, asked to read the skill:\n${second.landed.join("\n")}`);
      expect(second.run.status, second.run.error).toBe("completed");
      expect(second.landed.some((line) => line.includes(skill))).toBe(true);
      expect(second.landed.at(-1)).toMatch(/\b4\b/u);
    },
    2 * TURN_MS,
  );
});

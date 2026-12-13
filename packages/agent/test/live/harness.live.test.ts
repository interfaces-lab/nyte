import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ModelsProvider, StoreThinking } from "@nyte-ai/sdk/server";
import { harnessEngine } from "../../src/harness/engine.ts";
import { watchBlocked } from "../fixtures/harness-chats.ts";
import type { Blocked } from "../fixtures/harness-chats.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";

const TURN_MS = 5 * 60 * 1000;

interface Cheap {
  readonly provider: string;
  pick(provider: ModelsProvider): string | undefined;
  readonly thinking: StoreThinking;
  readonly why: string;
}

const CLAUDE: Cheap = {
  provider: "claude-code",
  pick: (provider) =>
    provider.models.find((model) => model.id === "haiku")?.id ??
    provider.models.find((model) => model.id.includes("haiku"))?.id,
  thinking: "low",
  why: "Haiku, the smallest and cheapest Claude model, at low effort.",
};

const CODEX: Cheap = {
  provider: "codex-cli",
  pick: (provider) =>
    provider.models.find((model) => model.id === "gpt-6-luna")?.id ??
    provider.models.find((model) => /luna|mini/u.test(model.id))?.id,
  thinking: "low",
  why: "GPT-6 Luna, which Codex calls its fast and affordable model, at low effort.",
};

const PI: Cheap = {
  provider: "pi-cli",
  pick: (provider) =>
    provider.models.find((model) => model.id === "anthropic/claude-haiku-5-5")?.id ??
    provider.models.find((model) => model.id === "openai/gpt-5.4-mini")?.id ??
    provider.models.find((model) => /haiku|mini/u.test(model.id))?.id,
  thinking: "low",
  why: "Claude Haiku 5.5 through Anthropic, else GPT-5.4 mini through OpenAI: the smallest of the providers Pi is signed in to, at low thinking.",
};

describe.runIf(live)("the harness engine against the agents installed here", () => {
  let rig: Rig;
  let blocked: Blocked;
  let providers: ModelsProvider[];
  const lines: string[] = [];

  beforeAll(async () => {
    rig = await startRig((link) => [harnessEngine({ link, log: (line) => lines.push(line) })]);
    blocked = watchBlocked(rig);
    providers = await rig.published((published) =>
      [CLAUDE, CODEX].every((cheap) =>
        published.some((provider) => provider.id === cheap.provider),
      ),
    );
  }, SERVER_START_MS + TURN_MS);

  const piListed = async (): Promise<string | undefined> => {
    await expect
      .poll(
        () =>
          rig.providers.published().providers.some((provider) => provider.id === "pi-cli") ||
          lines.some((line) => line.startsWith("Pi isn't listed")),
        { timeout: TURN_MS, interval: 200 },
      )
      .toBe(true);
    providers = rig.providers.published().providers;

    return providers.some((provider) => provider.id === "pi-cli")
      ? undefined
      : lines.filter((line) => line.startsWith("Pi")).join(" ");
  };

  afterAll(async () => {
    blocked.stop();
    await rig?.stop();
  });

  const chatWith = async (cheap: Cheap) => {
    const provider = providers.find((listed) => listed.id === cheap.provider);
    const model = provider === undefined ? undefined : cheap.pick(provider);

    expect(model, `${cheap.provider} lists a cheap model`).toBeDefined();
    const folder = realpathSync(mkdtempSync("/tmp/nyte-live-"));
    const { chat, events } = await rig.newChat({
      model: { provider: cheap.provider, id: model ?? "" },
      thinking: cheap.thinking,
      folder,
    });

    return { chat, events, folder };
  };

  const runsAShellCommand = async (cheap: Cheap): Promise<void> => {
    const token = `nyte-live-${randomBytes(4).toString("hex")}`;
    const { chat, events } = await chatWith(cheap);
    const { landed, run } = await rig.ask(
      chat,
      events,
      `Run the shell command "echo ${token}" with your shell tool and reply with exactly what it printed.`,
    );

    console.log(`${cheap.provider} (${cheap.why}):\n${landed.join("\n")}`);
    expect(run.status, run.error).toBe("completed");
    expect(
      landed.some(
        (line) => line.startsWith("assistant:") && line.includes(token) && line.includes("{"),
      ),
    ).toBe(true);
    expect(landed.some((line) => line.startsWith("tool ok:") && line.includes(token))).toBe(true);
    expect(landed.at(-1)).toContain(token);
    expect(blocked.records).toEqual([]);
  };

  const writesAFile = async (cheap: Cheap): Promise<void> => {
    const token = `nyte-live-${randomBytes(4).toString("hex")}`;
    const { chat, events, folder } = await chatWith(cheap);
    const { landed, run } = await rig.ask(
      chat,
      events,
      `Create the file nyte-live.txt in the current folder containing exactly "${token}", using your own file editing tool rather than the shell. Then reply with the word done.`,
    );

    console.log(`${cheap.provider} (${cheap.why}):\n${landed.join("\n")}`);
    expect(run.status, run.error).toBe("completed");
    expect(readFileSync(join(folder, "nyte-live.txt"), "utf8")).toContain(token);
    expect(landed.some((line) => line.startsWith("tool ok:"))).toBe(true);
    expect(blocked.records).toEqual([]);
  };

  test("Claude Code runs a shell command in full access", () => runsAShellCommand(CLAUDE), TURN_MS);

  test(
    "Claude Code writes a file with its own tool in full access",
    () => writesAFile(CLAUDE),
    TURN_MS,
  );

  test("Codex runs a shell command in full access", () => runsAShellCommand(CODEX), TURN_MS);

  test("Codex writes a file with its own tool in full access", () => writesAFile(CODEX), TURN_MS);

  test(
    "Pi runs a shell command in full access",
    async (context) => {
      const why = await piListed();

      if (why !== undefined) context.skip(`Pi isn't listed on this machine: ${why}`);
      await runsAShellCommand(PI);
    },
    TURN_MS * 2,
  );

  test(
    "a question Claude Code asks reaches the owner as a question, and the answer goes back",
    async () => {
      const { chat, events } = await chatWith(CLAUDE);
      const asked = blocked.next();
      const answered = asked.then((record) =>
        rig.server.call("activity.act", { id: record.id, action: record.actions?.[1]?.id }),
      );
      const { landed, run } = await rig.ask(
        chat,
        events,
        "Use your AskUserQuestion tool to ask me whether I prefer red or blue, as two options in that order. After I answer, reply with exactly the color I chose.",
      );

      await answered;
      console.log(`claude-code (${CLAUDE.why}):\n${landed.join("\n")}`);
      expect(run.status, run.error).toBe("completed");
      expect(await asked).toMatchObject({ kind: "question", chat });
      expect(landed.at(-1)?.toLowerCase()).toContain("blue");
    },
    TURN_MS,
  );
});

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StoreModel } from "@nyte-ai/sdk/server";
import { ANTIGRAVITY, OPENCODE } from "../src/acp/agents.ts";
import type { AcpAgent } from "../src/acp/agents.ts";
import { acpHarness } from "../src/acp/harness.ts";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import type { Link } from "../src/link.ts";
import { readAntigravityLimits } from "../src/plan-limits.ts";
import type { ProviderEngine } from "../src/providers/provider.ts";
import { claudeModel, codexModel, FAKE_ACP, FAKE_CLAUDE, FAKE_CODEX, readLog } from "./agents.ts";
import type { Sent } from "./agents.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import type { FakeClaude } from "./fixtures/fake-claude-query.ts";

export interface FakeAgent {
  readonly name: string;
  readonly model: StoreModel;
  readonly hang: string;
  last(): { readonly session: string; readonly text: string };
  interrupts(): number;
}

export interface FakeAgents {
  readonly dir: string;
  readonly fake: FakeClaude;
  readonly claude: FakeAgent;
  readonly codex: FakeAgent;
  readonly antigravity: FakeAgent;
  readonly openCode: FakeAgent;
  readonly familiar: readonly AcpAgent[];
  readonly acpFake: (
    id: string,
    name: string,
    env: Record<string, string>,
    base?: Partial<AcpAgent>,
  ) => AcpAgent;
  readonly acpAgent: (name: string, model: StoreModel) => FakeAgent;
  readonly acpCalls: (agent: string, method?: string) => Sent[];
  engines(link: Link, acp: readonly AcpAgent[], log: (line: string) => void): ProviderEngine[];
}

function promptText(message: Sent | undefined): string {
  const blocks = message?.params?.["prompt"];

  return Array.isArray(blocks)
    ? blocks.map((block: { text?: string }) => block.text ?? "").join("\n")
    : "";
}

export function createFakeAgents(): FakeAgents {
  const dir = mkdtempSync(join(tmpdir(), "nyte-agents-test-"));
  const codexLog = join(dir, "codex.jsonl");
  const acpLog = join(dir, "acp.jsonl");
  const fake = fakeClaude();
  const codexCalls = (method: string): Sent[] =>
    readLog(codexLog).filter((message) => message.method === method);
  const acpCalls = (agent: string, method?: string): Sent[] =>
    readLog(acpLog).filter(
      (message) => message.agent === agent && (method === undefined || message.method === method),
    );
  const acpFake: FakeAgents["acpFake"] = (id, name, env, base = {}) => ({
    ...base,
    id,
    name,
    command: process.execPath,
    args: [FAKE_ACP],
    env: {
      FAKE_ACP_NAME: id,
      FAKE_ACP_LOG: acpLog,
      FAKE_ACP_SESSIONS: join(dir, `${id}-sessions.json`),
      FAKE_ACP_RELEASE: join(dir, `${id}-release`),
      ...env,
    },
  });
  const acpAgent = (name: string, model: StoreModel): FakeAgent => ({
    name,
    model,
    hang: "hang",
    last() {
      const prompt = acpCalls(model.provider, "session/prompt").at(-1);

      return { session: String(prompt?.params?.["sessionId"]), text: promptText(prompt) };
    },
    interrupts: () => acpCalls(model.provider, "session/cancel").length,
  });

  return {
    dir,
    fake,
    acpFake,
    acpAgent,
    acpCalls,

    claude: {
      name: "Claude Code",
      model: claudeModel(),
      hang: "sleep a while",
      last() {
        const session = fake.sessions.at(-1);

        return { session: session?.id ?? "", text: session?.prompts.at(-1) ?? "" };
      },
      interrupts: () => fake.sessions.reduce((sum, session) => sum + session.interrupts, 0),
    },

    codex: {
      name: "Codex",
      model: codexModel(),
      hang: "sleep a while",
      last() {
        const { threadId, input } = codexCalls("turn/start").at(-1)?.params ?? {};
        const texts = Array.isArray(input) ? input.map((part: { text?: string }) => part.text) : [];

        return { session: String(threadId), text: texts.join("\n") };
      },
      interrupts: () => codexCalls("turn/interrupt").length,
    },

    antigravity: acpAgent("Antigravity", { provider: "antigravity", id: "m-fast" }),
    openCode: acpAgent("OpenCode", { provider: "opencode-acp", id: "oc/free" }),

    familiar: [
      acpFake(
        "antigravity",
        "Antigravity",
        { FAKE_ACP_MODELS: "session", FAKE_ACP_PERMISSION: "1", FAKE_ACP_FAKE_V2_VERSION: "1" },
        {
          ...ANTIGRAVITY,
          limits: { args: [FAKE_ACP, "usage"], read: readAntigravityLimits },
        },
      ),
      acpFake(
        "opencode-acp",
        "OpenCode",
        { FAKE_ACP_MODELS: "config", FAKE_ACP_PERMISSION: "1" },
        OPENCODE,
      ),
    ],

    engines: (link, acp, log) => [
      harnessEngine({
        env: { ...process.env, FAKE_CODEX_LOG: codexLog },
        harnesses: [
          claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 }),
          codex({ executable: FAKE_CODEX }),
        ],
        log,
      }),
      harnessEngine({ kind: "acp", link, harnesses: acp.map((agent) => acpHarness(agent)), log }),
    ],
  };
}

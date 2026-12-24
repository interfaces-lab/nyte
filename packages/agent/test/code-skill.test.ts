import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { Extension, StoreModel } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { apiEngine } from "../src/api/engine.ts";
import { CODE_SKILL_SECTION, CODE_SKILL_SETTING, codeExtension } from "../src/extensions/code.ts";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { claudeModel, codexModel, FAKE_CLAUDE, FAKE_CODEX, readLog, tempFolder } from "./agents.ts";
import { fakeProvider } from "./api/fake-provider.ts";
import type { FakeProvider } from "./api/fake-provider.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const scratch = mkdtempSync(join(tmpdir(), "nyte-code-skill-"));
const CODEX_LOG = join(scratch, "codex.jsonl");
const SKILL = join(scratch, "skills", "nyte-code", "SKILL.md");
const OWN_MODEL: StoreModel = { provider: "acme", id: "r-1" };

const fake = fakeClaude();
const stopping = new AbortController();
let acme: FakeProvider;
let catalogServer: HttpServer;
let rig: Rig;
let hosted: Promise<unknown>;

beforeAll(async () => {
  acme = await fakeProvider((asked) => ({ text: `heard: ${asked.said}` }));
  catalogServer = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        version: 1,
        providers: [
          {
            row: {
              id: OWN_MODEL.provider,
              name: "Acme",
              api: "openai-responses",
              signIn: [{ method: "api_key", env: ["ACME_KEY"] }],
            },
            models: [
              {
                id: OWN_MODEL.id,
                name: "R-1",
                api: "openai-responses",
                provider: "ignored",
                baseUrl: `${acme.url}/v1`,
                reasoning: true,
                input: ["text"],
                cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 100_000,
                maxTokens: 8000,
              },
            ],
          },
        ],
      }),
    );
  });
  await new Promise<void>((listening) => catalogServer.listen(0, "127.0.0.1", listening));
  const address = catalogServer.address();

  if (address === null || typeof address === "string") throw new Error("The catalog has no port.");
  writeFileSync(CODEX_LOG, "");
  rig = await startRig((link) => [
    apiEngine({
      link,
      home: join(scratch, "home"),
      env: { ACME_KEY: "sk-acme" },
      catalogUrl: `http://127.0.0.1:${address.port}/v1/catalog.json`,
      log: () => undefined,
    }),
    harnessEngine({
      link,
      sections: [CODE_SKILL_SECTION],
      env: { ...process.env, FAKE_CODEX_LOG: CODEX_LOG },
      harnesses: [
        claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 }),
        codex({ executable: FAKE_CODEX }),
      ],
      log: () => undefined,
    }),
  ]);

  const host = extensionHost();
  const worker = dial(rig.test.engineSocket, { extension: host.service });

  host.add(
    codeExtension(join(scratch, "skills", "nyte-code"), (next) => {
      host.add(next);
    }),
  );
  hosted = host.register(worker, stopping.signal).finally(() => worker.close());
  await rig.published((providers) =>
    [OWN_MODEL.provider, "claude-code", "codex-cli"].every((id) =>
      providers.some((provider) => provider.id === id),
    ),
  );
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await hosted;
  await rig?.stop();
  await acme.close();
  catalogServer.closeAllConnections();
  catalogServer.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function listed(wanted: boolean): Promise<void> {
  for await (const { skills } of rig.server.watch("catalog.watch", {}, { signal: rig.signal })) {
    if (skills.some((skill) => skill.name === "nyte-code" && skill.path === SKILL) === wanted) {
      return;
    }
  }

  throw new Error("catalog.watch ended before the skill's listing changed.");
}

type OpenChat = Awaited<ReturnType<Rig["newChat"]>>;

const chats = new Map<string, OpenChat>();

async function told(): Promise<{
  readonly own: string;
  readonly claude: unknown;
  readonly subagent: (type: string) => Promise<unknown>;
  readonly codex: Record<string, unknown>;
}> {
  const said = async (model: StoreModel): Promise<void> => {
    const open =
      chats.get(model.provider) ??
      (await rig.newChat({ model, folder: tempFolder(), title: "A chat" }));
    const { chat, events } = open;

    chats.set(model.provider, open);
    expect((await rig.ask(chat, events, "hello")).run.status).toBe("completed");
  };

  await said(OWN_MODEL);
  await said(claudeModel());
  writeFileSync(CODEX_LOG, "");
  await said(codexModel());

  return {
    own: acme.asked.at(-1)?.system ?? "",
    claude: fake.sessions.at(-1)?.options.systemPrompt,
    subagent: async (type) => {
      const hook = fake.sessions.at(-1)?.options.hooks?.SubagentStart?.[0]?.hooks[0];

      return hook?.(
        {
          hook_event_name: "SubagentStart",
          agent_id: "a1",
          agent_type: type,
          session_id: "s1",
          transcript_path: "",
          cwd: scratch,
        },
        undefined,
        { signal: stopping.signal },
      );
    },
    codex:
      readLog(CODEX_LOG).findLast(
        ({ method }) => method === "thread/start" || method === "thread/resume",
      )?.params ?? {},
  };
}

test("Nyte's own loop, Claude Code with its subagents, and Codex are each taught the command, and the switch takes it from all", async () => {
  await listed(true);
  const taught = await told();
  const section = /<0085-code\/skill>\n(?<text>[^]*)\n<\/0085-code\/skill>/u.exec(taught.own)
    ?.groups?.["text"];

  expect(section).toMatch(/^# Code by name: `nyte code`\n/u);
  expect(section?.endsWith(`: ${SKILL}`)).toBe(true);
  expect(taught.own).toContain(`\nIn ${join(scratch, "skills")}: nyte-code*\n</0090-skills>`);
  expect(taught.claude).toEqual({ type: "preset", preset: "claude_code", append: section });
  expect(await taught.subagent("general-purpose")).toEqual({
    hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: section },
  });
  expect(await taught.subagent("fork")).toEqual({});
  expect(taught.codex["developerInstructions"]).toBe(section);

  await rig.server.call("settings.set", { id: CODE_SKILL_SETTING, value: false });
  await listed(false);
  const untaught = await told();

  expect(untaught.own).not.toContain("nyte code");
  expect(untaught.own).not.toContain("nyte-code");
  expect(untaught.claude).toEqual({ type: "preset", preset: "claude_code" });
  expect(await untaught.subagent("general-purpose")).toEqual({});
  expect(untaught.codex).not.toHaveProperty("developerInstructions");
  expect(untaught.codex).toHaveProperty("threadId");

  await rig.server.call("settings.set", { id: CODE_SKILL_SETTING, value: true });
  await listed(true);
  expect((await told()).claude).toEqual({ type: "preset", preset: "claude_code", append: section });
});

test("the prompt says when to use the command and what it answers, and the skill has a line for every command", () => {
  let taught: Extension | undefined;
  const dir = join(scratch, "lines");

  codeExtension(dir, (next) => {
    taught = next;
  }).settings?.({ [CODE_SKILL_SETTING]: true });
  const section = taught?.manifest.prompts?.[0]?.text ?? "";
  const skill = readFileSync(join(dir, "SKILL.md"), "utf8");

  expect(
    [...section.matchAll(/`(?<command>[a-z]+) [<[][^`]*`: /gu)].map(
      (match) => match.groups?.["command"],
    ),
  ).toEqual(["show", "show", "move", "impls", "check"]);
  expect(section).toContain("in place of finding its line and reading around it");
  expect(section).toContain("Use it before you change or remove something");
  expect(section).toContain("\n    $ nyte code show Cache.Evict --refs\n");
  expect(section).toContain(
    "`complete` needs no confirming search; `partial` names what to search yourself. Use text search for strings, comments and config keys, and read a file whole when it is small or yours to rewrite.",
  );
  expect(section).toContain("\n`nyte test [<PATH>...]` prints only failed tests");
  expect(section).toContain("`nyte debug test --run <PATTERN> --break <FILE>:<L> --eval <EXPR>`");
  expect(Buffer.byteLength(section.replace(join(dir, "SKILL.md"), ""))).toBeLessThanOrEqual(1750);

  expect(
    [...skill.matchAll(/^- `nyte (?<command>[a-z]+ [a-z|]+)[ `]/gmu)].map(
      (match) => match.groups?.["command"],
    ),
  ).toEqual([
    ...[
      "show",
      "refs",
      "calls",
      "impls",
      "types",
      "def",
      "outline",
      "symbols",
      "check",
      "rename",
      "extract",
      "inline",
      "move",
      "signature",
      "fix",
      "implement",
      "generate",
      "actions",
      "act",
      "format",
      "imports",
      "deps",
      "upgrade",
      "tidy",
      "status",
    ].map((command) => `code ${command}`),
    "profile test",
    "profile top|peek|lines",
    "debug test",
    "debug test",
    "debug run",
    "debug test|run",
  ]);
  expect(skill).toContain("\n- `nyte test [<PATH>...]`: ");
  expect(skill).toContain("`nyte debug adapters --install js-debug` fetches it, once.");
  expect(skill).toMatch(
    /^---\nname: nyte-code\ndescription: [^\n]+\ndisable-model-invocation: true\n---\n/u,
  );
  expect(`${section}${skill}`).not.toMatch(/\u2014|!/u);
  expect(Buffer.byteLength(skill)).toBeLessThan(14_000);
});

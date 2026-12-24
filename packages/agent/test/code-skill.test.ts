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
    codex:
      readLog(CODEX_LOG).findLast(
        ({ method }) => method === "thread/start" || method === "thread/resume",
      )?.params ?? {},
  };
}

test("Nyte's own loop, Claude Code and Codex are each taught the command, and the switch takes it from all three", async () => {
  await listed(true);
  const taught = await told();
  const section = /<0085-code\/skill>\n(?<text>[^]*)\n<\/0085-code\/skill>/u.exec(taught.own)
    ?.groups?.["text"];

  expect(section).toMatch(/^`nyte code` in your shell asks language servers:\n/u);
  expect(section).toMatch(/ Reference, also for `fix`, [^\n]+: (?<path>\S+)$/u);
  expect(section?.endsWith(`: ${SKILL}`)).toBe(true);
  expect(taught.own).toContain(`\nIn ${join(scratch, "skills")}: nyte-code*\n</0090-skills>`);
  expect(taught.claude).toEqual({ type: "preset", preset: "claude_code", append: section });
  expect(taught.codex["developerInstructions"]).toBe(section);

  await rig.server.call("settings.set", { id: CODE_SKILL_SETTING, value: false });
  await listed(false);
  const untaught = await told();

  expect(untaught.own).not.toContain("nyte code");
  expect(untaught.own).not.toContain("nyte-code");
  expect(untaught.claude).toEqual({ type: "preset", preset: "claude_code" });
  expect(untaught.codex).not.toHaveProperty("developerInstructions");
  expect(untaught.codex).toHaveProperty("threadId");

  await rig.server.call("settings.set", { id: CODE_SKILL_SETTING, value: true });
  await listed(true);
  expect((await told()).claude).toEqual({ type: "preset", preset: "claude_code", append: section });
});

test("the skill has a line for every command, and the prompt is enough to run the ones it names", () => {
  const inPrompt = [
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
    "actions",
  ];
  const inSkillAlone = [
    "fix",
    "implement",
    "generate",
    "format",
    "imports",
    "deps",
    "upgrade",
    "tidy",
    "status",
  ];
  let taught: Extension | undefined;
  const dir = join(scratch, "lines");

  codeExtension(dir, (next) => {
    taught = next;
  }).settings?.({ [CODE_SKILL_SETTING]: true });
  const section = taught?.manifest.prompts?.[0]?.text ?? "";
  const skill = readFileSync(join(dir, "SKILL.md"), "utf8");
  const list = section.split("\n").filter((line) => line.startsWith("- "));
  const named = [...list.join("\n").matchAll(/^- `(?<command>[a-z]+)[ `]/gmu)].map(
    (match) => match.groups?.["command"],
  );

  expect(named).toEqual(inPrompt);
  expect(section).toContain("`act` does one");
  expect(section).toContain("\n`nyte test [<PATH>...]`: ");
  expect(section).toContain("\n`nyte profile test <PATH> --bench <PATTERN>`: ");
  expect(section).toContain(
    "\n`nyte debug test [<PATH>] --run <PATTERN> --break <FILE>:<L> --eval <EXPR>`: what a test holds at a line, with its callers and locals, in place of adding prints and running it again; `--log '<FILE>:<L>=x is {x}'` prints at every run of the line.\n",
  );
  expect(
    [...skill.matchAll(/^- `nyte (?<command>[a-z]+ [a-z|]+)[ `]/gmu)].map(
      (match) => match.groups?.["command"],
    ),
  ).toEqual([
    ...inPrompt.slice(0, -1).map((command) => `code ${command}`),
    ...inSkillAlone.slice(0, 3).map((command) => `code ${command}`),
    "code actions",
    "code act",
    ...inSkillAlone.slice(3).map((command) => `code ${command}`),
    "profile test",
    "profile top|peek|lines",
    "debug test",
    "debug test",
    "debug run",
    "debug test|run",
  ]);
  expect(section).toContain(
    ` Reference, also for ${inSkillAlone.map((command) => `\`${command}\``).join(", ")}: `,
  );
  expect(skill).toContain("\n- `nyte test [<PATH>...]`: ");
  expect(skill).toContain("`nyte debug adapters --install js-debug` fetches it, once.");
  expect(section).toContain("`server/cli/cli.go:env.report`");
  expect(section).toContain(
    "`complete` needs no confirming search, `partial` names what to search yourself, `unavailable` means the language server can't, as TypeScript's can't refactor beyond `rename`: search text or edit by hand, and don't retry.",
  );
  expect(section).toContain("Use text search for strings, comments and config keys.");
  expect(section).toContain(
    "Refactor with `rename` to `signature`, not the edit tool; `--plan` only prints the diff. Run `check` and `nyte test` on what you changed before you say done.",
  );
  expect(section).not.toMatch(/\bread\b/iu);
  expect(Buffer.byteLength(section.replace(join(dir, "SKILL.md"), ""))).toBeLessThanOrEqual(1950);
  expect(skill).toMatch(
    /^---\nname: nyte-code\ndescription: [^\n]+\ndisable-model-invocation: true\n---\n/u,
  );
  expect(`${section}${skill}`).not.toMatch(/\u2014|!/u);
  expect(Buffer.byteLength(skill)).toBeLessThan(14_000);
});

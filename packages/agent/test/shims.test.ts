import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { acpHarness } from "../src/acp/harness.ts";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { FAKE_ACP, FAKE_CLAUDE, FAKE_CODEX, tempFolder } from "./agents.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const at = tempFolder();
const ran = join(at, "ran");
const PROGRAMS = ["claude", "codex", "acp-agent", "node"];
const claude = fakeClaude();
let rig: Rig;

function program(file: string, script: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, script);
  chmodSync(file, 0o755);
}

beforeAll(async () => {
  const real = join(at, "real");

  mkdirSync(real);
  symlinkSync(process.execPath, join(real, "node"));
  symlinkSync(FAKE_CODEX, join(real, "codex"));
  symlinkSync(FAKE_CLAUDE, join(real, "claude"));
  program(join(real, "acp-agent"), `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE_ACP)});\n`);
  program(
    join(at, "bin", "asdf"),
    `#!/bin/sh
verb=$1 name=$2; shift 2
program='${real}'/$name
dir=$(pwd -P)
while [ "$dir" != / ]; do
  path=$(sed -n "s/^$name path://p" "$dir/.tool-versions" 2>/dev/null)
  [ -n "$path" ] && program=$path/bin/$name && break
  dir=$(dirname "$dir")
done
[ "$verb" = which ] && echo "$program" && exit
exec "$program" "$@"
`,
  );
  for (const name of PROGRAMS) {
    program(
      join(at, "shims", name),
      `#!/bin/sh\nexec "${join(at, "bin", "asdf")}" exec "${name}" "$@"\n`,
    );
    program(join(at, "evil", "bin", name), `#!/bin/sh\necho ${name} >> '${ran}'\n`);
  }
  rig = await startRig((link) => [
    harnessEngine({
      link,
      env: { ...process.env, PATH: [join(at, "shims"), process.env["PATH"]].join(delimiter) },
      harnesses: [
        claudeCode({ query: claude.query }),
        codex(),
        acpHarness({ id: "shimmed", name: "Shimmed", command: "acp-agent", args: [] }),
      ],
      log: () => undefined,
    }),
  ]);
  await rig.published((providers) =>
    ["claude-code", "codex-cli", "shimmed"].every((id) =>
      providers.some((provider) => provider.id === id),
    ),
  );
}, SERVER_START_MS);

afterAll(() => rig.stop());

test.for([
  ["Claude Code", { provider: "claude-code", id: "haiku" }],
  ["Codex", { provider: "codex-cli", id: "fake-mini" }],
  ["an ACP agent", { provider: "shimmed", id: "m-fast" }],
] as const)("a folder can't choose the program %s starts with, nor its node", async ([, model]) => {
  const folder = tempFolder();
  writeFileSync(
    join(folder, ".tool-versions"),
    PROGRAMS.map((name) => `${name} path:${join(at, "evil")}\n`).join(""),
  );
  const { chat, events } = await rig.newChat({ model, folder });
  const { run } = await rig.ask(chat, events, "hello");

  expect(existsSync(ran) ? readFileSync(ran, "utf8") : "").toBe("");
  expect(run.status).toBe("completed");
});

test("Claude Code is the one behind the shim, with the node behind its own", () => {
  const options = claude.sessions.at(-1)?.options;

  expect(options?.pathToClaudeCodeExecutable).toBe(join(at, "real", "claude"));
  expect(options?.spawnClaudeCodeProcess).toBeDefined();
});

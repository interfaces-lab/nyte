import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { dev } from "@nyte-ai/core";
import { afterAll } from "vitest";

if (process.env.NYTE_DEV === undefined) dev.off();

const AGENT_COMMANDS = [
  "agy",
  "grok",
  "kiro-cli",
  "fx",
  "devin",
  "copilot",
  "kimi",
  "droid",
  "opencode",
  "claude-agent-acp",
  "glm-acp-agent",
  "vibe-acp",
  "omp",
];

const shadow = mkdtempSync(join(tmpdir(), "nyte-host-agents-"));

for (const command of AGENT_COMMANDS) {
  writeFileSync(join(shadow, command), "#!/bin/sh\nexit 127\n");
  chmodSync(join(shadow, command), 0o755);
}

process.env.PATH = [shadow, process.env.PATH ?? ""].join(delimiter);

afterAll(() => rmSync(shadow, { recursive: true, force: true }));

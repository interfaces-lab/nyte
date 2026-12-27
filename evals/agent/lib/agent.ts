import { existsSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ClaudeSession } from "./claude.ts";
import type { ClaudeOptions } from "./claude.ts";
import { systemPrompt } from "./prompt.ts";
import { sandboxed, sandboxedReplay } from "./sandbox.ts";
import { MAIN_AGENT } from "./setup.ts";
import type { AgentSetup } from "./setup.ts";

const SERVER = path.join(import.meta.dirname, "../tools/server.ts");

/** Starts an agent with Nyte's prompt and tools, and keeps its files in the control folder. */
export function startAgent(
  setup: AgentSetup,
  listeners: Pick<ClaudeOptions, "onText" | "onCall"> = {},
): ClaudeSession {
  const file = (suffix: string): string => path.join(setup.control, `${setup.agent}.${suffix}`);
  const promptFile = file("prompt.md");
  const setupFile = file("setup.json");
  const mcpFile = file("mcp.json");
  const server = path.join(setup.control, "server.ts");
  if (!existsSync(server)) symlinkSync(SERVER, server);
  const wrap = setup.history === undefined ? sandboxed : sandboxedReplay;
  const [command, ...args] = wrap(process.execPath, [server]);
  const env = { NYTE_SETUP: setupFile, NYTE_TRACE: setup.trace };
  writeFileSync(promptFile, systemPrompt(setup));
  writeFileSync(setupFile, JSON.stringify(setup, null, 2));
  writeFileSync(mcpFile, JSON.stringify({ mcpServers: { nyte: { command, args, env } } }));
  return new ClaudeSession({
    folder: setup.folder,
    model: setup.model,
    effort: setup.effort,
    promptFile,
    mcpFile,
    transcript: file("transcript.jsonl"),
    history: setup.agent === MAIN_AGENT ? setup.history : undefined,
    ...listeners,
  });
}

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import type { ModelInfo, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseJson, withTimeout } from "../read.ts";
import type { ClaudeQuery, ClaudeRun } from "./claude-code.ts";
import { claudeEnv } from "./claude-env.ts";

const START_TIMEOUT_MS = 60_000;

const PROBE_SETTINGS = {
  disableAllHooks: true,
  disableClaudeAiConnectors: true,
} as const;

/** Starts Claude Code without a prompt, reads from it, and closes it. */
export async function probeClaude<Read>(
  query: ClaudeQuery,
  claude: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  read: (run: ClaudeRun, models: readonly ModelInfo[]) => Promise<Read>,
): Promise<Read> {
  const keepAliveDeferred = Promise.withResolvers<void>();
  const run = query({
    prompt: (async function* (): AsyncGenerator<SDKUserMessage> {
      await keepAliveDeferred.promise;
      yield* [];
    })(),
    options: {
      pathToClaudeCodeExecutable: claude,
      cwd: env["HOME"] ?? os.homedir(),
      env: claudeEnv(env, {
        ENABLE_CLAUDEAI_MCP_SERVERS: "false",
        FORCE_CODE_TERMINAL: undefined,
        CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
        CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
      }),
      persistSession: false,
      settings: PROBE_SETTINGS,
      allowedTools: [],
      mcpServers: {},
      ...(hasManagedMcpConfig() ? {} : { strictMcpConfig: true }),
      stderr: () => {},
    },
  });

  const initPromise = run.initializationResult();

  void initPromise.catch(() => undefined);

  try {
    const { models } = await withTimeout(
      initPromise,
      START_TIMEOUT_MS,
      `Claude Code didn't answer in ${START_TIMEOUT_MS / 1000} s.`,
      signal,
    );

    return await read(run, models);
  } finally {
    keepAliveDeferred.resolve();
    run.close();
  }
}

function hasManagedMcpConfig(): boolean {
  const managedMcpPath =
    process.platform === "darwin"
      ? "/Library/Application Support/ClaudeCode/managed-mcp.json"
      : process.platform === "win32"
        ? String.raw`C:\Program Files\ClaudeCode\managed-mcp.json`
        : "/etc/claude-code/managed-mcp.json";

  return existsSync(managedMcpPath);
}

const STATUS_TIMEOUT_MS = 15_000;

/** Whether Claude Code is signed in, or undefined when it doesn't say. */
export function checkAuthStatus(
  claude: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<boolean | undefined> {
  return new Promise((resolve) => {
    execFile(
      claude,
      ["auth", "status"],
      {
        cwd: env["HOME"] ?? os.homedir(),
        env: claudeEnv(env),
        signal,
        timeout: STATUS_TIMEOUT_MS,
      },
      (_error, stdout) => {
        const loggedIn = parseJson(stdout)?.["loggedIn"];

        resolve(typeof loggedIn === "boolean" ? loggedIn : undefined);
      },
    );
  });
}

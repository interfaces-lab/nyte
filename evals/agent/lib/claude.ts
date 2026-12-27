import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const KEPT_VARIABLES = new Set(["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"]);
const CLOSE_MS = 10_000;

/** What a Claude Code process is started with. */
export interface ClaudeOptions {
  readonly folder: string;
  readonly model: string;
  readonly effort?: string;
  readonly promptFile: string;
  readonly mcpFile: string;
  readonly transcript: string;
  /** A session file whose conversation goes on; it is read, never written. */
  readonly history?: string;
  readonly onText?: (text: string) => void;
  readonly onCall?: () => void;
}

/** How one turn ended. */
export interface TurnResult {
  readonly text: string;
  readonly costUsd: number;
}

interface StreamLine {
  readonly type?: string;
  readonly subtype?: string;
  readonly result?: string;
  readonly is_error?: boolean;
  readonly total_cost_usd?: number;
  readonly parent_tool_use_id?: string | null;
  readonly tools?: readonly string[];
  readonly mcp_servers?: readonly { readonly name: string; readonly status: string }[];
  readonly message?: { readonly content?: readonly { type: string; text?: string }[] };
}

/** Claude Code or its API failed, so the attempt says nothing about the agent. */
export class ClaudeError extends Error {}

/** The variables of this process, without those that change a nested Claude Code or tell of the run. */
export function cleanEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined ||
      (/^(?:CLAUDE|ANTHROPIC_|MCP_|NYTE_|AI_AGENT|npm_|INIT_CWD$|OLDPWD$|_$)/u.test(name) &&
        !KEPT_VARIABLES.has(name))
        ? []
        : [[name, value] as const],
    ),
  );
}

const live = new Set<ClaudeSession>();

/** Ends every session of this process, for when the run is interrupted. */
export async function closeSessions(): Promise<void> {
  await Promise.all([...live].map((session) => session.close()));
}

/** A Claude Code process that keeps one conversation and takes a message at a time. */
export class ClaudeSession {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly exited: Promise<void>;
  private waiting: PromiseWithResolvers<TurnResult> | undefined;
  private failure: Error | undefined;
  private stderr = "";
  private spentUsd = 0;

  constructor(options: ClaudeOptions) {
    this.child = spawn("claude", claudeArguments(options), {
      cwd: options.folder,
      detached: true,
      env: {
        ...cleanEnvironment(),
        ENABLE_TOOL_SEARCH: "false",
        CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY: "64",
        MCP_TOOL_TIMEOUT: "3600000",
        MAX_MCP_OUTPUT_TOKENS: "200000",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      },
    });
    live.add(this);
    this.exited = new Promise((resolve) => {
      this.child.once("error", (error) => {
        this.fail(new ClaudeError(`claude didn't start: ${error.message}`));
        live.delete(this);
        resolve();
      });
      this.child.once("close", (code) => {
        this.fail(new ClaudeError(`claude ended with code ${code}. ${this.stderr.trim()}`));
        live.delete(this);
        resolve();
      });
    });
    this.child.stdin.on("error", () => undefined);
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-2000);
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      appendFileSync(options.transcript, `${line}\n`);
      this.take(line, options);
    });
  }

  /** Sends a message and resolves once the agent has answered it. */
  async say(text: string): Promise<TurnResult> {
    if (this.failure !== undefined) throw this.failure;
    this.waiting = Promise.withResolvers<TurnResult>();
    const message = { type: "user", message: { role: "user", content: text } };
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
    return this.waiting.promise;
  }

  /** Ends the process and what it started; a turn still going is rejected with the reason. */
  async close(reason = new Error("The session was closed.")): Promise<void> {
    const isBusy = this.waiting !== undefined;
    this.fail(reason);
    this.child.stdin.end();
    if (isBusy) this.signal("SIGTERM");
    if (await this.exitsWithin(CLOSE_MS)) return;
    this.signal("SIGTERM");
    if (await this.exitsWithin(CLOSE_MS)) return;
    this.signal("SIGKILL");
    await this.exited;
  }

  private async exitsWithin(ms: number): Promise<boolean> {
    const timer = new AbortController();
    const late = delay(ms, false, { signal: timer.signal }).catch(() => false);
    const isExited = await Promise.race([this.exited.then(() => true), late]);
    timer.abort();
    return isExited;
  }

  private signal(signal: NodeJS.Signals): void {
    if (this.child.pid === undefined) return;
    try {
      process.kill(-this.child.pid, signal);
    } catch {
      this.child.kill(signal);
    }
  }

  private fail(error: Error): void {
    this.failure ??= error;
    this.waiting?.reject(this.failure);
    this.waiting = undefined;
  }

  private take(line: string, options: ClaudeOptions): void {
    const event: StreamLine = JSON.parse(line);
    if (event.type === "system" && event.subtype === "init") {
      const problem = initProblem(event);
      if (problem !== undefined) this.fail(new ClaudeError(problem));
    } else if (event.type === "assistant") {
      for (const part of event.message?.content ?? []) {
        if (part.type === "text" && part.text) options.onText?.(part.text);
        if (part.type === "tool_use") options.onCall?.();
      }
    } else if (event.type === "result") {
      if (event.is_error === true || event.result === undefined) {
        this.fail(new ClaudeError(event.result ?? `claude ended the turn: ${event.subtype}`));
        return;
      }
      const total = event.total_cost_usd ?? this.spentUsd;
      this.waiting?.resolve({ text: event.result, costUsd: total - this.spentUsd });
      this.waiting = undefined;
      this.spentUsd = total;
    }
  }
}

function claudeArguments(options: ClaudeOptions): string[] {
  return [
    "-p",
    "--model",
    options.model,
    ...(options.effort === undefined ? [] : ["--effort", options.effort]),
    "--tools",
    "",
    "--system-prompt-file",
    options.promptFile,
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--mcp-config",
    options.mcpFile,
    "--dangerously-skip-permissions",
    "--disable-slash-commands",
    "--no-session-persistence",
    ...(options.history === undefined ? [] : ["--resume", options.history]),
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
  ];
}

function initProblem({ tools = [], mcp_servers: servers = [] }: StreamLine): string | undefined {
  const foreign = tools.filter((tool) => !tool.startsWith("mcp__nyte__"));
  if (foreign.length > 0) return `Claude Code offers tools of its own: ${foreign.join(", ")}`;
  if (tools.length === 0) return `The tool server didn't start: ${JSON.stringify(servers)}`;
  return undefined;
}

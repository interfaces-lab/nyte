import { randomUUID } from "node:crypto";
import type { ChatsEntry, IdChat, IdEntry, StoreThinking, StoreUsage } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";
import type { NormalizedToolCall } from "./antigravity-protocol.ts";
import { AcpRpcError, readRecord, readString } from "./protocol.ts";
import type { AcpClient, AcpConfigOption, AcpContentBlock, AcpPromptResult } from "./protocol.ts";

export interface SessionCheckpoint {
  readonly sessionId: string;
  readonly cwd: string;
  readonly lastEntry?: IdEntry;
  readonly broken?: boolean;
}

export interface TurnStreamState {
  readonly turn: Turn;
  readonly signal: AbortSignal;
  textItemId: string;
  thoughtItemId: string;
  textBuf: string;
  thoughtBuf: string;
  readonly tools: Map<string, NormalizedToolCall>;
  readonly committedTools: Set<string>;
  readonly streamedToolLengths: Map<string, number>;
  /** The name and input each running tool was last shown with, so the run shows it while it runs. */
  readonly shownTools: Map<string, string>;
  usage: StoreUsage | undefined;
  pendingInteractions: number;
  lastActivityTick: number;
  writeChain: Promise<void>;
  steeredSinceUsage: boolean;
}

function checkpointBlobName(chatId: IdChat): string {
  return `antigravity/sessions/${chatId}`;
}

export async function readSessionCheckpoint(
  link: Link | undefined,
  chatId: IdChat,
  signal?: AbortSignal,
): Promise<SessionCheckpoint | undefined> {
  if (link === undefined) return undefined;
  try {
    const server = await link.server(signal);
    const blob = await server.call("blobs.read", { name: checkpointBlobName(chatId) }, { signal });
    if (blob.value === undefined) return undefined;
    const parsed = readRecord(JSON.parse(blob.value));
    if (parsed === undefined) return undefined;
    const sessionId = readString(parsed.sessionId);
    const cwd = readString(parsed.cwd);
    if (!sessionId || !cwd) return undefined;
    return {
      sessionId,
      cwd,
      lastEntry: readString(parsed.lastEntry),
      broken: parsed.broken === true,
    };
  } catch {
    return undefined;
  }
}

export async function writeSessionCheckpoint(
  link: Link | undefined,
  chatId: IdChat,
  checkpoint: SessionCheckpoint,
): Promise<void> {
  if (link === undefined) return;
  const server = await link.server().catch(() => undefined);
  if (server === undefined) return;
  await server
    .call("blobs.write", {
      name: checkpointBlobName(chatId),
      value: JSON.stringify(checkpoint),
    })
    .catch(() => undefined);
}

export function makeTurnStreamState(turn: Turn, signal: AbortSignal): TurnStreamState {
  return {
    turn,
    signal,
    textItemId: `text_${randomUUID()}`,
    thoughtItemId: `thought_${randomUUID()}`,
    textBuf: "",
    thoughtBuf: "",
    tools: new Map(),
    committedTools: new Set(),
    streamedToolLengths: new Map(),
    shownTools: new Map(),
    usage: undefined,
    pendingInteractions: 0,
    lastActivityTick: 0,
    writeChain: Promise.resolve(),
    steeredSinceUsage: false,
  };
}

export function formatReplayTranscript(entries: readonly ChatsEntry[]): string {
  const lines: string[] = [
    "Previous conversation context from this chat (continue naturally from here):",
  ];
  for (const entry of entries) {
    if (entry.message.role === "compaction") {
      lines.push(`[Summary]: ${joinText(entry.message)}`);
      continue;
    }
    if (entry.message.role === "user") {
      const text = joinText(entry.message).trim();
      if (text.length > 0) lines.push(`User: ${text}`);
      continue;
    }
    if (entry.message.role === "assistant") {
      const text = joinText(entry.message).trim();
      if (text.length > 0) lines.push(`Assistant: ${text}`);
      continue;
    }
    if (entry.message.role === "tool") {
      const name = entry.message.name ?? "tool";
      const text = joinText(entry.message).trim();
      if (text.length > 0) {
        const clipped = text.length > 1000 ? `${text.slice(0, 1000)}...` : text;
        lines.push(`Tool (${name}): ${clipped}`);
      }
    }
  }
  return lines.join("\n\n");
}

export function historyContinuesFrom(
  history: readonly ChatsEntry[],
  inputId: IdEntry,
  lastEntry: IdEntry | undefined,
): boolean {
  if (lastEntry === undefined) return false;
  const inputIdx = history.findLastIndex((entry) => entry.id === inputId);
  if (inputIdx <= 0) return false;
  return history[inputIdx - 1]?.id === lastEntry;
}

export function resolveThinkingValue(
  requested: StoreThinking | undefined,
  option: AcpConfigOption | undefined,
): string | undefined {
  if (requested === undefined || option?.options === undefined || option.options.length === 0) {
    return undefined;
  }
  const available = option.options.map((item) => item.value);
  const exact = available.find((val) => val.toLowerCase() === requested.toLowerCase());
  if (exact !== undefined) return exact;
  if (requested === "xhigh" || requested === "max") {
    return available.find((val) => val.toLowerCase() === "high") ?? available.at(-1);
  }
  if (requested === "minimal" || requested === "off") {
    return available.find((val) => val.toLowerCase() === "low") ?? available[0];
  }
  return undefined;
}

export function addUsage(base: StoreUsage | undefined, next: StoreUsage): StoreUsage {
  if (base === undefined) return next;
  return {
    input: (base.input ?? 0) + (next.input ?? 0) || undefined,
    output: (base.output ?? 0) + (next.output ?? 0) || undefined,
    cache_read: (base.cache_read ?? 0) + (next.cache_read ?? 0) || undefined,
    cache_write: (base.cache_write ?? 0) + (next.cache_write ?? 0) || undefined,
    cost: (base.cost ?? 0) + (next.cost ?? 0) || undefined,
  };
}

export function extractUsageFromPromptResult(result: {
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly cachedReadTokens?: number;
    readonly cachedWriteTokens?: number;
  };
}): StoreUsage | undefined {
  const u = result.usage;
  if (u === undefined) return undefined;
  const usage: StoreUsage = {
    input: u.inputTokens,
    output: u.outputTokens,
    cache_read: u.cachedReadTokens,
    cache_write: u.cachedWriteTokens,
  };
  if (
    usage.input === undefined &&
    usage.output === undefined &&
    usage.cache_read === undefined &&
    usage.cache_write === undefined
  ) {
    return undefined;
  }
  return usage;
}

export interface SessionConfigTarget {
  readonly client: AcpClient;
  readonly sessionId: string;
  readonly configOptions: readonly AcpConfigOption[];
  currentModelId?: string;
  currentThinking?: string;
}

export async function syncSessionConfig(
  session: SessionConfigTarget,
  turn: Turn,
  signal: AbortSignal,
): Promise<void> {
  const wantedModel = turn.model?.id;
  if (wantedModel !== undefined && wantedModel !== session.currentModelId) {
    const modelOpt = session.configOptions.find((o) => o.id === "model" || o.category === "model");
    try {
      if (modelOpt !== undefined) {
        await session.client.request(
          "session/set_config_option",
          { sessionId: session.sessionId, configId: modelOpt.id, value: wantedModel },
          { timeoutMs: 30_000, signal },
        );
      } else {
        await session.client.request(
          "session/set_model",
          { sessionId: session.sessionId, modelId: wantedModel },
          { timeoutMs: 30_000, signal },
        );
      }
      session.currentModelId = wantedModel;
    } catch (error) {
      if (!(error instanceof AcpRpcError && error.code === -32_601)) throw error;
    }
  }

  const thoughtOpt = session.configOptions.find(
    (o) => o.id === "thought_level" || o.category === "thought_level",
  );
  const wantedThinking = resolveThinkingValue(turn.thinking, thoughtOpt);
  if (
    thoughtOpt !== undefined &&
    wantedThinking !== undefined &&
    wantedThinking !== session.currentThinking
  ) {
    await session.client
      .request(
        "session/set_config_option",
        { sessionId: session.sessionId, configId: thoughtOpt.id, value: wantedThinking },
        { timeoutMs: 30_000, signal },
      )
      .then(() => {
        session.currentThinking = wantedThinking;
      })
      .catch(() => undefined);
  }
}

/**
 * Sends a prompt and resolves with the agent's answer, or rejects once the agent has been silent
 * for `inactivityLimitMs`. Stopping it is the caller's: cancel the session, or kill the agent.
 */
export async function runPromptWithWatchdog(options: {
  readonly client: AcpClient;
  readonly sessionId: string;
  readonly state: TurnStreamState;
  readonly blocks: readonly AcpContentBlock[];
  readonly inactivityLimitMs: number;
  readonly tickMs: number;
}): Promise<AcpPromptResult> {
  const watchdogAbort = new AbortController();
  let idleMs = 0;

  const interval = setInterval(() => {
    if (options.state.pendingInteractions > 0) {
      idleMs = 0;
      return;
    }
    const hasRunningTool = [...options.state.tools.values()].some(
      (tool) => tool.status === "pending" || tool.status === "in_progress",
    );
    if (hasRunningTool) {
      idleMs = 0;
      return;
    }
    if (options.state.lastActivityTick === 0) {
      options.state.lastActivityTick = 1;
      idleMs = 0;
      return;
    }
    idleMs += options.tickMs;
    if (idleMs >= options.inactivityLimitMs) {
      watchdogAbort.abort(
        new Error("Antigravity stopped responding after 15 minutes of inactivity."),
      );
    }
  }, options.tickMs);

  try {
    return await options.client.prompt(
      { sessionId: options.sessionId, prompt: options.blocks },
      { signal: watchdogAbort.signal },
    );
  } finally {
    clearInterval(interval);
  }
}

import { setTimeout as sleep } from "node:timers/promises";
import { RunFailure } from "../run-failure.ts";
import type {
  AssistantMessage,
  Failure,
  Message,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
} from "./types.ts";

export interface LoopHost {
  respond(transcript: readonly Message[], signal: AbortSignal): Promise<AssistantMessage>;
  retrying(attempt: number, delayMs: number, reason: string): void;
  save(message: AssistantMessage): Promise<void>;
  callTool(call: ToolCallPart, signal: AbortSignal): Promise<ToolResultMessage>;
  refuseTool(call: ToolCallPart, reason: string): Promise<ToolResultMessage>;
  takeSteered(): Promise<readonly UserMessage[]>;
  compact?(signal: AbortSignal): Promise<Message[]>;
}

export interface Clock {
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface LoopOptions {
  readonly contextWindow?: number;
  readonly sequentialTools?: ReadonlySet<string>;
  readonly clock?: Clock;
}

export const RETRY_BUDGET_MS = 5 * 60_000;
const INITIAL_RETRY_DELAY_MS = 2000;
const MAX_RETRY_DELAY_MS = 60_000;
const COMPACT_THRESHOLD_RATIO = 0.85;
const CUT_OFF_TOOL_CALL_REASON =
  "This call was not run: the response reached its output limit, so the call's input may be cut off. Make the call again with a shorter input.";

const defaultClock: Clock = {
  now: () => performance.now(),
  sleep: (ms, signal) => sleep(ms, undefined, { signal }),
};

function computeRetryDelayMs(
  failure: Failure,
  attempt: number,
  elapsedMs: number,
): number | undefined {
  const retryable =
    failure.class === "rate_limit" ||
    failure.class === "overloaded" ||
    failure.class === "network" ||
    (failure.class === "provider" && (failure.status === undefined || failure.status >= 500));
  if (!retryable) return undefined;
  const backoffMs = Math.min(INITIAL_RETRY_DELAY_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
  const delayMs = Math.max(failure.retryAfterMs ?? 0, backoffMs);
  return elapsedMs + delayMs > RETRY_BUDGET_MS ? undefined : delayMs;
}

async function respondWithRetries(
  transcript: readonly Message[],
  host: LoopHost,
  signal: AbortSignal,
  clock: Clock,
): Promise<AssistantMessage> {
  const startedAtMs = clock.now();

  for (let attempt = 1; ; attempt += 1) {
    const message = await host.respond(transcript, signal);
    signal.throwIfAborted();
    const { failure } = message;
    if (failure === undefined) return message;
    const delayMs = computeRetryDelayMs(failure, attempt, clock.now() - startedAtMs);
    if (delayMs === undefined) return message;
    host.retrying(attempt, delayMs, failure.message);
    await clock.sleep(delayMs, signal).catch(() => signal.throwIfAborted());
  }
}

export async function runLoop(
  history: readonly Message[],
  host: LoopHost,
  signal: AbortSignal,
  options: LoopOptions = {},
): Promise<Message[]> {
  let transcript = [...history];
  let compactedForThisResponse = false;
  let shouldCompactBeforeNext = false;
  const added: Message[] = [];

  // WARNING: A run the server stopped after it saved its answer comes back with that answer last. Asking again would answer it twice, and Anthropic refuses a chat that ends in the model's own message.
  const last = history.at(-1);

  if (last?.role === "assistant" && last.content.every((part) => part.type !== "tool_call")) {
    return added;
  }

  for (;;) {
    signal.throwIfAborted();
    if (shouldCompactBeforeNext && host.compact !== undefined) {
      transcript = await host.compact(signal);
      compactedForThisResponse = true;
      shouldCompactBeforeNext = false;
    }
    const message = await respondWithRetries(
      transcript,
      host,
      signal,
      options.clock ?? defaultClock,
    );
    signal.throwIfAborted();
    const { failure } = message;
    if (failure?.class === "context_window") {
      if (host.compact !== undefined && !compactedForThisResponse) {
        transcript = await host.compact(signal);
        compactedForThisResponse = true;
        continue;
      }
      throw new RunFailure(
        "context_window",
        `The chat doesn't fit in the model's context window, even shortened. Start a new chat to go on. The provider said: ${failure.message}`,
      );
    }
    if (failure !== undefined) {
      throw new RunFailure(failure.class, failure.message, failure.resetsAt);
    }
    const hasNoVisibleContent = message.content.every((part) =>
      part.type === "text"
        ? part.text.trim() === ""
        : part.type === "thinking" && part.text.trim() === "" && part.redacted !== true,
    );
    if (hasNoVisibleContent) {
      if (added.length === 0) throw new RunFailure("provider", "The model answered with nothing.");
      return added;
    }
    await host.save(message);
    compactedForThisResponse = false;
    const { usage } = message;
    const totalTokens = usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
    shouldCompactBeforeNext =
      options.contextWindow !== undefined &&
      totalTokens > options.contextWindow * COMPACT_THRESHOLD_RATIO;
    const toolCalls = message.content.filter((part) => part.type === "tool_call");
    const runCall = (call: ToolCallPart): Promise<ToolResultMessage> => {
      if (message.stop === "length") return host.refuseTool(call, CUT_OFF_TOOL_CALL_REASON);
      if (call.inputError !== undefined) return host.refuseTool(call, call.inputError);
      return host.callTool(call, signal);
    };
    const results = toolCalls.some((call) => options.sequentialTools?.has(call.name))
      ? await runInOrder(toolCalls, runCall, signal)
      : await Promise.all(toolCalls.map(runCall));
    const steered = await host.takeSteered();
    const step = [message, ...results, ...steered];
    transcript.push(...step);
    added.push(...step);
    if (results.length === 0 && steered.length === 0) return added;
  }
}

async function runInOrder(
  calls: readonly ToolCallPart[],
  runCall: (call: ToolCallPart) => Promise<ToolResultMessage>,
  signal: AbortSignal,
): Promise<ToolResultMessage[]> {
  const results: ToolResultMessage[] = [];
  for (const call of calls) {
    signal.throwIfAborted();
    results.push(await runCall(call));
  }
  return results;
}

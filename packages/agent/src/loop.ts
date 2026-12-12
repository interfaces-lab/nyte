import type {
  AssistantMessage,
  AssistantMessageEvent,
  Message,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from "@nyte-ai/ai/types";
import { setTimeout as sleep } from "node:timers/promises";
import { classifyAssistantFailure, retryCanHelp } from "@nyte-ai/ai/utils/failure";
import { overflowsContext } from "@nyte-ai/ai/utils/overflow";
import { assistantRetryDelayMs } from "@nyte-ai/ai/utils/retry";
import { RunFailure } from "./run-failure.ts";

/** Text a response has produced so far, to show before the message is saved. */
export interface LoopDelta {
  readonly kind: "text" | "thinking";
  /** Which of the response's content blocks the text belongs to. */
  readonly contentIndex: number;
  readonly text: string;
}

/**
 * Everything the loop needs from where it runs. The loop only decides what comes next: the host
 * calls the model, shows and saves what it says, runs its tools and brings what the owner steered
 * in.
 */
export interface LoopHost {
  /**
   * Starts one response to the transcript. A failure ends the stream with an `error` event; an
   * aborted signal ends it the same way.
   */
  respond(
    transcript: readonly Message[],
    signal: AbortSignal,
  ): AsyncIterable<AssistantMessageEvent>;
  show(delta: LoopDelta): void;
  /** Says a failed response will be asked for again after `delayMs`, and why. */
  retrying(attempt: number, delayMs: number, error: string): void;
  /** Saves a finished response, before any of its tools run. */
  save(message: AssistantMessage): Promise<void>;
  /**
   * Runs one of the saved response's tool calls. A tool that fails resolves with an error result.
   * A response's calls are started together, so this is called again before it has resolved.
   */
  callTool(call: ToolCall, signal: AbortSignal): Promise<ToolResultMessage>;
  /** Records why a saved call was not run, as its error result. */
  refuseTool(call: ToolCall, reason: string): Promise<ToolResultMessage>;
  /** Takes the messages steered in since the last step. */
  takeSteered(): Promise<readonly UserMessage[]>;
  /**
   * Shortens a transcript that has outgrown the model: saves a summary and resolves with the
   * transcript to go on from. Called between steps, never with a tool call open. Without it, a
   * transcript that doesn't fit fails the loop.
   */
  compact?(transcript: readonly Message[], signal: AbortSignal): Promise<Message[]>;
}

/** A clock that stands still while the machine sleeps, so retries spend only awake time. */
export interface AwakeClock {
  now(): number;
  /** Resolves after `ms` of awake time, and rejects the moment `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/** Node's timers and `performance.now` both run on a monotonic clock that pauses in sleep. */
export const awakeClock: AwakeClock = {
  now: () => performance.now(),
  sleep: (ms, signal) => sleep(ms, undefined, { signal }),
};

export interface LoopOptions {
  /** The model's context window in tokens, which lets an overflow the provider didn't report be seen. */
  readonly contextWindow?: number;
  /** What retries are timed by. `awakeClock` without it. */
  readonly clock?: AwakeClock;
}

/** How long a response may go on failing for a passing reason before the run fails. */
export const RETRY_BUDGET_MS = 5 * 60_000;

const BACKOFF = { baseDelayMs: 2000, maxAgentDelayMs: 60_000 };

const OAUTH_REFRESH_FAILED = /^OAuth refresh failed/u;

const COMPACT_WHEN_WINDOW_FULLER_THAN = 0.85;

const CUT_OFF =
  "This call was not run: the response reached its output limit, so the call's input may be cut off. Make the call again with a shorter input.";

/**
 * Answers a transcript: asks the model, runs the tools it calls, and asks again with their results
 * and whatever was steered in meanwhile, until a response calls no tool and nothing was steered.
 * Resolves with the messages it added.
 *
 * A response that failed for a passing reason is asked for again: after a dropped connection, an
 * overloaded provider or a rate limit, with backoff for up to five minutes of awake time; after a
 * failed token refresh, once. A transcript that fills the
 * model's context window is compacted by the host, before the next response when it is nearly
 * full and again when a response says it didn't fit. Rejects with the response's error when one
 * fails for good, when the transcript doesn't fit even compacted, and when the first response
 * says nothing; rejects with the signal's reason once it aborts.
 */
export async function runLoop(
  history: readonly Message[],
  host: LoopHost,
  signal: AbortSignal,
  options: LoopOptions = {},
): Promise<Message[]> {
  let transcript = [...history];
  let compactedForThisResponse = false;
  let nearlyFull = false;
  const added: Message[] = [];

  for (;;) {
    signal.throwIfAborted();

    if (nearlyFull && host.compact !== undefined) {
      transcript = await host.compact(transcript, signal);
      compactedForThisResponse = true;
      nearlyFull = false;
    }

    const message = await respond(transcript, host, signal, options.clock ?? awakeClock);

    signal.throwIfAborted();

    if (overflowsContext(message, options.contextWindow)) {
      if (host.compact !== undefined && !compactedForThisResponse) {
        transcript = await host.compact(transcript, signal);
        compactedForThisResponse = true;

        continue;
      }

      throw new RunFailure(
        "context_window",
        `The chat doesn't fit in the model's context window, even shortened. Start a new chat to go on.${message.errorMessage === undefined ? "" : ` The provider said: ${message.errorMessage}`}`,
      );
    }

    if (message.stopReason === "error" || message.stopReason === "aborted") {
      throw new RunFailure(
        classifyAssistantFailure(message).class,
        message.errorMessage ?? "The model's response ended with an error.",
      );
    }

    const saysNothing = message.content.every((part) => {
      if (part.type === "text") return part.text.trim() === "";

      return part.type === "thinking" && part.thinking.trim() === "" && part.redacted !== true;
    });

    if (saysNothing) {
      if (added.length === 0) throw new Error("The model answered with nothing.");

      return added;
    }

    await host.save(message);
    compactedForThisResponse = false;

    const used =
      message.usage.input +
      message.usage.cacheRead +
      message.usage.cacheWrite +
      message.usage.output;

    nearlyFull =
      options.contextWindow !== undefined &&
      used > options.contextWindow * COMPACT_WHEN_WINDOW_FULLER_THAN;

    const calls = message.content.filter((part) => part.type === "toolCall");

    const results = await Promise.all(
      calls.map((call) => {
        if (message.stopReason === "length") return host.refuseTool(call, CUT_OFF);
        if (call.argumentsError !== undefined) return host.refuseTool(call, call.argumentsError);

        return host.callTool(call, signal);
      }),
    );

    const steered = await host.takeSteered();
    const step = [message, ...results, ...steered];

    transcript.push(...step);
    added.push(...step);

    if (step.length === 1) return added;
  }
}

async function respond(
  transcript: readonly Message[],
  host: LoopHost,
  signal: AbortSignal,
  clock: AwakeClock,
): Promise<AssistantMessage> {
  const started = clock.now();
  let refreshRetried = false;

  for (let attempt = 1; ; attempt++) {
    let message: AssistantMessage | undefined;

    for await (const event of host.respond(transcript, signal)) {
      if (event.type === "text_delta" || event.type === "thinking_delta") {
        const kind = event.type === "text_delta" ? "text" : "thinking";

        host.show({ kind, contentIndex: event.contentIndex, text: event.delta });
      }

      if (event.type === "done") message = event.message;
      if (event.type === "error") message = event.error;
      if (message !== undefined) break;
    }

    signal.throwIfAborted();

    if (message === undefined) throw new Error("The model's response ended without a message.");
    if (message.stopReason !== "error") return message;

    const error = message.errorMessage ?? "Unknown error";
    let delayMs: number | null = null;

    if (OAUTH_REFRESH_FAILED.test(error)) {
      delayMs = refreshRetried ? null : BACKOFF.baseDelayMs;
      refreshRetried = true;
    } else {
      const failure = classifyAssistantFailure(message);

      if (retryCanHelp(failure.class)) {
        delayMs = assistantRetryDelayMs(BACKOFF, attempt, failure.retryAfterMs);
      }

      if (delayMs !== null && clock.now() - started + delayMs > RETRY_BUDGET_MS) delayMs = null;
    }

    if (delayMs === null) return message;

    host.retrying(attempt, delayMs, error);
    await clock.sleep(delayMs, signal).catch(() => signal.throwIfAborted());
  }
}

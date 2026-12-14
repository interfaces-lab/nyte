import { setTimeout as sleep } from "node:timers/promises";
import { RunFailure } from "../run-failure.ts";
import { retryCanHelp } from "./failure.ts";
import type {
  AssistantMessage,
  Message,
  StreamEvent,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
} from "./types.ts";

/**
 * Everything the loop needs from where it runs. The loop only decides what comes next: the host
 * calls the model, shows and saves what it says, runs its tools and brings what the owner steered
 * in.
 */
export interface LoopHost {
  /** Starts one response to the transcript. A failure ends the stream with a message that says so. */
  respond(transcript: readonly Message[], signal: AbortSignal): AsyncIterable<StreamEvent>;
  /** Shows text a response has produced so far, before the message is saved. */
  show(kind: "text" | "thinking", index: number, text: string): void;
  /** Says a failed response will be asked for again after `delayMs`, and why. */
  retrying(attempt: number, delayMs: number, reason: string): void;
  /** Saves a finished response, before any of its tools run. */
  save(message: AssistantMessage): Promise<void>;
  /**
   * Runs one of the saved response's tool calls. A tool that fails resolves with a failed result.
   * A response's calls are started together, so this is called again before it has resolved.
   */
  callTool(call: ToolCallPart, signal: AbortSignal): Promise<ToolResultMessage>;
  /** Records why a saved call was not run, as its failed result. */
  refuseTool(call: ToolCallPart, reason: string): Promise<ToolResultMessage>;
  /** Takes the messages steered in since the last step. */
  takeSteered(): Promise<readonly UserMessage[]>;
  /**
   * Signs in again after a response was refused for its sign-in, as when a token was revoked
   * early. Resolves true when there is something new to try with.
   */
  reauthorize?(): Promise<boolean>;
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
  /** The model's context window in tokens, to compact before a request no longer fits. */
  readonly contextWindow?: number;
  /** What retries are timed by. `awakeClock` without it. */
  readonly clock?: AwakeClock;
}

/** How long a response may go on failing for a passing reason before the run fails. */
export const RETRY_BUDGET_MS = 5 * 60_000;

const FIRST_DELAY_MS = 2000;

const LONGEST_DELAY_MS = 60_000;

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
 * refused sign-in, once, when the host could sign in again. A transcript that fills the model's
 * context window is compacted by the host, before the next response when it is nearly full and
 * again when a response says it didn't fit. Rejects with a `RunFailure` when a response fails for
 * good, when the transcript doesn't fit even compacted, and when the first response says nothing;
 * rejects with the signal's reason once it aborts.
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
    const failure = message.failure;

    if (failure?.class === "context_window") {
      if (host.compact !== undefined && !compactedForThisResponse) {
        transcript = await host.compact(transcript, signal);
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

    const saysNothing = message.content.every((part) => {
      if (part.type === "text") return part.text.trim() === "";

      return part.type === "thinking" && part.text.trim() === "" && part.redacted !== true;
    });

    if (saysNothing) {
      if (added.length === 0) throw new RunFailure("provider", "The model answered with nothing.");

      return added;
    }

    await host.save(message);
    compactedForThisResponse = false;

    const { usage } = message;
    const used = usage.input + usage.cacheRead + usage.cacheWrite + usage.output;

    nearlyFull =
      options.contextWindow !== undefined &&
      used > options.contextWindow * COMPACT_WHEN_WINDOW_FULLER_THAN;

    const calls = message.content.filter((part) => part.type === "tool_call");
    const results = await Promise.all(
      calls.map((call) => {
        if (message.stop === "length") return host.refuseTool(call, CUT_OFF);
        if (call.inputError !== undefined) return host.refuseTool(call, call.inputError);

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
  let signedInAgain = false;

  for (let attempt = 1; ; attempt++) {
    let message: AssistantMessage | undefined;

    for await (const event of host.respond(transcript, signal)) {
      if (event.type === "done") message = event.message;
      else host.show(event.type, event.index, event.text);
    }

    signal.throwIfAborted();

    if (message === undefined) {
      throw new RunFailure("provider", "The model's response ended without a message.");
    }

    const failure = message.failure;

    if (failure === undefined) return message;
    let delayMs: number | undefined;

    if (failure.class === "auth") {
      if (signedInAgain || host.reauthorize === undefined || !(await host.reauthorize())) {
        return message;
      }
      signedInAgain = true;
      delayMs = 0;
    } else if (retryCanHelp(failure)) {
      delayMs = Math.max(
        failure.retryAfterMs ?? 0,
        Math.min(FIRST_DELAY_MS * 2 ** (attempt - 1), LONGEST_DELAY_MS),
      );

      if (clock.now() - started + delayMs > RETRY_BUDGET_MS) delayMs = undefined;
    }

    if (delayMs === undefined) return message;

    if (delayMs > 0) {
      host.retrying(attempt, delayMs, failure.message);
      await clock.sleep(delayMs, signal).catch(() => signal.throwIfAborted());
    }
  }
}

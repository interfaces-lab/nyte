import { readFileSync } from "node:fs";
import type {
  ActivityAct,
  ActivityAction,
  ChatsLiveKind,
  ModelsModel,
  StoreFailure,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../agents/prompt.ts";
import type { AgentTools } from "../agents/tools.ts";
import type { AgentWriter } from "../agents/writer.ts";
import type { Listed, SignIn } from "../providers/provider.ts";
import { records } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import type { JobReport } from "../turn.ts";

/**
 * What an agent found when it looked at this computer: its models, or why it has none. An agent
 * that signs in through Nyte is listed signed out, with the accounts it knows, so the owner can
 * sign in to it. Any other agent without models is left out, and named as a problem when the
 * owner has something to fix.
 */
export type HarnessDetectionResult =
  | { readonly models: readonly ModelsModel[]; readonly accounts?: Listed["accounts"] }
  | {
      readonly unavailableReason: string;
      readonly signedOut?: boolean;
      readonly reportAsProblem?: boolean;
      readonly accounts?: Listed["accounts"];
    };

/** What {@link Harness.detect} is given. */
export interface DetectOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  /** Writes a line to the engine's log. */
  readonly log: (line: string) => void;
}

/** What {@link Harness.open} is given. */
export interface SessionOptions {
  /** The folder the agent works in. */
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  /** The ID of the agent's session to resume. A new session starts when it is absent. */
  readonly resume?: string;
  /** Whether the agent should keep no record of the session, as for one that writes a summary. */
  readonly ephemeral?: boolean;
  /** The ID of the model, as the agent lists it. */
  readonly model: string;
  readonly thinking?: StoreThinking;
  /** Where Nyte serves its tools to the agent over MCP, when it does. */
  readonly tools?: Pick<AgentTools, "url" | "token">;
  readonly signal?: AbortSignal;
  /** Writes a line to the engine's log. */
  readonly log: (line: string) => void;
}

/** Where a session sends what happens in one run. */
export interface TurnSink {
  readonly writer: AgentWriter;
  /** Asks the owner a question and waits for the answer. */
  ask(text: string, actions?: ActivityAction[]): Promise<ActivityAct>;
  /** Shows that the agent will try its request again after `delayMs`. */
  retrying(attempt: number, delayMs: number, reason: string): void;
  /** Shows live work the writer doesn't carry, such as a compaction the agent runs itself. */
  progress(item: string, kind: ChatsLiveKind, text: string): void;
  /** Reports a job the agent runs on its own, such as a terminal it opened. */
  reportJob(id: string, report: JobReport): void;
}

/** A session open on an agent, kept between a chat's turns while it can go on. */
export interface HarnessSession {
  /** The agent's ID for the session, which a later {@link Harness.open} can resume. */
  readonly id: string | undefined;
  /** Whether the session can't take another prompt: its process ended, or it can't go on as it is. */
  readonly hasExited: boolean;
  /** Switches the session to a model and thinking level before the next prompt. */
  configure(
    model: string,
    thinking: StoreThinking | undefined,
    signal?: AbortSignal,
  ): Promise<void>;
  /** Sends a prompt and resolves once the agent is done with it. It rejects when the turn fails. */
  prompt(input: AgentPrompt, sink: TurnSink): Promise<void>;
  /**
   * Adds a message to the prompt that is running. It resolves to false when the agent can't take
   * it, and the engine then sends it as the next prompt.
   */
  steer(input: AgentPrompt): Promise<boolean>;
  /** Asks the agent to stop the running prompt. */
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

/**
 * An agent that runs its own loop and tools, such as Claude Code, Codex or an ACP agent, which the
 * harness engine starts, keeps warm between turns and resumes from a checkpoint.
 */
export interface Harness {
  readonly id: string;
  readonly name: string;
  detect(options: DetectOptions): Promise<HarnessDetectionResult>;
  /**
   * Starts a session, or resumes the one named by `resume`. It rejects when it can't resume, and
   * the engine then starts a fresh session and replays the chat to it.
   */
  open(options: SessionOptions): Promise<HarnessSession>;
  /** Signs in through the agent. An agent without it keeps its own sign-in. */
  signIn?(request: SignIn, env: NodeJS.ProcessEnv): Promise<void>;
  /** Signs the agent out. An agent without it is signed out only inside the agent itself. */
  signOut?(env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<void>;
}

export function classifyRunError(
  table: Readonly<Record<string, StoreFailure>>,
  code: string | undefined,
  message: string,
  fallback?: StoreFailure,
): Error {
  const failure = (code === undefined ? undefined : table[code]) ?? fallback;

  return failure === undefined ? new Error(message) : new RunFailure(failure, message);
}

export function extractContentText(content: unknown): string {
  if (typeof content === "string") return content;

  return records(content)
    .flatMap((block) =>
      block["type"] === "image"
        ? ["[image]"]
        : typeof block["text"] === "string"
          ? [block["text"]]
          : [],
    )
    .join("\n");
}

export async function promptUser(
  sink: TurnSink,
  text: string,
  options: readonly string[],
  allowMultiple = false,
): Promise<string | undefined> {
  const actions: ActivityAction[] = options.map((label, index) => ({
    id: `option_${index}`,
    label,
  }));
  const showActions = !allowMultiple && actions.length > 0;
  const promptText =
    !showActions && options.length > 0 ? `${text}\n\nChoose any of: ${options.join(", ")}` : text;
  const response = await sink.ask(promptText, showActions ? actions : undefined);

  if (response.dismiss === true) return undefined;

  return (
    actions.find((action) => action.id === response.action)?.label ??
    response.text ??
    response.action ??
    ""
  );
}

/** Reads a file as UTF-8, or returns undefined when it can't be read. */
export function readFileText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

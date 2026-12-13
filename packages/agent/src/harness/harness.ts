import { execFile } from "node:child_process";
import type {
  ActivityAct,
  ActivityAction,
  ChatsWrite,
  ModelsModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../agents/prompt.ts";
import type { AgentWriter } from "../agents/writer.ts";
import type { HARNESS_IDS } from "../providers/provider.ts";

/** What looking for an agent found: the models a turn can be done with, or why it isn't listed. */
export type Detected =
  | { readonly models: readonly ModelsModel[] }
  | {
      /** Why it isn't listed, for the log and for a turn that still names it. */
      readonly unlisted: string;
      /** Set when the agent is installed and signed out, so a turn fails as a sign-in failure. */
      readonly signedOut?: boolean;
      /** Set when the owner must act to have the agent at all: it is published as a problem. */
      readonly problem?: boolean;
    };

export interface DetectOptions {
  /** The environment the agent is found and started in. */
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
}

/** Nyte's tools, served over MCP on this machine's loopback for one session. */
export interface NyteTools {
  readonly url: string;
  readonly token: string;
}

export interface SessionOptions {
  readonly cwd: string;
  /** The agent's whole environment, which carries the session's `NYTE_TREE` tag. */
  readonly env: NodeJS.ProcessEnv;
  /** The agent's ID of a session to go on in. A fresh session without it. */
  readonly resume?: string;
  /** Set for a session nobody goes on in, such as one asked to summarize a chat: the agent keeps no record of it. */
  readonly ephemeral?: boolean;
  readonly model: string;
  readonly thinking?: StoreThinking;
  /** Absent when Nyte has no tools to add, or couldn't serve them. */
  readonly tools?: NyteTools;
  readonly log: (line: string) => void;
}

/** Where a session puts what its agent does during one prompt. */
export interface TurnSink {
  readonly writer: AgentWriter;
  /** Puts a real question to the owner. Never an approval: every harness runs in full access. */
  ask(text: string, actions?: ActivityAction[]): Promise<ActivityAct>;
  /** Shows that the agent waits out a provider error before it tries again. */
  retrying(attempt: number, delayMs: number, reason: string): void;
  /** What Nyte's own tools wrote since the last take, for the result of one of them. */
  nyteEdits(): ChatsWrite[];
}

/** One agent session, warm between the turns of one chat. */
export interface HarnessSession {
  /** The agent's own ID of the session, once it has one. */
  readonly id: string | undefined;
  /** True once the agent's process has gone: the session can't take another prompt. */
  readonly gone: boolean;
  /** Applies a model and thinking level before the next prompt, when they differ from the session's. */
  configure(model: string, thinking: StoreThinking | undefined): Promise<void>;
  /**
   * Sends a prompt and resolves once the agent's turn has ended, every message steered into it
   * answered. Rejects with why the turn failed. One prompt at a time.
   */
  prompt(input: AgentPrompt, sink: TurnSink): Promise<void>;
  /**
   * Adds a message to the turn going. Resolves false when no turn took it, so the engine sends it
   * as a prompt of its own once the turn has ended.
   */
  steer(input: AgentPrompt): Promise<boolean>;
  /** Asks the agent to stop the turn going. The prompt resolves once it has. */
  interrupt(): Promise<void>;
  /** Ends the agent's process, killing it after a short grace. A prompt still going settles. */
  close(): Promise<void>;
}

/** One agent Nyte drives through its SDK or protocol. */
export interface Harness {
  readonly id: (typeof HARNESS_IDS)[number];
  readonly name: string;
  /** Whether a message the owner sends mid-turn reaches the turn going. */
  readonly steers: boolean;
  /** Whether a prompt can carry images. */
  readonly images: boolean;
  /** Finds the agent, and whether it is signed in, without spending tokens. Never rejects. */
  detect(options: DetectOptions): Promise<Detected>;
  /** Starts or resumes a session. Rejects with a message for the owner when the agent can't start. */
  open(options: SessionOptions): Promise<HarnessSession>;
}

/** The fields of a JSON object, or undefined for anything else. */
export function fields(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

export function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function readList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The JSON objects in a list, leaving out anything else. */
export function readRecords(value: unknown): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];

  for (const item of readList(value)) {
    const record = fields(item);

    if (record !== undefined) records.push(record);
  }

  return records;
}

const THINKING: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** An agent's name for a reasoning effort as Nyte's thinking level, when they share the name. */
export function toThinking(value: unknown): StoreThinking | undefined {
  return THINKING.find((level) => level === value);
}

/** The level of `levels` nearest to `wanted`, not above it when one is lower: for clamping. */
export function nearestThinking(
  wanted: StoreThinking,
  levels: readonly StoreThinking[],
): StoreThinking | undefined {
  const rank = THINKING.indexOf(wanted);
  const offered = levels.toSorted(
    (left, right) => THINKING.indexOf(left) - THINKING.indexOf(right),
  );

  return offered.findLast((level) => THINKING.indexOf(level) <= rank) ?? offered[0];
}

/** Why something failed, as one line for a log or an error. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A question an agent puts to the owner, with the choices it offers. */
export interface AgentQuestion {
  readonly text: string;
  readonly options: readonly string[];
  /** Whether the owner may choose several, which they then write. */
  readonly several?: boolean;
}

/**
 * Puts an agent's question to the owner and resolves with the answer: the label of the choice
 * they took, or what they wrote. Undefined when they dismissed it.
 */
export async function askOwner(
  sink: TurnSink,
  question: AgentQuestion,
): Promise<string | undefined> {
  const actions: ActivityAction[] = question.options.map((label, index) => ({
    id: `option_${index}`,
    label,
  }));
  const offered = question.several !== true && actions.length > 0;
  const text =
    !offered && question.options.length > 0
      ? `${question.text}\n\nChoose any of: ${question.options.join(", ")}`
      : question.text;
  const act = await sink.ask(text, offered ? actions : undefined);

  if (act.dismiss === true) return undefined;

  return actions.find((action) => action.id === act.action)?.label ?? act.text ?? act.action ?? "";
}

/**
 * Runs a command that prints JSON and resolves with what it printed, whatever its exit code: an
 * agent's status command often exits non-zero to say "no". Undefined when it printed no JSON.
 */
export function readCommandJson(
  command: string,
  args: readonly string[],
  options: {
    readonly env: NodeJS.ProcessEnv;
    readonly signal: AbortSignal;
    readonly timeoutMs: number;
  },
): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args],
      { env: options.env, signal: options.signal, timeout: options.timeoutMs },
      (_error, stdout) => resolve(parseJson(stdout)),
    );
  });
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    return fields(JSON.parse(text));
  } catch {
    return undefined;
  }
}

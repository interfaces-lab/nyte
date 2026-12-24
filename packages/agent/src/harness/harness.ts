import { readFileSync } from "node:fs";
import type {
  ActivityAct,
  ActivityAction,
  ChatsLiveKind,
  ChatsOutcome,
  IdChat,
  ModelsLimits,
  ModelsMode,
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

export type HarnessDetectionResult =
  | {
      readonly models: readonly ModelsModel[];
      readonly accounts?: Listed["accounts"];
      readonly limits?: ModelsLimits;
    }
  | {
      readonly unavailableReason: string;
      readonly signedOut?: boolean;
      readonly reportAsProblem?: boolean;
      readonly accounts?: Listed["accounts"];
    };

export interface DetectOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
}

/** A subagent the agent runs inside itself. */
export interface SubagentStart {
  /** The subagent that started it, when the agent itself didn't. */
  readonly parent?: string;
  readonly call?: string;
  readonly title: string;
  readonly task: string;
  readonly model?: string;
  readonly background: boolean;
}

export interface SubagentEnd {
  readonly error?: string;
  /** Whether the agent that started it has its report already. */
  readonly told: boolean;
}

/** Where a subagent's work shows: a chat below the one that started it. */
export interface SubagentChat {
  readonly writer: AgentWriter;
  /** The chat once it is there, or undefined when it couldn't be made. */
  readonly opened: Promise<IdChat | undefined>;
  end(ended: SubagentEnd): void;
}

/** Work other than a subagent that goes on after the call that started it: a command, or a workflow of several subagents. */
export interface BackgroundReport {
  readonly kind: "command" | "workflow";
  readonly state: "working" | "done" | "error";
  readonly title: string;
  readonly msg?: string;
}

/** What a session tells, whether or not a prompt of its own is going. */
export interface SessionEvents {
  /** A subagent started, or one that had ended goes on. */
  subagent(id: string, start: SubagentStart): SubagentChat;
  background(id: string, report: BackgroundReport | undefined): void;
  /** A command left running has ended, and the agent won't go on by itself. */
  commandEnded(command: string, text: string, outcome: ChatsOutcome | undefined): void;
  /** How full the plan's usage windows are now. */
  limits(limits: ModelsLimits): void;
  /** The agent began a turn nobody prompted, which `follow` takes up. */
  woke(): void;
}

/** What to run on: a model the harness listed, with the level and modes chosen from what it offers. */
export interface SessionModel {
  readonly id: string;
  readonly thinking?: StoreThinking;
  readonly modes: readonly ModelsMode[];
}

export interface SessionOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly resume?: string;
  readonly ephemeral?: boolean;
  readonly model: SessionModel;
  readonly tools?: Pick<AgentTools, "url" | "token">;
  /** What Nyte adds to the agent's own system prompt, when it adds anything. */
  readonly instructions?: string;
  readonly signal?: AbortSignal;
  readonly events?: SessionEvents;
  readonly log: (line: string) => void;
}

export interface TurnSink {
  readonly writer: AgentWriter;
  ask(text: string, actions?: ActivityAction[]): Promise<ActivityAct>;
  retrying(attempt: number, delayMs: number, reason: string): void;
  progress(item: string, kind: ChatsLiveKind, text: string): void;
  reportJob(id: string, report: JobReport): void;
}

export interface HarnessSession {
  readonly id: string | undefined;
  readonly hasExited: boolean;
  configure(model: SessionModel, signal?: AbortSignal): Promise<void>;
  prompt(input: AgentPrompt, sink: TurnSink): Promise<void>;
  steer(input: AgentPrompt): Promise<boolean>;
  /** Whether closing the session would cut off work that goes on without a prompt. */
  readonly busy?: boolean;
  /** Whether the agent began a turn nobody prompted that hasn't been followed yet. */
  readonly awake?: boolean;
  follow?(sink: TurnSink): Promise<void>;
  /** Stops one subagent, command or workflow, by the ID the session gave it. */
  stopTask?(id: string): Promise<void>;
  /**
   * Has the agent shorten its own context and answers with a summary of what was in it. `focus` is
   * what the owner asked to keep, and `instructions` ask for a summary where the agent gives none.
   */
  compact?(focus: string, instructions: string, sink: TurnSink): Promise<string>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

export interface Harness {
  readonly id: string;
  readonly name: string;
  readonly maxToolWaitS?: number;
  detect(options: DetectOptions): Promise<HarnessDetectionResult>;
  open(options: SessionOptions): Promise<HarnessSession>;
  signIn?(request: SignIn, env: NodeJS.ProcessEnv): Promise<void>;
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
  const response = await sink.ask(
    promptText,
    showActions ? [...actions, { id: "dismiss", label: "Dismiss" }] : undefined,
  );

  if (response.dismiss === true || response.action === "dismiss") return undefined;

  return (
    actions.find((action) => action.id === response.action)?.label ??
    response.text ??
    response.action ??
    ""
  );
}

export function readFileText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

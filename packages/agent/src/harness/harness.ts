import { readFileSync } from "node:fs";
import type {
  ActivityAction,
  ActivityQuestion,
  ChatsOutcome,
  IdChat,
  ModelsLimits,
  ModelsMode,
  ModelsModel,
  ModelsSignIn,
  StoreFailure,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../agents/prompt.ts";
import type { AgentTools } from "../agents/tools.ts";
import type { AgentWriter } from "../agents/writer.ts";
import type { Listed, SignIn } from "../providers/provider.ts";
import { nonEmpty, records } from "../read.ts";
import type { Json } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import type { TitleWriter } from "../titles.ts";
import type { Turn } from "../turn.ts";
import type { AgentCli } from "./installation.ts";
import type { AgentCopy } from "./updates.ts";

/** Detection distinguishes a usable agent, a sign-in requirement, and a missing or broken agent. */
export type HarnessDetectionResult = { readonly accounts?: Listed["accounts"] } & (
  | {
      readonly kind: "ready";
      readonly models: readonly ModelsModel[];
      readonly limits?: ModelsLimits;
    }
  | {
      readonly kind: "signed_out" | "plan_required" | "unavailable" | "problem";
      readonly unavailableReason: string;
    }
);

/** Environment and lifetime used when checking an installed agent. */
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

/** The outcome and whether the parent has already received it. */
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
  finished?(error: string | undefined): Promise<void>;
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

/** What the owner thinks of the folder. Told only to a harness that heeds it. */
export interface FolderTrust {
  /** The agent mustn't be made to trust the folder. */
  readonly untrusted: boolean;
  /** The folders the agent has to take for untrusted, whatever it has on file. */
  readonly distrust: readonly string[];
}

/** How to reopen a harness's own session: continue at its tip, or fork a new session from an earlier turn. */
export type NativeResume =
  | { readonly kind: "continue"; readonly session: string }
  | { readonly kind: "fork"; readonly session: string; readonly at: string };

/** Launch settings for a new or resumed agent session. */
export interface SessionOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly resume?: NativeResume;
  readonly ephemeral?: boolean;
  readonly trust?: FolderTrust | undefined;
  /** Finds what starts a program without the folder choosing it. Without it the program is looked for on the PATH. */
  readonly find?: (name: string) => Promise<readonly string[] | undefined>;
  readonly model: SessionModel;
  readonly tools?: Pick<AgentTools, "url" | "token">;
  readonly signal?: AbortSignal;
  readonly events?: SessionEvents;
  readonly log: (line: string) => void;
}

/** Where the session reports progress and asks the owner for input. */
export interface TurnSink extends Pick<
  Turn,
  "ask" | "askQuestions" | "retrying" | "progress" | "reportJob"
> {
  readonly writer: AgentWriter;
}

/** An open agent conversation that can span several runs. */
export interface HarnessSession {
  readonly id: string | undefined;
  /** The native point the session's last clean turn reached, to fork from later. */
  readonly at?: string;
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
  /** Names the chat without adding to the conversation. */
  title?: TitleWriter;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

/** An external agent that can list models and open sessions. */
export interface Harness {
  readonly id: string;
  readonly name: string;
  readonly maxToolWaitS?: number;
  /** Its command, when Nyte knows how that is installed and updated. */
  readonly cli?: AgentCli;
  /** The copy Nyte installs and updates itself, for an agent that is no command on the PATH. */
  readonly copy?: AgentCopy;
  /** The ways the owner signs in through Nyte. Without it a harness that signs in offers its own one way. */
  readonly signInMethods?: readonly ModelsSignIn[];
  /** Whether it is told of a folder the owner doesn't trust, and starts again once that changes. */
  readonly heedsTrust?: boolean;
  detect(options: DetectOptions): Promise<HarnessDetectionResult>;
  /** Reads how full the plan's usage windows are without listing the models, or nothing when the agent doesn't tell. */
  limits?(options: DetectOptions): Promise<ModelsLimits | undefined>;
  open(options: SessionOptions): Promise<HarnessSession>;
  signIn?(request: SignIn, env: NodeJS.ProcessEnv): Promise<void>;
  signOut?(env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<void>;
}

/** Maps an agent's failure code to the failure Nyte reports. */
export function classifyRunError(
  table: Readonly<Record<string, StoreFailure>>,
  code: string | undefined,
  message: string,
  fallback?: StoreFailure,
): Error {
  const failure = (code === undefined ? undefined : table[code]) ?? fallback;

  return failure === undefined ? new Error(message) : new RunFailure(failure, message);
}

/** Reads text and image markers from an agent's content blocks. */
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

/** Returns the chosen label or typed response, or nothing on dismissal. */
export async function promptUser(
  sink: TurnSink,
  text: string,
  options: readonly string[],
): Promise<string | undefined> {
  const actions: ActivityAction[] = options.map((label, index) => ({
    id: `option_${index}`,
    label,
  }));
  const response = await sink.ask(
    text,
    actions.length > 0 ? [...actions, { id: "dismiss", label: "Dismiss" }] : undefined,
  );

  if (response.dismiss === true || response.action === "dismiss") return undefined;

  return (
    actions.find((action) => action.id === response.action)?.label ??
    response.text ??
    response.action ??
    ""
  );
}

/** An agent's own question as the owner's clients show it. */
export function agentQuestion(asked: Json): ActivityQuestion | undefined {
  const question = nonEmpty(asked.question);
  if (!question) return;
  const options = records(asked.options).flatMap((option) => {
    const label = nonEmpty(option.label);
    return label ? [{ label, description: nonEmpty(option.description) }] : [];
  });

  return {
    question,
    header: nonEmpty(asked.header),
    options: options.length ? options : undefined,
  };
}

/** What the owner answered to each question, or nothing once they dismissed them. */
export async function askQuestions(
  sink: TurnSink,
  questions: ActivityQuestion[],
): Promise<readonly (readonly string[])[] | undefined> {
  if (questions.length === 0) return [];
  const { action, answers, dismiss, text = "" } = await sink.askQuestions(questions);

  if (dismiss === true || action === "dismiss") return undefined;

  return questions.map((_, index) =>
    (answers?.[index] ?? (index === 0 ? [text] : [])).filter((answer) => answer.trim() !== ""),
  );
}

/** Reads a file as UTF-8 when it is available. */
export function readFileText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

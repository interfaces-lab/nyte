import { readFileSync } from "node:fs";
import type {
  ActivityAct,
  ActivityAction,
  ModelsModel,
  StoreFailure,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../agents/prompt.ts";
import type { AgentTools } from "../agents/tools.ts";
import type { AgentWriter } from "../agents/writer.ts";
import type { HARNESS_IDS } from "../providers/provider.ts";
import { records } from "../read.ts";
import { RunFailure } from "../run-failure.ts";

export type HarnessDetectionResult =
  | { readonly models: readonly ModelsModel[] }
  | {
      readonly unavailableReason: string;
      readonly signedOut?: boolean;
      readonly reportAsProblem?: boolean;
    };

export interface DetectOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
}

export interface SessionOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly resume?: string;
  readonly ephemeral?: boolean;
  readonly model: string;
  readonly thinking?: StoreThinking;
  readonly tools?: Pick<AgentTools, "url" | "token">;
  readonly signal?: AbortSignal;
  readonly log: (line: string) => void;
}

export interface TurnSink {
  readonly writer: AgentWriter;
  ask(text: string, actions?: ActivityAction[]): Promise<ActivityAct>;
  retrying(attempt: number, delayMs: number, reason: string): void;
}

export interface HarnessSession {
  readonly id: string | undefined;
  readonly hasExited: boolean;
  configure(model: string, thinking: StoreThinking | undefined): Promise<void>;
  prompt(input: AgentPrompt, sink: TurnSink): Promise<void>;
  steer(input: AgentPrompt): Promise<boolean>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

export interface Harness {
  readonly id: (typeof HARNESS_IDS)[number];
  readonly name: string;
  detect(options: DetectOptions): Promise<HarnessDetectionResult>;
  open(options: SessionOptions): Promise<HarnessSession>;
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

export function readFileText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

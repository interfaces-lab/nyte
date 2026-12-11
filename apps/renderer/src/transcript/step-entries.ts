import type {
  ApiJSONObject,
  ChatsEntry,
  ChatsLive,
  ChatsStep,
  IdEntry,
  StoreRunStatus,
} from "@nyte-ai/sdk/server";
import {
  CODEMODE_TOOL,
  findCallInput,
  findResultEntry,
  readBrowserStep,
  stepCallId,
  stepToolClass,
  stepToolStatus,
} from "./presentation.ts";
import type { BrowserStep, ToolClass, ToolStatus } from "./presentation.ts";

export interface StepToolData {
  readonly key: string;
  readonly step: ChatsStep;
  readonly toolClass: ToolClass;
  readonly status: ToolStatus;
  readonly input: ApiJSONObject | undefined;
  readonly resultEntry: ChatsEntry | undefined;
  readonly liveOutput: string | undefined;
}

export interface BrowserCallData {
  readonly tool: StepToolData;
  readonly step: BrowserStep;
}

export type StepEntry =
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly markdown: string;
      readonly streaming: boolean;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly tool: StepToolData;
      readonly calls: readonly StepToolData[];
    }
  | {
      readonly kind: "browser";
      readonly key: string;
      readonly steps: readonly BrowserCallData[];
    };

export interface StepCalls {
  readonly items: readonly StepItem[];
  readonly calls: ReadonlyMap<string, readonly StepToolData[]>;
}

export type StepItem =
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly markdown: string;
      readonly streaming: boolean;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly tool: StepToolData;
    };

function buildToolData(
  step: ChatsStep,
  entriesById: ReadonlyMap<IdEntry, ChatsEntry> | undefined,
  runStatus: StoreRunStatus | undefined,
  liveToolText: ReadonlyMap<string, string>,
): StepToolData {
  const input = findCallInput(step, entriesById);
  const resultEntry = findResultEntry(step, entriesById);
  const callId = stepCallId(step);

  return {
    key: step.key,
    step,
    toolClass: stepToolClass(step, input),
    status: stepToolStatus(step.outcome, runStatus),
    input,
    resultEntry,
    liveOutput: callId === undefined ? undefined : liveToolText.get(callId),
  };
}

export function stepItemsFromWork(
  steps: readonly ChatsStep[],
  options: {
    readonly entriesById?: ReadonlyMap<IdEntry, ChatsEntry>;
    readonly runStatus?: StoreRunStatus;
    readonly live?: ChatsLive;
  } = {},
): readonly StepItem[] {
  const liveToolText = new Map<string, string>();
  const liveItems = options.live?.items ?? [];

  for (const item of liveItems) {
    if (item.kind === "tool") liveToolText.set(item.id, item.text);
  }

  const items: StepItem[] = [];

  for (const step of steps) {
    if (step.kind === "thinking") {
      items.push({
        kind: "thinking",
        key: step.key,
        markdown: step.text ?? "",
        streaming: false,
      });
      continue;
    }

    if (step.kind === "tool") {
      items.push({
        kind: "tool",
        key: step.key,
        tool: buildToolData(step, options.entriesById, options.runStatus, liveToolText),
      });
    }
  }

  for (const item of liveItems) {
    if (item.kind === "thinking" && item.text.trim() !== "") {
      items.push({
        kind: "thinking",
        key: `live:thinking:${item.id}`,
        markdown: item.text,
        streaming: true,
      });
    }
  }

  return items;
}

export function stepCalls(items: readonly StepItem[]): StepCalls {
  const tools = items.flatMap((item) => (item.kind === "tool" ? [item.tool] : []));
  const scripts = tools.filter((tool) => tool.step.name === CODEMODE_TOOL);
  const calls = new Map<string, readonly StepToolData[]>();

  for (const script of scripts) {
    const callId = stepCallId(script.step);

    if (callId === undefined) continue;
    calls.set(
      callId,
      tools.filter((candidate) => {
        const candidateId = stepCallId(candidate.step);

        return candidateId !== undefined && candidateId.startsWith(`${callId}:`);
      }),
    );
  }

  const nested = new Set([...calls.values()].flat());

  return {
    items: items.filter((item) => item.kind !== "tool" || !nested.has(item.tool)),
    calls,
  };
}

export function stepEntries(steps: StepCalls, mergeThinking: boolean): readonly StepEntry[] {
  const entries: StepEntry[] = [];

  for (const item of steps.items) {
    const previous = entries.at(-1);

    if (item.kind === "thinking") {
      if (item.markdown.trim() === "" && !item.streaming) continue;

      if (mergeThinking && previous?.kind === "thinking") {
        entries[entries.length - 1] = {
          ...previous,
          markdown: `${previous.markdown}\n\n${item.markdown}`,
          streaming: previous.streaming || item.streaming,
        };
        continue;
      }

      entries.push({
        kind: "thinking",
        key: item.key,
        markdown: item.markdown,
        streaming: item.streaming,
      });
      continue;
    }

    const browser = readBrowserStep(item.tool.step.name, item.tool.input, item.tool.step.label);

    if (browser !== null) {
      if (previous?.kind === "browser") {
        entries[entries.length - 1] = {
          ...previous,
          steps: [...previous.steps, { tool: item.tool, step: browser }],
        };
      } else {
        entries.push({
          kind: "browser",
          key: item.key,
          steps: [{ tool: item.tool, step: browser }],
        });
      }
      continue;
    }

    const callId = stepCallId(item.tool.step);
    entries.push({
      kind: "tool",
      key: item.key,
      tool: item.tool,
      calls: callId === undefined ? [] : (steps.calls.get(callId) ?? []),
    });
  }

  return entries;
}

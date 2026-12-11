import type { ChatsTurn } from "@nyte-ai/sdk/server";
import { basename, formatWholeDuration } from "./presentation.ts";
import { reasoningHeading } from "./reasoning-heading.ts";
import { stepCalls, stepEntries } from "./step-entries.ts";
import type { StepEntry, StepItem, StepToolData } from "./step-entries.ts";

export interface StepGroupLine {
  readonly verb: string;
  readonly detail: string | undefined;
}

type Lead = "edit" | "explore" | "run";

const LEAD_VERBS = {
  edit: { live: "Editing", past: "Edited" },
  explore: { live: "Exploring", past: "Explored" },
  run: { live: "Running", past: "Ran" },
} as const satisfies Record<Lead, Record<"live" | "past", string>>;

interface Work {
  readonly changed: ReadonlySet<string>;
  readonly read: ReadonlySet<string>;
  readonly listed: ReadonlySet<string>;
  readonly commands: number;
  readonly tools: number;
}

export interface StepGroupFacts {
  readonly entries: readonly StepEntry[];
  readonly line: StepGroupLine;
  readonly thinkingOnly: boolean;
  readonly titled: boolean;
  readonly hasContent: boolean;
  readonly openKey: string | undefined;
}

export function stepGroupFacts(
  items: readonly StepItem[],
  running: boolean,
  durationMs = 0,
): StepGroupFacts {
  const first = items[0];
  const thinkingOnly = items.length > 0 && items.every((item) => item.kind === "thinking");
  const steps = stepCalls(items);
  const entries = stepEntries(steps, !thinkingOnly);
  const titled = !running && thinkingOnly && items.length === 1 && first !== undefined;

  return {
    entries,
    line: stepGroupLine({ items: steps.items, durationMs, running }),
    thinkingOnly,
    titled,
    hasContent:
      entries.length > 0 &&
      !(
        titled &&
        first.kind === "thinking" &&
        reasoningHeading(first.markdown).body.trim() === ""
      ),
    openKey: first?.key,
  };
}

export function stepGroupSummaryFromTurn(
  turn: ChatsTurn,
  running: boolean,
  durationMs = 0,
): StepGroupFacts {
  const { calls = 0, steps = 0, failed = 0, last } = turn.work;

  if (running) {
    return {
      entries: [],
      line: {
        verb: calls > 0 ? "Working" : "Thinking",
        detail: last && last.length > 0 ? last : calls > 0 ? count(calls, "call") : undefined,
      },
      thinkingOnly: calls === 0,
      titled: false,
      hasContent: calls > 0 || steps > 0,
      openKey: `turn:${turn.id}`,
    };
  }

  if (calls === 0) {
    return {
      entries: [],
      line: {
        verb: "Thought",
        detail: durationMs < 500 ? undefined : formatWholeDuration(durationMs),
      },
      thinkingOnly: true,
      titled: false,
      hasContent: steps > 0,
      openKey: `turn:${turn.id}`,
    };
  }

  const succeeded = Math.max(0, calls - failed);
  const line: StepGroupLine =
    failed > 0 && succeeded === 0
      ? { verb: `${count(failed, "call")} failed`, detail: undefined }
      : failed > 0
        ? {
            verb: `${count(succeeded, "tool")} succeeded, ${String(failed)} failed`,
            detail: undefined,
          }
        : {
            verb: "Ran",
            detail: last && last.length > 0 ? last : count(calls, "tool"),
          };

  return {
    entries: [],
    line,
    thinkingOnly: false,
    titled: false,
    hasContent: true,
    openKey: `turn:${turn.id}`,
  };
}

export function stepGroupLine({
  items,
  durationMs,
  running,
}: {
  readonly items: readonly StepItem[];
  readonly durationMs: number;
  readonly running: boolean;
}): StepGroupLine {
  if (!running) return settledSummary(items, durationMs);
  const calls = items.flatMap((item) => (item.kind === "tool" ? [item.tool] : []));

  if (calls.length === 0) return { verb: "Thinking", detail: undefined };
  const lead = leadingWork(calls);

  const detail = workDetail(
    tallyWork(calls.filter((call) => call.status.tone !== "failure" && call.status.tone !== "stopped")),
    lead,
  );

  return { verb: LEAD_VERBS[lead].live, detail: detail === "" ? undefined : detail };
}

function settledSummary(items: readonly StepItem[], durationMs: number): StepGroupLine {
  const calls = items.flatMap((item) => (item.kind === "tool" ? [item.tool] : []));
  const done = calls.filter((call) => call.status.tone === "success");
  const failed = calls.filter((call) => call.status.tone === "failure").length;
  const stopped = calls.filter((call) => call.status.tone === "stopped").length;
  const work = tallyWork(done);

  if (done.length + failed + stopped === 0) {
    const { title } = reasoningHeading(
      items
        .map((item) => (item.kind === "thinking" ? item.markdown : ""))
        .join("\n\n"),
    );

    return {
      verb: title ?? "Thought",
      detail: durationMs < 500 ? undefined : formatWholeDuration(durationMs),
    };
  }

  const trouble: (readonly [what: string, n: number])[] = [];

  if (failed > 0) trouble.push(["failed", failed]);
  if (stopped > 0) trouble.push(["stopped", stopped]);

  if (done.length === 0) {
    return {
      verb: trouble
        .map(([what, n], index) => `${index === 0 ? count(n, "call") : String(n)} ${what}`)
        .join(", "),
      detail: undefined,
    };
  }

  if (trouble.length > 0) {
    const landed = [
      work.changed.size > 0 ? `${count(work.changed.size, "file")} edited` : undefined,
      work.read.size > 0 ? `${count(work.read.size, "file")} read` : undefined,
      work.listed.size > 0
        ? `${count(work.listed.size, "directory", "directories")} listed`
        : undefined,
      work.commands > 0 ? `${count(work.commands, "command")} succeeded` : undefined,
      work.tools > 0 ? `${count(work.tools, "tool")} succeeded` : undefined,
    ].filter((text): text is string => text !== undefined);

    return {
      verb: [...landed, ...trouble.map(([what, n]) => `${String(n)} ${what}`)].join(", "),
      detail: undefined,
    };
  }

  const lead = leadingWork(done);

  return { verb: LEAD_VERBS[lead].past, detail: workDetail(work, lead) };
}

function leadingWork(calls: readonly StepToolData[]): Lead {
  const kinds = new Set(calls.map((call) => call.toolClass.kind));

  if (kinds.has("edit")) return "edit";

  return kinds.has("read") || kinds.has("list") ? "explore" : "run";
}

function tallyWork(calls: readonly StepToolData[]): Work {
  const paths = (kind: "edit" | "read" | "list") =>
    new Set(calls.flatMap((call) => (call.toolClass.kind === kind ? [call.toolClass.path] : [])));

  return {
    changed: paths("edit"),
    read: paths("read"),
    listed: paths("list"),
    commands: calls.filter((call) => call.toolClass.kind === "shell").length,
    tools: calls.filter((call) => call.toolClass.kind === "delegate" || call.toolClass.kind === "custom").length,
  };
}

function workDetail(work: Work, lead: Lead): string {
  const [edited] = work.changed;
  const [read] = work.read;

  const changed =
    work.changed.size === 0
      ? undefined
      : work.changed.size === 1 && edited !== undefined
        ? basename(edited)
        : count(work.changed.size, "file");

  const files =
    work.read.size === 1 && work.listed.size === 0 && read !== undefined
      ? basename(read)
      : work.read.size > 0
        ? count(work.read.size, "file")
        : undefined;

  const directories =
    work.listed.size > 0 ? count(work.listed.size, "directory", "directories") : undefined;

  const explored = [directories, files].filter((text): text is string => text !== undefined).join(", ");

  const ran = [
    work.commands > 0 ? count(work.commands, "command") : undefined,
    work.tools > 0 ? count(work.tools, "tool") : undefined,
  ]
    .filter((text): text is string => text !== undefined)
    .join(", ");

  return [
    changed,
    explored === "" ? undefined : lead === "explore" ? explored : `explored ${explored}`,
    ran === "" ? undefined : lead === "run" ? ran : `ran ${ran}`,
  ]
    .filter((text): text is string => text !== undefined)
    .join(", ");
}

function count(n: number, noun: string, plural = `${noun}s`): string {
  return `${String(n)} ${n === 1 ? noun : plural}`;
}

import { formatWholeDuration, toolStatus } from "./tool-words.ts";
import { pathLeaf } from "./tool-facts.ts";
import { thinkingHeading } from "./thinking-heading.ts";
import { stepEntries } from "./group-entries.ts";
import type { StepEntry } from "./group-entries.ts";
import type { StepPart } from "./turn-groups.ts";
import { partKey } from "./step-parts.ts";
import type { ToolPart } from "./step-parts.ts";

/** A step group's headline: the verb, such as "Explored", and what follows it. */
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
  readonly searches: number;
  readonly commands: number;
  readonly tools: number;
}

/** What a step group shows, as {@linkcode stepGroupFacts} reads it. */
export interface StepGroupFacts {
  readonly entries: readonly StepEntry[];
  readonly line: StepGroupLine;
  readonly thinkingOnly: boolean;
  readonly titled: boolean;
  readonly hasContent: boolean;
  readonly openKey: string | undefined;
}

/** Reads a step group: its lines, headline, and whether it is a lone titled thought. */
export function stepGroupFacts(parts: readonly StepPart[], running: boolean): StepGroupFacts {
  const first = parts[0];
  const last = parts.at(-1);
  const lastAt = last?.endedAt ?? last?.at;

  const durationMs =
    first === undefined || running ? 0 : Math.max(0, (lastAt ?? first.at) - first.at);

  const thinkingOnly = parts.every((part) => part.kind === "thinking");
  const entries = stepEntries(parts, !thinkingOnly);
  const titled = !running && thinkingOnly && parts.length === 1 && first !== undefined;

  return {
    entries,
    line: stepGroupLine({ parts, durationMs, running }),
    thinkingOnly,
    titled,
    hasContent:
      entries.length > 0 &&
      !(titled && first.kind === "thinking" && thinkingHeading(first.markdown).body.trim() === ""),
    openKey: first === undefined ? undefined : partKey(first),
  };
}

/** The headline of a step group, in the present tense while it runs. */
export function stepGroupLine({
  parts,
  durationMs,
  running,
}: {
  readonly parts: readonly StepPart[];
  readonly durationMs: number;
  readonly running: boolean;
}): StepGroupLine {
  if (!running) return settledSummary(parts, durationMs);
  const calls = parts.filter((part) => part.kind === "tool");

  if (calls.length === 0) return { verb: "Thinking", detail: undefined };
  const lead = leadingWork(calls);

  const work = tallyWork(
    calls.filter((call) => !["failure", "stopped"].includes(toolStatus(call).tone)),
  );

  return { verb: LEAD_VERBS[lead].live, detail: workDetail(work, lead) };
}

function settledSummary(parts: readonly StepPart[], durationMs: number) {
  const calls = parts.filter((part) => part.kind === "tool");
  const tones = calls.map((call) => toolStatus(call).tone);
  const done = calls.filter((_, index) => tones[index] === "success");
  const failed = tones.filter((tone) => tone === "failure").length;
  const stopped = tones.filter((tone) => tone === "stopped").length;
  const work = tallyWork(done);

  if (done.length + failed + stopped === 0) {
    const { title } = thinkingHeading(
      parts.map((part) => (part.kind === "thinking" ? part.markdown : "")).join("\n\n"),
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
      work.searches > 0 ? `${count(work.searches, "search", "searches")} succeeded` : undefined,
      work.commands > 0 ? `${count(work.commands, "command")} succeeded` : undefined,
      work.tools > 0 ? `${count(work.tools, "tool")} succeeded` : undefined,
    ].filter((text) => text !== undefined);

    return {
      verb: [...landed, ...trouble.map(([what, n]) => `${String(n)} ${what}`)].join(", "),
      detail: undefined,
    };
  }

  const lead = leadingWork(done);

  return { verb: LEAD_VERBS[lead].past, detail: workDetail(work, lead) };
}

function leadingWork(calls: readonly ToolPart[]): Lead {
  const kinds = new Set(
    calls.map((call) => (call.class.kind === "pending" ? call.class.tool : call.class.kind)),
  );

  if (kinds.has("edit")) return "edit";

  return kinds.has("read") || kinds.has("list") || kinds.has("search") ? "explore" : "run";
}

function tallyWork(calls: readonly ToolPart[]): Work {
  const paths = (kind: "edit" | "read" | "list") =>
    new Set(calls.flatMap((call) => (call.class.kind === kind ? [call.class.path] : [])));
  const changed = new Set(
    calls.flatMap((call) => {
      if (call.class.kind !== "edit") return [];
      const edited = call.edits.map((edit) => edit.path);

      return edited.length > 1 ? edited : [call.class.path];
    }),
  );

  return {
    changed,
    read: paths("read"),
    listed: paths("list"),
    searches: calls.filter((call) => call.class.kind === "search").length,
    commands: calls.filter((call) => call.class.kind === "shell").length,
    tools: calls.filter((call) => ["delegate", "script", "mcp", "custom"].includes(call.class.kind))
      .length,
  };
}

function workDetail(work: Work, lead: Lead): string | undefined {
  const [edited] = work.changed;
  const [read] = work.read;

  const changed =
    work.changed.size === 0
      ? undefined
      : work.changed.size === 1 && edited !== undefined
        ? pathLeaf(edited)
        : count(work.changed.size, "file");

  const files =
    work.read.size === 1 && work.listed.size === 0 && read !== undefined
      ? pathLeaf(read)
      : work.read.size > 0
        ? count(work.read.size, "file")
        : undefined;

  const directories =
    work.listed.size > 0 ? count(work.listed.size, "directory", "directories") : undefined;

  const searches = work.searches > 0 ? count(work.searches, "search", "searches") : undefined;

  const explored = [directories, files, searches].filter((text) => text !== undefined).join(", ");

  const ran = [
    work.commands > 0 ? count(work.commands, "command") : undefined,
    work.tools > 0 ? count(work.tools, "tool") : undefined,
  ]
    .filter((text) => text !== undefined)
    .join(", ");

  if ({ edit: changed ?? "", explore: explored, run: ran }[lead] === "") return undefined;

  return [
    changed,
    explored === "" ? undefined : lead === "explore" ? explored : `explored ${explored}`,
    ran === "" ? undefined : lead === "run" ? ran : `ran ${ran}`,
  ]
    .filter((text) => text !== undefined)
    .join(", ");
}

function count(n: number, noun: string, plural = `${noun}s`): string {
  return `${String(n)} ${n === 1 ? noun : plural}`;
}

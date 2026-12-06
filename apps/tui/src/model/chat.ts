import type {
  ChatsChange,
  ChatsEdit,
  ChatsEntry,
  ChatsPart,
  IdChat,
  IdEntry,
  IdRun,
  StoreChanges,
  StoreChat,
  StoreItem,
  StoreOption,
  StoreQuestion,
  StoreRun,
} from "@nyte-ai/sdk/server";

export interface LiveText {
  readonly id: string;
  readonly kind: "text" | "thinking" | "tool";
  readonly text: string;
}

/** One chat as `chats.watch` has brought it so far. */
export interface ChatView {
  readonly info: StoreChat;
  readonly entries: ReadonlyMap<IdEntry, ChatsEntry>;
  readonly runs: ReadonlyMap<IdRun, StoreRun>;
  readonly inbox: readonly StoreItem[];
  readonly questions: readonly StoreQuestion[];
  readonly live: { readonly run: IdRun; readonly items: readonly LiveText[] } | null;
}

export type ToolState = "running" | "ok" | "error" | "unknown" | "stopped";

export type Row =
  | {
      readonly kind: "user";
      readonly key: string;
      readonly entry: IdEntry;
      readonly text: string;
      readonly from: IdChat | null;
      readonly branch: number;
      readonly branches: number;
    }
  | { readonly kind: "text"; readonly key: string; readonly text: string; readonly live: boolean }
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly text: string;
      readonly live: boolean;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly name: string;
      readonly summary: string;
      readonly output: string;
      readonly state: ToolState;
      readonly edits: readonly ChatsEdit[];
    }
  | {
      readonly kind: "changes";
      readonly key: string;
      readonly run: IdRun;
      readonly changes: StoreChanges;
    }
  | {
      readonly kind: "ended";
      readonly key: string;
      readonly tone: "error" | "dim";
      readonly text: string;
    };

/** Applies one event the way `chats.watch` says to: add the entries, replace the runs it names, replace the rest. */
export function applyChatEvent(view: ChatView | null, event: ChatsChange): ChatView {
  const from = event.snapshot === true ? null : view;
  const entries = new Map(from?.entries);
  const runs = new Map(from?.runs);

  for (const entry of event.entries ?? []) entries.set(entry.id, entry);

  for (const run of event.runs ?? []) runs.set(run.id, run);

  const info = event.chat ?? from?.info;

  if (info === undefined) throw new Error("First chat event must include chat info.");

  return {
    info,
    entries,
    runs,
    inbox: event.inbox ?? from?.inbox ?? [],
    questions: event.questions ?? from?.questions ?? [],
    live: liveAfter(from?.live ?? null, event.live, event.chat === undefined),
  };
}

function liveAfter(
  held: ChatView["live"],
  next: ChatsChange["live"],
  deltaOnly: boolean,
): ChatView["live"] {
  if (next === undefined) return null;
  const before = held?.run === next.run ? held.items : [];

  if (deltaOnly) {
    const merged = before.map((item) => ({ ...item }));

    for (const item of next.items) {
      const at = merged.findIndex((candidate) => candidate.id === item.id);
      const existing = at >= 0 ? merged[at] : undefined;

      if (existing === undefined) {
        merged.push({ id: item.id, kind: item.kind, text: item.text });
      } else {
        merged[at] = {
          id: item.id,
          kind: item.kind,
          text: item.offset === 0 ? item.text : existing.text + item.text,
        };
      }
    }

    return { run: next.run, items: merged };
  }

  return {
    run: next.run,
    items: next.items.map((item) => {
      const known = before.find((candidate) => candidate.id === item.id);

      return {
        id: item.id,
        kind: item.kind,
        text: item.offset === 0 || known === undefined ? item.text : known.text + item.text,
      };
    }),
  };
}

/** The entries from a root to the chat's head, oldest first. */
export function headPath(view: ChatView): readonly ChatsEntry[] {
  const path: ChatsEntry[] = [];

  for (
    let entry = view.info.head === undefined ? undefined : view.entries.get(view.info.head);
    entry !== undefined;
    entry = entry.parent === undefined ? undefined : view.entries.get(entry.parent)
  ) {
    path.push(entry);
  }

  return path.toReversed();
}

/** The run that is queued, going or stopping, if there is one. */
export function liveRun(view: ChatView | null): StoreRun | null {
  if (view === null) return null;
  let found: StoreRun | null = null;

  for (const run of view.runs.values()) {
    const going = run.status === "queued" || run.status === "running" || run.status === "stopping";

    if (going && (found === null || run.created_at > found.created_at)) found = run;
  }

  return found;
}

/** The run of the entry the head is on: the one whose end the transcript shows last. */
export function headRun(view: ChatView | null): StoreRun | null {
  const head = view?.info.head === undefined ? undefined : view.entries.get(view.info.head);

  return head === undefined ? null : (view?.runs.get(head.run) ?? null);
}

export function entryText(entry: ChatsEntry): string {
  return entry.message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

/** The user's own messages that share an entry's parent: the branches an edit made there. */
export function siblings(view: ChatView, entry: ChatsEntry): readonly ChatsEntry[] {
  return [...view.entries.values()]
    .filter(
      (other) =>
        other.parent === entry.parent &&
        other.message.role === "user" &&
        other.message.from === undefined,
    )
    .toSorted((a, b) => a.number - b.number);
}

export function toolSummary(name: string, input: ChatsPart["input"]): string {
  const text = (key: string): string | null => {
    const value = input?.[key];

    return typeof value === "string" ? value : null;
  };

  if (name === "shell") return `$ ${text("command") ?? ""}`;

  if (name === "edit") return `edit ${text("path") ?? ""}`;
  const task = text("task") ?? text("prompt") ?? text("text");

  if (task !== null) return `${name}: ${task.split("\n")[0] ?? ""}`;

  return input === undefined || Object.keys(input).length === 0
    ? name
    : `${name} ${JSON.stringify(input)}`;
}

export function transcript(view: ChatView | null): readonly Row[] {
  if (view === null) return [];
  const path = headPath(view);
  const results = new Map<string, ChatsEntry>();

  for (const entry of path) {
    if (entry.message.role === "tool" && entry.message.call !== undefined) {
      results.set(entry.message.call, entry);
    }
  }
  const live = view.live;
  const liveTools = new Map(
    (live?.items ?? []).filter((item) => item.kind === "tool").map((item) => [item.id, item.text]),
  );
  const rows: Row[] = [];

  for (const [index, entry] of path.entries()) {
    rows.push(...entryRows(view, entry, results, liveTools));
    const next = path[index + 1];

    if (next?.run !== entry.run) rows.push(...runEndRows(view.runs.get(entry.run)));
  }
  const last = path.at(-1);

  if (live !== null && (last === undefined || last.run === live.run)) {
    for (const item of live.items) {
      if (item.kind !== "tool" && item.text !== "") {
        rows.push({ kind: item.kind, key: item.id, text: item.text, live: true });
      }
    }
  }

  return rows;
}

function entryRows(
  view: ChatView,
  entry: ChatsEntry,
  results: ReadonlyMap<string, ChatsEntry>,
  liveTools: ReadonlyMap<string, string>,
): readonly Row[] {
  const { message } = entry;

  if (message.role === "user") {
    const branches = message.from === undefined ? siblings(view, entry) : [entry];

    return [
      {
        kind: "user",
        key: entry.id,
        entry: entry.id,
        text: entryText(entry),
        from: message.from ?? null,
        branch: branches.findIndex((other) => other.id === entry.id) + 1,
        branches: branches.length,
      },
    ];
  }

  if (message.role === "tool") {
    return message.call !== undefined && results.get(message.call) === entry
      ? []
      : [toolRow(entry.id, message.name ?? "tool", "", entry, undefined)];
  }

  return message.parts.flatMap((part, index): readonly Row[] => {
    const key = `${entry.id}:${String(index)}`;

    if (part.type === "tool_call") {
      const call = part.id ?? key;

      return [
        toolRow(
          key,
          part.name ?? "tool",
          toolSummary(part.name ?? "tool", part.input),
          results.get(call),
          liveTools.get(call),
        ),
      ];
    }

    if ((part.text ?? "") === "") return [];

    return [{ kind: part.type, key, text: part.text ?? "", live: false }];
  });
}

function toolRow(
  key: string,
  name: string,
  summary: string,
  result: ChatsEntry | undefined,
  liveOutput: string | undefined,
): Row {
  return {
    kind: "tool",
    key,
    name,
    summary: summary === "" ? name : summary,
    output: result === undefined ? (liveOutput ?? "") : entryText(result),
    state: result === undefined ? "running" : (result.message.outcome ?? "ok"),
    edits: result?.message.edits ?? [],
  };
}

function runEndRows(run: StoreRun | undefined): readonly Row[] {
  if (run === undefined) return [];
  const rows: Row[] = [];

  if (run.changes !== undefined) {
    rows.push({ kind: "changes", key: `${run.id}:changes`, run: run.id, changes: run.changes });
  }

  if (run.status === "failed") {
    rows.push({
      kind: "ended",
      key: `${run.id}:end`,
      tone: "error",
      text: run.error ?? "The run failed.",
    });
  }

  if (run.status === "stopped") {
    rows.push({ kind: "ended", key: `${run.id}:end`, tone: "dim", text: "Stopped" });
  }

  return rows;
}

/** The options a question offers, or null when it wants free text. The server sends an empty list for that. */
export function choices(question: StoreQuestion | null | undefined): readonly StoreOption[] | null {
  const options = question?.options ?? [];

  return options.length === 0 ? null : options;
}

import { randomUUIDv7 } from "node:crypto";
import type {
  ActivityAct,
  ActivityAction,
  ActivityQuestion,
  ApiJSONObject,
  ChatsEntry,
  ChatsLiveKind,
  ChatsMessage,
  ChatsOutcome,
  ChatsPart,
  ChatsToolKind,
  ChatsWrite,
  ExtensionsTool,
  Events,
  IdChat,
  IdEntry,
  IdRun,
  Params,
  ResourcesInstructions,
  Result,
  Server,
  StoreChat,
  StoreCompaction,
  StoreModel,
  StoreThinking,
  StoreUsage,
} from "@nyte-ai/sdk/server";
import { truncateUtf8 } from "./read.ts";

const PROGRESS_BATCH_MS = 40;
const ACTIVITY_ID_LIMIT_BYTES = 256;
const ACTIVITY_TITLE_LIMIT_BYTES = 1024;
const ACTIVITY_MSG_LIMIT_BYTES = 1024;

interface ActiveJob extends JobReport {
  readonly controller: AbortController;
}

interface ToolResult {
  readonly call: string;
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
  readonly child?: IdChat;
}

interface RunningTool {
  readonly name: string;
  readonly input?: ApiJSONObject;
}

/** Locates a tool at its own call or inside a parent call. */
export interface ToolPlace {
  readonly kind: "call" | "parent";
  readonly id: string;
}

interface JobReport {
  readonly state: "working" | "done" | "error";
  readonly title: string;
  readonly msg?: string;
}

/** A claimed run and the actions its engine can perform. */
export interface Turn {
  readonly run: IdRun;
  readonly input: IdEntry;
  readonly chat: StoreChat;
  readonly history: readonly ChatsEntry[];
  readonly model: StoreModel;
  readonly thinking?: StoreThinking;
  readonly instructions?: ResourcesInstructions;
  readonly compaction?: StoreCompaction;
  readonly untitled?: boolean;
  readonly cutOff?: boolean;
  /** The owner doesn't trust the folder with the whole repository it is in. An older server doesn't say. */
  readonly untrusted?: boolean;
  /** The folders an agent with a trust of its own has to take for untrusted, as the owner denied one of them. */
  readonly distrust?: readonly string[];
  readonly toolKinds?: readonly ChatsToolKind[];
  lastEntry(): IdEntry;
  tools(): Promise<ExtensionsTool[]>;
  readonly progress: (item: string, kind: ChatsLiveKind, text: string, tool?: RunningTool) => void;
  readonly retrying: (attempt: number, delayMs: number, reason: string) => void;
  readonly reportJob: (id: string, report: JobReport) => void;
  /** Saves a message. `shown` names the progress items it is made of, which it takes the place of. */
  append(parts: ChatsPart[], usage?: StoreUsage, shown?: readonly string[]): Promise<ChatsEntry>;
  /** Adds what the run spent that no message carries. */
  spend(usage: StoreUsage): Promise<void>;
  compact(summary: string): Promise<ChatsEntry>;
  result(result: ToolResult): Promise<ChatsEntry>;
  callTool(call: string): Promise<ChatsMessage>;
  runTool(
    name: string,
    input: ApiJSONObject,
    place: ToolPlace | undefined,
    signal: AbortSignal,
  ): Promise<Result<"tools.run">>;
  readonly ask: (text: string, actions?: ActivityAction[]) => Promise<ActivityAct>;
  /** Questions the owner answers with a choice or in their own words. */
  readonly askQuestions: (questions: ActivityQuestion[]) => Promise<ActivityAct>;
  waitSteers(signal: AbortSignal): Promise<void>;
  take(): Promise<ChatsEntry[]>;
  attachment(path: string): Promise<Result<"runs.attachment">>;
  readBlob(name: string, callSignal?: AbortSignal): Promise<string | undefined>;
  writeBlob(name: string, value: string, callSignal?: AbortSignal): Promise<void>;
  setTitle(title: string, callSignal?: AbortSignal): Promise<void>;
  recordOutcome(error: string | undefined): Promise<void>;
  hold(tree?: string): Promise<() => Promise<void>>;
  /** Has a stopped run's release of its hold leave alone what the agent has working in the background. */
  keepProcesses(): Promise<void>;
}

type ProgressParams = Params<"runs.progress">;

/** A run with a way to drain live progress before releasing it. */
export interface OpenTurn {
  readonly turn: Turn;
  drainProgress(): Promise<void>;
}

/** Batches progress and orders the writes for a claimed run. */
export function openTurn(
  server: Server,
  claimed: Events<"runs.claim"> & { readonly model: StoreModel },
  claimSignal: AbortSignal,
): OpenTurn {
  const runId = claimed.run.id;
  let latestEntry = claimed.history.at(-1);
  let pendingProgress = new Map<string, ProgressParams>();
  let cachedToolsPromise: Promise<ExtensionsTool[]> | undefined;
  let flushTimer: NodeJS.Timeout | undefined;
  let progressOnTheWire = Promise.resolve();
  const jobs = new Map<string, ActiveJob>();

  const flushProgress = (): void => {
    progressOnTheWire = progressOnTheWire.then(async () => {
      const batch = pendingProgress;

      pendingProgress = new Map();
      flushTimer = undefined;

      for (const params of batch.values()) {
        await server.call("runs.progress", params, { signal: claimSignal }).catch(() => undefined);
      }
    });
  };

  const askOwner = async (
    asked: Pick<Params<"activity.notify">, "msg" | "actions" | "questions">,
  ): Promise<ActivityAct> => {
    const questionNotification = {
      id: `${runId}/question_${randomUUIDv7()}`,
      app: "agent",
      state: "blocked",
      kind: "question",
      chat: claimed.chat.id,
      run: runId,
      ...asked,
    } satisfies Params<"activity.notify">;

    for await (const act of server.watch("activity.notify", questionNotification, {
      signal: claimSignal,
    })) {
      return act;
    }

    throw new Error("The question was withdrawn before the owner answered it.");
  };

  const drainProgress = async (): Promise<void> => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pendingProgress = new Map();

    await progressOnTheWire;
  };

  const settleProgress = async (saved: readonly string[]): Promise<void> => {
    for (const item of saved) pendingProgress.delete(item);
    await progressOnTheWire;
  };

  const advanceLatestEntry = (entry: ChatsEntry): ChatsEntry => {
    if (latestEntry === undefined || entry.number > latestEntry.number) latestEntry = entry;

    return entry;
  };

  return {
    drainProgress,
    turn: {
      run: runId,
      input: claimed.run.input,
      chat: claimed.chat,
      history: claimed.history,
      model: claimed.model,
      thinking: claimed.thinking,
      instructions: claimed.instructions,
      compaction: claimed.compact,
      untitled: claimed.untitled,
      cutOff: claimed.cut_off,
      untrusted: claimed.untrusted,
      distrust: claimed.distrust,
      toolKinds: claimed.tools,

      lastEntry: () => latestEntry?.id ?? claimed.run.input,

      tools() {
        cachedToolsPromise ??= server
          .call("tools.list", { run: runId }, { signal: claimSignal })
          .then(({ tools }) => tools)
          .catch((error: unknown) => {
            cachedToolsPromise = undefined;

            throw error;
          });

        return cachedToolsPromise;
      },

      progress(item, kind, text, tool) {
        if (text === "" && tool === undefined && kind !== "compaction") return;
        const pendingKey = kind === "tool_input" ? `${kind}:${item}` : item;
        const pending = pendingProgress.get(pendingKey);

        if (pending === undefined) {
          pendingProgress.set(pendingKey, {
            run: runId,
            item,
            kind,
            text,
            name: tool?.name,
            input: tool?.input,
          });
        } else {
          pending.text = (pending.text ?? "") + text;
          if (tool !== undefined) Object.assign(pending, { name: tool.name, input: tool.input });
        }

        flushTimer ??= setTimeout(flushProgress, PROGRESS_BATCH_MS);
      },

      retrying(attempt, delayMs, reason) {
        pendingProgress.set(`retry_${attempt}`, {
          run: runId,
          item: `retry_${attempt}`,
          kind: "retry",
          text: reason,
          attempt,
          until: new Date(Date.now() + delayMs).toISOString(),
        });
        flushTimer ??= setTimeout(flushProgress, PROGRESS_BATCH_MS);
      },

      reportJob(job, report) {
        if (claimSignal.aborted) return;
        const id = truncateUtf8(`${runId}/job_${job}`, ACTIVITY_ID_LIMIT_BYTES);
        const title = truncateUtf8(report.title, ACTIVITY_TITLE_LIMIT_BYTES);
        const msg = report.msg && truncateUtf8(report.msg, ACTIVITY_MSG_LIMIT_BYTES);
        const { state } = report;
        const previous = jobs.get(id);
        if (previous?.state === state && previous.title === title && previous.msg === msg) return;

        previous?.controller.abort();
        const controller = new AbortController();
        jobs.set(id, { controller, state, title, msg });
        const signal = AbortSignal.any([claimSignal, controller.signal]);
        const params = { id, app: "job", state, title, msg, chat: claimed.chat.id, run: runId };
        void server.call("activity.notify", params, { signal }).catch(() => undefined);
      },

      async append(parts, usage, shown) {
        await (shown === undefined ? drainProgress() : settleProgress(shown));
        const id: IdEntry = `entry_${randomUUIDv7()}`;

        return advanceLatestEntry(
          (
            await server.call(
              "runs.append",
              { run: runId, id, parts, usage },
              { signal: claimSignal },
            )
          ).entry,
        );
      },

      async spend(usage) {
        await server.call("runs.spend", { run: runId, usage }, { signal: claimSignal });
      },

      async compact(text) {
        await drainProgress();
        const id: IdEntry = claimed.compact?.id ?? `entry_${randomUUIDv7()}`;

        return advanceLatestEntry(
          (await server.call("runs.compact", { run: runId, id, text }, { signal: claimSignal }))
            .entry,
        );
      },

      async result(result) {
        await settleProgress([result.call]);

        return advanceLatestEntry(
          (await server.call("runs.result", { run: runId, ...result }, { signal: claimSignal }))
            .entry,
        );
      },

      async callTool(call) {
        return advanceLatestEntry(
          (await server.call("tools.call", { run: runId, call }, { signal: claimSignal })).entry,
        ).message;
      },

      runTool(name, input, place, signal) {
        const target = place && { [place.kind]: place.id };
        return server.call(
          "tools.run",
          { run: runId, name, input, ...target },
          { signal: AbortSignal.any([claimSignal, signal]) },
        );
      },

      ask: (text, actions) => askOwner({ msg: text, actions }),

      askQuestions: (questions) => askOwner({ questions }),

      async waitSteers(signal) {
        await server.call(
          "runs.wait",
          { run: runId },
          { signal: AbortSignal.any([claimSignal, signal]) },
        );
      },

      async take() {
        const after = latestEntry?.id ?? claimed.run.input;
        const { entries } = await server.call(
          "runs.take",
          { run: runId, after },
          { signal: claimSignal },
        );

        for (const entry of entries) advanceLatestEntry(entry);

        return entries;
      },

      attachment(path) {
        return server.call("runs.attachment", { run: runId, path }, { signal: claimSignal });
      },

      async readBlob(name, callSignal) {
        const blob = await server.call("blobs.read", { name }, { signal: callSignal });

        return blob.value;
      },

      async writeBlob(name, value, callSignal) {
        await server.call("blobs.write", { name, value }, { signal: callSignal });
      },

      async setTitle(title, callSignal) {
        await server.call("chats.title", { chat: claimed.chat.id, title }, { signal: callSignal });
      },

      async recordOutcome(error) {
        await server.call("runs.outcome", { run: runId, error }, { signal: claimSignal });
      },

      async keepProcesses() {
        await server.call("runs.keep", { run: runId });
      },

      async hold(tree) {
        const lease = new AbortController();
        const ready = Promise.withResolvers<void>();
        const holding = (async () => {
          for await (const { state } of server.watch(
            "runs.hold",
            { run: runId, tree },
            { signal: lease.signal },
          )) {
            if (state === "ready") ready.resolve();
          }
          ready.reject(new Error("runs.hold ended before ready."));
        })().catch((error: unknown) => ready.reject(error));

        await ready.promise;

        return async () => {
          lease.abort();
          await holding;
        };
      },
    },
  };
}

/** Where in the history the run's own messages start: its input is only the last of those that landed together. */
export function inputStart(turn: Pick<Turn, "history" | "input">): number {
  const { history } = turn;
  let start = history.findLastIndex((entry) => entry.id === turn.input);
  const run = history[start]?.run;

  while (history[start - 1]?.run === run && history[start - 1]?.message.role === "user") start -= 1;

  return start;
}

/** Returns the user messages accepted together at the start of this run. */
export function userEntriesForTurn(turn: Turn): ChatsEntry[] {
  const start = inputStart(turn);

  if (start < 0) return [];

  return turn.history.slice(start).filter((entry) => entry.message.role === "user");
}

/** Joins visible text parts in message order. */
export function joinText(message: ChatsMessage): string {
  let text = "";

  for (const part of message.parts) {
    if (part.type === "text") text += part.text ?? "";
  }

  return text;
}

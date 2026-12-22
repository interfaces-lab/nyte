import { randomUUIDv7 } from "node:crypto";
import type {
  ActivityAct,
  ActivityAction,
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

const PROGRESS_BATCH_MS = 40;
const ACTIVITY_ID_LIMIT_BYTES = 256;
const ACTIVITY_TITLE_LIMIT_BYTES = 1024;
const ACTIVITY_MSG_LIMIT_BYTES = 1024;

function truncateUtf8Bytes(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;
  let bytes = 0;
  let end = 0;

  for (const char of value) {
    const charBytes = Buffer.byteLength(char, "utf8");

    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    end += char.length;
  }

  return value.slice(0, end);
}

interface ActiveJobEntry {
  key?: string;
  controller?: AbortController;
  stream?: Promise<void>;
  pending?: JobReport;
  running: boolean;
  settled: Promise<void>;
}

interface ToolResult {
  readonly call: string;
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
}

interface RunningTool {
  readonly name: string;
  readonly input?: ApiJSONObject;
}

interface TakeOptions {
  readonly wait?: boolean;
  readonly signal?: AbortSignal;
}

/** The state of a job an agent runs on its own, as the owner's activity shows it. */
export interface JobReport {
  readonly state: "working" | "done" | "error";
  /** What the job is, such as the command a terminal runs. */
  readonly title: string;
  /** A line on how it is going or how it ended. */
  readonly msg?: string;
}

export interface Turn {
  readonly run: IdRun;
  readonly input: IdEntry;
  readonly chat: StoreChat;
  readonly history: readonly ChatsEntry[];
  /** The model the run uses: the chat's, or the server's default. */
  readonly model: StoreModel;
  readonly thinking?: StoreThinking;
  readonly instructions?: ResourcesInstructions;
  readonly compaction?: StoreCompaction;
  readonly untitled?: boolean;
  /** A server stop cut this run off. What it did last may be missing from `history`. */
  readonly cutOff?: boolean;
  readonly toolKinds?: readonly ChatsToolKind[];
  lastEntry(): IdEntry;
  tools(): Promise<ExtensionsTool[]>;
  progress(item: string, kind: ChatsLiveKind, text: string, tool?: RunningTool): void;
  retrying(attempt: number, delayMs: number, reason: string): void;
  /**
   * Shows a job in the owner's activity, or updates the one with the same `id` in this run. A
   * report that changes nothing is skipped. Long fields are cut to fit.
   */
  reportJob(id: string, report: JobReport): void;
  append(parts: ChatsPart[], usage?: StoreUsage): Promise<ChatsEntry>;
  compact(summary: string): Promise<ChatsEntry>;
  result(result: ToolResult): Promise<ChatsEntry>;
  callTool(call: string): Promise<ChatsMessage>;
  runTool(name: string, input: ApiJSONObject, call?: string): Promise<Result<"tools.run">>;
  ask(text: string, actions?: ActivityAction[]): Promise<ActivityAct>;
  take(options?: TakeOptions): Promise<ChatsEntry[]>;
  attachment(path: string): Promise<Result<"runs.attachment">>;
  readBlob(name: string, callSignal?: AbortSignal): Promise<string | undefined>;
  writeBlob(name: string, value: string, callSignal?: AbortSignal): Promise<void>;
  setTitle(title: string, callSignal?: AbortSignal): Promise<void>;
  /**
   * Tells the server that an agent's process tree, tagged with `tree` in `NYTE_TREE`, works for
   * the run, so a Stop ends it. Once the server holds it, it resolves to the function that lets go.
   */
  hold(tree?: string): Promise<() => Promise<void>>;
}

type ProgressParams = Params<"runs.progress">;

/** A turn and what the manager needs to end it. */
export interface OpenTurn {
  readonly turn: Turn;
  /**
   * Drops the live progress not yet sent, and waits for what is on its way and for every job
   * report to settle.
   */
  drainProgress(): Promise<void>;
}

/** Opens the turn of a claimed run, with the model the run uses. */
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
  const jobEntries = new Map<string, ActiveJobEntry>();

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

  const drainProgress = async (): Promise<void> => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pendingProgress = new Map();

    await progressOnTheWire;
    await Promise.allSettled([...jobEntries.values()].map((entry) => entry.settled));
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

      reportJob(id, report) {
        const prefix = `${runId}/job_`;
        const maxSuffixBytes = Math.max(
          0,
          ACTIVITY_ID_LIMIT_BYTES - Buffer.byteLength(prefix, "utf8"),
        );
        const recordId = `${prefix}${truncateUtf8Bytes(id, maxSuffixBytes)}`;
        const title = truncateUtf8Bytes(report.title, ACTIVITY_TITLE_LIMIT_BYTES);
        const msg =
          report.msg === undefined
            ? undefined
            : truncateUtf8Bytes(report.msg, ACTIVITY_MSG_LIMIT_BYTES);
        const normalized: JobReport = { state: report.state, title, msg };

        let entry = jobEntries.get(recordId);

        if (entry === undefined) {
          entry = { running: false, settled: Promise.resolve() };
          jobEntries.set(recordId, entry);
        }

        entry.pending = normalized;
        if (entry.running) return;
        entry.running = true;

        const activeEntry = entry;

        activeEntry.settled = (async () => {
          try {
            while (activeEntry.pending !== undefined && !claimSignal.aborted) {
              const next = activeEntry.pending;

              activeEntry.pending = undefined;
              const nextKey = `${next.state}\0${next.title}\0${next.msg ?? ""}`;

              if (activeEntry.key === nextKey) continue;

              if (activeEntry.controller !== undefined) {
                activeEntry.controller.abort();
                await activeEntry.stream;
                activeEntry.controller = undefined;
                activeEntry.stream = undefined;
              }
              if (claimSignal.aborted) break;

              const controller = new AbortController();
              const signal = AbortSignal.any([claimSignal, controller.signal]);
              const params = {
                id: recordId,
                app: "job",
                state: next.state,
                title: next.title,
                ...(next.msg === undefined ? {} : { msg: next.msg }),
                chat: claimed.chat.id,
                run: runId,
              } satisfies Params<"activity.notify">;
              const stream = (async () => {
                try {
                  for await (const _act of server.watch("activity.notify", params, { signal })) {
                    continue;
                  }
                } catch {}
              })();

              activeEntry.key = nextKey;
              activeEntry.controller = controller;
              activeEntry.stream = stream;
            }
          } finally {
            activeEntry.running = false;
          }
        })();
      },

      async append(parts, usage) {
        await drainProgress();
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

      async compact(text) {
        await drainProgress();
        const id: IdEntry = claimed.compact?.id ?? `entry_${randomUUIDv7()}`;

        return advanceLatestEntry(
          (await server.call("runs.compact", { run: runId, id, text }, { signal: claimSignal }))
            .entry,
        );
      },

      async result(result) {
        await drainProgress();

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

      runTool(name, input, call) {
        return server.call("tools.run", { run: runId, name, input, call }, { signal: claimSignal });
      },

      async ask(text, actions) {
        const questionNotification = {
          id: `${runId}/question_${randomUUIDv7()}`,
          app: "agent",
          state: "blocked",
          kind: "question",
          msg: text,
          chat: claimed.chat.id,
          run: runId,
          actions,
        } satisfies Params<"activity.notify">;

        for await (const act of server.watch("activity.notify", questionNotification, {
          signal: claimSignal,
        })) {
          return act;
        }

        throw new Error("The question was withdrawn before the owner answered it.");
      },

      async take(options) {
        const after = latestEntry?.id ?? claimed.run.input;
        const callSignal =
          options?.signal === undefined
            ? claimSignal
            : AbortSignal.any([claimSignal, options.signal]);
        const { entries } = await server.call(
          "runs.take",
          { run: runId, after, wait: options?.wait },
          { signal: callSignal },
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

export function userEntriesForTurn(turn: Turn): ChatsEntry[] {
  const start = turn.history.findLastIndex((entry) => entry.id === turn.input);

  if (start < 0) return [];

  return turn.history.slice(start).filter((entry) => entry.message.role === "user");
}

export function joinText(message: ChatsMessage): string {
  let text = "";

  for (const part of message.parts) {
    if (part.type === "text") text += part.text ?? "";
  }

  return text;
}

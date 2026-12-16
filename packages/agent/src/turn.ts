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

export interface ToolResult {
  readonly call: string;
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
}

export interface RunningTool {
  readonly name: string;
  readonly input?: ApiJSONObject;
}

export interface ExternalHold {
  readonly stopping: AbortSignal;
  release(): Promise<void>;
}

export interface TakeOptions {
  readonly wait?: boolean;
  readonly signal?: AbortSignal;
}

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
  readonly toolKinds?: readonly ChatsToolKind[];
  lastEntry(): IdEntry;
  tools(): Promise<ExtensionsTool[]>;
  progress(item: string, kind: ChatsLiveKind, text: string, tool?: RunningTool): void;
  retrying(attempt: number, delayMs: number, reason: string): void;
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
  hold(tree?: string): Promise<ExternalHold>;
}

type ProgressParams = Params<"runs.progress">;

export interface OpenTurn {
  readonly turn: Turn;
  drainProgress(): Promise<void>;
}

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

  const drainProgress = (): Promise<void> => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pendingProgress = new Map();

    return progressOnTheWire;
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
        const pending = pendingProgress.get(item);

        if (pending === undefined) {
          pendingProgress.set(item, {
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
        const leaseController = new AbortController();
        const stopController = new AbortController();
        const ready = Promise.withResolvers<void>();
        let readySettled = false;

        const settleReady = (error?: unknown): void => {
          if (readySettled) return;
          readySettled = true;
          if (error === undefined) ready.resolve();
          else ready.reject(error);
        };

        const watchTask = (async () => {
          try {
            for await (const event of server.watch(
              "runs.hold",
              { run: runId, tree },
              { signal: leaseController.signal },
            )) {
              if (event.state === "ready") settleReady();
              else if (event.state === "stopping") {
                stopController.abort(new Error("The run is stopping."));
              }
            }

            if (!leaseController.signal.aborted) {
              stopController.abort(new Error("The run was force stopped."));
            }
          } catch (error) {
            if (!readySettled) settleReady(error);
            else if (!leaseController.signal.aborted) stopController.abort(error);
          } finally {
            settleReady(new Error("runs.hold ended before ready."));
          }
        })();

        await ready.promise;

        return {
          stopping: stopController.signal,
          async release() {
            leaseController.abort();
            await watchTask.catch(() => undefined);
          },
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

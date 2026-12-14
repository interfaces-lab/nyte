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

const PROGRESS_EVERY_MS = 40;

/** The result of a tool call the engine ran itself. `outcome` is ok unless given. */
export interface ToolResult {
  readonly call: string;
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
}

/** A tool the engine runs before it saves the call, as `Turn.progress` shows it. */
export interface RunningTool {
  readonly name: string;
  readonly input?: ApiJSONObject;
}

/** Active external-work lease on a claimed run. */
export interface ExternalHold {
  /**
   * Aborts when the server asks the run to stop, and when it ends the lease itself because the run
   * was force stopped and the harness's processes were killed.
   */
  readonly stopping: AbortSignal;
  /** Releases the lease so the server can take the after snapshot and finish stopping. */
  release(): Promise<void>;
}

/** Options for reading a text file in the claimed run's folder. */
export interface ReadFileOptions {
  readonly line?: number;
  readonly limit?: number;
}

/** Options for taking steered messages during a run. */
export interface TakeOptions {
  readonly wait?: boolean;
  readonly signal?: AbortSignal;
}

/** A continuation run opened by a live external session on an idle chat. */
export interface ContinuedTurn {
  readonly turn: Turn;
  readonly signal: AbortSignal;
  finish(error?: string): Promise<void>;
  close(): Promise<void>;
}
/**
 * One claimed run as an engine sees it. Its methods write to the run for as long as the claim is
 * held: once the claim ends, the signal `Engine.run` was given aborts and every method rejects with
 * its reason. Call them one at a time, but for `progress`, which never waits, and `callTool`, which
 * may run several of a message's calls at once.
 */
export interface Turn {
  readonly run: IdRun;
  /** The ID of the entry that started the run. */
  readonly input: IdEntry;
  readonly chat: StoreChat;
  /** The chat from its root to the run's latest entry when it was claimed. */
  readonly history: readonly ChatsEntry[];
  /**
   * The model to answer with: the chat's own, or the server's default. Absent when the owner has
   * chosen neither.
   */
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  /**
   * What the chat's folder and the owner's home add to the system prompt: sections to place by
   * order among the engine's own, or `system` to replace them, and `append` to follow them.
   */
  readonly instructions?: ResourcesInstructions;
  /**
   * Present when the owner asked this run to compact the chat: summarize the history with
   * `compact`, minding `instructions`, and do nothing else. The summary is saved under its `id`.
   */
  readonly compaction?: StoreCompaction;
  /**
   * True while the chat still has the title its first message gave it, which the engine may
   * replace with `chats.title`.
   */
  readonly untitled?: boolean;
  /**
   * The tool kinds the run may use, which its chat was made with; absent when it may use every
   * kind. `tools` lists only tools of these kinds, and an engine whose harness runs tools of its
   * own refuses a turn that has them.
   */
  readonly toolKinds?: readonly ChatsToolKind[];
  /**
   * Resolves once the server has ended the run, or the claim is lost: after `Engine.run` settles,
   * once the worker has finished it. Until then the chat can't be continued.
   */
  readonly ended: Promise<void>;
  /** Latest entry ID observed or written by this turn. */
  lastEntry(): IdEntry;
  /**
   * Lists the tools a run can call, the server's and the extensions' registered now, to offer them
   * to a model, read once for the turn: only those of `toolKinds` when given. `callTool` runs one.
   */
  tools(): Promise<ExtensionsTool[]>;
  /**
   * Shows text the run hasn't saved yet, added to the end of `item`: an ID of the engine's
   * choosing, or the call's ID for a tool. It never waits and never fails: text is gathered and
   * sent a few times a second, and a batch the server refuses is dropped, because the entry that
   * follows carries the text anyway. `tool` names a tool the engine runs before it saves the
   * call, so the run shows it from the start; with it, `text` may be empty. A `compaction` item
   * says the run is summarizing the chat before it goes on, and takes no text.
   */
  progress(item: string, kind: ChatsLiveKind, text: string, tool?: RunningTool): void;
  /**
   * Shows that the run is waiting out a provider error before it tries again: `attempt` is the
   * attempt that failed, from 1, and the next starts after `delayMs`. It replaces an earlier
   * notice, and the next attempt's text or thinking replaces it.
   */
  retrying(attempt: number, delayMs: number, reason: string): void;
  /**
   * Saves the assistant's message, with the tokens and cost the response took when they are known.
   * Progress not yet sent is dropped: the message is what it was showing.
   */
  append(parts: ChatsPart[], usage?: StoreUsage): Promise<ChatsEntry>;
  /**
   * Saves a summary of the chat so far, which a model is given in place of everything before it.
   * Refused while a tool call is open.
   */
  compact(summary: string): Promise<ChatsEntry>;
  /** Records the result of a tool call the engine ran itself, with what it wrote to files. */
  result(result: ToolResult): Promise<ChatsEntry>;
  /**
   * Has the server run a call that `append` saved, and resolves with its result once the tool has
   * ended. Watchers see the tool's output meanwhile.
   */
  callTool(call: string): Promise<ChatsMessage>;
  /**
   * Runs a server broker tool directly for this run without a pre-saved `runs.append` tool call,
   * returning output, outcome, and raw edits.
   */
  runTool(name: string, input: ApiJSONObject, call?: string): Promise<Result<"tools.run">>;
  /**
   * Puts a question to the owner, as a blocked activity record of the chat, and waits for the act
   * that answers it: one of `actions`, or text when there are none. Ending the run withdraws it.
   */
  ask(text: string, actions?: ActivityAction[]): Promise<ActivityAct>;
  /**
   * Lands the messages the owner steered into the run and resolves with the entries after the
   * latest one the turn had seen. Nothing lands while a tool call is open.
   */
  take(options?: TakeOptions): Promise<ChatsEntry[]>;
  /**
   * Reads a file sent to the chat, by the path its file part names: its bytes as base64 and its
   * media type as they are now. Refused for any other path, and for a file larger than 20 MB.
   */
  attachment(path: string): Promise<Result<"runs.attachment">>;
  /**
   * Reads a text file in the chat's folder as it is on disk.
   */
  readFile(path: string, options?: ReadFileOptions): Promise<string>;
  /**
   * Holds an external work lease on the run so recovery never requeues it and `runs.stop` waits
   * for release before snapshotting and ending. Pass `tree` to reap a `NYTE_TREE` subtree on stop
   * or disconnect. Once `stopping` aborts, interrupt the harness once and release within 10 s,
   * after its turn has ended and its processes have exited, or the run shows as unresponsive.
   */
  hold(tree?: string): Promise<ExternalHold>;
}

type Progress = Params<"runs.progress">;

/**
 * A turn, `settled`, which resolves once no progress of the turn's is on the wire, and `end`,
 * which resolves the turn's `ended` once the run's end is recorded or can't be.
 */
export interface OpenTurn {
  readonly turn: Turn;
  settled(): Promise<void>;
  end(): void;
}

/** Opens the turn for a claimed run. `signal` aborts when the claim ends, and with it every call. */
export function openTurn(
  server: Server,
  claimed: Events<"runs.claim">,
  signal: AbortSignal,
): OpenTurn {
  const run = claimed.run.id;
  let last = claimed.history.at(-1);
  let pending: Progress[] = [];
  let listed: Promise<ExtensionsTool[]> | undefined;
  let timer: NodeJS.Timeout | undefined;
  // WARNING: the server answers a connection's calls in any order, so an entry must wait for this, or late progress shows as live text after the entry it became.
  let progressOnTheWire = Promise.resolve();

  const flush = (): void => {
    progressOnTheWire = progressOnTheWire.then(async () => {
      const batch = pending;
      pending = [];
      timer = undefined;

      for (const params of batch) {
        await server.call("runs.progress", params, { signal }).catch(() => undefined);
      }
    });
  };

  const drop = (): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    pending = [];

    return progressOnTheWire;
  };

  const seen = (entry: ChatsEntry): ChatsEntry => {
    if (last === undefined || entry.number > last.number) last = entry;

    return entry;
  };

  const ended = Promise.withResolvers<void>();

  return {
    settled: drop,
    end: () => ended.resolve(),
    turn: {
      run,
      ended: ended.promise,
      input: claimed.run.input,
      chat: claimed.chat,
      history: claimed.history,
      model: claimed.model,
      thinking: claimed.thinking,
      instructions: claimed.instructions,
      compaction: claimed.compact,
      untitled: claimed.untitled,
      toolKinds: claimed.tools,

      lastEntry() {
        return last?.id ?? claimed.run.input;
      },

      tools() {
        listed ??= server
          .call("tools.list", { run }, { signal })
          .then(({ tools }) => tools)
          .catch((error: unknown) => {
            listed = undefined;

            throw error;
          });

        return listed;
      },

      progress(item, kind, text, tool) {
        if (text === "" && tool === undefined && kind !== "compaction") return;
        const latest = pending.at(-1);

        if (latest?.item === item) {
          latest.text = (latest.text ?? "") + text;
          if (tool !== undefined) Object.assign(latest, { name: tool.name, input: tool.input });
        } else {
          pending.push({ run, item, kind, text, name: tool?.name, input: tool?.input });
        }

        timer ??= setTimeout(flush, PROGRESS_EVERY_MS);
      },

      retrying(attempt, delayMs, reason) {
        const until = new Date(Date.now() + delayMs).toISOString();

        pending.push({
          run,
          item: `retry_${attempt}`,
          kind: "retry",
          text: reason,
          attempt,
          until,
        });
        timer ??= setTimeout(flush, PROGRESS_EVERY_MS);
      },

      async append(parts, usage) {
        await drop();
        const id: IdEntry = `entry_${randomUUIDv7()}`;

        return seen(
          (await server.call("runs.append", { run, id, parts, usage }, { signal })).entry,
        );
      },

      async compact(text) {
        await drop();
        const id: IdEntry = claimed.compact?.id ?? `entry_${randomUUIDv7()}`;

        return seen((await server.call("runs.compact", { run, id, text }, { signal })).entry);
      },

      async result(result) {
        await drop();

        return seen((await server.call("runs.result", { run, ...result }, { signal })).entry);
      },

      async callTool(call) {
        return seen((await server.call("tools.call", { run, call }, { signal })).entry).message;
      },

      async runTool(name, input, call) {
        return server.call("tools.run", { run, name, input, call }, { signal });
      },

      async ask(text, actions) {
        const record = {
          id: `${run}/question_${randomUUIDv7()}`,
          app: "agent",
          state: "blocked",
          kind: "question",
          msg: text,
          chat: claimed.chat.id,
          run,
          actions,
        } satisfies Params<"activity.notify">;

        for await (const act of server.watch("activity.notify", record, { signal })) return act;

        throw new Error("The question was withdrawn before the owner answered it.");
      },

      async take(options) {
        const after = last?.id ?? claimed.run.input;
        const callSignal =
          options?.signal === undefined ? signal : AbortSignal.any([signal, options.signal]);
        const { entries } = await server.call(
          "runs.take",
          { run, after, wait: options?.wait },
          { signal: callSignal },
        );

        // WARNING: A take that waited answers with entries from before an append made meanwhile, so the latest entry only ever moves forward.
        for (const entry of entries) seen(entry);

        return entries;
      },

      async attachment(path) {
        return server.call("runs.attachment", { run, path }, { signal });
      },

      async readFile(path, options) {
        const { text } = await server.call(
          "runs.read",
          { run, path, line: options?.line, limit: options?.limit },
          { signal },
        );

        return text;
      },

      async hold(tree) {
        const lease = new AbortController();
        const stopping = new AbortController();
        const ready = Promise.withResolvers<void>();
        let settled = false;

        const watch = (async () => {
          try {
            for await (const event of server.watch(
              "runs.hold",
              { run, tree },
              { signal: lease.signal },
            )) {
              if (event.state === "ready" && !settled) {
                settled = true;
                ready.resolve();
              } else if (event.state === "stopping") {
                stopping.abort(new Error("The run is stopping."));
              }
            }

            if (!lease.signal.aborted) stopping.abort(new Error("The run was force stopped."));
          } catch (error) {
            if (!settled) {
              settled = true;
              ready.reject(error);
            } else if (!lease.signal.aborted) {
              stopping.abort(error);
            }
          } finally {
            if (!settled) {
              settled = true;
              ready.reject(new Error("runs.hold ended before ready."));
            }
          }
        })();

        await ready.promise;

        return {
          stopping: stopping.signal,
          async release() {
            lease.abort();
            await watch.catch(() => undefined);
          },
        };
      },
    },
  };
}

/**
 * Opens a continuation run on an idle chat whose head is still `after`, returning a `Turn` and
 * lifecycle controls. Rejects with `ServerError("conflict")` if the chat moved, is held, or
 * already has a live run.
 */
export async function continueTurn(
  server: Server,
  params: { readonly chat: IdChat; readonly after: IdEntry },
  signal: AbortSignal,
): Promise<ContinuedTurn> {
  const streamAbort = new AbortController();
  const claimAbort = new AbortController();
  const linked = AbortSignal.any([signal, streamAbort.signal]);
  const opened = Promise.withResolvers<OpenTurn>();
  let gotEvent = false;
  let runId: IdRun | undefined;

  const watch = (async () => {
    try {
      for await (const event of server.watch("runs.continue", params, { signal: linked })) {
        if (gotEvent) continue;
        gotEvent = true;
        runId = event.run.id;
        opened.resolve(openTurn(server, event, claimAbort.signal));
      }
    } catch (error) {
      if (!gotEvent) opened.reject(error);
    } finally {
      claimAbort.abort();
      if (!gotEvent) opened.reject(new Error("runs.continue ended without a run."));
    }
  })();

  const open = await opened.promise;
  let closed = false;

  return {
    turn: open.turn,
    signal: claimAbort.signal,
    async finish(failure) {
      if (closed) return;
      closed = true;

      try {
        await open.settled();

        if (!claimAbort.signal.aborted && runId !== undefined) {
          await server.call(
            "runs.finish",
            { run: runId, error: failure },
            { signal: claimAbort.signal },
          );
        }

        await watch.catch(() => undefined);
      } finally {
        open.end();
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      await open.settled();
      streamAbort.abort();
      await watch.catch(() => undefined);
      open.end();
    },
  };
}

/**
 * The user messages the run was started to answer: those from its input on, with any steered in
 * before the claim. A run that failed before answering leaves its message unanswered, and the next
 * run must not answer it again, so an engine reads these and not the history's tail.
 */
export function asked(turn: Turn): ChatsEntry[] {
  const start = turn.history.findLastIndex((entry) => entry.id === turn.input);

  if (start < 0) return [];

  return turn.history.slice(start).filter((entry) => entry.message.role === "user");
}

/** Joins a message's text parts. */
export function joinText(message: ChatsMessage): string {
  let text = "";

  for (const part of message.parts) {
    if (part.type === "text") text += part.text ?? "";
  }

  return text;
}

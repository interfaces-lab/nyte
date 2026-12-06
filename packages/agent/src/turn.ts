import { randomUUIDv7 } from "node:crypto";
import type {
  ChatsAnswer,
  ChatsEntry,
  ChatsLiveKind,
  ChatsMessage,
  ChatsOutcome,
  ChatsPart,
  ChatsWrite,
  BrokerTool,
  Events,
  IdEntry,
  IdRun,
  Params,
  ResourcesInstructions,
  Result,
  Server,
  StoreChat,
  StoreModel,
  StoreOption,
  StoreThinking,
} from "@nyte-ai/sdk/server";

const PROGRESS_EVERY_MS = 40;

/** The result of a tool call the engine ran itself. `outcome` is ok unless given. */
export interface ToolResult {
  readonly call: string;
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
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
  /** Lists the tools the server runs, to offer them to a model. `callTool` runs one. */
  tools(): Promise<BrokerTool[]>;
  /**
   * Shows text the run hasn't saved yet, added to the end of `item`: an ID of the engine's
   * choosing, or the call's ID for a tool. It never waits and never fails: text is gathered and
   * sent a few times a second, and a batch the server refuses is dropped, because the entry that
   * follows carries the text anyway.
   */
  progress(item: string, kind: ChatsLiveKind, text: string): void;
  /** Saves the assistant's message. Progress not yet sent is dropped: the message is what it was showing. */
  append(parts: ChatsPart[]): Promise<ChatsEntry>;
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
  /** Puts a question to the owner and waits for the answer. Without options, the owner answers in text. */
  ask(text: string, options?: StoreOption[]): Promise<ChatsAnswer>;
  /**
   * Lands the messages the owner steered into the run and resolves with the entries after the
   * latest one the turn had seen. Nothing lands while a tool call is open.
   */
  take(): Promise<ChatsEntry[]>;
  /**
   * Reads a file sent to the chat, by the path its file part names: its bytes as base64 and its
   * media type as they are now. Refused for any other path, and for a file larger than 20 MB.
   */
  attachment(path: string): Promise<Result<"runs.attachment">>;
}

type Progress = Params<"runs.progress">;

const cachedTools = new WeakMap<Server, Promise<BrokerTool[]>>();

/** A turn, and `settled`, which resolves once no progress of the turn's is on the wire. */
export interface OpenTurn {
  readonly turn: Turn;
  settled(): Promise<void>;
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

  return {
    settled: drop,
    turn: {
      run,
      input: claimed.run.input,
      chat: claimed.chat,
      history: claimed.history,
      model: claimed.model,
      thinking: claimed.thinking,
      instructions: claimed.instructions,

      tools() {
        let listed = cachedTools.get(server);

        if (listed === undefined) {
          listed = server
            .call("tools.list", {}, { signal })
            .then(({ tools }) => tools)
            .catch((error: unknown) => {
              cachedTools.delete(server);

              throw error;
            });
          cachedTools.set(server, listed);
        }

        return listed;
      },

      progress(item, kind, text) {
        if (text === "") return;
        const latest = pending.at(-1);

        if (latest?.item === item) latest.text += text;
        else pending.push({ run, item, kind, text });

        timer ??= setTimeout(flush, PROGRESS_EVERY_MS);
      },

      async append(parts) {
        await drop();
        const id: IdEntry = `entry_${randomUUIDv7()}`;

        return seen((await server.call("runs.append", { run, id, parts }, { signal })).entry);
      },

      async compact(text) {
        await drop();
        const id: IdEntry = `entry_${randomUUIDv7()}`;

        return seen((await server.call("runs.compact", { run, id, text }, { signal })).entry);
      },

      async result(result) {
        await drop();

        return seen((await server.call("runs.result", { run, ...result }, { signal })).entry);
      },

      async callTool(call) {
        return seen((await server.call("tools.call", { run, call }, { signal })).entry).message;
      },

      async ask(text, options) {
        const id: Params<"runs.ask">["id"] = `question_${randomUUIDv7()}`;

        return server.call("runs.ask", { run, id, text, options }, { signal });
      },

      async take() {
        const after = last?.id ?? claimed.run.input;
        const { entries } = await server.call("runs.take", { run, after }, { signal });

        last = entries.at(-1) ?? last;

        return entries;
      },

      async attachment(path) {
        return server.call("runs.attachment", { run, path }, { signal });
      },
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

import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ChatsChange,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
  IdEntry,
} from "@nyte-ai/sdk/server";

/** How many turns a fake chat has unless its shape says otherwise. */
export const TURNS = 20;
/** The workspace folder every fake chat runs in. */
export const FOLDER = "/work/repo";
/** How long {@link SLOW_TURNS} holds back a chat's turns. */
export const SLOW_TURNS_MS = 400;
const STARTED = Date.parse("2026-12-11T10:00:00.000Z");

const stamp = (seconds: number): string => new Date(STARTED + seconds * 1000).toISOString();

/** A fake chat and the snapshot the fake server sends for it. */
export interface Chat {
  readonly id: IdChat;
  readonly name: string;
  /** What every one of its turn IDs starts with. */
  readonly turnPrefix: string;
  readonly snapshot: ChatsChange;
}

function answerText(name: string, index: number): string {
  return [
    `${name} answer ${String(index)}: the pager drops pinned rows when the window shrinks below the first page, so the fix keeps them in the measured set before it trims the rest.`,
    `The change touches \`pager.ts\` and its test. This is the ${name} chat, turn ${String(index)}, with **bold words** and a [link](https://example.com/${name}) in the second paragraph.`,
    [
      "```ts",
      `export function keep${name}(rows: readonly Row[], pinned: ReadonlySet<string>): Row[] {`,
      "  return rows.filter((row) => pinned.has(row.id) || row.visible);",
      "}",
      "```",
    ].join("\n"),
    `- ${name} keeps pinned rows\n- the window measures them first\n- the test covers a shrink`,
    `Last paragraph for ${name} turn ${String(index)}: run \`pnpm test\` in the package to see it pass.`,
  ].join("\n\n");
}

function toolSteps(key: string, index: number, at: number): readonly ChatsStep[] {
  const id = (call: number): string => `call_${key}_${String(index)}_${String(call)}`;
  const base = (
    call: number,
  ): Pick<ChatsStep, "key" | "entry" | "created_at" | "outcome"> & {
    readonly result: IdEntry;
  } => ({
    key: id(call),
    entry: id(call),
    created_at: stamp(at + call + 1),
    result: `result_${key}_${String(index)}_${String(call)}`,
    outcome: "ok",
  });

  return [
    {
      ...base(0),
      kind: "tool",
      name: "read",
      label: "read src/pager.ts",
      tool: { kind: "read", title: "Read" },
      input: { path: "src/pager.ts" },
    },
    {
      ...base(1),
      kind: "tool",
      name: "search",
      label: "search pinned",
      tool: { kind: "search", title: "Search" },
      input: { pattern: "pinned", path: "src" },
    },
    {
      ...base(2),
      kind: "tool",
      name: "shell",
      label: "$ pnpm test",
      tool: { kind: "shell", title: "Shell" },
      input: { command: "pnpm test" },
    },
  ];
}

/** What a fake chat's turns hold: how many, what their answers say, and whether they call tools. */
export interface ChatShape {
  readonly turns: number;
  readonly answers: "markdown" | "plain";
  readonly tools: boolean;
}

const PROOF_SHAPE: ChatShape = { turns: TURNS, answers: "markdown", tools: true };

/**
 * Makes a finished fake chat. `key` goes into every ID it holds and `name` into its text, so two
 * chats never share a row. By default it has {@link TURNS} turns, each with three tool calls and a
 * markdown answer.
 */
export function chat(key: string, name: string, shape: ChatShape = PROOF_SHAPE): Chat {
  const id = `chat_${key}`;
  const turnPrefix = `turn_${key}_`;
  const turns: ChatsTurn[] = [];
  const runs: ChatsRunView[] = [];

  for (let index = 0; index < shape.turns; index += 1) {
    const at = index * 60;
    const answerId = `answer_${key}_${String(index)}`;
    const text =
      shape.answers === "markdown"
        ? answerText(name, index)
        : `${name} answer ${String(index)}: the pager keeps pinned rows now.`;
    const calls = shape.tools ? toolSteps(key, index, at) : [];
    const turn: ChatsTurn = {
      id: `${turnPrefix}${String(index)}`,
      run: `run_${key}_${String(index)}`,
      created_at: stamp(at),
      sequence: String(index * 10 + 1),
      text: `${name} question ${String(index)}: why does the pager drop pinned rows when the window shrinks?`,
      work: {
        steps: calls.length + 1,
        calls: calls.length,
        failed: 0,
        ...(shape.tools ? { last: "$ pnpm test" } : {}),
      },
      answer: {
        id: answerId,
        created_at: stamp(at + 30),
        sequence: String(index * 10 + 5),
        text,
      },
      steps: [
        ...calls,
        {
          key: `${answerId}:0`,
          entry: answerId,
          created_at: stamp(at + 30),
          sequence: String(index * 10 + 5),
          kind: "text",
          text,
        },
      ],
    };

    turns.push(turn);
    runs.push({
      id: turn.run,
      status: "completed",
      created_at: stamp(at),
      ended_at: stamp(at + 40),
    });
  }

  return {
    id,
    name,
    turnPrefix,
    snapshot: {
      read_through: String(shape.turns * 10),
      sequence: String(shape.turns * 10),
      chat: { id, title: `${name} chat`, folder: FOLDER, held: false },
      turns,
      runs,
      inbox: [],
    },
  };
}

type Params = Readonly<Record<string, unknown>>;

function field(params: Params, name: string): string | undefined {
  const value = params[name];

  return typeof value === "string" ? value : undefined;
}

/** How the fake server answers what is asked of it from now on. */
export interface Answering {
  readonly name: "after the delay" | "turns after 400 ms";
  readonly turnsAfterMs?: number;
}

/** Answers everything after the server's delay. */
export const NORMAL: Answering = { name: "after the delay" };

/** Answers a chat's turns after {@link SLOW_TURNS_MS}, and everything else after the delay. */
export const SLOW_TURNS: Answering = { name: "turns after 400 ms", turnsAfterMs: SLOW_TURNS_MS };

/** One request the fake server received. */
export interface Served {
  /** The method, with " after" added for a watch that resumes from a cursor. */
  readonly method: string;
  readonly kind: "watch" | "call";
  /** When it arrived, from `performance.now()`. */
  readonly at: number;
}

/** A fake server and what it has seen. */
export interface FakeServer {
  /** A connection for the app that the fake server answers. */
  readonly connection: Connection;
  /** Every request, in the order it arrived. */
  readonly log: Served[];
  /** When each answer went out, from `performance.now()`. */
  readonly answers: number[];
  /** The requests the fake server has no answer for, which the bench reports. */
  readonly unserved: Set<string>;
  /** Changes how the server answers from now on. */
  readonly answer: (answering: Answering) => void;
}

/**
 * Serves `chats` to the chat screen with no real server. Each call and watch answers after
 * `delay` ms, and a watch sends one snapshot and then stays open until it is aborted.
 */
export function fakeServer(chats: readonly Chat[], delay: number): FakeServer {
  const byId = new Map(chats.map((each) => [each.id, each]));
  const log: Served[] = [];
  const answers: number[] = [];
  const unserved = new Set<string>();
  let answering = NORMAL;

  const wait = (method: string): number =>
    method === "turns.watch" && answering.turnsAfterMs !== undefined
      ? answering.turnsAfterMs
      : delay;

  const deliver = <T>(
    value: T,
    after: number | "never",
    signal: AbortSignal | undefined,
  ): Promise<{ readonly value: T } | undefined> =>
    new Promise((resolve) => {
      if (signal?.aborted === true) {
        resolve(undefined);

        return;
      }
      const abort = (): void => resolve(undefined);

      signal?.addEventListener("abort", abort, { once: true });
      if (after === "never") return;
      const send = (): void => {
        if (signal?.aborted === true) return;
        signal?.removeEventListener("abort", abort);
        answers.push(performance.now());
        resolve({ value });
      };

      if (after === 0) void Promise.resolve().then(send);
      else setTimeout(send, after);
    });

  const stream = <T>(
    value: T | undefined,
    after: number | "never",
    signal: AbortSignal | undefined,
  ): AsyncIterable<T> => ({
    [Symbol.asyncIterator]: () => {
      let sent = value === undefined;

      return {
        next: async (): Promise<IteratorResult<T>> => {
          if (sent || value === undefined) {
            await deliver(undefined, "never", signal);

            return { done: true, value: undefined };
          }
          sent = true;
          const answered = await deliver(value, after, signal);

          return answered === undefined
            ? { done: true, value: undefined }
            : { done: false, value: answered.value };
        },
        return: () => Promise.resolve({ done: true, value: undefined }),
      };
    },
  });

  const watched = (method: string, params: Params): unknown => {
    switch (method) {
      case "turns.watch":
        return byId.get(field(params, "chat") ?? "")?.snapshot;
      case "catalog.watch":
        return { trusted: true, context_files: [], skills: [] };
      case "git.watch":
        return { cursor: "0", files: [] };
      case "terminals.watch":
        return { cursor: "0", terminals: [] };
      case "canvas.watch":
        return { canvases: [] };
      case "files.watch":
        return { cursor: "0", root: field(params, "folder") ?? FOLDER };
      default:
        unserved.add(`watch ${method}`);

        return undefined;
    }
  };

  const called = (method: string, params: Params): unknown => {
    switch (method) {
      case "work.list":
        if (field(params, "before") !== undefined) return { steps: [] };
        unserved.add("call work.list without before");

        return {};
      case "commands.list":
        return { commands: [] };
      case "chats.list":
        return { chats: [] };
      default:
        unserved.add(`call ${method}`);

        return {};
    }
  };

  const stub = {
    state: {
      get: () => ({
        kind: "open",
        server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
        sameSchema: true,
      }),
      subscribe: () => () => undefined,
    },
    retry: { get: () => undefined, subscribe: () => () => undefined },
    outbox: {},
    wake: () => undefined,
    close: () => undefined,
    watch: (method: string, params: Params, call?: { readonly signal?: AbortSignal }) => {
      const after = wait(method);

      log.push({
        method: params["after"] === undefined ? method : `${method} after`,
        kind: "watch",
        at: performance.now(),
      });

      return stream(watched(method, params), after, call?.signal);
    },
    call: async (method: string, params: Params, call?: { readonly signal?: AbortSignal }) => {
      const after = wait(method);

      log.push({ method, kind: "call", at: performance.now() });
      const answered = await deliver(called(method, params), after, call?.signal);

      if (answered === undefined) throw new DOMException("The call was aborted.", "AbortError");

      return answered.value;
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the chat screen makes.
    connection: stub as unknown as Connection,
    log,
    answers,
    unserved,
    answer: (next) => {
      answering = next;
    },
  };
}

import { randomUUID } from "node:crypto";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  ChatsEntry,
  IdEntry,
  ModelsModel,
  ModelsProblem,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { agentEnv, treeTag } from "../agents/find.ts";
import { underHold } from "../agents/hold.ts";
import { promptFrom } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { checkpoints, continuesFrom, replay, wholeChat } from "../agents/session.ts";
import type { Checkpoints } from "../agents/session.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import type { AgentWriter } from "../agents/writer.ts";
import type { Link } from "../link.ts";
import { HARNESS_IDS, refusesToolKinds } from "../providers/provider.ts";
import type { Listed, ProviderEngine } from "../providers/provider.ts";
import { RunFailure } from "../run-failure.ts";
import { asked } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import type { Detected, Harness, HarnessSession, NyteTools, TurnSink } from "./harness.ts";
import { nearestThinking, describeError } from "./harness.ts";
import { pi } from "./pi.ts";

export interface HarnessEngineOptions {
  /** The worker's connection outside a run, for the session checkpoints. */
  readonly link?: Link;
  /** The environment agents are found and started in. The worker's own without it. */
  readonly env?: NodeJS.ProcessEnv;
  /** Takes one line about an agent. Lines go to stderr without it. */
  readonly log?: (line: string) => void;
  /** The agents to run, for a test that points them at fakes. Claude Code, Codex and Pi without it. */
  readonly harnesses?: readonly Harness[];
  /** How long a session waits for the chat's next turn before its agent is closed. */
  readonly idleMs?: number;
  /** How long a stopped agent has to end its turn before its process is killed. */
  readonly stopGraceMs?: number;
}

const IDLE_MS = 10 * 60 * 1000;

// WARNING: the server waits 10 s for a stopped run's hold to be released: this grace and the kill after it must fit in that.
const STOP_GRACE_MS = 5000;

const SUMMARY_REQUEST =
  "Write a summary of the conversation above for a fresh session to go on from: the user's goals and requests, the decisions made, the files and commands that mattered, what is done and what is left. Answer with the summary only, and use no tools.";

interface Warm {
  readonly session: HarnessSession;
  readonly tools: AgentTools | undefined;
  readonly tree: string;
  readonly cwd: string;
  readonly lastEntry: IdEntry;
  readonly idle: NodeJS.Timeout;
}

type Ending = "ended" | "stopped";

/** Runs turns through the agents installed and signed in on this machine. */
export function harnessEngine(options: HarnessEngineOptions = {}): ProviderEngine {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const harnesses = options.harnesses ?? [claudeCode(), codex(), pi()];
  const idleMs = options.idleMs ?? IDLE_MS;
  const graceMs = options.stopGraceMs ?? STOP_GRACE_MS;
  const home = env["HOME"] ?? os.homedir();
  const detected = new Map<string, Detected>();
  const watchers = new Set<() => void>();
  const warm = new Map<string, Warm>();
  const books = new Map<string, Checkpoints>();
  const probing = new Map<string, Promise<Detected>>();
  const queued = new Map<string, Promise<Detected>>();
  const closing = new AbortController();

  const findBook = (harness: Harness): Checkpoints => {
    let book = books.get(harness.id);

    if (book === undefined) {
      book = checkpoints(options.link, harness.id);
      books.set(harness.id, book);
    }

    return book;
  };

  const record = (harness: Harness, found: Detected): void => {
    const before = detected.get(harness.id);

    if ("unlisted" in found) log(`${harness.name} isn't listed: ${found.unlisted}`);
    detected.set(harness.id, found);
    if (JSON.stringify(before) === JSON.stringify(found)) return;
    for (const changed of watchers) changed();
  };

  const begin = (harness: Harness): Promise<Detected> => {
    const found = harness
      .detect({ env, signal: closing.signal, log })
      .catch((error: unknown): Detected => ({
        unlisted: `${harness.name} couldn't be started: ${describeError(error)}`,
      }))
      .then((result) => {
        if (!closing.signal.aborted) record(harness, result);

        return result;
      });

    probing.set(harness.id, found);
    void found.finally(() => {
      if (probing.get(harness.id) === found) probing.delete(harness.id);
    });

    return found;
  };

  const probe = (harness: Harness): Promise<Detected> => {
    const running = probing.get(harness.id);

    if (running === undefined) return begin(harness);
    let next = queued.get(harness.id);

    if (next === undefined) {
      next = running.then(() => {
        queued.delete(harness.id);

        return begin(harness);
      });
      queued.set(harness.id, next);
    }

    return next;
  };

  const refresh = async (signal: AbortSignal): Promise<void> => {
    await Promise.all(harnesses.map((harness) => untilAborted(probe(harness), signal)));
  };

  const findModels = async (
    harness: Harness,
    signal: AbortSignal,
  ): Promise<readonly ModelsModel[]> => {
    let found = detected.get(harness.id);

    if (found === undefined || "unlisted" in found) {
      found = await untilAborted(probe(harness), signal);
    }
    if ("models" in found) return found.models;
    if (found.signedOut === true) throw new RunFailure("auth", found.unlisted);

    throw new Error(found.unlisted);
  };

  const retire = async (kept: Warm): Promise<void> => {
    clearTimeout(kept.idle);
    await kept.session.close().catch(() => undefined);
    await kept.tools?.close().catch(() => undefined);
  };

  const keep = (key: string, kept: Omit<Warm, "idle">): void => {
    const idle = setTimeout(() => {
      if (warm.get(key)?.idle !== idle) return;
      warm.delete(key);
      void retire({ ...kept, idle });
    }, idleMs);

    idle.unref();
    warm.set(key, { ...kept, idle });
  };

  const offerTools = async (turn: Turn): Promise<AgentTools | undefined> => {
    try {
      const tools = await serveTools(await turn.tools());

      if (tools.offered) return tools;
      await tools.close();
    } catch (error) {
      log(
        `Nyte's tools couldn't be served to the agent, which goes on without them: ${describeError(error)}`,
      );
    }

    return undefined;
  };

  const converse = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const key = `${harness.id}/${turn.chat.id}`;
    const book = findBook(harness);
    let held = warm.get(key);

    warm.delete(key);
    if (held !== undefined) clearTimeout(held.idle);

    if (
      held !== undefined &&
      (held.session.gone || held.cwd !== cwd || !continuesFrom(turn, held.lastEntry))
    ) {
      await retire(held);
      held = undefined;
    }

    let resume: string | undefined;

    if (held === undefined) {
      const kept = await book.read(turn.chat.id, signal);

      if (
        kept !== undefined &&
        kept.broken !== true &&
        kept.cwd === cwd &&
        continuesFrom(turn, kept.lastEntry)
      ) {
        resume = kept.session;
      }
    }

    const tree = held?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);
    const thinking = thinkingFor(model, turn.thinking);

    await underHold(turn, signal, tree, async (stopping) => {
      let tools = held?.tools;
      let session = held?.session;
      let fresh = held === undefined && resume === undefined;

      if (session === undefined) {
        tools = await offerTools(turn);

        const open = (from: string | undefined): Promise<HarnessSession> =>
          harness.open({
            cwd,
            env: agentEnv(env, { NYTE_TREE: tree }),
            resume: from,
            model: model.id,
            thinking,
            tools: served(tools),
            log,
          });

        try {
          session = await open(resume).catch(async (error: unknown) => {
            if (resume === undefined) throw error;
            log(
              `${harness.name} couldn't resume ${resume}, so a fresh session starts: ${describeError(error)}`,
            );
            fresh = true;

            return open(undefined);
          });
        } catch (error) {
          await tools?.close();

          throw error;
        }
      }

      const writer = agentWriter(turn);
      const sink = makeSink(turn, writer, tools);
      let ending: Ending | undefined;
      let failure: Error | undefined;

      tools?.attach(turn);

      try {
        await session.configure(model.id, thinking);
        const first = await promptFrom(asked(turn), turn, { images: takesImages(harness, model) });
        const lead = fresh ? replay(turn) : undefined;
        const input = lead === undefined ? first : { ...first, text: `${lead}\n\n${first.text}` };

        ending = await answer(turn, harness, model, session, sink, input, stopping, graceMs);
      } catch (error) {
        failure = asError(error);
      } finally {
        tools?.attach(undefined);
      }

      try {
        await writer.finish();
      } catch (error) {
        failure ??= asError(error);
      }

      const id = session.id;

      if (ending === "ended" && failure === undefined && !session.gone) {
        const lastEntry = turn.lastEntry();

        keep(key, { session, tools, tree, cwd, lastEntry });
        if (id !== undefined) await book.write(turn.chat.id, { session: id, cwd, lastEntry });

        return;
      }

      await session.close().catch(() => undefined);
      await tools?.close().catch(() => undefined);

      if (ending === "stopped" && id !== undefined) {
        await book.write(turn.chat.id, {
          session: id,
          cwd,
          lastEntry: turn.lastEntry(),
          broken: true,
        });
      }

      if (failure !== undefined) throw failure;
    });
  };

  const compact = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const chat = wholeChat(turn);

    if (chat.trim() === "") throw new Error("There is nothing in this chat to compact yet.");

    const focus = turn.compaction?.instructions?.trim();
    const request = [chat, SUMMARY_REQUEST];

    if (focus !== undefined && focus !== "") {
      request.push(`What the summary must keep in mind: ${focus}`);
    }

    const tree = treeTag(`${harness.id}-${randomUUID()}`, env);
    const key = `${harness.id}/${turn.chat.id}`;

    await underHold(turn, signal, tree, async (stopping) => {
      const session = await harness.open({
        cwd,
        env: agentEnv(env, { NYTE_TREE: tree }),
        ephemeral: true,
        model: model.id,
        thinking: thinkingFor(model, turn.thinking),
        log,
      });
      const writer = agentWriter(turn);
      const quiet: AgentWriter = { ...writer, tool() {}, toolOutput() {}, toolResult() {} };

      try {
        const prompted = session.prompt(
          { text: request.join("\n\n"), images: [] },
          makeSink(turn, quiet, undefined),
        );
        const ending = await untilEndOrStop(prompted, session, stopping, graceMs);
        const summary = writer.takeText().trim();

        await writer.finish();
        if (ending === "stopped") return;

        if (summary === "") {
          throw new Error(
            `${harness.name} answered with an empty summary, so the chat wasn't compacted. Try again, or compact with another model.`,
          );
        }

        await turn.compact(summary);
      } finally {
        await session.close().catch(() => undefined);
      }

      const held = warm.get(key);

      if (held !== undefined) {
        warm.delete(key);
        await retire(held);
      }

      const kept = await findBook(harness).read(turn.chat.id);

      if (kept !== undefined) {
        await findBook(harness).write(turn.chat.id, { ...kept, broken: true });
      }
    });
  };

  return {
    kind: "harness",
    name: "harness",

    owns: (id) => HARNESS_IDS.some((owned) => owned === id),

    list() {
      const providers: Listed[] = [];
      const problems: ModelsProblem[] = [];

      for (const harness of harnesses) {
        const found = detected.get(harness.id);

        if (found === undefined) continue;

        if ("models" in found) {
          providers.push({
            id: harness.id,
            name: harness.name,
            configured: true,
            sign_in: [],
            accounts: [],
            models: found.models.map((model) =>
              harness.steers ? { ...model, steer: true } : { ...model },
            ),
          });
        } else if (found.problem === true) {
          problems.push({ provider: harness.id, message: found.unlisted });
        }
      }

      return { providers, problems };
    },

    watch(changed) {
      watchers.add(changed);

      return () => watchers.delete(changed);
    },

    refresh,

    async run(turn, signal) {
      const wanted = turn.model;
      const harness = harnesses.find((offered) => offered.id === wanted?.provider);

      if (wanted === undefined || harness === undefined) {
        throw new Error(
          `The agent ${wanted?.provider ?? "of this chat"} isn't available on this computer. Choose another model.`,
        );
      }

      const refused = refusesToolKinds(turn, harness.name);

      if (refused !== undefined) throw new Error(refused);

      const model = (await findModels(harness, signal)).find((offered) => offered.id === wanted.id);

      if (model === undefined) {
        throw new Error(
          `${harness.name} doesn't offer the model ${wanted.id} any more. Choose another model, then send again.`,
        );
      }

      const cwd = turn.chat.folder ?? home;

      if (turn.compaction !== undefined) await compact(turn, harness, model, cwd, signal);
      else await converse(turn, harness, model, cwd, signal);
    },

    async close() {
      closing.abort();
      const kept = [...warm.values()];

      warm.clear();
      await Promise.allSettled(kept.map((held) => retire(held)));
    },
  };
}

function served(tools: AgentTools | undefined): NyteTools | undefined {
  return tools === undefined ? undefined : { url: tools.url, token: tools.token };
}

function makeSink(turn: Turn, writer: AgentWriter, tools: AgentTools | undefined): TurnSink {
  return {
    writer,
    ask: (text, actions) => turn.ask(text, actions),
    retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
    nyteEdits: () => tools?.takeEdits() ?? [],
  };
}

function thinkingFor(
  model: ModelsModel,
  wanted: StoreThinking | undefined,
): StoreThinking | undefined {
  const levels = model.thinking;

  if (wanted === undefined || levels === undefined || levels.length === 0) return undefined;

  return levels.includes(wanted) ? wanted : nearestThinking(wanted, levels);
}

async function answer(
  turn: Turn,
  harness: Harness,
  model: ModelsModel,
  session: HarnessSession,
  sink: TurnSink,
  first: AgentPrompt,
  stopping: AbortSignal,
  graceMs: number,
): Promise<Ending> {
  let input = first;

  for (;;) {
    const steering = new AbortController();
    const prompted = session.prompt(input, sink);
    const missed = harness.steers
      ? steerInto(turn, takesImages(harness, model), session, steering.signal)
      : Promise.resolve<ChatsEntry[]>([]);
    let ending: Ending;

    try {
      ending = await untilEndOrStop(prompted, session, stopping, graceMs);
    } finally {
      steering.abort();
    }

    const late = await missed;

    if (ending === "stopped") return ending;
    late.push(...(await turn.take()).filter((entry) => entry.message.role === "user"));
    if (late.length === 0) return ending;
    input = await promptFrom(late, turn, { images: takesImages(harness, model) });
  }
}

async function steerInto(
  turn: Turn,
  images: boolean,
  session: HarnessSession,
  signal: AbortSignal,
): Promise<ChatsEntry[]> {
  const missed: ChatsEntry[] = [];

  while (!signal.aborted) {
    let entries: ChatsEntry[];

    try {
      entries = await turn.take({ wait: true, signal });
    } catch {
      break;
    }

    // WARNING: once the run ends a waiting take answers at once with nothing, so going on would spin.
    if (entries.length === 0) break;
    const sent = entries.filter((entry) => entry.message.role === "user");

    if (sent.length === 0) continue;

    const took = await promptFrom(sent, turn, { images })
      .then((input) => session.steer(input))
      .catch(() => false);

    if (!took) missed.push(...sent);
  }

  return missed;
}

async function untilEndOrStop(
  prompted: Promise<void>,
  session: HarnessSession,
  stopping: AbortSignal,
  graceMs: number,
): Promise<Ending> {
  const stopped = Promise.withResolvers<"stopped">();
  const stop = (): void => stopped.resolve("stopped");

  if (stopping.aborted) stop();
  else stopping.addEventListener("abort", stop, { once: true });

  try {
    const first = await Promise.race([prompted.then((): Ending => "ended"), stopped.promise]);

    if (first === "ended") return first;
  } finally {
    stopping.removeEventListener("abort", stop);
  }

  const settled = prompted.then(
    () => true,
    () => true,
  );
  const grace = new AbortController();

  await session.interrupt().catch(() => undefined);
  const inTime = await Promise.race([
    settled,
    sleep(graceMs, false, { signal: grace.signal }).catch(() => false),
  ]);

  grace.abort();

  if (!inTime) {
    await session.close().catch(() => undefined);
    await settled;
  }

  return "stopped";
}

function takesImages(harness: Harness, model: ModelsModel): boolean {
  return harness.images && model.images !== false;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

async function untilAborted<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const abort = (): void => aborted.reject(signal.reason);

  signal.addEventListener("abort", abort, { once: true });

  try {
    return await Promise.race([work, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

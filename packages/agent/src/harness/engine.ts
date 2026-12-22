import { randomUUID } from "node:crypto";
import os from "node:os";
import type { ModelsModel, ModelsProblem } from "@nyte-ai/sdk/server";
import { agentEnv } from "../agents/find.ts";
import { buildAgentPrompt } from "../agents/prompt.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
import type { Kind, Listed, Listing, ProviderEngine } from "../providers/provider.ts";
import { renderHistory, summaryInstructions } from "../history.ts";
import { errorMessage, untilAborted } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { pickThinking } from "../thinking.ts";
import { userEntriesForTurn } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import type { Harness, HarnessDetectionResult, HarnessSession, TurnSink } from "./harness.ts";
import {
  awaitPromptOrStop,
  createWarmPool,
  followsEntry,
  formatReplayPreamble,
  GO_ON,
  HISTORY_CHARS,
  readCheckpoint,
  runTurnWithSteering,
  treeTag,
  underHold,
  writeCheckpoint,
} from "./session.ts";
import type { TurnOutcome, WarmEntry } from "./session.ts";

export interface HarnessEngineOptions {
  /** The kind it lists its agents as: `harness` for Claude Code and Codex, `acp` for ACP agents. */
  readonly kind?: Extract<Kind, "harness" | "acp">;
  /** The agents it runs: Claude Code and Codex when left out. */
  readonly harnesses?: readonly Harness[];
  /** The environment agents start from: the process's own when left out. */
  readonly env?: NodeJS.ProcessEnv;
  /** Writes a line to the log: stderr when left out. */
  readonly log?: (line: string) => void;
  /** How long a session waits for the chat's next turn before it is closed. */
  readonly idleMs?: number;
}

const IDLE_MS = 10 * 60 * 1000;
const STOP_GRACE_MS = 5000;
const SUMMARY_PART_CHARS = 2000;

interface Opened {
  readonly session: HarnessSession;
  readonly tools: AgentTools | undefined;
  readonly tree: string;
  readonly cwd: string;
  readonly fresh: boolean;
  readonly hasExited: () => boolean;
  readonly close: () => Promise<void>;
}

type Warm = Opened & WarmEntry;

/**
 * Runs chats on agents that bring their own loop and tools. A session stays warm between a chat's
 * turns, is resumed from its checkpoint when its process has gone, and is started fresh, with the
 * chat replayed to it, when neither can go on from the chat as it stands.
 */
export function harnessEngine(options: HarnessEngineOptions = {}): ProviderEngine {
  const kind = options.kind ?? "harness";
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const harnesses = options.harnesses ?? [claudeCode(), codex()];
  const home = env["HOME"] ?? os.homedir();
  const warmPool = createWarmPool<Warm>(options.idleMs ?? IDLE_MS);

  const probeCache = createProbeCache({
    async probeItem(harness, signal) {
      const result = await harness
        .detect({ env, signal, log })
        .catch((error: unknown): HarnessDetectionResult => ({
          unavailableReason: `${harness.name} couldn't be started: ${errorMessage(error)}`,
        }));

      if (!signal.aborted && "unavailableReason" in result) {
        log(`${harness.name} has no models: ${result.unavailableReason}`);
      }

      return result;
    },

    buildListing(results) {
      const providers: Listed[] = [];
      const problems: ModelsProblem[] = [];

      for (const harness of harnesses) {
        const { id, name } = harness;
        const result = results.get(id);

        if (result === undefined) continue;
        if ("models" in result) {
          providers.push({
            id,
            name,
            configured: true,
            sign_in: [],
            accounts: result.accounts ?? [],
            models: [...result.models],
          });
        } else if (result.signedOut === true && harness.signIn !== undefined) {
          providers.push({
            id,
            name,
            configured: false,
            sign_in: [{ method: "agent", name: `Sign in with ${name}` }],
            accounts: result.accounts ?? [],
            models: [],
          });
        } else if (result.reportAsProblem === true) {
          problems.push({ provider: id, message: result.unavailableReason });
        }
      }

      return { providers, problems };
    },
  });

  const requireHarness = (provider: string): Harness => {
    const harness = harnesses.find((offered) => offered.id === provider);

    if (harness === undefined) {
      throw new Error(
        `The agent ${provider} isn't available on this computer. Choose another model.`,
      );
    }

    return harness;
  };

  const findModels = async (
    harness: Harness,
    signal: AbortSignal,
  ): Promise<readonly ModelsModel[]> => {
    let found = probeCache.get(harness.id);

    if (found === undefined || "unavailableReason" in found) {
      found = await probeCache.probe(harness, signal);
    }
    if ("models" in found) return found.models;
    if (found.signedOut === true) throw new RunFailure("auth", found.unavailableReason);

    throw new Error(found.unavailableReason);
  };

  const openSession = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    tree: string,
    signal: AbortSignal,
  ): Promise<Opened | undefined> => {
    const checkpoint = await readCheckpoint(turn, harness.id, signal);
    const resume =
      checkpoint?.cwd === cwd && followsEntry(turn, checkpoint.lastEntry)
        ? checkpoint.session
        : undefined;
    let tools = await turn
      .tools()
      .then(serveTools)
      .catch((error: unknown) => {
        log(
          `Nyte's tools couldn't be served to the agent, which goes on without them: ${errorMessage(error)}`,
        );

        return undefined;
      });
    const open = async (resumeId: string | undefined): Promise<Opened> => {
      const session = await harness.open({
        cwd,
        env: agentEnv(env, { NYTE_TREE: tree }),
        resume: resumeId,
        model: model.id,
        thinking: pickThinking(turn.thinking, model.thinking),
        tools,
        signal,
        log,
      });
      const sessionTools = tools;

      return {
        session,
        tools: sessionTools,
        tree,
        cwd,
        fresh: resumeId === undefined,
        hasExited: () => session.hasExited,
        async close() {
          await session.close().catch(() => undefined);
          await sessionTools?.close().catch(() => undefined);
        },
      };
    };

    try {
      if (resume !== undefined) {
        try {
          return await open(resume);
        } catch (error) {
          if (signal.aborted || error instanceof RunFailure) throw error;
          log(
            `${harness.name} couldn't resume ${resume}, so a fresh session starts: ${errorMessage(error)}`,
          );
        }
      }

      try {
        return await open(undefined);
      } catch (error) {
        if (tools === undefined || signal.aborted || error instanceof RunFailure) throw error;
        log(
          `${harness.name} didn't start with Nyte's tools, so it goes on without them: ${errorMessage(error)}`,
        );
        await tools.close().catch(() => undefined);
        tools = undefined;

        return await open(undefined);
      }
    } catch (error) {
      await tools?.close().catch(() => undefined);
      if (!signal.aborted) throw error;
      await writeCheckpoint(turn, harness.id, undefined);

      return undefined;
    }
  };

  const runConversationTurn = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const key = `${harness.id}/${turn.chat.id}`;
    const warm = await warmPool.takeIfValid(key, turn, cwd);
    const tree = warm?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);
    const ran = await underHold(turn, tree, async () => {
      const opened = warm ?? (await openSession(turn, harness, model, cwd, tree, signal));

      if (opened === undefined) return undefined;
      const { session, tools } = opened;
      const writer = agentWriter(turn, { tools });
      const sink: TurnSink = {
        writer,
        ask: (text, actions) => turn.ask(text, actions),
        retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
        progress: (item, kind, text) => turn.progress(item, kind, text),
        reportJob: (id, report) => turn.reportJob(id, report),
      };
      const images = model.images === true;
      let prompted = false;
      const work = async (): Promise<TurnOutcome> => {
        if (warm !== undefined) {
          await session.configure(model.id, pickThinking(turn.thinking, model.thinking), signal);
        }
        const prompt =
          turn.cutOff === true
            ? { text: GO_ON, images: [] }
            : await buildAgentPrompt(userEntriesForTurn(turn), turn, { images });
        const replay =
          opened.fresh || turn.cutOff === true ? formatReplayPreamble(turn) : undefined;

        return runTurnWithSteering({
          turn,
          stopSignal: signal,
          graceMs: STOP_GRACE_MS,
          supportsImages: images,
          initialPrompt:
            replay === undefined ? prompt : { ...prompt, text: `${replay}\n\n${prompt.text}` },
          session: {
            prompt: (input) => {
              prompted = true;
              return session.prompt(input, sink);
            },
            steer: (input) => session.steer(input),
            interrupt: () => session.interrupt(),
            close: () => session.close(),
          },
        });
      };

      let outcome: TurnOutcome | undefined;
      let failure: Error | undefined;

      try {
        outcome = await (tools === undefined ? work() : tools.withTurn(turn, work));
      } catch (error) {
        failure = toError(error);
      }
      const taken = prompted && !(failure instanceof RunFailure && failure.failure === "auth");

      try {
        await writer.finish();
      } catch (error) {
        return { opened, failure: failure ?? toError(error), taken, kept: false };
      }

      return {
        opened,
        failure,
        taken,
        kept:
          taken &&
          outcome !== "stopped" &&
          !signal.aborted &&
          (failure === undefined || !session.hasExited),
      };
    }).catch(async (error: unknown) => {
      await warm?.close();
      throw error;
    });

    if (ran === undefined) return;
    const { opened, failure, taken, kept } = ran;
    const { session } = opened;
    const lastEntry = turn.lastEntry();

    // WARNING: Park the session after the hold is released: the server ends the agent's processes if the run finishes while it holds them.
    if (kept && !session.hasExited) warmPool.park(key, { ...opened, fresh: false, lastEntry });
    else await opened.close();
    if (taken) {
      await writeCheckpoint(
        turn,
        harness.id,
        kept && session.id !== undefined ? { session: session.id, cwd, lastEntry } : undefined,
      );
    }
    if (failure !== undefined) throw failure;
  };

  const runCompactionTurn = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const transcript = renderHistory(
      turn.history.map((entry) => entry.message),
      { partChars: SUMMARY_PART_CHARS, totalChars: HISTORY_CHARS },
    );

    if (transcript === "") throw new Error("There is nothing in this chat to summarize.");
    const tree = treeTag(`${harness.id}-${randomUUID()}`, env);
    const summary = await underHold(turn, tree, async () => {
      let session: HarnessSession;

      try {
        session = await harness.open({
          cwd,
          env: agentEnv(env, { NYTE_TREE: tree }),
          ephemeral: true,
          model: model.id,
          thinking: pickThinking(turn.thinking, model.thinking),
          signal,
          log,
        });
      } catch (error) {
        if (signal.aborted) return undefined;

        throw error;
      }

      const writer = agentWriter(turn, { textOnly: true });
      const sink: TurnSink = {
        writer,
        ask: () => Promise.resolve({ dismiss: true }),
        retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
        progress: () => undefined,
        reportJob: () => undefined,
      };

      try {
        const outcome = await awaitPromptOrStop({
          promptPromise: session.prompt(
            { text: `${summaryInstructions(turn)}\n\n${transcript}`, images: [] },
            sink,
          ),
          stopSignal: signal,
          graceMs: STOP_GRACE_MS,
          interrupt: () => session.interrupt(),
          close: () => session.close(),
        });
        const text = writer.takeText().trim();

        await writer.finish();

        return outcome === "stopped" ? undefined : text;
      } finally {
        await session.close().catch(() => undefined);
      }
    });

    if (summary === undefined) return;
    if (summary === "") {
      throw new Error(
        `${harness.name} answered with an empty summary, so the chat wasn't compacted. Try again, or compact with another model.`,
      );
    }
    await turn.compact(summary);
    await warmPool.evict(`${harness.id}/${turn.chat.id}`);
    await writeCheckpoint(turn, harness.id, undefined);
  };

  const lookAgain = async (
    harness: Harness,
    signal: AbortSignal,
  ): Promise<HarnessDetectionResult> => {
    await warmPool.evictByPrefix(`${harness.id}/`);

    return probeCache.probe(harness, signal, { forceReprobe: true });
  };

  return {
    kind,
    name: kind,
    owns: (id) => harnesses.some((harness) => harness.id === id),
    list: () => probeCache.list(),
    watch: (changed) => probeCache.watch(changed),

    async refresh(signal) {
      await Promise.all(harnesses.map((harness) => probeCache.probe(harness, signal)));
    },

    signIn(request) {
      const harness = requireHarness(request.provider);

      return harness.signIn?.(request, env).then(async () => {
        if ("models" in (await lookAgain(harness, request.signal))) return;
        throw new Error(
          `${harness.name} took the sign-in, but a new ${harness.name} process still asks for one: that way of signing in lasts only as long as one process. Choose another way to sign in.`,
        );
      });
    },

    removeAccount(account, signal) {
      const harness = requireHarness(account.provider);

      return harness.signOut?.(env, signal).then(async () => {
        await lookAgain(harness, signal);
      });
    },

    async run(turn, signal) {
      const harness = requireHarness(turn.model.provider);

      assertAllToolKinds(turn, harness.name);
      const model = (await findModels(harness, signal)).find(
        (offered) => offered.id === turn.model.id,
      );

      if (model === undefined) {
        throw new Error(
          `${harness.name} doesn't offer the model ${turn.model.id} any more. Choose another model, then send again.`,
        );
      }

      const cwd = turn.chat.folder ?? home;

      try {
        await (turn.compaction === undefined
          ? runConversationTurn(turn, harness, model, cwd, signal)
          : runCompactionTurn(turn, harness, model, cwd, signal));
      } catch (error) {
        if (
          error instanceof RunFailure &&
          error.failure === "auth" &&
          harness.signIn !== undefined
        ) {
          probeCache.set(harness.id, {
            unavailableReason: error.message,
            signedOut: true,
            accounts: probeCache.get(harness.id)?.accounts,
          });
        }
        throw error;
      }
    },

    async close() {
      probeCache.close();
      await warmPool.closeAll();
    },
  };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}

function createProbeCache(options: {
  readonly probeItem: (harness: Harness, signal: AbortSignal) => Promise<HarnessDetectionResult>;
  readonly buildListing: (results: ReadonlyMap<string, HarnessDetectionResult>) => Listing;
}) {
  const { probeItem, buildListing } = options;
  const results = new Map<string, HarnessDetectionResult>();
  const inFlightProbes = new Map<string, Promise<HarnessDetectionResult>>();
  const queuedReprobes = new Map<string, Promise<HarnessDetectionResult>>();
  const watchers = new Set<() => void>();
  const shutdownController = new AbortController();

  const notifyIfChanged = (previousListingJson: string): void => {
    if (JSON.stringify(buildListing(results)) === previousListingJson) return;
    for (const listener of watchers) listener();
  };

  const set = (id: string, result: HarnessDetectionResult): void => {
    const previousListingJson = JSON.stringify(buildListing(results));

    results.set(id, result);
    notifyIfChanged(previousListingJson);
  };

  const startProbe = (harness: Harness): Promise<HarnessDetectionResult> => {
    const promise = probeItem(harness, shutdownController.signal)
      .then((result) => {
        if (!shutdownController.signal.aborted) set(harness.id, result);

        return result;
      })
      .finally(() => {
        if (inFlightProbes.get(harness.id) === promise) inFlightProbes.delete(harness.id);
      });

    inFlightProbes.set(harness.id, promise);

    return promise;
  };

  const probe = (
    harness: Harness,
    signal: AbortSignal,
    probeOptions: { readonly forceReprobe?: boolean } = {},
  ): Promise<HarnessDetectionResult> => {
    signal.throwIfAborted();
    if (shutdownController.signal.aborted) {
      return Promise.reject(new Error("The engine is closing."));
    }

    const inFlight = inFlightProbes.get(harness.id);

    if (inFlight !== undefined) {
      if (probeOptions.forceReprobe !== true) return untilAborted(inFlight, signal);

      let queued = queuedReprobes.get(harness.id);

      if (queued === undefined) {
        queued = inFlight
          .catch(() => undefined)
          .then(() => {
            queuedReprobes.delete(harness.id);
            if (shutdownController.signal.aborted) throw new Error("The engine is closing.");

            return startProbe(harness);
          });
        queuedReprobes.set(harness.id, queued);
      }

      return untilAborted(queued, signal);
    }

    return untilAborted(startProbe(harness), signal);
  };

  return {
    get: (id: string) => results.get(id),
    set,
    probe,
    list: () => buildListing(results),
    watch(listener: () => void) {
      watchers.add(listener);

      return () => watchers.delete(listener);
    },
    close() {
      shutdownController.abort();
    },
  };
}

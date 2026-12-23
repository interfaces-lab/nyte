import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ServerError } from "@nyte-ai/sdk/server";
import type { IdChat, IdEntry, IdRun, ModelsModel, ModelsProblem } from "@nyte-ai/sdk/server";
import { agentEnv } from "../agents/find.ts";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
import { continueChat } from "../manager.ts";
import type { Link } from "../link.ts";
import type { Kind, Listed, Listing, ProviderEngine } from "../providers/provider.ts";
import { summaryInstructions } from "../history.ts";
import { errorMessage, untilAborted } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { resolveModes } from "../model-modes.ts";
import { pickThinking } from "../thinking.ts";
import { userEntriesForTurn } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import { GO_ON, handOff, missedEntries, writeHistory } from "./handoff.ts";
import type {
  Harness,
  HarnessDetectionResult,
  HarnessSession,
  SessionModel,
  TurnSink,
} from "./harness.ts";
import {
  awaitPromptOrStop,
  createWarmPool,
  readCheckpoint,
  runTurnWithSteering,
  treeTag,
  underHold,
  writeCheckpoint,
} from "./session.ts";
import type { TurnOutcome, WarmEntry } from "./session.ts";
import { backgroundRecords } from "./background-records.ts";
import { subagentChats } from "./subagent-chats.ts";

export interface HarnessEngineOptions {
  readonly kind?: Extract<Kind, "harness" | "acp">;
  readonly harnesses?: readonly Harness[];
  /** Where to show what an agent does between its chat's runs. Without it that waits for the next run. */
  readonly link?: Link;
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly idleMs?: number;
}

const IDLE_MS = 10 * 60 * 1000;
const STOP_GRACE_MS = 5000;
const SUMMARIZED_BYTES = 400_000;
const CONTINUE_TRIES = 10;
const CONTINUE_FIRST_WAIT_MS = 50;
const CONTINUE_MAX_WAIT_MS = 5000;

interface ChosenModel {
  readonly offered: ModelsModel;
  readonly modes: SessionModel["modes"];
}

interface Opened {
  readonly session: HarnessSession;
  readonly tools: AgentTools | undefined;
  readonly tree: string;
  readonly cwd: string;
  readonly lastEntry: IdEntry | undefined;
  readonly handoffFolder: string;
  readonly stopped?: boolean;
  readonly run?: IdRun;
  readonly model: ChosenModel;
  readonly hasExited: () => boolean;
  readonly isBusy: () => boolean;
  readonly close: () => Promise<void>;
}

type Warm = Opened & WarmEntry;

export function harnessEngine(options: HarnessEngineOptions = {}): ProviderEngine {
  const kind = options.kind ?? "harness";
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const harnesses = options.harnesses ?? [claudeCode(), codex()];
  const home = env["HOME"] ?? os.homedir();
  const warmPool = createWarmPool<Warm>(options.idleMs ?? IDLE_MS);
  const { link } = options;
  const shutdown = new AbortController();
  const continuing = new Set<string>();

  const followAwake = async (harness: Harness, chat: IdChat): Promise<void> => {
    const key = `${harness.id}/${chat}`;
    const awake = (): Warm | undefined => {
      const parked = warmPool.peek(key);

      return parked?.session.awake === true ? parked : undefined;
    };

    if (link === undefined || continuing.has(key)) return;
    continuing.add(key);

    try {
      // WARNING: the chat refuses while the run that parked the session is still ending, so a conflict is tried again.
      for (let tries = 0; tries < CONTINUE_TRIES; tries++) {
        const parked = awake();

        if (parked === undefined) return;
        const server = await link.server(shutdown.signal);

        try {
          await continueChat(
            { server, signal: shutdown.signal, log },
            { chat, after: parked.stopped ? undefined : parked.lastEntry },
            {
              name: harness.id,
              answers: () => true,
              async run(turn, signal) {
                const following = warmPool.take(key);

                if (following === undefined) return;
                // WARNING: entries of a later run are news to the agent, and following here would mark them as seen.
                if (movedPast(turn, following)) {
                  warmPool.park(key, following);

                  return;
                }
                await runConversationTurn(
                  turn,
                  harness,
                  following.model,
                  following.cwd,
                  signal,
                  following,
                );
              },
            },
          );
          tries = awake()?.lastEntry === parked.lastEntry ? CONTINUE_TRIES : -1;
        } catch (error) {
          const refusal = error instanceof Error ? (error.cause ?? error) : error;

          if (!(refusal instanceof ServerError && refusal.code === "conflict")) throw error;
          await sleep(
            Math.min(CONTINUE_FIRST_WAIT_MS * 2 ** tries, CONTINUE_MAX_WAIT_MS),
            undefined,
            { signal: shutdown.signal },
          );
        }
      }
    } catch (error) {
      if (!shutdown.signal.aborted) {
        log(`${harness.name} went on by itself, but its chat couldn't: ${errorMessage(error)}`);
      }
    } finally {
      continuing.delete(key);
    }
  };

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
            limits: result.limits,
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
    model: ChosenModel,
    cwd: string,
    tree: string,
    signal: AbortSignal,
  ): Promise<Opened | undefined> => {
    const checkpoint = await readCheckpoint(turn, harness.id, signal);
    const resume =
      checkpoint?.cwd === cwd &&
      (turn.compaction === undefined
        ? missedEntries(turn, checkpoint.lastEntry) !== undefined
        : turn.history.at(-1)?.id === checkpoint.lastEntry)
        ? checkpoint.session
        : undefined;
    let tools = await turn
      .tools()
      .then((offered) => serveTools(offered, harness.maxToolWaitS))
      .catch((error: unknown) => {
        log(
          `Nyte's tools couldn't be served to the agent, which goes on without them: ${errorMessage(error)}`,
        );

        return undefined;
      });
    const open = async (resumeId: string | undefined): Promise<Opened> => {
      const { id: chat } = turn.chat;
      const stop = async (id: string): Promise<void> => session.stopTask?.(id);
      const records = link && backgroundRecords({ link, chat, stop });
      const subagents = link && subagentChats({ link, chat, stop, log, name: harness.name });
      const session = await harness.open({
        cwd,
        env: agentEnv(env, { NYTE_TREE: tree }),
        resume: resumeId,
        model: sessionModel(turn, model),
        tools,
        signal,
        events:
          records === undefined || subagents === undefined
            ? undefined
            : {
                subagent: (id, start) => subagents.open(id, start),
                background: (id, report) => records.report(id, report),
                commandEnded: ({ command, text, outcome }) =>
                  void link
                    ?.server(shutdown.signal)
                    .then((server) => server.call("runs.report", { chat, command, text, outcome }))
                    .catch((error: unknown) =>
                      log(`a command's end couldn't be reported: ${errorMessage(error)}`),
                    ),
                limits: (limits) => {
                  const found = probeCache.get(harness.id);

                  if (found !== undefined && "models" in found) {
                    probeCache.set(harness.id, { ...found, limits });
                  }
                },
                woke: () => void followAwake(harness, chat),
              },
        log,
      });
      const sessionTools = tools;
      const handoffFolder = path.join(os.tmpdir(), `nyte-handoff-${randomUUID()}`);

      return {
        session,
        tools: sessionTools,
        tree,
        cwd,
        lastEntry: resumeId === undefined ? undefined : checkpoint?.lastEntry,
        handoffFolder,
        model,
        hasExited: () => session.hasExited,
        isBusy: () => session.busy === true,
        async close() {
          await session.close().catch(() => undefined);
          records?.close();
          subagents?.close();
          await sessionTools?.close().catch(() => undefined);
          rmSync(handoffFolder, { recursive: true, force: true });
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
    model: ChosenModel,
    cwd: string,
    signal: AbortSignal,
    following?: Warm,
  ): Promise<void> => {
    const key = `${harness.id}/${turn.chat.id}`;
    const warm = following ?? (await warmPool.takeIfValid(key, turn, cwd));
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
      const images = model.offered.images === true;
      let prompted = false;
      const work = async (): Promise<TurnOutcome> => {
        if (warm !== undefined && following === undefined) {
          await session.configure(sessionModel(turn, model), signal);
        }
        const start = async (): Promise<AgentPrompt> => ({
          ...(turn.cutOff === true
            ? { text: GO_ON, images: [] }
            : await buildAgentPrompt(userEntriesForTurn(turn), turn, { images })),
          context: handOff(turn, opened.lastEntry, opened.handoffFolder),
        });

        return runTurnWithSteering({
          turn,
          stopSignal: signal,
          graceMs: STOP_GRACE_MS,
          supportsImages: images,
          start:
            following === undefined
              ? await start()
              : async () => {
                  prompted = true;
                  await session.follow?.(sink);
                },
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
        outcome = await (tools === undefined ? work() : tools.withTurn({ turn, writer }, work));
      } catch (error) {
        failure = toError(error);
      }
      const taken = prompted && !(failure instanceof RunFailure && failure.failure === "auth");

      try {
        await writer.finish();
      } catch (error) {
        if (!signal.aborted) {
          return {
            opened,
            failure: failure ?? toError(error),
            taken,
            kept: false,
            stopped: false,
          };
        }
      }

      const stopped = outcome === "stopped" || signal.aborted;
      const kept =
        taken &&
        (stopped
          ? session.busy === true && !session.hasExited
          : failure === undefined || !session.hasExited);

      if (stopped && kept) await turn.keepProcesses().catch(() => undefined);

      return { opened, failure, taken, kept, stopped };
    }).catch(async (error: unknown) => {
      await warm?.close();
      throw error;
    });

    if (ran === undefined) return;
    const { opened, failure, taken, kept, stopped } = ran;
    const { session } = opened;
    const lastEntry = turn.lastEntry();

    if (kept && !session.hasExited) {
      warmPool.park(key, { ...opened, model, lastEntry, stopped, run: turn.run });
      if (session.awake === true) void followAwake(harness, turn.chat.id);
    } else {
      await opened.close();
    }
    if (taken) {
      await writeCheckpoint(
        turn,
        harness.id,
        kept && session.id !== undefined ? { session: session.id, cwd, lastEntry } : undefined,
      );
    }
    if (failure !== undefined) throw failure;
  };

  const compactInPlace = async (
    turn: Turn,
    harness: Harness,
    model: ChosenModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<boolean> => {
    const key = `${harness.id}/${turn.chat.id}`;
    const warm = warmPool.take(key);

    if (warm === undefined && (await readCheckpoint(turn, harness.id, signal)) === undefined) {
      return false;
    }
    const tree = warm?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);

    return underHold(turn, tree, async () => {
      const opened = warm ?? (await openSession(turn, harness, model, cwd, tree, signal));

      if (opened === undefined) return true;
      const { session, lastEntry } = opened;

      if (
        session.compact === undefined ||
        session.hasExited ||
        opened.cwd !== cwd ||
        lastEntry === undefined ||
        movedPast(turn, { lastEntry, run: opened.run })
      ) {
        await opened.close();

        return false;
      }
      const sink: TurnSink = {
        writer: agentWriter(turn, { textOnly: true }),
        ask: () => Promise.resolve({ dismiss: true }),
        retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
        progress: () => undefined,
        reportJob: () => undefined,
      };
      const focus = turn.compaction?.instructions?.trim() ?? "";
      let summary = "";
      let outcome: TurnOutcome | undefined;

      try {
        outcome = await awaitPromptOrStop({
          promptPromise: session.compact(focus, summaryInstructions(turn), sink).then((text) => {
            summary = text;
          }),
          stopSignal: signal,
          graceMs: STOP_GRACE_MS,
          interrupt: () => session.interrupt(),
          close: () => session.close(),
        });
      } catch (error) {
        log(`${harness.name} couldn't compact its own context: ${errorMessage(error)}`);
      }
      if (outcome === "completed" && summary !== "") await turn.compact(summary);
      else if (session.busy !== true || session.hasExited) {
        await opened.close();

        return outcome === "stopped";
      } else if (outcome === "stopped") {
        await turn.keepProcesses().catch(() => undefined);
      }
      const compactedTo = turn.lastEntry();

      warmPool.park(key, { ...opened, model, lastEntry: compactedTo, run: turn.run });
      if (session.id !== undefined) {
        await writeCheckpoint(turn, harness.id, {
          session: session.id,
          cwd,
          lastEntry: compactedTo,
        });
      }
      if (summary === "" && outcome !== "stopped") {
        throw new Error(
          `${harness.name} couldn't shorten its context while its background work goes on. Try again once that has ended.`,
        );
      }

      return true;
    });
  };

  const runCompactionTurn = async (
    turn: Turn,
    harness: Harness,
    model: ChosenModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const { text: transcript } = writeHistory(
      turn.history.map((entry) => entry.message),
      SUMMARIZED_BYTES,
    );

    if (transcript === "") throw new Error("There is nothing in this chat to summarize.");
    if (await compactInPlace(turn, harness, model, cwd, signal)) return;
    const tree = treeTag(`${harness.id}-${randomUUID()}`, env);
    const summary = await underHold(turn, tree, async () => {
      let session: HarnessSession;

      try {
        session = await harness.open({
          cwd,
          env: agentEnv(env, { NYTE_TREE: tree }),
          ephemeral: true,
          model: { ...sessionModel(turn, model), modes: [] },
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
      const found = resolveModes(await findModels(harness, signal), turn.model.id);

      if (found === undefined) {
        throw new Error(
          `${harness.name} doesn't offer the model ${turn.model.id} any more. Choose another model, then send again.`,
        );
      }

      const model: ChosenModel = { offered: found.model, modes: found.modes };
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
      shutdown.abort();
      probeCache.close();
      await warmPool.closeAll();
    },
  };
}

function sessionModel(turn: Turn, { offered, modes }: ChosenModel): SessionModel {
  return { id: offered.id, thinking: pickThinking(turn.thinking, offered.thinking), modes };
}

function movedPast(turn: Turn, warm: Pick<Warm, "lastEntry" | "run">): boolean {
  const at = turn.history.findIndex((entry) => entry.id === warm.lastEntry);

  return at < 0 || turn.history.slice(at + 1).some((entry) => entry.run !== warm.run);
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

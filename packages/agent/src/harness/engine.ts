import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ChatsEntry,
  IdChat,
  IdEntry,
  IdRun,
  ModelsModel,
  ModelsProblem,
} from "@nyte-ai/sdk/server";
import { agentEnv } from "../agents/find.ts";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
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
  continueRun,
  createWarmPool,
  readCheckpoint,
  runTurnWithSteering,
  treeTag,
  underHold,
  writeCheckpoint,
} from "./session.ts";
import type { TurnOutcome } from "./session.ts";
import { backgroundRecords } from "./background-records.ts";
import { subagentChats } from "./subagent-chats.ts";

export interface HarnessEngineOptions {
  readonly kind?: Extract<Kind, "harness" | "acp">;
  readonly harnesses?: readonly Harness[];
  /** Where to show what an agent does between its chat's runs. Without it that waits for the next run. */
  readonly link?: Link;
  /**
   * The IDs of the sections of a run's instructions to add to the agent's own system prompt. An
   * agent reads the folder's context files and skills its own way, so it is given none by default.
   */
  readonly sections?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly idleMs?: number;
}

const IDLE_MS = 10 * 60 * 1000;
const STOP_GRACE_MS = 5000;
const SUMMARIZED_BYTES = 400_000;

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
  readonly instructions: string | undefined;
  readonly handoffFolder: string;
  readonly ownRuns: readonly IdRun[];
  readonly model: ChosenModel;
  readonly hasExited: () => boolean;
  readonly isBusy: () => boolean;
  readonly close: () => Promise<void>;
}

export function harnessEngine(options: HarnessEngineOptions = {}): ProviderEngine {
  const kind = options.kind ?? "harness";
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const harnesses = options.harnesses ?? [claudeCode(), codex()];
  const home = env["HOME"] ?? os.homedir();
  const warmPool = createWarmPool<Opened>(options.idleMs ?? IDLE_MS);
  const { link } = options;
  const shutdown = new AbortController();
  const continuing = new Set<string>();

  const followAwake = async (harness: Harness, chat: IdChat): Promise<void> => {
    const key = `${harness.id}/${chat}`;
    let followed: Opened | undefined;
    const awake = (): Opened | undefined => {
      const parked = warmPool.peek(key);

      return parked?.session.awake === true && parked !== followed ? parked : undefined;
    };

    if (link === undefined || continuing.has(key)) return;
    continuing.add(key);

    try {
      for (let parked = awake(); parked !== undefined; parked = awake()) {
        await continueRun(
          { link, signal: shutdown.signal, log },
          { chat, model: { provider: harness.id, id: parked.model.offered.id } },
          {
            name: harness.id,
            answers: () => true,
            async run(turn, signal) {
              const parked = warmPool.peek(key);

              if (parked === undefined) return;
              const { model, cwd } = parked;

              try {
                await runConversationTurn(turn, harness, model, cwd, signal, true);
              } finally {
                // WARNING: a Stop can end this run before it takes the session, whose turn then still needs one.
                if (!signal.aborted) followed = parked;
              }
            },
          },
          () => awake() !== undefined,
        );
      }
    } catch (error) {
      if (shutdown.signal.aborted) return;
      log(`${harness.name} went on by itself, but its chat couldn't: ${errorMessage(error)}`);
      await warmPool.evict(key);
    } finally {
      continuing.delete(key);
    }
  };

  const park = (harness: Harness, chat: IdChat, opened: Opened): void => {
    warmPool.park(`${harness.id}/${chat}`, opened);
    void followAwake(harness, chat);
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

  const addedInstructions = (turn: Turn): string | undefined => {
    const added = (turn.instructions?.sections ?? [])
      .filter((section) => options.sections?.includes(section.id) === true)
      .map((section) => section.text);

    return added.length === 0 ? undefined : added.join("\n\n");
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
    const instructions = addedInstructions(turn);
    const open = async (resumeId: string | undefined): Promise<Opened> => {
      const { id: chat } = turn.chat;
      const stop = async (id: string): Promise<void> => session.stopTask?.(id);
      const records = link && backgroundRecords({ link, chat, stop });
      const { signal: closing } = shutdown;
      const subagent =
        link && subagentChats({ link, chat, stop, log, name: harness.name, signal: closing });
      const session = await harness.open({
        cwd,
        env: agentEnv(env, { NYTE_TREE: tree, NYTE_CHAT: chat }),
        resume: resumeId,
        model: sessionModel(turn, model),
        tools,
        instructions,
        signal,
        events:
          records === undefined || subagent === undefined
            ? undefined
            : {
                subagent,
                background: (id, report) => records.report(id, report),
                commandEnded: (command, text, outcome) =>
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
        instructions,
        handoffFolder,
        ownRuns: [],
        model,
        hasExited: () => session.hasExited,
        isBusy: () => session.busy === true,
        async close() {
          await session.close().catch(() => undefined);
          records?.close();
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

      return undefined;
    }
  };

  const runConversationTurn = async (
    turn: Turn,
    harness: Harness,
    model: ChosenModel,
    cwd: string,
    signal: AbortSignal,
    following = false,
  ): Promise<void> => {
    const key = `${harness.id}/${turn.chat.id}`;
    const tree = warmPool.peek(key)?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);
    const ran = await underHold(turn, tree, async () => {
      const warm = following
        ? warmPool.take(key)
        : await warmPool.takeIfValid(key, turn, { cwd, instructions: addedInstructions(turn) });
      const opened =
        warm ??
        (following ? undefined : await openSession(turn, harness, model, cwd, tree, signal));

      if (opened === undefined) return undefined;
      const { session, tools } = opened;
      // WARNING: what the chat gained since the agent last looked is news to it until its next prompt. A turn it began by itself mustn't mark that as seen, nor take up messages the owner sends meanwhile.
      const behind = following && turn.history.at(-1)?.id !== opened.lastEntry;
      let written = turn.history.findLast((entry) => entry.message.role !== "user")?.id;
      let steered = false;
      const wrote = (entry: ChatsEntry): ChatsEntry => {
        if (!steered) written = entry.id;

        return entry;
      };
      const writer = agentWriter(
        {
          ...turn,
          append: async (...said) => wrote(await turn.append(...said)),
          result: async (result) => wrote(await turn.result(result)),
          compact: async (summary) => wrote(await turn.compact(summary)),
        },
        { tools },
      );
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
        if (warm !== undefined && !following) {
          await session.configure(sessionModel(turn, model), signal);
        }
        const start = async (): Promise<AgentPrompt> => ({
          ...(turn.cutOff === true
            ? { text: GO_ON, images: [] }
            : await buildAgentPrompt(userEntriesForTurn(turn), turn, { images })),
          context: handOff(turn, opened.lastEntry, opened.handoffFolder),
        });

        return runTurnWithSteering({
          turn: behind ? { ...turn, take: async () => [] } : turn,
          stopSignal: signal,
          graceMs: STOP_GRACE_MS,
          supportsImages: images,
          start: following
            ? async () => {
                prompted = true;
                await session.follow?.(sink);
              }
            : await start(),
          session: {
            prompt: (input) => {
              prompted = true;
              return session.prompt(input, sink);
            },
            steer: (input) => {
              steered = true;

              return session.steer(input);
            },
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
          return { opened, failure: failure ?? toError(error), taken, kept: false };
        }
      }

      const stopped = outcome === "stopped" || signal.aborted;
      const kept = taken
        ? stopped
          ? session.busy === true && !session.hasExited
          : failure === undefined || !session.hasExited
        : warm !== undefined && !prompted;

      if (stopped && kept) await turn.keepProcesses().catch(() => undefined);
      if (!taken) return { opened, failure, taken, kept };
      const seen = behind
        ? { ownRuns: [...opened.ownRuns, turn.run] }
        : {
            // WARNING: a stopped agent may not have seen the owner's latest messages, and the server may take them back.
            lastEntry: stopped ? written : turn.lastEntry(),
            ownRuns: [turn.run],
          };

      return { opened: { ...opened, model, ...seen }, failure, taken, kept };
    });

    if (ran === undefined) return;
    const { opened, failure, taken, kept } = ran;

    if (kept && !opened.session.hasExited) park(harness, turn.chat.id, opened);
    else await opened.close();
    if (taken) await saveCheckpoint(turn, harness, kept ? opened : undefined);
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
    const parked = warmPool.peek(key);

    if (parked === undefined && (await readCheckpoint(turn, harness.id, signal)) === undefined) {
      return false;
    }
    const tree = parked?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);

    return underHold(turn, tree, async () => {
      const opened =
        warmPool.take(key) ?? (await openSession(turn, harness, model, cwd, tree, signal));

      if (opened === undefined) return true;
      const { session } = opened;

      if (
        session.compact === undefined ||
        session.hasExited ||
        opened.cwd !== cwd ||
        movedPast(turn, opened)
      ) {
        if (opened.isBusy()) park(harness, turn.chat.id, opened);
        else await opened.close();

        return false;
      }
      const focus = turn.compaction?.instructions?.trim() ?? "";
      const sink = summarySink(turn);
      let compacted = opened;
      let summary = "";

      try {
        await session.configure(sessionModel(turn, model), signal);
        compacted = { ...opened, model };
        const outcome = signal.aborted
          ? "stopped"
          : await awaitPromptOrStop({
              promptPromise: session
                .compact(focus, summaryInstructions(turn), sink)
                .then((text) => {
                  summary = text;
                }),
              stopSignal: signal,
              graceMs: STOP_GRACE_MS,
              interrupt: () => session.interrupt(),
              close: () => session.close(),
            });

        if (outcome !== "stopped") {
          await turn.compact(summary);
          compacted = { ...compacted, lastEntry: turn.lastEntry(), ownRuns: [turn.run] };
        }
      } finally {
        if (session.hasExited) {
          await opened.close();
        } else {
          if (signal.aborted) await turn.keepProcesses().catch(() => undefined);
          park(harness, turn.chat.id, compacted);
        }
        await saveCheckpoint(turn, harness, compacted);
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
          env: agentEnv(env, { NYTE_TREE: tree, NYTE_CHAT: turn.chat.id }),
          ephemeral: true,
          model: { ...sessionModel(turn, model), modes: [] },
          signal,
          log,
        });
      } catch (error) {
        if (signal.aborted) return undefined;

        throw error;
      }

      const sink = summarySink(turn);
      const { writer } = sink;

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
    const key = `${harness.id}/${turn.chat.id}`;

    if (warmPool.peek(key)?.isBusy() !== true) await warmPool.evict(key);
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

function summarySink(turn: Turn): TurnSink {
  return {
    writer: agentWriter(turn, { textOnly: true }),
    ask: () => Promise.resolve({ dismiss: true }),
    retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
    progress: () => undefined,
    reportJob: () => undefined,
  };
}

function sessionModel(turn: Turn, { offered, modes }: ChosenModel): SessionModel {
  return { id: offered.id, thinking: pickThinking(turn.thinking, offered.thinking), modes };
}

function saveCheckpoint(turn: Turn, harness: Harness, opened: Opened | undefined): Promise<void> {
  const session = opened?.session.id;

  return writeCheckpoint(
    turn,
    harness.id,
    opened === undefined || session === undefined
      ? undefined
      : { session, cwd: opened.cwd, lastEntry: opened.lastEntry },
  );
}

function movedPast(turn: Turn, warm: Opened): boolean {
  const at = turn.history.findIndex((entry) => entry.id === warm.lastEntry);

  return (
    at < 0 ||
    turn.history
      .slice(at + 1)
      .some((entry) => entry.message.role === "user" || !warm.ownRuns.includes(entry.run))
  );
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

import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  ChatsEntry,
  IdChat,
  IdEntry,
  IdRun,
  ModelsLimits,
  ModelsModel,
  ModelsProblem,
} from "@nyte-ai/sdk/server";
import { agentEnv, findCommand } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { RpcError, UndeliveredError } from "../agents/rpc-process.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
import type { Link } from "../link.ts";
import type { Kind, Listed, ProviderEngine } from "../providers/provider.ts";
import { errorMessage, untilAborted } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { resolveModes } from "../model-modes.ts";
import { pickThinking } from "../thinking.ts";
import { chatTitler } from "../titles.ts";
import type { Turn } from "../turn.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import { readStart, trackGiven } from "./given.ts";
import { grokBuild } from "./grok-build.ts";
import { handOff } from "./handoff.ts";
import type {
  FolderTrust,
  Harness,
  HarnessDetectionResult,
  HarnessSession,
  NativeResume,
  SessionModel,
  TurnSink,
} from "./harness.ts";
import {
  buildCheckpoint,
  closeOnce,
  configureOrStop,
  continueRun,
  createWarmPool,
  findTrust,
  planResume,
  readCheckpoint,
  recordTurn,
  runTurnWithSteering,
  saveCheckpoint,
  treeTag,
  underHold,
  writeCheckpoint,
} from "./session.ts";
import type { CheckpointTurn, TurnOutcome } from "./session.ts";
import { backgroundRecords } from "./background-records.ts";
import { createProbeCache } from "./probe-cache.ts";
import { subagentChats } from "./subagent-chats.ts";
import { runCompaction } from "./summary.ts";
import { createAgentUpdates } from "./updates.ts";
import type { AgentUpdatesOptions } from "./updates.ts";

export interface HarnessEngineOptions {
  readonly kind?: Extract<Kind, "harness" | "acp">;
  readonly harnesses?: readonly Harness[];
  /** Where to show what an agent does between its chat's runs. Without it that waits for the next run. */
  readonly link?: Link;
  readonly env?: NodeJS.ProcessEnv;
  /** The folder of Nyte's own state, where it keeps the agents it installs itself. */
  readonly nyteHome?: string;
  readonly log?: (line: string) => void;
  readonly idleMs?: number;
  readonly updates?: Pick<AgentUpdatesOptions, "find" | "now" | "drainMs">;
}

const STOP_GRACE_MS = 5000;

interface ChosenModel {
  readonly offered: ModelsModel;
  readonly modes: SessionModel["modes"];
}

interface Opened {
  readonly session: HarnessSession;
  readonly end: () => Promise<void>;
  readonly tools: AgentTools | undefined;
  readonly tree: string;
  readonly cwd: string;
  readonly trust: FolderTrust | undefined;
  readonly lastEntry: IdEntry | undefined;
  readonly turns: readonly CheckpointTurn[];
  readonly handoffFolder: string;
  readonly ownRuns: readonly IdRun[];
  readonly model: ChosenModel;
  readonly hasExited: () => boolean;
  readonly isBusy: () => boolean;
  readonly close: () => Promise<void>;
}

export interface HarnessEngine extends ProviderEngine {
  /** Whether agents are updated without being asked, a day after a release and while none is used. */
  updateAutomatically(on: boolean): void;
}

export function harnessEngine(options: HarnessEngineOptions = {}): HarnessEngine {
  const kind = options.kind ?? "harness";
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const home = env["HOME"] ?? os.homedir();
  const harnesses = options.harnesses ?? [
    claudeCode(),
    codex(),
    grokBuild({
      folder: path.join(options.nyteHome ?? path.join(home, ".nyte"), "agent", "grok-build"),
      env,
    }),
  ];
  const warmPool = createWarmPool<Opened>(options.idleMs);
  const { link } = options;
  const shutdown = new AbortController();
  const nameChat = chatTitler({ signal: shutdown.signal, log });
  const continuing = new Set<string>();
  const updates = createAgentUpdates({
    agents: harnesses,
    env,
    link,
    signal: shutdown.signal,
    log,
    working: (id) => warmPool.busy(id === undefined ? "" : `${id}/`),
    release: (id) => warmPool.evictByPrefix(`${id}/`),
    replaced: (id) => lookAgain(requireHarness(id), shutdown.signal),
    changed: () => probeCache.notify(),
    ...options.updates,
  });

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
        const woke = parked;

        await continueRun(
          { link, signal: shutdown.signal, log },
          { chat, model: { provider: harness.id, id: woke.model.offered.id } },
          {
            name: harness.id,
            answers: () => true,
            async run(turn, signal) {
              if (warmPool.peek(key) !== woke) return;
              const { model, cwd } = woke;

              try {
                await updates.use(harness.id, signal, () =>
                  runConversationTurn(turn, harness, model, cwd, signal, woke),
                );
              } finally {
                // WARNING: a Stop can end this run before it takes the session, whose turn then still needs one.
                if (!signal.aborted) followed = woke;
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
    const whileViewed =
      kind === "harness" &&
      link !== undefined &&
      opened.session.id !== undefined &&
      opened.lastEntry !== undefined
        ? async (signal: AbortSignal) => {
            const server = await link.server(signal);

            await server.call("chats.unwatched", { chat }, { signal });
          }
        : undefined;

    warmPool.park(`${harness.id}/${chat}`, opened, whileViewed);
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
            sign_in: [...(harness.signInMethods ?? [])],
            accounts: result.accounts ?? [],
            limits: result.limits,
            models: [...result.models],
            ...updates.status(id),
          });
        } else if (result.signedOut === true) {
          providers.push({
            id,
            name,
            configured: false,
            sign_in:
              harness.signIn === undefined
                ? []
                : [
                    ...(harness.signInMethods ?? [
                      { method: "agent", name: `Sign in with ${name}` },
                    ]),
                  ],
            accounts: result.accounts ?? [],
            models: [],
            ...updates.status(id),
          });
        } else if (result.reportAsProblem === true) {
          problems.push({ provider: id, message: result.unavailableReason });
        }
      }

      return { providers, problems };
    },
  });

  const listLimits = (harness: Harness, limits: ModelsLimits): void => {
    const found = probeCache.get(harness.id);

    if (found !== undefined && "models" in found) {
      probeCache.set(harness.id, { ...found, limits });
    }
  };

  const refreshLimits = async (harness: Harness, signal: AbortSignal): Promise<void> => {
    const found = probeCache.get(harness.id);

    if (found === undefined || !("models" in found)) return;
    const limits = await harness.limits?.({ env, signal, log }).catch((error: unknown) => {
      log(`${harness.name}'s plan limits couldn't be read: ${errorMessage(error)}`);

      return undefined;
    });

    if (limits !== undefined) listLimits(harness, limits);
  };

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

  const findProgram = async (name: string, turn: Turn, cwd: string, signal: AbortSignal) =>
    findCommand(name, env, await link?.server(signal), turn.untrusted === true ? [cwd] : []);

  const openSession = async (
    turn: Turn,
    harness: Harness,
    model: ChosenModel,
    cwd: string,
    tree: string,
    signal: AbortSignal,
  ): Promise<Opened | undefined> => {
    const checkpoint = await readCheckpoint(turn, harness.id, signal);
    const planned = planResume(checkpoint, turn, cwd);
    const baseTurns = checkpoint?.turns ?? [];
    let tools = await turn
      .tools()
      .then((offered) => serveTools(offered, harness.maxToolWaitS))
      .catch((error: unknown) => {
        log(
          `Nyte's tools couldn't be served to the agent, which goes on without them: ${errorMessage(error)}`,
        );

        return undefined;
      });
    const open = async (
      resume: NativeResume | undefined,
      seen: IdEntry | undefined,
    ): Promise<Opened> => {
      const { id: chat } = turn.chat;
      const stop = async (id: string): Promise<void> => session.stopTask?.(id);
      const records = link && backgroundRecords({ link, chat, stop });
      const { signal: closing } = shutdown;
      const subagent =
        link && subagentChats({ link, chat, stop, log, name: harness.name, signal: closing });
      const session = await harness.open({
        cwd,
        env: agentEnv(env, { NYTE_TREE: tree, NYTE_CHAT: chat }),
        resume,
        trust: findTrust(turn, harness),
        find: (name) => findProgram(name, turn, cwd, signal),
        model: sessionModel(turn, model),
        tools,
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
                limits: (limits) => listLimits(harness, limits),
                woke: () => void followAwake(harness, chat),
              },
        log,
      });
      const sessionTools = tools;
      const end = closeOnce(session);
      const handoffFolder = path.join(os.tmpdir(), `nyte-handoff-${randomUUID()}`);

      return {
        session,
        end,
        tools: sessionTools,
        tree,
        cwd,
        trust: findTrust(turn, harness),
        lastEntry: seen,
        turns: baseTurns,
        handoffFolder,
        ownRuns: [],
        model,
        hasExited: () => session.hasExited,
        isBusy: () => session.busy === true,
        async close() {
          await end();
          records?.close();
          await sessionTools?.close().catch(() => undefined);
          rmSync(handoffFolder, { recursive: true, force: true });
        },
      };
    };

    try {
      if (planned !== undefined) {
        try {
          return await open(planned.resume, planned.seen);
        } catch (error) {
          if (signal.aborted || error instanceof RunFailure) throw error;
          log(
            `${harness.name} couldn't ${planned.resume.kind} ${planned.resume.session}, so another session starts: ${errorMessage(error)}`,
          );
        }
      }

      try {
        return await open(undefined, undefined);
      } catch (error) {
        if (tools === undefined || signal.aborted || error instanceof RunFailure) throw error;
        log(
          `${harness.name} didn't start with Nyte's tools, so it goes on without them: ${errorMessage(error)}`,
        );
        await tools.close().catch(() => undefined);
        tools = undefined;

        return await open(undefined, undefined);
      }
    } catch (error) {
      await tools?.close().catch(() => undefined);
      if (!signal.aborted) throw error;

      return undefined;
    }
  };

  const dropOnceTrustChanged = async (turn: Turn, harness: Harness): Promise<void> => {
    const key = `${harness.id}/${turn.chat.id}`;
    const kept = warmPool.peek(key);

    if (kept === undefined || isDeepStrictEqual(kept.trust, findTrust(turn, harness))) return;
    log(`${harness.name} starts again: whether its folder is trusted has changed.`);
    await warmPool.evict(key);
  };

  const runConversationTurn = async (
    claimed: Turn,
    harness: Harness,
    model: ChosenModel,
    cwd: string,
    signal: AbortSignal,
    woke?: Opened,
  ): Promise<void> => {
    const following = woke !== undefined;
    const given = await trackGiven(claimed, following, signal);
    const { turn, waiting } = given;
    const key = `${harness.id}/${turn.chat.id}`;
    const tree =
      (woke ?? warmPool.peek(key))?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);
    const owed: ChatsEntry[] = [];
    const converse = async (opened: Opened, warm: boolean, asked: Turn) => {
      const { session, tools } = opened;
      const joins = following && asked === turn;
      // WARNING: what the chat gained since the agent last looked is news to it until its next prompt. A turn it began by itself mustn't mark that as seen, nor take up messages the owner sends meanwhile.
      const behind = joins && turn.history.at(-1)?.id !== opened.lastEntry;
      let written = asked.history.findLast((entry) => entry.message.role !== "user")?.id;
      let steered = false;
      let answered = false;
      let cleared = false;
      const gained: ChatsEntry[] = [];
      const wrote = (entry: ChatsEntry): ChatsEntry => {
        answered = true;
        gained.push(entry);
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
        askQuestions: (questions) => turn.askQuestions(questions),
        retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
        progress: (item, kind, text) => turn.progress(item, kind, text),
        reportJob: (id, report) => turn.reportJob(id, report),
      };
      const images = model.offered.images === true;
      let prompted = false;
      let delivered = false;
      let refused = false;
      let steeredNow = false;
      let owedMayBeTaken = false;
      const missed = owed.splice(0);
      const take: Turn["take"] = async () => {
        if (missed.length > 0) return missed.splice(0);
        await writer.flush();
        const taken = await turn.take();

        gained.push(...taken);
        owed.push(...taken.filter((entry) => entry.message.role === "user"));

        return taken;
      };
      const work = async (): Promise<TurnOutcome> => {
        if (
          warm &&
          !joins &&
          (await configureOrStop(opened, sessionModel(turn, model), signal)) === "stopped"
        ) {
          return "stopped";
        }
        const start = async (): Promise<AgentPrompt> => ({
          ...(await readStart(asked, asked === turn ? waiting : [], images)),
          context: handOff(asked, opened.lastEntry, opened.handoffFolder),
        });

        return runTurnWithSteering({
          turn: {
            ...turn,
            waitSteers: behind
              ? (waitSignal) => untilAborted(new Promise<never>(() => undefined), waitSignal)
              : (waitSignal) => turn.waitSteers(waitSignal),
            take: behind ? async () => [] : take,
          },
          stopSignal: signal,
          graceMs: STOP_GRACE_MS,
          supportsImages: images,
          start: joins
            ? async () => {
                prompted = true;
                await session.follow?.(sink);
                delivered = true;
              }
            : await start(),
          session: {
            prompt: async (input) => {
              const giving = owed.splice(0);
              const mayBeTaken = owedMayBeTaken;

              owedMayBeTaken = false;
              steeredNow = false;

              try {
                if (session.hasExited) throw new UndeliveredError(`${harness.name} has exited.`);
                await given.give(
                  (
                    giving.at(-1) ??
                    (asked === turn ? waiting.at(-1) : undefined) ??
                    asked.history.findLast((entry) => entry.message.role === "user")
                  )?.id,
                );
                // WARNING: a Stop meanwhile has interrupted the agent already, which would answer a prompt sent after it.
                signal.throwIfAborted();
                if (!cleared && session.id !== undefined && opened.lastEntry !== undefined) {
                  try {
                    await saveCheckpoint(
                      turn,
                      harness.id,
                      buildCheckpoint({ ...opened, lastEntry: undefined }),
                    );
                  } catch (error) {
                    throw new UndeliveredError(
                      `${harness.name}'s checkpoint couldn't be saved: ${errorMessage(error)}`,
                    );
                  }
                  cleared = true;
                }
                prompted = true;
                if (session.title !== undefined) nameChat(claimed, session.title);
                await session.prompt(input, sink);
                delivered = true;
              } catch (error) {
                // WARNING: only a message that can't have reached the agent goes to another process. One it may have read could be done twice, and once another was steered in, the failure can be that one's.
                refused = !mayBeTaken && !steeredNow && error instanceof UndeliveredError;
                if (refused) {
                  owed.unshift(...giving);
                  await given.takeBack();
                }
                throw error;
              }
            },
            steer: async (input) => {
              steered = true;
              steeredNow = true;

              try {
                await given.give(owed.at(-1)?.id);
                const accepted = await session.steer(input);

                if (accepted) {
                  owed.length = 0;
                } else {
                  steeredNow = false;
                  await given.takeBack();
                }

                return accepted;
              } catch (error) {
                owedMayBeTaken = !(error instanceof RpcError || error instanceof UndeliveredError);
                steeredNow = owedMayBeTaken;
                if (!owedMayBeTaken) await given.takeBack();

                return false;
              }
            },
            interrupt: () => session.interrupt(),
            close: opened.end,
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
      if (refused && !delivered) {
        prompted = false;
        if (cleared) await writeCheckpoint(turn, harness.id, buildCheckpoint(opened));
      }
      const taken = prompted && !(failure instanceof RunFailure && failure.failure === "auth");

      if (!taken && !answered) await given.takeBack();

      try {
        await writer.finish();
      } catch (error) {
        if (!signal.aborted) {
          return {
            opened,
            failure: failure ?? toError(error),
            taken,
            kept: false,
          };
        }
      }

      const stopped = outcome === "stopped" || signal.aborted;
      const kept = taken
        ? stopped
          ? session.busy === true && !session.hasExited
          : failure === undefined || !session.hasExited
        : warm && !prompted;

      if (stopped && kept) await turn.keepProcesses().catch(() => undefined);
      if (!taken) {
        const isGone =
          failure !== undefined && !stopped && !prompted && (refused || session.hasExited);

        return {
          opened,
          failure,
          taken,
          kept,
          next: warm && !joins && isGone ? turn : undefined,
        };
      }
      if (refused && !stopped) {
        const history = [...asked.history, ...(asked === turn ? waiting : []), ...gained].toSorted(
          (a, b) => a.number - b.number,
        );
        const told = history.filter((entry) => !owed.includes(entry));
        const last = told.at(-1);
        const input = owed.at(-1)?.id;

        if (input !== undefined && last !== undefined && last.message.role !== "user") {
          const next = { ...turn, cutOff: false, input, history: [...told, ...owed.splice(0)] };
          const turns = recordTurn(opened.turns, last.id, session.id, session.at);

          return {
            opened: { ...opened, model, lastEntry: last.id, turns },
            failure,
            taken,
            kept,
            next,
          };
        }
      }
      if (behind) {
        return {
          opened: { ...opened, model, ownRuns: [...opened.ownRuns, turn.run] },
          failure,
          taken,
          kept,
        };
      }
      if (!stopped && failure === undefined) {
        const entry = turn.lastEntry();
        const turns = recordTurn(opened.turns, entry, session.id, session.at);

        return {
          opened: { ...opened, model, lastEntry: entry, ownRuns: [turn.run], turns },
          failure,
          taken,
          kept,
        };
      }
      const canFork = session.at !== undefined || opened.turns.length > 0;
      // WARNING: a stopped agent may not have seen the owner's latest messages, and the server may take them back.
      const lastEntry = canFork ? undefined : stopped ? written : turn.lastEntry();

      return {
        opened: { ...opened, model, lastEntry, ownRuns: [turn.run] },
        failure,
        taken,
        kept,
      };
    };
    const ran = await underHold(turn, tree, async () => {
      await dropOnceTrustChanged(turn, harness);
      const warm = following
        ? warmPool.peek(key) === woke
          ? warmPool.take(key)
          : undefined
        : await warmPool.takeIfValid(key, turn, cwd);

      if (warm === undefined && following) return undefined;
      let went = warm && (await converse(warm, true, turn));

      while (went === undefined || went.next !== undefined) {
        const asked: Turn = went?.next ?? turn;

        if (went !== undefined) {
          log(`${harness.name} had exited before it took a message, so another session gets it.`);
          await went.opened.close();
          if (went.taken) await writeCheckpoint(turn, harness.id, buildCheckpoint(went.opened));
        }
        const opened = await openSession(asked, harness, model, cwd, tree, signal);

        if (opened === undefined) return undefined;
        went = await converse(opened, false, asked);
      }

      return went;
    });

    if (ran === undefined) return;
    const { opened, failure, taken, kept } = ran;

    const parks = kept && !opened.session.hasExited;

    if (!parks) await opened.close();
    if (taken) await writeCheckpoint(turn, harness.id, buildCheckpoint(opened));
    if (parks) park(harness, turn.chat.id, opened);
    if (failure !== undefined) throw failure;
  };

  const runTurn = async (turn: Turn, harness: Harness, signal: AbortSignal): Promise<void> => {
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
        : runCompaction(
            {
              env,
              log,
              warmPool,
              stopGraceMs: STOP_GRACE_MS,
              sessionModel,
              dropOnceTrustChanged,
              openSession,
              park,
              findProgram,
            },
            turn,
            harness,
            model,
            cwd,
            signal,
          ));
    } catch (error) {
      if (error instanceof RunFailure && error.failure === "auth" && harness.signIn !== undefined) {
        probeCache.set(harness.id, {
          unavailableReason: error.message,
          signedOut: true,
          accounts: probeCache.get(harness.id)?.accounts,
        });
      }
      throw error;
    }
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
      for (const harness of harnesses) {
        updates
          .check(harness)
          .catch((error: unknown) =>
            log(`${harness.name}'s version couldn't be read: ${errorMessage(error)}`),
          );
      }
      await Promise.all(harnesses.map((harness) => probeCache.probe(harness, signal)));
    },

    async refreshLimits(signal) {
      await Promise.all(harnesses.map((harness) => refreshLimits(harness, signal)));
    },

    update: (id) => updates.update(requireHarness(id)),
    updateAutomatically: (on) => updates.automatic(on),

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
      await updates.use(harness.id, signal, () => runTurn(turn, harness, signal));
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

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}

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
import type { Kind, Listed, Listing, ProviderEngine } from "../providers/provider.ts";
import { summaryInstructions } from "../history.ts";
import { errorMessage, untilAborted } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { resolveModes } from "../model-modes.ts";
import { pickThinking } from "../thinking.ts";
import type { Turn } from "../turn.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import { readStart, trackGiven } from "./given.ts";
import { handOff, missedEntries, writeHistory } from "./handoff.ts";
import type {
  FolderTrust,
  Harness,
  HarnessDetectionResult,
  HarnessSession,
  SessionModel,
  TurnSink,
} from "./harness.ts";
import {
  awaitPromptOrStop,
  closeOnce,
  configureOrStop,
  continueRun,
  findTrust,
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
import { requireSummary, summarySink } from "./summary.ts";
import { createAgentUpdates } from "./updates.ts";
import type { AgentUpdatesOptions } from "./updates.ts";

export interface HarnessEngineOptions {
  readonly kind?: Extract<Kind, "harness" | "acp">;
  readonly harnesses?: readonly Harness[];
  /** Where to show what an agent does between its chat's runs. Without it that waits for the next run. */
  readonly link?: Link;
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly idleMs?: number;
  readonly updates?: Pick<AgentUpdatesOptions, "find" | "now" | "drainMs">;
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
  readonly end: () => Promise<void>;
  readonly tools: AgentTools | undefined;
  readonly tree: string;
  readonly cwd: string;
  readonly trust: FolderTrust | undefined;
  readonly lastEntry: IdEntry | undefined;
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
  const harnesses = options.harnesses ?? [claudeCode(), codex()];
  const home = env["HOME"] ?? os.homedir();
  const warmPool = createWarmPool<Opened>(options.idleMs ?? IDLE_MS);
  const { link } = options;
  const shutdown = new AbortController();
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
                await updates.use(harness.id, signal, () =>
                  runConversationTurn(turn, harness, model, cwd, signal, true),
                );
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
                : [{ method: "agent", name: `Sign in with ${name}` }],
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
      const { signal: closing } = shutdown;
      const subagent =
        link && subagentChats({ link, chat, stop, log, name: harness.name, signal: closing });
      const session = await harness.open({
        cwd,
        env: agentEnv(env, { NYTE_TREE: tree, NYTE_CHAT: chat }),
        resume: resumeId,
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
      const end = closeOnce(session);
      const handoffFolder = path.join(os.tmpdir(), `nyte-handoff-${randomUUID()}`);

      return {
        session,
        end,
        tools: sessionTools,
        tree,
        cwd,
        trust: findTrust(turn, harness),
        lastEntry: resumeId === undefined ? undefined : checkpoint?.lastEntry,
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
    following = false,
  ): Promise<void> => {
    const given = await trackGiven(claimed, following, signal);
    const { turn, waiting } = given;
    const key = `${harness.id}/${turn.chat.id}`;
    const tree = warmPool.peek(key)?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, env);
    const owed: ChatsEntry[] = [];
    const converse = async (opened: Opened, warm: boolean, asked: Turn) => {
      const { session, tools } = opened;
      const joins = following && asked === turn;
      // WARNING: what the chat gained since the agent last looked is news to it until its next prompt. A turn it began by itself mustn't mark that as seen, nor take up messages the owner sends meanwhile.
      const behind = joins && turn.history.at(-1)?.id !== opened.lastEntry;
      let written = asked.history.findLast((entry) => entry.message.role !== "user")?.id;
      let steered = false;
      let answered = false;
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
      const take: Turn["take"] = async (options) => {
        const taken = missed.length > 0 ? missed.splice(0) : await turn.take(options);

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
          turn: { ...turn, take: behind ? async () => [] : take },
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
                prompted = true;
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
      if (refused && !delivered) prompted = false;
      const taken = prompted && !(failure instanceof RunFailure && failure.failure === "auth");

      if (!taken && !answered) await given.takeBack();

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
        : warm && !prompted;

      if (stopped && kept) await turn.keepProcesses().catch(() => undefined);
      if (!taken) {
        const isGone =
          failure !== undefined && !stopped && !prompted && (refused || session.hasExited);

        return { opened, failure, taken, kept, next: warm && !joins && isGone ? turn : undefined };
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

          return { opened: { ...opened, model, lastEntry: last.id }, failure, taken, kept, next };
        }
      }
      const seen = behind
        ? { ownRuns: [...opened.ownRuns, turn.run] }
        : {
            // WARNING: a stopped agent may not have seen the owner's latest messages, and the server may take them back.
            lastEntry: stopped ? written : turn.lastEntry(),
            ownRuns: [turn.run],
          };

      return { opened: { ...opened, model, ...seen }, failure, taken, kept };
    };
    const ran = await underHold(turn, tree, async () => {
      await dropOnceTrustChanged(turn, harness);
      const warm = following ? warmPool.take(key) : await warmPool.takeIfValid(key, turn, cwd);

      if (warm === undefined && following) return undefined;
      let went = warm && (await converse(warm, true, turn));

      while (went === undefined || went.next !== undefined) {
        const asked: Turn = went?.next ?? turn;

        if (went !== undefined) {
          log(`${harness.name} had exited before it took a message, so another session gets it.`);
          await went.opened.close();
          if (went.taken) await saveCheckpoint(turn, harness, went.opened);
        }
        const opened = await openSession(asked, harness, model, cwd, tree, signal);

        if (opened === undefined) return undefined;
        went = await converse(opened, false, asked);
      }

      return went;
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
      await dropOnceTrustChanged(turn, harness);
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
        const configured = await configureOrStop(opened, sessionModel(turn, model), signal);

        compacted = { ...opened, model };
        const outcome =
          configured === "stopped" || signal.aborted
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
                close: opened.end,
              });

        if (outcome !== "stopped") {
          requireSummary(summary, harness);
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
          trust: findTrust(turn, harness),
          find: (name) => findProgram(name, turn, cwd, signal),
          model: { ...sessionModel(turn, model), modes: [] },
          signal,
          log,
        });
      } catch (error) {
        if (signal.aborted) return undefined;

        throw error;
      }

      const end = closeOnce(session);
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
          close: end,
        });
        const text = writer.takeText().trim();

        await writer.finish();

        return outcome === "stopped" ? undefined : text;
      } finally {
        await end();
      }
    });

    if (summary === undefined) return;
    requireSummary(summary, harness);
    await turn.compact(summary);
    const key = `${harness.id}/${turn.chat.id}`;

    if (warmPool.peek(key)?.isBusy() !== true) await warmPool.evict(key);
    await writeCheckpoint(turn, harness.id, undefined);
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
        : runCompactionTurn(turn, harness, model, cwd, signal));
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

  const notify = (): void => {
    for (const listener of watchers) listener();
  };

  const notifyIfChanged = (previousListingJson: string): void => {
    if (JSON.stringify(buildListing(results)) !== previousListingJson) notify();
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
    notify,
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

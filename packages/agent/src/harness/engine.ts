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
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { RpcError, UndeliveredError } from "../agents/rpc-process.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
import type { Link } from "../link.ts";
import type { Kind, Listed, Listing, ProviderEngine } from "../providers/provider.ts";
import { errorMessage } from "../read.ts";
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
  awaitPromptOrStop,
  buildCheckpoint,
  closeOnce,
  configureOrStop,
  continueRun,
  createWarmPool,
  findTrust,
  planResume,
  readCheckpoint,
  recordTurn,
  saveCheckpoint,
  settleSteering,
  treeTag,
  underHold,
  writeCheckpoint,
} from "./session.ts";
import type { CheckpointTurn, WarmEntry } from "./session.ts";
import { backgroundRecords } from "./background-records.ts";
import { createProbeCache } from "./probe-cache.ts";
import { subagentChats } from "./subagent-chats.ts";
import { runCompaction } from "./summary.ts";
import { createAgentUpdates } from "./updates.ts";
import type { AgentUpdatesOptions } from "./updates.ts";

/** Installed agents, process environment and session lifetime settings. */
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

/** A harness model with the modes chosen for this turn. */
export interface ChosenModel {
  readonly offered: ModelsModel;
  readonly modes: SessionModel["modes"];
}

/** A session and the point in the chat it can resume from. */
export interface Opened extends WarmEntry {
  readonly session: HarnessSession;
  readonly end: () => Promise<void>;
  readonly tools: AgentTools | undefined;
  readonly tree: string;
  readonly trust: FolderTrust | undefined;
  readonly turns: readonly CheckpointTurn[];
  readonly handoffFolder: string;
  readonly ownRuns: readonly IdRun[];
  readonly model: ChosenModel;
}

interface Delivery {
  prompt: "waiting" | "sent" | "refused" | "follow_up_refused";
  steering: "none" | "idle" | "sent" | "uncertain";
  answered: boolean;
  cleared: boolean;
}

type Conversation =
  | { kind: "retry"; opened: Opened; taken: boolean; next: Turn }
  | { kind: "finished"; opened: Opened; taken: boolean; kept: boolean; failure?: Error };

/** Runs installed agents and manages updates between sessions. */
export interface HarnessEngine extends ProviderEngine {
  /** Whether agents are updated without being asked, a day after a release and while none is used. */
  updateAutomatically(on: boolean): void;
}

/** Runs turns through external agents and reuses their idle sessions. */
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
  const probeCache = createProbeCache({ env, log, signal: shutdown.signal });
  const updates = createAgentUpdates({
    agents: harnesses,
    env,
    link,
    signal: shutdown.signal,
    log,
    working: (id) => warmPool.busy(id === undefined ? "" : `${id}/`),
    release: (id) => warmPool.evictByPrefix(`${id}/`),
    replaced: (id) => lookAgain(requireHarness(id), shutdown.signal),
    changed: probeCache.notify,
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

  function list(): Listing {
    const providers: Listed[] = [];
    const problems: ModelsProblem[] = [];
    for (const harness of harnesses) {
      const { id, name, signInMethods } = harness;
      const result = probeCache.get(id);
      if (!result || result.kind === "unavailable") continue;
      if (result.kind === "problem") {
        problems.push({ provider: id, message: result.unavailableReason });
        continue;
      }
      const ready = result.kind === "ready";
      const methods = ready
        ? signInMethods
        : harness.signIn && (signInMethods ?? [{ method: "agent", name: `Sign in with ${name}` }]);
      providers.push({
        id,
        name,
        configured: ready,
        sign_in: methods?.slice() ?? [],
        accounts: result.accounts ?? [],
        limits: ready ? result.limits : undefined,
        models: ready ? result.models.slice() : [],
        ...updates.status(id),
      });
    }
    return { providers, problems };
  }

  const listLimits = (harness: Harness, limits: ModelsLimits): void => {
    const found = probeCache.get(harness.id);

    if (found?.kind === "ready") {
      probeCache.set(harness.id, { ...found, limits });
    }
  };

  const refreshLimits = async (harness: Harness, signal: AbortSignal): Promise<void> => {
    const found = probeCache.get(harness.id);

    if (found?.kind !== "ready") return;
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

    if (found?.kind !== "ready") {
      found = await probeCache.probe(harness, signal);
    }
    if (found.kind === "ready") return found.models;
    if (found.kind === "signed_out" || found.kind === "plan_required") {
      throw new RunFailure("auth", found.unavailableReason);
    }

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
    const converse = async (
      opened: Opened,
      source: "warm" | "fresh",
      asked: Turn,
    ): Promise<Conversation> => {
      const { session, tools } = opened;
      const warm = source === "warm";
      const joins = following && asked === turn;
      // WARNING: what the chat gained since the agent last looked is news to it until its next prompt. A turn it began by itself mustn't mark that as seen, nor take up messages the owner sends meanwhile.
      const behind = joins && turn.history.at(-1)?.id !== opened.lastEntry;
      let written = asked.history.findLast((entry) => entry.message.role !== "user")?.id;
      const delivery: Delivery = {
        prompt: "waiting",
        steering: "none",
        answered: false,
        cleared: false,
      };
      const gained: ChatsEntry[] = [];
      const wrote = (entry: ChatsEntry): ChatsEntry => {
        delivery.answered = true;
        gained.push(entry);
        if (delivery.steering === "none") written = entry.id;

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
      const { ask, askQuestions, retrying, progress, reportJob } = turn;
      const sink: TurnSink = { writer, ask, askQuestions, retrying, progress, reportJob };
      const images = model.offered.images === true;

      async function work() {
        if (warm && !joins) await configureOrStop(opened, sessionModel(turn, model), signal);
        let input: AgentPrompt | undefined;
        if (joins) delivery.prompt = "sent";
        else {
          if (signal.aborted) return;
          input = {
            ...(await readStart(asked, asked === turn ? waiting : [], images)),
            context: handOff(asked, opened.lastEntry, opened.handoffFolder),
          };
        }
        for (;;) {
          if (input && signal.aborted) return;
          const stop = new AbortController();
          const steering = forward(stop.signal).catch(toError);
          let error: Error | undefined;
          try {
            await awaitPromptOrStop({
              promptPromise: input ? send(input) : (session.follow?.(sink) ?? Promise.resolve()),
              stopSignal: signal,
              graceMs: STOP_GRACE_MS,
              interrupt: () => session.interrupt(),
              close: opened.end,
            });
          } finally {
            stop.abort();
            error = await settleSteering(steering, signal);
          }
          if (signal.aborted || behind) return;
          if (error) throw error;
          await take();
          if (!owed.length) return;
          input = await buildAgentPrompt(owed, turn, { images });
        }
      }

      async function take() {
        await writer.flush();
        for (const entry of await turn.take()) {
          gained.push(entry);
          if (entry.message.role === "user") owed.push(entry);
        }
      }

      async function forward(stopped: AbortSignal): Promise<undefined> {
        if (behind) return;
        do {
          try {
            await turn.waitSteers(stopped);
            await take();
          } catch {
            return;
          }
          if (stopped.aborted || !owed.length) continue;
          const input = await buildAgentPrompt(owed, turn, { images });
          delivery.steering = "sent";
          try {
            await given.give(owed.at(-1)?.id);
            if (await session.steer(input)) {
              owed.length = 0;
              continue;
            }
          } catch (error) {
            if (!(error instanceof RpcError || error instanceof UndeliveredError)) {
              delivery.steering = "uncertain";
              return;
            }
          }
          delivery.steering = "idle";
          await given.takeBack();
          return;
        } while (!stopped.aborted);
      }

      async function send(input: AgentPrompt) {
        const previous = delivery.prompt;
        const giving = previous === "sent" ? owed.splice(0) : [];
        const uncertain = delivery.steering === "uncertain";
        if (delivery.steering !== "none") delivery.steering = "idle";
        try {
          if (session.hasExited) throw new UndeliveredError(`${harness.name} has exited.`);
          const last =
            giving.at(-1) ??
            (asked === turn ? waiting.at(-1) : undefined) ??
            asked.history.findLast((entry) => entry.message.role === "user");
          await given.give(last?.id);
          if (!delivery.cleared && session.id !== undefined && opened.lastEntry !== undefined) {
            try {
              await saveCheckpoint(
                turn,
                harness.id,
                buildCheckpoint({ ...opened, lastEntry: undefined }),
              );
              delivery.cleared = true;
            } catch (error) {
              throw new UndeliveredError(
                `${harness.name}'s checkpoint couldn't be saved: ${errorMessage(error)}`,
              );
            }
          }
          // WARNING: An interrupt can overtake both writes. The agent would still answer a prompt sent after it.
          signal.throwIfAborted();
          delivery.prompt = "sent";
          if (session.title) nameChat(claimed, session.title);
          await session.prompt(input, sink);
        } catch (error) {
          // WARNING: A failure after a steer can be that message's. Retry only provably undelivered prompts.
          if (error instanceof UndeliveredError && !uncertain) await restore(previous, giving);
          throw error;
        }
      }

      async function restore(previous: Delivery["prompt"], giving: ChatsEntry[]) {
        if (delivery.steering === "sent" || delivery.steering === "uncertain") return;
        delivery.prompt = previous === "sent" ? "follow_up_refused" : "refused";
        owed.unshift(...giving);
        await given.takeBack();
      }

      let failure: Error | undefined;
      try {
        await (tools ? tools.withTurn({ turn, writer }, work) : work());
      } catch (error) {
        failure = toError(error);
      }
      const { prompt, answered, cleared } = delivery;
      const prompted = prompt === "sent" || prompt === "follow_up_refused";
      if (cleared && !prompted) {
        await writeCheckpoint(turn, harness.id, buildCheckpoint(opened));
      }
      const taken = prompted && !(failure instanceof RunFailure && failure.failure === "auth");
      if (!taken && !answered) await given.takeBack();
      try {
        await writer.finish();
      } catch (error) {
        if (!signal.aborted) {
          return {
            kind: "finished",
            opened,
            taken,
            kept: false,
            failure: failure ?? toError(error),
          };
        }
      }

      const stopped = signal.aborted;
      const kept = taken
        ? stopped
          ? session.busy === true && !session.hasExited
          : failure === undefined || !session.hasExited
        : warm && !prompted;

      if (stopped && kept) await turn.keepProcesses().catch(() => undefined);
      const finished = { kind: "finished", failure, taken, kept } as const;
      if (!taken) {
        const gone =
          failure && !stopped && !prompted && (prompt === "refused" || session.hasExited);
        if (warm && !joins && gone) return { kind: "retry", opened, taken, next: turn };
        return { ...finished, opened };
      }
      if (prompt === "follow_up_refused" && !stopped) {
        const history = [...asked.history, ...(asked === turn ? waiting : []), ...gained];
        const told = history
          .filter((entry) => !owed.includes(entry))
          .sort((a, b) => a.number - b.number);
        const last = told.at(-1);
        const input = owed.at(-1)?.id;
        if (input && last && last.message.role !== "user") {
          const next = { ...turn, cutOff: false, input, history: [...told, ...owed.splice(0)] };
          const turns = recordTurn(opened.turns, last.id, session.id, session.at);
          return {
            kind: "retry",
            opened: { ...opened, model, lastEntry: last.id, turns },
            taken,
            next,
          };
        }
      }
      if (behind) {
        const ownRuns = [...opened.ownRuns, turn.run];
        return { ...finished, opened: { ...opened, model, ownRuns } };
      }
      const ownRuns = [turn.run];
      let { turns } = opened;
      let lastEntry: IdEntry | undefined = turn.lastEntry();
      if (!stopped && !failure) {
        turns = recordTurn(turns, lastEntry, session.id, session.at);
      } else if (session.at !== undefined || turns.length) {
        lastEntry = undefined;
      } else if (stopped) {
        // WARNING: A stopped agent may not have seen the latest messages, and the server may take them back.
        lastEntry = written;
      }
      return { ...finished, opened: { ...opened, model, lastEntry, ownRuns, turns } };
    };
    const ran = await underHold(turn, tree, async () => {
      await dropOnceTrustChanged(turn, harness);
      const warm = following
        ? warmPool.peek(key) === woke
          ? warmPool.take(key)
          : undefined
        : await warmPool.takeIfValid(key, turn, cwd);

      if (warm === undefined && following) return undefined;
      let went = warm && (await converse(warm, "warm", turn));

      while (went?.kind !== "finished") {
        const asked: Turn = went?.next ?? turn;

        if (went !== undefined) {
          log(`${harness.name} had exited before it took a message, so another session gets it.`);
          await went.opened.close();
          if (went.taken) await writeCheckpoint(turn, harness.id, buildCheckpoint(went.opened));
        }
        const opened = await openSession(asked, harness, model, cwd, tree, signal);

        if (opened === undefined) return undefined;
        went = await converse(opened, "fresh", asked);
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
      if (!turn.compaction) return await runConversationTurn(turn, harness, model, cwd, signal);
      await runCompaction({
        turn,
        harness,
        model,
        cwd,
        signal,
        env,
        log,
        warmPool,
        selected: sessionModel(turn, model),
        stopGraceMs: STOP_GRACE_MS,
        find: (name) => findProgram(name, turn, cwd, signal),
        dropOnceTrustChanged: () => dropOnceTrustChanged(turn, harness),
        openSession: (tree) => openSession(turn, harness, model, cwd, tree, signal),
        park: (session) => park(harness, turn.chat.id, session),
      });
    } catch (error) {
      if (error instanceof RunFailure && error.failure === "auth" && harness.signIn !== undefined) {
        probeCache.set(harness.id, {
          unavailableReason: error.message,
          kind: "signed_out",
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

    return probeCache.probe(harness, signal, "next");
  };

  return {
    kind,
    name: kind,
    owns: (id) => harnesses.some((harness) => harness.id === id),
    list,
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
        if ((await lookAgain(harness, request.signal)).kind === "ready") return;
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

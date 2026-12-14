import { randomUUID } from "node:crypto";
import os from "node:os";
import type { ModelsModel, ModelsProblem } from "@nyte-ai/sdk/server";
import {
  awaitPromptOrStop,
  buildCompactionPrompt,
  createProbeCache,
  createWarmPool,
  runTurnWithSteering,
} from "../agents/external.ts";
import type { TurnOutcome, WarmEntry } from "../agents/external.ts";
import { agentEnv } from "../agents/find.ts";
import { buildAgentPrompt } from "../agents/prompt.ts";
import {
  canResumeCheckpoint,
  formatReplayPreamble,
  readCheckpoint,
  treeTag,
  underHold,
  writeCheckpoint,
} from "../agents/session.ts";
import { selectThinkingLevel } from "../agents/thinking.ts";
import { serveTools } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
import type { Listed, ProviderEngine } from "../providers/provider.ts";
import { errorMessage } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { userEntriesForTurn } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import type { Harness, HarnessDetectionResult, HarnessSession, TurnSink } from "./harness.ts";

export interface HarnessEngineOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly harnesses?: readonly Harness[];
  readonly idleMs?: number;
  readonly stopGraceMs?: number;
}

const IDLE_MS = 10 * 60 * 1000;

const STOP_GRACE_MS = 5000;

interface WarmSession extends WarmEntry {
  readonly session: HarnessSession;
  readonly tools: AgentTools | undefined;
  readonly processTreeTag: string;
}

export function harnessEngine(options: HarnessEngineOptions = {}): ProviderEngine {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const harnesses = options.harnesses ?? [claudeCode(), codex()];
  const idleMs = options.idleMs ?? IDLE_MS;
  const graceMs = options.stopGraceMs ?? STOP_GRACE_MS;
  const home = env["HOME"] ?? os.homedir();
  const warmPool = createWarmPool<WarmSession>(idleMs);

  const probeCache = createProbeCache<Harness, HarnessDetectionResult>({
    async probeItem(harness, signal) {
      const result = await harness
        .detect({ env, signal })
        .catch((error: unknown): HarnessDetectionResult => ({
          unavailableReason: `${harness.name} couldn't be started: ${errorMessage(error)}`,
        }));

      if (!signal.aborted && "unavailableReason" in result) {
        log(`${harness.name} isn't listed: ${result.unavailableReason}`);
      }

      return result;
    },

    buildListing(results) {
      const providers: Listed[] = [];
      const problems: ModelsProblem[] = [];

      for (const harness of harnesses) {
        const result = results.get(harness.id);

        if (result === undefined) continue;
        if ("models" in result) {
          providers.push({
            id: harness.id,
            name: harness.name,
            configured: true,
            sign_in: [],
            accounts: [],
            models: result.models.map((model) => ({ ...model, steer: true })),
          });
        } else if (result.reportAsProblem === true) {
          problems.push({ provider: harness.id, message: result.unavailableReason });
        }
      }

      return { providers, problems };
    },
  });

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

  const runConversationTurn = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const sessionKey = `${harness.id}/${turn.chat.id}`;
    const warmSession = await warmPool.takeIfValid(sessionKey, turn, cwd);
    const checkpoint =
      warmSession === undefined ? await readCheckpoint(turn, harness.id, signal) : undefined;
    const resumeSessionId = canResumeCheckpoint(checkpoint, turn, cwd)
      ? checkpoint.session
      : undefined;
    const processTreeTag =
      warmSession?.processTreeTag ?? treeTag(`${harness.id}-${randomUUID()}`, env);
    const thinking = selectThinkingLevel(turn.thinking, model.thinking, "floor");

    await underHold(turn, signal, processTreeTag, async (stopSignal) => {
      let tools = warmSession?.tools;
      let session = warmSession?.session;
      let isFreshSession = warmSession === undefined && resumeSessionId === undefined;

      if (session === undefined) {
        tools = await turn
          .tools()
          .then(serveTools)
          .catch((error: unknown) => {
            log(
              `Nyte's tools couldn't be served to the agent, which goes on without them: ${errorMessage(error)}`,
            );

            return undefined;
          });

        const openWith = (
          resumeId: string | undefined,
          sessionTools: AgentTools | undefined,
        ): Promise<HarnessSession> =>
          harness.open({
            cwd,
            env: agentEnv(env, { NYTE_TREE: processTreeTag }),
            resume: resumeId,
            model: model.id,
            thinking,
            tools: sessionTools,
            signal: stopSignal,
            log,
          });

        const openFresh = async (): Promise<HarnessSession> => {
          try {
            return await openWith(undefined, tools);
          } catch (error) {
            if (tools === undefined || stopSignal.aborted || error instanceof RunFailure) {
              throw error;
            }
            log(
              `${harness.name} didn't start with Nyte's tools, so it goes on without them: ${errorMessage(error)}`,
            );
            await tools.close().catch(() => undefined);
            tools = undefined;

            return openWith(undefined, undefined);
          }
        };

        try {
          if (resumeSessionId === undefined) {
            session = await openFresh();
          } else {
            session = await openWith(resumeSessionId, tools).catch(async (error: unknown) => {
              if (stopSignal.aborted || error instanceof RunFailure) throw error;
              log(
                `${harness.name} couldn't resume ${resumeSessionId}, so a fresh session starts: ${errorMessage(error)}`,
              );
              isFreshSession = true;

              return openFresh();
            });
          }
        } catch (error) {
          await tools?.close().catch(() => undefined);
          if (stopSignal.aborted) {
            await writeCheckpoint(turn, harness.id, undefined);

            return;
          }

          throw error;
        }
      }

      const writer = agentWriter(turn, { tools });
      const sink: TurnSink = {
        writer,
        ask: (text, actions) => turn.ask(text, actions),
        retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
      };
      const supportsImages = model.images !== false;
      const runWithTools = <Result>(work: () => Promise<Result>): Promise<Result> =>
        tools === undefined ? work() : tools.withTurn(turn, work);
      let outcome: TurnOutcome | undefined;
      let failure: Error | undefined;

      try {
        outcome = await runWithTools(async () => {
          if (warmSession !== undefined) await session.configure(model.id, thinking);
          const firstPrompt = await buildAgentPrompt(userEntriesForTurn(turn), turn, {
            images: supportsImages,
          });
          const replayPreamble = isFreshSession ? formatReplayPreamble(turn) : undefined;
          const initialPrompt =
            replayPreamble === undefined
              ? firstPrompt
              : { ...firstPrompt, text: `${replayPreamble}\n\n${firstPrompt.text}` };

          return runTurnWithSteering({
            turn,
            stopSignal,
            graceMs,
            supportsImages,
            initialPrompt,
            session: {
              prompt: (input) => session.prompt(input, sink),
              steer: (input) => session.steer(input),
              interrupt: () => session.interrupt(),
              close: () => session.close(),
            },
          });
        });
      } catch (error) {
        failure = toError(error);
      }

      try {
        await writer.finish();
      } catch (error) {
        failure ??= toError(error);
      }

      if (outcome === "completed" && failure === undefined && !session.hasExited) {
        const lastEntry = turn.lastEntry();
        const sessionId = session.id;

        warmPool.park(sessionKey, {
          session,
          tools,
          processTreeTag,
          cwd,
          lastEntry,
          hasExited: () => session.hasExited,
          close: () => closeSession(session, tools),
        });
        if (sessionId !== undefined) {
          await writeCheckpoint(turn, harness.id, { session: sessionId, cwd, lastEntry });
        }

        return;
      }

      await closeSession(session, tools);
      await writeCheckpoint(turn, harness.id, undefined);
      if (failure !== undefined) throw failure;
    });
  };

  const runCompactionTurn = async (
    turn: Turn,
    harness: Harness,
    model: ModelsModel,
    cwd: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const promptText = buildCompactionPrompt(turn);
    const processTreeTag = treeTag(`${harness.id}-${randomUUID()}`, env);

    await underHold(turn, signal, processTreeTag, async (stopSignal) => {
      let session: HarnessSession;

      try {
        session = await harness.open({
          cwd,
          env: agentEnv(env, { NYTE_TREE: processTreeTag }),
          ephemeral: true,
          model: model.id,
          thinking: selectThinkingLevel(turn.thinking, model.thinking, "floor"),
          signal: stopSignal,
          log,
        });
      } catch (error) {
        if (stopSignal.aborted) return;

        throw error;
      }

      const writer = agentWriter(turn, { textOnly: true });
      const sink: TurnSink = {
        writer,
        ask: () => Promise.resolve({ dismiss: true }),
        retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
      };

      try {
        const outcome = await awaitPromptOrStop({
          promptPromise: session.prompt({ text: promptText, images: [] }, sink),
          stopSignal,
          graceMs,
          interrupt: () => session.interrupt(),
          close: () => session.close(),
        });
        const summary = writer.takeText().trim();

        await writer.finish();
        if (outcome === "stopped") return;
        if (summary === "") {
          throw new Error(
            `${harness.name} answered with an empty summary, so the chat wasn't compacted. Try again, or compact with another model.`,
          );
        }

        await turn.compact(summary);
      } finally {
        await session.close().catch(() => undefined);
      }

      await warmPool.evict(`${harness.id}/${turn.chat.id}`);
      await writeCheckpoint(turn, harness.id, undefined);
    });
  };

  return {
    kind: "harness",
    name: "harness",
    owns: (id) => harnesses.some((harness) => harness.id === id),
    list: () => probeCache.list(),
    watch: (changed) => probeCache.watch(changed),

    async refresh(signal) {
      await Promise.all(
        harnesses.map((harness) => probeCache.probe(harness, signal, { forceReprobe: true })),
      );
    },

    async run(turn, signal) {
      const requestedModel = turn.model;
      const harness = harnesses.find((offered) => offered.id === requestedModel?.provider);

      if (requestedModel === undefined || harness === undefined) {
        throw new Error(
          `The agent ${requestedModel?.provider ?? "of this chat"} isn't available on this computer. Choose another model.`,
        );
      }

      assertAllToolKinds(turn, harness.name);

      const model = (await findModels(harness, signal)).find(
        (offered) => offered.id === requestedModel.id,
      );

      if (model === undefined) {
        throw new Error(
          `${harness.name} doesn't offer the model ${requestedModel.id} any more. Choose another model, then send again.`,
        );
      }

      const cwd = turn.chat.folder ?? home;

      if (turn.compaction !== undefined) {
        await runCompactionTurn(turn, harness, model, cwd, signal);
      } else {
        await runConversationTurn(turn, harness, model, cwd, signal);
      }
    },

    async close() {
      probeCache.close();
      await warmPool.closeAll();
    },
  };
}

async function closeSession(session: HarnessSession, tools: AgentTools | undefined): Promise<void> {
  await session.close().catch(() => undefined);
  await tools?.close().catch(() => undefined);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}

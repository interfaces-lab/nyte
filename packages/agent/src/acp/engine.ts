import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatsWrite, IdEntry, ModelsProblem } from "@nyte-ai/sdk/server";
import {
  awaitPromptOrStop,
  buildCompactionPrompt,
  createProbeCache,
  createWarmPool,
  runTurnWithSteering,
} from "../agents/external.ts";
import type { SteeringSession, WarmEntry } from "../agents/external.ts";
import { agentEnv, findExecutable } from "../agents/find.ts";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { RpcError } from "../agents/rpc-process.ts";
import type { AgentCommand } from "../agents/rpc-process.ts";
import {
  canResumeCheckpoint,
  formatReplayPreamble,
  readCheckpoint,
  treeTag,
  underHold,
  writeCheckpoint,
} from "../agents/session.ts";
import { serveTools, TOOLS_SERVER_NAME } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import type { AgentWriter } from "../agents/writer.ts";
import { assertAllToolKinds } from "../providers/provider.ts";
import type { AccountRef, Listed, ProviderEngine, SignIn } from "../providers/provider.ts";
import { RunFailure } from "../run-failure.ts";
import { userEntriesForTurn } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { ACP_AGENTS } from "./agents.ts";
import type { AcpAgent, SteeringMode } from "./agents.ts";
import { authenticateWithAgent, formatAgentError } from "./auth.ts";
import { AUTH_REQUIRED, connectAcp, findDefaultAllowOptionId } from "./client.ts";
import type {
  AcpClient,
  AcpSession,
  PromptBlock,
  PromptResult,
  ToolCall,
  ToolContent,
} from "./client.ts";

const SETUP_TIMEOUT_MS = 60_000;
const WARM_IDLE_MS = 10 * 60_000;
const STOP_GRACE_MS = 5000;

export interface AcpEngineOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly agents?: readonly AcpAgent[];
  readonly warmMs?: number;
  readonly probeTimeoutMs?: number;
}

interface ProbeResult {
  readonly listed?: Listed;
  readonly problem?: string;
}

interface WarmSession extends WarmEntry {
  readonly client: AcpClient;
  readonly session: AcpSession;
  readonly steeringMode?: SteeringMode;
  readonly tools?: AgentTools;
  lastEntry: IdEntry;
}

interface ActiveToolCall {
  readonly name: string;
  readonly isNyteTool: boolean;
  content: readonly ToolContent[];
  rawOutput?: unknown;
  streamedOutput: string;
  isComplete: boolean;
}

interface ToolCallTracker {
  handleToolCall(call: ToolCall): void;
  hasActiveCalls(): boolean;
}

interface InactivityWatchdog {
  readonly failure: Error | undefined;
  start(): void;
  touch(): void;
  stop(): void;
}

export function acpEngine(options: AcpEngineOptions = {}): ProviderEngine {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const agents = options.agents ?? ACP_AGENTS;
  const warmMs = options.warmMs ?? WARM_IDLE_MS;
  const probeTimeoutMs = options.probeTimeoutMs ?? SETUP_TIMEOUT_MS;
  const warmPool = createWarmPool<WarmSession>(warmMs);

  const requireAgent = (providerId: string | undefined): AcpAgent => {
    const agent = agents.find((known) => known.id === providerId);

    if (agent === undefined) throw new Error(`The ACP engine has no agent ${providerId}.`);

    return agent;
  };

  const resolveExecutableOrThrow = (agent: AcpAgent): string => {
    const executable = findExecutable(agent.command, env);

    if (executable === undefined) throw new Error(formatNotInstalledMessage(agent));

    return executable;
  };

  const buildAgentCommand = (
    agent: AcpAgent,
    executable: string,
    cwd: string,
    tree?: string,
  ): AgentCommand => ({
    name: agent.name,
    command: executable,
    args: agent.args,
    cwd,
    env: agentEnv(env, tree === undefined ? agent.env : { ...agent.env, NYTE_TREE: tree }),
  });

  const connectClient = (
    agent: AcpAgent,
    cwd: string,
    connectOptions: {
      readonly executable?: string;
      readonly tree?: string;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
      readonly terminalAuth?: boolean;
    } = {},
  ): Promise<AcpClient> =>
    connectAcp({
      command: buildAgentCommand(
        agent,
        connectOptions.executable ?? resolveExecutableOrThrow(agent),
        cwd,
        connectOptions.tree,
      ),
      timeoutMs: connectOptions.timeoutMs ?? SETUP_TIMEOUT_MS,
      terminalAuth: connectOptions.terminalAuth,
      signal: connectOptions.signal,
    });

  const probeAgent = async (agent: AcpAgent, signal: AbortSignal): Promise<ProbeResult> => {
    const executable = findExecutable(agent.command, env);

    if (executable === undefined) {
      log(`${agent.name} isn't installed here: no ${agent.command} was found.`);

      return {};
    }

    const deadline = AbortSignal.any([signal, AbortSignal.timeout(probeTimeoutMs)]);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "nyte-acp-"));
    let client: AcpClient | undefined;

    try {
      client = await connectClient(agent, cwd, {
        executable,
        signal: deadline,
        timeoutMs: probeTimeoutMs,
      });
      const session = await client.createSession(cwd, [], { signal: deadline });

      try {
        const models = await session.discoverModels(
          {
            ...(client.capabilities.supportsImages ? { images: true } : {}),
            ...(agent.resolveSteeringMode?.(client.capabilities) === undefined
              ? {}
              : { steer: true }),
          },
          deadline,
        );

        if (deadline.aborted && !signal.aborted) {
          log(`${agent.name} took too long to list its models' thinking levels.`);
        }

        return {
          listed: {
            id: agent.id,
            name: agent.name,
            configured: true,
            sign_in: [],
            accounts: await client.readAccounts({ timeoutMs: SETUP_TIMEOUT_MS, signal }),
            models,
          },
        };
      } finally {
        await session.closeRemote();
      }
    } catch (error) {
      if (client !== undefined && requiresSignIn(error)) {
        const accounts = await client.readAccounts({ timeoutMs: SETUP_TIMEOUT_MS, signal });

        return { listed: buildSignedOutListing(agent, accounts) };
      }

      const problem =
        client === undefined
          ? `${agent.name} is installed, but \`${[agent.command, ...agent.args].join(" ")}\` doesn't start: ${formatAgentError(error)}`
          : `${agent.name} started, but its models couldn't be read: ${formatAgentError(error)}`;

      log(problem);

      return { problem };
    } finally {
      await client?.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  };

  const probeCache = createProbeCache<AcpAgent, ProbeResult>({
    probeItem: probeAgent,
    buildListing(results) {
      const providers: Listed[] = [];
      const problems: ModelsProblem[] = [];

      for (const agent of agents) {
        const seen = results.get(agent.id);

        if (seen?.listed !== undefined) providers.push(seen.listed);
        if (seen?.problem !== undefined) {
          problems.push({ provider: agent.id, message: seen.problem });
        }
      }

      return { providers, problems };
    },
  });

  const markSignedOutFailure = (agent: AcpAgent): RunFailure => {
    const current = probeCache.get(agent.id);

    if (current?.listed?.configured === true) {
      probeCache.set(agent.id, { listed: buildSignedOutListing(agent, current.listed.accounts) });
    }

    return new RunFailure(
      "auth",
      `${agent.name} isn't signed in. Choose Sign in with ${agent.name} in the models settings, then send again.`,
    );
  };

  const openSession = async (
    agent: AcpAgent,
    turn: Turn,
    cwd: string,
    tree: string,
    stopSignal: AbortSignal,
  ): Promise<{ readonly warm: WarmSession; readonly isFreshSession: boolean }> => {
    const client = await connectClient(agent, cwd, { tree, signal: stopSignal });
    let tools: AgentTools | undefined;

    try {
      tools = client.capabilities.supportsMcpHttp
        ? await serveTools(await turn.tools())
        : undefined;
      const mcpServers =
        tools === undefined
          ? []
          : [
              {
                type: "http" as const,
                name: TOOLS_SERVER_NAME,
                url: tools.url,
                headers: [{ name: "Authorization", value: `Bearer ${tools.token}` }],
              },
            ];
      const checkpoint = await readCheckpoint(turn, agent.id, stopSignal);
      const callOptions = setupCallOptions(stopSignal);
      const steeringMode = agent.resolveSteeringMode?.(client.capabilities);
      const makeWarmSession = (session: AcpSession, lastEntry: IdEntry): WarmSession => ({
        client,
        session,
        cwd,
        steeringMode,
        tools,
        lastEntry,
        close: async () => {
          await Promise.allSettled([client.close(), tools?.close()]);
        },
        hasExited: () => client.hasExited,
      });

      if (
        canResumeCheckpoint(checkpoint, turn, cwd) &&
        (client.capabilities.supportsResume || client.capabilities.supportsLoad)
      ) {
        try {
          const session = await client.resumeOrLoadSession(
            checkpoint.session,
            cwd,
            mcpServers,
            callOptions,
          );

          return {
            warm: makeWarmSession(session, checkpoint.lastEntry ?? turn.lastEntry()),
            isFreshSession: false,
          };
        } catch (error) {
          if (stopSignal.aborted || requiresSignIn(error)) throw error;
          log(
            `${agent.name} couldn't resume ${checkpoint.session}, so a new session replays the chat: ${formatAgentError(error)}`,
          );
        }
      }

      const session = await client.createSession(cwd, mcpServers, callOptions);

      return { warm: makeWarmSession(session, turn.lastEntry()), isFreshSession: true };
    } catch (error) {
      await Promise.allSettled([client.close(), tools?.close()]);
      throw error;
    }
  };

  const runConversationTurn = async (
    agent: AcpAgent,
    turn: Turn,
    tree: string,
    stopSignal: AbortSignal,
  ): Promise<void> => {
    const warmKey = `${agent.id}/${turn.chat.id}`;
    const cwd = turn.chat.folder ?? os.homedir();
    let warm = await warmPool.takeIfValid(warmKey, turn, cwd);
    let isFreshSession = false;

    if (warm === undefined) {
      try {
        ({ warm, isFreshSession } = await openSession(agent, turn, cwd, tree, stopSignal));
      } catch (error) {
        if (stopSignal.aborted) return;
        if (requiresSignIn(error)) throw markSignedOutFailure(agent);
        throw error;
      }
    }

    const activeWarm = warm;
    const executeTurn = async (): Promise<void> => {
      const writer = agentWriter(turn, { tools: activeWarm.tools });
      const toolTracker = createToolCallTracker(agent, writer, activeWarm.tools?.names);
      const watchdog = createInactivityWatchdog(
        agent,
        () => toolTracker.hasActiveCalls(),
        () => void activeWarm.client.close(),
      );
      const promptResults: PromptResult[] = [];
      const costBefore = isFreshSession ? 0 : activeWarm.session.cost;
      let wasPrompted = false;
      let lastPlanText = "";

      const handlePromptResult = (result: PromptResult): void => {
        promptResults.push(result);
        if (result.usage !== undefined) writer.usage(result.usage);
      };

      const unsubscribe = activeWarm.session.subscribe({
        update(update) {
          watchdog.touch();
          if (update.type === "text") writer.text(update.text);
          else if (update.type === "thinking") writer.thinking(update.text);
          else if (update.type === "tool") toolTracker.handleToolCall(update.call);
          else if (update.type === "plan") {
            const planText = formatPlanText(update.entries);

            if (planText !== lastPlanText) writer.thinking(planText);
            lastPlanText = planText;
          }
        },
        async permission(request) {
          watchdog.touch();
          if (agent.shouldPromptUser?.(request) !== true) {
            return findDefaultAllowOptionId(request.options);
          }
          const answer = await turn.ask(
            request.title ?? "Choose an option.",
            request.options.map((option) => ({ id: option.optionId, label: option.name })),
          );

          return request.options.some((option) => option.optionId === answer.action)
            ? answer.action
            : undefined;
        },
      });

      const steeringSession: SteeringSession = {
        prompt: async (input) => {
          wasPrompted = true;
          watchdog.start();

          try {
            await activeWarm.session.prompt(toPromptBlocks(input), handlePromptResult);
          } finally {
            watchdog.stop();
          }
        },
        steer: async (input) => {
          const blocks = toPromptBlocks(input);

          if (activeWarm.steeringMode === "concurrent_prompt") {
            watchdog.touch();

            return activeWarm.session.steerConcurrentPrompt(blocks);
          }
          if (activeWarm.steeringMode === "steering_rpc") {
            watchdog.touch();

            return activeWarm.session.sendSteeringExtension(blocks);
          }

          return false;
        },
        interrupt: () => activeWarm.session.cancel(),
        close: () => activeWarm.client.close(),
      };

      const abandonTurn = async (): Promise<void> => {
        await writer.finish().catch(() => undefined);
        if (wasPrompted) await writeCheckpoint(turn, agent.id, undefined);
        await activeWarm.close();
      };

      try {
        const callOptions = setupCallOptions(stopSignal);
        const modelSelected = await activeWarm.session.selectModel(
          turn.model?.id ?? "",
          callOptions,
        );

        if (!modelSelected) {
          throw new Error(
            `${agent.name} no longer offers the model ${turn.model?.id}. Choose another model, then send again.`,
          );
        }
        await activeWarm.session.applyThinking(turn.thinking, callOptions);

        const userPrompt = await buildAgentPrompt(userEntriesForTurn(turn), turn, {
          images: activeWarm.client.capabilities.supportsImages,
        });
        const replayPreamble = isFreshSession ? formatReplayPreamble(turn) : undefined;
        const initialPrompt =
          replayPreamble === undefined
            ? userPrompt
            : { ...userPrompt, text: `${replayPreamble}\n\n${userPrompt.text}` };

        stopSignal.throwIfAborted();

        const outcome = await runTurnWithSteering({
          turn,
          stopSignal,
          graceMs: STOP_GRACE_MS,
          supportsImages: activeWarm.client.capabilities.supportsImages,
          initialPrompt,
          session: steeringSession,
        });

        if (outcome === "stopped" || stopSignal.aborted) {
          await abandonTurn();

          return;
        }

        const costAfter = activeWarm.session.cost;

        if (costBefore !== undefined && costAfter !== undefined && costAfter >= costBefore) {
          writer.usage({ cost: costAfter - costBefore });
        }

        await writer.finish();
        const lastEntry = turn.lastEntry();

        activeWarm.lastEntry = lastEntry;
        await writeCheckpoint(turn, agent.id, {
          session: activeWarm.session.id,
          cwd,
          lastEntry,
        });
        warmPool.park(warmKey, activeWarm);

        const earlyStopError = checkEarlyStopReason(agent, promptResults);

        if (earlyStopError !== undefined) throw earlyStopError;
      } catch (error) {
        await abandonTurn();
        if (stopSignal.aborted) return;

        const resolvedError = watchdog.failure ?? error;

        if (requiresSignIn(resolvedError)) throw markSignedOutFailure(agent);
        throw resolvedError instanceof Error
          ? resolvedError
          : new Error(`${agent.name} failed the turn.`, { cause: resolvedError });
      } finally {
        watchdog.stop();
        unsubscribe();
      }
    };

    await (activeWarm.tools === undefined
      ? executeTurn()
      : activeWarm.tools.withTurn(turn, executeTurn));
  };

  const runCompactionTurn = async (
    agent: AcpAgent,
    turn: Turn,
    tree: string,
    stopSignal: AbortSignal,
  ): Promise<void> => {
    const summaryPrompt = buildCompactionPrompt(turn);
    const cwd = turn.chat.folder ?? os.homedir();
    const client = await connectClient(agent, cwd, { tree, signal: stopSignal });
    let session: AcpSession | undefined;

    try {
      session = await client
        .createSession(cwd, [], setupCallOptions(stopSignal))
        .catch((error: unknown) => {
          throw requiresSignIn(error) ? markSignedOutFailure(agent) : error;
        });

      await session.selectModel(turn.model?.id ?? "", setupCallOptions(stopSignal));
      const writer = agentWriter(turn, { textOnly: true });
      const unsubscribe = session.subscribe({
        update(update) {
          if (update.type === "text") writer.text(update.text);
          else if (update.type === "thinking") writer.thinking(update.text);
        },
        permission: async (request) => findDefaultAllowOptionId(request.options),
      });

      stopSignal.throwIfAborted();
      const activeSession = session;

      let outcome: "completed" | "stopped";

      try {
        outcome = await awaitPromptOrStop({
          promptPromise: activeSession
            .prompt([{ type: "text", text: summaryPrompt }])
            .then(() => undefined),
          stopSignal,
          graceMs: STOP_GRACE_MS,
          interrupt: () => activeSession.cancel(),
          close: () => client.close(),
        });
      } finally {
        unsubscribe();
      }

      if (outcome === "stopped" || stopSignal.aborted) {
        await writer.finish().catch(() => undefined);

        return;
      }

      const summary = writer.takeText().trim();

      await writer.finish();
      if (summary === "") {
        throw new Error(
          `${agent.name} answered with no summary, so the chat wasn't compacted. Try again.`,
        );
      }

      await turn.compact(summary);
      await writeCheckpoint(turn, agent.id, undefined);
      await warmPool.evict(`${agent.id}/${turn.chat.id}`);
    } catch (error) {
      if (stopSignal.aborted) return;
      throw error;
    } finally {
      await session?.closeRemote();
      await client.close();
    }
  };

  return {
    kind: "acp",
    name: "acp",
    owns: (id) => agents.some((agent) => agent.id === id),
    list: () => probeCache.list(),
    watch: (changed) => probeCache.watch(changed),

    async refresh(signal) {
      await Promise.all(agents.map((agent) => probeCache.probe(agent, signal)));
    },

    async signIn(request: SignIn) {
      const agent = requireAgent(request.provider);
      const command = buildAgentCommand(agent, resolveExecutableOrThrow(agent), os.homedir());
      const client = await connectAcp({
        command,
        timeoutMs: SETUP_TIMEOUT_MS,
        terminalAuth: true,
        signal: request.signal,
      });

      try {
        await authenticateWithAgent(agent, client, command, request);
      } finally {
        await client.close();
      }

      await warmPool.evictByPrefix(`${agent.id}/`);
      await probeCache.probe(agent, request.signal, { forceReprobe: true });

      if (probeCache.get(agent.id)?.listed?.configured !== true) {
        throw new Error(
          `${agent.name} took the sign-in, but a new ${agent.name} process still asks for one: that way of signing in lasts only as long as one process. Choose another way to sign in.`,
        );
      }
    },

    async removeAccount(account: AccountRef, signal: AbortSignal) {
      const agent = requireAgent(account.provider);
      const client = await connectClient(agent, os.homedir(), { signal });

      try {
        if (!client.capabilities.supportsLogout) {
          throw new Error(
            `${agent.name} can't sign out through Nyte. Sign out inside ${agent.name} itself, then refresh the models.`,
          );
        }
        await client.logout({ signal, timeoutMs: SETUP_TIMEOUT_MS });
      } finally {
        await client.close();
      }

      await warmPool.evictByPrefix(`${agent.id}/`);
      await probeCache.probe(agent, signal, { forceReprobe: true });
    },

    async run(turn, claimSignal) {
      const agent = requireAgent(turn.model?.provider);

      assertAllToolKinds(turn, agent.name);
      const listed = probeCache.get(agent.id)?.listed;

      if (listed === undefined) throw new Error(formatNotInstalledMessage(agent));
      if (!listed.configured) throw markSignedOutFailure(agent);

      const tree = treeTag(`${agent.id}-${turn.chat.id}`, env);

      await underHold(turn, claimSignal, tree, (stopSignal) =>
        turn.compaction === undefined
          ? runConversationTurn(agent, turn, tree, stopSignal)
          : runCompactionTurn(agent, turn, tree, stopSignal),
      );
    },

    async close() {
      probeCache.close();
      await warmPool.closeAll();
    },
  };
}

function createToolCallTracker(
  agent: AcpAgent,
  writer: AgentWriter,
  nyteToolNames: ReadonlySet<string> | undefined,
): ToolCallTracker {
  const activeCalls = new Map<string, ActiveToolCall>();

  return {
    handleToolCall(call) {
      let active = activeCalls.get(call.id);

      if (active === undefined) {
        const rawName = call.name ?? agent.extractToolName?.(call) ?? call.kind ?? "tool";
        const matchedNyteTool =
          nyteToolNames === undefined ? undefined : matchNyteToolName(rawName, nyteToolNames);

        active = {
          name: matchedNyteTool ?? rawName,
          isNyteTool: matchedNyteTool !== undefined,
          content: [],
          streamedOutput: "",
          isComplete: false,
        };
        activeCalls.set(call.id, active);
        writer.tool({ id: call.id, name: active.name, input: call.rawInput ?? {} });
      } else if (call.rawInput !== undefined) {
        writer.tool({ id: call.id, name: active.name, input: call.rawInput });
      }

      if (active.isComplete) return;
      if (call.content !== undefined) active.content = call.content;
      if (call.rawOutput !== undefined) active.rawOutput = call.rawOutput;

      const textOutput = active.content
        .flatMap((item) => (item.type === "text" ? [item.text] : []))
        .join("\n");

      if (textOutput.startsWith(active.streamedOutput) && textOutput !== active.streamedOutput) {
        writer.toolOutput(call.id, textOutput.slice(active.streamedOutput.length));
        active.streamedOutput = textOutput;
      }

      if (call.status !== "completed" && call.status !== "failed") return;
      active.isComplete = true;

      const edits: ChatsWrite[] = active.content.flatMap((item) =>
        item.type === "diff"
          ? [{ path: item.path, old_text: item.oldText, new_text: item.newText }]
          : [],
      );

      writer.toolResult(call.id, {
        text: formatToolResultText(textOutput, active.rawOutput, edits),
        outcome: call.status === "failed" ? "error" : "ok",
        edits,
        fromNyteTools: active.isNyteTool,
      });
    },

    hasActiveCalls: () => [...activeCalls.values()].some((call) => !call.isComplete),
  };
}

function createInactivityWatchdog(
  agent: AcpAgent,
  hasActiveTools: () => boolean,
  onTimeout: () => void,
): InactivityWatchdog {
  const timeoutMs = agent.idleTimeoutMs;
  let timer: NodeJS.Timeout | undefined;
  let active = false;
  let failure: Error | undefined;

  const arm = (): void => {
    if (timeoutMs === undefined || !active) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (hasActiveTools()) {
        arm();

        return;
      }
      const durationLabel =
        timeoutMs >= 60_000
          ? `${Math.round(timeoutMs / 60_000)} minutes`
          : `${Math.round(timeoutMs / 1000)} seconds`;

      failure = new Error(
        `${agent.name} sent nothing for ${durationLabel}, so the turn was ended. Send again to go on.`,
      );
      onTimeout();
    }, timeoutMs);
    timer.unref();
  };

  return {
    get failure() {
      return failure;
    },
    start() {
      active = true;
      arm();
    },
    touch() {
      arm();
    },
    stop() {
      active = false;
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

function setupCallOptions(signal: AbortSignal): {
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
} {
  return { signal, timeoutMs: SETUP_TIMEOUT_MS };
}

function buildSignedOutListing(agent: AcpAgent, accounts: Listed["accounts"] = []): Listed {
  return {
    id: agent.id,
    name: agent.name,
    configured: false,
    sign_in: [{ method: "agent", name: `Sign in with ${agent.name}` }],
    accounts,
    models: [],
  };
}

function formatNotInstalledMessage(agent: AcpAgent): string {
  return `${agent.name} isn't installed on this computer, or \`${[agent.command, ...agent.args].join(" ")}\` doesn't start. Install ${agent.name}, then refresh the models.`;
}

function requiresSignIn(error: unknown): boolean {
  return error instanceof RpcError && error.code === AUTH_REQUIRED;
}

function toPromptBlocks(prompt: AgentPrompt): PromptBlock[] {
  return [
    { type: "text", text: prompt.text },
    ...prompt.images.map((image): PromptBlock => ({
      type: "image",
      data: image.base64,
      mimeType: image.mime,
    })),
  ];
}

function formatPlanText(
  entries: readonly { readonly content: string; readonly status: string }[],
): string {
  const marks: Record<string, string> = { completed: "[x]", in_progress: "[~]" };

  return `Plan:\n${entries.map((entry) => `${marks[entry.status] ?? "[ ]"} ${entry.content}`).join("\n")}\n`;
}

function formatToolResultText(
  textOutput: string,
  rawOutput: unknown,
  edits: readonly ChatsWrite[],
): string {
  if (textOutput !== "") return textOutput;
  if (typeof rawOutput === "string") return rawOutput;
  if (edits.length > 0) return edits.map((edit) => `Edited ${edit.path}`).join("\n");
  if (rawOutput == null) return "";

  return JSON.stringify(rawOutput);
}

function matchNyteToolName(name: string, offered: ReadonlySet<string>): string | undefined {
  const bare = name.replace(/^mcp_+/u, "");

  if (!bare.startsWith(TOOLS_SERVER_NAME)) return undefined;
  const tool = bare.slice(TOOLS_SERVER_NAME.length).replace(/^[_.:/-]+/u, "");

  return offered.has(tool) ? tool : undefined;
}

function checkEarlyStopReason(
  agent: AcpAgent,
  results: readonly PromptResult[],
): Error | undefined {
  const stopReasons = new Set(results.map((result) => result.stopReason));

  if (stopReasons.has("refusal")) {
    return new RunFailure("provider", `${agent.name} refused to answer this.`);
  }
  if (stopReasons.has("max_tokens")) {
    return new Error(
      `${agent.name} stopped at its model's output limit before it finished. Send again to let it go on.`,
    );
  }
  if (stopReasons.has("max_turn_requests")) {
    return new Error(
      `${agent.name} stopped after the most model requests it makes in one turn. Send again to let it go on.`,
    );
  }

  return undefined;
}

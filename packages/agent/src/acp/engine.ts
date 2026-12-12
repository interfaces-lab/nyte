import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import type { ChatsEntry, ChatsPart, IdChat, IdEntry, StoreUsage } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import type { Engine } from "../manager.ts";
import { asked, continueTurn } from "../turn.ts";
import type { ContinuedTurn, ExternalHold, Turn } from "../turn.ts";
import { VERSION } from "../version.ts";
import {
  ANTIGRAVITY_PROVIDER_ID,
  extractAntigravityModels,
  requiresAntigravitySignIn,
} from "./antigravity-auth.ts";
import type { AntigravityAuthController } from "./antigravity-auth.ts";
import {
  buildAntigravityAcpArgs,
  buildAntigravityEnv,
  deriveSessionTreeTag,
  resolveGeminiHome,
} from "./antigravity-install.ts";
import {
  inspectAntigravityTurnOutcome,
  snapshotAntigravityStepIndex,
} from "./antigravity-outcome.ts";
import {
  antigravitySessionMeta,
  antigravitySteersWithPrompt,
  antigravityToolOutlivesPrompt,
  buildAntigravityPromptBlocks,
  buildAntigravitySystemPromptAppend,
  buildPermissionPrompt,
  handleAntigravityElicitation,
  makeAntigravityReadRepair,
  normalizeAntigravityToolUpdate,
  permissionResponseFromAction,
  toolOutcomeFromStatus,
  waitForAntigravityMcpReady,
} from "./antigravity-protocol.ts";
import type { NormalizedToolCall } from "./antigravity-protocol.ts";
import { createMcpBridge } from "./mcp-bridge.ts";
import type { McpBridge } from "./mcp-bridge.ts";
import {
  ACP_PROTOCOL_VERSION,
  ACP_STARTUP_TIMEOUT_MS,
  AcpClient,
  AcpRpcError,
  parseConfigOption,
  parseInitializeResult,
  parseSessionOpenResult,
  readNumber,
  readRecord,
  readString,
} from "./protocol.ts";
import type {
  AcpConfigOption,
  AcpContentBlock,
  AcpElicitationCreateRequest,
  AcpElicitationCreateResponse,
  AcpInitializeResult,
  AcpPermissionRequest,
  AcpPermissionResponse,
  AcpReadTextFileRequest,
  AcpSessionOpenResult,
  AcpSessionUpdateNotification,
} from "./protocol.ts";

import {
  addUsage,
  extractUsageFromPromptResult,
  formatReplayTranscript,
  historyContinuesFrom,
  makeTurnStreamState,
  readSessionCheckpoint,
  runPromptWithWatchdog,
  syncSessionConfig,
  writeSessionCheckpoint,
} from "./session-state.ts";
import type { TurnStreamState } from "./session-state.ts";

const IDLE_TTL_MS = 10 * 60 * 1000;
const OUTLIVING_IDLE_TTL_MS = 30 * 60 * 1000;
const INACTIVITY_LIMIT_MS = 15 * 60 * 1000;
const INACTIVITY_TICK_MS = 30_000;
const DETACHED_SETTLE_MS = 1500;
const CANCEL_GRACE_MS = 2000;

interface WarmSession {
  readonly chatId: IdChat;
  readonly cwd: string;
  readonly treeTag: string;
  readonly logFile: string;
  readonly client: AcpClient;
  readonly init: AcpInitializeResult;
  readonly mcpBridge: McpBridge;
  readonly readRepair: ReturnType<typeof makeAntigravityReadRepair>;
  sessionId: string;
  configOptions: readonly AcpConfigOption[];
  currentModelId?: string;
  currentThinking?: string;
  lastEntry?: IdEntry;
  active?: TurnStreamState;
  outlivingTools: Set<string>;
  idleTimer?: NodeJS.Timeout;
  detachedTimer?: NodeJS.Timeout;
  detachedRun?: Promise<void>;
  detachedTurn?: ContinuedTurn;
  closed: boolean;
}

export interface AntigravityEngineOptions {
  readonly auth: AntigravityAuthController;
  readonly link?: Link;
  readonly env?: NodeJS.ProcessEnv;
  readonly onRunEnd?: () => void;
  readonly log?: (line: string) => void;
  /** Override ACP command and args for tests (defaults to local `agy acp`). */
  readonly spawnOverride?: {
    readonly command: string;
    readonly args?: readonly string[];
  };
  /** Override inactivity limit (ms) for tests. */
  readonly inactivityLimitMs?: number;
  /** Override detached wake settle window (ms) for tests. */
  readonly detachedSettleMs?: number;
}

export interface AntigravityEngine extends Engine {
  closeAll(): Promise<void>;
}

export function antigravityEngine(options: AntigravityEngineOptions): AntigravityEngine {
  const baseEnv = options.env ?? process.env;
  const geminiHome = resolveGeminiHome(baseEnv);
  const log = options.log ?? ((line: string) => console.error(`[antigravity] ${line}`));
  const inactivityLimitMs = options.inactivityLimitMs ?? INACTIVITY_LIMIT_MS;
  const detachedSettleMs = options.detachedSettleMs ?? DETACHED_SETTLE_MS;
  const sessions = new Map<IdChat, WarmSession>();

  const readCheckpoint = (chatId: IdChat, signal?: AbortSignal) =>
    readSessionCheckpoint(options.link, chatId, signal);

  const writeCheckpoint = (
    chatId: IdChat,
    checkpoint: {
      readonly sessionId: string;
      readonly cwd: string;
      readonly lastEntry?: IdEntry;
      readonly broken?: boolean;
    },
  ) => writeSessionCheckpoint(options.link, chatId, checkpoint);

  const closeSession = async (chatId: IdChat): Promise<void> => {
    const session = sessions.get(chatId);
    if (session === undefined) return;
    sessions.delete(chatId);
    session.closed = true;
    if (session.idleTimer !== undefined) clearTimeout(session.idleTimer);
    if (session.detachedTimer !== undefined) clearTimeout(session.detachedTimer);
    if (session.detachedTurn !== undefined) {
      await session.detachedTurn.close().catch(() => undefined);
    }
    await session.client.close().catch(() => undefined);
    await session.mcpBridge.close().catch(() => undefined);
    await rm(session.logFile, { force: true }).catch(() => undefined);
  };

  const resetIdleTimer = (session: WarmSession): void => {
    if (session.idleTimer !== undefined) clearTimeout(session.idleTimer);
    const ttl = session.outlivingTools.size > 0 ? OUTLIVING_IDLE_TTL_MS : IDLE_TTL_MS;
    session.idleTimer = setTimeout(() => {
      if (session.active === undefined) {
        void closeSession(session.chatId);
      }
    }, ttl);
  };

  const enqueueWrite = (state: TurnStreamState, task: () => Promise<void>): void => {
    state.writeChain = state.writeChain
      .then(async () => {
        if (state.signal.aborted) return;
        await task();
      })
      .catch((error: unknown) => {
        if (!state.signal.aborted) {
          log(`transcript write failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
  };

  const flushBuffers = (
    state: TurnStreamState,
    extraParts: readonly ChatsPart[] = [],
    usage?: StoreUsage,
  ): void => {
    const parts: ChatsPart[] = [];
    if (state.thoughtBuf.length > 0) {
      parts.push({ type: "thinking", text: state.thoughtBuf });
      state.thoughtBuf = "";
      state.thoughtItemId = `thought_${randomUUID()}`;
    }
    if (state.textBuf.length > 0) {
      parts.push({ type: "text", text: state.textBuf });
      state.textBuf = "";
      state.textItemId = `text_${randomUUID()}`;
    }
    for (const part of extraParts) parts.push(part);

    if (parts.length === 0) return;
    enqueueWrite(state, async () => {
      await state.turn.append(parts, usage);
    });
  };

  const commitCompletedTool = (
    session: WarmSession,
    state: TurnStreamState,
    tool: NormalizedToolCall,
  ): void => {
    if (state.committedTools.has(tool.id)) return;
    state.committedTools.add(tool.id);
    session.outlivingTools.delete(tool.id);

    const edits = session.mcpBridge.takeRecordedEdits();
    const callPart: ChatsPart = {
      type: "tool_call",
      id: tool.id,
      name: tool.name,
      input: tool.input,
    };

    const parts: ChatsPart[] = [];
    if (state.thoughtBuf.length > 0) {
      parts.push({ type: "thinking", text: state.thoughtBuf });
      state.thoughtBuf = "";
      state.thoughtItemId = `thought_${randomUUID()}`;
    }
    if (state.textBuf.length > 0) {
      parts.push({ type: "text", text: state.textBuf });
      state.textBuf = "";
      state.textItemId = `text_${randomUUID()}`;
    }
    parts.push(callPart);

    const outputText = tool.outputText ?? (tool.status === "failed" ? "Tool failed." : "Done.");
    const outcome = toolOutcomeFromStatus(tool.status);

    // WARNING: Commit tool_call and tool result back-to-back so len(open) stays 0 for live steers.
    enqueueWrite(state, async () => {
      await state.turn.append(parts);
      await state.turn.result({
        call: tool.id,
        text: outputText,
        outcome,
        edits: edits.length > 0 ? edits : undefined,
      });
    });
  };

  const scheduleDetachedFinish = (session: WarmSession): void => {
    if (session.detachedTimer !== undefined) clearTimeout(session.detachedTimer);
    session.detachedTimer = setTimeout(() => {
      const active = session.active;
      const continued = session.detachedTurn;
      if (active === undefined || continued === undefined || continued.signal.aborted) return;
      if (active.pendingInteractions > 0) {
        scheduleDetachedFinish(session);
        return;
      }
      void (async () => {
        flushBuffers(active, [], active.usage);
        await active.writeChain;
        session.lastEntry = active.turn.lastEntry();
        session.active = undefined;
        session.mcpBridge.setActiveTurn(undefined);
        session.detachedTurn = undefined;
        await continued.finish().catch(() => undefined);
        await writeCheckpoint(session.chatId, {
          sessionId: session.sessionId,
          cwd: session.cwd,
          lastEntry: session.lastEntry,
        });
        resetIdleTimer(session);
        options.onRunEnd?.();
      })();
    }, detachedSettleMs);
  };

  const ensureDetachedContinuation = (session: WarmSession): void => {
    if (session.active !== undefined || session.detachedRun !== undefined || session.closed) return;
    if (options.link === undefined || session.lastEntry === undefined) return;
    const after = session.lastEntry;
    const link = options.link;

    session.detachedRun = (async () => {
      try {
        const server = await link.server();
        const continued = await continueTurn(
          server,
          { chat: session.chatId, after },
          new AbortController().signal,
        );
        if (session.closed || session.active !== undefined) {
          await continued.close();
          return;
        }
        session.detachedTurn = continued;
        session.active = makeTurnStreamState(continued.turn, continued.signal);
        session.mcpBridge.setActiveTurn(continued.turn);
        scheduleDetachedFinish(session);
        continued.signal.addEventListener(
          "abort",
          () => {
            if (session.closed || session.detachedTurn !== continued) return;
            clearTimeout(session.detachedTimer);
            void writeCheckpoint(session.chatId, {
              sessionId: session.sessionId,
              cwd: session.cwd,
              lastEntry: session.lastEntry,
              broken: true,
            }).then(() => closeSession(session.chatId));
          },
          { once: true },
        );
      } catch (error) {
        log(
          `could not open detached continuation for ${session.chatId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      } finally {
        session.detachedRun = undefined;
      }
    })();
  };

  const applySessionUpdate = (
    session: WarmSession,
    notification: AcpSessionUpdateNotification,
  ): void => {
    if (notification.sessionId !== session.sessionId) return;
    const update = notification.update;
    const kind = readString(update.sessionUpdate);
    if (kind === undefined) return;

    if (kind === "config_option_update" && Array.isArray(update.configOptions)) {
      const next: AcpConfigOption[] = [];
      for (const item of update.configOptions) {
        const parsed = parseConfigOption(item);
        if (parsed !== undefined) next.push(parsed);
      }
      if (next.length > 0) session.configOptions = next;
      return;
    }

    if (session.active === undefined) {
      if (
        kind === "agent_message_chunk" ||
        kind === "agent_thought_chunk" ||
        kind === "tool_call" ||
        kind === "tool_call_update" ||
        kind === "usage_update"
      ) {
        ensureDetachedContinuation(session);
      }
      if (session.detachedRun !== undefined) {
        void session.detachedRun.then(() => {
          if (session.active !== undefined) applySessionUpdate(session, notification);
        });
      }
      return;
    }

    const state = session.active;
    state.lastActivityTick = 0;

    if (session.detachedTurn !== undefined) {
      scheduleDetachedFinish(session);
    }

    if (kind === "agent_message_chunk") {
      const content = readRecord(update.content);
      const text = readString(content?.text);
      if (text && text.length > 0) {
        state.textBuf += text;
        state.turn.progress(state.textItemId, "text", text);
      }
      return;
    }

    if (kind === "agent_thought_chunk") {
      const content = readRecord(update.content);
      const text = readString(content?.text);
      if (text && text.length > 0) {
        state.thoughtBuf += text;
        state.turn.progress(state.thoughtItemId, "thinking", text);
      }
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const callId = readString(update.toolCallId);
      if (!callId) return;
      const prev = state.tools.get(callId);
      const rawNormalized = normalizeAntigravityToolUpdate(update, prev);
      if (rawNormalized === undefined) return;
      const normalized = session.readRepair.repair(rawNormalized);
      state.tools.set(callId, normalized);
      const settles = normalized.status === "completed" || normalized.status === "failed";

      const shown = JSON.stringify([normalized.name, normalized.input]);
      if (!settles && state.shownTools.get(callId) !== shown) {
        state.shownTools.set(callId, shown);
        state.turn.progress(callId, "tool", "", {
          name: normalized.name,
          input: normalized.input,
        });
      }

      if (normalized.outputText !== undefined) {
        const sentLen = state.streamedToolLengths.get(callId) ?? 0;
        if (normalized.outputText.length > sentLen) {
          const delta = normalized.outputText.slice(sentLen);
          state.streamedToolLengths.set(callId, normalized.outputText.length);
          state.turn.progress(callId, "tool", delta);
        }
      }

      if (settles) commitCompletedTool(session, state, normalized);
      return;
    }

    if (kind === "usage_update") {
      const input = readNumber(update.inputTokens) ?? readNumber(update.used);
      const output = readNumber(update.outputTokens);
      if (input !== undefined || output !== undefined) {
        state.usage = addUsage(state.usage, { input, output });
      }
      if (state.steeredSinceUsage) {
        state.steeredSinceUsage = false;
        flushBuffers(state);
      }
    }
  };

  const handleReadTextFile = async (
    session: WarmSession,
    request: AcpReadTextFileRequest,
  ): Promise<{ readonly content: string }> => {
    const state = session.active;
    if (state === undefined) {
      throw new AcpRpcError("fs/read_text_file", {
        code: -32_603,
        message: "No active run to read files for.",
      });
    }
    state.lastActivityTick = 0;

    try {
      const text = await state.turn.readFile(request.path, {
        line: request.line,
        limit: request.limit,
      });
      session.readRepair.recordRead(request.path);
      return { content: text };
    } catch (primaryError) {
      try {
        const attached = await state.turn.attachment(request.path);
        const text = Buffer.from(attached.base64, "base64").toString("utf8");
        session.readRepair.recordRead(request.path);
        return { content: text };
      } catch {
        throw new AcpRpcError("fs/read_text_file", {
          code: -32_002,
          message: primaryError instanceof Error ? primaryError.message : String(primaryError),
        });
      }
    }
  };

  const handleRequestPermission = async (
    session: WarmSession,
    request: AcpPermissionRequest,
  ): Promise<AcpPermissionResponse> => {
    if (session.active === undefined) {
      ensureDetachedContinuation(session);
      if (session.detachedRun !== undefined) await session.detachedRun;
    }
    const state = session.active;
    if (state === undefined) {
      return { outcome: { outcome: "cancelled" } };
    }

    state.pendingInteractions += 1;
    try {
      const { text, actions, optionByActionId } = buildPermissionPrompt(request);
      const act = await state.turn.ask(text, actions);
      return permissionResponseFromAction(act.action, optionByActionId);
    } catch {
      return { outcome: { outcome: "cancelled" } };
    } finally {
      state.pendingInteractions = Math.max(0, state.pendingInteractions - 1);
      state.lastActivityTick = 0;
    }
  };

  const handleElicitation = async (
    session: WarmSession,
    request: AcpElicitationCreateRequest,
  ): Promise<AcpElicitationCreateResponse> => {
    const state = session.active;
    if (state === undefined) return { action: "cancel" };

    state.pendingInteractions += 1;
    try {
      return await handleAntigravityElicitation(request, state.turn);
    } catch {
      return { action: "cancel" };
    } finally {
      state.pendingInteractions = Math.max(0, state.pendingInteractions - 1);
      state.lastActivityTick = 0;
    }
  };

  const spawnWarmSession = async (
    turn: Turn,
    cwd: string,
    resumeSessionId: string | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly session: WarmSession; readonly resumed: boolean }> => {
    let command: string;
    let args: string[];
    const logFile = path.join(os.tmpdir(), `nyte-agy-${randomUUID()}.log`);

    if (options.spawnOverride !== undefined) {
      command = options.spawnOverride.command;
      args = [...(options.spawnOverride.args ?? [])];
    } else {
      const probe = await options.auth.getExecutable(signal);
      if (!probe.available || probe.executablePath === undefined) {
        throw new Error(probe.reason ?? "Install Google Antigravity CLI (`agy`) on your PATH.");
      }
      command = probe.executablePath;
      args = buildAntigravityAcpArgs(logFile);
    }

    const brokerTools = await turn.tools().catch(() => []);
    const mcpBridge = await createMcpBridge({ name: "nyte", tools: brokerTools });
    const sessionTag = `agy-${randomUUID().slice(0, 12)}`;
    const treeTag = deriveSessionTreeTag(sessionTag, baseEnv);

    let sessionRef: WarmSession | undefined;
    const client = new AcpClient({
      command,
      args,
      cwd,
      env: buildAntigravityEnv(baseEnv, { treeTag, headlessAuth: true }),
      handlers: {
        onSessionUpdate(notification) {
          if (sessionRef !== undefined) applySessionUpdate(sessionRef, notification);
        },
        onReadTextFile(request) {
          if (sessionRef === undefined) {
            return Promise.reject(
              new AcpRpcError("fs/read_text_file", {
                code: -32_603,
                message: "Session not ready.",
              }),
            );
          }
          return handleReadTextFile(sessionRef, request);
        },
        onRequestPermission(request) {
          if (sessionRef === undefined) {
            return Promise.resolve({ outcome: { outcome: "cancelled" } });
          }
          return handleRequestPermission(sessionRef, request);
        },
        onElicitationCreate(request) {
          if (sessionRef === undefined) {
            return Promise.resolve({ action: "cancel" });
          }
          return handleElicitation(sessionRef, request);
        },
        onExit() {
          if (sessionRef !== undefined && sessions.get(turn.chat.id) === sessionRef) {
            sessions.delete(turn.chat.id);
            sessionRef.closed = true;
          }
        },
      },
    });

    try {
      const init = parseInitializeResult(
        await client.request(
          "initialize",
          {
            protocolVersion: ACP_PROTOCOL_VERSION,
            clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
            clientCapabilities: {
              fs: {
                readTextFile: turn.chat.folder !== undefined && turn.chat.folder.length > 0,
                writeTextFile: false,
              },
              terminal: false,
            },
          },
          { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
        ),
      );

      try {
        await client.request(
          "authenticate",
          { methodId: "oauth-personal" },
          { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
        );
      } catch (error) {
        if (requiresAntigravitySignIn(error)) {
          throw new Error(
            "Sign in to Antigravity in Settings (or run `agy acp --login`) before sending a message.",
            { cause: error },
          );
        }
        if (!(error instanceof AcpRpcError && error.code === -32_601)) {
          throw error;
        }
      }

      const systemPromptAppend = buildAntigravitySystemPromptAppend(
        turn.instructions,
        turn.chat.folder,
      );
      const _meta = antigravitySessionMeta(init, systemPromptAppend);
      const mcpServers = brokerTools.length > 0 ? [mcpBridge.serverConfig] : [];

      let opened: AcpSessionOpenResult | undefined;
      let resumed = false;

      if (resumeSessionId !== undefined) {
        const supportsResume = init.agentCapabilities?.sessionCapabilities?.resume !== undefined;
        if (supportsResume) {
          try {
            opened = parseSessionOpenResult(
              await client.request(
                "session/resume",
                { sessionId: resumeSessionId, cwd, mcpServers, ...(_meta ? { _meta } : {}) },
                { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
              ),
            );
            resumed = true;
          } catch {
            resumed = false;
          }
        }
      }

      if (opened === undefined) {
        opened = parseSessionOpenResult(
          await client.request(
            "session/new",
            { cwd, mcpServers, ...(_meta ? { _meta } : {}) },
            { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
          ),
        );
      }

      if (mcpServers.length > 0 && options.spawnOverride === undefined) {
        await waitForAntigravityMcpReady({
          logFile,
          expectedServers: mcpServers.map((s) => s.name),
          timeoutMs: 10_000,
          signal,
        });
      }

      const discoveredModels = extractAntigravityModels(opened, init);
      if (discoveredModels.length > 0) {
        void options.auth.recordCatalog(discoveredModels, true);
      }

      const currentModelId =
        opened.configOptions?.find((o) => o.id === "model" || o.category === "model")
          ?.currentValue ?? opened.models?.currentModelId;
      const currentThinking = opened.configOptions?.find(
        (o) => o.id === "thought_level" || o.category === "thought_level",
      )?.currentValue;

      const warm: WarmSession = {
        chatId: turn.chat.id,
        cwd,
        treeTag,
        logFile,
        client,
        init,
        mcpBridge,
        readRepair: makeAntigravityReadRepair(),
        sessionId: opened.sessionId || resumeSessionId || randomUUID(),
        configOptions: opened.configOptions ?? [],
        currentModelId,
        currentThinking,
        outlivingTools: new Set(),
        closed: false,
      };
      sessionRef = warm;
      sessions.set(turn.chat.id, warm);
      return { session: warm, resumed };
    } catch (error) {
      await client.close().catch(() => undefined);
      await mcpBridge.close().catch(() => undefined);
      await rm(logFile, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  return {
    name: "antigravity",

    answers(model) {
      return model.provider === ANTIGRAVITY_PROVIDER_ID;
    },

    async closeAll() {
      const ids = [...sessions.keys()];
      await Promise.all(ids.map((id) => closeSession(id)));
    },

    async run(turn, signal) {
      if (turn.readOnly === true) {
        throw new Error(
          "A side chat only reads, and this agent runs tools of its own that can change files. Pick a model Nyte runs itself for the side chat.",
        );
      }
      const cwd = turn.chat.folder && turn.chat.folder.length > 0 ? turn.chat.folder : os.homedir();
      const userEntries = asked(turn);
      const isCompaction = turn.compaction !== undefined;

      let session = sessions.get(turn.chat.id);
      let needsReplay = false;

      if (session !== undefined) {
        const continuous =
          !session.closed &&
          !session.client.isClosed &&
          session.cwd === cwd &&
          !isCompaction &&
          historyContinuesFrom(turn.history, turn.input, session.lastEntry);
        if (!continuous) {
          await closeSession(turn.chat.id);
          session = undefined;
        }
      }

      if (session === undefined) {
        const checkpoint = isCompaction ? undefined : await readCheckpoint(turn.chat.id, signal);
        const canResume =
          checkpoint !== undefined &&
          checkpoint.broken !== true &&
          checkpoint.cwd === cwd &&
          historyContinuesFrom(turn.history, turn.input, checkpoint.lastEntry);

        const opened = await spawnWarmSession(
          turn,
          cwd,
          canResume ? checkpoint.sessionId : undefined,
          signal,
        );
        session = opened.session;
        needsReplay = !opened.resumed;
      }

      if (session.idleTimer !== undefined) {
        clearTimeout(session.idleTimer);
        session.idleTimer = undefined;
      }

      await syncSessionConfig(session, turn, signal);

      const hold: ExternalHold = await turn.hold(session.treeTag);
      const runAbort = new AbortController();
      const onStop = (): void => {
        runAbort.abort(new Error("Run stopped."));
      };
      const stopped = {
        sessionId: session.sessionId,
        cwd,
        broken: true,
      };
      runAbort.signal.addEventListener(
        "abort",
        () => void writeCheckpoint(turn.chat.id, { ...stopped, lastEntry: turn.lastEntry() }),
        { once: true },
      );
      signal.addEventListener("abort", onStop, { once: true });
      hold.stopping.addEventListener("abort", onStop, { once: true });

      session.client.holdAfterPrompts(turn.ended);
      const state = makeTurnStreamState(turn, runAbort.signal);
      session.active = state;
      session.mcpBridge.setActiveTurn(turn);

      const steerAbort = new AbortController();
      const steerPromises: Promise<unknown>[] = [];
      let shouldRetire = false;

      try {
        let blocks: AcpContentBlock[];
        if (isCompaction) {
          const priorText = formatReplayTranscript(turn.history);
          const focus = turn.compaction?.instructions?.trim();
          const promptText = [
            priorText,
            "Summarize this conversation concisely so a fresh session can continue seamlessly with all key facts, decisions, file paths, and open work.",
            focus ? `Focus especially on: ${focus}` : undefined,
          ]
            .filter((part): part is string => part !== undefined && part.length > 0)
            .join("\n\n");
          blocks = [{ type: "text", text: promptText }];
        } else {
          blocks = await buildAntigravityPromptBlocks(
            userEntries,
            turn,
            session.init.agentCapabilities?.promptCapabilities,
          );
          if (needsReplay) {
            const inputIdx = turn.history.findLastIndex((entry) => entry.id === turn.input);
            const prior = inputIdx > 0 ? turn.history.slice(0, inputIdx) : [];
            if (prior.length > 0) {
              blocks = [{ type: "text", text: formatReplayTranscript(prior) }, ...blocks];
            }
          }
        }

        if (blocks.length === 0) {
          blocks = [{ type: "text", text: "" }];
        }

        const turnStartIndex = snapshotAntigravityStepIndex(geminiHome, session.sessionId);

        const steerLoop =
          !isCompaction && antigravitySteersWithPrompt(session.init)
            ? (async () => {
                while (!steerAbort.signal.aborted && !runAbort.signal.aborted) {
                  let steered: ChatsEntry[];
                  try {
                    steered = await turn.take({ wait: true, signal: steerAbort.signal });
                  } catch {
                    break;
                  }
                  const userSteers = steered.filter((entry) => entry.message.role === "user");
                  if (userSteers.length === 0) continue;

                  const steerBlocks = await buildAntigravityPromptBlocks(
                    userSteers,
                    turn,
                    session.init.agentCapabilities?.promptCapabilities,
                  );
                  if (steerBlocks.length === 0) continue;

                  state.steeredSinceUsage = true;
                  const p = session.client
                    .prompt(
                      { sessionId: session.sessionId, prompt: steerBlocks },
                      { signal: runAbort.signal },
                    )
                    .catch(() => undefined);
                  steerPromises.push(p);
                }
              })()
            : Promise.resolve();

        if (runAbort.signal.aborted) return;

        const prompting = runPromptWithWatchdog({
          client: session.client,
          sessionId: session.sessionId,
          state,
          blocks,
          inactivityLimitMs,
          tickMs: INACTIVITY_TICK_MS,
        });
        const answered = new AbortController();
        const { client, sessionId } = session;

        // WARNING: agy drops a cancel that reaches it before the prompt, so the prompt is written first; one that ignores the cancel is killed with everything it started.
        runAbort.signal.addEventListener(
          "abort",
          () => {
            void client
              .cancel(sessionId)
              .then(() => sleep(CANCEL_GRACE_MS, undefined, { signal: answered.signal }))
              .then(() => client.kill())
              .catch(() => undefined);
          },
          { once: true },
        );

        let promptResult;
        try {
          promptResult = await prompting;
        } catch (error) {
          shouldRetire = true;
          if (runAbort.signal.aborted) return;
          throw error;
        } finally {
          answered.abort();
          steerAbort.abort();
          await steerLoop.catch(() => undefined);
          if (steerPromises.length > 0) {
            await Promise.allSettled(steerPromises);
          }
        }

        if (runAbort.signal.aborted) return;

        const resultUsage = extractUsageFromPromptResult(promptResult);
        const totalUsage =
          resultUsage !== undefined ? addUsage(state.usage, resultUsage) : state.usage;

        if (isCompaction) {
          await state.writeChain;
          const summary = state.textBuf.trim();
          if (summary.length === 0) {
            throw new Error("Antigravity returned an empty compaction summary.");
          }
          await turn.compact(summary);
          shouldRetire = true;
        } else {
          flushBuffers(state, [], totalUsage);
          await state.writeChain;
        }

        const outcomeFailure = inspectAntigravityTurnOutcome({
          geminiHome,
          sessionId: session.sessionId,
          baselineIndex: turnStartIndex,
          turnStartIndex,
          stopReason: promptResult.stopReason,
        });

        if (outcomeFailure !== undefined) {
          if (outcomeFailure.sessionDisposition === "broken") {
            shouldRetire = true;
            await writeCheckpoint(turn.chat.id, {
              sessionId: session.sessionId,
              cwd,
              lastEntry: turn.lastEntry(),
              broken: true,
            });
          }
          throw new Error(outcomeFailure.message);
        }

        for (const tool of state.tools.values()) {
          if (
            (tool.status === "pending" || tool.status === "in_progress") &&
            antigravityToolOutlivesPrompt(tool)
          ) {
            session.outlivingTools.add(tool.id);
          }
        }

        session.lastEntry = turn.lastEntry();
        await writeCheckpoint(turn.chat.id, {
          sessionId: session.sessionId,
          cwd,
          lastEntry: session.lastEntry,
          broken: isCompaction ? true : undefined,
        });
      } finally {
        signal.removeEventListener("abort", onStop);
        hold.stopping.removeEventListener("abort", onStop);
        session.active = undefined;
        session.mcpBridge.setActiveTurn(undefined);

        if (runAbort.signal.aborted) {
          shouldRetire = true;
          await writeCheckpoint(turn.chat.id, { ...stopped, lastEntry: turn.lastEntry() });
        }

        if (shouldRetire) {
          await closeSession(turn.chat.id);
        } else {
          resetIdleTimer(session);
        }

        await hold.release();
        options.onRunEnd?.();
      }
    },
  };
}

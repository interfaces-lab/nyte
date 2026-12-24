import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import { isDeepStrictEqual } from "node:util";
import type {
  EffortLevel,
  HookCallback,
  ModelInfo,
  Options,
  PermissionResult,
  Query,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ModelsMode, ModelsModel, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { parseThinkingLevel } from "../thinking.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import {
  errorMessage,
  list,
  nonEmpty,
  num,
  parseJson,
  record,
  records,
  str,
  strings,
  withTimeout,
} from "../read.ts";
import type { Json } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { VERSION } from "../version.ts";
import type {
  DetectOptions,
  Harness,
  HarnessDetectionResult,
  HarnessSession,
  SessionModel,
  SessionOptions,
  TurnSink,
} from "./harness.ts";
import { classifyRunError, extractContentText, promptUser } from "./harness.ts";
import { trackBackground } from "./claude-background.ts";
import type { ClaudeBackground } from "./claude-background.ts";
import { readToolEdits } from "./claude-edits.ts";
import { nyteCall, readCompactSummary, writeSubagentMessage } from "./claude-messages.ts";
import { readLimits, readUsage } from "./claude-usage.ts";
import type { TellsUsage } from "./claude-usage.ts";

type ClaudeSettings = Parameters<Query["applyFlagSettings"]>[0];

export interface ClaudeRun extends AsyncIterable<unknown>, TellsUsage {
  interrupt(): Promise<{ readonly still_queued: readonly string[] } | undefined>;
  // WARNING: optional because the SDK's types leave it out, though its Query has it. It answers false for a message a turn has already taken.
  cancelAsyncMessage?(uuid: string): Promise<boolean>;
  setModel(model?: string): Promise<void>;
  applyFlagSettings(settings: ClaudeSettings): Promise<void>;
  initializationResult(): Promise<{ readonly models: readonly ModelInfo[] }>;
  stopTask(taskId: string): Promise<void>;
  close(): void;
}

export type ClaudeQuery = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => ClaudeRun;

export interface ClaudeCodeOptions {
  readonly executable?: string;
  readonly query?: ClaudeQuery;
  readonly uid?: () => number;
}

export const ROOT_REFUSAL =
  "Claude Code refuses to skip permissions when it runs as root, and Nyte runs harness agents in full-access mode only. Run Nyte as a normal user, then send again.";

const NOT_INSTALLED =
  "Claude Code isn't installed. Install it from https://code.claude.com, then refresh the models.";

const SIGNED_OUT =
  "Claude Code isn't signed in. Run `claude` in a terminal and sign in, then refresh the models.";

const START_TIMEOUT_MS = 60_000;
const STATUS_TIMEOUT_MS = 15_000;
const LIMITS_EVERY_MS = 60_000;
const TOOL_TIMEOUT_MS = 24 * 60 * 60_000;
const CLOSE_GRACE_MS = 5000;
const MAX_STDERR_CHARS = 4000;
const FIRST_FIELD =
  /^\s*\{\s*"[^"\\]*"\s*:\s*(?:"[^"\\]*(?:\\.[^"\\]*)*"|true|false|null|-?[\d.]+(?=[\s,}]))/u;
const EDITING_TOOLS = "Bash|Edit|MultiEdit|Write|NotebookEdit";
const ULTRACODE_NEEDS: StoreThinking = "xhigh";
const EFFORTS: readonly EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
const API_DEFAULT_EFFORT: StoreThinking = "high";
const ROOT_ERROR = /root\/sudo|bypass_root|running as root/iu;
const PROBE_SETTINGS = {
  disableAllHooks: true,
  disableClaudeAiConnectors: true,
} as const;
const CLAUDE_HOST_SESSION_VARS = {
  CLAUDECODE: undefined,
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_CODE_HOST_SESSION_ID: undefined,
  CLAUDE_CODE_CHILD_SESSION: undefined,
  CLAUDE_CODE_SESSION_ATTENDED: undefined,
  CLAUDE_CODE_MESSAGING_SOCKET: undefined,
  CLAUDE_CODE_MESSAGING_TOKEN: undefined,
  CLAUDE_CODE_EXECPATH: undefined,
  CLAUDE_CODE_DESKTOP_APP_VERSION: undefined,
  CLAUDE_EFFORT: undefined,
  CLAUDE_PID: undefined,
  CLAUDE_AGENT_SDK_VERSION: undefined,
} as const;

const CLAUDE_FAILURES: Readonly<Record<string, StoreFailure>> = {
  authentication_failed: "auth",
  oauth_org_not_allowed: "auth",
  account_on_hold: "auth",
  verification_required: "auth",
  billing_error: "quota",
  rate_limit: "rate_limit",
  overloaded: "overloaded",
  model_not_found: "provider",
  server_error: "provider",
  invalid_request: "provider",
  max_output_tokens: "provider",
};

export function claudeCode(options: ClaudeCodeOptions = {}): Harness {
  const uid = options.uid ?? (() => process.getuid?.() ?? -1);
  const loadQuery = async (): Promise<ClaudeQuery> =>
    options.query ?? (await import("@anthropic-ai/claude-agent-sdk")).query;
  const refusesRoot = (env: NodeJS.ProcessEnv): boolean => uid() === 0 && env["IS_SANDBOX"] !== "1";

  return {
    id: "claude-code",
    name: "Claude Code",

    async detect({ env, signal }: DetectOptions): Promise<HarnessDetectionResult> {
      const claude = findExecutable(options.executable ?? "claude", env);

      if (claude === undefined) return { unavailableReason: NOT_INSTALLED };
      if (refusesRoot(env)) return { unavailableReason: ROOT_REFUSAL, reportAsProblem: true };
      if ((await checkAuthStatus(claude, env, signal)) === false) {
        return { unavailableReason: SIGNED_OUT, signedOut: true };
      }

      const query = await loadQuery();
      const keepAliveDeferred = Promise.withResolvers<void>();
      const run = query({
        prompt: (async function* (): AsyncGenerator<SDKUserMessage> {
          await keepAliveDeferred.promise;
          yield* [];
        })(),
        options: {
          pathToClaudeCodeExecutable: claude,
          cwd: env["HOME"] ?? os.homedir(),
          env: claudeEnv(env, {
            ENABLE_CLAUDEAI_MCP_SERVERS: "false",
            FORCE_CODE_TERMINAL: undefined,
            CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
            CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
          }),
          persistSession: false,
          settings: PROBE_SETTINGS,
          allowedTools: [],
          mcpServers: {},
          ...(hasManagedMcpConfig() ? {} : { strictMcpConfig: true }),
          stderr: () => {},
        },
      });

      const initPromise = run.initializationResult();

      void initPromise.catch(() => undefined);

      try {
        const { models } = await withTimeout(
          initPromise,
          START_TIMEOUT_MS,
          `Claude Code didn't answer in ${START_TIMEOUT_MS / 1000} s.`,
          signal,
        );

        return models.length === 0
          ? { unavailableReason: SIGNED_OUT, signedOut: true }
          : { models: models.map(toModel), limits: await readLimits(run) };
      } finally {
        keepAliveDeferred.resolve();
        run.close();
      }
    },

    async open(session: SessionOptions): Promise<HarnessSession> {
      const claude = findExecutable(options.executable ?? "claude", session.env);

      if (claude === undefined) throw new Error(NOT_INSTALLED);
      if (refusesRoot(session.env)) throw new RunFailure("runner", ROOT_REFUSAL);

      return startSession(await loadQuery(), claude, session);
    },
  };
}

function claudeEnv(
  env: NodeJS.ProcessEnv,
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  return agentEnv(env, {
    ...CLAUDE_HOST_SESSION_VARS,
    CLAUDE_AGENT_SDK_CLIENT_APP: `nyte/${VERSION}`,
    ...extra,
  });
}

function hasManagedMcpConfig(): boolean {
  const managedMcpPath =
    process.platform === "darwin"
      ? "/Library/Application Support/ClaudeCode/managed-mcp.json"
      : process.platform === "win32"
        ? String.raw`C:\Program Files\ClaudeCode\managed-mcp.json`
        : "/etc/claude-code/managed-mcp.json";

  return existsSync(managedMcpPath);
}

function checkAuthStatus(
  claude: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<boolean | undefined> {
  return new Promise((resolve) => {
    execFile(
      claude,
      ["auth", "status"],
      { env: claudeEnv(env), signal, timeout: STATUS_TIMEOUT_MS },
      (_error, stdout) => {
        const loggedIn = parseJson(stdout)?.["loggedIn"];

        resolve(typeof loggedIn === "boolean" ? loggedIn : undefined);
      },
    );
  });
}

function toModel(model: ModelInfo): ModelsModel {
  const thinking = (model.supportedEffortLevels ?? []).flatMap(
    (level) => parseThinkingLevel(level) ?? [],
  );
  const default_thinking = thinking.includes(API_DEFAULT_EFFORT)
    ? API_DEFAULT_EFFORT
    : thinking.at(-1);

  const modes: ModelsMode[] = [
    ...(model.supportsFastMode === true ? (["fast"] as const) : []),
    ...(thinking.includes(ULTRACODE_NEEDS) ? (["ultracode"] as const) : []),
  ];

  return {
    id: model.value,
    name: model.displayName,
    images: true,
    steer: true,
    ...(thinking.length === 0 ? {} : { thinking, default_thinking }),
    ...(modes.length === 0 ? {} : { modes }),
  };
}

function modeSettings({ modes }: SessionModel): { fastMode: boolean; ultracode: boolean } {
  return { fastMode: modes.includes("fast"), ultracode: modes.includes("ultracode") };
}

function thinkingToEffort(thinking: StoreThinking | undefined): EffortLevel | undefined {
  return EFFORTS.find((effort) => effort === thinking);
}

function createMessageQueue() {
  const queued: SDKUserMessage[] = [];
  let wake = Promise.withResolvers<void>();
  let ended = false;

  return {
    messages: (async function* (): AsyncGenerator<SDKUserMessage> {
      for (;;) {
        for (let next = queued.shift(); next !== undefined; next = queued.shift()) yield next;
        if (ended) return;
        await wake.promise;
        wake = Promise.withResolvers<void>();
      }
    })(),
    push(message: SDKUserMessage) {
      queued.push(message);
      wake.resolve();
    },
    end() {
      ended = true;
      wake.resolve();
    },
  };
}

function userMessage(input: AgentPrompt, uuid: SDKUserMessage["uuid"]): SDKUserMessage {
  const images = input.images.map((image) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: image.mime, data: image.base64 },
  }));
  const text = input.text === "" && images.length === 0 ? " " : input.text;

  return {
    type: "user",
    message: {
      role: "user",
      content: [
        ...(input.context === undefined ? [] : [{ type: "text" as const, text: input.context }]),
        ...images,
        ...(text === "" ? [] : [{ type: "text" as const, text }]),
      ],
    },
    parent_tool_use_id: null,
    uuid,
  };
}

interface ActiveTurn {
  readonly sink: TurnSink;
  readonly cwd: string;
  readonly background: ClaudeBackground;
  readonly openInputs: Map<number, OpenInput>;
  readonly pendingMessageUuids: Set<string>;
  readonly streamedBlocks: Set<string>;
  readonly completion: PromiseWithResolvers<void>;
  readonly compacting: boolean;
  currentMessageId: string | undefined;
  replying: boolean;
  interrupted: boolean;
  compacted: boolean;
  summary: string;
  lastErrorCode: string | undefined;
}

interface OpenInput {
  readonly id: string;
  readonly name: string;
  json: string;
}

async function startSession(
  query: ClaudeQuery,
  claude: string,
  session: SessionOptions,
): Promise<HarnessSession> {
  session.signal?.throwIfAborted();
  const messageQueue = createMessageQueue();
  let stderr = "";
  let sessionId = session.resume;
  let hasExited = false;
  let spent = false;
  let streamError: unknown;
  let activeTurn: ActiveTurn | undefined;
  let unfollowed: Json[] = [];
  let model = session.model;
  let cumulativeCostUsd = 0;
  let limitsToldAt = 0;

  const background = trackBackground({
    cwd: session.cwd,
    events: session.events,
    write: (chat, sent, takeEdits) =>
      writeSubagentMessage(chat.writer, sent, (call) => ({
        child: background.answered(call, undefined),
        edits: takeEdits(call),
      })),
  });

  const run = query({
    prompt: messageQueue.messages,
    options: {
      pathToClaudeCodeExecutable: claude,
      cwd: session.cwd,
      env: claudeEnv(session.env),
      model: model.id,
      effort: thinkingToEffort(model.thinking),
      resume: session.resume,
      persistSession: session.ephemeral !== true,
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        ...(session.instructions === undefined ? {} : { append: session.instructions }),
      },
      tools: { type: "preset", preset: "claude_code" },
      settingSources: ["user", "project", "local"],
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      canUseTool: async (toolName, toolInput): Promise<PermissionResult> => {
        if (toolName !== "AskUserQuestion") return { behavior: "allow", updatedInput: toolInput };
        if (activeTurn === undefined) {
          return { behavior: "deny", message: "No one is there to answer." };
        }
        const answers = await answerQuestions(activeTurn.sink, toolInput);

        return answers === undefined
          ? { behavior: "deny", message: "The user dismissed the question." }
          : { behavior: "allow", updatedInput: { ...toolInput, answers } };
      },
      includePartialMessages: true,
      forwardSubagentText: true,
      // WARNING: without this an interrupt ends the background work too.
      perTaskStopAffordance: true,
      hooks: {
        PostToolUse: [
          { matcher: EDITING_TOOLS, hooks: [heard((hook) => background.toolUsed(hook))] },
        ],
        SubagentStart: [{ hooks: [instructed(session.instructions)] }],
        SubagentStop: [{ hooks: [heard((hook) => background.subagentStopped(hook))] }],
      },
      settings: { bashEditDiffEnabled: true, ...modeSettings(model) },
      // WARNING: the flag the SDK sends for `thinking.display`; setting `thinking` instead forces a thinking type some models refuse.
      extraArgs: { "thinking-display": "summarized" },
      ...(session.tools !== undefined
        ? {
            mcpServers: {
              [TOOLS_SERVER_NAME]: {
                type: "http",
                url: session.tools.url,
                headers: { Authorization: `Bearer ${session.tools.token}` },
                timeout: TOOL_TIMEOUT_MS,
              },
            },
          }
        : {}),
      stderr: (text) => {
        stderr = (stderr + text).slice(-MAX_STDERR_CHARS);
      },
    },
  });

  const buildProcessError = (error: unknown): Error => {
    const combinedOutput = `${errorMessage(error)}\n${stderr}`;

    if (ROOT_ERROR.test(combinedOutput)) return new RunFailure("runner", ROOT_REFUSAL);
    const tail = stderr.trim().split("\n").slice(-6).join("\n");

    return new Error(
      `Claude Code stopped before the turn ended: ${errorMessage(error)}${tail === "" ? "" : `\n${tail}`}`,
      { cause: error },
    );
  };

  const tellLimits = (): void => {
    if (session.events === undefined || Date.now() - limitsToldAt < LIMITS_EVERY_MS) return;
    limitsToldAt = Date.now();
    void readLimits(run).then((limits) => limits && session.events?.limits(limits));
  };

  const handleSdkMessage = (message: unknown): void => {
    const sent = record(message);

    if (sent === undefined) return;
    sessionId = nonEmpty(sent["session_id"]) ?? sessionId;

    if (nonEmpty(sent["parent_tool_use_id"]) !== undefined) {
      background.message(sent);

      return;
    }
    if (sent["type"] === "system") background.system(sent);
    if (sent["type"] === "rate_limit_event") tellLimits();
    const lastResult = unfollowed.findLastIndex((before) => before["type"] === "result");
    const going = unfollowed.slice(lastResult + 1).some(startsTurn);

    // WARNING: a compaction streams nothing, so a stream during one is a turn Claude began by itself, up to its result.
    if (
      activeTurn !== undefined &&
      !(activeTurn.compacting && (going || sent["type"] === "stream_event"))
    ) {
      handleRootMessage(activeTurn, sent);

      return;
    }
    unfollowed.push(sent);
    if (!going && startsTurn(sent)) session.events?.woke();
  };

  const handleRootMessage = (turn: ActiveTurn, sent: Json): void => {
    if (startsTurn(sent)) turn.replying = true;
    switch (sent["type"]) {
      case "stream_event":
        handleStreamEvent(turn, record(sent["event"]));
        break;
      case "assistant":
        handleAssistantMessage(turn, sent);
        break;
      case "user": {
        const summary = turn.compacted ? readCompactSummary(sent) : undefined;

        if (summary === undefined) {
          handleToolResults(turn, sent);
        } else {
          turn.compacted = false;
          turn.summary = summary;
          turn.sink.writer.compact(summary);
        }
        break;
      }
      case "system":
        handleSystemMessage(turn, sent);
        break;
      case "result":
        writeReply(turn, sent);
        // WARNING: cleared here, not once the prompt returns, or the start of Claude's next turn lands in this one.
        if (settleTurn(turn, sent)) activeTurn = undefined;
        break;
    }
  };

  const writeReply = (turn: ActiveTurn, result: Json): void => {
    turn.replying = false;
    turn.sink.writer.usage(readUsage(result, cumulativeCostUsd));
    cumulativeCostUsd = num(result["total_cost_usd"]) ?? cumulativeCostUsd;
    turn.sink.writer.flush();
  };

  const openTurn = (sink: TurnSink, compacting = false): ActiveTurn => {
    if (activeTurn !== undefined) {
      throw new Error("Claude Code already has a prompt in progress.");
    }
    if (hasExited) throw buildProcessError(streamError ?? new Error("its process ended"));

    const turn: ActiveTurn = {
      sink,
      cwd: session.cwd,
      background,
      openInputs: new Map(),
      pendingMessageUuids: new Set(),
      streamedBlocks: new Set(),
      completion: Promise.withResolvers<void>(),
      compacting,
      currentMessageId: undefined,
      replying: false,
      interrupted: false,
      compacted: false,
      summary: "",
      lastErrorCode: undefined,
    };

    void turn.completion.promise.catch(() => undefined);
    activeTurn = turn;

    return turn;
  };

  const failTurn = (): void =>
    activeTurn?.completion.reject(buildProcessError(streamError ?? new Error("its process ended")));

  const messageLoopPromise = (async () => {
    try {
      for await (const message of run) handleSdkMessage(message);
    } catch (error) {
      streamError = error;
    } finally {
      hasExited = true;
      messageQueue.end();
      background.endAll("Claude Code stopped before this finished.");
      failTurn();
    }
  })();

  const close = async (): Promise<void> => {
    messageQueue.end();
    run.close();
    await withTimeout(
      messageLoopPromise,
      CLOSE_GRACE_MS,
      `Claude Code didn't close in ${CLOSE_GRACE_MS / 1000} s.`,
    ).catch(() => undefined);
    failTurn();
  };

  const initPromise = run.initializationResult();
  const exitedDuringStart = messageLoopPromise.then(() => {
    throw streamError instanceof Error
      ? streamError
      : new Error(streamError === undefined ? "its process ended" : errorMessage(streamError), {
          cause: streamError,
        });
  });

  void initPromise.catch(() => undefined);
  void exitedDuringStart.catch(() => undefined);

  try {
    await withTimeout(
      Promise.race([initPromise, exitedDuringStart]),
      START_TIMEOUT_MS,
      `Claude Code didn't answer in ${START_TIMEOUT_MS / 1000} s.`,
      session.signal,
    );
  } catch (error) {
    await close();
    if (session.signal?.aborted) throw error;

    throw buildProcessError(error);
  }

  const enqueuePrompt = (prompt: AgentPrompt, turn: ActiveTurn): void => {
    const uuid = randomUUID();

    turn.pendingMessageUuids.add(uuid);
    messageQueue.push(userMessage(prompt, uuid));
  };

  return {
    get id() {
      return sessionId;
    },
    get hasExited() {
      return hasExited || spent;
    },

    async configure(requested) {
      if (isDeepStrictEqual(requested, model)) return;
      if (requested.id !== model.id) await run.setModel(requested.id);
      await run.applyFlagSettings({
        effortLevel: thinkingToEffort(requested.thinking) ?? null,
        ...modeSettings(requested),
      });
      model = requested;
    },

    get busy() {
      return !hasExited && (unfollowed.some(startsTurn) || background.working);
    },
    get awake() {
      return unfollowed.some(startsTurn);
    },

    async prompt(prompt, sink) {
      const turn = openTurn(sink);

      for (const sent of unfollowed.splice(0)) {
        if (sent["type"] === "result") writeReply(turn, sent);
        else handleRootMessage(turn, sent);
      }
      enqueuePrompt(prompt, turn);

      try {
        await turn.completion.promise;
      } catch (error) {
        if (turn.pendingMessageUuids.size > 0) spent = true;

        throw error;
      } finally {
        if (activeTurn === turn) activeTurn = undefined;
      }
    },

    async compact(focus, _instructions, sink) {
      const turn = openTurn(sink, true);

      enqueuePrompt({ text: `/compact ${focus}`.trim(), images: [] }, turn);
      await turn.completion.promise;

      return turn.summary;
    },

    async follow(sink) {
      const turn = openTurn(sink);
      const waiting = unfollowed;
      const end = waiting.findIndex((sent) => sent["type"] === "result");

      unfollowed = end < 0 ? [] : waiting.slice(end + 1);
      for (const sent of end < 0 ? waiting : waiting.slice(0, end + 1)) {
        handleRootMessage(turn, sent);
      }

      try {
        await turn.completion.promise;
      } finally {
        if (activeTurn === turn) activeTurn = undefined;
      }
    },

    stopTask: (id) => run.stopTask(id),

    async steer(prompt) {
      if (activeTurn === undefined || activeTurn.interrupted || hasExited) return false;
      enqueuePrompt(prompt, activeTurn);

      return true;
    },

    async interrupt() {
      const turn = activeTurn;

      if (turn === undefined) return;
      const { pendingMessageUuids: pending } = turn;
      let answers: (boolean | undefined)[];

      turn.interrupted = true;
      if (turn.compacting) {
        // WARNING: a compaction can wait behind a turn Claude began by itself, which an interrupt would cut off.
        const [waiting] = pending;
        const cancelled = waiting !== undefined && (await run.cancelAsyncMessage?.(waiting));

        if (activeTurn !== turn) return;
        if (cancelled === true) {
          pending.clear();
          activeTurn = undefined;
          turn.completion.resolve();

          return;
        }
      }
      do {
        const receipt = await run.interrupt();
        const queued = receipt?.still_queued.filter((uuid) => pending.has(uuid)) ?? [];

        answers = await Promise.all(
          queued.map(async (uuid) => {
            const cancelled = await run.cancelAsyncMessage?.(uuid);

            if (cancelled === true) pending.delete(uuid);

            return cancelled;
          }),
        );
        // WARNING: a message it couldn't cancel is about to run or runs already, so its turn is interrupted too.
      } while (answers.includes(false) && activeTurn === turn);
      if (activeTurn !== turn || pending.size > 0 || turn.replying) return;
      activeTurn = undefined;
      turn.completion.resolve();
    },

    close,
  };
}

function handleStreamEvent(turn: ActiveTurn, event: Json | undefined): void {
  if (event === undefined) return;
  const { writer } = turn.sink;

  if (event["type"] === "message_start") {
    if (!turn.interrupted) writeFinished(turn);
    turn.openInputs.clear();
    turn.currentMessageId = nonEmpty(record(event["message"])?.["id"]);
  } else if (event["type"] === "message_stop") {
    turn.currentMessageId = undefined;
  } else if (event["type"] === "content_block_start") {
    const block = record(event["content_block"]);
    const id = nonEmpty(block?.["id"]);
    const name = nonEmpty(block?.["name"]);
    const index = num(event["index"]);

    if (block?.["type"] === "tool_use" && id !== undefined && name !== undefined) {
      writer.tool({ id, ...nyteCall(name, undefined) });
      if (index !== undefined) {
        turn.openInputs.set(index, { id, name, json: "" });
      }
    }
  } else if (event["type"] === "content_block_delta") {
    const delta = record(event["delta"]);
    const partial = str(delta?.["partial_json"]);

    if (delta?.["type"] === "input_json_delta" && partial !== undefined) {
      showOpenInput(turn, num(event["index"]) ?? -1, partial);

      return;
    }
    let blockType: "text" | "thinking" | undefined;

    if (delta?.["type"] === "text_delta" && typeof delta["text"] === "string") {
      writer.text(delta["text"]);
      blockType = "text";
    } else if (delta?.["type"] === "thinking_delta" && typeof delta["thinking"] === "string") {
      writer.thinking(delta["thinking"]);
      blockType = "thinking";
    }

    if (blockType !== undefined && turn.currentMessageId !== undefined) {
      turn.streamedBlocks.add(`${turn.currentMessageId}:${blockType}`);
    }
  }
}

function showOpenInput(turn: ActiveTurn, index: number, partial: string): void {
  const open = turn.openInputs.get(index);

  if (open === undefined) return;
  open.json += partial;
  const first = FIRST_FIELD.exec(open.json)?.[0];

  if (first === undefined) return;
  turn.openInputs.delete(index);
  turn.sink.writer.tool({ id: open.id, ...nyteCall(open.name, parseJson(`${first}}`)) });
}

function heard(listen: (hook: Json) => void): HookCallback {
  return async (input) => {
    listen({ ...input });

    return {};
  };
}

// WARNING: Claude Code gives a subagent a prompt of its own, without what is appended to the chat's; only a fork goes on with the chat's.
function instructed(instructions: string | undefined): HookCallback {
  return async (input) =>
    instructions === undefined ||
    input.hook_event_name !== "SubagentStart" ||
    input.agent_type === "fork"
      ? {}
      : {
          hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: instructions },
        };
}

function writeFinished(turn: ActiveTurn): void {
  const { writer } = turn.sink;

  for (const { kind, title, ...result } of turn.background.takeFinished()) {
    const id = `finished_${randomUUID()}`;

    writer.tool(
      kind === "command"
        ? { id, name: "job", input: { id: title } }
        : { id, name: "await", input: { title } },
    );
    writer.toolResult(id, result);
  }
}

function handleSystemMessage(turn: ActiveTurn, sent: Json): void {
  const { sink } = turn;

  if (sent["subtype"] === "api_retry") {
    const status = num(sent["error_status"]);
    const reason = nonEmpty(sent["error"]) ?? "error";

    sink.retrying(
      num(sent["attempt"]) ?? 1,
      num(sent["retry_delay_ms"]) ?? 0,
      status === undefined ? reason : `${status} ${reason}`,
    );
  } else if (sent["subtype"] === "local_command_output") {
    sink.writer.text(str(sent["content"]) ?? "");
  } else if (sent["subtype"] === "status" && sent["status"] === "compacting") {
    sink.progress(`compaction_${randomUUID()}`, "compaction", "");
  } else if (sent["subtype"] === "compact_boundary") {
    turn.compacted = true;
  } else if (sent["subtype"] === "task_started" && sent["task_type"] === "local_workflow") {
    const id = nonEmpty(sent["tool_use_id"]);

    if (id !== undefined) {
      sink.writer.tool({
        id,
        name: "delegate",
        input: { title: nonEmpty(sent["description"]) ?? "Workflow", background: true },
      });
    }
  }
}

function handleAssistantMessage(turn: ActiveTurn, sent: Json): void {
  if (typeof sent["error"] === "string") {
    turn.lastErrorCode = sent["error"];

    return;
  }

  const message = record(sent["message"]);
  const blocks = records(message?.["content"]);
  const { writer } = turn.sink;
  const messageId = nonEmpty(message?.["id"]);

  for (const block of blocks) {
    if (block["type"] === "tool_use") {
      const id = nonEmpty(block["id"]);
      const name = nonEmpty(block["name"]);

      if (id !== undefined && name !== undefined) {
        writer.tool({ id, ...nyteCall(name, record(block["input"]) ?? {}) });
      }
    } else if (
      block["type"] === "text" &&
      typeof block["text"] === "string" &&
      (messageId === undefined || !turn.streamedBlocks.has(`${messageId}:text`))
    ) {
      writer.text(block["text"]);
    } else if (
      block["type"] === "thinking" &&
      typeof block["thinking"] === "string" &&
      (messageId === undefined || !turn.streamedBlocks.has(`${messageId}:thinking`))
    ) {
      writer.thinking(block["thinking"]);
    }
  }
}

function handleToolResults(turn: ActiveTurn, sent: Json): void {
  const results = records(record(sent["message"])?.["content"]).filter(
    (block) => block["type"] === "tool_result",
  );
  const output = results.length === 1 ? record(sent["tool_use_result"]) : undefined;

  for (const block of results) {
    const id = nonEmpty(block["tool_use_id"]);

    if (id === undefined) continue;
    const failed = block["is_error"] === true;
    const launched =
      output?.["isAsync"] === true || nonEmpty(output?.["transcriptDir"]) !== undefined;

    turn.sink.writer.toolResult(id, {
      text: launched ? "Working in the background." : extractContentText(block["content"]),
      outcome: failed ? "error" : "ok",
      child: turn.background.answered(id, output),
      edits: output && readToolEdits(output, turn.cwd),
    });
  }
}

function startsTurn(sent: Json): boolean {
  return sent["type"] === "stream_event" || sent["type"] === "assistant";
}

function settleTurn(turn: ActiveTurn, result: Json): boolean {
  const answeredUuids = strings([
    ...list(result["user_message_uuids"]),
    result["user_message_uuid"],
  ]);
  const unprompted = record(result["origin"])?.["kind"] === "task-notification";
  let matchedAny = false;

  for (const uuid of answeredUuids) {
    if (turn.pendingMessageUuids.delete(uuid)) matchedAny = true;
  }
  if (!matchedAny && !unprompted && (num(result["queued_turn_count"]) ?? 0) === 0) {
    turn.pendingMessageUuids.clear();
  }
  const waiting = turn.pendingMessageUuids.size > 0;
  const failed = result["subtype"] !== "success" || result["is_error"] === true;
  const failure = failed ? buildResultError(turn, result) : undefined;

  turn.lastErrorCode = undefined;
  if (failure !== undefined && !turn.interrupted && !(unprompted && waiting)) {
    turn.completion.reject(failure);
  } else if (!waiting) turn.completion.resolve();
  else return false;

  return true;
}

function buildResultError(turn: ActiveTurn, result: Json): Error {
  const details = nonEmpty(result["result"]) ?? strings(result["errors"]).join("\n");

  if (result["startup_failure_reason"] === "bypass_root" || ROOT_ERROR.test(details)) {
    return new RunFailure("runner", ROOT_REFUSAL);
  }

  const status = num(result["api_error_status"]);
  const statusFallback: StoreFailure | undefined =
    status === 429 ? "rate_limit" : status === 529 ? "overloaded" : undefined;
  const message = `Claude Code ended the turn with an error: ${details.trim() === "" ? String(result["subtype"]) : details.trim()}`;

  return classifyRunError(CLAUDE_FAILURES, turn.lastErrorCode, message, statusFallback);
}

async function answerQuestions(
  sink: TurnSink,
  toolInput: Json,
): Promise<Record<string, string> | undefined> {
  const answers: Record<string, string> = {};

  for (const question of records(toolInput["questions"])) {
    const text = nonEmpty(question["question"]);

    if (text === undefined) continue;
    const options = records(question["options"]).flatMap(
      (option) => nonEmpty(option["label"]) ?? [],
    );
    const answer = await promptUser(sink, text, options, question["multiSelect"] === true);

    if (answer === undefined) return undefined;
    answers[text] = answer;
  }

  return answers;
}

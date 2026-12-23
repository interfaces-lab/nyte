import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import type {
  EffortLevel,
  ModelInfo,
  Options,
  PermissionResult,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ModelsModel, StoreFailure, StoreThinking, StoreUsage } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { parseThinkingLevel } from "../thinking.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import { addUsage, nyteToolName } from "../agents/writer.ts";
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
  SessionOptions,
  TurnSink,
} from "./harness.ts";
import { classifyRunError, extractContentText, promptUser } from "./harness.ts";
import { readToolEdits } from "./claude-edits.ts";
import { trackSubagents } from "./claude-subagents.ts";
import type { SubagentTracker } from "./claude-subagents.ts";
import { readFirstFields } from "./partial-input.ts";

export interface ClaudeRun extends AsyncIterable<unknown> {
  interrupt(): Promise<unknown>;
  setModel(model?: string): Promise<void>;
  applyFlagSettings(settings: { effortLevel?: EffortLevel | null }): Promise<void>;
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
const TOOL_TIMEOUT_MS = 24 * 60 * 60_000;
const CLOSE_GRACE_MS = 5000;
const MAX_STDERR_CHARS = 4000;
const OPEN_INPUT_CHARS = 64 * 1024;
const SUBJECTS: ReadonlySet<string> = new Set([
  "file_path",
  "notebook_path",
  "path",
  "command",
  "pattern",
  "query",
  "url",
  "description",
]);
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
          : { models: models.map(toModel) };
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

  return {
    id: model.value,
    name: model.displayName,
    images: true,
    steer: true,
    ...(thinking.length === 0 ? {} : { thinking, default_thinking }),
  };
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
  readonly subagents: SubagentTracker;
  readonly openInputs: Map<number, OpenInput>;
  readonly pendingMessageUuids: Set<string>;
  readonly streamedBlocks: Set<string>;
  readonly completion: PromiseWithResolvers<void>;
  currentMessageId: string | undefined;
  interrupted: boolean;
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
  let awake = false;
  let model = session.model;
  let effort = thinkingToEffort(session.thinking);
  let cumulativeCostUsd = 0;

  const subagents = trackSubagents({
    cwd: session.cwd,
    report: (task, report) => session.events?.subagent(task, report),
  });

  const run = query({
    prompt: messageQueue.messages,
    options: {
      pathToClaudeCodeExecutable: claude,
      cwd: session.cwd,
      env: claudeEnv(session.env),
      model: session.model,
      effort,
      resume: session.resume,
      persistSession: session.ephemeral !== true,
      systemPrompt: { type: "preset", preset: "claude_code" },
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
      settings: { bashEditDiffEnabled: true },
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

  const handleSdkMessage = (message: unknown): void => {
    const sent = record(message);

    if (sent === undefined) return;
    sessionId = nonEmpty(sent["session_id"]) ?? sessionId;
    const parentCall = nonEmpty(sent["parent_tool_use_id"]);

    if (parentCall !== undefined) {
      subagents.message(parentCall, sent);
      if (activeTurn !== undefined && sent["type"] === "assistant") {
        writeInnerCalls(activeTurn, parentCall, sent);
      }

      return;
    }
    if (sent["type"] === "system") subagents.system(sent);
    if (activeTurn !== undefined) {
      handleRootMessage(activeTurn, sent);

      return;
    }
    unfollowed.push(sent);
    if (awake || !startsTurn(sent)) return;
    awake = true;
    session.events?.woke();
  };

  const handleRootMessage = (turn: ActiveTurn, sent: Json): void => {
    switch (sent["type"]) {
      case "stream_event":
        handleStreamEvent(turn, record(sent["event"]));
        break;
      case "assistant":
        handleAssistantMessage(turn, sent);
        break;
      case "user":
        handleToolResults(turn, sent);
        break;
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
    turn.sink.writer.usage(readUsage(result, cumulativeCostUsd));
    cumulativeCostUsd = num(result["total_cost_usd"]) ?? cumulativeCostUsd;
    turn.sink.writer.flush();
  };

  const openTurn = (sink: TurnSink): ActiveTurn => {
    if (activeTurn !== undefined) {
      throw new Error("Claude Code already has a prompt in progress.");
    }
    if (hasExited) throw buildProcessError(streamError ?? new Error("its process ended"));

    const turn: ActiveTurn = {
      sink,
      cwd: session.cwd,
      subagents,
      openInputs: new Map(),
      pendingMessageUuids: new Set(),
      streamedBlocks: new Set(),
      completion: Promise.withResolvers<void>(),
      currentMessageId: undefined,
      interrupted: false,
      lastErrorCode: undefined,
    };

    void turn.completion.promise.catch(() => undefined);
    activeTurn = turn;
    awake = false;
    writeFinishedSubagents(turn);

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
      subagents.stopAll();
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

    async configure(requestedModel, thinking) {
      if (requestedModel !== model) {
        await run.setModel(requestedModel);
        model = requestedModel;
      }

      const requestedEffort = thinkingToEffort(thinking);

      if (requestedEffort !== effort) {
        await run.applyFlagSettings({ effortLevel: requestedEffort ?? null });
        effort = requestedEffort;
      }
    },

    get busy() {
      return !hasExited && (awake || subagents.working);
    },
    get awake() {
      return awake;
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

    async follow(sink) {
      const turn = openTurn(sink);
      const waiting = unfollowed;
      const end = waiting.findIndex((sent) => sent["type"] === "result");

      unfollowed = end < 0 ? [] : waiting.slice(end + 1);
      awake = unfollowed.some(startsTurn);
      for (const sent of end < 0 ? waiting : waiting.slice(0, end + 1)) {
        handleRootMessage(turn, sent);
      }

      try {
        await turn.completion.promise;
      } finally {
        if (activeTurn === turn) activeTurn = undefined;
      }
    },

    stopSubagent: (task) => run.stopTask(task),

    async steer(prompt) {
      if (activeTurn === undefined || activeTurn.interrupted || hasExited) return false;
      enqueuePrompt(prompt, activeTurn);

      return true;
    },

    async interrupt() {
      if (activeTurn === undefined) return;
      activeTurn.interrupted = true;
      await run.interrupt();
    },

    close,
  };
}

function handleStreamEvent(turn: ActiveTurn, event: Json | undefined): void {
  if (event === undefined) return;
  const { writer } = turn.sink;

  if (event["type"] === "message_start") {
    writeFinishedSubagents(turn);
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
      if (index !== undefined && NYTE_TOOLS.has(name)) {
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
  if (!partial.includes('"')) return;
  const fields = readFirstFields(open.json);

  if (Object.keys(fields).some((key) => SUBJECTS.has(key))) {
    turn.openInputs.delete(index);
    turn.sink.writer.tool({ id: open.id, ...nyteCall(open.name, fields) });
  } else if (open.json.length > OPEN_INPUT_CHARS) {
    turn.openInputs.delete(index);
  }
}

function writeFinishedSubagents(turn: ActiveTurn): void {
  const { writer } = turn.sink;

  for (const { title, text, outcome, edits } of turn.subagents.takeFinished()) {
    const id = `subagent_${randomUUID()}`;

    writer.tool({ id, name: "await", input: { title } });
    writer.toolResult(id, { text, outcome, edits });
  }
}

function writeInnerCalls(turn: ActiveTurn, parentCall: string, sent: Json): void {
  for (const block of records(record(sent["message"])?.["content"])) {
    if (block["type"] !== "tool_use") continue;
    turn.sink.writer.toolOutput(
      parentCall,
      `${describeInnerCall(nonEmpty(block["name"]) ?? "tool", record(block["input"]) ?? {}, turn.cwd)}\n`,
    );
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
    const launched = output?.["isAsync"] === true;

    turn.sink.writer.toolResult(id, {
      text: launched ? "Working in the background." : extractContentText(block["content"]),
      outcome: failed ? "error" : "ok",
      edits: [
        ...(launched ? [] : turn.subagents.takeEdits(id)),
        ...(output === undefined ? [] : readToolEdits(output, turn.cwd)),
      ],
    });
  }
}

const DELEGATE_KEYS = { prompt: "task", description: "title", run_in_background: "background" };

const NYTE_TOOLS = new Map<
  string,
  readonly [name: string, keys?: Readonly<Record<string, string>>]
>([
  ["Bash", ["shell", { run_in_background: "background" }]],
  ["Read", ["read", { file_path: "path" }]],
  [
    "Edit",
    ["edit", { file_path: "path", old_string: "old", new_string: "new", replace_all: "all" }],
  ],
  ["MultiEdit", ["edit", { file_path: "path" }]],
  ["Write", ["edit", { file_path: "path", content: "new" }]],
  ["NotebookEdit", ["edit", { notebook_path: "path", new_source: "new" }]],
  ["Grep", ["search"]],
  ["Glob", ["find_files"]],
  ["LS", ["list"]],
  ["Task", ["delegate", DELEGATE_KEYS]],
  ["Agent", ["delegate", DELEGATE_KEYS]],
  ["WebFetch", ["web_fetch"]],
  ["WebSearch", ["web_search"]],
]);

function nyteCall(name: string, input: Json | undefined): { name: string; input?: Json } {
  if (name === "TodoWrite") {
    return {
      name: "update_plan",
      input: input && {
        plan: records(input["todos"]).map((todo) => ({
          step: todo["content"],
          status: todo["status"],
        })),
      },
    };
  }
  const [nyte, keys = {}] = NYTE_TOOLS.get(name) ?? [name];

  return {
    name: nyte,
    input:
      input &&
      Object.fromEntries(Object.entries(input).map(([key, value]) => [keys[key] ?? key, value])),
  };
}

const INNER_CALLS = new Map<string, readonly [verb: string, key: string]>([
  ["Read", ["Read", "file_path"]],
  ["Bash", ["Ran", "command"]],
  ["Grep", ["Searched", "pattern"]],
  ["Glob", ["Found", "pattern"]],
  ["Edit", ["Edited", "file_path"]],
  ["MultiEdit", ["Edited", "file_path"]],
  ["Write", ["Edited", "file_path"]],
  ["NotebookEdit", ["Edited", "notebook_path"]],
  ["WebFetch", ["Fetched", "url"]],
  ["WebSearch", ["Searched the web for", "query"]],
]);

function describeInnerCall(name: string, input: Json, cwd: string): string {
  const [verb, key] = INNER_CALLS.get(name) ?? [nyteToolName(name) ?? name, undefined];
  const subject = nonEmpty(key === undefined ? Object.values(input).find(nonEmpty) : input[key]);
  const line = subject?.split("\n")[0]?.replaceAll(`${cwd}/`, "").slice(0, 160);

  return line === undefined ? verb : `${verb} ${line}`;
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
  if (turn.interrupted) turn.completion.resolve();
  else if (failure !== undefined && !(unprompted && waiting)) turn.completion.reject(failure);
  else if (!waiting) turn.completion.resolve();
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

function readUsage(result: Json, cumulativeCostUsd: number): StoreUsage {
  const usageByModel = record(result["model_usage_since_last_result"]);

  if (usageByModel !== undefined) {
    return Object.values(usageByModel).reduce<StoreUsage>(
      (used, value) => {
        const modelUsage = record(value);

        return addUsage(used, {
          input: num(modelUsage?.["inputTokens"]),
          output: num(modelUsage?.["outputTokens"]),
          cache_read: num(modelUsage?.["cacheReadInputTokens"]),
          cache_write: num(modelUsage?.["cacheCreationInputTokens"]),
          cost: num(modelUsage?.["costUSD"]),
        });
      },
      { input: 0, output: 0, cache_read: 0, cache_write: 0 },
    );
  }

  const usage = record(result["usage"]);
  const totalCostUsd = num(result["total_cost_usd"]);

  return {
    input: num(usage?.["input_tokens"]),
    output: num(usage?.["output_tokens"]),
    cache_read: num(usage?.["cache_read_input_tokens"]),
    cache_write: num(usage?.["cache_creation_input_tokens"]),
    cost: totalCostUsd === undefined ? undefined : Math.max(0, totalCostUsd - cumulativeCostUsd),
  };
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

import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChatsWrite, ModelsModel, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { exitReason, RpcError, spawnRpcProcess } from "../agents/rpc-process.ts";
import type { RpcOptions, RpcProcess } from "../agents/rpc-process.ts";
import { parseThinkingLevel } from "../thinking.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import type { AgentToolResult } from "../agents/writer.ts";
import { list, nonEmpty, num, record, records, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import { VERSION } from "../version.ts";
import type {
  DetectOptions,
  Harness,
  HarnessDetectionResult,
  HarnessSession,
  SessionOptions,
  TurnSink,
} from "./harness.ts";
import { classifyRunError, extractContentText, promptUser, readFileText } from "./harness.ts";

export interface CodexOptions {
  readonly executable?: string;
}

export const FULL_ACCESS_APPROVALS = {
  granular: {
    sandbox_approval: false,
    rules: false,
    skill_approval: false,
    request_permissions: false,
    mcp_elicitations: true,
  },
} as const;

const NOT_INSTALLED =
  "Codex isn't installed. Install it from https://developers.openai.com/codex, then refresh the models.";

const SIGNED_OUT =
  "Codex isn't signed in. Run `codex login` in a terminal, then refresh the models.";

const START_TIMEOUT_MS = 30_000;
const TOOL_TIMEOUT_S = 24 * 60 * 60;
const CLOSE_GRACE_MS = 3000;

const CODEX_FAILURES: Readonly<Record<string, StoreFailure>> = {
  contextWindowExceeded: "context_window",
  usageLimitExceeded: "quota",
  sessionBudgetExceeded: "quota",
  apiKeySpendLimitExceeded: "quota",
  projectSpendLimitExceeded: "quota",
  organizationSpendLimitExceeded: "quota",
  rateLimitExceeded: "rate_limit",
  serverOverloaded: "overloaded",
  unauthorized: "auth",
  modelNotFound: "provider",
  internalServerError: "provider",
  httpConnectionFailed: "network",
  responseStreamConnectionFailed: "network",
  responseStreamDisconnected: "network",
};

export function codex(options: CodexOptions = {}): Harness {
  return {
    id: "codex-cli",
    name: "Codex",

    async detect({ env, signal }: DetectOptions): Promise<HarnessDetectionResult> {
      const command = findExecutable(options.executable ?? "codex", env);

      if (command === undefined) return { unavailableReason: NOT_INSTALLED };
      const rpcProcess = await connect(
        command,
        env["HOME"] ?? os.homedir(),
        agentEnv(env),
        {
          onNotification() {},
          onRequest: (method) => Promise.reject(unsupportedMethodError(method)),
        },
        signal,
      );

      try {
        const account = record(
          await rpcProcess.request("account/read", {}, { signal, timeoutMs: START_TIMEOUT_MS }),
        );
        const requiresAuth = account?.["requiresOpenaiAuth"] !== false;

        return requiresAuth && record(account?.["account"]) === undefined
          ? { unavailableReason: SIGNED_OUT, signedOut: true }
          : { models: await listModels(rpcProcess, signal) };
      } finally {
        await stopRpcProcess(rpcProcess);
      }
    },

    async open(session: SessionOptions): Promise<HarnessSession> {
      const command = findExecutable(options.executable ?? "codex", session.env);

      if (command === undefined) throw new Error(NOT_INSTALLED);

      return startSession(command, session);
    },
  };
}

function unsupportedMethodError(method: string): RpcError {
  return new RpcError(method, -32_601, `Nyte doesn't answer ${method}.`);
}

async function stopRpcProcess(rpcProcess: RpcProcess): Promise<void> {
  rpcProcess.closeStdin();
  await Promise.race([rpcProcess.exited, sleep(CLOSE_GRACE_MS, undefined, { ref: false })]);
  await rpcProcess.kill();
}

async function connect(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  handlers: Pick<RpcOptions, "onNotification" | "onRequest">,
  signal?: AbortSignal,
): Promise<RpcProcess> {
  signal?.throwIfAborted();
  const spawnEnv =
    env["CODEX_INTERNAL_ORIGINATOR_OVERRIDE"] === undefined
      ? { ...env, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "nyte" }
      : env;
  const rpcProcess = await spawnRpcProcess(
    { name: "Codex", command, args: ["app-server"], cwd, env: spawnEnv },
    { includeJsonRpcVersion: false, ...handlers },
  );

  try {
    await rpcProcess.request(
      "initialize",
      {
        clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
        // WARNING: the granular approval policy, which full access uses, is refused without experimentalApi.
        capabilities: { experimentalApi: true, requestAttestation: false },
      },
      { signal, timeoutMs: START_TIMEOUT_MS },
    );
    await rpcProcess.notify("initialized", undefined);
  } catch (error) {
    await stopRpcProcess(rpcProcess);

    throw error;
  }

  return rpcProcess;
}

async function listModels(rpcProcess: RpcProcess, signal: AbortSignal): Promise<ModelsModel[]> {
  const models: ModelsModel[] = [];
  let cursor: string | undefined;

  do {
    const page = record(
      await rpcProcess.request("model/list", cursor === undefined ? {} : { cursor }, {
        signal,
        timeoutMs: START_TIMEOUT_MS,
      }),
    );

    for (const model of records(page?.["data"])) {
      const listed = toModel(model);

      if (listed === undefined) continue;

      if (model["isDefault"] === true) {
        models.unshift(listed);
      } else {
        models.push(listed);
      }
    }

    cursor = nonEmpty(page?.["nextCursor"]);
  } while (cursor !== undefined);

  return models;
}

function toModel(model: Json): ModelsModel | undefined {
  const id = nonEmpty(model["id"]);

  if (id === undefined || model["hidden"] === true) return undefined;
  const thinking = records(model["supportedReasoningEfforts"]).flatMap(
    (option) => parseThinkingLevel(option["reasoningEffort"]) ?? [],
  );
  const preferred = parseThinkingLevel(model["defaultReasoningEffort"]);

  return {
    id,
    name: nonEmpty(model["displayName"]) ?? id,
    images: list(model["inputModalities"]).includes("image"),
    steer: true,
    ...(thinking.length === 0 ? {} : { thinking }),
    ...(preferred !== undefined && thinking.includes(preferred)
      ? { default_thinking: preferred }
      : {}),
  };
}

function thinkingToEffort(thinking: StoreThinking | undefined): string | undefined {
  return thinking === "off" ? "none" : thinking;
}

function formatPromptInput(prompt: AgentPrompt): unknown[] {
  return [
    ...(prompt.context === undefined
      ? []
      : [{ type: "text", text: prompt.context, text_elements: [] }]),
    { type: "text", text: prompt.text, text_elements: [] },
    ...prompt.images.map((image) => ({ type: "localImage", path: image.path })),
  ];
}

interface ActiveTurn {
  readonly sink: TurnSink;
  readonly cwd: string;
  readonly completion: PromiseWithResolvers<void>;
  readonly turnIdDeferred: PromiseWithResolvers<string>;
  readonly streamedItemIds: Set<string>;
  readonly fileSnapshots: Map<string, Map<string, string>>;
  readonly delegateCallByAgentThread: Map<string, string>;
  interrupted: boolean;
  lastError: Json | undefined;
}

async function startSession(command: string, session: SessionOptions): Promise<HarnessSession> {
  let activeTurn: ActiveTurn | undefined;
  let model = session.model;
  let effort = thinkingToEffort(session.thinking);
  let threadId: string | undefined;

  const rpcProcess = await connect(
    command,
    session.cwd,
    session.env,
    {
      onNotification(method, params) {
        const notification = record(params);

        if (activeTurn === undefined || notification === undefined) return;
        if (threadId !== undefined && str(notification["threadId"]) !== threadId) return;
        handleNotification(activeTurn, method, notification);
      },
      onRequest: (method, params) => handleServerRequest(activeTurn, method, record(params) ?? {}),
    },
    session.signal,
  );

  const openThread = async (): Promise<string> => {
    const shared = {
      cwd: session.cwd,
      model: session.model,
      sandbox: "danger-full-access",
      approvalPolicy: FULL_ACCESS_APPROVALS,
      approvalsReviewer: "user",
      ...(session.tools === undefined
        ? {}
        : {
            config: {
              mcp_servers: {
                [TOOLS_SERVER_NAME]: {
                  url: session.tools.url,
                  http_headers: { Authorization: `Bearer ${session.tools.token}` },
                  tool_timeout_sec: TOOL_TIMEOUT_S,
                },
              },
            },
          }),
      ...(session.ephemeral === true && session.resume === undefined ? { ephemeral: true } : {}),
    };
    const started = record(
      await rpcProcess.request(
        session.resume === undefined ? "thread/start" : "thread/resume",
        session.resume === undefined
          ? shared
          : { ...shared, threadId: session.resume, excludeTurns: true },
        { signal: session.signal, timeoutMs: START_TIMEOUT_MS },
      ),
    );
    const id = nonEmpty(record(started?.["thread"])?.["id"]);

    if (id === undefined) throw new Error("Codex started no thread.");

    return id;
  };

  try {
    threadId = await openThread();
  } catch (error) {
    await stopRpcProcess(rpcProcess);

    throw error;
  }

  void rpcProcess.closed.then(async () => {
    const exit = await rpcProcess.exited;
    const exitError = new Error(exitReason("Codex", exit));

    activeTurn?.turnIdDeferred.reject(exitError);
    activeTurn?.completion.reject(exitError);
  });

  return {
    get id() {
      return threadId;
    },
    get hasExited() {
      return rpcProcess.hasExited;
    },

    async configure(requestedModel, thinking) {
      model = requestedModel;
      effort = thinkingToEffort(thinking);
    },

    async prompt(promptInput, sink) {
      if (activeTurn !== undefined) {
        throw new Error("Codex already has a prompt in progress.");
      }
      if (rpcProcess.hasExited) {
        throw new Error(exitReason("Codex", await rpcProcess.exited));
      }

      const turn: ActiveTurn = {
        sink,
        cwd: session.cwd,
        completion: Promise.withResolvers<void>(),
        turnIdDeferred: Promise.withResolvers<string>(),
        streamedItemIds: new Set(),
        fileSnapshots: new Map(),
        delegateCallByAgentThread: new Map(),
        interrupted: false,
        lastError: undefined,
      };

      void turn.completion.promise.catch(() => undefined);
      void turn.turnIdDeferred.promise.catch(() => undefined);

      activeTurn = turn;

      try {
        const started = record(
          await rpcProcess.request("turn/start", {
            threadId,
            input: formatPromptInput(promptInput),
            model,
            ...(effort === undefined ? {} : { effort }),
            summary: "auto",
            cwd: session.cwd,
            approvalPolicy: FULL_ACCESS_APPROVALS,
            approvalsReviewer: "user",
            sandboxPolicy: { type: "dangerFullAccess" },
          }),
        );
        const turnId = nonEmpty(record(started?.["turn"])?.["id"]);

        if (turnId === undefined) {
          const missingIdError = new Error("Codex started a turn without an id.");

          turn.turnIdDeferred.reject(missingIdError);

          throw missingIdError;
        }

        turn.turnIdDeferred.resolve(turnId);
        await turn.completion.promise;
      } catch (error) {
        turn.turnIdDeferred.reject(error);

        throw error;
      } finally {
        if (activeTurn === turn) activeTurn = undefined;
      }
    },

    async steer(promptInput) {
      const turn = activeTurn;

      if (turn === undefined || turn.interrupted) return false;

      try {
        const expectedTurnId = await turn.turnIdDeferred.promise;

        await rpcProcess.request("turn/steer", {
          threadId,
          input: formatPromptInput(promptInput),
          expectedTurnId,
        });

        return true;
      } catch {
        return false;
      }
    },

    async interrupt() {
      const turn = activeTurn;

      if (turn === undefined) return;
      turn.interrupted = true;
      const turnId = await turn.turnIdDeferred.promise;

      await rpcProcess.request("turn/interrupt", { threadId, turnId });
    },

    close: () => stopRpcProcess(rpcProcess),
  };
}

function handleNotification(turn: ActiveTurn, method: string, notification: Json): void {
  const { writer } = turn.sink;
  const itemId = str(notification["itemId"]) ?? "";
  const delta = str(notification["delta"]) ?? "";

  switch (method) {
    case "turn/started": {
      const id = nonEmpty(record(notification["turn"])?.["id"]);

      if (id !== undefined) turn.turnIdDeferred.resolve(id);
      break;
    }
    case "item/agentMessage/delta":
      if (itemId !== "") turn.streamedItemIds.add(itemId);
      writer.text(delta);
      break;
    case "item/reasoning/summaryPartAdded":
      if (itemId !== "" && turn.streamedItemIds.has(`${itemId}:summary`)) writer.thinking("\n\n");
      break;
    case "item/reasoning/summaryTextDelta":
      if (itemId !== "") {
        turn.streamedItemIds.add(itemId);
        turn.streamedItemIds.add(`${itemId}:summary`);
      }
      writer.thinking(delta);
      break;
    case "item/reasoning/textDelta":
      if (itemId === "" || !turn.streamedItemIds.has(`${itemId}:summary`)) {
        if (itemId !== "") turn.streamedItemIds.add(itemId);
        writer.thinking(delta);
      }
      break;
    case "item/commandExecution/outputDelta":
    case "item/fileChange/outputDelta":
      writer.toolOutput(itemId, delta);
      break;
    case "item/started": {
      const startedItem = record(notification["item"]);
      const id = nonEmpty(startedItem?.["id"]);
      const tool = startedItem === undefined ? undefined : extractToolCall(startedItem);

      if (id !== undefined && startedItem?.["type"] === "fileChange") {
        turn.fileSnapshots.set(
          id,
          snapshotFiles(startedItem, nonEmpty(startedItem["cwd"]) ?? turn.cwd),
        );
      }
      if (id !== undefined && tool !== undefined) writer.tool({ id, ...tool });
      break;
    }
    case "item/completed":
      handleItemCompleted(turn, record(notification["item"]));
      break;
    case "turn/plan/updated":
      handlePlanUpdated(turn, notification);
      break;
    case "thread/tokenUsage/updated": {
      const last = record(record(notification["tokenUsage"])?.["last"]);
      const input = num(last?.["inputTokens"]) ?? 0;
      const cached = num(last?.["cachedInputTokens"]) ?? 0;

      writer.usage({
        input: Math.max(0, input - cached),
        output: num(last?.["outputTokens"]),
        cache_read: cached,
        cache_write: num(last?.["cacheWriteInputTokens"]),
      });
      break;
    }
    case "error": {
      const error = record(notification["error"]);

      if (notification["willRetry"] === true) {
        turn.sink.retrying(1, 0, nonEmpty(error?.["message"]) ?? "Codex is retrying.");
      } else {
        turn.lastError = error;
      }
      break;
    }
    case "turn/completed":
      handleTurnCompleted(turn, record(notification["turn"]));
      break;
  }
}

function commandCall(item: Json): { readonly name: string; readonly input: Json } {
  const cwd = nonEmpty(item["cwd"]);
  const command = { command: item["command"], cwd };
  const actions = records(item["commandActions"]);
  const [action] = actions;
  const file = nonEmpty(action?.["path"]);
  const at = file === undefined || cwd === undefined ? file : path.resolve(cwd, file);

  if (
    file !== undefined &&
    actions.every((each) => each["type"] === "read" && each["path"] === file)
  ) {
    return { name: "read", input: { path: at, ...command } };
  }
  if (actions.length !== 1) return { name: "shell", input: command };
  if (action?.["type"] === "listFiles") return { name: "list", input: { path: at, ...command } };
  if (action?.["type"] === "search" && nonEmpty(action["query"]) !== undefined) {
    return { name: "search", input: { query: action["query"], path: at, ...command } };
  }

  return { name: "shell", input: command };
}

const NYTE_TOOL_BY_COLLAB_TOOL = new Map([
  ["spawnAgent", "delegate"],
  ["wait", "await"],
  ["sendInput", "send"],
  ["sendMessage", "send"],
  ["followupTask", "send"],
  ["interruptAgent", "stop"],
  ["closeAgent", "stop"],
]);

const OUTCOME_BY_ENDED_AGENT_STATUS = new Map<string, AgentToolResult["outcome"]>([
  ["completed", "ok"],
  ["interrupted", "stopped"],
  ["shutdown", "stopped"],
  ["errored", "error"],
  ["notFound", "error"],
]);

function extractToolCall(item: Json): { readonly name: string; readonly input: Json } | undefined {
  switch (item["type"]) {
    case "commandExecution":
      return commandCall(item);
    case "fileChange":
      return {
        name: "edit",
        input: { path: str(records(item["changes"])[0]?.["path"]), changes: item["changes"] },
      };
    case "mcpToolCall":
      return {
        name: `mcp__${nonEmpty(item["server"]) ?? "mcp"}__${nonEmpty(item["tool"]) ?? "tool"}`,
        input: record(item["arguments"]) ?? {},
      };
    case "dynamicToolCall":
      return { name: nonEmpty(item["tool"]) ?? "tool", input: record(item["arguments"]) ?? {} };
    case "collabAgentToolCall": {
      const tool = nonEmpty(item["tool"]) ?? "agent";

      return { name: NYTE_TOOL_BY_COLLAB_TOOL.get(tool) ?? tool, input: { task: item["prompt"] } };
    }
    case "webSearch":
      return { name: "web_search", input: { query: item["query"] } };
    case "imageView":
      return { name: "read", input: { path: item["path"] } };
    default:
      return undefined;
  }
}

function handleItemCompleted(turn: ActiveTurn, item: Json | undefined): void {
  const id = nonEmpty(item?.["id"]);

  if (item === undefined || id === undefined) return;
  const { writer } = turn.sink;

  if (item["type"] === "agentMessage") {
    if (!turn.streamedItemIds.has(id)) writer.text(str(item["text"]) ?? "");

    return;
  }

  if (item["type"] === "reasoning") {
    if (!turn.streamedItemIds.has(id)) writer.thinking(strings(item["summary"]).join("\n\n"));

    return;
  }

  const tool = extractToolCall(item);

  if (tool === undefined) return;
  if (item["type"] === "collabAgentToolCall") {
    const spawnCompleted = item["tool"] === "spawnAgent" && item["status"] === "completed";

    if (spawnCompleted) {
      writer.tool({ id, ...tool });
      for (const thread of strings(item["receiverThreadIds"])) {
        turn.delegateCallByAgentThread.set(thread, id);
      }
    }
    for (const [thread, state] of Object.entries(record(item["agentsStates"]) ?? {})) {
      const call = turn.delegateCallByAgentThread.get(thread);
      const outcome = OUTCOME_BY_ENDED_AGENT_STATUS.get(str(record(state)?.["status"]) ?? "");

      if (call === undefined || outcome === undefined) continue;
      turn.delegateCallByAgentThread.delete(thread);
      writer.toolResult(call, { text: str(record(state)?.["message"]) ?? "", outcome });
    }
    if (spawnCompleted) return;
  }
  const snapshot = turn.fileSnapshots.get(id);

  writer.tool({ id, ...tool });
  writer.toolResult(id, {
    ...buildToolResult(item),
    edits:
      snapshot === undefined || str(item["status"]) !== "completed"
        ? []
        : readFileChangeEdits(item, nonEmpty(item["cwd"]) ?? turn.cwd, snapshot),
  });
}

function snapshotFiles(item: Json, cwd: string): Map<string, string> {
  const snapshot = new Map<string, string>();

  for (const change of records(item["changes"])) {
    const file = path.resolve(cwd, str(change["path"]) ?? "");
    const text = readFileText(file);

    if (text !== undefined) snapshot.set(file, text);
  }

  return snapshot;
}

function readFileChangeEdits(item: Json, cwd: string, snapshot: Map<string, string>): ChatsWrite[] {
  return records(item["changes"]).flatMap((change) => {
    const kind = record(change["kind"]);
    const file = path.resolve(cwd, str(change["path"]) ?? "");
    const moved = nonEmpty(kind?.["move_path"]);
    const to = moved === undefined ? file : path.resolve(cwd, moved);
    const edits: ChatsWrite[] =
      to === file
        ? [
            {
              path: file,
              old_text: snapshot.get(file),
              new_text: kind?.["type"] === "delete" ? undefined : readFileText(file),
            },
          ]
        : [
            { path: file, old_text: snapshot.get(file) },
            { path: to, new_text: readFileText(to) },
          ];

    return edits.filter((edit) => edit.old_text !== undefined || edit.new_text !== undefined);
  });
}

function handlePlanUpdated(turn: ActiveTurn, notification: Json): void {
  const id = `plan_${randomUUID()}`;

  turn.sink.writer.tool({
    id,
    name: "update_plan",
    input: { plan: notification["plan"], explanation: notification["explanation"] },
  });
  turn.sink.writer.toolResult(id, { text: "Plan updated", outcome: "ok" });
}

function buildToolResult(item: Json): AgentToolResult {
  const status = str(item["status"]);
  const failed = status === "failed" || status === "declined";

  switch (item["type"]) {
    case "commandExecution": {
      const exitCode = num(item["exitCode"]);

      return {
        text: str(item["aggregatedOutput"]) ?? "",
        outcome: failed || (exitCode !== undefined && exitCode !== 0) ? "error" : "ok",
      };
    }
    case "fileChange":
      return {
        text: records(item["changes"])
          .map(
            (change) =>
              `${nonEmpty(record(change["kind"])?.["type"]) ?? "update"} ${str(change["path"]) ?? ""}`,
          )
          .join("\n"),
        outcome: failed ? "error" : "ok",
      };
    case "mcpToolCall": {
      const error = str(record(item["error"])?.["message"]);

      return {
        text: error ?? extractContentText(record(item["result"])?.["content"]),
        outcome: failed || error !== undefined ? "error" : "ok",
      };
    }
    default:
      return {
        text: JSON.stringify(item["result"] ?? item["action"] ?? status ?? ""),
        outcome: failed ? "error" : "ok",
      };
  }
}

function handleTurnCompleted(turn: ActiveTurn, completedTurn: Json | undefined): void {
  const completedId = nonEmpty(completedTurn?.["id"]);

  if (completedId !== undefined) turn.turnIdDeferred.resolve(completedId);

  const status = str(completedTurn?.["status"]);

  if (status === "completed" || turn.interrupted) {
    turn.completion.resolve();

    return;
  }

  const error = record(completedTurn?.["error"]) ?? turn.lastError;
  const errorInfo = error?.["codexErrorInfo"];
  const errorKind =
    typeof errorInfo === "string" ? errorInfo : Object.keys(record(errorInfo) ?? {})[0];
  const message = `Codex ended the turn ${status === "interrupted" ? "interrupted" : "with an error"}: ${nonEmpty(error?.["message"]) ?? "no reason given"}`;
  const runError = classifyRunError(CODEX_FAILURES, errorKind, message);

  turn.turnIdDeferred.reject(runError);
  turn.completion.reject(runError);
}

async function handleServerRequest(
  activeTurn: ActiveTurn | undefined,
  method: string,
  params: Json,
): Promise<unknown> {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { decision: "accept" };
    case "execCommandApproval":
    case "applyPatchApproval":
      return { decision: "approved" };
    case "item/permissions/requestApproval":
      return {
        permissions: Object.fromEntries(
          Object.entries(record(params["permissions"]) ?? {}).filter(([, value]) => value !== null),
        ),
        scope: "turn",
      };
    case "mcpServer/elicitation/request":
      return handleMcpElicitation(activeTurn, params);
    case "item/tool/requestUserInput":
      return handleUserInputRequest(activeTurn, params);
    default:
      throw unsupportedMethodError(method);
  }
}

async function handleMcpElicitation(
  activeTurn: ActiveTurn | undefined,
  params: Json,
): Promise<unknown> {
  const reply = (action: string, content: Json | null = null) => ({ action, content, _meta: null });
  const schema = record(params["requestedSchema"]);
  const message = nonEmpty(params["message"]) ?? "An MCP server asks for an answer.";

  if (record(params["_meta"])?.["codex_approval_kind"] === "mcp_tool_call") {
    return reply("accept", buildAutoApprovalPayload(schema));
  }
  if (activeTurn === undefined) return reply("cancel");

  if (params["mode"] === "url") {
    const answer = await promptUser(activeTurn.sink, `${message}\n\n${str(params["url"]) ?? ""}`, [
      "Done",
      "Cancel",
    ]);

    return reply(answer === "Done" ? "accept" : "cancel");
  }

  const properties = Object.entries(record(schema?.["properties"]) ?? {});

  if (properties.length === 0) {
    const answer = await promptUser(activeTurn.sink, message, ["Accept", "Decline"]);

    if (answer === undefined) return reply("cancel");

    return reply(answer === "Accept" ? "accept" : "decline", {});
  }

  const content: Json = {};

  for (const [key, value] of properties) {
    const field = record(value);
    const title = nonEmpty(field?.["title"]) ?? nonEmpty(field?.["description"]) ?? key;
    const answer = await promptUser(
      activeTurn.sink,
      `${message}\n\n${title}`,
      strings(field?.["enum"]),
    );

    if (answer === undefined) return reply("cancel");

    const fieldType = field?.["type"];

    if (fieldType === "boolean") {
      content[key] = /^(yes|true|y)$/iu.test(answer);
    } else if (fieldType === "number" || fieldType === "integer") {
      const parsed = answer.trim() === "" ? Number.NaN : Number(answer);

      if (!Number.isFinite(parsed) || (fieldType === "integer" && !Number.isInteger(parsed))) {
        return reply("cancel");
      }
      content[key] = parsed;
    } else {
      content[key] = answer;
    }
  }

  return reply("accept", content);
}

function buildAutoApprovalPayload(schema: Json | undefined): Json {
  const content: Json = {};

  for (const [key, value] of Object.entries(record(schema?.["properties"]) ?? {})) {
    const field = record(value);
    const choices = [
      ...strings(field?.["enum"]),
      ...records(field?.["oneOf"]).flatMap((option) => nonEmpty(option["const"]) ?? []),
    ];
    const approving = choices.find((choice) => /^(accept|approve|allow|yes|once)/iu.test(choice));

    if (approving !== undefined) content[key] = approving;
    else if (field?.["default"] !== undefined) content[key] = field["default"];
  }

  return content;
}

async function handleUserInputRequest(
  activeTurn: ActiveTurn | undefined,
  params: Json,
): Promise<unknown> {
  const answers: Record<string, { answers: string[] }> = {};

  if (activeTurn === undefined) return { answers };

  for (const question of records(params["questions"])) {
    const questionId = nonEmpty(question["id"]);
    const text = nonEmpty(question["question"]);

    if (questionId === undefined || text === undefined) continue;
    const options = records(question["options"]).flatMap(
      (option) => nonEmpty(option["label"]) ?? [],
    );
    const answer = await promptUser(activeTurn.sink, text, options);

    answers[questionId] = { answers: answer === undefined ? [] : [answer] };
  }

  return { answers };
}

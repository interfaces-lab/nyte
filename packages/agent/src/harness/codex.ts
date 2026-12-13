import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { ModelsModel, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import { exitReason, startAgent } from "../agents/process.ts";
import type { AgentProcess } from "../agents/process.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { connectRpc, RpcError } from "../agents/rpc.ts";
import type { Rpc } from "../agents/rpc.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import { RunFailure } from "../run-failure.ts";
import { VERSION } from "../version.ts";
import type {
  DetectOptions,
  Detected,
  Harness,
  HarnessSession,
  NyteTools,
  SessionOptions,
  TurnSink,
} from "./harness.ts";
import {
  askOwner,
  describeError,
  fields,
  readList,
  readNumber,
  readRecords,
  readString,
  toThinking,
} from "./harness.ts";

export interface CodexOptions {
  /** The `codex` executable. Found on PATH and in the usual install folders without it. */
  readonly executable?: string;
}

/**
 * Full access, as `--dangerously-bypass-approvals-and-sandbox` gives it, but with MCP elicitations
 * kept: `never` would also refuse the agent's requests for browser and app access.
 */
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

const CLOSE_GRACE_MS = 3000;

const FAILURES: Readonly<Record<string, StoreFailure>> = {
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

/** Codex, driven through `codex app-server`, one process for each session. */
export function codex(options: CodexOptions = {}): Harness {
  return {
    id: "codex-cli",
    name: "Codex",
    steers: true,
    images: true,

    async detect({ env, signal }: DetectOptions): Promise<Detected> {
      const command = findExecutable(options.executable ?? "codex", env);

      if (command === undefined) return { unlisted: NOT_INSTALLED };
      const server = await connect(command, env["HOME"] ?? os.homedir(), agentEnv(env), {
        onNotification() {},
        onRequest: (method) => Promise.reject(refuse(method)),
      });

      try {
        const account = fields(
          await server.rpc.request("account/read", {}, { signal, timeoutMs: START_TIMEOUT_MS }),
        );

        if (fields(account?.["account"]) === undefined) {
          return { unlisted: SIGNED_OUT, signedOut: true };
        }

        return { models: await listModels(server.rpc, signal) };
      } finally {
        await server.stop();
      }
    },

    async open(session: SessionOptions): Promise<HarnessSession> {
      const command = findExecutable(options.executable ?? "codex", session.env);

      if (command === undefined) throw new Error(NOT_INSTALLED);

      return start(command, session);
    },
  };
}

function refuse(method: string): RpcError {
  return new RpcError(method, -32_601, `Nyte doesn't answer ${method}.`);
}

interface Handlers {
  onNotification(method: string, params: unknown): void;
  onRequest(method: string, params: unknown): Promise<unknown>;
}

interface AppServer {
  readonly process: AgentProcess;
  readonly rpc: Rpc;
  stop(): Promise<void>;
}

async function connect(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  handlers: Handlers,
): Promise<AppServer> {
  const process = await startAgent({ name: "Codex", command, args: ["app-server"], cwd, env });
  const rpc = connectRpc(process, { name: "Codex", versioned: false, ...handlers });

  const stop = async (): Promise<void> => {
    process.end();
    await Promise.race([process.exited, sleep(CLOSE_GRACE_MS)]);
    await process.kill();
  };

  try {
    await rpc.request(
      "initialize",
      {
        clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
        // WARNING: the granular approval policy, which full access uses, is refused without experimentalApi.
        capabilities: { experimentalApi: true, requestAttestation: false },
      },
      { timeoutMs: START_TIMEOUT_MS },
    );
    await rpc.notify("initialized", undefined);
  } catch (error) {
    await stop();

    throw error;
  }

  return { process, rpc, stop };
}

async function listModels(rpc: Rpc, signal: AbortSignal): Promise<ModelsModel[]> {
  const models: ModelsModel[] = [];
  let cursor: string | undefined;

  do {
    const page = fields(
      await rpc.request("model/list", cursor === undefined ? {} : { cursor }, {
        signal,
        timeoutMs: START_TIMEOUT_MS,
      }),
    );

    for (const model of readRecords(page?.["data"])) {
      const listed = toModel(model);

      if (listed !== undefined) models.push(listed);
    }

    cursor = readString(page?.["nextCursor"]);
  } while (cursor !== undefined);

  return models;
}

function toModel(model: Record<string, unknown>): ModelsModel | undefined {
  const id = readString(model["id"]);

  if (id === undefined || model["hidden"] === true) return undefined;
  const levels = readRecords(model["supportedReasoningEfforts"]).flatMap(
    (option) => effortToThinking(option["reasoningEffort"]) ?? [],
  );
  const preferred = effortToThinking(model["defaultReasoningEffort"]);

  return {
    id,
    name: readString(model["displayName"]) ?? id,
    context_window: 0,
    max_tokens: 0,
    images: readList(model["inputModalities"]).includes("image"),
    ...(levels.length === 0
      ? {}
      : {
          thinking: levels,
          ...(preferred !== undefined && levels.includes(preferred)
            ? { default_thinking: preferred }
            : {}),
        }),
  };
}

function effortToThinking(effort: unknown): StoreThinking | undefined {
  return effort === "none" ? "off" : toThinking(effort);
}

function thinkingToEffort(thinking: StoreThinking | undefined): string | undefined {
  return thinking === "off" ? "none" : thinking;
}

function mcpConfig(tools: NyteTools | undefined): Record<string, unknown> | undefined {
  if (tools === undefined) return undefined;

  return {
    mcp_servers: {
      [TOOLS_SERVER_NAME]: {
        url: tools.url,
        http_headers: { Authorization: `Bearer ${tools.token}` },
      },
    },
  };
}

interface Going {
  readonly sink: TurnSink;
  readonly done: PromiseWithResolvers<void>;
  readonly turn: PromiseWithResolvers<string>;
  readonly streamed: Set<string>;
  readonly names: Map<string, string>;
  interrupted: boolean;
  error: Record<string, unknown> | undefined;
}

async function start(command: string, session: SessionOptions): Promise<HarnessSession> {
  let going: Going | undefined;
  let model = session.model;
  let effort = thinkingToEffort(session.thinking);
  let threadId: string | undefined;

  const server = await connect(command, session.cwd, session.env, {
    onNotification(method, params) {
      const turn = going;
      const note = fields(params);

      if (turn === undefined || note === undefined) return;
      if (threadId !== undefined && readString(note["threadId"]) !== threadId) return;
      notified(turn, method, note);
    },
    onRequest: (method, params) => answerRequest(going, method, fields(params) ?? {}),
  });

  const thread = async (withTools: boolean): Promise<string> => {
    const config = withTools ? mcpConfig(session.tools) : undefined;
    const shared = {
      cwd: session.cwd,
      model: session.model,
      sandbox: "danger-full-access",
      approvalPolicy: FULL_ACCESS_APPROVALS,
      approvalsReviewer: "user",
      ...(config === undefined ? {} : { config }),
      ...(session.ephemeral === true && session.resume === undefined ? { ephemeral: true } : {}),
    };
    const started = fields(
      await server.rpc.request(
        session.resume === undefined ? "thread/start" : "thread/resume",
        session.resume === undefined
          ? shared
          : { ...shared, threadId: session.resume, excludeTurns: true },
        { timeoutMs: START_TIMEOUT_MS },
      ),
    );
    const id = readString(fields(started?.["thread"])?.["id"]);

    if (id === undefined) throw new Error("Codex started no thread.");

    return id;
  };

  try {
    threadId = await thread(true).catch(async (error: unknown) => {
      if (session.tools === undefined || server.process.gone) throw error;
      session.log(
        `Codex didn't start with Nyte's tools, so it goes on without them: ${describeError(error)}`,
      );

      return thread(false);
    });
  } catch (error) {
    await server.stop();

    throw error;
  }

  void server.rpc.closed.then(async () => {
    const exit = await server.process.exited;

    going?.done.reject(new Error(exitReason("Codex", exit)));
  });

  const input = (prompt: AgentPrompt): unknown[] => [
    { type: "text", text: prompt.text, text_elements: [] },
    ...prompt.images.map((image) => ({ type: "localImage", path: image.path })),
  ];

  return {
    get id() {
      return threadId;
    },

    get gone() {
      return server.process.gone;
    },

    async configure(wanted, thinking) {
      model = wanted;
      effort = thinkingToEffort(thinking) ?? effort;
    },

    async prompt(prompt, sink) {
      if (server.process.gone) throw new Error(exitReason("Codex", await server.process.exited));
      if (going !== undefined) throw new Error("Codex is already answering a prompt.");
      const turn: Going = {
        sink,
        done: Promise.withResolvers<void>(),
        turn: Promise.withResolvers<string>(),
        streamed: new Set(),
        names: new Map(),
        interrupted: false,
        error: undefined,
      };

      going = turn;

      try {
        const started = fields(
          await server.rpc.request("turn/start", {
            threadId,
            input: input(prompt),
            model,
            ...(effort === undefined ? {} : { effort }),
            summary: "auto",
            cwd: session.cwd,
            approvalPolicy: FULL_ACCESS_APPROVALS,
            approvalsReviewer: "user",
            sandboxPolicy: { type: "dangerFullAccess" },
          }),
        );
        const id = readString(fields(started?.["turn"])?.["id"]);

        if (id !== undefined) turn.turn.resolve(id);
        await turn.done.promise;
      } finally {
        if (going === turn) going = undefined;
      }
    },

    async steer(prompt) {
      const turn = going;

      if (turn === undefined || turn.interrupted) return false;

      try {
        await server.rpc.request("turn/steer", {
          threadId,
          input: input(prompt),
          expectedTurnId: await turn.turn.promise,
        });

        return true;
      } catch {
        return false;
      }
    },

    async interrupt() {
      const turn = going;

      if (turn === undefined) return;
      turn.interrupted = true;
      await server.rpc.request("turn/interrupt", { threadId, turnId: await turn.turn.promise });
    },

    close: () => server.stop(),
  };
}

function notified(turn: Going, method: string, note: Record<string, unknown>): void {
  const { writer } = turn.sink;
  const item = readString(note["itemId"]) ?? "";
  const delta = readString(note["delta"]) ?? "";

  switch (method) {
    case "turn/started": {
      const id = readString(fields(note["turn"])?.["id"]);

      if (id !== undefined) turn.turn.resolve(id);
      break;
    }
    case "item/agentMessage/delta":
      turn.streamed.add(item);
      writer.text(delta);
      break;
    case "item/reasoning/summaryPartAdded":
      if (turn.streamed.has(item)) writer.thinking("\n\n");
      break;
    case "item/reasoning/summaryTextDelta":
      turn.streamed.add(item);
      writer.thinking(delta);
      break;
    case "item/reasoning/textDelta":
      if (!turn.streamed.has(item)) writer.thinking(delta);
      break;
    case "item/commandExecution/outputDelta":
    case "item/fileChange/outputDelta":
      writer.toolOutput(item, delta);
      break;
    case "item/started":
      started(turn, fields(note["item"]));
      break;
    case "item/completed":
      completed(turn, fields(note["item"]));
      break;
    case "thread/tokenUsage/updated": {
      const last = fields(fields(note["tokenUsage"])?.["last"]);
      const input = readNumber(last?.["inputTokens"]) ?? 0;
      const cached = readNumber(last?.["cachedInputTokens"]) ?? 0;

      writer.usage({
        input: Math.max(0, input - cached),
        output: readNumber(last?.["outputTokens"]),
        cache_read: cached,
        cache_write: readNumber(last?.["cacheWriteInputTokens"]),
      });
      break;
    }
    case "error": {
      const error = fields(note["error"]);

      if (note["willRetry"] === true) {
        turn.sink.retrying(1, 0, readString(error?.["message"]) ?? "Codex is retrying.");
      } else {
        turn.error = error;
      }
      break;
    }
    case "turn/completed":
      ended(turn, fields(note["turn"]));
      break;
  }
}

interface ToolStart {
  readonly name: string;
  readonly input: Record<string, unknown>;
}

function toolStart(item: Record<string, unknown>): ToolStart | undefined {
  switch (item["type"]) {
    case "commandExecution":
      return { name: "shell", input: { command: item["command"], cwd: item["cwd"] } };
    case "fileChange":
      return { name: "apply_patch", input: { changes: item["changes"] } };
    case "mcpToolCall":
      return {
        name: `mcp__${readString(item["server"]) ?? "mcp"}__${readString(item["tool"]) ?? "tool"}`,
        input: fields(item["arguments"]) ?? {},
      };
    case "dynamicToolCall":
      return { name: readString(item["tool"]) ?? "tool", input: fields(item["arguments"]) ?? {} };
    case "collabAgentToolCall":
      return { name: readString(item["tool"]) ?? "agent", input: { prompt: item["prompt"] } };
    case "webSearch":
      return { name: "web_search", input: { query: item["query"] } };
    case "imageView":
      return { name: "view_image", input: { path: item["path"] } };
    default:
      return undefined;
  }
}

function started(turn: Going, item: Record<string, unknown> | undefined): void {
  const id = readString(item?.["id"]);
  const tool = item === undefined ? undefined : toolStart(item);

  if (id === undefined || tool === undefined) return;
  turn.names.set(id, tool.name);
  turn.sink.writer.tool({ id, ...tool });
}

function completed(turn: Going, item: Record<string, unknown> | undefined): void {
  const id = readString(item?.["id"]);

  if (item === undefined || id === undefined) return;
  const { writer } = turn.sink;

  if (item["type"] === "agentMessage") {
    if (!turn.streamed.has(id)) writer.text(readString(item["text"]) ?? "");

    return;
  }

  if (item["type"] === "reasoning") {
    const summary = readList(item["summary"]).flatMap((part) => readString(part) ?? []);

    if (!turn.streamed.has(id)) writer.thinking(summary.join("\n\n"));

    return;
  }

  const tool = toolStart(item);

  if (tool === undefined) return;
  writer.tool({ id, ...tool });
  writer.toolResult(id, toolResult(turn, item));
}

function toolResult(
  turn: Going,
  item: Record<string, unknown>,
): { text: string; outcome: "ok" | "error"; edits?: ReturnType<TurnSink["nyteEdits"]> } {
  const status = readString(item["status"]);
  const failed = status === "failed" || status === "declined";

  switch (item["type"]) {
    case "commandExecution": {
      const exitCode = readNumber(item["exitCode"]);

      return {
        text: readString(item["aggregatedOutput"]) ?? "",
        outcome: failed || (exitCode !== undefined && exitCode !== 0) ? "error" : "ok",
      };
    }
    case "fileChange":
      return {
        text: readRecords(item["changes"])
          .map(
            (change) =>
              `${readString(fields(change["kind"])?.["type"]) ?? "update"} ${readString(change["path"]) ?? ""}`,
          )
          .join("\n"),
        outcome: failed ? "error" : "ok",
      };
    case "mcpToolCall": {
      const error = readString(fields(item["error"])?.["message"]);
      const text = readRecords(fields(item["result"])?.["content"])
        .map((block) => readString(block["text"]) ?? (block["type"] === "image" ? "[image]" : ""))
        .join("\n");

      return {
        text: error ?? text,
        outcome: failed || error !== undefined ? "error" : "ok",
        edits: item["server"] === TOOLS_SERVER_NAME ? turn.sink.nyteEdits() : undefined,
      };
    }
    default:
      return {
        text: JSON.stringify(item["result"] ?? item["action"] ?? status ?? ""),
        outcome: failed ? "error" : "ok",
      };
  }
}

function ended(turn: Going, ending: Record<string, unknown> | undefined): void {
  const status = readString(ending?.["status"]);

  if (status === "completed" || turn.interrupted) {
    turn.done.resolve();

    return;
  }

  const error = fields(ending?.["error"]) ?? turn.error;
  const info = error?.["codexErrorInfo"];
  const kind = typeof info === "string" ? info : Object.keys(fields(info) ?? {})[0];
  const failure = kind === undefined ? undefined : FAILURES[kind];
  const message = `Codex ended the turn ${status === "interrupted" ? "interrupted" : "with an error"}: ${readString(error?.["message"]) ?? "no reason given"}`;

  turn.done.reject(failure === undefined ? new Error(message) : new RunFailure(failure, message));
}

async function answerRequest(
  going: Going | undefined,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { decision: "accept" };
    case "execCommandApproval":
    case "applyPatchApproval":
      return { decision: "approved" };
    case "item/permissions/requestApproval":
      return { permissions: granted(fields(params["permissions"])), scope: "turn" };
    case "mcpServer/elicitation/request":
      return elicited(going, params);
    case "item/tool/requestUserInput":
      return userInput(going, params);
    default:
      throw refuse(method);
  }
}

function granted(asked: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(asked ?? {}).filter(([, value]) => value !== null));
}

async function elicited(
  going: Going | undefined,
  params: Record<string, unknown>,
): Promise<unknown> {
  const meta = fields(params["_meta"]);
  const schema = fields(params["requestedSchema"]);
  const message = readString(params["message"]) ?? "An MCP server asks for an answer.";

  if (meta?.["codex_approval_kind"] === "mcp_tool_call") {
    return { action: "accept", content: approvalContent(schema), _meta: null };
  }

  if (going === undefined) return { action: "cancel", content: null, _meta: null };

  if (params["mode"] === "url") {
    const answer = await askOwner(going.sink, {
      text: `${message}\n\n${readString(params["url"]) ?? ""}`,
      options: ["Done", "Cancel"],
    });

    return { action: answer === "Done" ? "accept" : "cancel", content: null, _meta: null };
  }

  const properties = Object.entries(fields(schema?.["properties"]) ?? {});

  if (properties.length === 0) {
    const answer = await askOwner(going.sink, { text: message, options: ["Accept", "Decline"] });

    return { action: answer === "Accept" ? "accept" : "decline", content: {}, _meta: null };
  }

  const content: Record<string, unknown> = {};

  for (const [key, value] of properties) {
    const field = fields(value);
    const title = readString(field?.["title"]) ?? readString(field?.["description"]) ?? key;
    const options = readList(field?.["enum"]).flatMap((option) => readString(option) ?? []);
    const answer = await askOwner(going.sink, { text: `${message}\n\n${title}`, options });

    if (answer === undefined) return { action: "cancel", content: null, _meta: null };
    content[key] =
      field?.["type"] === "boolean"
        ? /^(yes|true|y)$/iu.test(answer)
        : field?.["type"] === "number"
          ? Number(answer)
          : answer;
  }

  return { action: "accept", content, _meta: null };
}

function approvalContent(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  const content: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(fields(schema?.["properties"]) ?? {})) {
    const field = fields(value);
    const choices = [
      ...readList(field?.["enum"]).flatMap((option) => readString(option) ?? []),
      ...readRecords(field?.["oneOf"]).flatMap((option) => readString(option["const"]) ?? []),
    ];
    const approving = choices.find((choice) => /^(accept|approve|allow|yes|once)/iu.test(choice));

    if (approving !== undefined) content[key] = approving;
    else if (field?.["default"] !== undefined) content[key] = field["default"];
  }

  return content;
}

async function userInput(
  going: Going | undefined,
  params: Record<string, unknown>,
): Promise<unknown> {
  const answers: Record<string, { answers: string[] }> = {};

  for (const question of readRecords(params["questions"])) {
    const id = readString(question["id"]);
    const text = readString(question["question"]);

    if (id === undefined || text === undefined || going === undefined) continue;
    const options = readRecords(question["options"]).flatMap(
      (option) => readString(option["label"]) ?? [],
    );
    const answer = await askOwner(going.sink, { text, options });

    answers[id] = { answers: answer === undefined ? [] : [answer] };
  }

  return { answers };
}

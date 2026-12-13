import type { ApiJSONObject, StoreUsage } from "@nyte-ai/sdk/server";
import { startAgent } from "../agents/process.ts";
import type { AgentCommand, AgentProcess } from "../agents/process.ts";
import { connectRpc, RpcError } from "../agents/rpc.ts";
import type { Rpc, RpcCallOptions } from "../agents/rpc.ts";
import { VERSION } from "../version.ts";

const PROTOCOL_VERSION = 1;

/** What an agent answers a request with when it needs a sign-in first. */
export const AUTH_REQUIRED = -32_000;

const METHOD_NOT_FOUND = -32_601;

/** One of the ways an agent offers to sign in, from `initialize`. */
export interface AuthMethod {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /**
   * `agent` when the agent signs in itself on `authenticate`; `terminal` when the user must run
   * the agent's own command with `args` and `env` added, which is never sent to `authenticate`.
   */
  readonly type: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** The command line an agent names in `_meta["terminal-auth"]` for a sign-in only a terminal can do. */
  readonly terminalCommand?: readonly string[];
}

/** What `initialize` said the agent can do. */
export interface AgentInfo {
  readonly name?: string;
  readonly version?: string;
  readonly load: boolean;
  readonly resume: boolean;
  readonly close: boolean;
  readonly delete: boolean;
  readonly mcpHttp: boolean;
  readonly images: boolean;
  readonly logout: boolean;
  readonly authStatus: boolean;
  readonly authMethods: readonly AuthMethod[];
  /** The `_meta` of the result and of its capabilities, merged: where agents advertise extensions. */
  readonly meta: Readonly<Record<string, unknown>>;
}

/** A value of a select, from a flat list or from a group, which Nyte doesn't keep. */
export interface SelectValue {
  readonly value: string;
  readonly name: string;
}

/** A session config option. Only selects carry values; any other type keeps its ID and category. */
export interface ConfigOption {
  readonly id: string;
  readonly name: string;
  readonly category?: string;
  readonly type: string;
  readonly current?: string;
  readonly values: readonly SelectValue[];
}

/** A session's `models` or `modes`: the values offered and the one in use. */
export interface SessionChoice {
  readonly current?: string;
  readonly values: readonly SelectValue[];
}

/** What a session answered `session/new`, `session/resume` or `session/load` with. */
export interface SessionSetup {
  readonly configOptions?: readonly ConfigOption[];
  readonly models?: SessionChoice;
  readonly modes?: SessionChoice;
}

export type ToolStatus = "pending" | "in_progress" | "completed" | "failed";

export type ToolContent =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "diff";
      readonly path: string;
      readonly oldText?: string;
      readonly newText: string;
    }
  | { readonly type: "terminal"; readonly terminalId: string };

/** A `tool_call` (`started`) or a `tool_call_update`, which carries only what changed. */
export interface ToolCall {
  readonly id: string;
  readonly started: boolean;
  /** The agent's own name for the tool, which some agents send beside the standard fields. */
  readonly name?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly status?: ToolStatus;
  readonly rawInput?: ApiJSONObject;
  readonly rawOutput?: unknown;
  /** Replaces the content sent before, when present. */
  readonly content?: readonly ToolContent[];
}

export interface PlanEntry {
  readonly content: string;
  readonly status: string;
}

export type SessionUpdate =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string }
  | { readonly type: "tool"; readonly call: ToolCall }
  | { readonly type: "plan"; readonly entries: readonly PlanEntry[] }
  | { readonly type: "usage"; readonly cost?: number }
  | { readonly type: "config"; readonly options: readonly ConfigOption[] }
  | { readonly type: "mode"; readonly mode: string }
  | { readonly type: "other"; readonly name: string };

export interface PermissionOption {
  readonly optionId: string;
  readonly name: string;
  readonly kind: string;
}

export interface PermissionRequest {
  readonly session: string;
  readonly toolCallId: string;
  readonly title?: string;
  readonly options: readonly PermissionOption[];
}

/** The option chosen, or undefined to answer `cancelled`. */
export type PermissionAnswer = string | undefined;

export interface PromptResult {
  readonly stopReason: string;
  readonly usage?: StoreUsage;
}

export interface Account {
  readonly label: string;
  readonly email?: string;
  readonly active: boolean;
}

export type PromptBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

export interface McpServer {
  readonly type: "http";
  readonly name: string;
  readonly url: string;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
}

/** What a session's owner does with what the agent sends about it. */
export interface SessionHandler {
  update(update: SessionUpdate): void;
  /** Answers a permission request. A session without a handler gets every request allowed. */
  permission(request: PermissionRequest): Promise<PermissionAnswer>;
}

/** One agent process, initialized, as Nyte talks to it. */
export interface AcpClient {
  readonly info: AgentInfo;
  readonly process: AgentProcess;
  /** Routes a session's updates and requests to `handler` until the returned function is called. */
  listen(session: string, handler: SessionHandler): () => void;
  newSession(
    cwd: string,
    mcpServers: readonly McpServer[],
    options?: RpcCallOptions,
  ): Promise<{ readonly id: string; readonly setup: SessionSetup }>;
  /** Continues a session without its history replayed. Needs `info.resume`. */
  resumeSession(
    id: string,
    cwd: string,
    mcpServers: readonly McpServer[],
    options?: RpcCallOptions,
  ): Promise<SessionSetup>;
  /** Continues a session; the agent replays its history as updates first. Needs `info.load`. */
  loadSession(
    id: string,
    cwd: string,
    mcpServers: readonly McpServer[],
    options?: RpcCallOptions,
  ): Promise<SessionSetup>;
  /** Resolves with the session's config options as they are now, when the agent sent them. */
  setConfigOption(
    session: string,
    option: string,
    value: string,
    options?: RpcCallOptions,
  ): Promise<readonly ConfigOption[] | undefined>;
  setModel(session: string, model: string, options?: RpcCallOptions): Promise<void>;
  prompt(session: string, blocks: readonly PromptBlock[]): Promise<PromptResult>;
  /** Sends `blocks` into the running prompt through an agent's `_session/steering` extension. */
  steer(session: string, blocks: readonly PromptBlock[]): Promise<"injected" | "promptRequired">;
  cancel(session: string): Promise<void>;
  closeSession(session: string, options?: RpcCallOptions): Promise<void>;
  deleteSession(session: string, options?: RpcCallOptions): Promise<void>;
  authenticate(method: string, signal?: AbortSignal): Promise<void>;
  logout(options?: RpcCallOptions): Promise<void>;
  /** Whether the agent can start a session now, and the accounts it uses. Needs `info.authStatus`. */
  authStatus(
    options?: RpcCallOptions,
  ): Promise<{ readonly state: string; readonly accounts: readonly Account[] }>;
  /** Ends the process and everything it started. */
  kill(): Promise<void>;
}

export interface ConnectOptions {
  /** What errors call the agent. */
  readonly name: string;
  readonly command: AgentCommand;
  /** How long `initialize` may take. */
  readonly timeoutMs: number;
  /**
   * Says the client can run the agent's terminal sign-in, so the agent lists its terminal
   * methods. Only a sign-in asks for them.
   */
  readonly terminalAuth?: boolean;
  readonly signal?: AbortSignal;
}

/**
 * Starts an agent and initializes it. Rejects, with the process ended, when it can't be started
 * or doesn't answer `initialize`.
 */
export async function connectAcp(options: ConnectOptions): Promise<AcpClient> {
  const agent = await startAgent(options.command);
  const handlers = new Map<string, SessionHandler>();

  const rpc = connectRpc(agent, {
    name: options.name,
    versioned: true,

    onNotification(method, params) {
      if (method !== "session/update") return;
      const message = record(params);
      const session = text(message?.["sessionId"]);
      const update = parseUpdate(message?.["update"]);

      if (session !== undefined && update !== undefined) handlers.get(session)?.update(update);
    },

    async onRequest(method, params) {
      if (method === "session/request_permission") {
        const request = parsePermission(params);

        if (request === undefined) throw new RpcError(method, -32_602, "Invalid params");
        const handler = handlers.get(request.session);
        const chosen =
          handler === undefined ? allowOption(request.options) : await handler.permission(request);

        return {
          outcome:
            chosen === undefined
              ? { outcome: "cancelled" }
              : { outcome: "selected", optionId: chosen },
        };
      }

      if (method === "elicitation/create") return { action: "decline" };

      throw new RpcError(method, METHOD_NOT_FOUND, `Method not found: ${method}`);
    },
  });

  try {
    const answer = await rpc.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          ...(options.terminalAuth === true ? { auth: { terminal: true } } : {}),
        },
        clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
        ...(options.terminalAuth === true ? { _meta: { "terminal-auth": true } } : {}),
      },
      { timeoutMs: options.timeoutMs, signal: options.signal },
    );

    return client(agent, rpc, handlers, parseInfo(answer));
  } catch (error) {
    await agent.kill();

    throw error;
  }
}

/**
 * The option that allows a permission request: always, else once, else the first that rejects
 * nothing. Undefined when every option rejects.
 */
export function allowOption(options: readonly PermissionOption[]): string | undefined {
  const allows =
    options.find((option) => option.kind === "allow_always") ??
    options.find((option) => option.kind === "allow_once") ??
    options.find((option) => !option.kind.startsWith("reject"));

  return allows?.optionId;
}

function client(
  agent: AgentProcess,
  rpc: Rpc,
  handlers: Map<string, SessionHandler>,
  info: AgentInfo,
): AcpClient {
  const requestSetup = async (method: string, params: unknown, options?: RpcCallOptions) =>
    parseSetup(await rpc.request(method, params, options));

  return {
    info,
    process: agent,

    listen(session, handler) {
      handlers.set(session, handler);

      return () => {
        if (handlers.get(session) === handler) handlers.delete(session);
      };
    },

    async newSession(cwd, mcpServers, options) {
      const answer = await rpc.request("session/new", { cwd, mcpServers }, options);
      const id = text(record(answer)?.["sessionId"]);

      if (id === undefined) throw new Error("The agent answered session/new without a session ID.");

      return { id, setup: parseSetup(answer) };
    },

    resumeSession: (id, cwd, mcpServers, options) =>
      requestSetup("session/resume", { sessionId: id, cwd, mcpServers }, options),

    loadSession: (id, cwd, mcpServers, options) =>
      requestSetup("session/load", { sessionId: id, cwd, mcpServers }, options),

    async setConfigOption(session, option, value, options) {
      const answer = await rpc.request(
        "session/set_config_option",
        { sessionId: session, configId: option, value },
        options,
      );
      const sent = record(answer)?.["configOptions"];

      return Array.isArray(sent) ? parseConfigOptions(sent) : undefined;
    },

    async setModel(session, model, options) {
      await rpc.request("session/set_model", { sessionId: session, modelId: model }, options);
    },

    async prompt(session, blocks) {
      const answer = record(
        await rpc.request("session/prompt", { sessionId: session, prompt: blocks }),
      );

      return {
        stopReason: text(answer?.["stopReason"]) ?? "end_turn",
        usage: parseUsage(answer?.["usage"]),
      };
    },

    async steer(session, blocks) {
      const answer = record(
        await rpc.request("_session/steering", { sessionId: session, prompt: blocks }),
      );

      return answer?.["outcome"] === "promptRequired" ? "promptRequired" : "injected";
    },

    cancel: (session) => rpc.notify("session/cancel", { sessionId: session }),

    async closeSession(session, options) {
      await rpc.request("session/close", { sessionId: session }, options);
    },

    async deleteSession(session, options) {
      await rpc.request("session/delete", { sessionId: session }, options);
    },

    async authenticate(method, signal) {
      await rpc.request("authenticate", { methodId: method }, { signal });
    },

    async logout(options) {
      await rpc.request("logout", {}, options);
    },

    async authStatus(options) {
      const answer = record(await rpc.request("auth/status", {}, options));
      const accounts = Array.isArray(answer?.["accounts"]) ? answer["accounts"] : [];

      return {
        state: text(answer?.["state"]) ?? "unknown",
        accounts: accounts.flatMap((value) => {
          const account = record(value);
          const label = text(account?.["label"]);

          return label === undefined
            ? []
            : [{ label, email: text(account?.["email"]), active: account?.["active"] === true }];
        }),
      };
    },

    kill: () => agent.kill(),
  };
}

function parseInfo(value: unknown): AgentInfo {
  const answer = record(value);
  const capabilities = record(answer?.["agentCapabilities"]);
  const sessions = record(capabilities?.["sessionCapabilities"]);
  const prompts = record(capabilities?.["promptCapabilities"]);
  const mcp = record(capabilities?.["mcpCapabilities"]);
  const auth = record(capabilities?.["auth"]);
  const agent = record(answer?.["agentInfo"]);
  const methods = Array.isArray(answer?.["authMethods"]) ? answer["authMethods"] : [];
  const advertised = (value: unknown): boolean => value !== undefined && value !== null;

  return {
    name: text(agent?.["title"]) ?? text(agent?.["name"]),
    version: text(agent?.["version"]),
    load: capabilities?.["loadSession"] === true,
    resume: advertised(sessions?.["resume"]),
    close: advertised(sessions?.["close"]),
    delete: advertised(sessions?.["delete"]),
    mcpHttp: mcp?.["http"] === true,
    images: prompts?.["image"] === true,
    logout: advertised(auth?.["logout"]),
    authStatus: advertised(auth?.["status"]),
    authMethods: methods.flatMap((method) => {
      const parsed = parseAuthMethod(method);

      return parsed === undefined ? [] : [parsed];
    }),
    meta: { ...record(capabilities?.["_meta"]), ...record(answer?.["_meta"]) },
  };
}

function parseAuthMethod(value: unknown): AuthMethod | undefined {
  const method = record(value);
  const id = text(method?.["id"]) ?? text(method?.["methodId"]);

  if (method === undefined || id === undefined) return undefined;
  const terminal = record(record(method["_meta"])?.["terminal-auth"]);
  const command = text(terminal?.["command"]);
  const env = record(method["env"]) ?? {};

  return {
    id,
    name: text(method["name"]) ?? id,
    description: text(method["description"]),
    type: text(method["type"]) ?? "agent",
    args: strings(method["args"]),
    env: Object.fromEntries(
      Object.entries(env).flatMap(([name, setting]) =>
        typeof setting === "string" ? [[name, setting]] : [],
      ),
    ),
    terminalCommand: command === undefined ? undefined : [command, ...strings(terminal?.["args"])],
  };
}

function parseSetup(value: unknown): SessionSetup {
  const answer = record(value);
  const options = answer?.["configOptions"];
  const models = record(answer?.["models"]);
  const modes = record(answer?.["modes"]);

  return {
    configOptions: Array.isArray(options) ? parseConfigOptions(options) : undefined,
    models:
      models === undefined
        ? undefined
        : {
            current: text(models["currentModelId"]),
            values: choices(models["availableModels"], "modelId"),
          },
    modes:
      modes === undefined
        ? undefined
        : { current: text(modes["currentModeId"]), values: choices(modes["availableModes"], "id") },
  };
}

function choices(value: unknown, key: string): SelectValue[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const choice = record(item);
    const id = text(choice?.[key]);

    return id === undefined ? [] : [{ value: id, name: text(choice?.["name"]) ?? id }];
  });
}

function parseConfigOptions(values: readonly unknown[]): ConfigOption[] {
  return values.flatMap((value) => {
    const option = record(value);
    const id = text(option?.["id"]);

    if (option === undefined || id === undefined) return [];
    const current = option["currentValue"];

    return [
      {
        id,
        name: text(option["name"]) ?? id,
        category: text(option["category"]),
        type: text(option["type"]) ?? "select",
        current: typeof current === "string" ? current : undefined,
        values: selectValues(option["options"]),
      },
    ];
  });
}

function selectValues(value: unknown): SelectValue[] {
  return (Array.isArray(value) ? value : []).flatMap((item): SelectValue[] => {
    const entry = record(item);

    if (entry === undefined) return [];
    if (Array.isArray(entry["options"])) return selectValues(entry["options"]);
    const id = text(entry["value"]);

    return id === undefined ? [] : [{ value: id, name: text(entry["name"]) ?? id }];
  });
}

function parseUpdate(value: unknown): SessionUpdate | undefined {
  const update = record(value);
  const name = text(update?.["sessionUpdate"]);

  if (update === undefined || name === undefined) return undefined;

  switch (name) {
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const said = contentText(update["content"]);

      if (said === undefined) return undefined;

      return { type: name === "agent_message_chunk" ? "text" : "thinking", text: said };
    }
    case "tool_call":
    case "tool_call_update": {
      const call = parseToolCall(update, name === "tool_call");

      return call === undefined ? undefined : { type: "tool", call };
    }
    case "plan": {
      const entries = Array.isArray(update["entries"]) ? update["entries"] : [];

      return {
        type: "plan",
        entries: entries.flatMap((item) => {
          const entry = record(item);
          const content = text(entry?.["content"]);

          return content === undefined
            ? []
            : [{ content, status: text(entry?.["status"]) ?? "pending" }];
        }),
      };
    }
    case "usage_update": {
      const amount = record(update["cost"])?.["amount"];

      return { type: "usage", cost: typeof amount === "number" ? amount : undefined };
    }
    case "config_option_update": {
      const options = update["configOptions"];

      return Array.isArray(options)
        ? { type: "config", options: parseConfigOptions(options) }
        : undefined;
    }
    case "current_mode_update": {
      const mode = text(update["currentModeId"]);

      return mode === undefined ? undefined : { type: "mode", mode };
    }
    default:
      return { type: "other", name };
  }
}

function parseToolCall(update: Record<string, unknown>, started: boolean): ToolCall | undefined {
  const id = text(update["toolCallId"]);

  if (id === undefined) return undefined;
  const status = text(update["status"]);
  const content = update["content"];

  return {
    id,
    started,
    name: text(update["name"]),
    title: text(update["title"]),
    kind: text(update["kind"]),
    status:
      status === "pending" ||
      status === "in_progress" ||
      status === "completed" ||
      status === "failed"
        ? status
        : undefined,
    rawInput: record(update["rawInput"]),
    rawOutput: update["rawOutput"] ?? undefined,
    content: Array.isArray(content) ? content.flatMap((item) => toolContent(item)) : undefined,
  };
}

function toolContent(value: unknown): ToolContent[] {
  const item = record(value);

  switch (item?.["type"]) {
    case "content": {
      const said = contentText(item["content"]);

      return said === undefined ? [] : [{ type: "text", text: said }];
    }
    case "diff": {
      const path = text(item["path"]);
      const newText = text(item["newText"]);

      return path === undefined || newText === undefined
        ? []
        : [{ type: "diff", path, oldText: text(item["oldText"]), newText }];
    }
    case "terminal": {
      const terminalId = text(item["terminalId"]);

      return terminalId === undefined ? [] : [{ type: "terminal", terminalId }];
    }
    default:
      return [];
  }
}

function parsePermission(value: unknown): PermissionRequest | undefined {
  const request = record(value);
  const session = text(request?.["sessionId"]);
  const call = record(request?.["toolCall"]);
  const options = Array.isArray(request?.["options"]) ? request["options"] : [];

  if (session === undefined) return undefined;

  return {
    session,
    toolCallId: text(call?.["toolCallId"]) ?? "",
    title: text(call?.["title"]),
    options: options.flatMap((item) => {
      const option = record(item);
      const optionId = text(option?.["optionId"]);

      return optionId === undefined
        ? []
        : [
            {
              optionId,
              name: text(option?.["name"]) ?? optionId,
              kind: text(option?.["kind"]) ?? "",
            },
          ];
    }),
  };
}

function parseUsage(value: unknown): StoreUsage | undefined {
  const usage = record(value);

  if (usage === undefined) return undefined;
  const count = (key: string): number | undefined => {
    const sent = usage[key];

    return typeof sent === "number" ? sent : undefined;
  };

  return {
    input: count("inputTokens"),
    output: count("outputTokens"),
    cache_read: count("cachedReadTokens"),
    cache_write: count("cachedWriteTokens"),
  };
}

function contentText(value: unknown): string | undefined {
  const block = record(value);

  return block?.["type"] === "text" ? text(block["text"]) : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

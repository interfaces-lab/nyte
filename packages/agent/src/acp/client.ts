import type { ApiJSONObject, ModelsModel, StoreThinking, StoreUsage } from "@nyte-ai/sdk/server";
import { RpcError, spawnRpcProcess } from "../agents/rpc-process.ts";
import type { AgentCommand, RpcCallOptions, RpcProcess } from "../agents/rpc-process.ts";
import { parseThinkingLevel, pickThinking, THINKING_LEVELS } from "../thinking.ts";
import type { Listed } from "../providers/provider.ts";
import { errorMessage, list, nonEmpty, num, record, records, str, strings } from "../read.ts";
import { VERSION } from "../version.ts";

const PROTOCOL_VERSION = 1;
const METHOD_NOT_FOUND = -32_601;
const INVALID_PARAMS = -32_602;
const REMOTE_CLOSE_TIMEOUT_MS = 5000;

export const AUTH_REQUIRED = -32_000;

export interface AuthMethod {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly terminalCommand?: readonly string[];
}

export interface AcpAgentCapabilities {
  readonly version?: string;
  readonly supportsLoad: boolean;
  readonly supportsResume: boolean;
  readonly supportsClose: boolean;
  readonly supportsDelete: boolean;
  readonly supportsMcpHttp: boolean;
  readonly supportsImages: boolean;
  readonly supportsLogout: boolean;
  readonly supportsAuthStatus: boolean;
  readonly authMethods: readonly AuthMethod[];
  readonly meta: Readonly<Record<string, unknown>>;
}

interface ConfigOption {
  readonly id: string;
  readonly category?: string;
  readonly current?: string;
  readonly values: readonly { readonly value: string; readonly name: string }[];
}

export type ToolContent =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "diff";
      readonly path: string;
      readonly oldText?: string;
      readonly newText: string;
    };

export interface ToolCall {
  readonly id: string;
  readonly started: boolean;
  readonly name?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly status?: string;
  readonly rawInput?: ApiJSONObject;
  readonly rawOutput?: unknown;
  readonly content?: readonly ToolContent[];
  readonly locations?: readonly string[];
}

type SessionUpdate =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string }
  | { readonly type: "tool"; readonly call: ToolCall }
  | {
      readonly type: "plan";
      readonly entries: readonly { readonly content: string; readonly status: string }[];
    }
  | { readonly type: "usage"; readonly cost?: number }
  | { readonly type: "config"; readonly options: readonly ConfigOption[] }
  | { readonly type: "heartbeat" };

export interface PermissionRequest {
  readonly toolCallId: string;
  readonly title?: string;
  readonly options: readonly {
    readonly optionId: string;
    readonly name: string;
    readonly kind: string;
  }[];
}

export interface PromptResult {
  readonly stopReason: string;
  readonly usage?: StoreUsage;
}

export type PromptBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

interface SessionHandler {
  update(update: SessionUpdate): void;
  permission(request: PermissionRequest): Promise<string | undefined>;
}

export interface AcpSession {
  readonly id: string;
  readonly cost: number | undefined;
  selectModel(modelId: string, options?: RpcCallOptions): Promise<boolean>;
  applyThinking(requested: StoreThinking | undefined, options?: RpcCallOptions): Promise<void>;
  discoverModels(
    traits: Pick<ModelsModel, "images" | "steer">,
    signal: AbortSignal,
  ): Promise<ModelsModel[]>;
  prompt(
    blocks: readonly PromptBlock[],
    onResult?: (result: PromptResult) => void,
  ): Promise<readonly PromptResult[]>;
  steerConcurrentPrompt(blocks: readonly PromptBlock[]): boolean;
  sendSteeringExtension(blocks: readonly PromptBlock[]): Promise<boolean>;
  cancel(): Promise<void>;
  closeRemote(): Promise<void>;
  subscribe(handler: SessionHandler): () => void;
}

export interface AcpClient {
  readonly capabilities: AcpAgentCapabilities;
  readonly hasExited: boolean;
  authenticate(methodId: string, options?: RpcCallOptions): Promise<void>;
  logout(options?: RpcCallOptions): Promise<void>;
  readAccounts(options?: RpcCallOptions): Promise<Listed["accounts"]>;
  createSession(
    cwd: string,
    mcpServers: readonly unknown[],
    options?: RpcCallOptions,
  ): Promise<AcpSession>;
  resumeOrLoadSession(
    sessionId: string,
    cwd: string,
    mcpServers: readonly unknown[],
    options?: RpcCallOptions,
  ): Promise<AcpSession>;
  close(): Promise<void>;
}

interface SessionState {
  configOptions: readonly ConfigOption[];
  models?: {
    readonly current?: string;
    readonly values: readonly { readonly value: string; readonly name: string }[];
  };
  cost?: number;
}

interface SessionRegistration {
  readonly state: SessionState;
  handler?: SessionHandler;
}

interface PromptBatchState {
  error?: Error;
  readonly results: PromptResult[];
  readonly onResult?: (result: PromptResult) => void;
}

export async function connectAcp(options: {
  readonly command: AgentCommand;
  readonly timeoutMs: number;
  readonly terminalAuth?: boolean;
  readonly signal?: AbortSignal;
}): Promise<AcpClient> {
  const sessions = new Map<string, SessionRegistration>();
  const rpc = await spawnRpcProcess(options.command, {
    includeJsonRpcVersion: true,
    onNotification(method, params) {
      if (method !== "session/update") return;
      const message = record(params);
      const sessionId = nonEmpty(message?.["sessionId"]);
      const update = parseSessionUpdate(message?.["update"]);

      if (sessionId === undefined || update === undefined) return;
      const registration = sessions.get(sessionId);

      if (registration === undefined) return;
      applySessionUpdate(registration.state, update);
      registration.handler?.update(update);
    },
    async onRequest(method, params) {
      if (method === "session/request_permission") {
        const message = record(params);
        const sessionId = nonEmpty(message?.["sessionId"]);

        if (message === undefined || sessionId === undefined) {
          throw new RpcError(method, INVALID_PARAMS, "Invalid params");
        }
        const request = parsePermissionRequest(message);
        const handler = sessions.get(sessionId)?.handler;
        const chosenOptionId =
          handler === undefined
            ? findDefaultAllowOptionId(request.options)
            : await handler.permission(request);

        return {
          outcome:
            chosenOptionId === undefined
              ? { outcome: "cancelled" }
              : { outcome: "selected", optionId: chosenOptionId },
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
    const capabilities = parseCapabilities(answer);

    return {
      capabilities,
      get hasExited() {
        return rpc.hasExited;
      },

      async authenticate(methodId, callOptions) {
        await rpc.request("authenticate", { methodId }, callOptions);
      },

      async logout(callOptions) {
        await rpc.request("logout", {}, callOptions);
      },

      async readAccounts(callOptions) {
        if (!capabilities.supportsAuthStatus) return [];

        try {
          const status = record(await rpc.request("auth/status", {}, callOptions));

          return records(status?.["accounts"]).flatMap((account) => {
            const label = nonEmpty(account["label"]);

            if (label === undefined) return [];
            const shown = nonEmpty(account["email"]) ?? label;

            return [
              { id: shown, label: shown, method: "agent", active: account["active"] === true },
            ];
          });
        } catch {
          return [];
        }
      },

      async createSession(cwd, mcpServers, callOptions) {
        const created = await rpc.request("session/new", { cwd, mcpServers }, callOptions);
        const sessionId = nonEmpty(record(created)?.["sessionId"]);

        if (sessionId === undefined) {
          throw new Error("The agent answered session/new without a session ID.");
        }

        return createSessionHandle(
          rpc,
          capabilities,
          sessions,
          sessionId,
          parseSessionState(created),
        );
      },

      async resumeOrLoadSession(sessionId, cwd, mcpServers, callOptions) {
        const loaded = await rpc.request(
          capabilities.supportsResume ? "session/resume" : "session/load",
          { sessionId, cwd, mcpServers },
          callOptions,
        );

        return createSessionHandle(
          rpc,
          capabilities,
          sessions,
          sessionId,
          parseSessionState(loaded),
        );
      },

      close: () => rpc.kill(),
    };
  } catch (error) {
    await rpc.kill();
    throw error;
  }
}

export function findDefaultAllowOptionId(
  options: PermissionRequest["options"],
): string | undefined {
  return (
    options.find((option) => option.kind === "allow_always") ??
    options.find((option) => option.kind === "allow_once") ??
    options.find((option) => !option.kind.startsWith("reject"))
  )?.optionId;
}

function createSessionHandle(
  rpc: RpcProcess,
  capabilities: AcpAgentCapabilities,
  sessions: Map<string, SessionRegistration>,
  id: string,
  state: SessionState,
): AcpSession {
  const registration: SessionRegistration = { state };

  sessions.set(id, registration);

  const inFlightPrompts = new Set<Promise<void>>();
  let activeBatch: PromptBatchState | undefined;

  const setConfigOption = async (
    configId: string,
    value: string,
    callOptions?: RpcCallOptions,
  ): Promise<void> => {
    const rawOptions = record(
      await rpc.request(
        "session/set_config_option",
        { sessionId: id, configId, value },
        callOptions,
      ),
    )?.["configOptions"];
    const updatedConfigOptions = Array.isArray(rawOptions)
      ? parseConfigOptions(rawOptions)
      : undefined;

    state.configOptions =
      updatedConfigOptions ??
      state.configOptions.map((known) =>
        known.id === configId ? { ...known, current: value } : known,
      );
  };

  const selectModel = async (modelId: string, callOptions?: RpcCallOptions): Promise<boolean> => {
    const modelConfig = state.configOptions.find((option) => option.category === "model");

    if (modelConfig !== undefined) {
      if (!modelConfig.values.some((choice) => choice.value === modelId)) return false;
      if (modelConfig.current !== modelId) {
        await setConfigOption(modelConfig.id, modelId, callOptions);
      }

      return true;
    }

    if (
      state.models === undefined ||
      !state.models.values.some((choice) => choice.value === modelId)
    ) {
      return false;
    }

    if (state.models.current !== modelId) {
      await rpc.request("session/set_model", { sessionId: id, modelId }, callOptions);
      state.models = { ...state.models, current: modelId };
    }

    return true;
  };

  const launchPromptRequest = (blocks: readonly PromptBlock[], batch: PromptBatchState): void => {
    const active = rpc
      .request("session/prompt", { sessionId: id, prompt: blocks })
      .then(
        (reply) => {
          const result = parsePromptResult(reply);

          batch.results.push(result);
          batch.onResult?.(result);
        },
        (error: unknown) => {
          batch.error ??=
            error instanceof Error ? error : new Error(errorMessage(error), { cause: error });
        },
      )
      .finally(() => {
        inFlightPrompts.delete(active);
      });

    inFlightPrompts.add(active);
  };

  return {
    id,

    get cost() {
      return state.cost;
    },

    selectModel,

    async applyThinking(requested, callOptions) {
      if (requested === undefined) return;
      const option = findThinkingConfigOption(state);

      if (option === undefined) return;
      const offered = readThinkingLevels(option);
      const selected = pickThinking(requested, [...offered.keys()]);
      const value = selected === undefined ? undefined : offered.get(selected);

      if (value !== undefined && value !== option.current) {
        await setConfigOption(option.id, value, callOptions);
      }
    },

    discoverModels: (traits, signal) => discoverSessionModels(state, selectModel, traits, signal),

    async prompt(blocks, onResult) {
      const batch: PromptBatchState = { results: [], onResult };

      activeBatch = batch;
      launchPromptRequest(blocks, batch);

      try {
        while (inFlightPrompts.size > 0) {
          await Promise.all(inFlightPrompts);
        }
        if (batch.error !== undefined) throw batch.error;

        return batch.results;
      } finally {
        if (activeBatch === batch) activeBatch = undefined;
      }
    },

    steerConcurrentPrompt(blocks) {
      if (activeBatch === undefined) return false;
      launchPromptRequest(blocks, activeBatch);

      return true;
    },

    async sendSteeringExtension(blocks) {
      const answer = record(
        await rpc.request("_session/steering", { sessionId: id, prompt: blocks }),
      );

      return answer?.["outcome"] !== "promptRequired";
    },

    cancel: () => rpc.notify("session/cancel", { sessionId: id }),

    async closeRemote() {
      sessions.delete(id);
      if (rpc.hasExited) return;
      const callOptions = { timeoutMs: REMOTE_CLOSE_TIMEOUT_MS };

      if (capabilities.supportsClose) {
        await rpc.request("session/close", { sessionId: id }, callOptions).catch(() => undefined);
      }
      if (capabilities.supportsDelete) {
        await rpc.request("session/delete", { sessionId: id }, callOptions).catch(() => undefined);
      }
    },

    subscribe(handler) {
      registration.handler = handler;

      return () => {
        if (registration.handler === handler) registration.handler = undefined;
      };
    },
  };
}

function applySessionUpdate(state: SessionState, update: SessionUpdate): void {
  if (update.type === "config") state.configOptions = update.options;
  else if (update.type === "usage" && update.cost !== undefined) state.cost = update.cost;
}

async function discoverSessionModels(
  state: SessionState,
  selectModel: (modelId: string, options?: RpcCallOptions) => Promise<boolean>,
  traits: Pick<ModelsModel, "images" | "steer">,
  signal: AbortSignal,
): Promise<ModelsModel[]> {
  const choices =
    state.configOptions.find((option) => option.category === "model")?.values ??
    state.models?.values ??
    [];
  const models: ModelsModel[] = [];

  for (const choice of choices) {
    let thinkingInfo: Pick<ModelsModel, "thinking" | "default_thinking"> = {};

    if (!signal.aborted) {
      try {
        if (!(await selectModel(choice.value, { signal }))) continue;
        const option = findThinkingConfigOption(state);

        if (option !== undefined) {
          const offered = readThinkingLevels(option);
          const thinking = THINKING_LEVELS.filter((level) => offered.has(level));
          const current = thinking.find((level) => offered.get(level) === option.current);

          if (thinking.length > 0) {
            thinkingInfo =
              current === undefined ? { thinking } : { thinking, default_thinking: current };
          }
        }
      } catch {
        if (!signal.aborted) continue;
      }
    }

    models.push({
      id: choice.value,
      name: choice.name,
      ...traits,
      ...thinkingInfo,
    });
  }

  return models;
}

function findThinkingConfigOption(state: SessionState): ConfigOption | undefined {
  return (
    state.configOptions.find((option) => option.category === "thought_level") ??
    state.configOptions.find((option) => option.category === "thinking")
  );
}

function readThinkingLevels(option: ConfigOption): Map<StoreThinking, string> {
  const offered = new Map<StoreThinking, string>();

  for (const { value, name } of option.values) {
    for (const candidate of [value, name]) {
      const level = parseThinkingLevel(candidate);

      if (level !== undefined) {
        if (!offered.has(level)) offered.set(level, value);
        break;
      }
    }
  }

  return offered;
}

function parseCapabilities(value: unknown): AcpAgentCapabilities {
  const answer = record(value);
  const agentCapabilities = record(answer?.["agentCapabilities"]);
  const sessionCapabilities = record(agentCapabilities?.["sessionCapabilities"]);
  const authCapabilities = record(agentCapabilities?.["auth"]);

  return {
    version: nonEmpty(record(answer?.["agentInfo"])?.["version"]),
    supportsLoad: agentCapabilities?.["loadSession"] === true,
    supportsResume: sessionCapabilities?.["resume"] != null,
    supportsClose: sessionCapabilities?.["close"] != null,
    supportsDelete: sessionCapabilities?.["delete"] != null,
    supportsMcpHttp: record(agentCapabilities?.["mcpCapabilities"])?.["http"] === true,
    supportsImages: record(agentCapabilities?.["promptCapabilities"])?.["image"] === true,
    supportsLogout: authCapabilities?.["logout"] != null,
    supportsAuthStatus: authCapabilities?.["status"] != null,
    authMethods: records(answer?.["authMethods"]).flatMap((method) => {
      const id = nonEmpty(method["id"]) ?? nonEmpty(method["methodId"]);

      if (id === undefined) return [];
      const terminalAuth = record(record(method["_meta"])?.["terminal-auth"]);
      const terminalCommandName = nonEmpty(terminalAuth?.["command"]);

      return [
        {
          id,
          name: nonEmpty(method["name"]) ?? id,
          type: nonEmpty(method["type"]) ?? "agent",
          args: strings(method["args"]),
          env: Object.fromEntries(
            Object.entries(record(method["env"]) ?? {}).flatMap(([key, entryValue]) =>
              typeof entryValue === "string" ? [[key, entryValue]] : [],
            ),
          ),
          terminalCommand:
            terminalCommandName === undefined
              ? undefined
              : [terminalCommandName, ...strings(terminalAuth?.["args"])],
        },
      ];
    }),
    meta: { ...record(agentCapabilities?.["_meta"]), ...record(answer?.["_meta"]) },
  };
}

function parseSessionState(value: unknown): SessionState {
  const answer = record(value);
  const models = record(answer?.["models"]);

  return {
    configOptions: parseConfigOptions(answer?.["configOptions"]),
    models:
      models === undefined
        ? undefined
        : {
            current: nonEmpty(models["currentModelId"]),
            values: records(models["availableModels"]).flatMap((choice) => {
              const id = nonEmpty(choice["modelId"]);

              return id === undefined ? [] : [{ value: id, name: nonEmpty(choice["name"]) ?? id }];
            }),
          },
  };
}

function parseConfigOptions(values: unknown): ConfigOption[] {
  return records(values).flatMap((option) => {
    const id = nonEmpty(option["id"]);
    const choices = parseSelectValues(option["options"]);

    if (
      id === undefined ||
      (nonEmpty(option["type"]) ?? "select") !== "select" ||
      choices.length === 0
    ) {
      return [];
    }

    return [
      {
        id,
        category: nonEmpty(option["category"]),
        current: str(option["currentValue"]),
        values: choices,
      },
    ];
  });
}

function parseSelectValues(value: unknown): { readonly value: string; readonly name: string }[] {
  return records(value).flatMap((entry): { readonly value: string; readonly name: string }[] => {
    if (Array.isArray(entry["options"])) return parseSelectValues(entry["options"]);
    const id = nonEmpty(entry["value"]);

    return id === undefined ? [] : [{ value: id, name: nonEmpty(entry["name"]) ?? id }];
  });
}

function parsePermissionRequest(message: Record<string, unknown>): PermissionRequest {
  const toolCall = record(message["toolCall"]);

  return {
    toolCallId: str(toolCall?.["toolCallId"]) ?? "",
    title: str(toolCall?.["title"]),
    options: records(message["options"]).flatMap((option) => {
      const optionId = nonEmpty(option["optionId"]);

      return optionId === undefined
        ? []
        : [
            {
              optionId,
              name: nonEmpty(option["name"]) ?? optionId,
              kind: str(option["kind"]) ?? "",
            },
          ];
    }),
  };
}

function parsePromptResult(value: unknown): PromptResult {
  const reply = record(value);
  const usage = record(reply?.["usage"]);

  return {
    stopReason: nonEmpty(reply?.["stopReason"]) ?? "end_turn",
    usage:
      usage === undefined
        ? undefined
        : {
            input: num(usage["inputTokens"]),
            output: num(usage["outputTokens"]),
            cache_read: num(usage["cachedReadTokens"]),
            cache_write: num(usage["cachedWriteTokens"]),
          },
  };
}

function parseSessionUpdate(value: unknown): SessionUpdate | undefined {
  const update = record(value);
  const updateType = nonEmpty(update?.["sessionUpdate"]);

  if (update === undefined || updateType === undefined) return undefined;

  switch (updateType) {
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const text = readTextBlock(update["content"]);

      return text === undefined
        ? undefined
        : { type: updateType === "agent_message_chunk" ? "text" : "thinking", text };
    }
    case "tool_call":
    case "tool_call_update": {
      const id = nonEmpty(update["toolCallId"]);

      if (id === undefined) return undefined;

      return {
        type: "tool",
        call: {
          id,
          started: updateType === "tool_call",
          name: nonEmpty(update["name"]),
          title: str(update["title"]),
          kind: nonEmpty(update["kind"]),
          status: nonEmpty(update["status"]),
          rawInput: record(update["rawInput"]),
          rawOutput: update["rawOutput"] ?? undefined,
          content: Array.isArray(update["content"])
            ? list(update["content"]).flatMap(parseToolContent)
            : undefined,
          locations: Array.isArray(update["locations"])
            ? records(update["locations"]).flatMap((location) => nonEmpty(location["path"]) ?? [])
            : undefined,
        },
      };
    }
    case "plan":
      return {
        type: "plan",
        entries: records(update["entries"]).flatMap((entry) => {
          const content = str(entry["content"]);

          return content === undefined
            ? []
            : [{ content, status: nonEmpty(entry["status"]) ?? "pending" }];
        }),
      };
    case "usage_update":
      return { type: "usage", cost: num(record(update["cost"])?.["amount"]) };
    case "config_option_update":
      return Array.isArray(update["configOptions"])
        ? { type: "config", options: parseConfigOptions(update["configOptions"]) }
        : undefined;
    default:
      return { type: "heartbeat" };
  }
}

function parseToolContent(value: unknown): ToolContent[] {
  const item = record(value);

  if (item?.["type"] === "content") {
    const text = readTextBlock(item["content"]);

    return text === undefined ? [] : [{ type: "text", text }];
  }

  if (item?.["type"] === "diff") {
    const path = nonEmpty(item["path"]);
    const newText = str(item["newText"]);

    return path === undefined || newText === undefined
      ? []
      : [{ type: "diff", path, oldText: str(item["oldText"]), newText }];
  }

  return [];
}

function readTextBlock(value: unknown): string | undefined {
  const block = record(value);

  return block?.["type"] === "text" ? str(block["text"]) : undefined;
}

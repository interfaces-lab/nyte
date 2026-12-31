import { setTimeout as sleep } from "node:timers/promises";
import type { ModelsModel, StoreThinking } from "@nyte-ai/sdk/server";
import { exitReason, RpcError, spawnRpcProcess } from "../agents/rpc-process.ts";
import type { AgentCommand, RpcCallOptions, RpcProcess } from "../agents/rpc-process.ts";
import type { Listed } from "../providers/provider.ts";
import { errorMessage, nonEmpty, record, records } from "../read.ts";
import type { Json } from "../read.ts";
import { parseThinkingLevel, pickThinking, THINKING_LEVELS } from "../thinking.ts";
import { VERSION } from "../version.ts";
import type { FormResponse } from "./elicitation.ts";
import {
  detectProtocolGeneration,
  parseCapabilities,
  parseConfigOptions,
  parsePermissionRequest,
  parsePromptResult,
  parseSessionState,
  parseSessionUpdate,
} from "./protocol.ts";
import type {
  AcpAgentCapabilities,
  AcpProtocolGeneration,
  AuthMethod,
  ConfigOption,
  PermissionRequest,
  PromptResult,
  SessionState,
  SessionUpdate,
  ToolCall,
} from "./protocol.ts";

export type {
  AcpAgentCapabilities,
  AcpProtocolGeneration,
  AuthMethod,
  PermissionRequest,
  PromptResult,
  ToolCall,
};

const PROTOCOL_VERSION = 2;
const METHOD_NOT_FOUND = -32_601;
const INVALID_PARAMS = -32_602;
const INTERNAL_ERROR = -32_603;
const REMOTE_CLOSE_TIMEOUT_MS = 5000;
const CLOSE_GRACE_MS = 1000;

export const AUTH_REQUIRED = -32_000;

export type PromptBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

interface SessionHandler {
  update(update: SessionUpdate): void;
  permission(request: PermissionRequest): Promise<string | undefined>;
  elicit(request: Json): Promise<FormResponse>;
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

interface SessionRegistration {
  readonly state: SessionState;
  handler?: SessionHandler;
  v2PromptCompletion?: PromiseWithResolvers<PromptResult>;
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
  const processName = options.command.name ?? options.command.command;
  const sessions = new Map<string, SessionRegistration>();
  const childToParent = new Map<string, string>();
  let generation: AcpProtocolGeneration = 1;

  const rpc = await spawnRpcProcess(options.command, {
    includeJsonRpcVersion: true,
    onNotification(method, params) {
      if (method !== "session/update") return;
      const message = record(params);
      const sessionId = nonEmpty(message?.["sessionId"]);
      const update = parseSessionUpdate(message?.["update"], sessionId);

      if (sessionId === undefined || update === undefined) return;
      const direct = sessions.get(sessionId);

      if (direct !== undefined) {
        if (update.type === "session_message") return;
        if (update.type === "subagent") {
          if (
            update.subagent.status === "completed" ||
            update.subagent.status === "failed" ||
            update.subagent.status === "cancelled"
          ) {
            childToParent.delete(update.subagent.sessionId);
          } else {
            childToParent.set(update.subagent.sessionId, sessionId);
          }
        }
        if (
          generation === 2 &&
          update.type === "state" &&
          update.state !== "running" &&
          update.state !== "requires_action"
        ) {
          const completion = direct.v2PromptCompletion;

          if (completion !== undefined) {
            direct.v2PromptCompletion = undefined;
            const fallbackStop =
              update.state === "unknown" && update.error === undefined ? "cancelled" : "end_turn";

            completion.resolve({
              stopReason: update.stopReason ?? fallbackStop,
              usage: update.usage,
              error: update.error,
            });
          }
        }
        applySessionUpdate(direct.state, update);
        direct.handler?.update(update);

        return;
      }

      if (update.type === "session_message") {
        const parentId = childToParent.get(sessionId) ?? update.message.senderSessionId;
        const parent = parentId === undefined ? undefined : sessions.get(parentId);

        parent?.handler?.update(update);
      }
    },
    async onRequest(method, params) {
      const message = record(params);
      const sessionId = nonEmpty(message?.["sessionId"]);
      const handler = sessionId === undefined ? undefined : sessions.get(sessionId)?.handler;

      if (method === "session/request_permission") {
        if (message === undefined || sessionId === undefined) {
          throw new RpcError(method, INVALID_PARAMS, "Invalid params");
        }
        const request = parsePermissionRequest(message);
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
      if (
        method === "elicitation/create" ||
        method === "session/elicitation" ||
        method === "_session/elicitation"
      ) {
        const response =
          handler === undefined || message === undefined
            ? { action: "decline" }
            : await handler.elicit(message);

        return method === "elicitation/create" ? response : { action: response };
      }
      throw new RpcError(method, METHOD_NOT_FOUND, `Method not found: ${method}`);
    },
  });

  void rpc.closed.then(async () => {
    const exit = await rpc.exited;
    const error = new Error(exitReason(processName, exit));

    for (const registration of sessions.values()) {
      const completion = registration.v2PromptCompletion;

      if (completion !== undefined) {
        registration.v2PromptCompletion = undefined;
        completion.reject(error);
      }
    }
  });

  try {
    const clientInfo = { name: "nyte", title: "Nyte", version: VERSION };
    const elicitation = { form: {} };
    const clientCapabilities = {
      elicitation,
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      ...(options.terminalAuth === true ? { auth: { terminal: true } } : {}),
    };
    const v2Capabilities = {
      elicitation,
      ...(options.terminalAuth === true ? { auth: { terminal: {} } } : {}),
    };
    const answer = await rpc.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        info: clientInfo,
        capabilities: v2Capabilities,
        clientCapabilities,
        clientInfo,
        ...(options.terminalAuth === true ? { _meta: { "terminal-auth": true } } : {}),
      },
      { timeoutMs: options.timeoutMs, signal: options.signal },
    );
    const answerRecord = record(answer);

    generation = detectProtocolGeneration(answerRecord);
    const capabilities = parseCapabilities(answerRecord, generation);

    return {
      capabilities,
      get hasExited() {
        return rpc.hasExited;
      },

      async authenticate(methodId, callOptions) {
        const method = generation === 2 ? "auth/login" : "authenticate";

        await rpc.request(method, { methodId }, callOptions);
      },

      async logout(callOptions) {
        const method = generation === 2 ? "auth/logout" : "logout";

        await rpc.request(method, {}, callOptions);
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
          childToParent,
          sessionId,
          parseSessionState(created),
        );
      },

      async resumeOrLoadSession(sessionId, cwd, mcpServers, callOptions) {
        const method =
          generation === 2 || capabilities.supportsResume ? "session/resume" : "session/load";
        const loaded = await rpc.request(method, { sessionId, cwd, mcpServers }, callOptions);

        return createSessionHandle(
          rpc,
          capabilities,
          sessions,
          childToParent,
          sessionId,
          parseSessionState(loaded),
        );
      },

      async close() {
        rpc.closeStdin();
        await Promise.race([rpc.exited, sleep(CLOSE_GRACE_MS, undefined, { ref: false })]);
        await rpc.kill();
      },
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
  childToParent: Map<string, string>,
  id: string,
  state: SessionState,
): AcpSession {
  const registration: SessionRegistration = { state };
  const isV2 = capabilities.protocolGeneration === 2;

  sessions.set(id, registration);

  const inFlightPrompts = new Set<Promise<void>>();
  let activeBatch: PromptBatchState | undefined;

  const setConfigOption = async (
    configId: string,
    value: string,
    callOptions?: RpcCallOptions,
  ): Promise<void> => {
    const params = isV2
      ? { sessionId: id, configId, type: "id", value }
      : { sessionId: id, configId, value };
    const rawOptions = record(
      await rpc.request("session/set_config_option", params, callOptions),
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
      isV2 ||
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

  const runPromptRpc = async (blocks: readonly PromptBlock[]): Promise<PromptResult> => {
    if (!isV2) {
      return parsePromptResult(
        await rpc.request("session/prompt", { sessionId: id, prompt: blocks }),
      );
    }

    if (registration.v2PromptCompletion !== undefined) {
      throw new RpcError(
        "session/prompt",
        INTERNAL_ERROR,
        `ACP session '${id}' already has an active prompt.`,
      );
    }

    const completion = Promise.withResolvers<PromptResult>();

    completion.promise.catch(() => undefined);
    registration.v2PromptCompletion = completion;

    try {
      await rpc.request("session/prompt", { sessionId: id, prompt: blocks });

      return await completion.promise;
    } finally {
      if (registration.v2PromptCompletion === completion) {
        registration.v2PromptCompletion = undefined;
      }
    }
  };

  const launchPromptRequest = (blocks: readonly PromptBlock[], batch: PromptBatchState): void => {
    const active = runPromptRpc(blocks)
      .then(
        (result) => {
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
      if (isV2 || activeBatch === undefined) return false;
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
      const pending = registration.v2PromptCompletion;

      if (pending !== undefined) {
        registration.v2PromptCompletion = undefined;
        pending.reject(new Error("The ACP session was closed before the prompt finished."));
      }
      sessions.delete(id);
      for (const [childId, parentId] of childToParent) {
        if (parentId === id) childToParent.delete(childId);
      }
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

import type { ApiJSONObject, StoreUsage } from "@nyte-ai/sdk/server";
import { list, nonEmpty, num, record, records, str, strings } from "../read.ts";

export type AcpProtocolGeneration = 1 | 2;

export interface AuthMethod {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly terminalCommand?: readonly string[];
}

export interface AcpAgentCapabilities {
  readonly protocolGeneration: AcpProtocolGeneration;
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

export interface ConfigOption {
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
    }
  | { readonly type: "terminal"; readonly terminalId: string };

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

export interface PlanEntry {
  readonly content: string;
  readonly status: string;
}

export interface TerminalExit {
  readonly code?: number;
  readonly signal?: string;
}

export interface TerminalUpdate {
  readonly terminalId: string;
  readonly command?: string;
  readonly output?: string;
  readonly exit?: TerminalExit;
}

export type CompactionStatus = "in_progress" | "completed" | "failed" | "cancelled";

export interface CompactionUpdate {
  readonly compactionId: string;
  readonly status: CompactionStatus;
  readonly summary?: string;
}

export type SubagentStatus = "running" | "completed" | "failed" | "cancelled";

export interface SubagentUpdate {
  readonly sessionId: string;
  readonly title?: string;
  readonly description?: string;
  readonly status?: SubagentStatus;
  readonly error?: string;
}

export interface SessionMessageUpdate {
  readonly sessionId: string;
  readonly messageId: string;
  readonly senderSessionId?: string;
  readonly recipientSessionId?: string;
  readonly text: string;
}

export interface PromptError {
  readonly code?: number;
  readonly message: string;
}

export type SessionUpdate =
  | { readonly type: "text"; readonly text: string; readonly messageId?: string }
  | { readonly type: "thinking"; readonly text: string; readonly messageId?: string }
  | {
      readonly type: "message";
      readonly role: "assistant" | "thinking";
      readonly messageId: string;
      readonly text: string;
    }
  | { readonly type: "tool"; readonly call: ToolCall }
  | { readonly type: "tool_chunk"; readonly id: string; readonly content: readonly ToolContent[] }
  | { readonly type: "plan"; readonly planId?: string; readonly entries: readonly PlanEntry[] }
  | { readonly type: "plan_removed"; readonly planId: string }
  | { readonly type: "terminal"; readonly terminal: TerminalUpdate }
  | { readonly type: "terminal_output"; readonly terminalId: string; readonly data: string }
  | { readonly type: "compaction"; readonly compaction: CompactionUpdate }
  | { readonly type: "compaction_chunk"; readonly compactionId: string; readonly text: string }
  | { readonly type: "subagent"; readonly subagent: SubagentUpdate }
  | { readonly type: "session_message"; readonly message: SessionMessageUpdate }
  | {
      readonly type: "state";
      readonly state: string;
      readonly stopReason?: string;
      readonly usage?: StoreUsage;
      readonly error?: PromptError;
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
  readonly error?: PromptError;
}

export interface SessionState {
  configOptions: readonly ConfigOption[];
  models?: {
    readonly current?: string;
    readonly values: readonly { readonly value: string; readonly name: string }[];
  };
  cost?: number;
}

function capabilityPresent(value: unknown): boolean {
  return value === true || record(value) !== undefined;
}

export function detectProtocolGeneration(
  answer: Record<string, unknown> | undefined,
): AcpProtocolGeneration {
  if (record(answer?.["info"]) !== undefined) return 2;
  if (
    record(answer?.["capabilities"]) !== undefined &&
    record(answer?.["agentCapabilities"]) === undefined &&
    record(answer?.["agentInfo"]) === undefined
  ) {
    return 2;
  }

  return 1;
}

export function parseCapabilities(
  answer: Record<string, unknown> | undefined,
  generation: AcpProtocolGeneration,
): AcpAgentCapabilities {
  if (generation === 2) {
    const capabilities = record(answer?.["capabilities"]);
    const sessionCaps = record(capabilities?.["session"]);
    const promptCaps = record(sessionCaps?.["prompt"]);
    const mcpCaps = record(sessionCaps?.["mcp"]);
    const authCaps = record(capabilities?.["auth"]);
    const authMethods = parseAuthMethods(answer?.["authMethods"]);
    const logoutCap = authCaps?.["logout"];

    return {
      protocolGeneration: 2,
      version: nonEmpty(record(answer?.["info"])?.["version"]),
      supportsLoad: sessionCaps !== undefined,
      supportsResume: sessionCaps !== undefined,
      supportsClose: sessionCaps !== undefined,
      supportsDelete: capabilityPresent(sessionCaps?.["delete"]),
      supportsMcpHttp: capabilityPresent(mcpCaps?.["http"]),
      supportsImages: capabilityPresent(promptCaps?.["image"]),
      supportsLogout:
        logoutCap === false ? false : capabilityPresent(logoutCap) || authMethods.length > 0,
      supportsAuthStatus: capabilityPresent(authCaps?.["status"]),
      authMethods,
      meta: { ...record(capabilities?.["_meta"]), ...record(answer?.["_meta"]) },
    };
  }

  const agentCapabilities = record(answer?.["agentCapabilities"]);
  const sessionCapabilities = record(agentCapabilities?.["sessionCapabilities"]);
  const authCapabilities = record(agentCapabilities?.["auth"]);

  return {
    protocolGeneration: 1,
    version: nonEmpty(record(answer?.["agentInfo"])?.["version"]),
    supportsLoad: agentCapabilities?.["loadSession"] === true,
    supportsResume: capabilityPresent(sessionCapabilities?.["resume"]),
    supportsClose: capabilityPresent(sessionCapabilities?.["close"]),
    supportsDelete: capabilityPresent(sessionCapabilities?.["delete"]),
    supportsMcpHttp: record(agentCapabilities?.["mcpCapabilities"])?.["http"] === true,
    supportsImages: record(agentCapabilities?.["promptCapabilities"])?.["image"] === true,
    supportsLogout: capabilityPresent(authCapabilities?.["logout"]),
    supportsAuthStatus: capabilityPresent(authCapabilities?.["status"]),
    authMethods: parseAuthMethods(answer?.["authMethods"]),
    meta: { ...record(agentCapabilities?.["_meta"]), ...record(answer?.["_meta"]) },
  };
}

function parseAuthMethods(value: unknown): AuthMethod[] {
  return records(value).flatMap((method) => {
    const id = nonEmpty(method["methodId"]) ?? nonEmpty(method["id"]);

    if (id === undefined) return [];
    const terminalAuth = record(record(method["_meta"])?.["terminal-auth"]);
    const terminalCommandName = nonEmpty(terminalAuth?.["command"]);

    return [
      {
        id,
        name: nonEmpty(method["name"]) ?? id,
        type: nonEmpty(method["type"]) ?? "agent",
        args: strings(method["args"]),
        env: parseEnvRecord(method["env"]),
        terminalCommand:
          terminalCommandName === undefined
            ? undefined
            : [terminalCommandName, ...strings(terminalAuth?.["args"])],
      },
    ];
  });
}

function parseEnvRecord(value: unknown): Record<string, string> {
  if (Array.isArray(value)) {
    return Object.fromEntries(
      records(value).flatMap((entry) => {
        const envName = nonEmpty(entry["name"]);
        const envValue = str(entry["value"]);

        return envName === undefined || envValue === undefined ? [] : [[envName, envValue]];
      }),
    );
  }

  return Object.fromEntries(
    Object.entries(record(value) ?? {}).flatMap(([key, entryValue]) =>
      typeof entryValue === "string" ? [[key, entryValue]] : [],
    ),
  );
}

export function parseSessionState(value: unknown): SessionState {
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

export function parseConfigOptions(values: unknown): ConfigOption[] {
  return records(values).flatMap((option) => {
    const id = nonEmpty(option["configId"]) ?? nonEmpty(option["id"]);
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

export function parsePermissionRequest(message: Record<string, unknown>): PermissionRequest {
  const v1ToolCall = record(message["toolCall"]);
  let toolCallId = "";
  let title = str(message["title"]);

  if (v1ToolCall !== undefined) {
    toolCallId = str(v1ToolCall["toolCallId"]) ?? "";
    title = str(v1ToolCall["title"]) ?? title;
  } else {
    const subject = record(message["subject"]);
    const subjectType = nonEmpty(subject?.["type"]);

    if (subjectType === "tool_call") {
      const subjectTool = record(subject?.["toolCall"]);

      toolCallId = str(subjectTool?.["toolCallId"]) ?? "";
      title = str(subjectTool?.["title"]) ?? title;
    } else if (subjectType === "command") {
      toolCallId = nonEmpty(subject?.["toolCallId"]) ?? nonEmpty(subject?.["terminalId"]) ?? "";
      title = title ?? str(subject?.["command"]);
    }
  }

  return {
    toolCallId,
    title,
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

function parseUsage(value: unknown): StoreUsage | undefined {
  const usage = record(value);

  if (usage === undefined) return undefined;

  return {
    input: num(usage["inputTokens"]),
    output: num(usage["outputTokens"]),
    cache_read: num(usage["cachedReadTokens"]),
    cache_write: num(usage["cachedWriteTokens"]),
  };
}

function parsePromptError(value: unknown): PromptError | undefined {
  const err = record(value);
  const message = nonEmpty(err?.["message"]);

  return message === undefined ? undefined : { code: num(err?.["code"]), message };
}

export function parsePromptResult(value: unknown): PromptResult {
  const reply = record(value);

  return {
    stopReason: nonEmpty(reply?.["stopReason"]) ?? "end_turn",
    usage: parseUsage(reply?.["usage"]),
    error: parsePromptError(reply?.["error"]),
  };
}

export function parseSessionUpdate(
  value: unknown,
  notificationSessionId: string | undefined,
): SessionUpdate | undefined {
  const update = record(value);
  const updateType = nonEmpty(update?.["sessionUpdate"]);

  if (update === undefined || updateType === undefined) return undefined;

  switch (updateType) {
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const text = readTextBlock(update["content"]);

      return text === undefined
        ? undefined
        : {
            type: updateType === "agent_message_chunk" ? "text" : "thinking",
            text,
            messageId: nonEmpty(update["messageId"]),
          };
    }
    case "agent_message":
    case "agent_thought": {
      const messageId = nonEmpty(update["messageId"]);

      if (messageId === undefined || !Array.isArray(update["content"])) return undefined;

      return {
        type: "message",
        role: updateType === "agent_message" ? "assistant" : "thinking",
        messageId,
        text: readTextBlocks(update["content"]),
      };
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
    case "tool_call_content_chunk": {
      const id = nonEmpty(update["toolCallId"]);

      if (id === undefined) return undefined;
      const content = parseToolContent(update["content"]);

      return content.length === 0 ? undefined : { type: "tool_chunk", id, content };
    }
    case "plan":
      return { type: "plan", entries: parsePlanEntries(update["entries"]) };
    case "plan_update": {
      const plan = record(update["plan"]);

      if (plan?.["type"] !== "items") return { type: "heartbeat" };

      return {
        type: "plan",
        planId: nonEmpty(plan["planId"]),
        entries: parsePlanEntries(plan["entries"]),
      };
    }
    case "plan_removed": {
      const planId = nonEmpty(update["planId"]);

      return planId === undefined ? { type: "heartbeat" } : { type: "plan_removed", planId };
    }
    case "terminal_update": {
      const terminalId = nonEmpty(update["terminalId"]);

      if (terminalId === undefined) return undefined;
      const exitStatus = record(update["exitStatus"]);
      const output = record(update["output"]);

      return {
        type: "terminal",
        terminal: {
          terminalId,
          command: nonEmpty(update["command"]),
          output: str(output?.["data"]),
          exit:
            exitStatus === undefined
              ? undefined
              : {
                  code: num(exitStatus["exitCode"]),
                  signal: nonEmpty(exitStatus["signal"]),
                },
        },
      };
    }
    case "terminal_output_chunk": {
      const terminalId = nonEmpty(update["terminalId"]);
      const data = str(update["data"]);

      return terminalId === undefined || data === undefined
        ? undefined
        : { type: "terminal_output", terminalId, data };
    }
    case "compaction_update": {
      const compactionId = nonEmpty(update["compactionId"]);
      const status = parseCompactionStatus(update["status"]);

      if (compactionId === undefined || status === undefined) return undefined;

      return {
        type: "compaction",
        compaction: {
          compactionId,
          status,
          summary: Array.isArray(update["summary"]) ? readTextBlocks(update["summary"]) : undefined,
        },
      };
    }
    case "compaction_summary_chunk": {
      const compactionId = nonEmpty(update["compactionId"]);
      const text = readTextBlock(update["content"]);

      return compactionId === undefined || text === undefined
        ? undefined
        : { type: "compaction_chunk", compactionId, text };
    }
    case "subagent_update": {
      const childSessionId = nonEmpty(update["sessionId"]);

      if (childSessionId === undefined) return undefined;
      const state = record(update["state"]);
      const stateName = nonEmpty(state?.["state"]);
      const stopReason = nonEmpty(state?.["stopReason"]);
      const error = nonEmpty(record(state?.["error"])?.["message"]);

      return {
        type: "subagent",
        subagent: {
          sessionId: childSessionId,
          title: nonEmpty(update["title"]),
          description: nonEmpty(update["description"]),
          status:
            state === undefined ? undefined : classifySubagentStatus(stateName, stopReason, error),
          error,
        },
      };
    }
    case "session_message": {
      const messageId = nonEmpty(update["messageId"]);

      if (notificationSessionId === undefined || messageId === undefined) return undefined;

      return {
        type: "session_message",
        message: {
          sessionId: notificationSessionId,
          messageId,
          senderSessionId: nonEmpty(update["senderSessionId"]),
          recipientSessionId: nonEmpty(update["recipientSessionId"]),
          text: Array.isArray(update["content"]) ? readTextBlocks(update["content"]) : "",
        },
      };
    }
    case "state_update": {
      const state = nonEmpty(update["state"]);

      if (state === undefined) return undefined;

      return {
        type: "state",
        state,
        stopReason: nonEmpty(update["stopReason"]),
        usage: parseUsage(update["usage"]),
        error: parsePromptError(update["error"]),
      };
    }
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

function parseCompactionStatus(value: unknown): CompactionStatus | undefined {
  switch (value) {
    case "in_progress":
    case "completed":
    case "failed":
    case "cancelled":
      return value;
    default:
      return undefined;
  }
}

function classifySubagentStatus(
  state: string | undefined,
  stopReason: string | undefined,
  error: string | undefined,
): SubagentStatus {
  if (state === "running" || state === "requires_action") return "running";
  if (
    stopReason === "error" ||
    stopReason === "refusal" ||
    stopReason === "max_tokens" ||
    stopReason === "max_turn_requests" ||
    error !== undefined
  ) {
    return "failed";
  }
  if (stopReason === "cancelled" || state === "unknown") return "cancelled";

  return "completed";
}

function parsePlanEntries(value: unknown): PlanEntry[] {
  return records(value).flatMap((entry) => {
    const content = str(entry["content"]);

    return content === undefined
      ? []
      : [{ content, status: nonEmpty(entry["status"]) ?? "pending" }];
  });
}

function parseToolContent(value: unknown): ToolContent[] {
  const item = record(value);

  if (item?.["type"] === "content") {
    const text = readTextBlock(item["content"]);

    return text === undefined ? [] : [{ type: "text", text }];
  }

  if (item?.["type"] === "diff") {
    const changes = records(item["changes"]);

    if (changes.length > 0) {
      return changes.flatMap((change) => {
        const path = nonEmpty(change["path"]);
        const newText = str(change["newText"]);

        return path === undefined || newText === undefined
          ? []
          : [{ type: "diff", path, oldText: str(change["oldText"]), newText }];
      });
    }

    const path = nonEmpty(item["path"]);
    const newText = str(item["newText"]);

    return path === undefined || newText === undefined
      ? []
      : [{ type: "diff", path, oldText: str(item["oldText"]), newText }];
  }

  if (item?.["type"] === "terminal") {
    const terminalId = nonEmpty(item["terminalId"]);

    return terminalId === undefined ? [] : [{ type: "terminal", terminalId }];
  }

  return [];
}

function readTextBlocks(blocks: readonly unknown[]): string {
  return blocks
    .flatMap((block) => {
      const text = readTextBlock(block);

      return text === undefined ? [] : [text];
    })
    .join("");
}

function readTextBlock(value: unknown): string | undefined {
  const block = record(value);

  return block?.["type"] === "text" ? str(block["text"]) : undefined;
}

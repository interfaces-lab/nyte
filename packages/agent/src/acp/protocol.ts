import type { ApiJSONObject, StoreUsage } from "@nyte-ai/sdk/server";
import { list, nonEmpty, num, record, records, str, strings } from "../read.ts";

/**
 * The generation of the Agent Client Protocol an agent speaks. Generation 2 renames methods and
 * fields, and ends a prompt with a state update instead of the prompt's answer.
 */
export type AcpProtocolGeneration = 1 | 2;

/** A way an agent offers to sign in, from its `initialize` answer. */
export interface AuthMethod {
  readonly id: string;
  readonly name: string;
  /** Such as `agent` or `terminal`. It is `agent` when the agent leaves it out. */
  readonly type: string;
  /** Arguments to start the agent with for a terminal sign-in. */
  readonly args: readonly string[];
  /** Variables to start the agent with for a terminal sign-in. */
  readonly env: Readonly<Record<string, string>>;
  /** The command and arguments that sign in from a terminal, when the agent names one. */
  readonly terminalCommand?: readonly string[];
}

/** What an agent can do, from its `initialize` answer, read the same for both generations. */
export interface AcpAgentCapabilities {
  readonly protocolGeneration: AcpProtocolGeneration;
  /** The agent's own version, such as `1.4.2`. */
  readonly version?: string;
  readonly supportsLoad: boolean;
  readonly supportsResume: boolean;
  readonly supportsClose: boolean;
  readonly supportsDelete: boolean;
  /** Whether the agent can reach an MCP server over HTTP, as Nyte serves its tools. */
  readonly supportsMcpHttp: boolean;
  readonly supportsImages: boolean;
  readonly supportsLogout: boolean;
  /** Whether the agent answers `auth/status` with the accounts it is signed in to. */
  readonly supportsAuthStatus: boolean;
  readonly authMethods: readonly AuthMethod[];
  /** The agent's `_meta` fields, for extensions this client reads by name. */
  readonly meta: Readonly<Record<string, unknown>>;
}

/** A session setting the agent lets the client choose, such as its model or thinking level. */
export interface ConfigOption {
  readonly id: string;
  /** What the option sets, such as `model` or `thought_level`. */
  readonly category?: string;
  /** The value chosen now. */
  readonly current?: string;
  readonly values: readonly { readonly value: string; readonly name: string }[];
}

/** A piece of what a tool call shows: text, a file's change, or a terminal it runs in. */
export type ToolContent =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "diff";
      readonly path: string;
      readonly oldText?: string;
      readonly newText: string;
    }
  | { readonly type: "terminal"; readonly terminalId: string };

/**
 * A tool call as one update reports it. The first update starts the call, and later ones carry
 * only the fields that changed, so a field left out keeps its last value.
 */
export interface ToolCall {
  readonly id: string;
  /** Whether this update starts the call (`tool_call`) or changes it (`tool_call_update`). */
  readonly started: boolean;
  readonly name?: string;
  /** What the call does, in the agent's words, such as `Read src/main.ts`. */
  readonly title?: string;
  /** Such as `read`, `edit` or `execute`. */
  readonly kind?: string;
  /** Such as `pending`, `in_progress`, `completed` or `failed`. */
  readonly status?: string;
  readonly rawInput?: ApiJSONObject;
  readonly rawOutput?: unknown;
  readonly content?: readonly ToolContent[];
  /** The paths of the files the call touches. */
  readonly locations?: readonly string[];
}

/** One step of an agent's plan. */
export interface PlanEntry {
  readonly content: string;
  /** Such as `pending`, `in_progress` or `completed`. */
  readonly status: string;
}

/** How a terminal's command ended: its exit code, or the signal that ended it. */
export interface TerminalExit {
  readonly code?: number;
  readonly signal?: string;
}

/** A terminal the agent runs a command in. A field left out keeps its last value. */
export interface TerminalUpdate {
  readonly terminalId: string;
  readonly command?: string;
  /** The terminal's whole output so far. */
  readonly output?: string;
  /** Set once the command has ended. */
  readonly exit?: TerminalExit;
}

/** Where a compaction the agent runs on its own is. */
export type CompactionStatus = "in_progress" | "completed" | "failed" | "cancelled";

/** A compaction the agent runs on its own, with its summary once it is written. */
export interface CompactionUpdate {
  readonly compactionId: string;
  readonly status: CompactionStatus;
  readonly summary?: string;
}

/** Where a subagent's session is, read from its state and stop reason. */
export type SubagentStatus = "running" | "completed" | "failed" | "cancelled";

/** A subagent the agent started, in a session of its own. */
export interface SubagentUpdate {
  /** The subagent's session. */
  readonly sessionId: string;
  readonly title?: string;
  readonly description?: string;
  /** Absent when the update doesn't say. */
  readonly status?: SubagentStatus;
  readonly error?: string;
}

/** A message one of an agent's sessions sent to another, such as a subagent's report. */
export interface SessionMessageUpdate {
  /** The session the update arrived on. */
  readonly sessionId: string;
  readonly messageId: string;
  readonly senderSessionId?: string;
  readonly recipientSessionId?: string;
  readonly text: string;
}

/** Why a prompt failed, as the agent reports it. */
export interface PromptError {
  /** The JSON-RPC error code, such as `-32000` when the agent asks to sign in. */
  readonly code?: number;
  readonly message: string;
}

/**
 * One `session/update` notification, read into a shape that is the same for both generations.
 * `heartbeat` stands for an update that is valid but carries nothing this client shows. It still
 * tells the client the agent is alive.
 */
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

/** An agent asking the client to allow something, such as a tool call or a command. */
export interface PermissionRequest {
  /** The tool call or terminal it is about. Empty when the request names neither. */
  readonly toolCallId: string;
  readonly title?: string;
  /** The answers the agent offers, each of a `kind` such as `allow_once` or `reject_once`. */
  readonly options: readonly {
    readonly optionId: string;
    readonly name: string;
    readonly kind: string;
  }[];
}

/** How a prompt ended. */
export interface PromptResult {
  /** Such as `end_turn`, `cancelled`, `refusal` or `max_tokens`. */
  readonly stopReason: string;
  readonly usage?: StoreUsage;
  readonly error?: PromptError;
}

/** What the client knows of a session's settings. It changes as the agent sends updates. */
export interface SessionState {
  configOptions: readonly ConfigOption[];
  /**
   * The models the agent lists apart from its config options. Only a generation 1 agent is
   * switched to another model through them.
   */
  models?: {
    readonly current?: string;
    readonly values: readonly { readonly value: string; readonly name: string }[];
  };
  /** What the session has cost so far, as the agent last reported it. */
  cost?: number;
}

function capabilityPresent(value: unknown): boolean {
  return value === true || record(value) !== undefined;
}

/**
 * Tells which generation an agent speaks from its `initialize` answer. An answer with `info`, or
 * with `capabilities` and none of generation 1's fields, is generation 2. Any other is 1.
 */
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

/**
 * Reads what an agent can do from its `initialize` answer, in the shape of the given generation.
 * A capability the answer leaves out is read as unsupported.
 */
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

/** Reads a session's settings from its `session/new`, `session/load` or `session/resume` answer. */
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

/**
 * Reads a session's config options. Only options that pick one value from a list are kept, and
 * grouped values are flattened into one list.
 */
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

/**
 * Reads a `session/request_permission` request. Generation 1 names a tool call, and generation 2
 * names a subject, which is a tool call or a command.
 */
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

/**
 * Reads a generation 1 agent's answer to `session/prompt`. A missing stop reason reads as
 * `end_turn`.
 */
export function parsePromptResult(value: unknown): PromptResult {
  const reply = record(value);

  return {
    stopReason: nonEmpty(reply?.["stopReason"]) ?? "end_turn",
    usage: parseUsage(reply?.["usage"]),
    error: parsePromptError(reply?.["error"]),
  };
}

/**
 * Reads the `update` of a `session/update` notification. `notificationSessionId` is the session
 * the notification names, which a `session_message` update needs. It returns undefined for a value
 * that isn't an update or lacks a field it needs, and a heartbeat for an update this client
 * doesn't show.
 */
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

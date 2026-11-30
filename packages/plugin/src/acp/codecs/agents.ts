import type {
  PermissionOption,
  SessionUpdate,
  ToolCallUpdate,
} from "@agentclientprotocol/sdk/unstable";
import { Type } from "typebox";
import { Value } from "typebox/value";

export interface SubagentReport {
  readonly child: string;
  readonly milestone?: "launched";
  readonly title?: string;
  readonly status: "running" | "completed" | "failed";
  readonly result?: string;
}

export interface SessionSubagentReport extends SubagentReport {
  readonly sessionId: string;
}

export interface Dialect {
  readonly capabilityMeta?: Readonly<Record<string, unknown>>;
  readonly notifications: ReadonlyMap<
    string,
    (params: unknown) => SessionSubagentReport | undefined
  >;
  findSubagent(update: SessionUpdate): string | undefined;
  readSubagent(tool: ToolCallUpdate): SubagentReport | undefined;
  readTitle(tool: ToolCallUpdate): string | undefined;
  filterPermissionOptions(options: readonly PermissionOption[]): readonly PermissionOption[];
}

const anyRecord = Type.Record(Type.String(), Type.Unknown());

const devinSubagentStart = Type.Object({
  agentId: Type.String(),
  title: Type.Optional(Type.String()),
});

const devinSubagentEnd = Type.Object({
  agentId: Type.String(),
  success: Type.Optional(Type.Boolean()),
  summary: Type.Optional(Type.String()),
});

const devinSubagentContext = Type.Object({ parentAgentId: Type.String() });

const claudeAgentInput = Type.Object({
  prompt: Type.String(),
  description: Type.Optional(Type.String()),
  run_in_background: Type.Optional(Type.Boolean()),
});

const claudeToolMeta = Type.Object({ claudeCode: Type.Object({ toolName: Type.String() }) });

const copilotTaskInput = Type.Object({
  agent_type: Type.String(),
  prompt: Type.String(),
  description: Type.Optional(Type.String()),
  mode: Type.Optional(Type.String()),
});

const copilotTaskOutput = Type.Object({ content: Type.String() });

const copilotSessionEvent = Type.Object({
  sessionId: Type.String(),
  type: Type.String(),
  agentId: Type.Optional(Type.String()),
  data: Type.Optional(
    Type.Object({
      deltaContent: Type.Optional(Type.String()),
      parentToolCallId: Type.Optional(Type.String()),
      toolCallId: Type.Optional(Type.String()),
      error: Type.Optional(Type.String()),
    }),
  ),
});

const COPILOT_META = "github.com/copilot";

const copilotToolMeta = Type.Object({ agentId: Type.String() });

const antigravityChild = Type.Object({ Prompt: Type.String(), Role: Type.String() });

const antigravityLaunch = Type.Union([
  antigravityChild,
  Type.Object({ Subagents: Type.Array(antigravityChild, { minItems: 1 }) }),
]);

const antigravitySwarmInput = Type.Object({
  action: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
  role: Type.Optional(Type.String()),
  brief: Type.Optional(Type.String()),
  title: Type.Optional(Type.String()),
  model: Type.Optional(Type.String()),
  op: Type.Optional(Type.String()),
  channel: Type.Optional(Type.String()),
  swarm: Type.Optional(Type.String()),
  status: Type.Optional(Type.Boolean()),
  n: Type.Optional(Type.Number()),
  tasks: Type.Optional(Type.Array(Type.String())),
});

const ANTIGRAVITY_LAUNCH_TITLE = /^Run(?:ning)? invoke_subagent\??$/u;

const ANTIGRAVITY_SWARM_TITLE = /^Run(?:ning)? (swarm|post_message|read_board|swarm_wait)\??$/u;

const MAX_SWARM_ADD_LAUNCHES = 64;

const ANTIGRAVITY_LAUNCHED = "Running in the background. It reports back on its own.";

const DEVIN_SPAWN_TITLE = /^Ran \S+ subagent (?<title>.+)$/u;

export const standardCodec: Dialect = {
  notifications: new Map(),
  findSubagent: () => undefined,
  readSubagent: () => undefined,
  readTitle: () => undefined,
  filterPermissionOptions: (options) => options,
};

export function devinCodec(): Dialect {
  const unlinkedSpawns: string[] = [];
  const spawnByAgent = new Map<string, string>();
  const childId = (agentId: string) => spawnByAgent.get(agentId) ?? agentId;

  return {
    ...standardCodec,
    findSubagent(update) {
      const context = readProperty(readMeta(update), "cognition.ai/subagent_context");

      return Value.Check(devinSubagentContext, context) && context.parentAgentId !== "root"
        ? childId(context.parentAgentId)
        : undefined;
    },
    readSubagent(tool) {
      const end = readProperty(readMeta(tool), "cognition.ai/subagent_completed");

      if (Value.Check(devinSubagentEnd, end)) {
        return {
          child: childId(end.agentId),
          status: end.success === false ? "failed" : "completed",
          result: end.summary,
        };
      }

      const start = readProperty(readMeta(tool), "cognition.ai/subagent_started");

      if (Value.Check(devinSubagentStart, start)) {
        const spawn = unlinkedSpawns.length === 1 ? unlinkedSpawns.pop() : undefined;

        if (spawn !== undefined) spawnByAgent.set(start.agentId, spawn);

        return { child: childId(start.agentId), title: start.title, status: "running" };
      }

      const finished = tool.status === "completed" || tool.status === "failed";

      const seen =
        unlinkedSpawns.includes(tool.toolCallId) ||
        [...spawnByAgent.values()].includes(tool.toolCallId);

      const spawning =
        readProperty(readMeta(tool), "cognition.ai/inferenceToolName") === "run_subagent";

      if (!spawning || finished || seen) return undefined;
      unlinkedSpawns.push(tool.toolCallId);

      return {
        child: tool.toolCallId,
        title: DEVIN_SPAWN_TITLE.exec(tool.title ?? "")?.groups?.title,
        status: "running",
      };
    },
    readTitle(tool) {
      const name = readProperty(readMeta(tool), "cognition.ai/inferenceToolName");
      const untitled = tool.title === undefined || tool.title === "Tool";

      return Value.Check(Type.String(), name) && name !== "run_subagent" && untitled
        ? name
        : undefined;
    },
    filterPermissionOptions: (options) =>
      options.filter((option) => option.optionId.trim() !== "plan_bypass"),
  };
}

export function antigravityCodec(): Dialect {
  const launches = new Map<string, string>();

  return {
    ...standardCodec,
    readSubagent(tool) {
      if (
        ANTIGRAVITY_LAUNCH_TITLE.test(tool.title ?? "") &&
        Value.Check(antigravityLaunch, tool.rawInput)
      ) {
        const children = "Subagents" in tool.rawInput ? tool.rawInput.Subagents : [tool.rawInput];
        launches.set(tool.toolCallId, children.map((child) => child.Role).join(", "));
      } else if (
        ANTIGRAVITY_SWARM_TITLE.exec(tool.title ?? "")?.[1] === "swarm" &&
        readProperty(readMeta(tool), "is_mcp_tool_call") !== true &&
        Value.Check(antigravitySwarmInput, tool.rawInput) &&
        tool.rawInput.action?.trim().toLowerCase() === "add"
      ) {
        launches.set(tool.toolCallId, formatSwarmAddTitle(tool.rawInput));
      }

      const title = launches.get(tool.toolCallId);

      if (title === undefined) return undefined;

      if (tool.status === "failed") return { child: tool.toolCallId, title, status: "failed" };

      return tool.status === "completed"
        ? {
            child: tool.toolCallId,
            title,
            status: "running",
            milestone: "launched",
            result: ANTIGRAVITY_LAUNCHED,
          }
        : { child: tool.toolCallId, title, status: "running" };
    },
    readTitle(tool) {
      const match = ANTIGRAVITY_SWARM_TITLE.exec(tool.title ?? "");

      if (match === null || readProperty(readMeta(tool), "is_mcp_tool_call") === true) {
        return undefined;
      }
      const input = Value.Check(antigravitySwarmInput, tool.rawInput) ? tool.rawInput : undefined;

      return formatSwarmToolTitle(match[1], input);
    },
  };
}

export function claudeCodec(): Dialect {
  return {
    ...standardCodec,
    readSubagent(tool) {
      const meta = readMeta(tool);
      const name = Value.Check(claudeToolMeta, meta) ? meta.claudeCode.toolName : undefined;

      if ((name !== "Agent" && name !== "Task") || !Value.Check(claudeAgentInput, tool.rawInput)) {
        return undefined;
      }

      return {
        child: tool.toolCallId,
        title: tool.rawInput.description,
        status: subagentStatus(tool, tool.rawInput.run_in_background === true),
      };
    },
  };
}

export function copilotCodec(): Dialect {
  const taskByAgent = new Map<string, string>();
  let lastDelta: { readonly text: string; readonly task: string | undefined } | undefined;

  const readSessionEvent = (params: unknown): SessionSubagentReport | undefined => {
    if (!Value.Check(copilotSessionEvent, params)) return undefined;
    const data = params.data ?? {};
    const toolCallId = data.toolCallId;

    switch (params.type) {
      case "assistant.message_delta":
      case "assistant.reasoning_delta":
        if (data.deltaContent !== undefined) {
          lastDelta = {
            text: data.deltaContent,
            task:
              data.parentToolCallId ??
              (params.agentId === undefined ? undefined : taskByAgent.get(params.agentId)),
          };
        }

        return undefined;
      case "subagent.started":
        if (params.agentId !== undefined && toolCallId !== undefined) {
          taskByAgent.set(params.agentId, toolCallId);
        }

        return undefined;
      case "subagent.completed":
      case "subagent.failed":
        if (params.agentId !== undefined) taskByAgent.delete(params.agentId);

        return toolCallId === undefined
          ? undefined
          : {
              sessionId: params.sessionId,
              child: copilotChildId(toolCallId),
              status: params.type === "subagent.failed" ? "failed" : "completed",
              result: data.error,
            };
      default:
        return undefined;
    }
  };

  return {
    ...standardCodec,
    capabilityMeta: {
      [COPILOT_META]: {
        events: [
          "subagent.started",
          "subagent.completed",
          "subagent.failed",
          "assistant.message_delta",
          "assistant.reasoning_delta",
        ],
      },
    },
    notifications: new Map([[`${COPILOT_META}/sessionEvent`, readSessionEvent]]),
    findSubagent(update) {
      if (
        update.sessionUpdate === "agent_message_chunk" ||
        update.sessionUpdate === "agent_thought_chunk"
      ) {
        const previous = lastDelta;
        lastDelta = undefined;
        const sameText = update.content.type === "text" && update.content.text === previous?.text;

        return previous?.task !== undefined && sameText ? copilotChildId(previous.task) : undefined;
      }

      if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") {
        return undefined;
      }

      const meta = readProperty(readMeta(update), COPILOT_META);
      const task = Value.Check(copilotToolMeta, meta) ? taskByAgent.get(meta.agentId) : undefined;

      return task === undefined ? undefined : copilotChildId(task);
    },
    readSubagent(tool) {
      if (!Value.Check(copilotTaskInput, tool.rawInput)) return undefined;

      const output = Value.Check(copilotTaskOutput, tool.rawOutput)
        ? tool.rawOutput.content
        : undefined;

      const status = subagentStatus(tool, tool.rawInput.mode === "background");

      return {
        child: copilotChildId(tool.toolCallId),
        title: tool.rawInput.description,
        status,
        result: status === "running" ? undefined : output,
      };
    },
  };
}

function readProperty(source: unknown, key: string): unknown {
  return Value.Check(anyRecord, source) ? source[key] : undefined;
}

export function readMeta(source: unknown): unknown {
  return readProperty(source, "_meta");
}

function copilotChildId(taskToolCallId: string): string {
  return `copilot-task:${taskToolCallId}`;
}

function subagentStatus(tool: ToolCallUpdate, background: boolean): SubagentReport["status"] {
  if (tool.status === "failed") return "failed";

  return tool.status === "completed" && !background ? "completed" : "running";
}

function formatSwarmAddTitle(input: {
  readonly name?: string;
  readonly role?: string;
  readonly n?: number;
  readonly tasks?: readonly string[];
}): string {
  const baseName = input.name?.trim().replace(/^@/u, "") ?? "";
  const tasks = input.tasks ?? [];

  const requestedCount =
    input.n !== undefined && Number.isFinite(input.n) ? Math.trunc(input.n) : 0;

  const count = Math.min(Math.max(tasks.length, requestedCount, 1), MAX_SWARM_ADD_LAUNCHES);

  const roleSuffix =
    input.role !== undefined && input.role.trim().length > 0 && input.role !== "worker"
      ? ` (${input.role.trim()})`
      : "";

  if (count === 1) {
    return baseName.length > 0 ? `@${baseName}${roleSuffix}` : `Swarm worker${roleSuffix}`;
  }

  return Array.from({ length: count }, (_, index) =>
    baseName.length > 0
      ? `@${baseName}-${index + 1}${roleSuffix}`
      : `Swarm worker ${index + 1}${roleSuffix}`,
  ).join(", ");
}

function formatSwarmToolTitle(
  tool: string | undefined,
  input:
    | {
        readonly action?: string;
        readonly name?: string;
        readonly title?: string;
        readonly model?: string;
        readonly op?: string;
        readonly channel?: string;
        readonly swarm?: string;
        readonly status?: boolean;
      }
    | undefined,
): string | undefined {
  const channel = input?.channel?.trim().replace(/^#/u, "") ?? "";

  switch (tool) {
    case "swarm":
      switch (input?.action?.trim().toLowerCase()) {
        case "title": {
          const title = input.title?.trim() ?? "";

          return title.length > 0 ? `Set swarm title "${title}"` : "Set swarm title";
        }
        case "status":
          return "Check swarm status";
        case "models":
          return "List swarm models";
        case "kill": {
          const name = input.name?.trim().replace(/^@/u, "") ?? "";

          return name.length > 0 ? `Stop @${name}` : "Stop swarm worker";
        }
        case "model": {
          const name = input.name?.trim().replace(/^@/u, "") ?? "";
          const model = input.model?.trim() ?? "";

          if (name.length > 0 && model.length > 0) return `Switch @${name} to ${model}`;

          return model.length > 0 ? `Switch model to ${model}` : "Switch swarm model";
        }
        case "channel": {
          const op = input.op?.trim() ?? "";

          if (op.length > 0 && channel.length > 0) return `Swarm channel ${op} #${channel}`;

          return op.length > 0 ? `Swarm channel ${op}` : "Manage swarm channels";
        }
        case "join": {
          const swarm = input.swarm?.trim() ?? "";

          return swarm.length > 0 ? `Join swarm ${swarm}` : "Join swarm";
        }
        default:
          return undefined;
      }
    case "post_message":
      return channel.length > 0 && channel !== "main"
        ? `Post to #${channel}`
        : "Post to swarm board";
    case "read_board":
      if (input?.status === true) return "Read swarm status";

      return channel.length > 0 && channel !== "main" && channel !== "*"
        ? `Read #${channel}`
        : "Read swarm board";
    case "swarm_wait":
      return "Wait for swarm board";
    default:
      return undefined;
  }
}

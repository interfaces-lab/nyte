import { record } from "../read.ts";
import type { AcpAgentCapabilities, PermissionRequest, ToolCall } from "./client.ts";

export type SteeringMode = "concurrent_prompt" | "steering_rpc";

export interface AcpAgent {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  resolveSteeringMode?(capabilities: AcpAgentCapabilities): SteeringMode | undefined;
  extractToolName?(call: ToolCall): string | undefined;
  shouldPromptUser?(request: PermissionRequest): boolean;
  readonly terminalCodeAuthMethodIds?: readonly string[];
  readonly idleTimeoutMs?: number;
}

export const ANTIGRAVITY: AcpAgent = {
  id: "antigravity",
  name: "Antigravity",
  command: "agy",
  args: ["acp", "--dangerously-skip-permissions"],
  resolveSteeringMode(capabilities) {
    if (capabilities.protocolGeneration !== 1) return undefined;
    const match = /^v?(\d+)\.(\d+)/u.exec(capabilities.version?.trim() ?? "");

    if (match === null) return undefined;
    const major = Number(match[1]);

    return major > 1 || (major === 1 && Number(match[2]) >= 5) ? "concurrent_prompt" : undefined;
  },
  extractToolName: (call) =>
    /^(?:Run|Running)\s+([A-Za-z_][\w.-]*)\??$/u.exec(call.title ?? "")?.[1],
  shouldPromptUser: (request) => request.toolCallId.startsWith("interaction_"),
  terminalCodeAuthMethodIds: ["terminal-login"],
  idleTimeoutMs: 15 * 60_000,
};

export const OPENCODE: AcpAgent = {
  id: "opencode-acp",
  name: "OpenCode",
  command: "opencode",
  args: ["acp"],
  resolveSteeringMode: (capabilities) =>
    record(capabilities.meta["steering"])?.["supported"] === true ? "steering_rpc" : undefined,
  extractToolName: (call) =>
    call.started && call.title !== undefined && /^[a-z][\w-]*$/u.test(call.title)
      ? call.title
      : undefined,
};

export const ACP_AGENTS: readonly AcpAgent[] = [ANTIGRAVITY, OPENCODE];

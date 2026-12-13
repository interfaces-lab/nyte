import type { AgentInfo, PermissionRequest, ToolCall } from "./client.ts";

/**
 * How an agent takes a message sent while its prompt runs: a second `session/prompt`, or the
 * `_session/steering` extension.
 */
export type Steering = "prompt" | "extension";

/** One agent the ACP engine runs: how to start it, and the few ways it differs from the protocol. */
export interface AcpAgent {
  /** The provider ID. */
  readonly id: string;
  readonly name: string;
  /** The executable, by name on PATH or by absolute path. */
  readonly command: string;
  readonly args: readonly string[];
  /** Added to the worker's environment; a variable given as undefined is removed. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** How the agent steers, from what its `initialize` said; undefined when it can't. */
  steering?(info: AgentInfo): Steering | undefined;
  /** The tool's own name, when the agent puts it somewhere the protocol has no field for. */
  toolName?(call: ToolCall): string | undefined;
  /** Whether a permission request is a question for the user rather than an approval. */
  asksUser?(request: PermissionRequest): boolean;
  /**
   * Terminal sign-in methods whose program prints a link, then reads the code the page shows
   * from its stdin, which Nyte can relay without a terminal.
   */
  readonly pasteLogin?: readonly string[];
  /** A prompt that sends nothing for this long, with no tool running, fails the turn. */
  readonly idleTimeoutMs?: number;
}

const ANTIGRAVITY_TITLED_TOOL = /^(?:Run|Running)\s+([A-Za-z_][\w.-]*)\??$/u;

const IDENTIFIER = /^[a-z][\w-]*$/u;

/**
 * `agy acp`. It names a tool in the call's title ("Running html_render", "Run edit_file?"), asks
 * its own questions as permission requests whose call ID starts with `interaction_`, and from
 * 1.5.0 reads a prompt sent mid-turn as a steer. It can leave a prompt open with nothing sent.
 */
export const ANTIGRAVITY: AcpAgent = {
  id: "antigravity",
  name: "Antigravity",
  command: "agy",
  args: ["acp", "--dangerously-skip-permissions"],
  steering: (info) => (atLeast(info.version, [1, 5, 0]) ? "prompt" : undefined),
  toolName: (call) => ANTIGRAVITY_TITLED_TOOL.exec(call.title ?? "")?.[1],
  asksUser: (request) => request.toolCallId.startsWith("interaction_"),
  pasteLogin: ["terminal-login"],
  idleTimeoutMs: 15 * 60_000,
};

/**
 * `opencode acp`. Before it sends the input, a call's title is the tool's name ("shell"). It
 * refuses a second prompt while one runs, and steers only where it advertises
 * `_meta.steering.supported`.
 */
export const OPENCODE: AcpAgent = {
  id: "opencode-acp",
  name: "OpenCode",
  command: "opencode",
  args: ["acp"],
  steering: (info) => {
    const steering = info.meta["steering"];

    return typeof steering === "object" &&
      steering !== null &&
      "supported" in steering &&
      steering.supported === true
      ? "extension"
      : undefined;
  },
  toolName: (call) =>
    call.started && call.title !== undefined && IDENTIFIER.test(call.title)
      ? call.title
      : undefined,
};

export const ACP_AGENTS: readonly AcpAgent[] = [ANTIGRAVITY, OPENCODE];

function atLeast(version: string | undefined, least: readonly number[]): boolean {
  const parts = /^v?(\d+)\.(\d+)\.(\d+)/u
    .exec(version?.trim() ?? "")
    ?.slice(1)
    .map(Number);

  if (parts === undefined) return false;

  for (const [index, wanted] of least.entries()) {
    const part = parts[index] ?? 0;

    if (part !== wanted) return part > wanted;
  }

  return true;
}

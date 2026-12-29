import { agentEnv } from "../agents/find.ts";
import { VERSION } from "../version.ts";

/** The environment Claude Code starts in, without what a Claude Code session around Nyte left there. */
export function claudeEnv(
  env: NodeJS.ProcessEnv,
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  return agentEnv(env, {
    ...CLAUDE_HOST_SESSION_VARS,
    CLAUDE_AGENT_SDK_CLIENT_APP: `nyte/${VERSION}`,
    ...extra,
  });
}

const CLAUDE_HOST_SESSION_VARS = {
  CLAUDECODE: undefined,
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_CODE_HOST_SESSION_ID: undefined,
  CLAUDE_CODE_CHILD_SESSION: undefined,
  CLAUDE_CODE_SESSION_ATTENDED: undefined,
  CLAUDE_CODE_MESSAGING_SOCKET: undefined,
  CLAUDE_CODE_MESSAGING_TOKEN: undefined,
  CLAUDE_CODE_EXECPATH: undefined,
  CLAUDE_CODE_DESKTOP_APP_VERSION: undefined,
  CLAUDE_EFFORT: undefined,
  CLAUDE_PID: undefined,
  CLAUDE_AGENT_SDK_VERSION: undefined,
  CLAUDE_CODE_RESUME_INTERRUPTED_TURN: undefined,
} as const;

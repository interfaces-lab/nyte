/** What one agent of an attempt runs with. The runner writes it, and the tool server reads it. */
export interface AgentSetup {
  readonly agent: string;
  /** Where the agent works. */
  readonly folder: string;
  /** The folder around the workspace, which the agent can see. */
  readonly place: string;
  /** The harness's own files, which nothing points the agent to. */
  readonly control: string;
  readonly home: string;
  readonly path: string;
  readonly skills: string;
  readonly env: string;
  readonly model: string;
  readonly effort?: string;
  readonly answers: readonly string[];
  readonly search?: string;
  readonly omitSections: readonly string[];
  readonly trace: string;
  readonly background: string;
  /** The session file of the real chat the main agent goes on with. */
  readonly history?: string;
}

/** The agent that talks to the user, as opposed to a subagent. */
export const MAIN_AGENT = "main";

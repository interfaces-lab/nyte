export type HostStatus = "running" | "restarting" | "issues" | "stopped";

export type HostIssue = "engine" | "update-host" | "unreachable";

export interface HostProbe {
  /** The app is starting the server, or replacing it with its own build. */
  readonly starting: boolean;
  /** The app's connection to the server is open. */
  readonly connected: boolean;
  /** Whether the server has its engine, when known. */
  readonly engine: boolean | undefined;
  /** The server still has to restart to finish an update. It works meanwhile, so this isn't trouble. */
  readonly stale: boolean;
  /** The app couldn't start the server. */
  readonly failed: boolean;
}

export interface HostReading {
  readonly status: HostStatus;
  readonly issues: readonly HostIssue[];
}

export function readHostStatus(probe: HostProbe): HostReading {
  if (probe.starting) return { status: "restarting", issues: [] };

  if (!probe.connected) return { status: "stopped", issues: probe.failed ? ["unreachable"] : [] };

  const issues: readonly HostIssue[] = [
    ...(probe.engine === false ? (["engine"] as const) : []),
    ...(probe.stale ? (["update-host"] as const) : []),
  ];

  return { status: issues.includes("engine") ? "issues" : "running", issues };
}

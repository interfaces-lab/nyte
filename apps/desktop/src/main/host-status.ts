export type HostStatus = "running" | "restarting" | "issues" | "stopped";

export type HostIssue = "engine" | "update-host" | "unreachable";

export interface HostProbe {
  readonly starting: boolean;
  readonly connected: boolean;
  readonly engine: boolean | undefined;
  readonly stale: boolean;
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

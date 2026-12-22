export const GROUPINGS = ["none", "repository", "updated", "environment"] as const;

export const SORTS = ["created", "updated", "status"] as const;

export const SHOW_FIELDS = ["updated"] as const;

export const STATUSES = ["needs-you", "working", "stopped", "draft", "settled"] as const;

export const ENVIRONMENTS = ["cloud", "local"] as const;

export type SessionGrouping = (typeof GROUPINGS)[number];

export type SessionSort = (typeof SORTS)[number];

export type SessionShowField = (typeof SHOW_FIELDS)[number];

export type SessionStatus = (typeof STATUSES)[number];

export type SessionEnvironment = (typeof ENVIRONMENTS)[number];

export interface SessionViewSettings {
  readonly grouping: SessionGrouping;
  readonly sort: SessionSort;
  readonly show: readonly SessionShowField[];
  readonly statuses: readonly SessionStatus[];
  readonly environments: readonly SessionEnvironment[];
  readonly archived: boolean;
}

export const DEFAULT_SESSION_VIEW: SessionViewSettings = Object.freeze({
  grouping: "repository",
  sort: "created",
  show: ["updated"] as const,
  statuses: [],
  environments: [],
  archived: false,
});

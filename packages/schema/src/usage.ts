import { Type } from "typebox";
import { idSchema } from "./ids.ts";
import { UsageType } from "./models.ts";
import type { Decoded } from "./schema.ts";
import { nullable } from "./wire/nullable.ts";

const DayType = Type.String({ pattern: String.raw`^\d{4}-\d{2}-\d{2}$` });

/** The local days a usage read covers, both ends included; a null start reads all history. */
export const UsageWindowType = Type.Object({ sinceDay: nullable(DayType), untilDay: DayType });

export type UsageWindow = Decoded<typeof UsageWindowType>;

export const UsageTotalsType = Type.Object({
  input: Type.Number(),
  output: Type.Number(),
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  reasoning: Type.Number(),
  tokens: Type.Number(),
  cost: Type.Number(),
  cacheSavings: Type.Number(),
});

export type UsageTotals = Decoded<typeof UsageTotalsType>;

const UsageSubjectType = Type.Union([
  Type.Object({ kind: Type.Literal("model"), provider: Type.String(), model: Type.String() }),
  Type.Object({ kind: Type.Literal("tool") }),
  Type.Object({ kind: Type.Literal("compaction") }),
]);

export type UsageSubject = Decoded<typeof UsageSubjectType>;

const UsageEntryType = Type.Object({
  day: Type.String(),
  workspacePath: nullable(Type.String()),
  sessionId: idSchema<"session">(),
  subject: UsageSubjectType,
  totals: UsageTotalsType,
});

export type UsageEntry = Decoded<typeof UsageEntryType>;

const UsageSessionType = Type.Object({
  sessionId: idSchema<"session">(),
  name: Type.Optional(Type.String()),
  workspacePath: nullable(Type.String()),
  lastActivityAt: Type.Number(),
});

export type UsageSession = Decoded<typeof UsageSessionType>;

const UsageSourceType = Type.Object({
  workspacePath: nullable(Type.String()),
  status: Type.Enum(["ok", "failed"]),
  sessions: Type.Number(),
  message: nullable(Type.String()),
});

export type UsageSource = Decoded<typeof UsageSourceType>;

const ModelUsageType = Type.Object({
  provider: Type.String(),
  model: Type.String(),
  turns: Type.Number(),
  usage: UsageType,
});

export type ModelUsage = Decoded<typeof ModelUsageType>;

const UsageSummaryType = Type.Object({
  models: Type.Array(ModelUsageType),
  compaction: UsageType,
  tools: UsageType,
  total: UsageType,
  cacheSavings: Type.Number(),
});

export type UsageSummary = Decoded<typeof UsageSummaryType>;

/** What another agent's local history adds to a read: Claude Code's or Codex's. */
const LocalHistoryUsageType = Type.Union([
  Type.Object({ kind: Type.Literal("missing") }),
  Type.Object({ kind: Type.Literal("failed"), message: Type.String() }),
  Type.Object({
    kind: Type.Literal("ready"),
    summary: UsageSummaryType,
    unpricedRecords: Type.Number(),
    malformedRecords: Type.Number(),
    unreadableFiles: Type.Number(),
  }),
]);

export type LocalHistoryUsage = Decoded<typeof LocalHistoryUsageType>;

export const UsageSnapshotType = Type.Object({
  readAt: Type.Number(),
  sinceDay: Type.String(),
  untilDay: Type.String(),
  entries: Type.Array(UsageEntryType),
  sessions: Type.Array(UsageSessionType),
  sources: Type.Array(UsageSourceType),
  previous: Type.Optional(Type.Object({ cost: Type.Number(), tokens: Type.Number() })),
  earliestDay: Type.Optional(Type.String()),
  nyteError: nullable(Type.String()),
  claudeCode: LocalHistoryUsageType,
  codex: LocalHistoryUsageType,
});

export type UsageSnapshot = Decoded<typeof UsageSnapshotType>;

export type UsageReport = Omit<UsageSnapshot, "nyteError" | "claudeCode" | "codex">;

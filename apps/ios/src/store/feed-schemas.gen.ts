// Generated from server/schema.json by scripts/feed-schemas.mjs. Run `pnpm --dir apps/ios feed-schemas`.

import { Type } from "typebox";

export const feedSchemaHash = "cda651e292f2";

const StoreSequenceSchema = Type.String();

const IdChatSchema = Type.String();

const StoreModelSchema = Type.Object({
  provider: Type.String(),
  id: Type.String(),
});

const StoreThinkingSchema = Type.Union([
  Type.Literal("off"),
  Type.Literal("minimal"),
  Type.Literal("low"),
  Type.Literal("medium"),
  Type.Literal("high"),
  Type.Literal("xhigh"),
  Type.Literal("max"),
]);

const IdRunSchema = Type.String();

const StoreParentSchema = Type.Object({
  chat: IdChatSchema,
  run: IdRunSchema,
  call: Type.String(),
  background: Type.Optional(Type.Boolean()),
});

const ChatsToolKindSchema = Type.Union([
  Type.Literal("read"),
  Type.Literal("list"),
  Type.Literal("search"),
  Type.Literal("edit"),
  Type.Literal("shell"),
  Type.Literal("fetch"),
  Type.Literal("browse"),
  Type.Literal("render"),
  Type.Literal("ask"),
  Type.Literal("delegate"),
  Type.Literal("script"),
  Type.Literal("other"),
]);

const ChatsChatHeaderSchema = Type.Object({
  id: IdChatSchema,
  title: Type.String(),
  folder: Type.Optional(Type.String()),
  model: Type.Optional(StoreModelSchema),
  thinking: Type.Optional(StoreThinkingSchema),
  held: Type.Boolean(),
  archived: Type.Optional(Type.Boolean()),
  parent: Type.Optional(StoreParentSchema),
  context: Type.Optional(Type.Number()),
  tools: Type.Optional(Type.Array(ChatsToolKindSchema)),
});

const IdEntrySchema = Type.String();

const StoreFileSchema = Type.Object({
  path: Type.String(),
  name: Type.String(),
  mime: Type.String(),
  size: Type.Number(),
});

const StoreEndSchema = Type.Union([
  Type.Literal("completed"),
  Type.Literal("stopped"),
  Type.Literal("failed"),
]);

const StoreAnswersSchema = Type.Object({
  question: Type.String(),
});

const ChatsBranchSchema = Type.Object({
  prev: Type.Optional(IdEntrySchema),
  next: Type.Optional(IdEntrySchema),
  index: Type.Number(),
  count: Type.Number(),
});

const ChatsWorkSchema = Type.Object({
  steps: Type.Optional(Type.Number()),
  calls: Type.Optional(Type.Number()),
  failed: Type.Optional(Type.Number()),
  last: Type.Optional(Type.String()),
  compacted: Type.Optional(Type.Boolean()),
});

const ChatsReplySchema = Type.Object({
  created_at: Type.String(),
  sequence: Type.Optional(StoreSequenceSchema),
  id: IdEntrySchema,
  text: Type.String(),
  clipped: Type.Optional(Type.Number()),
});

const ChatsTurnSchema = Type.Object({
  files: Type.Optional(Type.Array(StoreFileSchema)),
  created_at: Type.String(),
  sequence: StoreSequenceSchema,
  id: IdEntrySchema,
  run: IdRunSchema,
  from: Type.Optional(IdChatSchema),
  end: Type.Optional(StoreEndSchema),
  answers: Type.Optional(StoreAnswersSchema),
  text: Type.Optional(Type.String()),
  clipped: Type.Optional(Type.Number()),
  branch: Type.Optional(ChatsBranchSchema),
  work: ChatsWorkSchema,
  answer: Type.Optional(ChatsReplySchema),
});

const StoreRunStatusSchema = Type.Union([
  Type.Literal("queued"),
  Type.Literal("running"),
  Type.Literal("stopping"),
  Type.Literal("unresponsive"),
  Type.Literal("completed"),
  Type.Literal("failed"),
  Type.Literal("stopped"),
]);

const StoreFailureSchema = Type.Union([
  Type.Literal("rate_limit"),
  Type.Literal("auth"),
  Type.Literal("quota"),
  Type.Literal("context_window"),
  Type.Literal("overloaded"),
  Type.Literal("network"),
  Type.Literal("aborted"),
  Type.Literal("provider"),
  Type.Literal("runner"),
]);

const StoreChangedFileSchema = Type.Object({
  path: Type.String(),
  added: Type.Number(),
  removed: Type.Number(),
});

const ChatsCardSchema = Type.Object({
  files: Type.Array(StoreChangedFileSchema),
  more: Type.Optional(Type.Number()),
  added: Type.Number(),
  removed: Type.Number(),
  before: Type.Optional(Type.String()),
  after: Type.Optional(Type.String()),
});

const StoreUsageSchema = Type.Object({
  input: Type.Optional(Type.Number()),
  output: Type.Optional(Type.Number()),
  cache_read: Type.Optional(Type.Number()),
  cache_write: Type.Optional(Type.Number()),
  cost: Type.Optional(Type.Number()),
});

const ChatsWaitKindSchema = Type.Union([Type.Literal("owner"), Type.Literal("subagent")]);

const ChatsWaitingSchema = Type.Object({
  on: ChatsWaitKindSchema,
  chat: Type.Optional(IdChatSchema),
  title: Type.Optional(Type.String()),
});

const ChatsRetrySchema = Type.Object({
  attempt: Type.Number(),
  until: Type.String(),
  reason: Type.String(),
});

const ChatsRunViewSchema = Type.Object({
  id: IdRunSchema,
  status: Type.Optional(StoreRunStatusSchema),
  error: Type.Optional(Type.String()),
  failure: Type.Optional(StoreFailureSchema),
  created_at: Type.String(),
  ended_at: Type.Optional(Type.String()),
  before: Type.Optional(Type.String()),
  after: Type.Optional(Type.String()),
  changes: Type.Optional(ChatsCardSchema),
  usage: Type.Optional(StoreUsageSchema),
  resets_at: Type.Optional(Type.String()),
  partial: Type.Optional(Type.Boolean()),
  waiting: Type.Optional(ChatsWaitingSchema),
  retry: Type.Optional(ChatsRetrySchema),
});

const StoreDeliverySchema = Type.Union([Type.Literal("steer"), Type.Literal("queue")]);

const StoreItemSchema = Type.Object({
  id: IdEntrySchema,
  delivery: StoreDeliverySchema,
  text: Type.String(),
  clipped: Type.Optional(Type.Number()),
  from: Type.Optional(IdChatSchema),
  end: Type.Optional(StoreEndSchema),
  answers: Type.Optional(StoreAnswersSchema),
  files: Type.Optional(Type.Array(StoreFileSchema)),
});

const ChatsLiveKindSchema = Type.Union([
  Type.Literal("text"),
  Type.Literal("thinking"),
  Type.Literal("tool"),
  Type.Literal("retry"),
  Type.Literal("compaction"),
]);

const ChatsToolViewSchema = Type.Object({
  kind: ChatsToolKindSchema,
  title: Type.Optional(Type.String()),
  extension: Type.Optional(Type.String()),
});

const ApiJSONObjectSchema = Type.Record(Type.String(), Type.Unknown());

const ChatsLiveItemSchema = Type.Object({
  id: Type.String(),
  kind: ChatsLiveKindSchema,
  offset: Type.Optional(Type.Number()),
  text: Type.String(),
  name: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  tool: Type.Optional(ChatsToolViewSchema),
  input: Type.Optional(ApiJSONObjectSchema),
});

const ChatsLiveSchema = Type.Object({
  run: IdRunSchema,
  items: Type.Array(ChatsLiveItemSchema),
});

export const ChatsChangeSchema = Type.Object({
  read_through: StoreSequenceSchema,
  chat: ChatsChatHeaderSchema,
  head: Type.Optional(IdEntrySchema),
  turns: Type.Array(ChatsTurnSchema),
  runs: Type.Array(ChatsRunViewSchema),
  earlier: Type.Optional(IdEntrySchema),
  inbox: Type.Array(StoreItemSchema),
  waiting: Type.Optional(Type.Number()),
  waiting_ids: Type.Optional(Type.Array(IdEntrySchema)),
  live: Type.Optional(ChatsLiveSchema),
});

const ChatsActivityKindSchema = Type.Union([
  Type.Literal("thinking"),
  Type.Literal("writing"),
  Type.Literal("tool"),
]);

const ChatsActivitySchema = Type.Object({
  kind: ChatsActivityKindSchema,
  name: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  tool: Type.Optional(ChatsToolViewSchema),
  input: Type.Optional(ApiJSONObjectSchema),
});

const ChatsRowSchema = Type.Object({
  created_at: Type.String(),
  pinned: Type.Optional(Type.Boolean()),
  id: IdChatSchema,
  title: Type.String(),
  folder: Type.Optional(Type.String()),
  parent: Type.Optional(IdChatSchema),
  updated_at: Type.String(),
  sequence: StoreSequenceSchema,
  status: Type.Optional(StoreRunStatusSchema),
  waiting: Type.Optional(Type.Number()),
  archived: Type.Optional(Type.Boolean()),
  unread: Type.Optional(Type.Boolean()),
  side: Type.Optional(Type.Boolean()),
  retrying: Type.Optional(Type.Boolean()),
  tools: Type.Optional(Type.Array(ChatsToolKindSchema)),
  model: Type.Optional(StoreModelSchema),
  started_at: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
  failure: Type.Optional(StoreFailureSchema),
  new: Type.Optional(Type.Boolean()),
  activity: Type.Optional(ChatsActivitySchema),
});

export const ChatsListChangeSchema = Type.Object({
  pinned: Type.Optional(Type.Array(ChatsRowSchema)),
  chats: Type.Array(ChatsRowSchema),
  more: Type.Optional(Type.Boolean()),
});

const ChatsStepKindSchema = Type.Union([
  Type.Literal("text"),
  Type.Literal("thinking"),
  Type.Literal("tool"),
  Type.Literal("compaction"),
]);

const ChatsOutcomeSchema = Type.Union([
  Type.Literal("ok"),
  Type.Literal("error"),
  Type.Literal("unknown"),
  Type.Literal("stopped"),
]);

const ChatsEditStatusSchema = Type.Union([
  Type.Literal("added"),
  Type.Literal("modified"),
  Type.Literal("deleted"),
]);

const ChatsEditViewSchema = Type.Object({
  path: Type.String(),
  status: ChatsEditStatusSchema,
  added: Type.Number(),
  removed: Type.Number(),
  old: Type.Optional(Type.String()),
  new: Type.Optional(Type.String()),
});

const ChatsCallViewSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  label: Type.String(),
  tool: Type.Optional(ChatsToolViewSchema),
  input: Type.Optional(ApiJSONObjectSchema),
  outcome: Type.Optional(ChatsOutcomeSchema),
  text: Type.Optional(Type.String()),
  child: Type.Optional(IdChatSchema),
  created_at: Type.String(),
});

const ChatsStepSchema = Type.Object({
  child: Type.Optional(IdChatSchema),
  created_at: Type.String(),
  started_at: Type.Optional(Type.String()),
  ended_at: Type.Optional(Type.String()),
  sequence: Type.Optional(StoreSequenceSchema),
  key: Type.String(),
  entry: IdEntrySchema,
  kind: ChatsStepKindSchema,
  text: Type.Optional(Type.String()),
  clipped: Type.Optional(Type.Number()),
  name: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  tool: Type.Optional(ChatsToolViewSchema),
  input: Type.Optional(ApiJSONObjectSchema),
  result: Type.Optional(IdEntrySchema),
  outcome: Type.Optional(ChatsOutcomeSchema),
  edits: Type.Optional(Type.Array(ChatsEditViewSchema)),
  more_edits: Type.Optional(Type.Number()),
  calls: Type.Optional(Type.Array(ChatsCallViewSchema)),
  more_calls: Type.Optional(Type.Number()),
  images: Type.Optional(Type.Array(StoreFileSchema)),
});

export const ChatsWorkChangeSchema = Type.Object({
  head: Type.Optional(IdEntrySchema),
  steps: Type.Array(ChatsStepSchema),
  earlier: Type.Optional(Type.String()),
  live: Type.Optional(ChatsLiveSchema),
});

import { Type } from "typebox";
import { McpCeilingType } from "./host.ts";
import { idSchema } from "./ids.ts";
import { JsonObjectType, JsonType, withJson } from "./json.ts";
import { PositionType, UserContentType } from "./messages.ts";
import { ModelRefType } from "./models.ts";
import { ContextFileType, SharedDocType } from "./projects.ts";
import { ExecutionType } from "./runs.ts";
import { standard } from "./schema.ts";
import type { Decoded, Schema } from "./schema.ts";
import { nullable } from "./wire/nullable.ts";
import { ActivationType } from "./workspaces.ts";

export const HeadInfoType = Type.Object({
  name: idSchema<"head">(),
  tip: PositionType,
  stack: nullable(
    Type.Object({ parent: idSchema<"head">(), base: PositionType, stale: Type.Boolean() }),
  ),
  execution: ExecutionType,
  unread: Type.Boolean(),
  background: Type.Object({ working: Type.Number(), waiting: Type.Number() }),
});

/** `background` counts the head's background items that are working and those waiting on the user. */
export type HeadInfo = Decoded<typeof HeadInfoType>;

export const SessionInfoType = Type.Object({
  id: idSchema<"session">(),
  name: nullable(Type.String()),
  parent: nullable(idSchema<"session">()),
  call: nullable(idSchema<"call">()),
  workspace: idSchema<"workspace">(),
  pinned: Type.Boolean(),
  archived: Type.Boolean(),
  activation: ActivationType,
  heads: Type.Array(HeadInfoType),
  createdAt: Type.Number(),
  lastActivityAt: Type.Number(),
  mcp: Type.Optional(McpCeilingType),
  side: Type.Optional(Type.Literal(true)),
  project: Type.Optional(idSchema<"project">()),
});

/** `side` marks a side chat of `parent`, which a person started beside it; absent for every other chat. `project` names the project the chat works in; absent for a chat in none. */
export type SessionInfo = Decoded<typeof SessionInfoType>;

export const SESSIONS_LIMIT = 50;

export const SessionsReadType = Type.Object({
  seq: Type.Number(),
  ids: Type.Array(idSchema<"session">()),
  kept: Type.Optional(Type.Integer({ minimum: 0 })),
  rows: Type.Array(SessionInfoType),
});

export type SessionsRead = Decoded<typeof SessionsReadType>;

export const SessionsChangeType = Type.Object({
  seq: Type.Number(),
  tables: Type.Object({
    sessions: Type.Optional(
      Type.Object({
        upsert: Type.Array(SessionInfoType),
        drop: Type.Array(idSchema<"session">()),
      }),
    ),
  }),
});

export type SessionsChange = Decoded<typeof SessionsChangeType>;

/**
 * The slash names Nyte's own clients keep for their built-in commands and
 * aliases. The host refuses a plugin command that takes one, so a client never
 * hides it behind its own.
 */
export const CLIENT_COMMAND_NAMES = [
  "accounts",
  "compact",
  "continue",
  "edit",
  "help",
  "login",
  "logout",
  "mcp",
  "new",
  "plugins",
  "pr",
  "quit",
  "reload",
  "resume",
  "sessions",
  "settings",
  "sidechat",
  "skills",
  "tasks",
  "tree",
  "trust",
  "update",
  "usage",
] as const;

export type ClientCommandName = (typeof CLIENT_COMMAND_NAMES)[number];

export const COMMAND_NAME = /^[a-z0-9][a-z0-9-]*$/u;

export const CommandInfoType = Type.Object({
  name: Type.String(),
  owner: Type.String(),
  side: Type.Enum(["core", "client"]),
  title: Type.String(),
  description: Type.String(),
  /** Picking the command waits for text after its name instead of running it at once. */
  takesText: Type.Boolean(),
  /** The command suggests that text: ask `completeCommand` as it is typed. */
  completes: Type.Boolean(),
  category: Type.Optional(Type.String()),
  keywords: Type.Optional(Type.Array(Type.String())),
});

export type CommandInfo = Decoded<typeof CommandInfoType>;

/** One suggestion for the text after a command's name: picking it replaces that text with `value`. */
export const CommandCompletionType = Type.Object({
  value: Type.String(),
  label: Type.String(),
  description: Type.Optional(Type.String()),
});

export type CommandCompletion = Decoded<typeof CommandCompletionType>;

/** What a secret setting holds: null when nothing is saved. The host seals `value`, and a client reads back `{ secret: true }` only. */
export const SecretValueType = nullable(
  Type.Object({ secret: Type.Literal(true), value: Type.Optional(Type.String()) }),
);

export type SecretValue = Decoded<typeof SecretValueType>;

/** The settings pages every plugin can name. A client that lacks one shows the setting with its general settings. */
export type PresetPage =
  | "remote-access"
  | "hosts"
  | "profile"
  | "general"
  | "notifications"
  | "appearance"
  | "themes"
  | "usage"
  | "agent"
  | "editor"
  | "terminal"
  | "variables"
  | "source-control"
  | "browser"
  | "developer"
  | "providers";

/** Where a setting shows: a preset page, or any other text, which is the title of a page of its own. */
export type SettingPage = PresetPage | (string & {});

/** A mode's colour as OKLCH hue in degrees and chroma; a client takes lightness from its theme. */
export const SettingTintType = Type.Object({ hue: Type.Number(), chroma: Type.Number() });

export type SettingTint = Decoded<typeof SettingTintType>;

/**
 * A chat switch shown as a composer mode: a chip while it is on, and a step of the composer's mode
 * key. `icon` names a glyph from the client's icon set; a client without it draws the chip without
 * one.
 */
export const SettingModeInfoType = Type.Object({
  icon: Type.String(),
  tint: Type.Optional(SettingTintType),
});

export type SettingModeInfo = Decoded<typeof SettingModeInfoType>;

/**
 * A setting as a client draws it. The field comes from the setting, in this order: a menu when it
 * has `choices`; a masked field when it is `secret` and holds a `SecretValue`; a switch, a text
 * field or a number field when `schema.type` is `boolean`, `string`, or `number` or `integer`.
 * Any other setting has no field and is changed through `settings.apply`.
 */
export const SettingInfoType = Type.Object({
  id: Type.String(),
  owner: Type.String(),
  scope: Type.Enum(["host", "chat"]),
  title: Type.String(),
  description: Type.Optional(Type.String()),
  placeholder: Type.Optional(Type.String()),
  /** A `PresetPage`, or the title of a page of its own; absent, the setting is a general one. */
  page: Type.Optional(Type.String()),
  secret: Type.Optional(Type.Literal(true)),
  mode: Type.Optional(SettingModeInfoType),
  schema: JsonObjectType,
  choices: nullable(
    Type.Array(
      Type.Object({ value: JsonType, title: Type.String(), note: Type.Optional(Type.String()) }),
    ),
  ),
  value: JsonType,
  from: Type.Enum(["default", "host", "chat"]),
});

export type SettingInfo = Decoded<typeof SettingInfoType>;

export const SkillInfoType = Type.Object({
  name: Type.String(),
  owner: Type.String(),
  description: Type.String(),
  location: Type.String(),
});

export type SkillInfo = Decoded<typeof SkillInfoType>;

export const AgentInfoType = Type.Object({
  id: Type.String(),
  owner: Type.String(),
  description: nullable(Type.String()),
  model: nullable(ModelRefType),
  mode: Type.Enum(["primary", "subagent", "all"]),
});

export type AgentInfo = Decoded<typeof AgentInfoType>;

export const ToolInfoType = Type.Object({
  name: Type.String(),
  owner: Type.String(),
  namespace: nullable(Type.String()),
  description: Type.String(),
  parameters: JsonObjectType,
  output: nullable(JsonObjectType),
  exposure: Type.Enum(["model", "model-only", "deferred", "code", "hidden"]),
});

export type ToolInfo = Decoded<typeof ToolInfoType>;

export const SessionCatalogViewType = Type.Object({
  commands: Type.Array(CommandInfoType),
  settings: Type.Array(SettingInfoType),
  skills: Type.Array(SkillInfoType),
  agents: Type.Array(AgentInfoType),
  tools: Type.Array(ToolInfoType),
});

export type SessionCatalogView = Decoded<typeof SessionCatalogViewType>;

export const WorkspaceCatalogViewType = Type.Object({
  commands: Type.Array(CommandInfoType),
  skills: Type.Array(SkillInfoType),
  /** The composer modes a new chat in this folder can start with, from the host's plugins and the folder's. */
  modes: Type.Array(SettingInfoType),
  docs: Type.Array(SharedDocType),
  contextFiles: Type.Array(ContextFileType),
});

export type WorkspaceCatalogView = Decoded<typeof WorkspaceCatalogViewType>;

export const CommandOutcomeType = Type.Union([
  Type.Object({ kind: Type.Literal("ran"), output: nullable(Type.String()) }),
  Type.Object({ kind: Type.Literal("sent"), receipt: idSchema<"receipt">() }),
  Type.Object({ kind: Type.Literal("unknown") }),
  Type.Object({ kind: Type.Literal("failed"), message: Type.String() }),
]);

export type CommandOutcome = Decoded<typeof CommandOutcomeType>;

/** What a command run outside any chat did: `prompt` is the first message of the chat it asks to start, `moved` the folder that chat starts in. */
export const WorkspaceCommandOutcomeType = Type.Union([
  Type.Object({ kind: Type.Literal("ran"), output: nullable(Type.String()) }),
  Type.Object({ kind: Type.Literal("prompt"), content: UserContentType }),
  Type.Object({
    kind: Type.Literal("moved"),
    workspace: idSchema<"workspace">(),
    output: nullable(Type.String()),
  }),
  Type.Object({ kind: Type.Literal("unknown") }),
  Type.Object({ kind: Type.Literal("failed"), message: Type.String() }),
]);

export type WorkspaceCommandOutcome = Decoded<typeof WorkspaceCommandOutcomeType>;

export const UpdateOutcomeType = Type.Union([
  Type.Object({ kind: Type.Literal("updated") }),
  Type.Object({ kind: Type.Literal("busy"), runs: Type.Array(idSchema<"run">()) }),
  Type.Object({ kind: Type.Literal("unknown-workspace") }),
]);

export type UpdateOutcome = Decoded<typeof UpdateOutcomeType>;

export const RemoveSessionOutcomeType = Type.Union([
  Type.Object({ kind: Type.Literal("removed") }),
  Type.Object({ kind: Type.Literal("busy"), runs: Type.Array(idSchema<"run">()) }),
  Type.Object({ kind: Type.Literal("has-children"), children: Type.Array(idSchema<"session">()) }),
]);

export type RemoveSessionOutcome = Decoded<typeof RemoveSessionOutcomeType>;

export const ForkOutcomeType = Type.Union([
  Type.Object({ kind: Type.Literal("forked"), session: idSchema<"session">() }),
  Type.Object({ kind: Type.Literal("busy"), run: idSchema<"run">() }),
  Type.Object({ kind: Type.Literal("missing-source") }),
]);

export type ForkOutcome = Decoded<typeof ForkOutcomeType>;

export const HeadInfoSchema: Schema<HeadInfo> = standard(withJson(HeadInfoType));

export const SessionInfoSchema: Schema<SessionInfo> = standard(withJson(SessionInfoType));

export const CommandInfoSchema: Schema<CommandInfo> = standard(withJson(CommandInfoType));

export const SettingInfoSchema: Schema<SettingInfo> = standard(withJson(SettingInfoType));

export const SkillInfoSchema: Schema<SkillInfo> = standard(SkillInfoType);

export const AgentInfoSchema: Schema<AgentInfo> = standard(AgentInfoType);

export const ToolInfoSchema: Schema<ToolInfo> = standard(withJson(ToolInfoType));

export const SessionCatalogViewSchema: Schema<SessionCatalogView> = standard(
  withJson(SessionCatalogViewType),
);

export const CommandOutcomeSchema: Schema<CommandOutcome> = standard(CommandOutcomeType);

export const CommandCompletionsSchema: Schema<readonly CommandCompletion[]> = standard(
  Type.Array(CommandCompletionType),
);

export const WorkspaceCommandOutcomeSchema: Schema<WorkspaceCommandOutcome> = standard(
  WorkspaceCommandOutcomeType,
);

export const UpdateOutcomeSchema: Schema<UpdateOutcome> = standard(UpdateOutcomeType);

export const RemoveSessionOutcomeSchema: Schema<RemoveSessionOutcome> =
  standard(RemoveSessionOutcomeType);

export const ForkOutcomeSchema: Schema<ForkOutcome> = standard(ForkOutcomeType);

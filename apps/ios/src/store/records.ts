import type { ModelInfo, ModelRef, SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import {
  ModelInfoSchema,
  ModelRefSchema,
  SessionInfoSchema,
  WorkspaceInfoSchema,
} from "@nyte-ai/schema";
import { parsed, parsedRows, savedRecord } from "./saved.ts";

/** The most Inbox rows a host's store keeps. */
export const INBOX_ROWS = 300;

export interface SavedInbox {
  readonly sessions: readonly SessionInfo[];
  /** Project names by workspace id, for rows whose project the saved folders don't list. */
  readonly names: Readonly<Record<string, string>>;
}

export interface SavedModels {
  readonly models: readonly ModelInfo[];
  readonly defaultRef: ModelRef | undefined;
}

/** The Inbox as the host last listed it. A row that no longer reads as a session is dropped. */
export const inboxRecord = savedRecord<SavedInbox>("inbox", (value) => {
  if (typeof value !== "object" || value === null) return undefined;
  const sessions = "sessions" in value ? parsedRows(SessionInfoSchema, value.sessions) : undefined;
  const names = "names" in value ? readNames(value.names) : undefined;

  if (sessions === undefined || names === undefined) return undefined;

  return { sessions: sessions.slice(0, INBOX_ROWS), names };
});

/** The host's folders, which New Agent and the project names read while the host is away. */
export const workspacesRecord = savedRecord<readonly WorkspaceInfo[]>("workspaces", (value) =>
  parsedRows(WorkspaceInfoSchema, value),
);

/** The host's model catalog and its default, for the model pickers while the host is away. */
export const modelsRecord = savedRecord<SavedModels>("models", (value) => {
  if (typeof value !== "object" || value === null || !("models" in value)) return undefined;
  const models = parsedRows(ModelInfoSchema, value.models);

  if (models === undefined) return undefined;
  const defaultRef = "defaultRef" in value ? parsed(ModelRefSchema, value.defaultRef) : undefined;

  return { models, defaultRef };
});

function readNames(value: unknown): Readonly<Record<string, string>> | undefined {
  if (typeof value !== "object" || value === null) return undefined;

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

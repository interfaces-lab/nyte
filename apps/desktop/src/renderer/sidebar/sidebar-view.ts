import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { persisted } from "../lib/persisted.ts";

export const GROUPINGS = [
  "inbox",
  "none",
  "repository",
  "updated",
  "status",
  "environment",
] as const;

export const SORTS = ["created", "updated", "status"] as const;

const SHELVES = ["inbox", "working", "done", "archived"] as const;

export const SHOW_FIELDS = ["updated"] as const;

export const STATUSES = ["needs-attention", "unread", "working", "draft", "done"] as const;

export const ENVIRONMENTS = ["cloud", "local"] as const;

export type SessionGrouping = (typeof GROUPINGS)[number];

export type SessionSort = (typeof SORTS)[number];

export type SessionShowField = (typeof SHOW_FIELDS)[number];

export type SessionStatus = (typeof STATUSES)[number];

export type SessionEnvironment = (typeof ENVIRONMENTS)[number];

export type SessionShelf = (typeof SHELVES)[number];

export interface SessionViewSettings {
  readonly grouping: SessionGrouping;
  readonly sort: SessionSort;
  readonly show: readonly SessionShowField[];
  readonly statuses: readonly SessionStatus[];
  readonly environments: readonly SessionEnvironment[];
  readonly archived: boolean;
}

export const SessionViewSchema = Type.Object({
  grouping: Type.Enum(GROUPINGS),
  sort: Type.Enum(SORTS),
  show: Type.Array(Type.Enum(SHOW_FIELDS)),
  statuses: Type.Array(Type.Enum(STATUSES)),
  environments: Type.Array(Type.Enum(ENVIRONMENTS)),
  archived: Type.Boolean(),
});

export const DEFAULT_SESSION_VIEW: SessionViewSettings = Object.freeze({
  grouping: "none",
  sort: "created",
  show: ["updated"] as const,
  statuses: [],
  environments: [],
  archived: false,
});

const NO_FOLDS: readonly (string | null)[] = [];

const NONE_REVEALED: Readonly<Record<string, number>> = {};

interface Preference<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function preference<S extends TSchema, T>(
  key: string,
  schema: S,
  fallback: T,
): Preference<Static<S> | T> {
  return persisted(`nyte.desktop.sidebar.${key}.v1`, schema, fallback);
}

export const preferences = {
  homeVisible: preference("home-visible", Type.Boolean(), true) satisfies Preference<boolean>,
  sidebarView: preference(
    "view",
    SessionViewSchema,
    DEFAULT_SESSION_VIEW,
  ) satisfies Preference<SessionViewSettings>,
  /** Folder paths folded shut; null is Home. */
  sidebarFolded: preference(
    "folded",
    Type.Array(Type.Union([Type.String(), Type.Null()])),
    NO_FOLDS,
  ),
  sidebarRevealed: preference(
    "revealed",
    Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
    NONE_REVEALED,
  ),
};

export function useSetting<T>(setting: Preference<T>): T {
  return useSyncExternalStore(setting.subscribe, setting.get, setting.get);
}

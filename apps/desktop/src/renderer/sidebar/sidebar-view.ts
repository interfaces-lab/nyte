import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { persisted } from "../lib/persisted.ts";
import {
  DEFAULT_SESSION_VIEW,
  ENVIRONMENTS,
  GROUPINGS,
  SHOW_FIELDS,
  SORTS,
  STATUSES,
} from "@nyte-ai/sdk/view";
import type { SessionViewSettings } from "@nyte-ai/sdk/view";

export const SessionViewSchema = Type.Object({
  grouping: Type.Enum(GROUPINGS),
  sort: Type.Enum(SORTS),
  show: Type.Array(Type.Enum(SHOW_FIELDS)),
  statuses: Type.Array(Type.Enum(STATUSES)),
  environments: Type.Array(Type.Enum(ENVIRONMENTS)),
  archived: Type.Boolean(),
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

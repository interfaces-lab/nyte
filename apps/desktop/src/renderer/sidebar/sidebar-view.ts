import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { persisted } from "../lib/persisted.ts";
import type { Persisted } from "../lib/persisted.ts";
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

function preference<S extends TSchema, T>(
  key: string,
  schema: S,
  fallback: T,
  version = 1,
): Persisted<Static<S> | T> {
  return persisted(`nyte.desktop.sidebar.${key}.v${String(version)}`, schema, fallback);
}

export const preferences = {
  homeVisible: preference("home-visible", Type.Boolean(), true) satisfies Persisted<boolean>,
  sidebarView: preference(
    "view",
    SessionViewSchema,
    DEFAULT_SESSION_VIEW,
    2,
  ) satisfies Persisted<SessionViewSettings>,
  byStatus: preference("by-status", Type.Boolean(), false) satisfies Persisted<boolean>,
  settledOpen: preference("settled-open", Type.Boolean(), false) satisfies Persisted<boolean>,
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

const view = preferences.sidebarView.get();

if (view.environments.length > 0 || view.grouping === "environment") {
  preferences.sidebarView.set({
    ...view,
    environments: [],
    grouping: view.grouping === "environment" ? "repository" : view.grouping,
  });
}

import { idSchema } from "@nyte-ai/schema";
import { Type } from "typebox";
import type { Static } from "typebox";
import type { ClientCapabilities } from "../contract/client-actions.ts";
import type { DesktopApp } from "../contract/desktop-app.ts";
import { persisted } from "../lib/storage.ts";
import type { Persisted, StorageArea } from "../lib/storage.ts";
import {
  DEFAULT_DOCK,
  FIRST_GROUP,
  FOLLOW_BROWSE,
  MAXIMIZED_WORKBENCH_LAYOUT,
  SPLIT_LAYOUT,
  workbenchTabAvailable,
} from "./model.ts";
import type { WorkbenchSnapshot, WorkbenchTab, WorkbenchViewState } from "./model.ts";
import { DEFAULT_WIDTH } from "./width.ts";

export type WorkbenchPersistence = Pick<
  Persisted<PersistedWorkbenchSnapshot | undefined>,
  "get" | "set"
>;

const strict = { additionalProperties: false };

const nonEmpty = Type.String({ minLength: 1 });

const persistedFileTab = Type.Object(
  {
    id: nonEmpty,
    kind: Type.Literal("file"),
    path: nonEmpty,
    preview: Type.Boolean(),
  },
  strict,
);

const persistedChangesTab = Type.Object(
  {
    id: nonEmpty,
    kind: Type.Literal("changes"),
    scope: Type.Union([
      Type.Object({ kind: Type.Literal("uncommitted") }, strict),
      Type.Object({ kind: Type.Literal("staged") }, strict),
      Type.Object({ kind: Type.Literal("unstaged") }, strict),
      Type.Object({ kind: Type.Literal("thread") }, strict),
      Type.Object({ kind: Type.Literal("turn"), turnId: idSchema<"turn">() }, strict),
      Type.Object({ kind: Type.Literal("commit"), oid: nonEmpty }, strict),
    ]),
    selectedPath: Type.Union([nonEmpty, Type.Null()]),
    pathRevealRevision: Type.Integer({ minimum: 0 }),
    scrollTop: Type.Number({ minimum: 0 }),
  },
  strict,
);

const persistedBrowserTab = Type.Object(
  { id: nonEmpty, kind: Type.Literal("browser"), url: nonEmpty },
  strict,
);

const persistedCanvasTab = Type.Object(
  {
    id: nonEmpty,
    kind: Type.Literal("canvas"),
    sessionId: idSchema<"session">(),
    part: idSchema<"part">(),
    title: nonEmpty,
    pinned: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  },
  strict,
);

const persistedEditorTab = Type.Object({ id: nonEmpty, kind: Type.Literal("editor") }, strict);

const persistedTerminalTab = Type.Object(
  {
    id: nonEmpty,
    kind: Type.Literal("terminal"),
    owner: Type.Object({ kind: Type.Literal("user") }, strict),
  },
  strict,
);

const sharedTabs = [
  persistedFileTab,
  persistedChangesTab,
  persistedBrowserTab,
  persistedCanvasTab,
  persistedTerminalTab,
] as const;

const persistedDesignTab = Type.Object({ id: nonEmpty, kind: Type.Literal("design") }, strict);

const persistedSideTab = Type.Object({ id: nonEmpty, kind: Type.Literal("side") }, strict);

const persistedTab = Type.Union([
  ...sharedTabs,
  persistedEditorTab,
  persistedDesignTab,
  persistedSideTab,
]);

const persistedWorkbenchView = Type.Object({
  key: nonEmpty,
  tabs: Type.Array(persistedTab),
  active: Type.Union([nonEmpty, Type.Null()]),
  expanded: Type.Boolean(),
  maximized: Type.Boolean(),
  width: Type.Optional(Type.Number()),
  sidebars: Type.Optional(Type.Array(nonEmpty)),
  browse: Type.Optional(
    Type.Union([
      Type.Object({ kind: Type.Literal("follow") }, strict),
      Type.Object({ kind: Type.Literal("workspace"), id: idSchema<"workspace">() }, strict),
    ]),
  ),
  dock: Type.Optional(
    Type.Object(
      {
        open: Type.Boolean(),
        active: Type.Union([nonEmpty, Type.Null()]),
        height: Type.Number({ minimum: 0 }),
        maximized: Type.Boolean(),
      },
      strict,
    ),
  ),
});

const persistedWorkbenchSnapshot = Type.Object(
  { version: Type.Literal(8), views: Type.Array(persistedWorkbenchView) },
  strict,
);

const v7WorkbenchSnapshot = Type.Object(
  {
    version: Type.Literal(7),
    views: Type.Array(
      Type.Object({
        ...persistedWorkbenchView.properties,
        tabs: Type.Array(
          Type.Union([
            ...sharedTabs,
            Type.Object({ id: nonEmpty, kind: Type.Literal("files") }, strict),
          ]),
        ),
      }),
    ),
  },
  strict,
);

type PersistedWorkbenchSnapshot = Static<typeof persistedWorkbenchSnapshot>;

type PersistedTab = Static<typeof persistedTab>;

function persistedTabFor(tab: WorkbenchTab): PersistedTab | undefined {
  switch (tab.kind) {
    case "file":
      return { id: tab.id, kind: "file", path: tab.path, preview: tab.preview };
    case "canvas":
    case "editor":
    case "design":
    case "side":
    case "changes":
      return tab;
    case "browser":
      return { id: tab.id, kind: "browser", url: tab.url };
    case "terminal":
      return tab.owner.kind === "user"
        ? { id: tab.id, kind: "terminal", owner: { kind: "user" } }
        : undefined;
    default: {
      const _exhaustive: never = tab;

      return _exhaustive;
    }
  }
}

function restoreTab(tab: PersistedTab): WorkbenchTab {
  if (tab.kind === "browser") return { ...tab, surface: null };

  return tab.kind === "file" ? { ...tab, group: FIRST_GROUP } : tab;
}

export function restoreSnapshot(
  persisted: PersistedWorkbenchSnapshot | undefined,
  capabilities: () => ClientCapabilities,
): WorkbenchSnapshot {
  if (persisted === undefined) return Object.freeze({ views: new Map() });
  const available = capabilities();

  return Object.freeze({
    views: new Map(
      persisted.views.map((stored): [string, WorkbenchViewState] => {
        const tabs = stored.tabs.flatMap((tab, index) =>
          workbenchTabAvailable({ kind: "project" }, tab.kind, available) &&
          stored.tabs.findIndex((candidate) => candidate.id === tab.id) === index
            ? [restoreTab(tab)]
            : [],
        );

        const active = tabs.some((tab) => tab.id === stored.active)
          ? stored.active
          : (tabs[0]?.id ?? null);

        return [
          stored.key,
          Object.freeze({
            tabs: Object.freeze(tabs.map((tab) => Object.freeze(tab))),
            active,
            groups: [
              {
                id: FIRST_GROUP,
                active: tabs.some((tab) => tab.id === active && tab.kind === "file")
                  ? active
                  : null,
              },
            ],
            group: FIRST_GROUP,
            expanded: stored.expanded,
            collapsed: "floating",
            layout: stored.maximized ? MAXIMIZED_WORKBENCH_LAYOUT : SPLIT_LAYOUT,
            width: stored.width === undefined ? DEFAULT_WIDTH : { pixels: stored.width },
            sidebars: stored.sidebars ?? [],
            browse: stored.browse ?? FOLLOW_BROWSE,
            dock: stored.dock ?? DEFAULT_DOCK,
          }),
        ];
      }),
    ),
  });
}

export function persistable(snapshot: WorkbenchSnapshot): PersistedWorkbenchSnapshot {
  return {
    version: 8,
    views: [...snapshot.views].map(([key, view]) => {
      const tabs = view.tabs.flatMap((tab) => {
        const persisted = persistedTabFor(tab);

        return persisted === undefined ? [] : [persisted];
      });

      const active = tabs.find((tab) => tab.id === view.active)?.id ?? tabs[0]?.id ?? null;

      return {
        key,
        tabs,
        active,
        expanded: view.expanded,
        maximized: view.layout.kind === "maximized" && !view.layout.narrow,
        width: view.width.pixels,
        sidebars: [...view.sidebars],
        browse: view.browse,
        dock: view.dock,
      };
    }),
  };
}

/** Each app keeps its own arrangement: a Code window maximized on the Editor leaves Nyte's arrangement of the project alone. */
export function workbenchPersistence(
  area: StorageArea | undefined,
  app: DesktopApp = "nyte",
): WorkbenchPersistence {
  const stored = persisted(
    app === "nyte" ? "nyte:desktop:workbench:v7" : `nyte:desktop:workbench:v7:${app}`,
    Type.Union([v7WorkbenchSnapshot, persistedWorkbenchSnapshot]),
    undefined,
    area,
  );

  return {
    get() {
      const snapshot = stored.get();

      if (snapshot === undefined || snapshot.version === 8) return snapshot;

      const current: PersistedWorkbenchSnapshot = {
        ...snapshot,
        version: 8,
        views: snapshot.views.map((view) => ({
          ...view,
          tabs: view.tabs.map((tab) => (tab.kind === "files" ? { ...tab, kind: "editor" } : tab)),
        })),
      };

      stored.set(current);

      return current;
    },
    set: stored.set,
  };
}

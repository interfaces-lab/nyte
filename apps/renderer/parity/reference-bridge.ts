// oxlint-disable nyte-code/no-cross-package-relative-imports, typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-assertion -- Reference harness binds fixture data to read-only apps/app modules.

import { installBridge } from "../../app/src/contract/nyte.ts";
import { chatStore } from "../../app/src/data/chat-store.ts";
import { installConnection } from "../../app/src/data/connection.ts";
import { sessionList } from "../../app/src/data/directory.ts";
import { keys, queryClient } from "../../app/src/data/query-client.ts";
import { hostWatch } from "../../app/src/data/watches.ts";
import { preferences } from "../../app/src/preferences/index.ts";
import { windowTabs } from "../../app/src/tabs/window-tabs.ts";
import { FOLDERS, IDS, SAMPLE_WINDOW_TABS, TIMESTAMPS } from "./fixtures.ts";
import {
  LEGACY_LIVE_APPROVAL_PART,
  LEGACY_LIVE_QUESTION_PART,
  LEGACY_LIVE_SECRET_PART,
  LEGACY_MODEL_CATALOG,
  LEGACY_QUEUED_MESSAGES,
  LEGACY_RUNS_HISTORY,
  LEGACY_SESSIONS,
  LEGACY_TRANSCRIPT_MESSAGES,
  LEGACY_TRANSCRIPT_PARTS,
  LEGACY_WORKSPACES,
} from "./legacy-fixtures.ts";
import type { ScenarioId } from "./scenarios.ts";

function makeLive<T>(snapshotValue: T) {
  return {
    subscribe: () => () => undefined,
    snapshot: () => snapshotValue,
    freshness: () => ({ kind: "fresh" as const }),
    close: () => undefined,
  };
}

function makeForeverStream<T>(value: T): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      let yielded = false;

      return {
        async next() {
          if (!yielded) {
            yielded = true;

            return { value, done: false };
          }

          return new Promise<IteratorResult<T>>(() => undefined);
        },
        async return() {
          return { value: undefined, done: true };
        },
      };
    },
  };
}

function buildChatParts(scenario: ScenarioId) {
  const parts: readonly Record<string, unknown>[] = [...LEGACY_TRANSCRIPT_PARTS];

  if (scenario === "activity-approval" || scenario === "window-full") {
    return [...parts, LEGACY_LIVE_APPROVAL_PART];
  }
  if (scenario === "activity-question") return [...parts, LEGACY_LIVE_QUESTION_PART];
  if (scenario === "activity-secret") return [...parts, LEGACY_LIVE_SECRET_PART];

  return parts;
}

function buildChatHeadView(sessionId: string, scenario: ScenarioId) {
  const session = LEGACY_SESSIONS.find((s) => s.id === sessionId) ?? LEGACY_SESSIONS[0];
  const mainHead = session.heads[0];
  const parts = buildChatParts(scenario);
  const liveAsk =
    scenario === "activity-approval"
      ? {
          kind: "waiting",
          run: { id: "run_04_live" },
          on: { kind: "part", part: LEGACY_LIVE_APPROVAL_PART.id },
        }
      : scenario === "activity-question"
        ? {
            kind: "waiting",
            run: { id: "run_04_live" },
            on: { kind: "part", part: LEGACY_LIVE_QUESTION_PART.id },
          }
        : scenario === "activity-secret"
          ? {
              kind: "waiting",
              run: { id: "run_04_live" },
              on: { kind: "part", part: LEGACY_LIVE_SECRET_PART.id },
            }
          : mainHead.execution;

  return {
    session: session.id,
    head: "main",
    revision: "rev_01",
    workspace: session.workspace,
    messages: LEGACY_TRANSCRIPT_MESSAGES,
    pending: LEGACY_QUEUED_MESSAGES,
    unsent: [],
    parts,
    runs: LEGACY_RUNS_HISTORY,
    execution: liveAsk,
    background: [],
    hasEarlier: false,
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "high",
    context: {
      tokens: 42_800,
      window: 200_000,
      lastRequest: null,
      occupancy: { kind: "measured", usedTokens: 42_800, windowTokens: 200_000 },
    },
    catalog: {
      commands: [],
      skills: [
        {
          name: "nyte-styles",
          description: "StyleX tokens, cascade layers, Glass/Classic materials, and hairlines",
          path: ".agents/skills/nyte-styles/SKILL.md",
          owner: "project",
        },
        {
          name: "cli-design",
          description: "Contract for the Go nyte CLI and print mode",
          path: ".agents/skills/cli-design/SKILL.md",
          owner: "project",
        },
      ],
      modes: [
        {
          id: "plan",
          label: "Plan",
          description: "Read-only exploration before editing",
        },
      ],
      settings: [],
    },
  };
}

/** Installs fixture bridge, connection, query cache, and window tabs for read-only apps/app components. */
export function installReferenceFixtures(scenario: ScenarioId): void {
  preferences.projects.set(false);

  const selectedWorkspace = {
    id: IDS.workspaceNyte,
    path: FOLDERS.nyte,
    name: "nyte",
  };

  const bridge = {
    app: "nyte",
    apps: [],
    clientSurface: "desktop",
    platform: "darwin",
    machineName: "Nyte Parity",
    canvasShell: "",
    host: {
      setThemePreference: () => undefined,
      openExternal: () => Promise.resolve(),
      copyText: () => Promise.resolve(),
      window: {
        id: "parity-window-1",
        setTitle: () => undefined,
        minimize: () => undefined,
        maximize: () => undefined,
        close: () => undefined,
        newWindow: () => undefined,
        onFocus: () => () => undefined,
      },
      updates: {
        state: () => Promise.resolve({ kind: "idle" }),
        check: () => Promise.resolve(),
      },
      hostProcess: {
        state: () => Promise.resolve({ kind: "running" }),
      },
      server: {
        state: () => Promise.resolve({ kind: "running" }),
      },
      desktopSettings: {
        read: () => Promise.resolve({}),
        write: () => Promise.resolve(),
      },
    },
  };

  installBridge(bridge as never);

  const hostView = {
    hostId: "parity-host",
    defaultWorkspace: IDS.workspaceHome,
    catalogGeneration: "gen_01",
    usageGeneration: "gen_01",
    settings: [],
  };

  const mockConnection = {
    hostId: "parity-host",
    link: makeLive({ kind: "open" }),
    tailscale: { open: () => makeLive({ kind: "unavailable" }) },
    clients: { open: () => makeLive(new Map()) },
    watch: () => makeForeverStream(hostView),
    models: {
      list: async () => LEGACY_MODEL_CATALOG,
      setDefault: async () => undefined,
      setListing: async () => undefined,
    },
    usage: {
      limits: async () => [
        {
          provider: "anthropic",
          name: "Anthropic",
          account: {
            provider: "anthropic",
            id: "acct_ant",
            label: "work@nyte.dev",
            method: { kind: "oauth" },
            active: true,
          },
          state: {
            kind: "ready",
            observedAt: TIMESTAMPS.now,
            stale: false,
            error: null,
            limits: [
              {
                label: "5-hour window",
                used: 32,
                limit: 100,
                resetsAt: TIMESTAMPS.now + 2 * 3_600_000 + 15 * 60_000,
              },
            ],
          },
        },
      ],
      daily: async () => [],
    },
    workspaces: {
      list: async () => LEGACY_WORKSPACES,
      forget: async () => ({ kind: "forgotten" }),
    },
    sessions: {
      open: (window: {
        readonly parents?: { readonly kind: string; readonly session?: string };
        readonly pinned?: boolean;
        readonly query?: string;
      }) => {
        let rows = [...LEGACY_SESSIONS];

        if (window.parents?.kind === "roots") {
          rows = rows.filter((s) => s.parent === null);
        } else if (window.parents?.kind === "children" && window.parents.session !== undefined) {
          rows = rows.filter((s) => s.parent === window.parents?.session);
        }
        if (window.pinned === true) {
          rows = rows.filter((s) => s.pinned);
        }
        if (window.query !== undefined && window.query.trim() !== "") {
          const q = window.query.trim().toLowerCase();
          rows = rows.filter((s) => (s.name ?? "").toLowerCase().includes(q));
        }

        const map = new Map(rows.map((s) => [s.id, s]));

        return makeLive({
          ids: rows.map((s) => s.id),
          rows: map,
          hasMore: false,
        });
      },
    },
    chat: (sessionId: string) =>
      makeLive({
        seq: 1,
        freshness: { kind: "fresh" },
        expired: [],
        stopping: false,
        view: buildChatHeadView(sessionId, scenario),
      }),
    part: (_sessionId: string, partId: string) => {
      const parts = buildChatParts(scenario);
      const found = parts.find((p) => p["id"] === partId) ?? null;

      return makeLive({ part: found });
    },
    session: (sessionId: string) => ({
      info: async () => LEGACY_SESSIONS.find((s) => s.id === sessionId) ?? LEGACY_SESSIONS[0],
      part: () => ({
        act: async () => ({ kind: "acted" }),
      }),
      send: async () => ({ landed: async () => ({ kind: "landed" }) }),
      configure: async () => ({ kind: "configured" }),
      receipt: () => ({ stop: async () => undefined }),
      revise: async () => ({ kind: "revised" }),
      reorder: async () => ({ kind: "moved" }),
      stop: async () => undefined,
      markRead: async () => undefined,
      changes: async () => ({
        added: 42,
        removed: 11,
        files: [
          { path: "apps/renderer/src/transcript/transcript.tsx", added: 28, removed: 7, status: "modified" },
          { path: "apps/renderer/src/sidebar/chat-sidebar.tsx", added: 14, removed: 4, status: "modified" },
        ],
      }),
    }),
    workspace: (workspaceId: string) => ({
      catalog: async () => ({
        commands: [],
        skills: [
          {
            name: "nyte-styles",
            description: "StyleX tokens, cascade layers, Glass/Classic materials, and hairlines",
            path: ".agents/skills/nyte-styles/SKILL.md",
            owner: "project",
          },
        ],
        modes: [
          {
            id: "plan",
            label: "Plan",
            description: "Read-only exploration before editing",
          },
        ],
        settings: [],
      }),
      update: async () => ({ kind: "updated" }),
      jobs: { watch: () => makeForeverStream([]) },
      mcp: { watch: () => makeForeverStream({ servers: [] }) },
      git: async () =>
        workspaceId === IDS.workspaceNyte
          ? {
              kind: "available",
              api: {
                watch: () =>
                  makeForeverStream({
                    kind: "repository",
                    root: FOLDERS.nyte,
                    branch: "big-refactor-2",
                    ahead: 2,
                    behind: 0,
                    dirty: true,
                    changes: [],
                  }),
                changes: async () => [],
                refs: async () => [],
                log: async () => ({ commits: [], next: null }),
                recordedChanges: async () => ({
                  added: 42,
                  removed: 11,
                  files: [
                    {
                      path: "apps/renderer/src/transcript/transcript.tsx",
                      added: 28,
                      removed: 7,
                      status: "modified",
                    },
                    {
                      path: "apps/renderer/src/sidebar/chat-sidebar.tsx",
                      added: 14,
                      removed: 4,
                      status: "modified",
                    },
                  ],
                }),
              },
            }
          : { kind: "unavailable", reason: "Not a git repository" },
      language: async () => ({ kind: "unavailable", reason: "Disabled in parity" }),
      files: async () => ({
        kind: "available",
        api: {
          list: async () => [
            { path: "apps/renderer/src/transcript/transcript.tsx", kind: "file" },
            { path: "apps/renderer/src/sidebar/chat-sidebar.tsx", kind: "file" },
            { path: "apps/renderer/src/composer/composer.tsx", kind: "file" },
          ],
        },
      }),
    }),
    close: async () => undefined,
  };

  installConnection(mockConnection as never);

  hostWatch("host").subscribe(() => undefined);
  sessionList("roots").subscribe(() => undefined);
  chatStore(IDS.chatPinnedWorking as never).subscribe(() => undefined);

  queryClient.setQueryData(keys.host, { workspace: selectedWorkspace });
  queryClient.setQueryData(keys.updates, { kind: "idle" });
  queryClient.setQueryData(keys.hostProcess, { kind: "running" });
  queryClient.setQueryData(keys.workspaces, LEGACY_WORKSPACES);
  queryClient.setQueryData(keys.firstFrameWorkspaces, LEGACY_WORKSPACES);
  queryClient.setQueryData(keys.firstFrameHome, IDS.workspaceHome);
  queryClient.setQueryData(keys.firstFrameRoots, LEGACY_SESSIONS.filter((s) => s.parent === null));
  queryClient.setQueryData(keys.modelCatalog("gen_01"), LEGACY_MODEL_CATALOG);
  queryClient.setQueryData(keys.githubAccount, {
    kind: "ready",
    account: { login: "workgyver", name: "Workgyver" },
  });
  queryClient.setQueryData(keys.workspaceCatalog(IDS.workspaceNyte), {
    commands: [],
    skills: [
      {
        name: "nyte-styles",
        description: "StyleX tokens, cascade layers, Glass/Classic materials, and hairlines",
        path: ".agents/skills/nyte-styles/SKILL.md",
        owner: "project",
      },
    ],
    modes: [{ id: "plan", label: "Plan", description: "Read-only exploration before editing" }],
    settings: [],
  });

  windowTabs.start({ id: "parity-window-1", launch: undefined }, { strip: true });
  for (const [index, tab] of SAMPLE_WINDOW_TABS.entries()) {
    windowTabs.openChat(tab.chatId as never, index === 0 ? "permanent" : "preview");
  }
  const snap = windowTabs.getSnapshot();
  const firstTab = snap.tabs[0];

  if (firstTab !== undefined) {
    windowTabs.dispatch({ kind: "activate-tab", tabId: firstTab.id });
  }
}

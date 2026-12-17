import type {
  ActivityListed,
  ChatsChange,
  ChatsListChange,
  ChatsRow,
  ChatsWorkChange,
  ModelsView,
  ResourcesCatalog,
  StoreItem,
  WorkspaceChange,
  WorkspacesWorkspaceList,
} from "@nyte-ai/sdk/server";
import type { ScenarioId } from "./scenarios.ts";

/** Fixed clock anchor matching ported.html: 2026-12-11T17:00:00.000Z. */
export const NOW = Date.UTC(2026, 11, 11, 17, 0, 0);

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export const CHAT_IDS = {
  keepPinned: "chat_01_keep_pinned",
  portStylex: "chat_02_port_stylex",
  releaseApproval: "chat_03_release_approval",
  wsReconnect: "chat_04_ws_reconnect",
  sidebarNav: "chat_05_sidebar_nav",
  electronStart: "chat_06_electron_start",
  typographyScale: "chat_07_typography_scale",
} as const;

export const REPO_ROOT = "/Users/parity/Developer/nyte";

export const FIXTURE_FILES: readonly string[] = [
  "apps/renderer/src/feeds/chat-pages.ts",
  "apps/renderer/src/feeds/chat-pages.test.ts",
];

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function makeChatList(primaryStatus: "running" | "completed"): ChatsListChange {
  const chats: ChatsRow[] = [
    {
      id: CHAT_IDS.keepPinned,
      title: "Keep pinned chats visible",
      folder: REPO_ROOT,
      pinned: true,
      created_at: iso(NOW - 3 * HOUR),
      updated_at: iso(NOW - 3 * HOUR),
      sequence: "14",
      status: primaryStatus,
      waiting: 0,
      unread: false,
    },
    {
      id: CHAT_IDS.portStylex,
      title: "Port StyleX sidebar tokens",
      folder: REPO_ROOT,
      pinned: true,
      created_at: iso(NOW - 3 * HOUR),
      updated_at: iso(NOW - 3 * HOUR),
      sequence: "9",
      status: "completed",
      waiting: 0,
      unread: false,
    },
    {
      id: CHAT_IDS.releaseApproval,
      title: "Review release approval flow",
      folder: REPO_ROOT,
      created_at: iso(NOW - 4 * HOUR),
      updated_at: iso(NOW - 4 * HOUR),
      sequence: "6",
      status: "running",
      waiting: 1,
      unread: false,
    },
    {
      id: CHAT_IDS.wsReconnect,
      title: "Fix WebSocket reconnect backoff",
      folder: REPO_ROOT,
      created_at: iso(NOW - 6 * HOUR),
      updated_at: iso(NOW - 6 * HOUR),
      sequence: "5",
      status: "failed",
      waiting: 0,
      unread: true,
    },
    {
      id: CHAT_IDS.sidebarNav,
      title: "Verify sidebar keyboard navigation",
      folder: REPO_ROOT,
      created_at: iso(NOW - DAY),
      updated_at: iso(NOW - DAY),
      sequence: "4",
      status: "completed",
      waiting: 0,
      unread: true,
    },
    {
      id: CHAT_IDS.electronStart,
      title: "Benchmark Electron cold start",
      folder: REPO_ROOT,
      created_at: iso(NOW - 3 * DAY),
      updated_at: iso(NOW - 3 * DAY),
      sequence: "3",
      status: "completed",
      waiting: 0,
      unread: false,
    },
    {
      id: CHAT_IDS.typographyScale,
      title: "Draft typography scale notes",
      folder: "/Users/parity/Documents/design-notes",
      created_at: iso(NOW - 3 * DAY),
      updated_at: iso(NOW - 3 * DAY),
      sequence: "2",
      status: "completed",
      waiting: 0,
      unread: false,
    },
  ];
  return { chats };
}

const COMPLETED_ANSWER_MARKDOWN = `I updated \`displayChats\` in \`chat-pages.ts\`. It now combines recent, pinned and older conversations by chat ID.

- An older copy can’t overwrite a newer title or unread state.
- Each chat appears once.

The regression tests cover both overlapping pages and an empty first page.`;

const COMPLETED_STEPS: ChatsWorkChange["steps"] = [
  {
    key: "call:pnpm_test",
    entry: "entry_call_01",
    created_at: iso(NOW - 3 * HOUR - 10_000),
    kind: "tool",
    name: "shell",
    label: "$ pnpm --dir apps/renderer test",
    tool: { kind: "shell", title: "Shell" },
    input: { command: "pnpm --dir apps/renderer test" },
    result: "entry_result_01",
    outcome: "ok",
  },
  {
    key: "entry_reply_01:0",
    entry: "entry_reply_01",
    created_at: iso(NOW - 3 * HOUR),
    kind: "text",
    text: COMPLETED_ANSWER_MARKDOWN,
  },
];

const COMPLETED_TURNS: ChatsChange = {
  read_through: "14",
  chat: {
    id: CHAT_IDS.keepPinned,
    title: "Keep pinned chats visible",
    folder: REPO_ROOT,
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "high",
    held: false,
  },
  head: "entry_turn_01",
  turns: [
    {
      id: "entry_turn_01",
      run: "run_01",
      created_at: iso(NOW - 3 * HOUR - 19_000),
      sequence: "13",
      text: "Keep pinned chats visible when I load older conversations.",
      steps: COMPLETED_STEPS,
      work: {
        steps: 1,
        calls: 1,
        failed: 0,
        last: "pnpm --dir apps/renderer test",
      },
      answer: {
        id: "entry_reply_01",
        created_at: iso(NOW - 3 * HOUR),
        text: COMPLETED_ANSWER_MARKDOWN,
      },
    },
  ],
  runs: [
    {
      id: "run_01",
      status: "completed",
      created_at: iso(NOW - 3 * HOUR - 19_000),
      ended_at: iso(NOW - 3 * HOUR),
      changes: {
        added: 28,
        removed: 7,
        files: [
          { path: "apps/renderer/src/feeds/chat-pages.ts", added: 12, removed: 4 },
          { path: "apps/renderer/src/feeds/chat-pages.test.ts", added: 16, removed: 3 },
        ],
      },
    },
  ],
  inbox: [],
};

function makeStreamingTurns(inbox: readonly StoreItem[] = []): ChatsChange {
  return {
    read_through: "14",
    chat: {
      id: CHAT_IDS.keepPinned,
      title: "Keep pinned chats visible",
      folder: REPO_ROOT,
      model: { provider: "anthropic", id: "claude-sonnet-4-5" },
      thinking: "high",
      held: false,
    },
    head: "entry_turn_live",
    turns: [
      {
        id: "entry_turn_live",
        run: "run_live",
        created_at: iso(NOW - 15_000),
        sequence: "14",
        text: "Check the archive and search results too.",
        steps: [],
        work: {
          steps: 2,
          calls: 1,
          failed: 0,
          last: "Checking archived chats",
        },
      },
    ],
    runs: [
      {
        id: "run_live",
        status: "running",
        created_at: iso(NOW - 15_000),
      },
    ],
    inbox: [...inbox],
    live: {
      run: "run_live",
      items: [
        {
          id: "live_text_01",
          kind: "text",
          offset: 0,
          text: "I’ll check how search results and archived chats handle duplicate IDs.",
        },
      ],
    },
  };
}

const MODELS_VIEW: ModelsView = {
  connected: true,
  disabled: [],
  default: {
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "medium",
  },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [{ id: "acct_ant", label: "work@nyte.dev", method: "oauth", active: true }],
      models: [
        {
          id: "claude-sonnet-4-5",
          name: "Claude Sonnet 4.5",
          context_window: 200_000,
          max_tokens: 16_384,
          images: true,
          thinking: ["off", "low", "medium", "high"],
          default_thinking: "medium",
        },
      ],
    },
  ],
};

const WORKSPACES_LIST: WorkspacesWorkspaceList = {
  workspaces: [
    {
      id: "ws_nyte",
      path: REPO_ROOT,
      name: "nyte",
      pinned: true,
      exists: true,
      git: true,
      main: "main",
      trusted: true,
      chats: 6,
    },
  ],
};

const CATALOG: ResourcesCatalog = {
  trusted: true,
  context_files: [],
  skills: [],
};

const GIT_CHANGE: WorkspaceChange = {
  cursor: "cursor_01",
  repository: {
    root: REPO_ROOT,
    branch: "big-refactor-2",
    head: "a1b2c3d4",
  },
  files: [],
};

const EMPTY_WORK: ChatsWorkChange = {
  head: "entry_turn_live",
  steps: [],
};

const COMPLETED_WORK: ChatsWorkChange = {
  head: "entry_reply_01",
  steps: COMPLETED_STEPS,
};

export interface ScenarioFixture {
  readonly initialChatId?: string;
  readonly initialTabPreview: boolean;
  readonly initialSidebarOpen: boolean;
  readonly initialSearchOpen: boolean;
  readonly chats: ChatsListChange;
  readonly turns: ChatsChange;
  readonly work: ChatsWorkChange;
  readonly activity: ActivityListed;
  readonly models: ModelsView;
  readonly workspaces: WorkspacesWorkspaceList;
  readonly catalog: ResourcesCatalog;
  readonly git: WorkspaceChange;
}

export function scenarioFixture(scenario: ScenarioId): ScenarioFixture {
  const base = {
    work: EMPTY_WORK,
    models: MODELS_VIEW,
    workspaces: WORKSPACES_LIST,
    catalog: CATALOG,
    git: GIT_CHANGE,
  };

  switch (scenario) {
    case "chat-01-new-chat":
      return {
        ...base,
        initialChatId: undefined,
        initialTabPreview: false,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("running"),
        turns: COMPLETED_TURNS,
        activity: { records: [] },
      };

    case "chat-02-completed-turn":
      return {
        ...base,
        work: COMPLETED_WORK,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("completed"),
        turns: COMPLETED_TURNS,
        activity: { records: [] },
      };

    case "chat-03-streaming-reply":
      return {
        ...base,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("running"),
        turns: makeStreamingTurns(),
        activity: { records: [] },
      };

    case "chat-04-queued-follow-up":
      return {
        ...base,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("running"),
        turns: makeStreamingTurns([
          {
            id: "inbox_q1",
            delivery: "queue",
            text: "Once tests pass, also capture dark mode screenshots for the model picker popover.",
          },
        ]),
        activity: { records: [] },
      };

    case "chat-05-steered-message":
      return {
        ...base,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("running"),
        turns: makeStreamingTurns([
          {
            id: "inbox_s1",
            delivery: "steer",
            text: "Skip pinned chats, those already dedupe.",
          },
        ]),
        activity: { records: [] },
      };

    case "chat-06-question":
      return {
        ...base,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("running"),
        turns: makeStreamingTurns(),
        activity: {
          records: [
            {
              id: "act_question_01",
              app: "nyte",
              state: "blocked",
              kind: "question",
              title: "Renderer scope",
              msg: "Which material should be the default sidebar finish on macOS?",
              chat: CHAT_IDS.keepPinned,
              run: "run_live",
              questions: [
                {
                  header: "Renderer scope",
                  question: "Which material should be the default sidebar finish on macOS?",
                  options: [{ label: "Glass vibrancy" }, { label: "Classic solid" }],
                  multiple: false,
                },
              ],
            },
          ],
        },
      };

    case "chat-07-secret-request":
      return {
        ...base,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: false,
        chats: makeChatList("running"),
        turns: makeStreamingTurns(),
        activity: {
          records: [
            {
              id: "act_secret_01",
              app: "nyte",
              state: "blocked",
              kind: "secret",
              title: "Linear API key",
              msg: "Used to fetch issue details for the release checklist.",
              url: "https://linear.app/settings/api",
              chat: CHAT_IDS.keepPinned,
              run: "run_live",
            },
          ],
        },
      };

    case "chat-08-chat-search":
      return {
        ...base,
        work: COMPLETED_WORK,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: true,
        initialSearchOpen: true,
        chats: makeChatList("completed"),
        turns: COMPLETED_TURNS,
        activity: { records: [] },
      };

    case "chat-09-collapsed-sidebar":
      return {
        ...base,
        work: COMPLETED_WORK,
        initialChatId: CHAT_IDS.keepPinned,
        initialTabPreview: true,
        initialSidebarOpen: false,
        initialSearchOpen: false,
        chats: makeChatList("completed"),
        turns: COMPLETED_TURNS,
        activity: { records: [] },
      };

    default: {
      const _exhaustive: never = scenario;
      return _exhaustive;
    }
  }
}

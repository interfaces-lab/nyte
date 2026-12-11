import type {
  ActivityRecord,
  ChatsChatHeader,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ModelsGlance,
  ModelsView,
  ResourcesCatalog,
  StoreItem,
  WorkspaceChange,
} from "@nyte-ai/sdk/server";
import type { ChatDraftItem, TurnsSnapshot, WorkSnapshot, WorkspaceRow } from "../src/feeds/types.ts";

/** Fixed clock anchor: 2026-12-11T17:00:00.000Z so relative timestamps never drift. */
export const NOW = Date.UTC(2026, 11, 11, 17, 0, 0);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const TIMESTAMPS = {
  now: NOW,
  twoMinutesAgo: NOW - 2 * MINUTE,
  twelveMinutesAgo: NOW - 12 * MINUTE,
  oneHourAgo: NOW - 1 * HOUR,
  threeHoursAgo: NOW - 3 * HOUR,
  yesterday: NOW - 26 * HOUR,
  threeDaysAgo: NOW - 3 * DAY,
  fiveDaysAgo: NOW - 5 * DAY,
} as const;

export const IDS = {
  workspaceHome: "ws_home",
  workspaceNyte: "ws_nyte",
  workspaceDocs: "ws_docs",
  chatPinnedWorking: "chat_01_pinned_working",
  chatPinnedDone: "chat_02_pinned_done",
  chatWaiting: "chat_03_waiting",
  chatFailed: "chat_04_failed",
  chatUnread: "chat_05_unread",
  chatNormal: "chat_06_normal",
  chatDocs: "chat_07_docs",
  chatArchived: "chat_08_archived",
  chatSubagent: "chat_09_subagent",
  draftOne: "draft_01_sidebar",
  tab1: "tab_01",
  tab2: "tab_02",
  tab3: "tab_03",
} as const;

export const FOLDERS = {
  home: "/Users/parity",
  nyte: "/Users/parity/Developer/nyte",
  docs: "/Users/parity/Documents/design-notes",
} as const;

export const SAMPLE_ATTACHMENT_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64" viewBox="0 0 96 64">` +
  `<rect width="96" height="64" rx="8" fill="#182230"/>` +
  `<rect x="10" y="10" width="76" height="10" rx="3" fill="#3b82f6" opacity="0.85"/>` +
  `<rect x="10" y="26" width="52" height="8" rx="3" fill="#94a3b8" opacity="0.65"/>` +
  `<rect x="10" y="40" width="64" height="8" rx="3" fill="#64748b" opacity="0.5"/>` +
  `</svg>`;

export const SAMPLE_ATTACHMENT_BASE64 = btoa(SAMPLE_ATTACHMENT_SVG);

/** Deterministic 96x64 inline SVG data URL for attachment thumbnails. */
export const SAMPLE_ATTACHMENT_DATA_URL = `data:image/svg+xml;base64,${SAMPLE_ATTACHMENT_BASE64}`;

export const SAMPLE_PROSE_MARKDOWN = `### Parity Audit Summary

I inspected the transcript layout and verified every tool card variant against the desktop specification.

- **Layout geometry**: sidebar width stays locked at \`248px\` with an \`8px\` inset main card.
- **Typography**: Inter UI face paired with \`JetBrains Mono\` for code blocks and diff views.
- **Streaming**: live chunks reconcile without shifting scroll anchors.

\`\`\`ts
export function computeDiffPercent(diffPixels: number, totalPixels: number): number {
  if (totalPixels === 0) return 0;
  return Number(((diffPixels / totalPixels) * 100).toFixed(3));
}
\`\`\`

| Surface | Light Delta | Dark Delta | Status |
| --- | ---: | ---: | --- |
| Sidebar | 0.00% | 0.00% | Pass |
| Transcript | 0.00% | 0.00% | Pass |
| Composer | 0.00% | 0.00% | Pass |
`;

export const SAMPLE_USER_PROMPT_TEXT =
  "Compare @apps/renderer/src/transcript/transcript.tsx with the original layout using /nyte-styles and verify all tool cards render identically.";

export const SAMPLE_THINKING_TEXT =
  "Checking the StyleX spacing tokens for tool cards, verifying that collapsed step groups show compact icons, and confirming diff stats use tabular numerals.";

export const SAMPLE_EDIT_PATCH = `@@ -14,7 +14,9 @@ export function formatStats(added: number, removed: number): string {
-  return "+" + added + " -" + removed;
+  const parts: string[] = [];
+  if (added > 0) parts.push(\`+\${added}\`);
+  if (removed > 0) parts.push(\`-\${removed}\`);
+  return parts.join(" ");
 }`;

export const SAMPLE_SHELL_OUTPUT = `RUN  v5.1.2 /Users/parity/Developer/nyte/apps/renderer

 ✓ src/feeds/use-feed.test.ts (6 tests) 14ms
 ✓ src/composer/composer.test.tsx (9 tests) 42ms
 ✓ src/activity/activity-tray.test.tsx (6 tests) 28ms

 Test Files  3 passed (3)
      Tests  21 passed (21)
   Duration  412ms`;

export const SAMPLE_WEB_RESULTS = [
  {
    url: "https://stylexjs.com/docs/learn/styling-ui/defining-styles/",
    title: "Defining Styles — StyleX",
    content: "Atomic CSS compilation and deterministic layer ordering.",
  },
  {
    url: "https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/getImageData",
    title: "CanvasRenderingContext2D.getImageData() — MDN",
    content: "Returns an ImageData object representing underlying pixel data.",
  },
  {
    url: "https://playwright.dev/docs/screenshots",
    title: "Screenshots — Playwright",
    content: "Deterministic headless Chromium screenshot capture.",
  },
] as const;

export const SAMPLE_QUESTIONS = [
  {
    header: "Renderer scope",
    question: "Which material should be the default sidebar finish on macOS?",
    options: [
      { label: "Glass vibrancy", description: "Translucent macOS sidebar vibrancy with hairlines." },
      { label: "Classic solid", description: "Opaque chrome surface for reduced transparency." },
    ],
    multiple: false,
  },
  {
    header: "Diff threshold",
    question: "Which pixel comparison tolerances should be reported?",
    options: [
      { label: "Exact + AA (<=4)", description: "Report both strict RGB > 0 and antialias delta > 4." },
      { label: "Strict only", description: "Flag every differing RGBA byte." },
    ],
    multiple: false,
  },
] as const;

export const SAMPLE_QUESTION_ANSWERS = [["Glass vibrancy"], ["Exact + AA (<=4)"]] as const;

export const SAMPLE_APPROVAL = {
  id: "part_approval_01",
  tool: "shell",
  command: "pnpm --dir apps/renderer test --run",
  reason: "shell" as const,
  title: "Run this command?",
} as const;

export const SAMPLE_SECRET = {
  id: "part_secret_01",
  call: "call_secret_01",
  name: "LINEAR_API_KEY",
  label: "Linear API key",
  reason: "Used to fetch issue details for the release checklist.",
  url: "https://linear.app/settings/api",
} as const;

export const SAMPLE_QUEUED_MESSAGE =
  "Once tests pass, also capture dark mode screenshots for the model picker popover.";

export const SAMPLE_COMPOSER_DRAFT =
  "Check @apps/renderer/src/sidebar/chat-sidebar.tsx with /nyte-styles before running pixel diffs.";

export const SAMPLE_NEEDS_YOU = [
  {
    id: "notice_01",
    title: "Permission required",
    description: "Audit desktop UI parity wants to run pnpm --dir apps/renderer test",
    type: "warning" as const,
    chatId: IDS.chatWaiting,
    actionLabel: "Review",
  },
  {
    id: "notice_02",
    title: "Run failed",
    description: "Fix WebSocket reconnect backoff hit provider quota limit",
    type: "error" as const,
    chatId: IDS.chatFailed,
    actionLabel: "Open chat",
  },
  {
    id: "notice_03",
    title: "Reply ready",
    description: "Verify sidebar keyboard navigation finished in 14s",
    type: "info" as const,
    chatId: IDS.chatUnread,
    actionLabel: "Open chat",
  },
] as const;

export const SAMPLE_WINDOW_TABS = [
  { id: IDS.tab1, chatId: IDS.chatPinnedWorking, title: "Audit desktop UI parity", pinned: true },
  { id: IDS.tab2, chatId: IDS.chatWaiting, title: "Review release approval flow", pinned: false },
  { id: IDS.tab3, chatId: IDS.chatUnread, title: "Verify sidebar keyboard navigation", pinned: false },
] as const;

export const PORTED_WORKSPACES: readonly WorkspaceRow[] = [
  {
    id: IDS.workspaceNyte,
    path: FOLDERS.nyte,
    name: "nyte",
    pinned: true,
    exists: true,
    git: true,
    main: "main",
    trusted: true,
    chats: 6,
  },
  {
    id: IDS.workspaceDocs,
    path: FOLDERS.docs,
    name: "design-notes",
    pinned: false,
    exists: true,
    git: false,
    trusted: true,
    chats: 1,
  },
];

export const PORTED_CHATS: readonly ChatsRow[] = [
  {
    id: IDS.chatPinnedWorking,
    title: "Audit desktop UI parity",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.twoMinutesAgo).toISOString(),
    sequence: "14",
    status: "running",
    waiting: 0,
    archived: false,
    unread: false,
  },
  {
    id: IDS.chatPinnedDone,
    title: "Port StyleX sidebar tokens",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
    sequence: "9",
    status: "completed",
    waiting: 0,
    archived: false,
    unread: false,
  },
  {
    id: IDS.chatWaiting,
    title: "Review release approval flow",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.oneHourAgo).toISOString(),
    sequence: "6",
    status: "running",
    waiting: 1,
    archived: false,
    unread: false,
  },
  {
    id: IDS.chatFailed,
    title: "Fix WebSocket reconnect backoff",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.threeHoursAgo).toISOString(),
    sequence: "5",
    status: "failed",
    waiting: 0,
    archived: false,
    unread: true,
  },
  {
    id: IDS.chatUnread,
    title: "Verify sidebar keyboard navigation",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.yesterday).toISOString(),
    sequence: "4",
    status: "completed",
    waiting: 0,
    archived: false,
    unread: true,
  },
  {
    id: IDS.chatNormal,
    title: "Benchmark Electron cold start",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.threeDaysAgo).toISOString(),
    sequence: "3",
    status: "completed",
    waiting: 0,
    archived: false,
    unread: false,
  },
  {
    id: IDS.chatDocs,
    title: "Draft typography scale notes",
    folder: FOLDERS.docs,
    updated_at: new Date(TIMESTAMPS.threeDaysAgo).toISOString(),
    sequence: "2",
    status: "completed",
    waiting: 0,
    archived: false,
    unread: false,
  },
  {
    id: IDS.chatArchived,
    title: "Legacy IPC migration checklist",
    folder: FOLDERS.nyte,
    updated_at: new Date(TIMESTAMPS.fiveDaysAgo).toISOString(),
    sequence: "1",
    status: "completed",
    waiting: 0,
    archived: true,
    unread: false,
  },
];

export const PORTED_PINNED_IDS: readonly string[] = [IDS.chatPinnedWorking, IDS.chatPinnedDone];

export const PORTED_DRAFTS: readonly ChatDraftItem[] = [
  {
    id: IDS.draftOne,
    folder: FOLDERS.nyte,
    text: "Tighten focus ring offsets on floating sidebar",
    updatedAt: TIMESTAMPS.twoMinutesAgo,
  },
];

export const PORTED_CHAT_HEADER: ChatsChatHeader = {
  id: IDS.chatPinnedWorking,
  title: "Audit desktop UI parity",
  folder: FOLDERS.nyte,
  model: { provider: "anthropic", id: "claude-sonnet-4-5" },
  thinking: "high",
  held: false,
  archived: false,
  context: 42_800,
};

export const PORTED_RUNS: readonly ChatsRunView[] = [
  {
    id: "run_01",
    status: "completed",
    created_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
    ended_at: new Date(TIMESTAMPS.twelveMinutesAgo + 18_400).toISOString(),
    changes: {
      added: 42,
      removed: 11,
      files: [
        { path: "apps/renderer/src/transcript/transcript.tsx", added: 28, removed: 7 },
        { path: "apps/renderer/src/sidebar/chat-sidebar.tsx", added: 14, removed: 4 },
      ],
    },
  },
  {
    id: "run_02_failed",
    status: "failed",
    error: "Provider quota reached. Resets in 2h 15m.",
    created_at: new Date(TIMESTAMPS.twoMinutesAgo - 4 * MINUTE).toISOString(),
    ended_at: new Date(TIMESTAMPS.twoMinutesAgo - 3 * MINUTE).toISOString(),
  },
  {
    id: "run_03_stopped",
    status: "stopped",
    created_at: new Date(TIMESTAMPS.twoMinutesAgo - 2 * MINUTE).toISOString(),
    ended_at: new Date(TIMESTAMPS.twoMinutesAgo - MINUTE).toISOString(),
  },
  {
    id: "run_04_live",
    status: "running",
    created_at: new Date(TIMESTAMPS.twoMinutesAgo).toISOString(),
  },
];

export const PORTED_TURNS: readonly ChatsTurn[] = [
  {
    id: "entry_turn_01",
    run: "run_01",
    text: SAMPLE_USER_PROMPT_TEXT,
    work: { steps: 10, calls: 9, failed: 0, last: "Verified all tool cards" },
    answer: {
      id: "entry_reply_01",
      text: SAMPLE_PROSE_MARKDOWN,
    },
  },
  {
    id: "entry_turn_02_failed",
    run: "run_02_failed",
    text: "Run a full regression sweep across all provider accounts.",
    work: { steps: 1, calls: 1, failed: 1, last: "Provider quota reached" },
  },
  {
    id: "entry_turn_03_stopped",
    run: "run_03_stopped",
    text: "Rebuild every workspace artifact from scratch.",
    work: { steps: 1, calls: 1, failed: 0, last: "Stopped by user" },
  },
  {
    id: "entry_turn_04_live",
    run: "run_04_live",
    text: "Stream the final parity checklist as you verify light and dark themes.",
    work: { steps: 2, calls: 1, failed: 0, last: "Checking dark mode contrast" },
  },
];

export const PORTED_WORK_STEPS: readonly ChatsStep[] = [
  {
    key: "step_thinking_01",
    entry: "entry_step_01",
    kind: "thinking",
    text: SAMPLE_THINKING_TEXT,
  },
  {
    key: "step_read_01",
    entry: "entry_step_02",
    kind: "tool",
    name: "read",
    label: "apps/renderer/src/transcript/transcript.tsx",
    tool: { kind: "read", title: "apps/renderer/src/transcript/transcript.tsx" },
    outcome: "ok",
  },
  {
    key: "step_edit_01",
    entry: "entry_step_03",
    kind: "tool",
    name: "edit",
    label: "apps/renderer/src/components/change-stats.tsx",
    tool: { kind: "edit", title: "apps/renderer/src/components/change-stats.tsx" },
    outcome: "ok",
    edits: [
      {
        path: "apps/renderer/src/components/change-stats.tsx",
        status: "modified",
        added: 28,
        removed: 7,
      },
    ],
  },
  {
    key: "step_shell_01",
    entry: "entry_step_04",
    kind: "tool",
    name: "shell",
    label: "pnpm --dir apps/renderer test",
    text: SAMPLE_SHELL_OUTPUT,
    tool: { kind: "shell", title: "pnpm --dir apps/renderer test" },
    outcome: "ok",
  },
  {
    key: "step_browser_01",
    entry: "entry_step_05",
    kind: "tool",
    name: "browser_open",
    label: "http://127.0.0.1:4173/?scenario=window-full",
    tool: { kind: "browse", title: "http://127.0.0.1:4173/?scenario=window-full" },
    outcome: "ok",
  },
  {
    key: "step_subagent_01",
    entry: "entry_step_06",
    kind: "tool",
    name: "delegate",
    label: "Verify sidebar token parity",
    tool: { kind: "delegate", title: "Verify sidebar token parity" },
    outcome: "ok",
  },
  {
    key: "step_mcp_01",
    entry: "entry_step_07",
    kind: "tool",
    name: "mcp__linear__get_issue",
    label: "linear: get_issue",
    text: '{"id":"NYT-412","title":"Desktop UI exact parity"}',
    tool: { kind: "other", title: "get_issue", extension: "linear" },
    outcome: "ok",
  },
  {
    key: "step_web_01",
    entry: "entry_step_08",
    result: "entry_step_08_result",
    kind: "tool",
    name: "web_search",
    label: "StyleX atomic CSS layer order",
    tool: { kind: "search", title: "StyleX atomic CSS layer order" },
    outcome: "ok",
  },
  {
    key: "step_question_01",
    entry: "entry_step_09",
    result: "entry_step_09_result",
    kind: "tool",
    name: "question",
    label: "Renderer scope",
    text: "Glass vibrancy",
    tool: { kind: "ask", title: "Renderer scope" },
    outcome: "ok",
  },
  {
    key: "step_secret_01",
    entry: "entry_step_10",
    kind: "tool",
    name: "request_secret",
    label: SAMPLE_SECRET.label,
    tool: { kind: "ask", title: SAMPLE_SECRET.label },
    outcome: "ok",
  },
];

export const PORTED_INBOX: readonly StoreItem[] = [
  {
    id: "inbox_01",
    delivery: "queue",
    text: SAMPLE_QUEUED_MESSAGE,
  },
];

export const PORTED_TURNS_SNAPSHOT: TurnsSnapshot = {
  chat: PORTED_CHAT_HEADER,
  head: "entry_turn_04_live",
  turns: PORTED_TURNS,
  runs: PORTED_RUNS,
  earlier: undefined,
  inbox: PORTED_INBOX,
  waiting: 0,
  waitingIds: [],
  live: {
    run: "run_04_live",
    items: [
      {
        id: "live_thinking_01",
        kind: "thinking",
        offset: 0,
        text: "Comparing dark mode card border hairlines against the glass sidebar...",
      },
      {
        id: "live_text_01",
        kind: "text",
        offset: 0,
        text: "Verifying light and dark token contrast across all 11 parity scenarios now.",
      },
    ],
  },
};

export const PORTED_WORK_SNAPSHOT: WorkSnapshot = {
  head: "entry_turn_01",
  steps: PORTED_WORK_STEPS,
  earlier: undefined,
  live: undefined,
};

export const PORTED_ACTIVITY_RECORDS: readonly ActivityRecord[] = [
  {
    id: SAMPLE_APPROVAL.id,
    app: "nyte",
    state: "blocked",
    kind: "permission",
    title: SAMPLE_APPROVAL.title,
    msg: SAMPLE_APPROVAL.command,
    chat: IDS.chatWaiting,
    run: "run_04_live",
    actions: [
      { id: "once", label: "Allow once" },
      { id: "session", label: "Allow for this session" },
      { id: "deny", label: "Deny" },
    ],
  },
  {
    id: "part_question_live",
    app: "nyte",
    state: "blocked",
    kind: "question",
    title: SAMPLE_QUESTIONS[0].header,
    msg: SAMPLE_QUESTIONS[0].question,
    chat: IDS.chatWaiting,
    run: "run_04_live",
    actions: [
      { id: "0", label: SAMPLE_QUESTIONS[0].options[0].label },
      { id: "1", label: SAMPLE_QUESTIONS[0].options[1].label },
    ],
  },
  {
    id: SAMPLE_SECRET.id,
    app: "nyte",
    state: "blocked",
    kind: "secret",
    title: SAMPLE_SECRET.label,
    msg: JSON.stringify({
      label: SAMPLE_SECRET.label,
      reason: SAMPLE_SECRET.reason,
      url: SAMPLE_SECRET.url,
    }),
    chat: IDS.chatWaiting,
    run: "run_04_live",
    actions: [
      { id: "save", label: "Save" },
      { id: "skip", label: "Dismiss" },
    ],
  },
];

export const PORTED_MODELS_GLANCE: ModelsGlance = {
  connected: true,
  default: {
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "high",
  },
  providers: [
    { id: "anthropic", name: "Anthropic", configured: true },
    { id: "openai", name: "OpenAI", configured: true },
    { id: "google", name: "Google", configured: true },
  ],
};

export const PORTED_MODELS_VIEW: ModelsView = {
  connected: true,
  default: PORTED_MODELS_GLANCE.default,
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [{ id: "acct_ant", label: "work@nyte.dev", method: "oauth", active: true }],
      limits: {
        plan: "Max",
        observed_at: TIMESTAMPS.now,
        windows: [
          {
            id: "session",
            label: "5-hour window",
            used_percent: 32,
            resets_at: TIMESTAMPS.now + 2 * HOUR + 15 * MINUTE,
            window_minutes: 300,
          },
        ],
      },
      models: [
        {
          id: "claude-sonnet-4-5",
          name: "Claude Sonnet 4.5",
          context_window: 200_000,
          max_tokens: 16_384,
          images: true,
          thinking: ["off", "low", "medium", "high"],
        },
        {
          id: "claude-opus-4-1",
          name: "Claude Opus 4.1",
          context_window: 200_000,
          max_tokens: 32_000,
          images: true,
          thinking: ["off", "low", "medium", "high", "max"],
        },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      configured: true,
      sign_in: [],
      accounts: [{ id: "acct_oai", label: "work@nyte.dev", method: "oauth", active: true }],
      models: [
        {
          id: "gpt-5.2",
          name: "GPT-5.2",
          context_window: 256_000,
          max_tokens: 16_384,
          images: true,
          thinking: ["off", "low", "medium", "high", "xhigh"],
        },
      ],
    },
    {
      id: "google",
      name: "Google",
      configured: true,
      sign_in: [],
      accounts: [{ id: "acct_gem", label: "work@nyte.dev", method: "key", active: true }],
      models: [
        {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          context_window: 1_000_000,
          max_tokens: 65_536,
          images: true,
          thinking: ["off", "low", "medium", "high"],
        },
      ],
    },
  ],
};

export const PORTED_CATALOG: ResourcesCatalog = {
  trusted: true,
  context_files: [],
  skills: [
    {
      name: "nyte-styles",
      description: "StyleX tokens, cascade layers, Glass/Classic materials, and hairlines",
      path: ".agents/skills/nyte-styles/SKILL.md",
      scope: "project",
    },
    {
      name: "cli-design",
      description: "Contract for the Go nyte CLI and print mode",
      path: ".agents/skills/cli-design/SKILL.md",
      scope: "project",
    },
  ],
};

export const PORTED_GIT_CHANGE: WorkspaceChange = {
  cursor: "cursor_01",
  snapshot: true,
  repository: {
    root: FOLDERS.nyte,
    branch: "big-refactor-2",
    head: "a1b2c3d4",
  },
  files: [
    { path: "apps/renderer/src/transcript/transcript.tsx", status: "modified", worktree: "M" },
    { path: "apps/renderer/src/sidebar/chat-sidebar.tsx", status: "modified", worktree: "M" },
  ],
  removed: [],
};

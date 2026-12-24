import type { ChatsRow, ModelsView, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import type { ChatPane } from "../../../apps/desktop/src/renderer/shell/chat-layout.ts";
import type { Layout } from "../../../apps/desktop/src/renderer/layout/tree.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.now();
const iso = (ago: number): string => new Date(NOW - ago).toISOString();

export const NYTE = "/Users/sam/Developer/nyte";
const SITE = "/Users/sam/Developer/bakery-site";

export const BRANCH = "sidebar-edges";

type Status = ChatsRow["status"];

const chat = (
  id: string,
  title: string,
  ago: number,
  status: Status,
  rest: Partial<ChatsRow> = {},
): ChatsRow => ({
  id: `chat_${id}`,
  title,
  folder: NYTE,
  created_at: iso(ago),
  updated_at: iso(ago),
  sequence: "1",
  status,
  waiting: 0,
  unread: false,
  ...rest,
});

export const CHATS: readonly ChatsRow[] = [
  chat("layout", "Move the sidebar to any edge", 2 * MINUTE, "running", { pinned: true }),
  chat("retry", "Fix reconnect backoff", 14 * MINUTE, "completed", { unread: true }),
  chat("release", "Review the release flow", 26 * MINUTE, "running"),
  chat("cold", "Benchmark cold start", 3 * HOUR, "completed"),
  chat("tokens", "Port sidebar tokens", 5 * HOUR, "completed"),
  chat("typescale", "Type scale notes", DAY, "completed"),
  chat("menu", "Menu bar shortcuts", 2 * DAY, "completed"),
  chat("order", "Order form validation", 40 * MINUTE, "completed", { folder: SITE }),
  chat("photos", "Compress the bread photos", 2 * DAY, "completed", { folder: SITE }),
];

export const BLOCKED: ReadonlySet<string> = new Set(["chat_release"]);

export const ASKS: ReadonlyMap<string, string> = new Map([["chat_release", "Run pnpm release?"]]);

const workspace = (id: string, path: string, name: string): WorkspacesWorkspace => ({
  id,
  path,
  name,
  pinned: false,
  exists: true,
  git: true,
  main: "main",
  trusted: true,
  chats: 7,
});

export const WORKSPACES = [
  workspace("ws_nyte", NYTE, "nyte"),
  workspace("ws_site", SITE, "bakery-site"),
];

export const MODELS: ModelsView = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "claude-opus-5-6" }, thinking: "high" },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [{ id: "acct", label: "sam@example.com", method: "oauth", active: true }],
      models: [
        {
          id: "claude-opus-5-6",
          name: "Opus 5.6",
          context_window: 200_000,
          max_tokens: 16_384,
          images: true,
          thinking: ["off", "low", "medium", "high"],
          default_thinking: "high",
        },
      ],
    },
  ],
};

export interface Talk {
  readonly prompt: string;
  readonly answer: string;
  readonly files: readonly {
    readonly path: string;
    readonly added: number;
    readonly removed: number;
  }[];
}

export const TALK: Readonly<Record<string, Talk>> = {
  chat_layout: {
    prompt: "Let the sidebar sit on the right, and add a bar for the top and bottom.",
    answer:
      "The sidebar now takes its edge from one setting, and the workbench opens on the side facing it.\n\n- `ShellLayout` reads the edge and orders its row from it.\n- The pane under the traffic lights clears them, whichever pane that is.\n- Hiding works the same on all four edges.",
    files: [
      { path: "shell/layout.tsx", added: 64, removed: 21 },
      { path: "chrome/titlebar.tsx", added: 38, removed: 12 },
      { path: "workbench/workbench-stage.tsx", added: 17, removed: 4 },
    ],
  },
  chat_retry: {
    prompt: "Reconnects hammer the server after sleep. Add backoff.",
    answer:
      "The socket now waits 250 ms, then doubles up to 30 s, with jitter. Waking the machine resets it.\n\n- Two tests cover the reset.",
    files: [{ path: "connect/backoff.ts", added: 41, removed: 9 }],
  },
};

export type Panes = "one" | "beside" | "stacked";

export function chatLayout(panes: Panes): Layout<ChatPane> {
  const first = { kind: "pane", id: "p1", content: { kind: "chat", chat: "chat_layout" } } as const;
  if (panes === "one") return { root: first, focus: ["p1"], zoom: null };
  const second = { kind: "pane", id: "p2", content: { kind: "chat", chat: "chat_retry" } } as const;

  return {
    root: {
      kind: "split",
      id: "s1",
      direction: panes === "beside" ? "row" : "column",
      children: [
        { node: first, size: 0.5 },
        { node: second, size: 0.5 },
      ],
    },
    focus: ["p1", "p2"],
    zoom: null,
  };
}

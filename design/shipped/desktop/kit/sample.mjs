// The sample server every scene starts from. Types are in packages/sdk/src/server/api.gen.ts. Scenes spread these
// and change what their state needs, so one story runs through every board.

const NOW = Date.parse("2026-01-01T12:00:00Z");
const MINUTE = 60_000;
/** A time some minutes before the clock every scene stops at. */
export const ago = (minutes) => new Date(NOW - minutes * MINUTE).toISOString();

export const NYTE = "/Users/sam/Developer/nyte";
export const SITE = "/Users/sam/Developer/bakery-site";

export const chat = (id, title, minutes, rest = {}) => ({
  id: `chat_${id}`,
  title,
  folder: NYTE,
  created_at: ago(minutes + 30),
  updated_at: ago(minutes),
  sequence: "1",
  status: "completed",
  waiting: 0,
  unread: false,
  ...rest,
});

export const CHATS = [
  chat("layout", "Move the sidebar to any edge", 2, { status: "running", started_at: ago(4) }),
  chat("retry", "Fix reconnect backoff", 14, { unread: true }),
  chat("release", "Review the release flow", 26, { status: "running", waiting: 1 }),
  chat("cold", "Benchmark cold start", 180),
  chat("tokens", "Port sidebar tokens", 300),
  chat("order", "Order form validation", 40, { folder: SITE }),
  chat("photos", "Compress the bread photos", 2880, { folder: SITE }),
];

const workspace = (id, path, name) => ({ id, path, name, pinned: false, exists: true, git: true, main: "main", trusted: true, chats: 5 });

export const WORKSPACES = [workspace("ws_nyte", NYTE, "nyte"), workspace("ws_site", SITE, "bakery-site")];

export const MODELS = {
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
      accounts: [{ id: "acct_1", label: "sam@example.com", method: "oauth", active: true }],
      models: [
        { id: "claude-opus-5-6", name: "Opus 5.6", context_window: 200_000, max_tokens: 16_384, images: true, thinking: ["off", "low", "medium", "high"], default_thinking: "high" },
        { id: "claude-sonnet-5-5", name: "Sonnet 5.5", context_window: 200_000, max_tokens: 16_384, images: true, thinking: ["off", "low", "medium", "high"], default_thinking: "medium" },
      ],
    },
  ],
};

export const turn = (id, minutes, text, reply, rest = {}) => ({
  id: `turn_${id}`,
  run: `run_${id}`,
  created_at: ago(minutes),
  sequence: "1",
  text,
  work: { steps: 2 },
  steps: [],
  answer: { id: `reply_${id}`, created_at: ago(minutes - 1), text: reply },
  ...rest,
});

export const transcript = (row, turns, rest = {}) => ({
  read_through: "1",
  chat: { id: row.id, title: row.title, folder: row.folder, held: false },
  turns,
  runs: turns.map((one) => ({ id: one.run, status: "completed", created_at: one.created_at, ended_at: ago(1) })),
  inbox: [],
  ...rest,
});

export const RETRY = transcript(CHATS[1], [
  turn(
    "retry",
    16,
    "Reconnects hammer the server after sleep. Add backoff.",
    "The socket now waits 250 ms, then doubles up to 30 s, with jitter. Waking the machine resets it.\n\n- `connect/backoff.ts` holds the timing.\n- Two tests cover the reset.",
  ),
]);

const pane = (id, content) => ({ kind: "pane", id, content });
export const chatPane = (id) => ({ kind: "chat", chat: id });
export const draftPane = { kind: "draft", draft: "draft_1" };

/** The window's desk with these panes side by side. A click that would change it is not answered, so say here what is open. */
export const desk = (...contents) => ({
  desks: [
    {
      id: "desk_main",
      label: "Main",
      revision: 1,
      benches: [],
      tabs: [
        {
          id: "tab_1",
          preview: false,
          layout: {
            root:
              contents.length === 1
                ? pane("pane_1", contents[0])
                : {
                    kind: "split",
                    id: "split_1",
                    direction: "row",
                    children: contents.map((content, index) => ({ node: pane(`pane_${String(index + 1)}`, content), size: 1 / contents.length })),
                  },
          },
        },
      ],
    },
  ],
});

export const server = {
  watch: {
    "chats.watch": { chats: CHATS, pinned: [], more: false },
    "workspaces.watch": { workspaces: WORKSPACES },
    "models.watch": MODELS,
    "settings.watch": { settings: [], sections: [] },
    "activity.watch": { records: [] },
    "terminals.watch": { terminals: [] },
    "catalog.watch": { skills: [], commands: [] },
    "turns.watch": RETRY,
    "desks.watch": desk(chatPane("chat_retry")),
  },
  call: { "commands.list": { commands: [] }, "secrets.list": { secrets: [] }, "chats.read": RETRY, "github.status": { gh: "missing" } },
};

export const bridge = {
  nyteShell: {
    platform: "darwin",
    getGeneralSettings: { openIn: "nyte", startWith: "nyte" },
    getDefaultApp: { kind: "other", name: "TextEdit" },
    getUpdates: { version: "0.4.4", channel: "stable", state: { kind: "idle" } },
    listFonts: { sans: ["Inter", "Helvetica Neue"], monospace: ["Menlo", "SF Mono"] },
    getZoom: 1,
    getAccentColor: null,
  },
};

/** The sample server with some answers changed. */
export const withServer = ({ watch = {}, call = {}, ...rest }) => ({
  ...rest,
  watch: { ...server.watch, ...watch },
  call: { ...server.call, ...call },
});

/** Every scene starts here: the usual server and Mac bridge. */
export const base = { server, bridge };

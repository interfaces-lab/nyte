// The one story every onboarding design tells: Sam's 54 chats with Claude Code and Codex, in five folders, over the
// thirty days before the clock each scene stops at.
const HOME = "/Users/sam/Developer";
export const NOW = Date.parse("2026-01-01T12:00:00Z");
const DAY = 86_400_000;
const c = "claude-code";
const x = "codex-cli";

/** Each chat's title, how many days ago it last spoke, and whose it was. */
const CHATS = {
  nyte: [
    ["Fix reconnect backoff", 0.1, c], ["Move the sidebar to any edge", 0.2, c], ["Review the release flow", 0.9, x], ["Benchmark cold start", 1.2, x], ["Port sidebar tokens", 2.1, c],
    ["Trim the update toast", 3.3, c], ["Diff view loses its place", 4.2, x], ["Search ranks old chats first", 5.1, c], ["Why does the build cache miss", 6.4, x], ["Name the socket states", 7.2, c],
    ["Drop the second font file", 8.3, c], ["Terminal paste is slow", 9.6, x], ["Split the store's writes", 10.2, x], ["Keyboard focus in split panes", 11.7, c], ["Read the crash from Tuesday", 13.1, c],
    ["Retry uploads after sleep", 15.4, x], ["Tests that wait on a clock", 17.3, x], ["Smaller app icon in the Dock", 19.8, c], ["Rename the workspace table", 22.5, x], ["Plan the iOS pairing screen", 25.2, c], ["Log what the server drops", 28.4, x],
  ],
  "bakery-site": [
    ["Order form validation", 0.4, c], ["Compress the bread photos", 2.6, c], ["Opening hours on holidays", 5.8, x], ["Map pin points at the river", 7.9, c], ["Gift cards in the checkout", 9.1, c],
    ["Menu prints on one page", 12.3, x], ["Slow first load on phones", 14.6, c], ["Allergen icons", 16.2, c], ["Newsletter form double sends", 18.7, x], ["Move the shop to a new domain", 21.1, c], ["Dark photos on the about page", 24.3, c], ["Sitemap for the old links", 27.6, x],
  ],
  "order-api": [
    ["Refunds round the wrong way", 1.7, x], ["Rate limit by shop", 4.9, x], ["Webhook signatures", 8.8, c], ["Index orders by day", 11.2, x], ["Idempotent payments", 13.9, x],
    ["Flaky test in the queue", 16.8, c], ["Export orders as CSV", 20.4, c], ["Time zones in reports", 23.7, x], ["Retire the v1 routes", 26.5, x],
  ],
  recipes: [["Scale a recipe by loaf", 3.8, c], ["Import from a photo", 6.9, c], ["Units that make sense", 10.8, c], ["Offline on the counter", 15.1, x], ["Timer that survives a lock", 18.2, c], ["Share a recipe as a link", 22.9, c], ["Tags or folders", 28.9, c]],
  dotfiles: [["Fish prompt shows the branch", 6.1, x], ["Sync settings between Macs", 12.8, c], ["Why is the shell slow", 17.9, x], ["Tidy the Brewfile", 23.2, c], ["Git aliases I use", 29.3, x]],
};

export const AGENTS = [{ id: c, name: "Claude Code" }, { id: x, name: "Codex" }];

export const FOLDERS = Object.entries(CHATS).map(([name, chats]) => ({
  name,
  path: `${HOME}/${name}`,
  chats: chats.map(([title, days, agent]) => ({ title, days, agent })),
}));

export const ALL = FOLDERS.flatMap((folder) => folder.chats.map((chat) => ({ ...chat, folder: folder.name })));

/** What the server's scan answers, with two that can't go on in Nyte. */
export const SESSIONS = [
  ...FOLDERS.flatMap((folder) =>
    folder.chats.map((chat, index) => ({ provider: chat.agent, id: `${folder.name}-${String(index)}`, folder: folder.path, title: chat.title, updated_at: NOW - chat.days * DAY, continuable: true })),
  ),
  { provider: c, id: "gone-1", folder: "/private/tmp/try", title: "Try a regex", updated_at: NOW - 9 * DAY, continuable: false },
  { provider: x, id: "gone-2", folder: `${HOME}/old-site`, title: "Old site", updated_at: NOW - 20 * DAY, continuable: false },
];

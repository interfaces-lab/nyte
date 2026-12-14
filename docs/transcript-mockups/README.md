# Transcript mockups

Interactive HTML mockups of the chat transcript's core flows, drawn three ways: **Legacy** (the app before the port to the new server, `8bfed515f1^:apps/app`), **Now** (`apps/desktop` today) and **Proposed** (the fix). They exist so we can agree on the fix before touching code.

Run `node docs/transcript-mockups/icons.mjs` once, then open `index.html` straight from disk (`open docs/transcript-mockups/index.html`). No server. The script writes the app's icon set to `assets/icons.generated.js`, which git ignores because it holds whichever set is installed.

- Left: scenarios, grouped by area. Right: the steps, what each one shows, the findings and the code behind them.
- Top bar: switch Legacy / Now / Proposed, or **Compare** to see them side by side. ← → step through, Play runs the steps, Reset Step drops anything you did by hand.
- The faux window is live: type in the composer and press Enter (it queues or steers while a turn runs, per scenario), open step groups, click cards and sidebar rows.
- Dashed red outlines mark a regression; dashed green outlines mark what the proposal changes. Hide Annotations turns them off.
- The URL hash (`#scenario/step/variant`) links to an exact frame.

## Where to start

The regressions that change what a user sees most, in the order I'd fix them. Full lists are in `notes/` (17 + 17 + 47, with overlaps); each item names the scenario that shows it.

1. **Steers wait out a waited subagent** (QS3, server). A waited `delegate`/`await` keeps its call open and `runs.go` lands nothing while a call is open; legacy ended the wait on owner input. Fix in `server/chats/delegate.go`, `subagents.go`, `runs.go`.
2. **Reports and late answers render as the owner's prompts** (SA4, SA5, QS4, T5). Sticky user bubbles ("Lands at the next response") instead of legacy's one-line `Done ⟨agent⟩ Title`, and no "Held until your next message". Needs the report's origin and end state from the server and the `SubagentReportLine` port.
3. **A landed steer opens a new turn section and remounts** (QS1, T1, T3). Turns key by prompt; legacy joined the running turn in place. The same identity break makes the streamed reply and live groups remount at turn end (flash, open group snaps shut).
4. **The tray's Steer does nothing while running, "Enter to steer" is false, and Stop leaves pending steers stuck** (QS6, QS9). `inbox.deliver` vs `inbox.edit{delivery:"steer"}`, hard-coded `steerQueued: false`, `chat.held` never read.
5. **Subagent cards don't follow the child** (SA1, SA7): static "Working", no model, title jumps, follow-up lines say "Subagent", `agent:` links are plain text (SA9).
6. **A subagent's question isn't answerable from the parent, and "Waiting for you" fires on a queued message** (SA3, SA7). `waiting` is a queue count, not "needs you"; `open-asks.ts` exists but isn't used.
7. **Transcript drift** (T1–T11): composer overlay and fade, sticky rules, clipped thoughts/answers (2 KB / 16 KB), Files Changed undercount past 10, compaction rewriting the previous turn, missing MCP/browser/secret cards, skeleton and restore.

Open decisions for you: the Paper chat-03 "Working ⟨headline⟩" wording (T3 recommends legacy's tally headline), the Agents tray's in-tray view vs a preview tab (SA8), and whether Stop should hold queued messages (Proposed keeps the new server's hold and shows it, QS9).

## Files

| File | Holds |
| --- | --- |
| `kit.css` | Tokens resolved from the shipped 0.3.3 build (light and dark), the window chrome, transcript and composer primitives |
| `kit.js` | The player, the window renderer, the shared row renderers and `Mock.helpers` |
| `transcript.js`, `subagents.js`, `queue-steer.js` | One area each: its row renderers and scenarios |
| `notes/*.md` | The research behind each area: legacy vs now, regressions with `file:line`, server data shapes |
| `icons.mjs`, `assets/` | Renders the installed icon set from `packages/ui/src/glyphs` into `assets/icons.generated.js`. Inter comes from `packages/ui/fonts` |

## Writing a scenario

```js
Mock.scenario({
  id: "queue-while-tool",          // unique, used in the URL
  area: "Queue and steer",         // groups the nav
  code: "Q3",                      // short label in the nav
  title: "Queue while a tool runs",
  blurb: "One or two sentences on what this flow is.",
  variants: ["legacy", "now", "proposed"], // drop one that doesn't apply
  labels: { now: "apps/desktop @ 8b9f1bd" }, // optional caption over each window
  initial: (variant, h) => h.baseState(),     // fresh state for a variant
  steps: [
    {
      title: "Tool starts",
      do(state, variant, h) { /* mutate state; branch on variant */ },
      notes: { all: "<p>…</p>", legacy: "<p>…</p>", now: "<p>…</p>", proposed: "<p>…</p>" },
    },
  ],
  findings: "<ol><li>…</li></ol>",   // HTML, shown under the steps
  refs: ["apps/desktop/src/renderer/composer/queued-tray.tsx:42"],
  actions: { name(state, arg, variant, h, el) {} }, // for data-action="name" data-arg="…"
  onSend(state, text, variant, h, { chatId, alt, empty }) {}, // Enter in the composer
  onEscape(state, variant, h, { chatId, text }) {},
});
```

State is plain data: `{ active, tabs: [{id}], bell, sidebar: [{id, title, meta, status, child, sub}], chats: { [id]: { title, parent?, running?, turns: [{ id, rows: [...] }], composer: { text, running, kind: "send"|"stop"|"steer", placeholder, model, meter, trays: [rows] } } } }`. A step's `do` runs on a fresh copy built from `initial`, so steps must be deterministic.

Rows are `{ type, id, ...fields }`, drawn by `Mock.rows[type](row, ctx)`. Any row can carry `flag: "bad" | "good"` and `annot: "text"`. Shared types in `kit.js`: `user`, `answer`, `thinking`, `tool`, `group`, `actions`, `files`, `marker`, `raw`, `queued`. An area file adds its own with `Mock.rows.myType = (row, ctx) => html`, using the classes in `kit.css` and `Mock.icon(name, size)` (names are the app's `IconName`s, see `packages/ui/src/icon-names.ts`). CSS an area needs goes in its own file through `Mock.style(\`...\`)`, prefixed with the area (`.sa-…`, `.qs-…`, `.tx-…`), using only the variables in `kit.css`. Built-in actions: `toggle` (flips `row.open`), `open-chat`, `stop`.

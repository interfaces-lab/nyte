# Nyte product description

A written description of the user experience of Nyte: what the user sees, what they can do, and exactly what happens when they do it.

## Purpose

Nyte is, from the user's point of view, a large state chart. The user moves through it with messages, Enter and its modifiers, Escape and Stop, answers to an agent's questions, clicks, drags, and keyboard shortcuts. The agent moves through it too: a run starts, streams, asks, retries, compacts, fails, and ends while the user is doing something else. Most of that behavior is defined implicitly, spread across the desktop renderer, the shared view logic in the SDK, the Go server that owns every chat and run, the agent harnesses, and their tests. There is no single place that says, in plain language, "when the user does X, this is what happens, and this is what happens if they do Y halfway through."

This project is that place. It describes the full experience a user has in the main window and the Settings window of the Nyte desktop app on macOS, connected to its own local server, in the default configuration: a new Nyte home folder, one model provider signed in, one git repository opened, and no setting, theme, skill, or MCP server added.

The documents are for people who need to understand or change the product: designers, engineers, writers, testers, and anyone evaluating whether a behavior is intentional. They are written from the outside in. They describe the experience, not the implementation.

### What this is not

- Not API documentation. The server describes its own API: `nyte api list` and `nyte api describe <method>`. User documentation is at `https://nyte.sh/docs`.
- Not organized by package. The renderer, the main process, the server, the SDK, and the agent harnesses are not described separately. A single behavior is described once, wherever the user encounters it.
- Not a control inventory. `design/coverage/` in the source repo already lists every surface, control, and shortcut. These documents say what happens over time and what happens when it is cut short.
- Not a technical design document. Where a technical detail is critical to understanding the experience, it appears in a block quote labeled `Technical note:` and nowhere else.

## Conventions

- Describe the experience, not the code. "Stopping before the agent has answered puts the message back in the composer" rather than "`runs.stop` returns `withdrawn` and the draft store merges it".
- Technical detail goes in block quotes, prefixed with `Technical note:`. Use it only when the mechanism changes what the user would expect.
- Use sentence case for headings.
- Name the vocabulary consistently. The [glossary](glossary.md) is the source of truth for terms like *chat*, *turn*, *run*, *steer*, *queue*, *held*, and *subagent*.
- Write shortcuts as macOS shows them (⌘Enter, ⇧⌘D).
- Every document ends with the Nyte commit it was written against and a list of open questions.
- When a behavior is surprising, say so and say why it is that way if the reason is known. Do not smooth it over.

## The work to be done

Each document describes one feature. Features are large things (what the composer does while a run is working) or small things (recalling an earlier prompt), but each is described in full, including its edge cases and its interactions with other features.

### Document template

Every feature document follows the same skeleton so that documents are comparable and nothing is skipped.

1. **Summary.** One paragraph describing the feature abstractly. For example: "Queued messages wait above the composer until the current run ends, and until then the user can edit, reorder, remove, or steer them."
2. **The simple case.** The common path in prose.
3. **The interaction, event by event.** The five phases of a turn: composing; sent and settled at once; the run begins; while the run works; the run ends. What starts it and what is captured, what happens if it ends at once, what is decided the moment the run begins, what updates live, and what is committed at the end. Include a small state diagram (Mermaid `stateDiagram-v2`) of the states the user passes through. A feature that is not a turn keeps the same five slots under its own names, as set in [scope decisions](#scope-decisions).
4. **Modifiers.** A table of the rows below, and what each one does when set before sending and when changed *during* the run:
   - ⌘Enter in place of Enter
   - The answerer: Chat, Nyte's harness, Claude Code, Codex, or an ACP agent
   - A model that can't be steered
   - The model's effort and modes
   - Attachments and references in the message
   - The workspace: Home, a folder, or a worktree
   - The kind of chat: top-level, subagent, side chat, or archived
5. **Cancel and interrupt.** The same checklist in every document:
   - Escape, or the Stop button, once and again while the run is still stopping
   - Another message sent during the run, steered or queued
   - The message being answered is edited
   - The user goes elsewhere: another chat, a closed pane, Customize, Settings
   - The agent asks: a question, a secret, or an approval
   - The chat is compacted, by the user or by the run
   - The provider fails: rate limit, quota, sign-in, overload, or a full context window
   - The network drops, or the Mac sleeps
   - The server goes away: restarted, updated, or crashed
   - The window goes away: reloaded, crashed, or closed with the app still open
   - Nyte quits, or restarts into an update
   - The chat is changed by something else: stopped, archived, or deleted from another client, or stopped with its parent
   - The folder is changed by something else: a file edited on disk, a branch switched, a worktree removed
   - The input changes: an input method still composing, a long paste, a dropped file still being read, or the iPhone or terminal client answering first
6. **Interactions with other systems.** In this order: drafts, history and branches, subagents and background jobs, workspace and git, unsaved files, permissions and folder trust, connection and other clients, notifications and unread state, panes and windows, settings, accessibility.
7. **Edge cases.** Anything a user could notice that is not covered above.
8. **Open questions and verification.** The Nyte commit the document was written against, and any behavior that could not be confirmed.

Item 5 matters most. Asking the same interrupt questions of every feature is how gaps and inconsistencies are found.

### Method

For each document:

1. Read the feature's surface in `design/coverage/`, then its component in `apps/desktop/src/renderer/`, the view logic it uses in `packages/sdk/src/view/`, and the server code that owns the state (`server/chats/` for chats and runs, `server/modules/` for the rest).
2. Read the matching tests in `apps/desktop/src/`, `server/`, and `packages/`. Files like `composer/key-bindings.test.ts`, `composer/queued-tray.test.tsx`, `composer/drafts.test.ts`, `chat/transcript-dom.test.tsx`, `shell/chat-panes-state.test.ts`, `server/chats/stop_test.go`, `server/app/restart_test.go`, and `server/app/sleep_test.go` are close to executable specifications of the edge cases.
3. Draft the document.
4. Leave anything ambiguous for the running app, built from the commit under test with a separate home folder: `NYTE_HOME=~/.nyte-spec pnpm dev:desktop`. That separates chats, providers, and settings the server keeps. Drafts, theme, and window layout are kept by the app, and the dev command can't move them. To check a first run, start a packaged build with `NYTE_HOME` set and `--user-data-dir` pointing at a new folder. Tests settle "what happens"; the running product settles how it feels, what is visible while the interaction is in progress, and what the timing is like.
5. Record the commit it was written against.

### Verification

Drafting reads the code; verification watches the product. The `verification/` directory holds one checklist per cluster of documents, each item a single observable claim with setup, steps, expected result, a priority, and what it needs (a provider, a second client, no network, a sleeping Mac). A tester runs them in the desktop app, records `pass`, `fail`, or `blocked` in the Result column, and files every failure in `bug-triage.md` with the item's ID. A document moves from `drafted` to `verified` in the coverage table only when every P1 and P2 item for it has passed or been filed.

What a model replies is not deterministic. Items check structure, state, and timing, never the reply's wording.

`bug-triage.md` is the other half: every behavior the documents flagged as a likely defect, deduplicated, with reproduction steps, the reason in the code, a severity, and the decision the product team needs to make. Entries confirmed in the running app carry a Status line.

### Order of work

1. **Pilot: queued messages.** Small and self-contained, with a clear start, middle, and end, and most of the interrupt list applies to it. Used to settle the template, tone, and depth.
2. **Foundations: chats, turns, and runs first, then delivery and stopping.** Everything else refers to them.
3. **The turn: the composer and the working run together.** The bulk of the experience and the hardest part. Written third so the template is already proven.
4. **Everything else.** Once the template and two exemplars exist, the remaining documents can be drafted in parallel, followed by a consistency pass and a verification pass across the whole set.

Progress is tracked in the [coverage table](#coverage) below.

### Scope decisions

- **The terminal client, the `nyte` CLI, and the iPhone app.** Excluded. Each is a surface of its own and would need its own set. They appear here only as another client that changes a chat the user has open.
- **The Nyte Code window.** Excluded. It is an editor with its own input model, commands, debugger, and test runner, and the sibling set `nyte-code` describes it. The Editor tab in the workbench is included. A chat docked in Nyte Code behaves as described here; the dock around it belongs to `nyte-code`.
- **Linux, and the app in a web browser.** Excluded. Shortcuts, menus, windows, and quitting are described as they are on macOS.
- **What agents write.** Excluded. A document covers how a reply or a tool call is shown, not whether it is good.
- **Differences between answerers.** Described inside each document, as a Modifiers row. A separate document per agent would drift.
- **Server restarts, quitting, and sleep.** Described once under `cross-cutting/`. Each feature document says only what the user sees of them in that feature, and links there.
- **Interaction shape.** The unit of interaction is a turn and its phases are composing, sent and settled at once, the run begins, while the run works, and the run ends. For a feature that is not a turn, the phases are opening, leaving it unchanged, the first change, while changing, and finishing. For a drag they are press, release without dragging, begin dragging, while dragging, and drop. The interrupt list and the order of cross-cutting concerns are fixed as written in the document template above.
- **Numbered rules.** These are prose documents, not numbered specifications. Stable heading anchors are enough for cross-references.

## Structure

```
README.md                        this file
goal.md                          the standing instructions for whoever drafts
AGENTS.md, CLAUDE.md             entry points for agents: read README.md, then goal.md
glossary.md                      shared vocabulary
method/                          the method and its templates, read-only
bug-triage.md                    suspected defects collected from every document, with repro steps and decisions needed

verification/
  README.md                      how to run a hand-verification pass and record results
  turn.md                        checklists for foundations/ and turn/
  transcript.md                  checklists for transcript/
  chats.md                       checklists for chats/
  workbench.md                   checklists for workbench/
  settings.md                    checklists for settings/
  cross-cutting.md               checklists for cross-cutting/

foundations/
  chats-turns-and-runs.md        what a chat, turn, run, and branch are, and every state a run can show
  delivery-and-stopping.md       steer, queue, and held; what Stop and Escape do at each stage
  agents-and-models.md           who answers a chat, and what differs between them
  workspaces.md                  Home, folders, projects, and worktrees
  windows-and-panes.md           the windows, what each remembers, and which pane has focus
  server-and-clients.md          what the local server owns, and what a client keeps for itself

turn/
  composer.md                    writing a message: keys, size, focus, and typing from anywhere
  drafts.md                      what is kept, for which chat, and across a relaunch
  attachments-and-references.md  images, files, long pastes, and excerpts
  suggestions-and-commands.md    the / and @ menus, and commands that settle at once
  model-picker.md                model, effort, and modes, and changing them mid-chat
  sending.md                     from Enter to the first sign of work
  working-run.md                 streaming, thinking, tool calls, and the live row
  steering.md                    a message sent into the running turn
  queued-messages.md             pilot: messages that wait for the run to end
  stopping.md                    Stop, a message given back, and a run that won't stop
  questions.md                   the question card, one question or several
  secrets.md                     the secret card, and how long a secret is kept
  approvals.md                   permission and sign-in requests
  failures-and-retries.md        the retry countdown, each failure notice, and its way out
  compaction.md                  summarizing a chat, on request or in the middle of a run
  prompt-recall.md               going back through earlier prompts

transcript/
  replies.md                     finished replies, their actions, and reading long ones whole
  steps-and-tool-calls.md        step groups, tool lines, and tool cards
  files-changed.md               the change card at the end of a run
  canvases.md                    charts, tables, and views drawn in a reply
  editing-a-message.md           editing an earlier message, and moving between branches
  scrolling-and-unread.md        following a reply, jumping down, and the New divider

chats/
  new-chat.md                    choosing who answers and where, and the first send
  sidebar.md                     projects, status view, filters, and row marks
  organizing-chats.md            rename, pin, settle, archive, and delete
  search.md                      the search palette
  panes.md                       splitting, dragging, resizing, and closing chat panes
  forking.md                     copying a chat into a new one
  side-chats.md                  asking on the side while a chat works
  subagents.md                   subagent chats, their reports, and the Agents tray
  background-jobs.md             commands that outlive a reply, and the Terminals tray

workbench/
  panel-and-tabs.md              the rail, the panel, and its tabs
  editor.md                      the file tree, editing, saving, splits, and editor settings
  changes.md                     diffs by scope, comments, and reverting
  commit-and-pull-request.md     committing, pushing, pull requests, and checks
  browser.md                     pages, tabs, and downloads
  agents-in-the-browser.md       a page an agent drives, and taking it back
  design-mode.md                 picking an element or region for the composer
  terminal.md                    shells, and terminals sized by another client
  canvas-tab.md                  a canvas pinned beside the chat

settings/
  settings-window.md             the window, its pages, and when a change takes effect
  providers-and-models.md        signing in, API keys, accounts, and choosing models
  server-and-remote-access.md    starting, stopping, pairing, and Tailscale
  general.md                     updates, the update channel, and app behavior
  appearance.md                  color scheme, themes, and fonts
  notifications.md               which events alert, and the Dock badge
  usage.md                       spend, tokens, and plan limits
  mcp-servers.md                 adding, signing in to, and removing an MCP server
  skills.md                      listing, creating, and removing skills

cross-cutting/
  quitting-and-restarting.md     quitting, updating, and restarting the server while runs work
  sleep-and-lost-network.md      what pauses, what resumes, and what fails
  connection-loss.md             the banner, what still works, and unsent messages
  more-than-one-client.md        the same chat open in a second window, terminal, or iPhone
  alerts-and-attention.md        notifications, badges, and marks for a chat that needs the user
  unsaved-files.md               unsaved text across tabs, windows, and agent edits
  folder-trust.md                what an untrusted folder can't do until the user trusts it
  keyboard-and-focus.md          where a key goes, and what Escape closes first
  accessibility.md               screen readers, reduced motion, and use without a pointer
```

## Coverage

Status is one of `not started`, `drafted`, or `verified`.

| Document | Status |
| --- | --- |
| glossary.md | drafted |
| bug-triage.md | not started |
| verification/ (6 checklists) | not started |
| foundations/chats-turns-and-runs.md | not started |
| foundations/delivery-and-stopping.md | not started |
| foundations/agents-and-models.md | not started |
| foundations/workspaces.md | not started |
| foundations/windows-and-panes.md | not started |
| foundations/server-and-clients.md | not started |
| turn/composer.md | not started |
| turn/drafts.md | not started |
| turn/attachments-and-references.md | not started |
| turn/suggestions-and-commands.md | not started |
| turn/model-picker.md | not started |
| turn/sending.md | not started |
| turn/working-run.md | not started |
| turn/steering.md | not started |
| turn/queued-messages.md | not started |
| turn/stopping.md | not started |
| turn/questions.md | not started |
| turn/secrets.md | not started |
| turn/approvals.md | not started |
| turn/failures-and-retries.md | not started |
| turn/compaction.md | not started |
| turn/prompt-recall.md | not started |
| transcript/replies.md | not started |
| transcript/steps-and-tool-calls.md | not started |
| transcript/files-changed.md | not started |
| transcript/canvases.md | not started |
| transcript/editing-a-message.md | not started |
| transcript/scrolling-and-unread.md | not started |
| chats/new-chat.md | not started |
| chats/sidebar.md | not started |
| chats/organizing-chats.md | not started |
| chats/search.md | not started |
| chats/panes.md | not started |
| chats/forking.md | not started |
| chats/side-chats.md | not started |
| chats/subagents.md | not started |
| chats/background-jobs.md | not started |
| workbench/panel-and-tabs.md | not started |
| workbench/editor.md | not started |
| workbench/changes.md | not started |
| workbench/commit-and-pull-request.md | not started |
| workbench/browser.md | not started |
| workbench/agents-in-the-browser.md | not started |
| workbench/design-mode.md | not started |
| workbench/terminal.md | not started |
| workbench/canvas-tab.md | not started |
| settings/settings-window.md | not started |
| settings/providers-and-models.md | not started |
| settings/server-and-remote-access.md | not started |
| settings/general.md | not started |
| settings/appearance.md | not started |
| settings/notifications.md | not started |
| settings/usage.md | not started |
| settings/mcp-servers.md | not started |
| settings/skills.md | not started |
| cross-cutting/quitting-and-restarting.md | not started |
| cross-cutting/sleep-and-lost-network.md | not started |
| cross-cutting/connection-loss.md | not started |
| cross-cutting/more-than-one-client.md | not started |
| cross-cutting/alerts-and-attention.md | not started |
| cross-cutting/unsaved-files.md | not started |
| cross-cutting/folder-trust.md | not started |
| cross-cutting/keyboard-and-focus.md | not started |
| cross-cutting/accessibility.md | not started |

## Reference

The source of truth is the Nyte source code in your environment. It is read-only. These documents do not say where it is or which version it is: find it, and note its commit before you start. The relevant locations are:

- `apps/desktop/src/renderer/app.tsx`, `apps/desktop/src/renderer/shell/`, and `apps/desktop/src/renderer/settings/`: the main window and the Settings window, the surface this project describes
- `design/coverage/desktop-*.md`: every desktop surface, state, control, and shortcut, with source lines
- `server/chats/`: where chats, runs, the inbox, stopping, and subagents live
- `packages/sdk/src/view/`: the view logic shared by clients, such as run status, queued edits, questions, and failure notices
- `packages/sdk/src/connect/`: connecting, reconnecting, and messages not yet sent
- `server/store/`: the domain objects as they are saved
- `packages/agent/src/`: Nyte's harness and the Claude Code, Codex, and ACP adapters
- `apps/desktop/src/renderer/composer/`, `chat/`, `sidebar/`, `workbench/`, `browser/`, and `terminal/`: the UI
- `apps/desktop/src/main/`: windows, menus, quitting, updates, notifications, and the server process
- `apps/desktop/src/**/*.test.ts*`, `server/chats/*_test.go`, `server/app/*_test.go`, and `packages/agent/test/`: behavioral tests
- `server/app/`, `server/modules/`, and `server/workspace/`: pausing and resuming runs, settings, models, terminals, ports, Tailscale, and watching files
- `CHANGELOG.md`: behavior changes by release, often with the reason

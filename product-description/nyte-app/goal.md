# Goal: complete the Nyte product description

You are working in the `nyte-app` folder, and paths to documents are relative to it. Read `README.md` and `glossary.md` first. The README defines the purpose, the document template, the method, the structure, and the coverage table. Then read `foundations/chats-turns-and-runs.md`, `foundations/delivery-and-stopping.md`, and `turn/queued-messages.md` if they exist. Those three are the exemplars: match their depth, tone, and structure exactly. If they do not exist, writing them is your first work, in the order below.

Your job is to write every document in the README's structure until the coverage table has no `not started` rows, then run a consistency pass, write the verification checklists, and collect the bug triage.

The method is in `method/`. `SKILL.md` is the whole of it, `document-template.md` is the skeleton of a feature document, `glossary-guide.md` covers the glossary, and `verification-template.md` and `bug-triage-template.md` cover the last two phases. Where the method and this folder's README disagree, the README wins. The method speaks of a repo of its own; this folder stands in for it, also when it sits inside the Nyte source.

## Source of truth

The source of truth is the Nyte source code in your environment. Find the folder that holds `apps/desktop`, `server`, and `packages/sdk`; every path below is relative to it. Note its commit with `git rev-parse --short HEAD` before your first commit, write it under "Things already established", and use that one commit for the whole set, also after your own commits move HEAD. If it has no git history, use the version in `apps/desktop/package.json` in place of the commit. If you can't find the source, stop and say so. Do not write from memory.

Describe the experience in the main window (`apps/desktop/src/renderer/app.tsx`) and the Settings window (`apps/desktop/src/renderer/settings/`), on macOS, in the default configuration the README names. The Nyte Code window, the terminal client, the `nyte` CLI, and the iPhone app are out of scope.

For each document, read in this order before writing:

1. The feature's surfaces in `design/coverage/desktop-shell.md`, `desktop-chat.md`, `desktop-workbench.md`, or `desktop-settings.md`. They name each state, control, and shortcut, and the source line that draws it. They are an index, not evidence: confirm in the source what a document says.
2. The component in `apps/desktop/src/renderer/`, and the view logic it calls in `packages/sdk/src/view/`.
3. The server code that owns the state: `server/chats/` for chats, runs, the inbox, and subagents, `server/app/` for pausing, resuming, and sleep, `server/workspace/` for files and git, and `server/modules/` for the rest. The descriptions passed to `api.Define` and `api.Stream` state the server's contract in prose and are the quickest way in.
4. The agent adapters in `packages/agent/src/` where what the user sees depends on who answers.
5. The tests beside each of these, and `packages/agent/test/`. Test names here are full sentences: list them before opening a file.
6. Defaults and thresholds, in the file that uses them. `packages/sdk/src/view/session-settings.ts`, `composer-paste.ts`, `context-usage.ts`, and `packages/sdk/src/connect/connection.ts` hold several.
7. `CHANGELOG.md`, for why a behavior is as it is. The documentation in `apps/web/content/docs/` is what users are told and can be out of date.

Do not describe code. Describe what the user sees and does. Technical detail goes only in `> Technical note:` block quotes, and only when the mechanism changes what the user would expect.

## Writing rules

- Follow the eight-section template in the README for every feature document. Foundations, settings, and cross-cutting documents may drop sections that do not apply (a settings page has no working run) but must still cover cancel and interrupt behavior wherever an interaction exists.
- Modifiers and interrupts go in tables, split by phase ("before the run begins" and "while the run works", or the feature's own names for them) as in `turn/queued-messages.md`. The rows and the order of cross-cutting concerns are fixed in the README. Do not add, drop, or reorder them in a single document. Fill every cell, with "No effect." where that is the answer.
- Use the glossary's words. If you need a term the glossary lacks, add it to `glossary.md` in the right section with a one-paragraph definition, then use it.
- Quote text the user sees exactly as the app shows it.
- Sentence case for all headings. Direct, concrete, matter-of-fact language. No hedging, no marketing, no metaphors, no em dashes, no exclamation marks.
- State surprising behavior plainly and say why if the reason is in the code, a comment, or the changelog. If it looks like a bug, say so in "Open questions" rather than smoothing it over.
- Cross-reference other documents with relative links rather than repeating their content. `foundations/delivery-and-stopping.md` owns steer, queue, held, and what Stop and Escape do. Do not restate them; link.
- Name a document of the sibling set as plain text, such as `nyte-code: chat/chat-dock.md`, not as a link. The two sets can be moved apart.
- Every document ends with "## Open questions and verification", listing what was read from code but not confirmed by hand, followed by `Verified against Nyte commit \`{sha}\``, with the commit you noted.
- One Mermaid `stateDiagram-v2` for each interaction, limited to the states the user passes through.

## Things already established

Read from the source before this set was handed over, and your source may be a different version. Check each one in your source before you rely on it, and correct it here if it is wrong. Add to this list as each foundation is written.

Sending and queueing

- Enter during a run steers. If the chat's model can't be steered, Enter queues. ⌘Enter does the other one. ⇧Enter starts a new line.
- A steer joins the run at its next step. A queued message waits for the run to end.
- Enter on an empty composer steers the next queued message, when one can be steered.
- A chat can hold more waiting messages than the tray lists; the tray says how many it left out.
- A paste longer than 2,000 characters or 8 lines folds into a chip. Pasting the same text again right after opens it out.

Stopping

- Escape closes the innermost thing first: an open menu, then a message being edited, then a question. Only then does it stop the run.
- Stopping a run that has answered nothing takes it back. The message leaves the chat and returns to the composer, with any steers sent to join it.
- Stopping a run that has answered keeps what was shown. The user's steers start the next run at once. Whatever else waits is held.
- Held messages go when the user sends another message, chooses Send Now, or edits a message.
- A run that has not confirmed the stop after 10 seconds becomes unresponsive, and Stop then forces it.
- A stop also ends the subagents the run waits on. Subagents in the background go on and report when they end.

Changing a chat

- Editing a message stops a live run, takes nothing back, and keeps the old branch. Waiting messages are delivered after the new run.
- Compacting on request needs a chat with no run going.
- An archived chat goes on working. It comes back by itself when its run fails or when it asks the user something.
- Settling is refused while a run is going. A settled chat stays settled until its next run.
- A side chat can read and search, and can't change files, run commands, ask the user, or start agents.

Agents

- Claude Code and Codex run with full access and ask for no approvals. The approval card is for agents that ask, and for sign-ins.
- An untrusted folder withholds its skills and what its `.nyte/code.json` declares. It does not withhold `AGENTS.md`, and it does not limit what an agent can do.

The server and the app

- Quitting Nyte stops its server. It asks first only when a file has unsaved text. Restarting into an update leaves the server running.
- When the server stops, a run resumes on the next one under the same ID. An open tool call gets up to 10 seconds to end. A Claude Code, Codex, or ACP run is cut off where it is, then resumes.
- The connection banner appears after 1 second away.
- The composer takes text while the server is away, and says why it can't send.

Defaults

- The sidebar groups by project and sorts by when a chat was created.
- A window takes at most 6 chat panes, each at least 320 by 200 px.
- The context meter turns to its warning color at 80%.
- Notifications are on for a chat that needs the user or fails, and off for one that finishes. They show only while no Nyte window is focused.

## Order of work

1. `turn/queued-messages.md`, the pilot. Work on it until it is right; every later document copies it.
2. `foundations/`, in the order of the README's structure. `chats-turns-and-runs.md` and `delivery-and-stopping.md` come first.
3. `turn/`, the rest of it. This is the hardest part and the bulk of the experience. Read all of `renderer/composer/`, `renderer/chat/`, `renderer/screens/chat-screen.tsx`, and `server/chats/` before starting any of these documents, because the states hand off to each other. Ownership: `composer.md` owns the draft up to Enter, `sending.md` owns Enter to the first sign of work, `working-run.md` owns everything until the run ends, and `stopping.md` owns the end when the user causes it. `failures-and-retries.md` owns every other bad end.
4. `transcript/`, `chats/`, `workbench/`, `settings/`, then `cross-cutting/`. These can be drafted in parallel with subagents once steps 1 to 3 exist. Give each subagent this file, the README, the glossary, the three exemplars, and the document to write. Review every result against the glossary and the established facts before accepting it.
5. Consistency pass: the same term for the same thing everywhere, no two documents describing a behavior differently, every document with its footer, every term defined. Run `python3 method/check-links.py .` until it reports nothing broken.
6. `verification/`: the protocol and the six checklists. Write the items; leave every Result as `—`. You are not running them.
7. `bug-triage.md`: every suspected defect from every document, merged by cause, each with its file and lines. "Not reachable" and "Open questions" at the end of each `design/coverage/` file are leads.
8. Update the coverage table as you go: `drafted` when written, never `verified`.

## Working rules

- Commit after each document or coherent group, with a message of the form `docs: add {path}` or `docs: revise {path}`. No AI attribution or co-author lines. Do not push or add a remote.
- Write only in this folder, and leave `method/` as it is. Do not modify the Nyte source. Stage only files in this folder.
- You are in an isolated VM and may build and run Nyte, including its server, the desktop app, and its tests, to settle what the code and tests leave open. Say in "Open questions" what you confirmed by running it and on which system. These documents describe macOS: on another system, what you see of shortcuts, menus, windows, and quitting does not settle how they are on macOS. What you can't run or see stays an open question.
- Do not file issues. The triage file is the end of your work.
- Do not add files outside the README's structure without updating the structure and coverage table to match.
- When code and tests do not settle a behavior, write what you could determine, put the rest in "Open questions", and move on. Do not guess and do not block.
- The pilot should be 150 to 200 lines, and the hardest documents 250 to 300. Completeness matters more than length. Every state, modifier, and interrupt row is accounted for.
- If the README's structure is wrong for something you discover, change it, update the coverage table, and say why in the commit message.

You are done when the coverage table has no `not started` rows, the consistency pass is complete, the checklists and the triage are written, and everything is committed. Report what you could not determine, the triage entries rated high, and any established fact you corrected.

# Goal: complete the Nyte Code product description

You are working in the `nyte-code` folder, and paths to documents are relative to it. Read `README.md` and `glossary.md` first. The README defines the purpose, the document template, the method, the structure, and the coverage table. Then read `foundations/text-and-saving.md`, `foundations/keys-and-focus.md`, and `files/name-bar.md` if they exist. Those three are the exemplars: match their depth, tone, and structure exactly. If they do not exist, writing them is your first work, in the order below.

Your job is to write every document in the README's structure until the coverage table has no `not started` rows, then run a consistency pass, write the verification checklists, and collect the bug triage.

The method is in `method/`. `SKILL.md` is the whole of it, `document-template.md` is the skeleton of a feature document, `glossary-guide.md` covers the glossary, and `verification-template.md` and `bug-triage-template.md` cover the last two phases. Where the method and this folder's README disagree, the README wins. The method speaks of a repo of its own; this folder stands in for it, also when it sits inside the Nyte source.

## Source of truth

The source of truth is the Nyte source code in your environment. Find the folder that holds `apps/desktop`, `server`, and `packages/sdk`; every path below is relative to it. Note its commit with `git rev-parse --short HEAD` before your first commit, write it under "Things already established", and use that one commit for the whole set, also after your own commits move HEAD. If it has no git history, use the version in `apps/desktop/package.json` in place of the commit. If you can't find the source, stop and say so. Do not write from memory.

Describe the experience in the Nyte Code window (`apps/desktop/src/renderer/code/app.tsx`), on macOS, in the default configuration the README names. The main window, its Editor tab, Settings, chats, and the `nyte` commands are out of scope.

For each document, read in this order before writing:

1. The feature's surfaces in `design/coverage/desktop-workbench.md`, from "Nyte Code window" on, plus "Code intelligence" to "Caret message", which are shared with the main window's Editor tab and say where the two differ. They are an index, not evidence: confirm in the source what a document says. Tests and the debugger are not in it.
2. The component in `apps/desktop/src/renderer/code/`, then the shared code it calls: `renderer/editing/` for text, `renderer/language/` for language features, `renderer/layout/` for panes and drags, `renderer/terminal/` for terminals.
3. `apps/desktop/src/main/code-windows.ts` and `code-menu.ts` for windows, tabs dragged between them, and the menu bar.
4. The server code that owns the state: `server/workspace/` for files, text, search, and git, and `server/modules/` for `language`, `code`, `review`, `tests`, `debug`, and `terminals`. The descriptions passed to `api.Define` and `api.Stream` state the server's contract in prose and are the quickest way in.
5. The tests beside each of these. Test names here are full sentences: list them before opening a file. For tests and the debugger, `tests-recorded.json` and `debug-recorded.json` hold real answers from the engines, and `tests.browser-test.tsx` and `debug.browser-test.tsx` walk the whole feature.
6. Defaults and thresholds, as constants at the top of the file that uses them, and `renderer/lib/editor-settings.ts` and `confirmations.ts`.
7. `CHANGELOG.md`, for why a behavior is as it is. `apps/web/content/docs/desktop/editor.mdx` is what users are told, for this window and the main window's Editor tab together, and it can be out of date.

Do not describe code. Describe what the user sees and does. Technical detail goes only in `> Technical note:` block quotes, and only when the mechanism changes what the user would expect.

## Writing rules

- Follow the eight-section template in the README for every feature document. Foundations and cross-cutting documents may drop sections that do not apply but must still cover cancel and interrupt behavior wherever an interaction exists.
- Pick one shape of action from the README's table (editing a file, a lookup or refactor, a drag, or a program) and use its phase names.
- Modifiers and interrupts go in tables, split by phase as in `files/name-bar.md`. The rows and the order of cross-cutting concerns are fixed in the README. Do not add, drop, or reorder them in a single document. Fill every cell, with "No effect." where that is the answer.
- Use the glossary's words. If you need a term the glossary lacks, add it to `glossary.md` in the right section with a one-paragraph definition, then use it.
- Quote text the user sees exactly as the app shows it.
- Sentence case for all headings. Direct, concrete, matter-of-fact language. No hedging, no marketing, no metaphors, no em dashes, no exclamation marks.
- State surprising behavior plainly and say why if the reason is in the code, a comment, or the changelog. If it looks like a bug, say so in "Open questions" rather than smoothing it over.
- Say when an answer is not whole. Much of this window reports partial results and what it did not check, and a document that leaves that out is wrong.
- Cross-reference other documents with relative links rather than repeating their content. `foundations/text-and-saving.md` owns unsaved, conflict, and deleted. `foundations/keys-and-focus.md` owns where a key goes and the order Escape works in. Do not restate them; link.
- Name a document of the sibling set as plain text, such as `nyte-app: turn/composer.md`, not as a link. The two sets can be moved apart.
- Every document ends with "## Open questions and verification", listing what was read from code but not confirmed by hand, followed by `Verified against Nyte commit \`{sha}\``, with the commit you noted.
- One Mermaid `stateDiagram-v2` for each interaction, limited to the states the user passes through.

## Things already established

Read from the source before this set was handed over, and your source may be a different version. Check each one in your source before you rely on it, and correct it here if it is wrong. Add to this list as each foundation is written.

Text and saving

- A file's text is held by the server and shared by every pane, Nyte Code window, main-window Editor tab, and language server that has it open. Unsaved text is part of what is shared.
- Closing a tab asks nothing, also with unsaved text. The text stays with the server and is there when the file is opened again.
- Unsaved text is only in the server's memory. An open window sends its text to a server that restarted. Quitting Nyte stops the server and asks first when a file has unsaved text.
- When the file changes on disk under unsaved text, a banner offers "Keep Mine", "Merge", and "Take the File's". Merge leaves conflict markers where both changed the same lines.
- A binary file, or one over the size limit, does not open.

Tabs, panes, and windows

- A pane has at most one preview tab, in italics. The next previewed file replaces it. A double-click or an edit makes it permanent.
- A window takes at most 6 panes. Terminals open in a pane of their own along the bottom.
- A drag begins after 4 px. A file or diff tab dropped outside the window opens in a new or another Nyte Code window; a terminal tab can't leave.
- The sidebar is 250 to 420 px wide. The chat dock is at least 320 px, 448 px at first, and leaves the editor 360 px.
- A reload keeps the window's folder, front tab, and terminals. Closing the window stops its terminals. Hiding the terminals does not.

Keys

- In the editor, Escape closes the completion list, then an open popup, then parameter hints, then ends a snippet. A maximized pane is restored by an Escape nothing else used.
- F5, F9, F10, and F11 go to the debugger unless a terminal has the focus and takes them.
- F7 and ⇧F7 step through edits to review, across files.

Agents' edits

- An edit to review is the difference between the text the user last accepted and the file now. Keep accepts it. Undo takes it out and saves the file. Undoing all of a file an agent created deletes the file.
- Undo refuses an edit the file no longer holds.
- Keep All Edits asks nothing.

Language features

- A lookup says what it is doing at the caret after 300 ms. A hover opens after 400 ms, or 280 ms over a problem.
- References lists the uses the language server knows at once, then adds the ones the code engine finds that it missed. Closing the list cancels that search.
- A complete rename is applied at once. A partial one is applied only after the user has seen what it can't reach and says so.
- A rename changes the text of open files and leaves it unsaved. It writes files that are not open.
- The Problems panel covers open files only.

Files and search

- Moving or renaming a file updates its imports where a language server can. Such a move is refused while the file has unsaved text. If only the references fail, the move stands with a warning. A folder, or a file no server serves, is moved as it is, and nothing that refers to it is updated.
- Deleting moves to the Trash and asks first, until "Don't ask again".
- Search starts 120 ms after typing stops and ends at 400 results.

Tests and the debugger

- Nothing runs until the user asks. A run saves its file first. A run asked for while another goes stops that one.
- Results are marked out of date once the file's text is not the text that ran.
- Closing or reloading the window ends the program it started. A window that crashed leaves it for 2 minutes at most.
- Breakpoints are kept per folder, at most 500, and move with edits.

Defaults

- Line numbers, word wrap, and the outline are on. Git blame is off. Deleting a file asks.

## Leads to follow

- `editor.mdx` describes Auto Save and Format on Save under File options. Neither is found in the renderer by those names. Say which window has them, if any, and record the difference.
- `design/coverage/desktop-workbench.md` says a failed copy in a terminal is silent here, and shows a message in the main window.
- Peek definition and Trigger completions exist in shared code, but nothing in this window asks for them, per "Not reachable" in the same file.
- "Not reachable" and "Open questions" at the end of that file hold more.

## Order of work

1. `files/name-bar.md`, the pilot. Work on it until it is right; every later document copies it.
2. `foundations/`, in the order of the README's structure.
3. `editing/` and `review/`, together. This is the hardest part and the bulk of the experience. Read all of `renderer/editing/`, `code/document*.ts*`, `code/review-*.ts*`, `server/workspace/documents.go`, and `server/modules/review/` before starting any of these documents, because the user, an agent, another window, and the disk all change one text. Ownership: `typing-and-carets.md` owns what a keystroke does, `saving-and-conflicts.md` owns the user's text against the disk, `shared-text.md` owns the user's text against another editor, `undo-and-redo.md` owns what one undo takes back, and `review/` owns an agent's edit from landing to kept or undone.
4. `files/`, `language/`, `tests/`, `debugger/`, `terminal/`, `git/`, `chat/`, `window/`, then `cross-cutting/`. These can be drafted in parallel with subagents once steps 1 to 3 exist. Keep the documents of one folder with one subagent. Give each this file, the README, the glossary, the three exemplars, and the documents to write. Review every result against the glossary and the established facts before accepting it.
5. Consistency pass: the same term for the same thing everywhere, no two documents describing a behavior differently, every document with its footer, every term defined. Run `python3 method/check-links.py .` until it reports nothing broken.
6. `verification/`: the protocol and the six checklists. Write the items; leave every Result as `—`. You are not running them.
7. `bug-triage.md`: every suspected defect from every document, merged by cause, each with its file and lines.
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

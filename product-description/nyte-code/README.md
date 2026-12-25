# Nyte Code product description

A written description of the user experience of Nyte Code, the code window of the Nyte desktop app: what the user sees, what they can do, and exactly what happens when they do it.

## Purpose

Nyte Code is, from the user's point of view, a large state chart. The user moves through it with typing, clicks, drags, held keys, keyboard shortcuts, and commands from a menu. Three other things move through it at the same time: agents that edit the same files, language servers that start, load, and fail, and programs the user started, such as a test run, a debugger, or a shell. Most of that behavior is defined implicitly, spread across the window's renderer, the shared editing and language code, the Go server that holds every open file's text, and their tests. There is no single place that says, in plain language, "when the user does X, this is what happens, and this is what happens if they do Y halfway through."

This project is that place. It describes the full experience a user has in a Nyte Code window on macOS, connected to its own local server, in the default configuration: a new Nyte home folder, one git repository opened and trusted, the language servers for its languages installed, one model provider signed in, and no setting or theme changed.

The documents are for people who need to understand or change the product: designers, engineers, writers, testers, and anyone evaluating whether a behavior is intentional. They are written from the outside in. They describe the experience, not the implementation.

### What this is not

- Not API documentation. The server describes its own API: `nyte api list` and `nyte api describe <method>`. User documentation is at `https://nyte.sh/docs`.
- Not organized by package. The renderer, the main process, the server's code engine, and its language, test, and debug modules are not described separately. A single behavior is described once, wherever the user encounters it.
- Not a control inventory. `design/coverage/desktop-workbench.md` in the source repo lists most of the window's surfaces, controls, and shortcuts. These documents say what happens over time and what happens when it is cut short.
- Not a description of any language server. What a server answers is its own business. What the window does with an answer that is late, partial, empty, or an error is described here.
- Not a technical design document. Where a technical detail is critical to understanding the experience, it appears in a block quote labeled `Technical note:` and nowhere else.

## Conventions

- Describe the experience, not the code. "Closing a tab with unsaved changes asks nothing, and the text is still there when the file is opened again" rather than "`documents.open` ends and the server keeps the document dirty".
- Technical detail goes in block quotes, prefixed with `Technical note:`. Use it only when the mechanism changes what the user would expect.
- Use sentence case for headings.
- Name the vocabulary consistently. The [glossary](glossary.md) is the source of truth for terms like *unsaved*, *conflict*, *preview tab*, *pane*, *edit to review*, *partial*, and *stop*.
- Write shortcuts as macOS shows them (⌘P, ⇧F12).
- Every document ends with the Nyte commit it was written against and a list of open questions.
- When a behavior is surprising, say so and say why it is that way if the reason is known. Do not smooth it over.

## The work to be done

Each document describes one feature. Features are large things (editing a file that an agent is editing too) or small things (going to a line), but each is described in full, including its edge cases and its interactions with other features.

### Document template

Every feature document follows the same skeleton so that documents are comparable and nothing is skipped.

1. **Summary.** One paragraph describing the feature abstractly. For example: "The name bar creates a file or folder, or gives one a new name, and for a file it can update the imports that name it."
2. **The simple case.** The common path in prose.
3. **The interaction, event by event.** The five phases of an action on code: starting; settled at once; taking hold; while it goes on; finishing. What starts it and what is captured, what happens if it ends at once, what is decided the moment it takes hold, what updates live, and what is committed at the end. Include a small state diagram (Mermaid `stateDiagram-v2`) of the states the user passes through. The table below gives each phase its name for each shape of action. A document picks one shape and keeps its names.

   | Phase | Editing a file | A lookup or refactor | A drag | A program |
   | --- | --- | --- | --- | --- |
   | Starting | Opening | Asking | Pressing | Launching |
   | Settled at once | Reading only | Answered or refused at once | Releasing without a drag | Refused, or nothing to run |
   | Taking hold | The first edit | Waiting for the answer | Beginning the drag | The program starts |
   | While it goes on | While unsaved | While the answer is shown | While dragging | While it runs |
   | Finishing | Saving | Going there, or applying the change | Dropping | It ends |

4. **Modifiers.** A table of the rows below, and what each one does when set at the start and when changed *during* the action:
   - ⌘, ⌥, or ⇧ held with the key or click
   - A selection, or more than one caret
   - The kind of tab: preview, permanent, diff, or a Markdown document
   - The state of the file: saved, unsaved, in conflict, deleted, or with edits to review
   - The language server: none, missing, starting, ready, or failed
   - The folder: a git repository or not, trusted or not
   - Where the focus is: the editor, a field, a tree or list, or a terminal
5. **Cancel and interrupt.** The same checklist in every document:
   - Escape, once, and again while something else is still open
   - The user goes on before it has finished: types, moves the caret, or gives another command
   - The user goes elsewhere: another tab, pane, sidebar view, or window
   - The tab or pane is closed
   - The file changes on disk
   - An agent, the main window, or another Nyte Code window edits the same file
   - The file is moved, renamed, or deleted
   - The branch is switched, or a commit is made
   - The language server restarts, fails, or is still loading
   - The program fails, hangs, or is ended from somewhere else
   - The server goes away: the connection drops, or the server is restarted or crashes
   - The window goes away: reloaded, crashed, or closed
   - The window is given another folder
   - Nyte quits, or restarts into an update
   - The Mac sleeps
   - The input changes: an input method still composing, a paste, or a drag that leaves the window
6. **Interactions with other systems.** In this order: unsaved text, undo and redo, agents' edits and review, the chat dock, git state, language servers, programs and terminals, panes and tabs, other windows and the main window, folder trust, settings and themes, accessibility.
7. **Edge cases.** Anything a user could notice that is not covered above.
8. **Open questions and verification.** The Nyte commit the document was written against, and any behavior that could not be confirmed.

Item 5 matters most. Asking the same interrupt questions of every feature is how gaps and inconsistencies are found.

### Method

For each document:

1. Read the feature's surface in `design/coverage/desktop-workbench.md` if it has one, then its component in `apps/desktop/src/renderer/code/`, the shared code it uses in `editing/`, `language/`, `layout/`, and `terminal/`, and the server code that owns the state (`server/workspace/` for files, text, and git, `server/modules/` for the rest).
2. Read the matching tests in `apps/desktop/src/renderer/`, `apps/desktop/src/main/`, and `server/`. Files like `editing/document-session.test.ts`, `code/split-layout.test.ts`, `code/review-hunks.test.ts`, `code/test-runs.test.ts`, `code/debug-program.test.ts`, `code/kept-terminals.test.ts`, `language/intellisense-navigation.test.ts`, and `main/code-windows.electron.test.ts` are close to executable specifications of the edge cases. The `*.browser-test.tsx` files show whole features in use.
3. Draft the document.
4. Leave anything ambiguous for the running app: a Nyte Code window of a build from the commit under test, opened from the Nyte Code half of the window switch (⌃⇧2). Tests settle "what happens"; the running product settles how it feels, what is visible while the interaction is in progress, and what the timing is like.
5. Record the commit it was written against.

### Verification

Drafting reads the code; verification watches the product. The `verification/` directory holds one checklist per cluster of documents, each item a single observable claim with setup, steps, expected result, a priority, and what it needs (a language server, a debug adapter, an agent editing, a second window, a trackpad). A tester runs them in the desktop app, records `pass`, `fail`, or `blocked` in the Result column, and files every failure in `bug-triage.md` with the item's ID. A document moves from `drafted` to `verified` in the coverage table only when every P1 and P2 item for it has passed or been filed.

`bug-triage.md` is the other half: every behavior the documents flagged as a likely defect, deduplicated, with reproduction steps, the reason in the code, a severity, and the decision the product team needs to make. Entries confirmed in the running app carry a Status line.

### Order of work

1. **Pilot: the name bar.** Creating and renaming files and folders. Small and self-contained, with an error path, a wait, and a finish that changes other files. Used to settle the template, tone, and depth.
2. **Foundations: text and saving first, then keys and focus.** Everything else refers to them.
3. **Editing: one file, changed by the user, an agent, another window, and the disk.** The bulk of the experience and the hardest part. Written third so the template is already proven.
4. **Everything else.** Once the template and two exemplars exist, the remaining documents can be drafted in parallel, followed by a consistency pass and a verification pass across the whole set.

Progress is tracked in the [coverage table](#coverage) below.

### Scope decisions

- **The main window, Settings, and chats.** Excluded. The sibling set `nyte-app` describes them. The chat dock is included as far as the dock goes: opening, switching, and what passes between a chat and the editor. How a chat itself behaves belongs to `nyte-app`.
- **The Editor tab in the main window.** Excluded; `nyte-app` has it. It shares much of this window's editing and language code, but it has other keys, tabs, and layout. Where a file is open in both, this set describes what happens in this window.
- **The `nyte code`, `nyte test`, and `nyte debug` commands.** Excluded. They run on the same engines but are for agents and shells. A chat's program shown in the Debug panel is included.
- **Linux, and the window in a web browser.** Excluded. Shortcuts, menus, and windows are described as they are on macOS.
- **Languages.** Described by what the window does when a server offers a feature and when it does not. TypeScript and Go are the examples. Differences between servers are noted only where the user would see one.
- **Themes and editor settings.** Described where they change a feature. Changing them is part of Settings, in `nyte-app`.
- **Agents' edits.** Described once, under `review/`. Each feature document says only what the user sees of them in that feature, and links there.
- **Interaction shape.** The unit of interaction is an action on code and its phases are starting, settled at once, taking hold, while it goes on, and finishing, named per shape in the document template. The interrupt list and the order of cross-cutting concerns are fixed as written there.
- **Tests and the debugger.** They are not in `design/coverage/`. Their surfaces are taken from the source, the recorded fixtures, and the user documentation.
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
  editing.md                     checklists for foundations/, editing/, and review/
  files-and-panes.md             checklists for files/ and window/
  language.md                    checklists for language/
  programs.md                    checklists for tests/, debugger/, and terminal/
  git-and-chat.md                checklists for git/ and chat/
  cross-cutting.md               checklists for cross-cutting/

foundations/
  text-and-saving.md             who holds a file's text, and what unsaved, conflict, and deleted mean
  keys-and-focus.md              where a key goes, what a terminal keeps, and what Escape closes first
  windows-folders-and-tabs.md    one window, one folder, and its panes and tabs
  language-servers.md            starting, loading, ready, failed, and missing, and what each leaves out
  programs.md                    what a test run, a debugged program, and a shell have in common

editing/
  opening-a-file.md              how a file opens, from every place that opens one
  typing-and-carets.md           typing, selections, more than one caret, and line commands
  undo-and-redo.md               what one undo takes back, including edits from elsewhere
  saving-and-conflicts.md        saving, and a file that changed under unsaved text
  shared-text.md                 one file in two panes, two windows, or an agent's hands
  find-and-replace.md            the find bar
  markdown.md                    a Markdown file as a document and as source
  other-files.md                 a binary file, and a file too large to open

review/
  edits-to-review.md             what counts as an agent's edit, and where it is marked
  keeping-and-undoing.md         one edit, one file, or every file
  commenting-on-an-edit.md       a comment on lines, and the chat it goes to

files/
  explorer.md                    the file tree: opening, folding, and ignored folders
  name-bar.md                    pilot: creating and renaming a file or folder
  moving-files.md                dragging in the tree, and the imports that follow
  deleting-files.md              the Trash, the question, and tabs left open
  search.md                      searching the folder
  outline-and-breadcrumbs.md     finding a place by its symbol or path
  command-menu.md                commands, files, symbols, and lines in one menu

language/
  completions.md                 suggestions, snippets, and closing tags
  hover-and-parameter-hints.md   documentation at the pointer and at the caret
  problems.md                    marks in the text, the Problems panel, and what was not checked
  going-to-code.md               definitions, types, and implementations
  references-and-calls.md        uses found at once, uses found later, and call hierarchy
  renaming-a-symbol.md           a complete rename, and a partial one that asks first
  code-actions-and-format.md     fixes, refactors, and formatting

tests/
  running-tests.md               one test, a file, the last tests, and stopping
  results.md                     marks, messages, out of date, and what was not run
  coverage.md                    lines no test ran, and clearing them

debugger/
  breakpoints.md                 setting, conditions, log messages, and lines that move
  starting-and-ending.md         launching, a missing adapter, and every way a program ends
  at-a-stop.md                   stepping, stacks, variables, and expressions
  a-chats-program.md             a program an agent left stopped, and taking it over

terminal/
  terminals.md                   opening, hiding, splitting, exiting, and coming back

git/
  changes.md                     staging, discarding, and committing
  diffs.md                       a file against its last commit
  branches.md                    switching, creating, and pushing

chat/
  chat-dock.md                   opening, switching, and resizing the docked chat
  sending-code-to-a-chat.md      lines, comments, failures, and stops, and how each lands

window/
  opening-a-window.md            from the main window, from Finder, and a second window
  panes.md                       splitting, resizing, maximizing, and closing
  tabs.md                        preview and permanent tabs, dragging, and tearing off
  sidebar-and-status-bar.md      the views, their widths, and what the status bar says
  changing-folder.md             what stays, what goes, and what is remembered

cross-cutting/
  server-away.md                 what still works, what waits, and what comes back
  reload-crash-and-quit.md       what each window gets back, and what is lost
  sleep.md                       programs, terminals, and language servers after the Mac wakes
  changes-from-outside.md        git, scripts, and other editors changing the folder
  untrusted-folder.md            what is withheld, and where the window says so
  accessibility.md               screen readers, reduced motion, and use without a pointer
```

## Coverage

Status is one of `not started`, `drafted`, or `verified`.

| Document | Status |
| --- | --- |
| glossary.md | drafted |
| bug-triage.md | not started |
| verification/ (6 checklists) | not started |
| foundations/text-and-saving.md | not started |
| foundations/keys-and-focus.md | not started |
| foundations/windows-folders-and-tabs.md | not started |
| foundations/language-servers.md | not started |
| foundations/programs.md | not started |
| editing/opening-a-file.md | not started |
| editing/typing-and-carets.md | not started |
| editing/undo-and-redo.md | not started |
| editing/saving-and-conflicts.md | not started |
| editing/shared-text.md | not started |
| editing/find-and-replace.md | not started |
| editing/markdown.md | not started |
| editing/other-files.md | not started |
| review/edits-to-review.md | not started |
| review/keeping-and-undoing.md | not started |
| review/commenting-on-an-edit.md | not started |
| files/explorer.md | not started |
| files/name-bar.md | not started |
| files/moving-files.md | not started |
| files/deleting-files.md | not started |
| files/search.md | not started |
| files/outline-and-breadcrumbs.md | not started |
| files/command-menu.md | not started |
| language/completions.md | not started |
| language/hover-and-parameter-hints.md | not started |
| language/problems.md | not started |
| language/going-to-code.md | not started |
| language/references-and-calls.md | not started |
| language/renaming-a-symbol.md | not started |
| language/code-actions-and-format.md | not started |
| tests/running-tests.md | not started |
| tests/results.md | not started |
| tests/coverage.md | not started |
| debugger/breakpoints.md | not started |
| debugger/starting-and-ending.md | not started |
| debugger/at-a-stop.md | not started |
| debugger/a-chats-program.md | not started |
| terminal/terminals.md | not started |
| git/changes.md | not started |
| git/diffs.md | not started |
| git/branches.md | not started |
| chat/chat-dock.md | not started |
| chat/sending-code-to-a-chat.md | not started |
| window/opening-a-window.md | not started |
| window/panes.md | not started |
| window/tabs.md | not started |
| window/sidebar-and-status-bar.md | not started |
| window/changing-folder.md | not started |
| cross-cutting/server-away.md | not started |
| cross-cutting/reload-crash-and-quit.md | not started |
| cross-cutting/sleep.md | not started |
| cross-cutting/changes-from-outside.md | not started |
| cross-cutting/untrusted-folder.md | not started |
| cross-cutting/accessibility.md | not started |

## Reference

The source of truth is the Nyte source code in your environment. It is read-only. These documents do not say where it is or which version it is: find it, and note its commit before you start. The relevant locations are:

- `apps/desktop/src/renderer/code/app.tsx`: the Nyte Code window, the surface this project describes
- `design/coverage/desktop-workbench.md`: its surfaces, states, controls, and shortcuts, with source lines, except tests and the debugger
- `apps/desktop/src/renderer/code/app-commands.ts` and `apps/desktop/src/main/code-menu.ts`: every shortcut, command, and menu item
- `apps/desktop/src/renderer/editing/document-session.ts` and `server/workspace/documents.go`: a file's text, unsaved changes, and conflicts
- `apps/desktop/src/renderer/code/split-layout.ts` and `apps/desktop/src/renderer/layout/`: panes, tabs, and drags
- `apps/desktop/src/renderer/code/review-*.ts*` and `server/modules/review/`: agents' edits
- `apps/desktop/src/renderer/language/` and `server/modules/language/`: completions, hovers, going to code, and renames
- `apps/desktop/src/renderer/code/test-*.ts*`, `window-tests.ts`, and `server/modules/tests/`: tests
- `apps/desktop/src/renderer/code/debug*.ts*`, `breakpoints.ts`, and `server/modules/debug/`: the debugger
- `apps/desktop/src/renderer/code/terminal-*.ts*`, `kept-terminals.ts`, and `server/modules/terminals/`: terminals
- `apps/desktop/src/main/code-windows.ts`: opening windows, and tabs dragged between them
- `apps/desktop/src/renderer/**/*.test.ts*`, `**/*.browser-test.tsx`, and `server/**/*_test.go`: behavioral tests
- `apps/web/content/docs/desktop/editor.mdx`, `desktop/themes.mdx`, and `configure/code.mdx`: what users are told, which can disagree with the code
- `CHANGELOG.md`: behavior changes by release, often with the reason

# Changelog

## Unreleased

### Nyte Code

- The status bar has an item for the open file's language tools: its language server, and a linter and a formatter where the project installs them. It says when one is starting, has failed, isn't installed, or is off, and opens a list that says why, with **Trust Folder**, a way to the config file a failed tool couldn't read, and **Restart All**.
- The language name in the status bar is the language the file is coloured as, which for some files was not the name shown. It opens **Select Language Mode**, which colours the file as another language. It opened Editor Settings before.
- Oxlint and Oxfmt run beside TypeScript where a project installs them and its folder is trusted. Oxlint's problems and fixes appear with TypeScript's, and **Format Document** uses Oxfmt.
- Saving formats a file with the project's own formatter, or with gofmt for Go. **Format on save** in Settings › Editor turns it off.
- A rename is tried before it is applied. Where it would leave an error, or the new name is already something else's, nothing is changed and the files to check are listed. It follows TypeScript's import and export aliases, never changes installed packages, and for Go looks in the files of other builds.
- An unsaved change in one file updates the errors in the other open files. A language server that stops is started again, and a file it stops on is left alone until its text changes.
- Code is coloured by the same grammars as in VS Code. Changing the code theme no longer reloads the window, and one long comment line in a Go file no longer freezes it.
- Suggestions appear after `:` in TypeScript.
- `⌘[` and `⌘]` go back and forward while the cursor is in the code.
- **Change Language Mode**, in the command menu and the Edit menu or with `⌥⌘L`, opens **Select Language Mode** for the file in front. The main window's Editor tab colours a file as the language chosen for it too, and a chosen language follows a file that is renamed or moved.
- The language chosen for a file also decides which language tools get it. Plain Text, or any language without a tool, turns them off for the file. TypeScript, Oxlint and gopls still read a file by its extension.
- A Go rename no longer breaks the build in two more cases: a package that imports the name with a dot already has the new name, or the renamed field is in a struct without a name that is written out again elsewhere. Nothing is changed, and the file is listed.
- **Organize Imports**, in the command menu and the Edit menu or with `⇧⌥O`, removes a file's unused imports and sorts the rest, as its language server does. For Go it also adds the imports that are missing.
- Oxlint's problems appear in a JavaScript or TypeScript file of a project that installs Oxlint but no TypeScript server.
- When Oxlint or Oxfmt stops on an error in its config, such as a syntax error in `.oxlintrc.json`, the file shows a warning on its first line that names the config file and gives the tool's message. It goes away once the tool runs again.
- Saving a Go file with Windows line endings (CRLF) with formatting keeps CRLF on every line; gopls added lines ending in LF. Fixes and other edits from a language tool keep a file's line endings too.
- **Auto save** in Settings › Editor, off at first, saves a file 1, 2 or 5 seconds after you stop typing. It formats when Format on save is on, and never saves over a file that changed on disk.
- After a save that formats, or Format Document, the cursor stays on its line; it could jump to the end of what the formatter changed.
- **Search in Folder** replaces. The chevron beside the search field opens a Replace field, each result shows its old text struck through and the new text beside it, and **Replace All** asks first. A match or a file can be replaced or dismissed on its own, and files that changed since the search are left as they were and named. Search finds every match on a line, not only the first.
- The Changes panel lists **Staged** and **Changes** apart, and each opens its own diff. In that diff a checkbox on each hunk stages or unstages it, and selected line numbers stage, unstage or discard only those lines.
- TypeScript content mappers run where a project's folder is trusted, so an import of a mapped file, such as `./users.sql`, has its types. Each such import was an error before. `"runExternalCode": false` in the `typescript` provider's `options` in `.nyte/code.json` turns them off.
- **Find All References** and `nyte code refs` are one search and give the same answer. In the editor it now also lists the uses in files of another build, as Go has for another system, and says what was not checked as `nyte code refs` does. It still follows a TypeScript import that renames the symbol, and a default export. It no longer marks a file that uses a built copy of the symbol's package, such as one in a folder git ignores, as not checked.
- Rename, **New File** and **New Folder** in the explorer are typed in the row, as in the main window's Editor tab, instead of in a field above the tree. A name can't hold a `/`: drag a file to move it into another folder.
- The Nyte | Code switch at the top of the sidebar is one button with the moon, which switches to Nyte.
- A breakpoint offered under the pointer in the gutter is a red dot, and it dims while pressed. It was a faint ring on a grey square that changed colour when pressed.
- The Tests, Debug and Problems panels no longer draw a second line across their top edge.
- With Pane Header set to **Always show**, an editor pane without the focus keeps its actions in its header. With **Show on hover** they still draw over its tabs while the pointer is in the pane, and no longer flicker as the pointer crosses the header.
- A pane that shows a terminal has the terminal's background, header included. The terminal was a white block in a grey pane.

### Desktop

- Onboarding's providers page lists a few providers to connect, and links to install Claude Code and Codex when they aren't on the Mac. It waits for the list, and is left out when none can be loaded.
- Settings › Models lists Claude Code and Codex when they are behind, and updates them with the installer they came from, on the machine the window shows. An agent that chats use isn't replaced. "Update agents automatically", off by default, installs a release once it has been out for a day and no agent is in use.
- Stop always ends a chat's run within 10 seconds, whatever Claude Code, Codex, or an ACP agent answers. What an agent started in its process group ends with it.
- Claude Code, Codex, and ACP agents installed with asdf, mise, or nodenv start as the version you chose outside of every folder. A folder's `.tool-versions` or `mise.toml` no longer picks the agent, or the node it runs on.
- Starting a Codex chat no longer has Codex mark the folder as trusted in `~/.codex/config.toml`, unless you trust the folder in Nyte. Until then Codex leaves out the project's `.codex/config.toml` and its MCP servers, unless Codex trusts the folder already. In a folder whose trust you took back in Nyte it leaves them out in any case. A folder with that file now brings up the trust question.
- Quitting Nyte asks first while agents work, and names the terminals and subagents that would end. With nothing at work it quits at once.
- Quitting Nyte keeps unsaved text and doesn't ask. The text is back at the next start, also in files whose tab or window was closed. A file that changed meanwhile is shown as a conflict. Restarting into an update, and Restart and Stop in Settings, keep it too. Nyte asks only when a text can't be kept, and names the file.
- `nyte server stop` and `restart` keep unsaved text in open documents. With `--if-kept`, they leave the server running when some of it can't be kept; without it, they name the files whose text is lost.
- Lines that a branch switch, a pull or a rebase brings into a file are no longer marked as an agent's edits, and Undo File leaves them.
- Unsaved text of a file you delete, or of a new file you discard in Changes, is dropped with it.
- Unsaved text whose folder is gone goes to a file of its own. Nyte says where it is, and you keep or discard it.
- Chats from Nyte 0.3 come over the first time the server starts, in the background, the last used first. They keep their title, folder, model, files, pin and archive state. Subagents' and side chats stay behind. The old database isn't changed.
- A chat row in the sidebar shows **Pin** and **Archive** on hover, in place of its age. Its other actions, such as Rename, Settle and Delete, are in the menu that opens on right click.
- The sidebar is laid out anew. New Chat is a **+** in the titlebar. Search and Settings stay at the top. A folder is a plain label over its chats; its menu, with New Chat and Collapse Folder, opens on right click. Every chat keeps the room of its mark, so titles line up whether a chat has a mark or not, and its age takes only the room it needs. Folder and group labels are semibold. A question or failure follows the chat's title on its one line.
- The foot of the sidebar starts with the view menu's button, whose lines narrow into a funnel while the menu is open or anything filters the list. Beside it a Filter field shows while the pointer is over it, it has the focus or it holds text, and narrows the chats to the titles that match as you type. Escape clears it. New Chat in Folder follows, then Pair with a Host where hosts can pair. The view menu's button has no background of its own: on hover it shares the Filter field's, and a click adds none.
- The top of the sidebar ends with Show by Status, marked while a chat needs you, and one button that switches to Nyte Code in place of the Nyte | Code switch. They sit in the same columns as the buttons at the foot. In a sidebar too narrow for them, both are in a **…** menu. Grouping in the view menu offers Status beside None, Project and Updated.
- The sidebar no longer shows the GitHub account and its picture, and no longer asks the GitHub CLI for them.
- Give Feedback is gone from the Help menu.
- An edited message is one message in the chat. The count and arrows that moved between its versions are gone.
- A steer waiting for the agent's next step can no longer be edited or removed: it is part of the chat once sent.
- Stop sends the steers the run had not taken once it has stopped. They stay in the chat meanwhile, instead of moving to the queued tray and back.
- The workbench's header has the same background as the terminal, file or diff under it. The window's tint showed through the header only.
- Settings › Usage shows plan limits first, in one table whose bars, percentages and reset times line up across plans. A plan that two providers read, such as Claude Code and Anthropic signed in to one account, is listed once. A tick on each bar marks how much of the window has passed.
- Antigravity's plan limits show in Settings › Usage and the model picker: the 5-hour and weekly limits of Gemini, and of Claude and GPT. They are read again after a turn. This needs Antigravity 1.5.22 or later.
- Spend on Settings › Usage is one card: the total for the range, the change from the period before, the cost or tokens per day by model, and the chats, tokens, cache hits and cache savings. The running total and its forecast are gone.
- Settings › Usage opens with its figures already there: they are read when Settings loads, and again when its window opens or gets the focus. The cost beside a chat reads only that chat, instead of every chat after every response.
- **Refresh Plan Limits** in Settings › Usage reads only the limits. It downloaded the model catalog and had every agent list its models again, and skipped the limits of a signed-in Claude or ChatGPT account read in the last minute.
- A pasted or dropped image shows in the composer at once while it uploads, instead of a "Reading attachments" line.
- An agent's question is answered in its tray, and the composer stays for messages while it is open. **Type your answer** is the last choice, a field of its own that picks itself as you type and keeps its text per question; the Type Answer button is gone. A progress bar with one segment per question takes the place of the numbered steps, and a segment jumps to its question. A question longer than four lines fades out under **Show More**. Up and Down move through the choices and Enter picks one; picking never moves on by itself. On a single-choice question, Enter on the picked choice goes to the next question, and on the last it submits, or goes back to the first question still unanswered. ⌘Enter sends the answers given so far from any question.
- Extensions load from `~/.nyte/agent/extensions`: each `.ts` file, or a folder's `index.ts`, whose default export is an extension adds its tools, commands, settings, prompts and skills. One the server refuses, or that fails to load, is left out and named in the server log; the others still load.
- A terminal tab's menu has **Refresh Screen**, which draws the terminal again from the server's screen when what it shows has gone wrong. It keeps the terminal's size.
- A terminal that opens or reconnects shows its screen and takes typing before its scrollback has arrived. The scrollback fills in behind it, newest first.
- In a large folder, @-mentions offer the files nearest the top at once and the rest once the whole folder is listed; they offered nothing until then. The explorer and Go to File get those files early too, where they had only the top level. Go to File says it is still loading while a search finds nothing among the files so far.
- A chat in the home folder no longer asks to trust it, which always failed with "Couldn't trust this folder". The home folder can't be trusted, and its files are yours already.
- The code editor shows parameter names and inferred types from the language server between the characters of the code, as with TypeScript and Go. They aren't part of the text: the cursor steps over them and copying leaves them out. A hint longer than 43 characters is cut. Each shows in full on hover. **Inline type hints** in Settings › Editor, on at first, turns them off.
- Settings > Appearance has a Panes section. Pane Style: Compact draws panes edge to edge with a hairline between them, without the inset, gap, rounded corners and shadow. Pane Header: Show on hover takes the header row off chat panes; the title and the actions fade in as pills when the pointer is at the top of a pane, and the space between them drags the window.
- Segmented controls, such as Mode in Appearance and the diff view switch, are pill-shaped.
- The code editor folds the blocks its language server offers, in Nyte Code and in the main window. A chevron beside the line number, shown on hover, folds a block to its first line and a `⋯` after it; the chevron or the `⋯` opens it again. `⌥⌘[` and `⌥⌘]` fold and unfold the block at the cursor, with `⇧` for every block, and Nyte Code's command menu has **Fold**, **Unfold**, **Fold All** and **Unfold All**. The `⋯` is marked when an error or a find match is inside. The cursor steps over a folded block, and a fold opens when the cursor, a find match or Go to Line lands inside it.
- Switching chat no longer fails with "Couldn't change the layout" on a server from a 28 December nightly build. A refused layout change says "It was changed elsewhere at the same time" only when that is what happened, and gives the server's message otherwise.
- A toast with only a short title, such as "Draft deleted", takes one row, with Undo beside the close button.
- The model picker opens with the current model just below Starred unless it’s already starred. The order stays fixed while the picker is open.
- Grok Build is an agent in Settings › Models. Sign in with Grok Build in the browser, or paste an API key; `CURSOR_API_KEY` in the server's environment works too. The first sign-in or chat installs `@cursor/sdk` with npm into `~/.nyte/agent/grok-build`, and Settings › Models updates it like Claude Code and Codex. Its models list their effort levels and Fast mode, Settings › Usage shows the plan's monthly usage, and a Task subagent's work shows in a chat of its own. It runs in full access, and leaves out an untrusted folder's own Cursor settings.
- `/rename` and a title renames the chat. Without a title it opens the name in the pane's header.
- The menus and buttons in Settings share one pill shape. A provider's Connected menu in Settings › Models is a pill like the Models button beside it, without the green dot.
- The Connected menu in Settings › Models has one **Add Account** item, which opens the ways to sign in when there are several. Grok Build is offered in Add Provider, and has a row once it is installed or signed in.
- Settings › Models calls the ChatGPT account ChatGPT. It was called Codex, like the Codex app in the same list.
- MCP servers and skills are pages in Settings: **MCP Servers** and **Skills**. Skills has a folder picker for a folder's skills beside your own, and Open on a skill opens its SKILL.md in the editor. The Customize screen in the main window is gone; its search actions open these pages.
- Renaming or moving a file in the explorer, in the Editor tab and in Nyte Code, asks first when other files refer to it: **Update Imports** changes them, **Rename Only** or **Move Only** leaves them as they are, and Cancel leaves everything where it was. A move that changes no other file is made without asking. **Don't ask again** keeps the answer in **Update Imports on File Move** in Settings › Nyte Server, which is Ask, Always or Never. When a language server can't be asked, such as one that failed to start, the question names what wasn't checked; with Never the file moves without asking. Agents' moves always update imports.
- Dragging several files that one file imports, or that import each other, moves them all after one **Update Imports**. The second file stayed where it was, with an error.
- **Open in system browser** in a Browser tab now works for an HTML file opened with **Open in Browser**. It opens the file in the system's app for HTML files, usually the default browser. Before, the button was greyed out.
- The Editor tab and Nyte Code open, edit and save text files up to 32 MB. The previous limit was 8 MB.
- New Chat no longer offers Chat, which started a chat that could only read. This Mac is picked first, beside the harnesses and agents. To get an answer without changes, say so in the message. With no harness or agent switched on, the row above the composer keeps only its **+**.
- A pane casts its shadow on every side. With the comfortable pane style, the shadow of a chat pane and of an editor pane in Nyte Code was cut off at the pane's edge, and showed only in its corners.
- Every button, menu, toggle and text field in Settings and in the composer is a pill, with a little more room at each end, as are controls that float over a chat, such as Scroll to Bottom. The workbench, toolbars and dialogs keep rounded corners, also a dialog opened from Settings. The pickers on Settings › Usage, such as the range, are toggle groups like Mode in Appearance.
- In Settings › Usage, a share bar or cache marker without a model's colour is the grey of the swatch beside it, and a plan-limit bar is drawn in the strong colour of other meters. Legend swatches are round.
- The Recommended label in Settings › Models, and the detached and no-commits labels beside the branch in Changes, are badges. The selected theme thumbnail and colour dot in Settings › Appearance have an accent ring.
- **Settings › Frontend** opens chat windows from a build folder or a local development server. **Help › Frontend › Restore Default Frontend** works even when the custom page cannot load.

### iPhone

- Terminals fill the screen in the desktop's colors, light and dark, with room for more columns. Output scrolls with momentum under the bars, and box drawing joins up.
- Swipe between a folder's or a chat's terminals, or pick one in the bar at the bottom. The grid shows them all live; hold one to rename, stop, rerun or close it. Terminals opens the one you last looked at.
- The bar above the keyboard is glass and has Option, Control C and a stick for the arrow keys: drag it, hold to repeat, and pull further to repeat faster.
- Terminal options rename a terminal, change the text size, and give the size back to the Mac.
- Return works in a terminal every time. It could do nothing once the keyboard had been up for a moment.
- A localhost link keeps the same address on the phone each time it opens, and keeps loading after you leave Nyte and come back. Before, a link opened again could land on another port, and a page could stop loading once the app had been in the background.
- A localhost link whose port nothing answers on says so, instead of opening Safari's error page. It needs a Mac on this version or later.
- A localhost page's last bytes always arrive. The connection could close before them, which left some pages cut short or blank.
- A link to `127.0.0.1` or `[::1]` reaches that address on the Mac. It could reach another program that listens on the same port of the other address.
- A localhost page that is open when you leave Nyte keeps loading for about half a minute, as long as iOS lets the app run: long enough to switch apps and back, or to open the page in Safari.
- Pairing again with a Mac whose Nyte was set up again replaces its entry in the list, with its unsent messages, drafts and saved chats, instead of adding a second one beside the old one.
- When a different Nyte answers at a Mac's address and already knows the phone, **Use This Nyte** switches to it without a pairing code. A pairing code is asked for only when the Mac no longer knows the phone, and the status says why.
- A steer no longer reads as held while the Stop that sends it on is going.
- Terminal options have **Refresh Screen**, which draws the terminal again from the server's screen. It keeps the terminal's size.
- A terminal shows its screen and takes typing before its scrollback has arrived, which over a slow connection was most of the wait. The scrollback fills in behind it. It needs a Mac on this version or later.
- When you come back to Nyte, a chat is no longer marked read, and its timers no longer run, until your Mac has answered. Before, what was on screen counted as live while the connection was still being checked.
- Settings lists a plan's limits once when two providers read the same plan, such as Claude Code and Anthropic signed in to one account.
- `/rename` and a title renames the chat. Without a title it asks for one.
- With Nyte's own Tailscale, the app connects to your Mac while it is still opening, so the chat list is up to date sooner.
- A chat no longer shows a tool call as running after it has ended. A call that ended while the phone was away could stay that way until the app was restarted.
- When the server fails to send the chat list or a chat, the phone keeps what it last showed and asks again after 5 seconds. Before, it went back to the copy saved when the app or the chat was opened, and stayed there until the connection dropped. Loading more chats no longer goes back to that copy either.
- The status names a lost connection once, instead of going from Connecting to Reconnecting and back, and a short drop right after a reconnect isn't shown.
- Coming back to Nyte over a slow connection no longer opens a second connection beside one that works.
- Coming back to Nyte after a while reconnects sooner: the app starts as iOS brings it back, not once it is active, and dials once.
- A chat with long tool work opens and catches up with far less data: the steps of ended turns that the chat doesn't draw are read when you open them in Activity. It needs a Mac on this version or later.
- With Nyte's own Tailscale, coming back after a minute or more no longer waits about five seconds for the Mac. The first message to it was often lost, and the next went out five seconds later.
- The message field says what is wrong with the connection, such as **Can't reach** or **Sign in**. It said **Offline** for all of them, also when the phone was online.
- The chat keeps the agent's explanation before a question instead of showing "Finished without a reply".
- Photos stay in the order you pick them, even when a later photo finishes first. The iPhone prepares transparent images as PNGs.
- A single photo keeps its shape in chat. Several photos appear in a grid. Tap one to open it, swipe between photos or drag down to return to its thumbnail.
- Open a downloaded photo to mark up a copy in your reply. Pinch to zoom and move around with two fingers while drawing. On supported iPhones, **Live Text** lets you select and copy text in the photo.
- The middle controls on Home tuck away as you scroll down the chat list. Scroll up to bring them back. When you read earlier messages, tap the current task above the message field to open Activity.
- Tap the + beside your photos to add more. Drag the photos down or tap the chevron to fold the draft into one line. Tap the stack to reopen it or send it folded.
- Photos appear in chat as soon as you send. If a message fails, **Edit Message** restores the attachments and **Retry** skips files the Mac already received.
- A question with several parts shows a bar beside its count, such as 2 of 3, with a segment for each part. A long question shows its first lines and fades out under **Show More**.
- **Type your answer** is the last choice of a question that takes your own words. Typing there picks it, and with several choices allowed it is sent with the others. The message field no longer turns into the answer field while a question is open.
- Each choice shows a round mark when a question takes one answer and a square one when it takes several, filled when chosen. Picking a choice never moves on: **Next** does.

### Server

- `ports.check` says whether the server can connect to a port.
- `git.stage`, `git.unstage` and `git.discard` take `hunk`, to stage, unstage or throw away one hunk of a file's changes, or some of its lines. A file that changed since its patch was read is a conflict that changes nothing.
- An agent can replace a whole file with its edit tool, so the change shows in the chat as an edit. It was refused before, and agents wrote the file from a shell command instead.
- An agent that waits for a background job as if it were a subagent is told to read or stop it as a job, and that its result arrives as a message. The error it got before led agents to sleep in a shell command.
- On models Nyte calls itself, the tool calls of one message run in order when one of them runs a command, changes something or asks you, so a build sees the edit made just before it. Reads, web searches and subagent calls on their own still run at once. Tools of an extension or an MCP server run at once unless the extension sets `execution_mode` to `sequential`.
- **Check code after runs** is off by default. Turn it on in Settings, under Chats, to see the errors a run left under its turn.
- `language.refreshes` says when to ask a file's language server again for its inlay hints: once it is ready, when it asks with `workspace/inlayHint/refresh`, and when you decide on a folder, a restart or the file's language.
- A terminal's SIZE frame says the size is yours on every lane of the client that owns it. A client that attached a second time before leaving, to refresh its screen, was told on the new lane that someone else owned it.
- `terminals.connect` takes `stream_history`. The lane then sends the screen first in a SCREEN frame (0x14) and the scrollback behind it in HISTORY frames (0x15), between the output, instead of one SNAPSHOT.
- `desks.change` takes `expect`: panes with the content the caller saw. A pane that shows other content now is a conflict that changes nothing. The desktop names the panes its changes replace, so a chat opened in a pane on another machine is no longer replaced by a change made on an older view of the desk.
- The first event of `files.watch` in a large folder lists the paths nearest the top and says `partial`; the events after it add the rest until one comes without `partial`.
- `nyte terminal attach <TERMINAL_ID>` shows a terminal or an agent's background job in the terminal app you run it in, and sends it what you type. It takes that terminal's size only when no other view has sized it. Ctrl+] detaches and leaves the program running; when the program exits, so does `nyte`, with its exit code.
- A Codex subagent can send progress back to its parent without moving the parent's reply to a new chat named Root. Completed subagents keep their results when Codex closes or Nyte restarts. A report the parent already received no longer starts another run.
- Nyte releases idle Codex and Claude Code sessions it can resume after two minutes, or up to eight minutes while the chat is open. Background work keeps its session open.
- With **Keep Mac awake** set to **While agents work**, Nyte lets the Mac sleep one minute after the last agent finishes and the last remote device disconnects. It used to wait ten minutes.
- Claude Code and Codex chats get a title about what they are for, in place of the first message's first line. Claude Code's is the one it writes itself. Codex's comes from a small model on the same account, when Codex offers one. A title you gave a chat stays.
- Native questions from Antigravity and OpenCode now appear in Nyte's usual question form. You can select multiple options or type an answer.
- `nyte code refs` and `code.references` follow a TypeScript import or export that renames the symbol, and a default export, to the files that use it under the other name, and the last line names the names followed. `nyte code show --refs`, `nyte code callers` and `nyte code rename` find uses the same way. `language.uses` is gone: `code.references` answers what it did.
- `runs.read` is gone, and so are the engine callbacks `models.offered`, `models.probe` and `models.add_provider`, which the server never called. A turn in `turns.watch`, `turns.list` and `chats.read` no longer carries `branch` or `work.compacted`.
- `nyte code relocate <PATH> <NEW_PATH>` and `code.relocate` move a file or a folder and update the imports that refer to it. When a language server can't start or answer, nothing changes and the answer names what it could not update and why; `--partial` moves it anyway. `--plan` prints the move as a diff that `git apply` takes.
- `language.move` is gone; `code.relocate` moves a file or a folder and updates what refers to it.
- A terminal can resize as soon as it reconnects, even while its old connection is still open.
- A late report from a terminal's previous program can no longer erase the new program's resume command.
- Switching focus no longer clears a terminal's completion or error notice when several focus changes arrive together. Typing still clears it when a terminal reply arrives with the key.
- A dropped port forward no longer holds up server shutdown while the forwarded service is idle.
- If Tailscale fails while HTTPS is starting, the server tries to join again.
- Stopping an extension call skips queued progress updates and still waits for its final answer.
- You can steer the main agent while it waits for a subagent. The subagent keeps working and reports back later, even if the tool call is canceled. **Stop** still ends the runs the chat is waiting for.
- A subagent that works again after its report went out reports again, which restarts the chat that started it: when you answer its question late, send it a message, or a job it left running ends. A job's end now starts a run in an idle subagent. A subagent you stop still sends nothing.
- After you stop a chat, the reports of its background subagents and of commands its agent left running wait in the queue and go with your next message. They no longer start a run in the chat you stopped.
- A Grok Build subagent's chat shows what the subagent says, thinks and runs while it works. One that works in the background stays open until it is done: it no longer shows as finished the moment it starts, and the main chat no longer gets an empty report from it. Nyte now installs `@cursor/sdk` 1.7.0 exactly, the version this is built on.

### TUI

- Shift+Tab steps to the model's next thinking level, and wraps around after the last. In a chat that has started it changes that chat's level; before that, the level the chat will start with.

## v0.4.4 — 2026-12-23

Nyte 0.4.4 fixes background commands that lost the end of their output.

### Chats

- A background command's result has everything it printed. One that ended quickly could answer without its last lines.

### Nyte Code

- A language server that fails as it starts says why, instead of "file already closed" or "stopped".

## v0.4.3 — 2026-12-22

Nyte 0.4.3 fixes quitting the app when its server is older than the app.

### Desktop

- Quitting Nyte stops a server too old for `nyte server stop --if-saved`, instead of failing with "unknown option: --if-saved". It still asks first when a file has unsaved text.
- Folding a folder in the sidebar leaves the open chat's row in place.

## v0.4.2 — 2026-12-22

Nyte 0.4.2 gives Settings its own window, lets agents draw interactive canvases in a reply, and adds language features to Nyte Code.

### Chats

- A Stop before the agent has answered gives your message back to the composer.
- Chats can start in a worktree, and one in a worktree belongs to its repository's project. The sidebar shows projects, and an eye shows every chat by status.
- Replies draw interactive canvases in place while they stream. A canvas keeps every version and what you set in it.
- A background job reports to its chat when it ends, and a chat is told when a server restart ended its job.
- A run the server cut off goes on from where it was. An agent taking over a chat is told what it missed.
- The last model used is the default for new chats.

### Nyte Code

- Language features: Go to Symbol, Type Definition and Implementations, Show Call Hierarchy, parameter hints, snippets, and moving a file updates its imports.
- A Markdown file shows as an editable document or as source.
- Agent edits are reviewed inline, and Changes takes comments on lines.
- Nyte Code and the main window share unsaved text, so one file has one version in both.

### Desktop

- Settings is a window of its own, with themes made from an accent color and presets.
- Quitting Nyte stops its server, and nothing starts at login. Text typed while the server stops is kept.
- Updates install in the background, and the server restarts only when you say so.
- A reload keeps each window's panes, browser tabs, terminals and folder.
- The browser opens local files, shows pages at a device's size, and shares a page with a chat.

### iPhone

- This release works with the new Nyte for iPhone. The iPhone app says which side needs an update when the two are too far apart.

### Server

- Memory is bounded and reported in `nyte server status`, and a power cut can't damage the database.
- `nyte server restart --if-safe` restarts only when nothing would be lost, and otherwise leaves the server running.

## v0.4.1 — 2026-12-16

Nyte 0.4.1 replaces chat tabs with one layout of panes, and makes Nyte Code's terminals editor tabs.

### Chats

- A window shows one layout of chat panes instead of tabs. Cmd+D splits right, Cmd+W closes the pane, and the menu on a pane's title pins, renames, forks or copies its chat.
- The first window shows the layout every device shares. A second window gets a layout of its own.
- The switch to Nyte Code and Needs You sit at the top of the sidebar. The sidebar toggle stays beside the window controls.
- Archiving a chat offers Undo. Chats archived while the toast shows come back together.

### Nyte Code

- Terminals are tabs. They open along the bottom, drag to any pane or edge like a file, and keep running while put away.
- More VS Code and GoLand keys: Cmd+D adds the next occurrence, Shift+Cmd+K deletes the line, Shift+Opt+I puts a caret at the end of each selected line, Cmd+F2 selects every occurrence, Opt+Cmd+Up and Down add a caret, Ctrl+J joins lines and Shift+Cmd+U toggles case.
- Dragging files in the explorer is no longer cut short when an agent writes a file. A move that fails puts its rows back and a toast names them.
- Diffs and the file tree use @pierre/diffs 1.7.3 and @pierre/trees 1.3.0.

## v0.4.0 — 2026-12-15

Nyte 0.4.0 is a new app on a new server. It installs over 0.3.x, retires the old background host, and starts its server at login.

### Chats

- Chat tabs split into panes on a desk the server keeps, so every device shows the same tabs, layouts and workbenches.
- Typing anywhere goes to the composer. A new chat picks its folder, branch, and Chat, Code or a harness.
- The queued tray reorders and edits whole messages, and Enter steers the running turn.
- Subagents open beside their parent, have short titles that say what they're doing, and are listed in an Agents tray.
- Runs say what they wait on and when they retry. A failed run says why and offers a fix, and a quota failure says when it resets.
- Chats get titles written by their model, new replies get an unread line, and the composer shows how full the context is.
- Canvases draw in the chat, and agents can preview a canvas before they draw it.

### Workbench and Nyte Code

- Nyte Code opens in its own window (Ctrl+Shift+2) with split panes, search, problems, changes, outline and language features.
- The Editor opens images, PDFs and Markdown, and edits can be marked up before sending.
- Changes creates pull requests and shows their checks.
- The Browser tab blocks ads and has find, history, bookmarks and downloads. You can take over a page the agent is driving.
- Terminal tabs keep their scrollback and titles across reruns and restarts.

### Providers and agents

- Add Provider searches the providers.
- The API engine is rewritten and reads your models.json. Claude Code and Codex run as harnesses, and Antigravity and OpenCode run through ACP.
- MCP servers sign in with OAuth and reconnect from Customize.

### Remote and iPhone

- Pair an iPhone to see chats, answer questions and approvals, stop runs, open terminals and canvases, and get push alerts and Live Activities.
- The server has a name you can change, and it keeps the Mac awake while a device is connected or a run is working.
- The menu bar lists working chats.
- Clients get stream events as patches against the last one, and large binary frames are compressed with DEFLATE.
- Images you upload are scaled down to a size the model accepts.

## v0.3.3 — 2026-11-24

- The Code window shares Nyte's window shell. Its explorer (Files, Search and Changes) sits in the glass sidebar, which resizes, collapses and slides in on hover like Nyte's, and keeps its own width and open state. The editor and chat sit in the card below the title bar.
- The bottom panel's title-bar button uses a panel icon that shows whether the panel is open.
- Toggle groups take the same selected fill as tabs, and no longer draw a fill of their own. Code's sidebar view switcher is the same height as the file tabs.

## v0.3.2 — 2026-11-24

- Language features in Nyte Code: completions, inline diagnostics and code actions, links, colours, linked editing, range formatting and rename edits. The host routes each request to a server that offers it and downloads a missing server when asked. New servers: clangd, jdtls, rust-analyzer, sourcekit-lsp, ruby-lsp, lua-language-server, ty, Ruff, Tombi, marksman, yaml, JSON, CSS, HTML, bash with shellcheck, postgres and ESLint. New grammars for C and C++, Java, Lua, Ruby, SQL, Swift and TOML.
- The Code window's editor is its main area. Terminals and browsers open in a bottom dock (Ctrl+backtick). The sidebar switches between Files, Search and Changes. Changes commits the checked files without touching git's staging, can commit and push or open a pull request, and retries a failed push. Shift+Cmd+P opens a command palette, Cmd+N names a new file, and a status bar shows the branch and caret.
- Built-in Debug and Autoresearch modes, toggled with /name or Shift+Tab. A plugin's chat switch shows as a composer mode.
- A folder's trust is decided once on the host, with an offer to trust its parent.
- A chat whose folder is gone stays, and can be forked into another folder.
- Workspace storage can be scanned and cleaned.
- Provider quotas show when they reset.
- ACP agents run through durable provider requests, with dialects and forms.

## v0.0.29 — 2026-11-09

### Fixes

- The SDK packages publish to npm again. `@nyte-ai/sdk` now depends on `typebox`, which its event validators' published types need, so the package build no longer fails. v0.0.28 reached GitHub but not npm, so this is the first npm release since v0.0.27 and it includes everything in v0.0.28.
- A folder dragged in from Finder or pasted into the composer now shows as a folder mention instead of a file.

## v0.0.27 — 2026-11-04

### The host runs on its own

- The desktop app now runs Nyte's host as a login agent. Quitting the app leaves chats and agents running, and reopening it reconnects to the same host.
- A menu bar item shows whether the host is running, along with the app and host versions. It also offers Check for Updates, Settings and a menu-bar-only mode.
- `nyte` in a terminal attaches to the same host instead of starting a private one. Quitting the TUI no longer stops its agent's turns or background jobs.

### Faster, lighter connections

- Clients attach to a chat and resume it over one WebSocket. Instead of whole views, they read only the rows that changed since they last looked.
- Measured on a copy of a real 5 GB store, over a 50 ms link: opening chats, sending, reconnecting and switching 20 chats takes 6.5 s instead of 7.4 s, and moves 2.4 MB instead of 4.4 MB. Reconnecting takes 139 ms instead of 416 ms.
- A client catches up within about half a second of the host coming back.
- Opening a chat that isn't in memory answers sooner, because the checkpoint is written after the answer.
- A chat's commands, skills and tools show right after a host restart, and chats with the same plugins share one stored copy.

### Remote access and outside agents

- Built-in Tailscale: the host joins your tailnet itself, without the Tailscale app, and knows who each caller is. Access is owner only or anyone on the tailnet.
- Outside agents such as Claude Code and Codex can connect over MCP at `/mcp` with OAuth. You grant them read-only access or a permission ceiling.
- `nyte api call` and `nyte events` call any host operation and print its events.
- The docs are served over MCP, so an agent can read them.
- `nyte skill setup` installs a Nyte skill and a session hook for Claude Code and Codex.
- The TUI reports the open chat's state to your terminal (OSC 7501), so terminals such as Rex can show it.

### Chats and the app

- Fork a chat from any reply. The fork starts in the same folder with the history up to that reply, and the original chat doesn't change.
- Side chats beside a chat.
- A question or failure in a chat you aren't looking at shows one alert per chat.
- Answers that arrive after a question stopped waiting are attached to the chat as answers. The TUI no longer marks such a chat as waiting.
- The terminal runs on Ghostty's libghostty-vt, with faster drawing, clickable links and macOS editing keys.
- Each chat opens in its own tab, and tabs and drafts are kept per window.
- A two-finger swipe toggles the sidebar.
- Source control settings, with worktree clean-up and a branch prefix.
- `nyte doctor`, `nyte triage` and `npx nyte-ai init`.
- Agents pause while the Mac sleeps, and cut-off responses continue.

### Fixes

- A client that resumed after the host restored a checkpoint could miss earlier messages.
- Background status that changed while a client was away now shows after it reconnects.
- Turning sharing on and off at the same moment could leave sharing on.
- Pending checkpoints are written when the host closes, and none after.
- A terminal whose loader failed tries again on the next start and says why.
- Adding a Tailscale host no longer tells you to fetch a token from Pair.

### For SDK users

- **API revision 12.** Clients below revision 12 are refused at the handshake.
- **`session.fork`.** Starts a new chat with a session's history up to a commit.
- **Turn line counts removed.** Turn info no longer carries `added` and `removed`.
- **Watch APIs removed.** The whole-view watch APIs (`head.watch`, `sessions.watch`, `part.watch` and `session.watch()`) are gone. Use `openHost` with its head and directory stores, and `headView`.
- **Catalogs.** A chat's catalog arrives as an id; read its content with `catalogs.read`.

### Known issues

- This release ships for Apple silicon macOS only. The Windows desktop app can't reach its host until the host listens on a named pipe.

## v0.0.24 — 2026-10-22

- [`1ee7807`](https://github.com/interfaces-lab/nyte/commit/1ee78070bab0a7b8ee262e1a1a2b0265cdacc1c1) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - The chat stays at its newest message while a reply streams, and stays put while you read: a clicked toggle, an open message editor or a text selection no longer jumps away when rows above them resize. The Files Changed footer keeps one height, Review opens the Changes tab, and Escape cancels a message edit.
  
  Nightly builds and update channels: switch an installation to nightly updates, and back to stable with `nyte update <version>`. Remote hosts outside development require HTTPS.
  
  Breaking: `nyte serve` and the desktop's This Mac only remote access option are removed.

## v0.0.23 — 2026-10-21

- [#11](https://github.com/interfaces-lab/nyte/pull/11) [`ad65018`](https://github.com/interfaces-lab/nyte/commit/ad65018b1c7b03bae110c3cb6b013c38a5b113dd) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - A chat does far less rendering work while several agents run. An agent's update redraws only its own card instead of the whole conversation and composer, and streamed output reaches the screen at most once a frame. A lone agent's card keeps its spinner when a second agent joins, the Agents tray shows its frame before the agent's transcript loads, and closing a tray no longer makes the Agents pill jump.
- [#12](https://github.com/interfaces-lab/nyte/pull/12) [`b52f54a`](https://github.com/interfaces-lab/nyte/commit/b52f54aeb7dc5cd035d08306d07899b9f6085249) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - Skills whose `description` is a folded or literal YAML block (`>` or `|`) now show their text instead of the symbol, and skill directories that are symlinks are discovered; links that are broken, point at a file or loop are skipped, and two links to one directory load it once. A running command's preview now updates at most every 80 ms while output streams, instead of on every chunk, and still shows the first output and the final tail at once. The session list sends only the rows that changed after its first frame, so `sessions.watch` on the wire is now a frame that clients read through the SDK. The iOS inbox's relative times stop updating while the inbox is hidden or the app is in the background, and refresh as soon as you return.

## v0.0.22 — 2026-10-21

- [#8](https://github.com/interfaces-lab/nyte/pull/8) [`e24b1e8`](https://github.com/interfaces-lab/nyte/commit/e24b1e8c93964f762ce13c9d8b88068d1ae0616a) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - Signing in to a Nyte account through the browser no longer reloads the desktop window and drops the link it was finishing. Settings → Environments shows a link or sign-in as soon as it happens, even while Nyte is in the background, and the hosted web app's desktop list refreshes when you return to its tab.

## v0.0.21 — 2026-10-21

- [#6](https://github.com/interfaces-lab/nyte/pull/6) [`d8467fb`](https://github.com/interfaces-lab/nyte/commit/d8467fbc7275dad7c1853da9fc4cc0e291e2466d) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - Closing a host waits for its MCP servers to exit, and an MCP server's tool-call timeout no longer cuts its startup short. Shutting down a driver no longer leaves a turn running that nothing can stop. When a lease drops only devices this host already refused, other devices' requests keep going. Closing a host under Bun releases its database files at once, so Windows can delete them. On Windows, an `@` mention of a file reads as the file's name in the composer.

## v0.0.20 — 2026-10-21

- [#4](https://github.com/interfaces-lab/nyte/pull/4) [`4e734dd`](https://github.com/interfaces-lab/nyte/commit/4e734ddc8e479059899bfed983d12a4f0fe5c95b) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - Chats that share a folder no longer count each other's edits. An edit is charged only the file it names, and a shell command that changed files while another chat was working in the folder is marked unattributed instead of charged. A chat's file list, review and patches show only the files its own calls changed.
  
  Agent shell commands run as jobs owned by their chat, so they show in the desktop Terminals pill, Claude Code chats included. `bash` takes `background: true` for servers and watchers, a running command can be moved to the background from its step or the Terminals pill, the chat is told when a background command exits, and the new `job` tool reads a job's output or stops it.

## v0.0.19 — 2026-10-20

- [`84cebae`](https://github.com/interfaces-lab/nyte/commit/84cebae52bb260a12232d3911fa13146684b3d11) Thanks [@Itsnotaka](https://github.com/Itsnotaka)! - Processes share one store without an owner lock: `nyte` and Nyte.app open the same chats at once, a process that stops beating is judged dead only while this process's own beats land, and a run, timer or job that a dead process held is taken over by a live one. Chats that source runs create live in `nyte-dev.db`.
  
  The desktop app streams faster and holds less memory:
  
  - A streamed token re-renders one transcript row instead of the whole conversation, code blocks highlight once they close, and text streams in by word.
  - Each pane keeps its three most recent chats mounted, so switching back is instant, and hovering a chat starts its live stream before the click.
  - A chat's history leaves memory when nothing watches it.
  - Typing writes one draft after a pause instead of every draft on each keystroke, and pressed buttons react at once.
  
  `@nyte-ai/sdk`: `pagedViews` reuses its merged arrays when a frame keeps the same messages and turns.

## v0.0.18 — 2026-10-18

- First release cut by Changesets, and the first npm release of the SDK packages: `@nyte-ai/schema`, `ai`, `core`, `plugin`, `protocol`, `host` and `sdk` ship compiled JavaScript and declarations, at the same version as the `nyte` CLI, its `nyte-ai` launcher and the desktop app.

  Since 0.0.16-dev.4 the SDK surface changed in breaking ways, among them:

  - `workspace.commands` is now `workspace.catalog`, which returns the commands and skills a new chat offers before its first message.
  - The host serves the GitHub CLI login apart from each workspace.
  - ACP agents run their JSON-RPC over a lossless stdio stream.
  - `@nyte-ai/core` splits its public surface into `.`, `./store` and `./server`, and `sessions.create` is gone.

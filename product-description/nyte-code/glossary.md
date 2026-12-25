# Glossary

The vocabulary used across these documents. When a document uses one of these words, it means exactly this. Where the app has its own word, this uses it. Add a term here, with a full definition, before using it in a document.

## The window

**Nyte Code window.** One window on one folder. Several can be open, on the same folder or on others. The *main window* is Nyte's other window, with the chats.

**Folder.** The folder the window has open. Files outside it are not in the tree or in search.

**Stage.** The middle of the window, where the panes are.

**Pane.** One of up to 6 areas of the stage, each with its own row of tabs. The *focused pane* is the one commands act on.

**Tab.** A file, a diff, or a terminal in a pane. The same file can have a tab in several panes.

**Preview tab.** A tab in italics that the next previewed file replaces. A pane has at most one. A double-click or an edit makes it *permanent*.

**Maximized.** A pane that fills the stage while the others wait behind it. The command menu calls this Zoom Pane.

**Tear off.** To drag a file or diff tab out of the window, which opens it in a new Nyte Code window or moves it to one under the pointer.

**Sidebar.** The left column, with one of three views: Files, Search, or Changes. The outline sits under Files.

**Chat dock.** The right column, showing one chat, one draft, or the folder's chats. Closing the dock hides the chat and doesn't stop it.

**Name bar.** The field that asks for the name of a new or renamed file or folder.

**Command menu.** One menu for commands, files, symbols, and lines. Each shortcut opens it on one of these.

## A file's text

**Text.** What a file holds in the editor. The server keeps one text for each open file, and every pane, window, and language server shares it.

**Unsaved.** The text differs from the file on disk. The tab shows a dot. Unsaved text outlives its tab and its window, and is lost only when it is discarded or the server ends without a window to send it again.

**Save.** To write the text to the file. A save that would overwrite a change on disk is refused and becomes a *conflict*.

**Conflict.** The file changed on disk while its text was unsaved. The user keeps their own text, takes the file's, or merges the two.

**Conflict markers.** The lines a merge leaves in the text where both sides changed the same lines.

**Deleted.** The file is gone from disk and its tab is still open, with its name struck through.

**Edit from elsewhere.** A change to the text that this window's user didn't type: from an agent, another window, a language server, or the disk.

**Caret.** Where typing goes. There can be several, each with its own selection.

## Agents' edits

**Edit to review.** A run of lines an agent changed that the user has not kept or undone. It is marked in the text until then.

**Base.** The text of the file the user last accepted. What waits for review is the difference between the base and the file now.

**Keep.** To accept an edit. The mark goes and the text stays.

**Undo (an edit).** To take an agent's edit out of the text and save the file. Written "undo the edit" to keep it apart from *undo*, which takes back the user's last change in the editor.

**Comment.** A note on lines that is sent to a chat as part of the user's message.

## Language features

**Language server.** The program that knows a language and answers for it. The user's machine must have it. For a file it is *starting*, *ready*, *failed*, or *missing*, or there is *none* for that kind of file.

**Loading.** A server that has started and is still reading the project. It answers meanwhile, and its answers can leave things out.

**Code engine.** The part of Nyte's server that checks files and finds uses across the folder, and says what it could not check.

**Symbol.** A named thing in code, such as a function, type, or variable.

**Lookup.** A question about a place in the code: its definition, its uses, its documentation. A lookup is *late* when the user has moved on before it was answered.

**Partial.** An answer that says it may not be whole, and what it left out. The opposite is *complete*. The window never shows a partial answer as complete.

**Problem.** An error, warning, or note a language server or checker found at a place. The Problems panel lists the problems of open files.

**Popup.** A card at the caret or the pointer: completions, a hover, parameter hints, a list of places, a list of actions, or the rename field.

**Snippet.** Inserted text with places to fill in. Tab goes to the next place until the snippet ends.

## Programs

**Program.** Anything the window starts that runs by itself: a *test run*, a *debugged program*, or a *shell*.

**Test run.** One run of one test, one file, or the last tests again. There is one at a time.

**Control.** The mark in the gutter at a test that runs it and then shows how it went.

**Out of date.** A result for text the file no longer holds.

**Breakpoint.** A line where a debugged program stops. It can have a condition, a hit count, or a log message, and can be disabled without being removed. It is *bound* when the running program has code at that line.

**Stop.** A debugged program standing still at a line, with its variables readable. To end a program is always "end", never "stop".

**Adapter.** The program that debugs a language, `dlv` or `js-debug`. The user may have to install or download it.

**A chat's program.** A debugged program an agent started and left at a stop. It belongs to its chat until the user moves it, or until the chat's run ends while the user has it open.

**Shell.** The program in a terminal tab. It goes on while its tab is hidden and ends when its tab or window is closed.

**Exited.** A shell that has ended while its tab is still open. Restart starts a new one in the same tab.

## What ends or interrupts an action

**Cancel.** The user ends an action before it takes effect, and nothing has changed.

**Dismiss.** To close a popup, panel, or message that was only showing something.

**Overtaken.** The user did something else first, so a late answer is dropped.

**Refused.** The action could not be done and changed nothing. The window says why.

**Away.** The server can't be reached and the window is trying again.

**Reload.** The window's page starts again in the same window. Its folder, front tab, and terminals come back. *Closing* the window doesn't bring them back.

## Folder and git

**Trusted.** A folder whose own `.nyte/code.json` the user has allowed, with the checkers, test runners, and language server settings it declares. A folder is untrusted until the user says otherwise.

**Ignored.** A file or folder git leaves out. The tree dims it and reads an ignored folder only when it is opened. Search leaves it out.

**Changed.** A file that differs from the last commit. This is about git. A file that differs from its saved text is *unsaved*.

**Staged.** A changed file picked for the next commit. With none staged, a commit takes every changed file.

**Discard.** To throw away a file's changes since the last commit, or delete a file git doesn't have yet.

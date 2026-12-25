# Glossary

The vocabulary used across these documents. When a document uses one of these words, it means exactly this. Where the app has its own word, this uses it. Add a term here, with a full definition, before using it in a document.

## Chats and what is in them

**Chat.** One conversation with an agent, in one workspace or none. The server keeps it, so every client shows the same chat. A chat has one *path* on screen and at most one *run* at a time.

**Message.** What the user sends: text, and the files and references with it. A message an agent sends to another chat is drawn as a *report*, never as the user's own message.

**Turn.** One of the user's messages and the work that answered it, up to the next message. A steer that lands during a run joins that run's turn.

**Run.** One stretch of an agent's work on a chat. It is queued, running, stopping, unresponsive, completed, failed, or stopped. The app draws the first four as working, unless the run is *waiting* or *retrying*.

**Reply.** The text the agent writes for the user in a turn. Thinking and tool calls are *steps*, not the reply.

**Step.** One piece of a run's work shown in the transcript: a thought, a tool call, or text between them. Steps next to each other fold into a *step group* with one line that says what they did.

**Path.** The messages and replies from a chat's start to its latest entry, which is what the transcript shows. Editing an earlier message starts a new *branch*, and the path then follows it.

**Branch.** One of several versions of a chat that part at an edited message. The old branch is kept, and the user can go back to it. A git branch is always written "git branch" where the two could be confused.

**Draft.** Text, files, and references in a composer that haven't been sent. Each chat has its own. The draft of a chat that doesn't exist yet is listed in the sidebar as a draft row.

**Compaction.** A summary that stands in for everything before it when the agent is next asked something. The transcript keeps the earlier messages and shows a marker. The user can ask for one, and a run can make one in the middle of its work.

## Who answers

**Answerer.** Who a chat is with: *Chat*, *Nyte's harness*, *Claude Code*, *Codex*, or an *ACP agent*. It is chosen on the new chat screen.

**Chat (the answerer).** Nyte's harness with tools that only read. Written "the Chat answerer" to keep it apart from a chat.

**Nyte's harness.** Nyte's own agent, which works with any model provider the user has signed in to. The app labels it with the computer's name.

**ACP agent.** An agent Nyte runs through the Agent Client Protocol, such as OpenCode or Antigravity.

**Provider.** A service that offers models, or an agent that brings its own. A provider can be signed in, signed out, or missing.

**Subagent.** A chat another chat's agent started. Its parent either waits for it or leaves it in the background. It ends by sending its parent a *report*.

**Side chat.** A chat about another chat, opened beside it, that can read but not change anything. It never reports to the chat it is about, and a stop of that chat doesn't stop it.

## Sending

**Steer.** To send a message into the run that is going. It joins at the run's next step, without stopping it. Some models can't be steered.

**Queue.** To send a message that waits for the run to end and then starts the next one.

**Waiting message.** A steer or a queued message that has not landed. The user can still edit, move, or remove it.

**Land.** A message lands when it becomes part of the chat's path. After that it can be changed only by *editing* it, which starts a branch.

**Held.** Waiting messages are held after a stop: they stay until the user sends another message, chooses Send Now, or edits a message.

## States a chat shows

**Working.** A run is going and needs nothing from the user.

**Waiting for you.** The chat, or a subagent below it, has asked a question, a secret, or an approval that is still open. The sidebar's status view calls the group "Needs You".

**Retrying.** The provider failed and the run will try again by itself. The live row counts down to the next attempt.

**Unresponsive.** A run that was told to stop and has not confirmed it after 10 seconds. Stopping it again forces it.

**Settled.** The user is done with the chat for now. It is marked read and stays in the sidebar. In the status view it moves to the Settled section. Its next run makes it an ordinary chat again.

**Archived.** Out of the sidebar's lists. An archived chat goes on working, and comes back by itself when its run fails or it asks something.

**Unread.** A chat that finished something the user has not looked at. The transcript marks the place with a New divider.

## What ends or interrupts a turn

**Stop.** The user ends the run, with the Stop button or Escape. It also ends the subagents the run waits on.

**Take back.** What a stop does to a run that has answered nothing: the message leaves the chat and returns to the composer.

**Force.** A stop that kills the agent's processes instead of waiting for it. Offered only for an unresponsive run.

**Fail.** The run ended with an error it could not get past. The turn ends with a failure notice, which can offer one way out.

**Cut off.** A tool call or a run that ended because the server went away, not because anyone stopped it.

**Resume.** A run that was cut off goes on when the server is back, as the same run.

**Pause.** What the server does to runs while the Mac sleeps or the network is not back. Paused runs resume by themselves.

## Asking the user

**Question.** An agent's question with choices, answered in the question card or in the user's own words in the composer. One card can hold several questions.

**Secret.** A key, token, or password an agent asked for. The agent is given the place of a private file, never the text.

**Approval.** An agent's request for permission or a sign-in. The run waits for the answer.

**Dismiss.** To close a question without an answer. A secret is *declined* and an approval is *denied*.

## Places

**Main window.** The window with the sidebar, the chat panes, and the workbench. There can be more than one.

**Pane.** One of up to 6 areas of a window, each showing one chat or draft. The *focused pane* is the one whose chat the sidebar, the title, and the workbench follow.

**Composer.** The field a message is written in, and the controls around it.

**Tray.** A list between the transcript and the composer: queued messages, subagents, or terminals.

**Workbench.** The panel beside the chats, with tabs for the editor, changes, browser, terminals, side chats, and canvases. Closed, it leaves the *rail*, a narrow column with the chat's state and buttons that open tabs.

**Canvas.** A chart, table, or view an agent drew, live in the transcript. It keeps every version, and what the user set in it.

## Workspace

**Home.** The choice of no folder for a chat.

**Workspace.** The folder a chat works in.

**Project.** A sidebar group: a repository, with the chats in its folder and in its worktrees.

**Worktree.** A copy of a repository's files in a folder of its own, made for one chat so its edits don't touch the user's.

**Trusted.** A folder whose own skills and tools the user has allowed. A folder is untrusted until the user says otherwise. Trust doesn't limit what an agent can do in it.

**Unsaved.** Text of a file that differs from the file on disk. The server holds it, and every window with the file open shares it.

## Server and clients

**Server.** The program on the user's Mac that keeps every chat and runs every agent. Nyte starts it, and quitting Nyte stops it.

**Client.** Anything connected to the server: a window, the terminal client, a script, or the iPhone app.

**Away.** The server can't be reached and the client is trying again.

**Job.** A command an agent started that goes on after its run has moved on or ended. It appears in the Terminals tray and reports to its chat when it ends.

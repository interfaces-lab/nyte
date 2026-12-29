package chats

import (
	"cmp"
	"context"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/required"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

type Folders interface {
	Snapshot(ctx context.Context, folder string) string
	Keep(ctx context.Context, folder, path string, content []byte) string
	Tree(ctx context.Context, folder string, files map[string]string) string
	ReadText(folder, path string) (string, error)
	Worktree(ctx context.Context, folder, name, branch, from string) (string, error)
	MainFolder(ctx context.Context, folder string) (string, error)
}

type Reviewer interface {
	Written(ctx context.Context, chat id.Chat, path string, oldText, newText *string)
}

type Resources interface {
	Instructions(ctx context.Context, folder string) (resources.Instructions, error)
	AgentTrust(ctx context.Context, folder string) (trusted bool, distrust []string, err error)
}

type Catalog interface {
	Check(model store.Model) error
	Starting(chosen store.Default, listings []store.Listing, disabled []string) store.Default
}

type Options struct {
	Store     *store.Store
	Folders   Folders
	Version   string
	Catalog   Catalog
	Resources Resources
	Trees     *tree.Ledger
	Outputs   string
	Review    Reviewer
	Asking    func(run id.Run) bool
	ToolInput func(ToolInput)
	ReplyText func(ReplyText)
	Present   func(tool string) (ToolView, bool)

	Optional Optional
}

type Optional struct {
	After func(time.Duration) <-chan time.Time
	// StopJob ends a command an agent left running in a terminal.
	StopJob func(ctx context.Context, job id.Terminal) error
	// Ended is told each run that ended after an engine held it, once the
	// run is saved as ended and its folder's after snapshot is taken. It
	// must not block: a run's end waits for it.
	Ended func(Ended)
}

type Chats struct {
	store     *store.Store
	folders   Folders
	version   string
	catalog   Catalog
	resources Resources
	trees     *tree.Ledger
	outputs   string
	reviewer  Reviewer
	asking    func(run id.Run) bool
	toolInput func(ToolInput)
	replyText func(ReplyText)
	toolView  func(tool string) (ToolView, bool)
	after     func(time.Duration) <-chan time.Time

	mu      sync.Mutex
	working map[id.Run]*working
	// harnesses are the NYTE_TREE tags of the harnesses engines held runs with,
	// each with its chat. One works on with no run once its run let go of it.
	harnesses map[string]harness
	// started is what chats.create last asked of each chat no run was claimed
	// of, so that a resend undoes nothing the owner set since.
	started map[id.Chat]store.Chat
	stopJob func(ctx context.Context, job id.Terminal) error
	ended   func(Ended)
	// settling are the runs being saved as ended, which Close waits for: a
	// stopped one is saved before the snapshot of what it left.
	settling sync.WaitGroup
	views    map[viewKey]*view
	viewers  map[id.Chat]*viewers
	lists    map[int]*listView
	failed   map[id.Chat]id.Run
	// unreleased are the messages stops took back that no client has in a draft
	// yet, and giving counts the clients at work on giving a run's back.
	unreleased     map[id.Chat][]store.Unreleased
	giving         map[id.Run]int
	workingChanged chan struct{}
	sleep          sleep
}

type harness struct {
	chat  id.Chat
	holds int
}

type createParams struct {
	api.Object
	ID       id.Chat         `json:"id"`
	Title    string          `json:"title,omitzero"`
	Folder   string          `json:"folder,omitzero"`
	Model    *store.Model    `json:"model,omitzero"`
	Thinking store.Thinking  `json:"thinking,omitzero"`
	SideOf   *id.Chat        `json:"side_of,omitzero" jsonschema:"the chat to start a side chat beside"`
	Tools    []ToolKind      `json:"tools,omitzero" jsonschema:"the tool kinds the chat's runs may use; every kind when left out"`
	Worktree *worktreeParams `json:"worktree,omitzero" jsonschema:"run the chat in a new work tree of folder's repository, on a new branch"`
}

type worktreeParams struct {
	api.Object
	Branch string `json:"branch,omitzero" jsonschema:"the new branch; nyte/ and the last 8 characters of the chat's ID when left out"`
	From   string `json:"from,omitzero" jsonschema:"the branch or commit the new branch starts at; folder's HEAD when left out"`
}

type chatParams struct {
	api.Object
	Chat id.Chat `json:"chat"`
}

type updateParams struct {
	Pinned *bool `json:"pinned,omitzero"`
	api.Object
	Chat     id.Chat        `json:"chat"`
	Title    string         `json:"title,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
}

type helloParams struct {
	api.Object
	Version string `json:"version"`
}

func New(opts Options) (*Chats, error) {
	if err := required.Check(opts); err != nil {
		return nil, err
	}
	after := opts.Optional.After
	if after == nil {
		after = time.After
	}
	return &Chats{
		store:          opts.Store,
		folders:        opts.Folders,
		version:        opts.Version,
		catalog:        opts.Catalog,
		resources:      opts.Resources,
		trees:          opts.Trees,
		outputs:        opts.Outputs,
		reviewer:       opts.Review,
		asking:         opts.Asking,
		toolInput:      opts.ToolInput,
		replyText:      opts.ReplyText,
		toolView:       opts.Present,
		after:          after,
		working:        map[id.Run]*working{},
		harnesses:      map[string]harness{},
		started:        map[id.Chat]store.Chat{},
		stopJob:        opts.Optional.StopJob,
		ended:          opts.Optional.Ended,
		views:          map[viewKey]*view{},
		viewers:        map[id.Chat]*viewers{},
		lists:          map[int]*listView{},
		failed:         map[id.Chat]id.Run{},
		unreleased:     map[id.Chat][]store.Unreleased{},
		giving:         map[id.Run]int{},
		workingChanged: make(chan struct{}),
	}, nil
}

func (c *Chats) offered(model *store.Model) error {
	if model == nil {
		return nil
	}
	return c.catalog.Check(*model)
}

func (c *Chats) Methods() []api.Method {
	const ids = " The caller makes the ID, and it is what makes a resend safe: a call that names an ID already used answers as the first one did and changes nothing."

	return []api.Method{
		api.Define("chats.create", "Start a chat with the ID given. folder is the absolute path its tools run in; without one it has none. model names the model that answers, by its provider and its ID there, and thinking how hard it thinks; models.list names the providers and their models, and the provider decides which engine answers. A model the engine doesn't offer is refused, and a chat that leaves one out follows the server's default, which models.set_default sets. A chat without a title takes one from its first message. tools names the tool kinds the chat's runs may use, kept for the chat's life and given to the chats its agents start and to its forks; without it, or with every kind, they may use every kind, including kinds added later. tools.list offers a run only the tools of those kinds, a call to any other is refused, and chats.read and the chat's rows report them. The ID of a chat that was deleted is refused as a conflict. A chat that has no message yet can be created again under its ID with another folder, model, thinking level or tools, and takes them; a resend of the same call leaves what was changed since as it is. With side_of, the chat is a side chat of that chat, to ask about it without interrupting it: it runs in that chat's folder, with that chat's model and thinking level unless given, and lists as its child, with side in its rows; its runs are told that chat's path as it stood when the side chat was made, as an instruction. Its tools are the kinds that only read (read, list, search, fetch, render and script), whatever tools says, so it can't change files, run commands, ask the owner or start agents. It never reports to that chat, a stop of that chat doesn't reach it, and deleting that chat deletes it. A side chat of a side chat is refused. With worktree, the server first makes a linked work tree of folder's repository on a new branch, worktree.branch, which starts at worktree.from, and the chat's folder is the same folder inside it. It starts clean: none of folder's uncommitted changes go with it. A worktree git can't make is refused with what git said, and so is worktree with side_of. Deleting the chat leaves the work tree and its branch."+ids, c.create, api.Repeatable, api.Ordered),
		api.Define("chats.update", "Set pinned to pin or unpin the chat. Change a chat: give it another title, another model or another thinking level, whichever are given. A model or thinking level takes effect with the chat's next run; the run that is going keeps what it was claimed with.", c.update, api.Ordered),
		api.Define("chats.title", "Give a chat the title the engine wrote for it, such as a model's name for what it is about, in place of the one its first message gave it. Only that title is replaced: a chat the owner renamed, one made with a title, one the engine titled already and a chat an agent started keep theirs, and titled says false. runs.claim says untitled when a chat's title could still be replaced. The title is one line.", c.title),
		api.Define("chats.list", "Use query to match text in titles before paging. Read a page of the list of chats, newest change first: up to 50 chats no agent started, within 48 KB, or with parent, 50 of the chats that chat's agents started and its side chats. Pass the last row's sequence and id as before for the next page; more says there is one. Archived chats are left out; with archived, the page lists them instead. With parent and side, only its side chats are listed. To show more of the chats chats.watch follows, call it again with a larger limit instead: a chat that changes moves to the top, and pages read beside the watch go stale.", c.list, api.Repeatable),
		api.SnapshotStream("chats.watch", "Follow the list of chats. Every event is a full snapshot of the top window: replace what you hold with it. chats holds the newest non-archived chats no agent started, limit of them, 50 unless given and at most 1000, newest change first, within 48 KB for every 50 asked, and more says older ones are left. After them come the chats an agent started and the side chats whose run is going, up to 50. pinned lists the pinned chats no agent started, up to 50, so a pin stays in view when it falls off the page. The going chats and pinned share a further 48 KB, so they never crowd out the newest chats. To show more, call again with a larger limit. A row says what names the chat and where it is, its newest run's status unless that run completed, how many messages wait in its inbox, archived when it is, and unread when the assistant's message, a tool result or a compaction landed, or a run ended, after the chat's read marker, which chats.mark_read moves, retrying while its going run waits out a provider error before it tries again, tools, the tool kinds its runs may use, when they may not use every kind, model, the model its next run answers with unless it follows the server's default, started_at, when its going run started, activity, on a chat an agent started, what that run is doing now: its latest open call, with the tool's name, label and tool as a step has them and its input when small, or that it is thinking or writing its reply, error and failure, what ended its newest run when that failed, and new while it has never run. Archived and deleted chats leave the snapshot; chats.list with archived lists archived chats. Cancel the request to stop.", c.watchList, api.Repeatable),
		api.Define("chats.archive", "Archive a chat, or bring it back with archived false. An archived chat leaves the list chats.list and chats.watch show but goes on working: a run that is going goes on, and messages sent to it are delivered. It comes back by itself when its run fails, or when it or a chat it started asks the owner something. chats.list with archived lists the archived chats. Archiving a chat already archived, or bringing back one that isn't, changes nothing.", c.archive, api.Repeatable, api.Ordered),
		api.Define("chats.settle", "Settle a chat the owner is done with for now: it is marked read, and its row says settled until its next run starts. It stays in the lists. A chat with a run going is refused as a conflict, and a chat that has never run is left as it is.", c.settleChat, api.Repeatable, api.Ordered),
		api.Define("chats.delete", "Delete a chat for good: its entries, runs and inbox, the chats its agents started and theirs, and the reports those left waiting in other chats' inboxes. Terminals it started keep running, belonging to no chat, and so do the commands its agents left running. A chat with a run going, or with a subagent whose run is going, is refused as a conflict: stop the run first, or pass stop. With stop, everything working in the chat and in the chats below it is stopped at once, and then they are deleted: their runs, as runs.stop would but with no message taken back, those that start meanwhile, and the commands, workflows and jobs their agents left running. A run whose engine doesn't confirm the stop within 10 seconds is stopped by force, as runs.stop with force does. Terminals the owner opened keep running. Deleting a chat already deleted answers as the first did, and its ID is never used for a chat again.", c.deleteChat, api.Repeatable, api.Ordered),
		api.Define("chats.mark_read", "Mark a chat read for every client: all it has done so far, or with sequence, a row's sequence from chats.list or chats.watch, what it had done when that row was sent, so what it did after stays unread. The marker only moves forward, so a mark that comes late or twice changes nothing. A chat's rows then carry unread again once the assistant's message, a tool result or a compaction lands, or a run ends.", c.markRead, api.Repeatable),
		api.Define("chats.read", "Read the latest turns.watch snapshot. Set full_inbox to read the waiting messages in this window without clipping, for editing.", c.read, api.Repeatable),
		api.Define("chats.unwatched", "Wait until no client follows this chat with turns.watch, so the engine can release an idle session. Answer immediately when nobody is watching.", c.unwatched, api.Repeatable),
		api.Define("chats.changes", "Say what the whole chat changed. before and after are snapshots for git.changes and git.patches that hold only the files the agent wrote on the chat's path, as each was before its first write and after its last. They are absent when it wrote none, or none in the folder's repository. runs lists every run on the path, oldest first, so a client that holds only the latest ones can number them.", c.changes, api.Repeatable),
		api.SnapshotStream("turns.watch", "Follow one chat. Every event is a full snapshot of the chat and its latest turns: replace what you hold with it. A turn is one of the owner's messages on the chat's path and the work that answered it, up to the next message: the message's text, at most 8 KB, with clipped its whole length when longer; branch, its place among the messages an edit made beside it, with prev and next the entry to pass to chats.move to take up the branch before or after it where it was left; work, how many of the assistant's messages and tool results it took, how many results didn't end ok, and while it is the latest turn its latest call as a line; and answer, the turn's last entry when that is the assistant's message without tool calls, at most 16 KB. A compaction chats.compact asked for is a turn of its own, named by the compaction's entry: it has no text, compacted in its work, and the summary as its one step, so the turn before it keeps its answer and run; a compaction a run saved in the middle of its work is a step of that run's turn. Each turn carries its steps, the latest page of them as work.list sends it, brief with brief, and earlier_steps when older ones are left: read those with work.list, a clipped text whole with entries.read, and older turns with turns.list, passing earlier, which names the oldest turn sent when there are older ones. Each snapshot holds up to 20 turns or 64 KB of them, not counting their steps. The call then keeps the turn it began at: while that turn stays on the chat's path, every event starts there, up to 40 turns or 128 KB, so pages read with turns.list before earlier still join the snapshot without overlap. When earlier changes they no longer join it: drop them. runs are the runs the turns belong to: status, error, times, usage, every response's tokens and cost added up, and the change card's first 10 files with how many more there are and every file's lines summed; before and after on the card are trees to pass to git.changes and git.patches to review what the run left changed. before and after on a run name the folder when it was claimed and when it ended. The going run says what it is waiting on in waiting: on owner while a question, secret or permission it asked waits for the owner's answer, or on subagent while a call waits for a subagent's run, with the subagent's chat and title; and in retry, the provider error it is waiting out, the attempt that failed and when the next starts. A run that failed on quota says in resets_at when the provider said the quota resets, when its engine was told. A run marked partial goes on past the chat's path, which was moved back into it, so it has no status and shows no ending. head is the entry the path ends at. context on the chat is how many tokens the latest response on the path took in all, to show against its model's context_window; it is absent from a compaction until the next response. inbox holds the first 10 waiting messages in the order they are delivered, which inbox.move changes, each text at most 1 KB, waiting how many there are, and waiting_ids the ID of every one in the same order, so a client finds a message it sent though it is past the first 10. live is the run's unsaved work: the reply being written, thinking and tools' output, and a named tool's input; with brief, thinking and tools' output carry only their kind. A compaction item says the run is summarizing the chat: a run chats.compact started has one from the moment it is admitted until its compaction lands, and a run that compacts in the middle of its work has one while its engine shows it. A tool's item is named by its call's ID and a reply's by the engine's, which can be the same: tell them apart by kind. live always lists every active item whole, capped to 16 KB in all, with offset naming where an item's tail starts when longer than its remaining budget. An event without live means none is left. Cancel the request to stop.", c.watch, api.Repeatable),
		api.Define("turns.list", "Read the page of turns before one on the chat's path, as turns.watch has turns, steps included, brief with brief: before is a turn's id, such as earlier from turns.watch or from a page before. It holds up to 20 turns or 64 KB of them, oldest first, and earlier when older ones are left, and the runs they belong to. A turn no longer on the chat's path, because it was edited or moved since, is refused as a conflict. head is the chat's.", c.turns, api.Repeatable),
		api.Define("entries.read", "Read one entry of a chat whole: a message or tool result with all its text, as the chat's tree keeps it, but without signatures. Use it for a text turns.watch or work.list clipped.", c.entry, api.Repeatable),
		api.Define("work.list", "Read a turn's work once: the first event work.watch would send, brief when asked, as a plain result. Pass a page's earlier as before to read the steps before that step.", c.work, api.Repeatable),
		api.SnapshotStream("work.watch", "Follow the work of one turn on the chat's path. Every event is a full snapshot of the turn's latest steps, up to 96 KB, oldest first, with earlier, the first step's key, when older ones are left: replace what you hold with it. A step is one piece of the work, named by key: text or thinking the assistant wrote, at most 2 KB, a compaction's summary, at most 2 KB, or a tool call, keyed call: and its ID, with its name and label, a line saying what it does, its input when that takes at most 2 KB, child, the chat it delegated to or works with, from the moment it does, and once its result has landed result, the result's entry, outcome, at most 2 KB of its output and the files it wrote with their lines. clipped is a text's whole length when it was cut; read it whole with entries.read. The turn's answer is its last step. Pass brief to read the work as a transcript draws it, by what each call was and how it ended: a tool call's step then has no output, files or images, and of the calls made inside it only those that delegate, so a page holds many more steps. live is as turns.watch has it, brief with brief, and only while the turn is the chat's latest. When the chat was edited or moved so the turn is off the chat's path, the call is refused as a conflict. Cancel the request to stop.", c.watchWork, api.Repeatable),
		api.Define("entries.list", "Read the outline of a chat's tree, to show its branches and move between them: each of the owner's messages and the assistant's messages with text and no tool calls, oldest first, as its first line, at most 120 bytes, under the nearest earlier one, so the tree branches where the chat was edited or moved. on_path marks the chat's path. Pass a node's id to chats.move to continue from it.", c.tree, api.Repeatable),
		api.Define("chats.send", "Send a message. On an idle chat it lands at once and starts a run. While a run is live it waits in the inbox: a steer (the default) joins the run at its next step, and a queued message waits for the run to end. A message keeps its ID when it lands as an entry. Sending to a chat whose inbox is held lifts the hold. files are files on the server's host to send with the text, or without it: each path absolute, or relative to the chat's folder. A client on another host uploads a file with PUT /api/attachments first and sends the path it answers. Each must be a regular file the server can read when the message is sent, or the message is refused, naming the path. The message lands as its text part followed by a file part for each file, which carries its absolute path, its name, its media type and its size; a message waiting in the inbox carries its files the same way. GET /api/attachments serves the bytes of a file part."+ids, c.send, api.Repeatable, api.Ordered),
		api.Define("chats.edit", "Replace one of your messages: the new message becomes a sibling of the old one, the chat continues from it and a run starts. A run that is live is stopped first, as runs.stop would, except that it takes nothing back and starts nothing waiting. The old branch stays. Editing a chat's first message starts another root, an entry with no parent. Messages waiting in the inbox stay, and are delivered after the new run. files are as chats.send takes them. model and thinking, when given, become the chat's, as chats.update sets them, and answer the new run; an edit that is refused changes neither."+ids, c.edit, api.Repeatable, api.Ordered),
		api.Define("chats.move", "Continue the chat from any of its entries, which makes that branch the transcript. It needs an idle chat: stop the run first. An entry that would leave a tool call without its result is refused; move to one after the results.", c.move, api.Ordered),
		api.Define("chats.fork", "Start a chat with the ID given as a copy of another chat's path: its entries from the first message to entry, or to its head without one, with the runs they belong to, in the same folder with the same model and thinking level, and its title marked as a copy. The copy is a chat of its own, its tree only the path copied: what happens in one doesn't reach the other, and messages waiting in the inbox stay with the chat. An entry that is part of a run still going is refused, and so is one that would leave a tool call without its result. The ID of a chat that was deleted is refused as a conflict."+ids, c.fork, api.Repeatable, api.Ordered),
		api.Define("chats.compact", "Have the engine summarize the chat so far, so a chat that is filling its model's context window can go on: the engine is given a run that does nothing else, with compact in its claim, and the summary lands as a compaction entry with the ID given, which a model is given in place of every entry before it. instructions say what the summary should keep or focus on. It needs a chat with no run going: while one is, the call is refused as a conflict, so finish or stop the run first. Nothing joins a compaction: a message steered while it is going waits in the inbox, and once it ends, the steers waiting land together in the next run, as they would after any run. The call answers once the compaction has landed, with its entry, or fails with why it didn't: the engine failed or ended without saving it, or it was stopped. The caller makes the ID, and it is what makes a resend safe: a call that names an ID already used follows that compaction and answers as the first one did.", c.compactChat, api.Repeatable),
		api.Define("inbox.remove", "Take a waiting message out of the inbox. Removing one that was already removed answers as the first removal did and changes nothing, so it is safe to send again.", c.removeFromInbox, api.Repeatable),
		api.Define("inbox.deliver", "Deliver a held inbox: start the next run from it, as the end of a run would. Nothing starts when a run is live or nothing waits, so calling it again is safe.", c.deliverInbox, api.Repeatable),
		api.Define("inbox.edit", "Change a message waiting in the inbox: text and files replace its own, as chats.send takes them, and delivery, when given, says whether it steers or waits for the run to end. It keeps its ID and its place. A message that has already landed is refused as a conflict; change it with chats.edit.", c.editWaiting, api.Repeatable, api.Ordered),
		api.Define("inbox.move", "Move a waiting message to another place in the inbox: just before the waiting message before, or last without one. The inbox is delivered in its order: the steers together, or else the first message. A message that has already landed is refused as a conflict.", c.moveWaiting, api.Repeatable, api.Ordered),
		api.Define("inbox.release", "Say that a client has put messages a stop took back in a draft that it keeps, so the chat no longer holds them for one. Until then every read of the chat has them in withdrawn, also after a restart of the server. Releasing them again changes nothing.", c.releaseWithdrawn, api.Repeatable),
		api.Define("runs.stop", "Stop a run of the chat, queued or going, and answer once it has stopped. run names it: a run that has already ended isn't stopped again, and the run after it isn't stopped, so a Stop that arrives late or is sent twice changes nothing. The run takes no more writes from its engine at once and reads stopping while the server interrupts it and the runs of the subagents it waits on, all at once: their claims end, which tells each held harness to stop, and the processes of the tools the server runs end. It reads stopped once every hold is released and those processes have exited; its after snapshot comes later. A run still stopping after 10 seconds reads unresponsive, with the reason as its error, and the call answers conflict; a release that comes later still stops it. With force, the server doesn't wait for the engine: it kills every process under the NYTE_TREE tags the run's holds and those subagents' holds named, ends those holds, and answers once the processes are gone, and the run reads stopped with an error that says it was forced. Subagents in the background go on, and each reports to the chat when it ends. Work on other machines, such as a model's response or a remote MCP server, is out of Stop's reach. Text the run was showing through runs.progress and hadn't saved is saved as its last message, so what was read stays. A tool call left open gets a result with the outcome unknown, and a tool the server was running gets the outcome stopped. A run that answered nothing, having saved nothing past the owner's messages and shown no text, is taken back: the run and those messages leave the chat, its path ends where it did before them, and the call answers with them in withdrawn, followed by the steers the owner sent to join the run, for the client to put back in its composer. With keep, the chat holds them until inbox.release, and shows them to other clients once the caller's connection is gone; without it, the answer releases them. A resend of their IDs changes nothing. When the run did answer, the steers the owner sent start the next run at once. Whatever else waits is then held, and the chat says so, until inbox.deliver, until another message is sent, or until an edit starts a run. A subagent's run is never taken back, and a Stop that answered conflict takes nothing back and holds every waiting message.", c.stopRun, api.Repeatable),
		api.Define("runs.retry", "Go on with the chat's newest run after it failed: the same run goes back in the queue and is claimed again from the entries it saved, with the chat's model as it is now. A reply it was cut off in is removed from the chat, and one the engine saved whole stays; an external agent keeps both, and goes on from them. The run's created_at is then the time of the retry. A held inbox stays held, also once the run completes. A run that is queued or going already isn't changed. A run that didn't fail, isn't the newest, or that the chat has moved away from is refused as a conflict, and so is a subagent's.", c.retryRun, api.Repeatable),
		api.Define("engine.hello", "Say that this engine is the server's own, once after connecting. version is the engine's and must be the server's, which server.version reports: the two ship together, and an engine of another version is refused as denied. What the engine offers it says with engine.publish.", c.hello),
		api.Stream("runs.claim", "Take the oldest queued run and hold it. Messages steered while it waited land first, so the history is complete. The call sends one event with the run, its chat and its history: the chat's path from its latest compaction on, which a model is given in place of every entry before it, or from the run's message when the run compacted after it; and with the model and thinking level to answer with: the chat's own, or for what the chat leaves out the default models.list names, and absent when neither names one. instructions are what the chat's folder, the owner's home and the extensions registered now add to the system prompt, as catalog.watch says where a folder's are found: sections, each placed by its order among the engine's own and wrapped in a tag of its order and ID such as <0010-project-context>, with each extension's prompts named by the extension and the prompt's ID; system, the text of .nyte/SYSTEM.md, which replaces every section; and append, the text of .nyte/APPEND_SYSTEM.md, which goes after them. It then stays open and answers with the run once it has been asked to end, so a Stop reaches the engine at once. Only the connection holding the claim can write to the run. If the call is canceled or its connection closes first, the run fails as interrupted and the chat's next waiting message starts. When the server stops under a running run that has no tool call open, the run goes back in the queue and is claimed again from the entries it saved, with the before its first claim took; one with a call open fails as interrupted, and the call's outcome is unknown. While the machine sleeps no run is handed out, and a running run with no tool call open is let go: the claim answers, its writes are refused as ended, and when the machine wakes it goes back in the queue to be claimed again from the entries it saved. One with a call open keeps its claim until the call's result is saved, and is let go then. With wait, the call waits for a run to be queued; without it, it answers with no run when none is waiting. untitled says the chat still has the title its first message gave it, which chats.title can replace.", c.claimRun),
		api.Stream("runs.continue", "Start and hold a continuation run on an idle chat, so an external engine can record detached work without inventing a user message. Refused as a conflict if the chat moved past after, when given, is held, or already has a live run. Continuation runs are marked external and never requeued after a restart.", c.continueRun),
		api.Stream("runs.delegate", "Start and hold a run for a subagent that the agent of chat runs inside itself, as Claude Code and Codex do, so the subagent has a chat of its own that shows its work. The chat is made below the given one, with task as its first message, and the call sends one event as runs.claim does. The engine records the subagent's messages and calls in the run and ends it with runs.finish. A background subagent's report then goes to the parent chat as a message, unless told says its agent has it. runs.stop on the subagent's run ends the claim, which tells the engine to stop that subagent alone, and stopping the parent's run ends only the subagents its calls wait on. No later server can take the run up again: one the server's stop cuts off fails as interrupted, which a background one's parent chat is told.", c.delegateRun),
		api.Stream("runs.hold", "Hold an external work lease on a claimed run before starting side-effecting external work. Marks the run external, so a stopping server cuts it off instead of pausing it, and emits ready. When the run is claimed again, its claim has cut_off. When runs.stop ends the run's claim and runs.claim answers, interrupt the harness once, and release the hold by canceling this call once the harness has stopped. That release is the stop's confirmation; without one in 10 seconds the run reads unresponsive. If tree is given, the server records that NYTE_TREE tag, so a server that crashed ends it when it starts again, and ends what still carries it after a release or a disconnect. A forced runs.stop kills it and ends this call without a release.", c.holdRun),
		api.Define("runs.report", "Tell a chat that a command its external agent left running has ended. The message joins the chat's run in progress, or starts one, as the end of a job the server ran does. For an agent that doesn't go on by itself when a command ends.", c.reportCommand),
		api.Define("runs.keep", "Say of a run that is stopping that its agent goes on working in the background, on subagents or commands. Releasing the run's hold then ends none of the processes under its tree. Call it before the release. A force stop still kills them.", c.keepRun, api.Repeatable),
		api.Define("runs.outcome", "Save the first outcome of a claimed subagent run while its report awaits delivery. If the claim is lost, the server keeps this outcome and sends the report. End the run with runs.finish once the engine knows whether its parent received the report.", c.recordOutcome, api.Repeatable),
		api.Define("runs.read", "Read a text file in the claimed run's folder as it is on disk, refusing paths outside the folder, binary files, or missing files. line is 1-based and limit caps the number of lines returned.", c.readFile, api.Repeatable),
		api.Define("runs.progress", "Show work the run hasn't saved yet: the text or thinking of the reply being written, a retry notice, a compaction, or the output of a tool the engine is running. A compaction's item says the run is summarizing the chat before it goes on; its text can be empty, and it is gone once runs.compact saves the summary. A retry notice replaces any earlier notice; give it attempt, the attempt that failed, and until, when the next starts, and its text says why, so the run shows it is retrying. A tool the engine runs before it saves the call, as an external harness does, is shown from the start by giving its item name, the tool's name, and input: text can then be empty, and turns.watch and work.watch carry the item with its name, label and tool, as a step has them, until its result is recorded. The first text or thinking after it replaces the notice and the previous draft. text is added to the end of the item named by item: an ID of the engine's choosing, or the call's ID for a tool. Nothing is saved and no cursor moves; turns.watch carries the items as live. Text and thinking are gone from it in the same event that brings the next entry, so call runs.append as before; a tool's output is gone once its result is recorded. Send text in batches a few times a second, not one call per token.", c.progress),
		api.Define("runs.append", "Add the assistant's message after the chat's latest entry: its text, thinking and tool_call parts, in the order the model produced them. A tool_call part carries the model's id for the call, the tool's name and its input. signature holds whatever the provider needs back with a part; the server keeps it as it is. usage is what the response took: its tokens and its cost, kept with the message and added to the run's. Every call needs a result before the next message, so appending with a call still open is refused."+ids, c.appendRun),
		api.Define("runs.spend", "Add tokens and cost to a claimed run that no message carries, such as what an agent reports once its turn is over and it wrote nothing more. Give what a response took with its message, in runs.append, instead.", c.spend),
		api.Define("runs.compact", "Save a compaction after the chat's latest entry: the engine's summary of the chat so far, which a model is given in place of every entry before it, so a chat that has outgrown its model's context window can go on. The entries before it stay in the chat, and turns.watch carries the compaction as an entry with the role compaction, to show where the chat was shortened. Compacting with a tool call open is refused."+ids, c.compactRun),
		api.Define("runs.result", "Record the result of a tool call the engine ran itself, after the chat's latest entry: its text and its outcome, ok unless given. A text longer than 64 KB is cut to 64 KB ending with a note naming a file that holds it whole, which the result carries as its second part, a file part, and the attachments path serves. edits are the files it wrote, each with its absolute path and its whole text before and after as old_text and new_text, leaving out old_text for a file it made and new_text for one it removed; they become the result's edit records, and the run's change card. Each call takes one result; recording one again answers with the first. A call the server is running through tools.call takes its result from there. A call still open when its run ends gets a result with the outcome unknown from the server, because nothing saved whether the tool ran.", c.recordResult),
		api.Define("runs.attachment", "Read a file sent to the run's chat, to give it to a model: its bytes as base64 and its media type as they are now. path is a file part's path, of any entry of the chat or of a message waiting in its inbox; any other path is refused. Only the connection holding the run's claim can read. A file larger than 20 MB is refused.", c.readAttachment),
		api.Define("runs.wait", "Wait until steered messages can join the run, or the run ends, without landing them so the engine can save its text first.", c.waitRun, api.Repeatable),
		api.Define("runs.take", "Between steps, take the messages steered into the run: they land after the chat's latest entry. While a tool call is open nothing lands, so a call and its result stay together. Returns the entries after the given one on the run's branch, so a retry misses nothing.", c.takeRun),
		api.Define("runs.finish", "End a claimed run: completed, or failed when an error is given, then start the chat's next waiting message. After the failures quota, auth and context_window, which the next message would only meet again, what waits is held instead, as after a stop, until inbox.deliver or another message. With failure quota, resets_at says when the provider said the quota resets. Completing with a tool call still open is refused. The call answers once the tools the server was running for the run have exited. A run that is stopping or has ended is returned as it is.", c.finishRun),
		c.usageMethod(),
	}
}

func (c *Chats) create(ctx context.Context, _ api.Owner, p createParams) (api.None, error) {
	if p.SideOf != nil && p.Worktree != nil {
		return api.None{}, apiErr(api.CodeBadRequest, "chats.create: a side chat runs in its chat's folder, so it takes no worktree")
	}
	if p.SideOf != nil {
		return c.createSide(ctx, p)
	}
	if p.Folder != "" && !filepath.IsAbs(p.Folder) {
		return api.None{}, apiErrf(api.CodeBadRequest, "chats.create: folder is %q; give an absolute path", p.Folder)
	}
	if size := jsonSize(p.Folder); size > folderLimit {
		return api.None{}, apiErrf(api.CodeBadRequest, "chats.create: folder takes %d bytes written out; a folder takes at most %d", size, folderLimit)
	}
	project, err := c.projectOf(ctx, p.Folder)
	if err != nil {
		return api.None{}, err
	}
	if p.Worktree != nil {
		if err := c.worktreeAllowed(ctx, p); err != nil {
			return api.None{}, err
		}
		branch := cmp.Or(p.Worktree.Branch, WorktreeBranch(p.ID))
		folder, err := c.folders.Worktree(ctx, p.Folder, p.ID.String(), branch, p.Worktree.From)
		if err != nil {
			return api.None{}, err
		}
		if project == "" {
			project = p.Folder
		}
		p.Folder = folder
	}
	return c.write(ctx, func(tx *store.Tx) error {
		now := time.Now().UTC()
		chat := store.Chat{ID: p.ID, Title: p.Title, Folder: p.Folder, Project: project, Model: p.Model, Thinking: p.Thinking, Tools: recast[string](p.Tools), CreatedAt: now, UpdatedAt: now}
		made, exists, err := store.GetChat(ctx, tx, p.ID)
		if err != nil {
			return err
		}
		if exists {
			empty, err := neverUsed(ctx, tx, made)
			if err != nil {
				return err
			}
			if !empty {
				if made.Folder != p.Folder {
					return apiErrf(api.CodeConflict, "the ID %s is already used for a chat with another folder; make a new ID for each chat", p.ID)
				}
				return nil
			}
			c.mu.Lock()
			if last, ok := c.started[p.ID]; ok {
				made.Folder, made.Model, made.Thinking, made.Tools = last.Folder, last.Model, last.Thinking, last.Tools
			}
			c.mu.Unlock()
			if startsAs(made, chat) {
				return nil
			}
			chat.Title = cmp.Or(chat.Title, made.Title)
		} else if err := rejectDeleted(ctx, tx, p.ID); err != nil {
			return err
		}
		if err := c.offered(p.Model); err != nil {
			return err
		}
		c.mu.Lock()
		c.started[p.ID] = chat
		c.mu.Unlock()
		if exists {
			return store.RestartChat(ctx, tx, chat)
		}
		return store.InsertChat(ctx, tx, chat)
	})
}

// worktreeAllowed refuses what create would once the work tree and its branch
// were made, which nothing takes back.
func (c *Chats) worktreeAllowed(ctx context.Context, p createParams) error {
	return c.store.Read(ctx, func(from *store.Snapshot) error {
		made, exists, err := store.GetChat(ctx, from, p.ID)
		if err != nil {
			return err
		}
		if !exists {
			if err := rejectDeleted(ctx, from, p.ID); err != nil {
				return err
			}
			return c.offered(p.Model)
		}
		empty, err := neverUsed(ctx, from, made)
		if err != nil {
			return err
		}
		// A chat's work tree is in a folder named after the chat.
		switch {
		case empty:
			return c.offered(p.Model)
		case !strings.Contains(made.Folder, p.ID.String()):
			return apiErrf(api.CodeConflict, "the ID %s is already used for a chat with another folder; make a new ID for each chat", p.ID)
		}
		return nil
	})
}

// neverUsed is of a chat whose first message was refused: it was made, and
// nothing came of it.
func neverUsed(ctx context.Context, from store.Reader, chat store.Chat) (bool, error) {
	if chat.Head != nil || chat.Parent != nil || chat.Side != nil || chat.Fork != nil {
		return false, nil
	}
	if _, ran, err := store.LatestRun(ctx, from, chat.ID); err != nil || ran {
		return false, err
	}
	if more, err := store.HoldsMore(ctx, from, chat.ID); err != nil || more {
		return false, err
	}
	waiting, err := store.Inbox(ctx, from, chat.ID)
	return len(waiting) == 0, err
}

func startsAs(made, asked store.Chat) bool {
	sameModel := made.Model == nil && asked.Model == nil || made.Model != nil && asked.Model != nil && *made.Model == *asked.Model
	return sameModel && made.Folder == asked.Folder && made.Thinking == asked.Thinking && slices.Equal(made.Tools, asked.Tools)
}

// WorktreeBranch is the branch a chat's work tree gets when nobody names one.
func WorktreeBranch(chat id.Chat) string {
	name := chat.String()
	return "nyte/" + name[len(name)-8:]
}

func (c *Chats) projectOf(ctx context.Context, folder string) (string, error) {
	if folder == "" {
		return "", nil
	}
	main, err := c.folders.MainFolder(ctx, folder)
	if main == folder {
		main = ""
	}
	return main, err
}

func (c *Chats) update(ctx context.Context, _ api.Owner, p updateParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}
		if p.Pinned == nil && p.Title == "" && p.Model == nil && p.Thinking == "" {
			return apiErr(api.CodeBadRequest, "chats.update: give a title, pin state, model or thinking level to change")
		}
		if err := c.offered(p.Model); err != nil {
			return err
		}
		if p.Pinned != nil {
			if err := store.PinChat(ctx, tx, p.Chat, p.Pinned); err != nil {
				return err
			}
		}
		if p.Title != "" {
			if err := store.RenameChat(ctx, tx, p.Chat, p.Title); err != nil {
				return err
			}
		}
		return setModel(ctx, tx, p.Chat, p.Model, p.Thinking)
	})
}

// setModel changes the chat's model and thinking level, whichever are given.
func setModel(ctx context.Context, tx *store.Tx, chat id.Chat, model *store.Model, thinking store.Thinking) error {
	if model != nil {
		if err := store.SetChatModel(ctx, tx, chat, *model); err != nil {
			return err
		}
	}
	if thinking == "" {
		return nil
	}
	return store.SetChatThinking(ctx, tx, chat, thinking)
}

func (c *Chats) hello(_ context.Context, _ api.Engine, p helloParams) (api.None, error) {
	if p.Version != c.version {
		return api.None{}, apiErrf(api.CodeDenied, "This server is version %s and takes only an engine of the same version; this one is %s. Start the engine that came with the server.", c.version, p.Version)
	}
	return api.None{}, nil
}

func (c *Chats) write(ctx context.Context, change func(*store.Tx) error) (api.None, error) {
	return api.None{}, c.store.Write(ctx, change)
}

func requireChat(ctx context.Context, from store.Reader, chat id.Chat) (store.Chat, error) {
	saved, found, err := store.GetChat(ctx, from, chat)
	if err != nil {
		return store.Chat{}, err
	}
	if !found {
		return store.Chat{}, apiErrf(api.CodeNotFound, "chat %s doesn't exist", chat)
	}
	return saved, nil
}

func rejectDeleted(ctx context.Context, from store.Reader, chat id.Chat) error {
	if deleted, err := store.Deleted(ctx, from, chat); err != nil {
		return err
	} else if deleted {
		return apiErrf(api.CodeConflict, "the ID %s belonged to a chat that was deleted; make a new ID for each chat", chat)
	}
	return nil
}

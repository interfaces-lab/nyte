package chats

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tree"
)

type Folders interface {
	Snapshot(ctx context.Context, folder string) string
	Keep(ctx context.Context, folder, path string, content []byte) string
	Tree(ctx context.Context, folder string, files map[string]string) string
	ReadText(folder, path string) (string, error)
}

type Resources interface {
	Instructions(ctx context.Context, folder string) (resources.Instructions, error)
}

type Catalog interface {
	Check(model store.Model) error
}

type Chats struct {
	// Trees records the process trees runs.hold names and the commands the
	// broker runs, so a server that crashed ends them when it starts again.
	Trees *tree.Ledger
	// After times how long Stop waits for an engine to confirm; time.After
	// when nil.
	After func(time.Duration) <-chan time.Time
	// Outputs is the folder of attachments, where runs.result keeps a tool's
	// whole output when it is longer than a result holds.
	Outputs string

	store     *store.Store
	folders   Folders
	version   string
	catalog   Catalog
	resources Resources
	tools     Presenter

	mu        sync.Mutex
	working   map[id.Run]*working
	sleep     sleep
	sending   map[id.Entry]chan struct{}
	snapshots snapshotCache
}

type createParams struct {
	api.Object
	ID       id.Chat        `json:"id"`
	Title    string         `json:"title,omitzero"`
	Folder   string         `json:"folder,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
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

type listParams struct {
	Query string `json:"query,omitzero"`
	api.Object
	Before   *Mark    `json:"before,omitzero"`
	Parent   *id.Chat `json:"parent,omitzero"`
	Archived bool     `json:"archived,omitzero"`
}

type watchListParams struct {
	api.Object
	Limit int `json:"limit,omitzero"`
}

type helloParams struct {
	api.Object
	Version string `json:"version"`
}

type Mark struct {
	Sequence store.Sequence `json:"sequence"`
	Chat     id.Chat        `json:"chat"`
}

type Row struct {
	CreatedAt time.Time       `json:"created_at"`
	Pinned    bool            `json:"pinned,omitzero"`
	ID        id.Chat         `json:"id"`
	Title     string          `json:"title"`
	Folder    string          `json:"folder,omitzero"`
	Parent    *id.Chat        `json:"parent,omitzero"`
	UpdatedAt time.Time       `json:"updated_at"`
	Sequence  store.Sequence  `json:"sequence"`
	Status    store.RunStatus `json:"status,omitzero"`
	Waiting   int             `json:"waiting,omitzero"`
	Archived  bool            `json:"archived,omitzero"`
	Unread    bool            `json:"unread,omitzero"`
}

type ListChange struct {
	api.Object
	Pinned []Row `json:"pinned,omitzero"`
	Chats  []Row `json:"chats"`
	More   bool  `json:"more,omitzero"`

	raw jsontext.Value
}

func (c ListChange) EncodedJSON() jsontext.Value { return c.raw }

func (c ListChange) MarshalJSONTo(enc *jsontext.Encoder) error {
	if len(c.raw) > 0 {
		return enc.WriteValue(c.raw)
	}
	type plain ListChange
	return json.MarshalEncode(enc, plain(c))
}

type ListPage = ListChange

const (
	listRows  = 50
	busyRows  = 50
	titleSize = 200
	listBytes = 48 << 10
	listLimit = 1000
)

func New(s *store.Store, folders Folders, version string, catalog Catalog, folderResources Resources) *Chats {
	c := &Chats{store: s, folders: folders, version: version, catalog: catalog, resources: folderResources, working: map[id.Run]*working{}, sending: map[id.Entry]chan struct{}{}}
	c.snapshots.init()
	if s != nil {
		s.OnDelete(c.snapshots.evictChats)
	}
	return c
}

func fit(rows []Row, budget *int) []Row {
	var size countWriter
	for i, row := range rows {
		size = 0
		if err := json.MarshalWrite(&size, row); err != nil || int(size) > *budget {
			return rows[:i]
		}
		*budget -= int(size)
	}
	return rows
}

func fitPage(rows []store.Row, count int, budget *int) ([]Row, bool) {
	page := rowsOf(rows[:min(len(rows), count)])
	shown := fit(page, budget)
	if len(shown) == 0 && len(page) > 0 {
		shown = page[:1]
	}
	return shown, len(shown) < len(rows)
}

func rowsOf(rows []store.Row) []Row {
	shown := make([]Row, len(rows))
	for i, row := range rows {
		title, _ := clip(row.Title, titleSize)
		status := row.Status
		if status == store.RunCompleted {
			status = ""
		}
		shown[i] = Row{ID: row.ID, Pinned: row.Pinned, CreatedAt: row.CreatedAt, Title: title, Folder: row.Folder, Parent: row.Parent, UpdatedAt: row.UpdatedAt, Sequence: row.Sequence, Status: status, Waiting: row.Waiting, Archived: row.Archived, Unread: row.Unread}
	}
	return shown
}

func (c *Chats) offered(model *store.Model) error {
	if model == nil || c.catalog == nil {
		return nil
	}
	return c.catalog.Check(*model)
}

func (c *Chats) snapshot(ctx context.Context, folder string) string {
	if c.folders == nil {
		return ""
	}
	return c.folders.Snapshot(ctx, folder)
}

func (c *Chats) Methods() []api.Method {
	const ids = " The caller makes the ID, and it is what makes a resend safe: a call that names an ID already used answers as the first one did and changes nothing."

	return []api.Method{
		api.Define("chats.create", "Start a chat with the ID given. folder is the absolute path its tools run in; without one it has none. model names the model that answers, by its provider and its ID there, and thinking how hard it thinks; models.list names the providers and their models, and the provider decides which engine answers. A model the engine doesn't offer is refused, and a chat that leaves one out follows the server's default, which models.set_default sets. A chat without a title takes one from its first message. The ID of a chat that was deleted is refused as a conflict."+ids, c.create, api.Repeatable, api.Ordered),
		api.Define("chats.update", "Set pinned to pin or unpin the chat. Change a chat: give it another title, another model or another thinking level, whichever are given. A model or thinking level takes effect with the chat's next run; the run that is going keeps what it was claimed with.", c.update, api.Ordered),
		api.Define("chats.list", "Use query to match text in titles before paging. Read a page of the list of chats, newest change first: up to 50 chats no agent started, within 48 KB, or with parent, 50 of the chats that chat's agents started. Pass the last row's sequence and id as before for the next page; more says there is one. Archived chats are left out; with archived, the page lists them instead. To show more of the chats chats.watch follows, call it again with a larger limit instead: a chat that changes moves to the top, and pages read beside the watch go stale.", c.list, api.Repeatable),
		api.Stream("chats.watch", "Pinned roots are also listed in pinned, up to 50 within the byte budget, so a pin stays visible outside the latest page. Follow the list of chats. Every event is a full snapshot of the top window: the newest non-archived chats no agent started, limit of them, 50 unless given and at most 1000, newest change first, more when older ones are there, and the chats an agent started whose run is going, up to 50, all within 48 KB for every 50 asked. Replace what you hold with each event; to show more, call again with a larger limit. A row says what names the chat and where it is, its newest run's status unless that run completed, how many messages wait in its inbox, archived when it is, and unread when the assistant's message, a tool result or a compaction landed, or a run ended, after the chat's read marker, which chats.mark_read moves. Archived and deleted chats leave the snapshot; chats.list with archived lists archived chats. Cancel the request to stop.", c.watchList, api.Repeatable),
		api.Define("chats.archive", "Archive a chat, or bring it back with archived false. An archived chat leaves the list chats.list and chats.watch show but goes on working: a run that is going goes on, and messages sent to it are delivered. chats.list with archived lists the archived chats. Archiving a chat already archived, or bringing back one that isn't, changes nothing.", c.archive, api.Repeatable, api.Ordered),
		api.Define("chats.delete", "Delete a chat for good: its entries, runs and inbox, the chats its agents started and theirs, and the reports those left waiting in other chats' inboxes. Terminals it started keep running, belonging to no chat, and its usage leaves usage.list. A chat with a run going, or with a subagent whose run is going, is refused as a conflict: stop the run first. Deleting a chat already deleted answers as the first did, and its ID is never used for a chat again.", c.deleteChat, api.Repeatable, api.Ordered),
		api.Define("chats.mark_read", "Mark a chat read for every client: all it has done so far, or with sequence, a row's sequence from chats.list or chats.watch, what it had done when that row was sent, so what it did after stays unread. The marker only moves forward, so a mark that comes late or twice changes nothing. A chat's rows then carry unread again once the assistant's message, a tool result or a compaction lands, or a run ends.", c.markRead, api.Repeatable),
		api.Define("usage.list", "Read what runs took, added up a day and a model at a time: for each day from from to to, both counted whole, and each model that answered that day, by its provider and ID, how many runs started and their tokens and cost as turns.watch has a run's usage, oldest day first. A run counts on the day it started, and under the model it was claimed with; a run whose model nobody named has none. With chat only that chat's runs count, without the chats its agents started, and with folder only the runs of chats in that folder. A fork's copies of runs aren't counted again, and a deleted chat's runs are gone. A range of more than 366 days is refused.", c.usage, api.Repeatable),
		api.Define("chats.read", "Read the latest turns.watch snapshot. Set full_inbox to read the waiting messages in this window without clipping, for editing.", c.read, api.Repeatable),
		api.Stream("turns.watch", "Follow one chat. Every event is a full snapshot of the chat and its latest turns: replace what you hold with it. A turn is one of the owner's messages on the chat's path and the work that answered it, up to the next message: the message's text, at most 8 KB, with clipped its whole length when longer; branch, its place among the messages an edit made beside it, with prev and next the entry to pass to chats.move to take up the branch before or after it where it was left; work, how many of the assistant's messages and tool results it took, how many results didn't end ok, and while it is the latest turn its latest call as a line; and answer, the turn's last entry when that is the assistant's message without tool calls, at most 16 KB. Read a turn's work with work.list or work.watch, a clipped text whole with entries.read, and older turns with turns.list, passing earlier, which names the oldest turn sent when there are older ones. Each snapshot holds up to 20 turns or 64 KB of them. The call then keeps the turn it began at: while that turn stays on the chat's path, every event starts there, up to 40 turns or 128 KB, so pages read with turns.list before earlier still join the snapshot without overlap. When earlier changes they no longer join it: drop them. runs are the runs the turns belong to: status, error, times, usage, every response's tokens and cost added up, and the change card's first 10 files with how many more there are and every file's lines summed; before and after on the card are trees to pass to git.changes and git.patches to review what the run left changed. before and after on a run name the folder when it was claimed and when it ended. A run marked partial goes on past the chat's path, which was moved back into it, so it has no status and shows no ending. head is the entry the path ends at. context on the chat is how many tokens the latest response on the path took in all, to show against its model's context_window; it is absent from a compaction until the next response. inbox holds the first 10 waiting messages in the order they are delivered, which inbox.move changes, each text at most 1 KB and held when inbox.hold holds it, waiting how many there are, and waiting_ids the ID of every one in the same order, so a client finds a message it sent though it is past the first 10. live is the run's unsaved work: the reply being written, and thinking and tools' output, which carry only their kind here; work.watch carries their text. A tool's item is named by its call's ID and a reply's by the engine's, which can be the same: tell them apart by kind. live always lists every active item whole, capped to 16 KB in all, with offset naming where an item's tail starts when longer than its remaining budget. An event without live means none is left. Cancel the request to stop.", c.watch, api.Repeatable),
		api.Define("turns.list", "Read the page of turns before one on the chat's path, as turns.watch has turns: before is a turn's id, such as earlier from turns.watch or from a page before. It holds up to 20 turns or 64 KB of them, oldest first, and earlier when older ones are left, and the runs they belong to. A turn no longer on the chat's path, because it was edited or moved since, is refused as a conflict. head is the chat's.", c.turns, api.Repeatable),
		api.Define("entries.read", "Read one entry of a chat whole: a message or tool result with all its text, as the chat's tree keeps it, but without signatures. Use it for a text turns.watch or work.list clipped.", c.entry, api.Repeatable),
		api.Define("work.list", "Read a turn's work once: the first event work.watch would send, as a plain result. Pass a page's earlier as before to read the steps before that step.", c.work, api.Repeatable),
		api.Stream("work.watch", "Follow the work of one turn on the chat's path. Every event is a full snapshot of the turn's latest steps, up to 96 KB, oldest first, with earlier, the first step's key, when older ones are left: replace what you hold with it. A step is one piece of the work, named by key: text or thinking the assistant wrote, at most 2 KB, a compaction's summary, at most 2 KB, or a tool call, keyed call: and its ID, with its name and label, a line saying what it does, its input when that takes at most 2 KB, and once its result has landed result, the result's entry, outcome, at most 2 KB of its output and the files it wrote with their lines. clipped is a text's whole length when it was cut; read it whole with entries.read. The turn's answer is its last step. live is as turns.watch has it, but with the text of thinking and of tools' output, and only while the turn is the chat's latest. When the chat was edited or moved so the turn is off the chat's path, the call is refused as a conflict. Cancel the request to stop.", c.watchWork, api.Repeatable),
		api.Define("entries.list", "Read the outline of a chat's tree, to show its branches and move between them: each of the owner's messages and the assistant's messages with text and no tool calls, oldest first, as its first line, at most 120 bytes, under the nearest earlier one, so the tree branches where the chat was edited or moved. on_path marks the chat's path. Pass a node's id to chats.move to continue from it.", c.tree, api.Repeatable),
		api.Define("chats.send", "Send a message. On an idle chat it lands at once and starts a run. While a run is live it waits in the inbox: a steer (the default) joins the run at its next step, and a queued message waits for the run to end. A message keeps its ID when it lands as an entry. Sending to a chat whose inbox is held lifts the hold, though a message inbox.hold holds stays held. files are files on the server's host to send with the text, or without it: each path absolute, or relative to the chat's folder. A client on another host uploads a file with PUT /api/attachments first and sends the path it answers. Each must be a regular file the server can read when the message is sent, or the message is refused, naming the path. The message lands as its text part followed by a file part for each file, which carries its absolute path, its name, its media type and its size; a message waiting in the inbox carries its files the same way. GET /api/attachments serves the bytes of a file part."+ids, c.send, api.Repeatable, api.Ordered),
		api.Define("chats.edit", "Replace one of your messages: the new message becomes a sibling of the old one, the chat continues from it and a run starts. A run that is live is stopped first, as runs.stop would. The old branch stays. Editing a chat's first message starts another root, an entry with no parent. Messages waiting in the inbox stay, and are delivered after the new run. files are as chats.send takes them."+ids, c.edit, api.Repeatable, api.Ordered),
		api.Define("chats.move", "Continue the chat from any of its entries, which makes that branch the transcript. It needs an idle chat: stop the run first. An entry that would leave a tool call without its result is refused; move to one after the results.", c.move, api.Ordered),
		api.Define("chats.fork", "Start a chat with the ID given as a copy of another chat's path: its entries from the first message to entry, or to its head without one, with the runs they belong to, in the same folder with the same title, model and thinking level. The copy is a chat of its own, its tree only the path copied: what happens in one doesn't reach the other, and messages waiting in the inbox stay with the chat. An entry that is part of a run still going is refused, and so is one that would leave a tool call without its result. The ID of a chat that was deleted is refused as a conflict."+ids, c.fork, api.Repeatable, api.Ordered),
		api.Define("chats.compact", "Have the engine summarize the chat so far, so a chat that is filling its model's context window can go on: the engine is given a run that does nothing else, with compact in its claim, and the summary lands as a compaction entry with the ID given, which a model is given in place of every entry before it. instructions say what the summary should keep or focus on. It needs a chat with no run going: while one is, the call is refused as a conflict, so finish or stop the run first. Nothing joins a compaction: a message steered while it is going waits in the inbox, and once it ends, the steers waiting land together in the next run, as they would after any run. The call answers once the compaction has landed, with its entry, or fails with why it didn't: the engine failed or ended without saving it, or it was stopped. The caller makes the ID, and it is what makes a resend safe: a call that names an ID already used follows that compaction and answers as the first one did.", c.compactChat, api.Repeatable),
		api.Define("inbox.remove", "Take a waiting message out of the inbox. Removing one that was already removed answers as the first removal did and changes nothing, so it is safe to send again.", c.removeFromInbox, api.Repeatable),
		api.Define("inbox.deliver", "Deliver a held inbox: start the next run from it, as the end of a run would. Messages inbox.hold holds stay. Nothing starts when a run is live or nothing waits, so calling it again is safe.", c.deliverInbox, api.Repeatable),
		api.Define("inbox.edit", "Change a message waiting in the inbox: text and files replace its own, as chats.send takes them, and delivery, when given, says whether it steers or waits for the run to end. It keeps its ID, its place and its hold. A message that has already landed is refused as a conflict; change it with chats.edit.", c.editWaiting, api.Repeatable, api.Ordered),
		api.Define("inbox.move", "Move a waiting message to another place in the inbox: just before the waiting message before, or last without one. The inbox is delivered in its order: the steers that aren't held together, or else the first message that isn't held. A message that has already landed is refused as a conflict.", c.moveWaiting, api.Repeatable, api.Ordered),
		api.Define("inbox.hold", "Hold one waiting message so no run takes it, or release it with held false. A held message keeps its place and waits until it is released or removed, and the messages behind it are delivered past it. Releasing one on an idle chat whose inbox isn't held starts a run from it, as chats.send would. Holding a message already held, or releasing one that isn't, changes nothing. A message that has already landed is refused as a conflict.", c.holdWaiting, api.Repeatable, api.Ordered),
		api.Define("runs.stop", "Stop a run of the chat, queued or going, and answer once it has stopped. run names it: a run that has already ended isn't stopped again, and the run after it isn't stopped, so a Stop that arrives late or is sent twice changes nothing. The run takes no more writes from its engine at once and reads stopping while the server interrupts it and the runs it delegated to, all at once: their claims end, runs.hold tells each held harness to stop, and the processes of the tools the server runs end. It reads stopped once every hold is released and those processes have exited; its after snapshot comes later. A run still stopping after 10 seconds reads unresponsive, with the reason as its error, and the call answers conflict; a release that comes later still stops it. With force, the server doesn't wait for the engine: it kills every process under the NYTE_TREE tags the run's holds and its delegated runs' holds named, ends those holds, and answers once the processes are gone, and the run reads stopped with an error that says it was forced. Work on other machines, such as a model's response or a remote MCP server, is out of Stop's reach. Text the run was showing through runs.progress and hadn't saved is saved as its last message, so what was read stays. A tool call left open gets a result with the outcome unknown, and a tool the server was running gets the outcome stopped. Messages still waiting are then held, and the chat says so, until inbox.deliver, until another message is sent, or until an edit starts a run.", c.stopRun, api.Repeatable),
		api.Define("engine.hello", "Say that this engine is the server's own, once after connecting. version is the engine's and must be the server's, which server.version reports: the two ship together, and an engine of another version is refused as denied. What the engine offers it says with engine.publish.", c.hello),
		api.Stream("runs.claim", "Take the oldest queued run and hold it. Messages steered while it waited land first, so the history is complete. The call sends one event with the run, its chat and its history: the chat's path from its latest compaction on, which a model is given in place of every entry before it, or from the run's message when the run compacted after it; and with the model and thinking level to answer with: the chat's own, or for what the chat leaves out the server's default, and absent when none names one. instructions are what the chat's folder, the owner's home and the extensions registered now add to the system prompt, as catalog.watch says where a folder's are found: sections, each placed by its order among the engine's own and wrapped in a tag of its order and ID such as <0010-project-context>, with each extension's prompts named by the extension and the prompt's ID; system, the text of .nyte/SYSTEM.md, which replaces every section; and append, the text of .nyte/APPEND_SYSTEM.md, which goes after them. It then stays open and answers with the run once it has been asked to end, so a Stop reaches the engine at once. Only the connection holding the claim can write to the run. If the call is canceled or its connection closes first, the run fails as interrupted and the chat's next waiting message starts. When the server stops under a running run that has no tool call open, the run goes back in the queue and is claimed again from the entries it saved, with the before its first claim took; one with a call open fails as interrupted, and the call's outcome is unknown. While the machine sleeps no run is handed out, and a running run with no tool call open is let go: the claim answers, its writes are refused as ended, and when the machine wakes it goes back in the queue to be claimed again from the entries it saved. One with a call open keeps its claim until the call's result is saved, and is let go then. With wait, the call waits for a run to be queued; without it, it answers with no run when none is waiting.", c.claimRun),
		api.Stream("runs.continue", "Start and hold a continuation run on an idle chat whose head is still after, so an external engine can record detached work without inventing a user message. Refused as a conflict if the chat moved past after, is held, or already has a live run. Continuation runs are marked external and never requeued after a restart.", c.continueRun),
		api.Stream("runs.hold", "Hold an external work lease on a claimed run before starting side-effecting external work. Marks the run external so server recovery never requeues it and emits ready. On runs.stop it emits stopping once: interrupt the harness once, and release the hold by canceling this call once the harness has stopped. That release is the stop's confirmation; without one in 10 seconds the run reads unresponsive. If tree is given, the server records that NYTE_TREE tag, so a server that crashed ends it when it starts again, and ends what still carries it after a release or a disconnect. A forced runs.stop kills it and ends this call without a release.", c.holdRun),
		api.Define("runs.read", "Read a text file in the claimed run's folder as it is on disk, refusing paths outside the folder, binary files, or missing files. line is 1-based and limit caps the number of lines returned.", c.readFile, api.Repeatable),
		api.Define("runs.progress", "Show work the run hasn't saved yet: the text or thinking of the reply being written, a retry notice, or the output of a tool the engine is running. A retry notice replaces any earlier notice. The first text or thinking after it replaces the notice and the previous draft. text is added to the end of the item named by item: an ID of the engine's choosing, or the call's ID for a tool. Nothing is saved and no cursor moves; turns.watch carries the items as live. Text and thinking are gone from it in the same event that brings the next entry, so call runs.append as before; a tool's output is gone once its result is recorded. Send text in batches a few times a second, not one call per token.", c.progress),
		api.Define("runs.append", "Add the assistant's message after the chat's latest entry: its text, thinking and tool_call parts, in the order the model produced them. A tool_call part carries the model's id for the call, the tool's name and its input. signature holds whatever the provider needs back with a part; the server keeps it as it is. usage is what the response took: its tokens and its cost, kept with the message and added to the run's. Every call needs a result before the next message, so appending with a call still open is refused."+ids, c.appendRun),
		api.Define("runs.compact", "Save a compaction after the chat's latest entry: the engine's summary of the chat so far, which a model is given in place of every entry before it, so a chat that has outgrown its model's context window can go on. The entries before it stay in the chat, and turns.watch carries the compaction as an entry with the role compaction, to show where the chat was shortened. Compacting with a tool call open is refused."+ids, c.compactRun),
		api.Define("runs.result", "Record the result of a tool call the engine ran itself, after the chat's latest entry: its text and its outcome, ok unless given. A text longer than 64 KB is cut to 64 KB ending with a note naming a file that holds it whole, which the result carries as its second part, a file part, and the attachments path serves. edits are the files it wrote, each with its absolute path and its whole text before and after as old_text and new_text, leaving out old_text for a file it made and new_text for one it removed; they become the result's edit records, and the run's change card. Each call takes one result; recording one again answers with the first. A call the server is running through tools.call takes its result from there. A call still open when its run ends gets a result with the outcome unknown from the server, because nothing saved whether the tool ran.", c.recordResult),
		api.Define("runs.attachment", "Read a file sent to the run's chat, to give it to a model: its bytes as base64 and its media type as they are now. path is a file part's path, of any entry of the chat or of a message waiting in its inbox; any other path is refused. Only the connection holding the run's claim can read. A file larger than 20 MB is refused.", c.readAttachment),
		api.Define("runs.take", "Between steps, take the messages steered into the run: they land after the chat's latest entry. While a tool call is open nothing lands, so a call and its result stay together. Returns the entries after the given one on the run's branch, so a retry misses nothing. With wait, waits until steered messages land or the run ends.", c.takeRun),
		api.Define("runs.finish", "End a claimed run: completed, or failed when an error is given, then start the chat's next waiting message. Completing with a tool call still open is refused. The call answers once the tools the server was running for the run have exited. A run that is stopping or has ended is returned as it is.", c.finishRun),
	}
}

func (c *Chats) create(ctx context.Context, _ api.Owner, p createParams) (api.None, error) {
	if p.Folder != "" && !filepath.IsAbs(p.Folder) {
		return api.None{}, apiErrf(api.CodeBadRequest, "chats.create: folder is %q; give an absolute path", p.Folder)
	}
	if size := jsonSize(p.Folder); size > folderLimit {
		return api.None{}, apiErrf(api.CodeBadRequest, "chats.create: folder takes %d bytes written out; a folder takes at most %d", size, folderLimit)
	}
	return c.write(ctx, func(tx *store.Tx) error {
		if made, exists, err := store.GetChat(ctx, tx, p.ID); err != nil {
			return err
		} else if exists {
			if made.Folder != p.Folder {
				return apiErrf(api.CodeConflict, "the ID %s is already used for a chat with another folder; make a new ID for each chat", p.ID)
			}
			return nil
		}
		if err := rejectDeleted(ctx, tx, p.ID); err != nil {
			return err
		}
		if err := c.offered(p.Model); err != nil {
			return err
		}
		now := time.Now().UTC()
		return store.InsertChat(ctx, tx, store.Chat{ID: p.ID, Title: p.Title, Folder: p.Folder, Model: p.Model, Thinking: p.Thinking, CreatedAt: now, UpdatedAt: now})
	})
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
		if p.Model != nil {
			if err := store.SetChatModel(ctx, tx, p.Chat, *p.Model); err != nil {
				return err
			}
		}
		if p.Thinking == "" {
			return nil
		}
		return store.SetChatThinking(ctx, tx, p.Chat, p.Thinking)
	})
}

func (c *Chats) list(ctx context.Context, _ api.Owner, p listParams) (ListPage, error) {
	if p.Parent != nil && p.Archived {
		return ListPage{}, apiErr(api.CodeBadRequest, "chats.list: give parent or archived, not both; the chats an agent started are listed whether or not they are archived")
	}
	after := store.Top
	if p.Before != nil {
		after = store.Mark{Sequence: p.Before.Sequence, Chat: p.Before.Chat}
	}
	after.Query = p.Query
	var listed []store.Row
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var readErr error
		switch {
		case p.Parent != nil:
			listed, readErr = store.ChildRows(ctx, from, *p.Parent, after, listRows+1)
		case p.Archived:
			listed, readErr = store.ArchivedRows(ctx, from, after, listRows+1)
		default:
			listed, readErr = store.RootRows(ctx, from, after, listRows+1)
		}
		return readErr
	}); err != nil {
		return ListPage{}, err
	}
	left := listBytes
	shown, more := fitPage(listed, listRows, &left)
	return ListPage{Chats: shown, More: more}, nil
}

func (c *Chats) watchList(ctx context.Context, _ api.Owner, p watchListParams, emit func(ListChange) error) (api.None, error) {
	if p.Limit < 0 || p.Limit > listLimit {
		return api.None{}, apiErrf(api.CodeBadRequest, "chats.watch: limit is %d; give from 1 to %d", p.Limit, listLimit)
	}
	rows := cmp.Or(p.Limit, listRows)
	changed, forget := c.store.WatchList()
	defer forget()

	var last jsontext.Value
	for {
		raw, _, err := c.snapshots.list.get(ctx, c, rows, func(ctx context.Context) (*liveEntry, error) {
			return c.buildListSnapshot(ctx, rows)
		})
		if err != nil {
			return api.None{}, err
		}
		if !sameBytes(raw, last) {
			last = raw
			if err := emit(ListChange{raw: raw}); err != nil {
				return api.None{}, err
			}
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (c *Chats) buildListSnapshot(ctx context.Context, rows int) (*liveEntry, error) {
	var cursor store.Sequence
	var change ListChange
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		if cursor, err = from.Position(ctx); err != nil {
			return err
		}
		roots, err := store.RootRows(ctx, from, store.Top, rows+1)
		if err != nil {
			return err
		}
		pinned, err := store.PinnedRows(ctx, from, listRows)
		if err != nil {
			return err
		}
		busy, err := store.BusyChildRows(ctx, from)
		if err != nil {
			return err
		}
		left := listBytes * ((rows + listRows - 1) / listRows)
		pins := fit(rowsOf(pinned), &left)
		working := fit(rowsOf(busy[:min(len(busy), busyRows)]), &left)
		shown, more := fitPage(roots, rows, &left)
		listed := slices.Concat(shown, working)
		if listed == nil {
			listed = []Row{}
		}
		change = ListChange{Chats: listed, Pinned: pins, More: more}
		return nil
	}); err != nil {
		return nil, err
	}
	raw, err := json.Marshal(change)
	if err != nil {
		return nil, err
	}
	return &liveEntry{seq: cursor, baseRaw: raw}, nil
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

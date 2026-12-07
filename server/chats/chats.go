// Package chats owns chats and what happens in them.
//
// A chat is a tree of entries: messages and tool results, each linked to its
// parent, with a head that says where the chat continues. What the owner
// sends waits in the chat's inbox until it is delivered. A run is one stretch
// of an engine's work on the chat; a chat has at most one run that is queued,
// running or stopping.
//
// Clients read a chat by watching it. A watch starts with the whole view and
// then sends what changes; a client that reconnects watches again. A client
// knows its own write has landed when the view holds the ID it chose.
package chats

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

// Folders is what chats asks of the files in a chat's folder. Each method
// reads or writes files, so none may be called inside a write. Each returns
// "" when it can't do what it is asked, and then what it would have named is
// missing: a point that can't be returned to, a side of an edit that can't be
// reviewed.
type Folders interface {
	// Snapshot writes down the state of a folder's files and names it.
	Snapshot(ctx context.Context, folder string) string

	// Keep stores what a file of the folder held, for an edit record, and
	// names it as git names a blob.
	Keep(ctx context.Context, folder, path string, content []byte) string

	// Tree writes a tree of the folder's repository that holds just the
	// files given, each an absolute path with the blob Keep named for it.
	Tree(ctx context.Context, folder string, files map[string]string) string
}

type Chats struct {
	store   *store.Store
	folders Folders

	// version is the server's own, the only one it takes an engine of.
	version string

	catalog Catalog

	resources Resources

	mu sync.Mutex

	// working has every claimed run that hasn't ended.
	working map[id.Run]*working

	// sending holds the ID of each message a send or edit is writing. A
	// resend that arrives meanwhile waits for it to be done, then finds the
	// message there, rather than writing it a second time.
	sending map[id.Entry]chan struct{}
}

type createParams struct {
	api.Object

	ID     id.Chat `json:"id"`
	Title  string  `json:"title,omitzero"`
	Folder string  `json:"folder,omitzero"`

	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
}

type chatParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
}

type updateParams struct {
	api.Object

	Chat  id.Chat `json:"chat"`
	Title string  `json:"title,omitzero"`

	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
}

// listRows is how many chats a page of the list holds, and busyRows how many
// of the chats agents started that are working or asking a snapshot adds.
const (
	listRows  = 50
	busyRows  = 50
	titleSize = 200

	// listBytes is what a page of the list may take written out. A page
	// always has at least one row.
	listBytes = 48 << 10
)

// fit keeps the first rows that fit in budget, and says whether any were
// left. A page holds at least its first row, so pass it the rest.
func fit(rows []Row, budget *int) ([]Row, bool) {
	for i, row := range rows {
		encoded, err := json.Marshal(row)
		if err != nil {
			return rows[:i], true
		}

		if len(encoded) > *budget {
			return rows[:i], true
		}

		*budget -= len(encoded)
	}

	return rows, false
}

// pageOf fits rows in listBytes, with the first whatever it takes.
func pageOf(rows []Row) (shown []Row, cut bool, left int) {
	left = listBytes
	if len(rows) == 0 {
		return []Row{}, false, left
	}

	first, err := json.Marshal(rows[0])
	if err != nil {
		return nil, true, 0
	}

	left -= len(first)
	rest, cut := fit(rows[1:], &left)

	return append(rows[:1:1], rest...), cut, left
}

type listParams struct {
	api.Object

	Before *Mark    `json:"before,omitzero"`
	Parent *id.Chat `json:"parent,omitzero"`
}

// Mark is a place in a list: a row's sequence and chat. A page holds the
// rows after it.
type Mark struct {
	Sequence store.Sequence `json:"sequence"`
	Chat     id.Chat        `json:"chat"`
}

// Row is a chat as a list shows it. Status is its newest run's, left out
// once that run has completed. Sequence orders the list, newest change first,
// and with ID makes the mark of the next page.
type Row struct {
	ID        id.Chat         `json:"id"`
	Title     string          `json:"title"`
	Folder    string          `json:"folder,omitzero"`
	Parent    *id.Chat        `json:"parent,omitzero"`
	UpdatedAt time.Time       `json:"updated_at"`
	Sequence  store.Sequence  `json:"sequence"`
	Status    store.RunStatus `json:"status,omitzero"`
	Waiting   int             `json:"waiting,omitzero"`
	Asking    int             `json:"asking,omitzero"`
}

func rowsOf(rows []store.Row) []Row {
	shown := make([]Row, len(rows))

	for i, row := range rows {
		shown[i] = Row{ID: row.ID, Folder: row.Folder, Parent: row.Parent, UpdatedAt: row.UpdatedAt, Sequence: row.Sequence, Waiting: row.Waiting, Asking: row.Asking}
		shown[i].Title, _ = clip(row.Title, titleSize)

		if row.Status != store.RunCompleted {
			shown[i].Status = row.Status
		}
	}

	return shown
}

// ListChange brings a watcher of the chat list up to date. A snapshot is the newest page of chats no agent started, and every
// chat an agent started that is working or asking; More says older pages
// are there. A later event carries every chat that changed since.
type ListChange struct {
	api.Object

	Snapshot bool  `json:"snapshot,omitzero"`
	Chats    []Row `json:"chats"`
	More     bool  `json:"more,omitzero"`
}

// listFollower is what one watcher of the chat list has been sent.
type listFollower struct {
	since store.Sequence

	// whole says the next event must be a snapshot.
	whole bool
}

// ListPage is one page of a list.
type ListPage struct {
	api.Object

	Chats []Row `json:"chats"`
	More  bool  `json:"more,omitzero"`
}

// New builds the chats on a store. Nil folders take no snapshots and keep
// no file content, which leaves every run and tool result without a
// snapshot, and every change card without trees to review.
//
// version is the server's own: an engine of any other is refused, because the
// two ship together and speak one protocol.
//
// catalog says which models a chat may name. Nil takes any.
//
// folderResources reads what a chat's folder adds to its runs' system
// prompt. Nil adds nothing.
func New(s *store.Store, folders Folders, version string, catalog Catalog, folderResources Resources) *Chats {
	return &Chats{store: s, folders: folders, version: version, catalog: catalog, resources: folderResources, working: map[id.Run]*working{}, sending: map[id.Entry]chan struct{}{}}
}

// Resources reads what a chat's folder brings to its runs. Reading files is
// its work, so it must never be called inside a write.
type Resources interface {
	// Instructions reads what folder, "" for none, and the owner's home add
	// to the system prompt of a run claimed now.
	Instructions(ctx context.Context, folder string) (resources.Instructions, error)
}

// Catalog knows which models the engine offers. Check refuses one it
// doesn't.
type Catalog interface {
	Check(model store.Model) error
}

// offered refuses a model the catalog doesn't have.
func (c *Chats) offered(model *store.Model) error {
	if model == nil || c.catalog == nil {
		return nil
	}

	return c.catalog.Check(*model)
}

// snapshot names the state of a chat's folder, or returns "" when the server
// takes no snapshots. It reads files, so it must never run inside a write.
func (c *Chats) snapshot(ctx context.Context, folder string) string {
	if c.folders == nil {
		return ""
	}

	return c.folders.Snapshot(ctx, folder)
}

func (c *Chats) Methods() []api.Method {
	const ids = " The caller makes the ID, and it is what makes a resend safe: a call that names an ID already used answers as the first one did and changes nothing."

	return []api.Method{
		api.Define("chats.create", "Start a chat with the ID given. folder is the absolute path its tools run in; without one it has none. model names the model that answers, by its provider and its ID there, and thinking how hard it thinks; models.list names the providers and their models, and the provider decides which engine answers. A model the engine doesn't offer is refused, and a chat that leaves one out follows the server's default, which models.set_default sets. A chat without a title takes one from its first message."+ids, c.create, api.Repeatable, api.Ordered),
		api.Define("chats.update", "Change a chat: give it another title, another model or another thinking level, whichever are given. A model or thinking level takes effect with the chat's next run; the run that is going keeps what it was claimed with.", c.update, api.Ordered),
		api.Define("chats.list", "Read a page of the list of chats, newest change first: up to 50 chats no agent started, within 48 KB, or with parent, 50 of the chats that chat's agents started. Pass the last row's sequence and id as before for the next page; more says there is one. Keep chats.watch open while paging: a chat that changes moves to the top, and the watch sends it.", c.list, api.Repeatable),
		api.Stream("chats.watch", "Follow the list of chats. The first event is a snapshot: the newest 50 chats no agent started, newest change first, more when older ones are there, and the chats an agent started whose run is going or that are asking, up to 50, all within 48 KB. Replace what you hold with it. The call then stays open and sends an event whenever any chat has changed, carrying each changed chat as it is now, newest first: replace the ones you hold, add the others. A row says what names the chat and where it is, its newest run's status unless that run completed, and how many messages wait in its inbox and questions on you. Cancel the request to stop.", c.watchList, api.Repeatable),
		api.Define("chats.read", "Read a chat once: the first event turns.watch would send, as a plain result.", c.read, api.Repeatable),
		api.Stream("turns.watch", "Follow one chat. The first event is a snapshot of its latest turns: replace what you hold with it. A turn is one of the owner's messages on the chat's path and the work that answered it, up to the next message: the message's text, at most 8 KB, with clipped its whole length when longer; branch, its place among the messages an edit made beside it; work, how many of the assistant's messages and tool results it took, how many results didn't end ok, and while it is the latest turn its latest call as a line; and answer, the turn's last entry when that is the assistant's message without tool calls, at most 16 KB. Read a turn's work with work.list or work.watch, a clipped text whole with entries.read, and older turns with turns.list, passing earlier, which names the oldest turn sent when there are older ones. A snapshot holds up to 20 turns or 64 KB of them. runs are the runs the turns belong to: status, error, times, and the change card's first 10 files with how many more there are and every file's lines summed; before and after on the card are trees to pass to git.changes and git.patches to review what the run left changed and to git.restore to undo it. before and after on a run name the folder when it was claimed and when it ended, for git.restore to undo everything it left changed. A run marked partial goes on past the chat's path, which was moved back into it, so it has no status and shows no ending. head is the entry the path ends at. inbox holds the first 10 waiting messages, each text at most 1 KB, waiting how many there are, and waiting_ids the ID of every one in the order they arrived, so a client finds a message it sent though it is past the first 10; questions the first 3 the run is waiting on, whole, and asking how many. Every later event that a write caused carries chat, head, inbox, waiting, waiting_ids, questions and asking, so replace those; turns, replacing the ones you hold with the same id and adding the others in order, where a turn sent before comes without its message's text, from and clipped, so keep those; and the runs that changed. When the chat was edited or moved so its path no longer continues the one you hold, the event is a snapshot again. live is the run's unsaved work: the reply being written, and thinking and tools' output, which carry only their kind here; work.watch carries their text. A tool's item is named by its call's ID and a reply's by the engine's, which can be the same: tell them apart by kind. Each item carries the text added after offset: append it to what you hold of that item. A fresh item is one you haven't been sent as it is now begun, such as a reply that started over: replace what you hold of it with its text, which is its end from offset when the item was longer than its share of the 16 KB items you haven't seen take in all. When live is whole, drop every item it doesn't list; otherwise it lists only items that grew. An event without live means none is left. Cancel the request to stop.", c.watch, api.Repeatable),
		api.Define("turns.list", "Read the page of turns before one on the chat's path, as turns.watch has turns: before is a turn's id, such as earlier from turns.watch or from a page before. It holds up to 20 turns or 64 KB of them, oldest first, and earlier when older ones are left, and the runs they belong to. A turn no longer on the chat's path, because it was edited or moved since, is refused as a conflict. head is the chat's.", c.turns, api.Repeatable),
		api.Define("entries.read", "Read one entry of a chat whole: a message or tool result with all its text, as the chat's tree keeps it, but without signatures. Use it for a text turns.watch or work.list clipped.", c.entry, api.Repeatable),
		api.Define("work.list", "Read a turn's work once: the first event work.watch would send, as a plain result. Pass a page's earlier as before to read the steps before that step.", c.work, api.Repeatable),
		api.Stream("work.watch", "Follow the work of one turn on the chat's path. The first event is a snapshot of its latest steps, up to 96 KB, oldest first, with earlier, the first step's key, when older ones are left: replace what you hold with it. A step is one piece of the work, named by key: text or thinking the assistant wrote, at most 2 KB, a compaction's summary, at most 2 KB, or a tool call, keyed call: and its ID, with its name and label, a line saying what it does, and once its result has landed result, the result's entry, outcome, at most 2 KB of its output and the files it wrote with their lines, and the start of each file's patch, a unified diff with three lines of context, at most 2 KB of patches in all; patch_clipped is a patch's whole length when it was cut, and entries.read has it whole. A change too large to print keeps only its lines. clipped is a text's whole length when it was cut; read it whole with entries.read. The turn's answer is its last step. The call then stays open and sends the steps that landed in the turn: replace the ones you hold with the same key and add the others. live is as turns.watch has it, but with the text of thinking and of tools' output, and only while the turn is the chat's latest. When the chat was edited or moved the turn is read again from the start, or the call is refused as a conflict once the turn is off the chat's path. Cancel the request to stop.", c.watchWork, api.Repeatable),
		api.Define("entries.list", "Read the outline of a chat's tree, to show its branches and move between them: each of the owner's messages and the assistant's messages with text and no tool calls, oldest first, as its first line, at most 120 bytes, under the nearest earlier one, so the tree branches where the chat was edited or moved. on_path marks the chat's path. Pass a node's id to chats.move to continue from it.", c.tree, api.Repeatable),
		api.Define("chats.send", "Send a message. On an idle chat it lands at once and starts a run. While a run is live it waits in the inbox: a steer (the default) joins the run at its next step, and a queued message waits for the run to end. A message keeps its ID when it lands as an entry. Sending to a chat whose inbox is held lifts the hold. files are files on the server's host to send with the text, or without it: each path absolute, or relative to the chat's folder. A client on another host uploads a file with PUT /api/attachments first and sends the path it answers. Each must be a regular file the server can read when the message is sent, or the message is refused, naming the path. The message lands as its text part followed by a file part for each file, which carries its absolute path, its name, its media type and its size; a message waiting in the inbox carries its files the same way. GET /api/attachments serves the bytes of a file part."+ids, c.send, api.Repeatable, api.Ordered),
		api.Define("chats.edit", "Replace one of your messages: the new message becomes a sibling of the old one, the chat continues from it and a run starts. A run that is live is stopped first, as runs.stop would. The old branch stays. Editing a chat's first message starts another root, an entry with no parent. Messages waiting in the inbox stay, and are delivered after the new run. files are as chats.send takes them."+ids, c.edit, api.Repeatable, api.Ordered),
		api.Define("chats.move", "Continue the chat from any of its entries, which makes that branch the transcript. It needs an idle chat: stop the run first. An entry that would leave a tool call without its result is refused; move to one after the results.", c.move, api.Ordered),
		api.Define("inbox.remove", "Take a waiting message out of the inbox.", c.removeFromInbox),
		api.Define("inbox.deliver", "Deliver a held inbox: start the next run from it, as the end of a run would. Nothing starts when a run is live or nothing waits, so calling it again is safe.", c.deliverInbox),
		api.Define("runs.stop", "Stop a run of the chat, queued or going, and answer once it has stopped. run names it: a run that has already ended isn't stopped again, and the run after it isn't stopped, so a Stop that arrives late or is sent twice changes nothing. The run takes no more writes from its engine at once and reads stopping while the server ends the processes of the tools it is running; it reads stopped only when they have exited. Text the run was showing through runs.progress and hadn't saved is saved as its last message, so what was read stays. A tool call left open gets a result with the outcome unknown, and a tool the server was running gets the outcome stopped. Messages still waiting are then held, and the chat says so, until inbox.deliver, until another message is sent, or until an edit starts a run.", c.stopRun, api.Repeatable),
		api.Define("questions.answer", "Answer a question a run is waiting on: with one of its options, or with text when it gave none. The first answer counts: answering a question that was answered, or whose run has ended, is refused as a conflict. The question is then gone from the chat, and what came of it shows in what the run writes next.", c.answer),
		api.Define("engine.hello", "Say that this engine is the server's own, once after connecting. version is the engine's and must be the server's, which server.version reports: the two ship together, and an engine of another version is refused as denied. What the engine offers it says with engine.publish.", c.hello),
		api.Stream("runs.claim", "Take the oldest queued run and hold it. Messages steered while it waited land first, so the history is complete. The call sends one event with the run, its chat and its history, and with the model and thinking level to answer with: the chat's own, or the server's default for what the chat leaves out, and absent when neither names one. instructions are what the chat's folder and the owner's home add to the system prompt, as catalog.watch says where they are found: sections, each placed by its order among the engine's own and wrapped in a tag of its order and ID such as <0010-project-context>; system, the text of .nyte/SYSTEM.md, which replaces every section; and append, the text of .nyte/APPEND_SYSTEM.md, which goes after them. It then stays open and answers with the run once it has been asked to end, so a Stop reaches the engine at once. Only the connection holding the claim can write to the run. If the call is canceled or its connection closes first, the run fails as interrupted and the chat's next waiting message starts. With wait, the call waits for a run to be queued; without it, it answers with no run when none is waiting.", c.claimRun),
		api.Define("runs.progress", "Show work the run hasn't saved yet: the text or thinking of the reply being written, or the output of a tool the engine is running. text is added to the end of the item named by item: an ID of the engine's choosing, or the call's ID for a tool. Nothing is saved and no cursor moves; turns.watch carries the items as live. Text and thinking are gone from it in the same event that brings the next entry, so call runs.append as before; a tool's output is gone once its result is recorded. Send text in batches a few times a second, not one call per token.", c.progress),
		api.Define("runs.ask", "Put a question to the owner and wait for the answer. The call stays open until it is answered and answers with the option chosen, or the text given when the question had no options. call names the tool call the question is about, when it is about one, such as a call the owner must approve. While it is open the question shows in turns.watch and counts in the chat list, on every client. The question is gone, and this call refused as ended, once the run is asked to end; canceling the call withdraws it. The engine makes the question's ID.", c.ask),
		api.Define("runs.append", "Add the assistant's message after the chat's latest entry: its text, thinking and tool_call parts, in the order the model produced them. A tool_call part carries the model's id for the call, the tool's name and its input. signature holds whatever the provider needs back with a part; the server keeps it as it is. Every call needs a result before the next message, so appending with a call still open is refused."+ids, c.appendRun),
		api.Define("runs.compact", "Save a compaction after the chat's latest entry: the engine's summary of the chat so far, which a model is given in place of every entry before it, so a chat that has outgrown its model's context window can go on. The entries before it stay in the chat, and turns.watch carries the compaction as an entry with the role compaction, to show where the chat was shortened. Compacting with a tool call open is refused."+ids, c.compactRun),
		api.Define("runs.result", "Record the result of a tool call the engine ran itself, after the chat's latest entry: its text and its outcome, ok unless given. edits are the files it wrote, each with its absolute path and its whole text before and after as old_text and new_text, leaving out old_text for a file it made and new_text for one it removed; they become the result's edit records, and the run's change card. Each call takes one result; recording one again answers with the first. A call the server is running through tools.call takes its result from there. A call still open when its run ends gets a result with the outcome unknown from the server, because nothing saved whether the tool ran.", c.recordResult),
		api.Define("runs.attachment", "Read a file sent to the run's chat, to give it to a model: its bytes as base64 and its media type as they are now. path is a file part's path, of any entry of the chat or of a message waiting in its inbox; any other path is refused. Only the connection holding the run's claim can read. A file larger than 20 MB is refused.", c.readAttachment),
		api.Define("runs.take", "Between steps, take the messages steered into the run: they land after the chat's latest entry. While a tool call is open nothing lands, so a call and its result stay together. Returns the entries after the given one on the run's branch, so a retry misses nothing.", c.takeRun),
		api.Define("runs.finish", "End a claimed run: completed, or failed when an error is given, then start the chat's next waiting message. Completing with a tool call still open is refused. The call answers once the tools the server was running for the run have exited. A run that is stopping or has ended is returned as it is.", c.finishRun),
	}
}

func (c *Chats) create(ctx context.Context, _ api.Owner, p createParams) (api.None, error) {
	if p.Folder != "" && !filepath.IsAbs(p.Folder) {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chats.create: folder is %q; give an absolute path", p.Folder)}
	}

	if jsonSize(p.Folder) > folderLimit {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chats.create: folder takes %d bytes written out; a folder takes at most %d", jsonSize(p.Folder), folderLimit)}
	}

	return c.write(ctx, func(tx *store.Tx) error {
		made, exists, err := store.GetChat(ctx, tx, p.ID)
		if err != nil {
			return err
		}

		if exists && made.Folder != p.Folder {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a chat with another folder; make a new ID for each chat", p.ID)}
		}

		// A resend answers as the first create did, whatever the engine
		// offers by now.
		if exists {
			return nil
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

		if p.Title == "" && p.Model == nil && p.Thinking == "" {
			return &api.Error{Code: api.CodeBadRequest, Message: "chats.update: give a title, a model or a thinking level to change"}
		}

		if err := c.offered(p.Model); err != nil {
			return err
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
	after := store.Top
	if p.Before != nil {
		after = store.Mark{Sequence: p.Before.Sequence, Chat: p.Before.Chat}
	}

	var listed []store.Row

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var err error

		if p.Parent != nil {
			listed, err = store.ChildRows(ctx, from, *p.Parent, after, listRows+1)
		} else {
			listed, err = store.RootRows(ctx, from, after, listRows+1)
		}

		return err
	})

	rows, cut, _ := pageOf(rowsOf(listed[:min(len(listed), listRows)]))

	return ListPage{Chats: rows, More: cut || len(listed) > listRows}, err
}

func (c *Chats) watchList(ctx context.Context, _ api.Owner, _ api.None, emit func(ListChange) error) (api.None, error) {
	changed, forget := c.store.WatchList()
	defer forget()

	following := &listFollower{whole: true}

	for {
		change, err := c.nextList(ctx, following)
		if err != nil {
			return api.None{}, err
		}

		if err := emit(change); err != nil {
			return api.None{}, err
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// nextList reads the chats that changed since the watcher's last event, at
// one moment of the store.
func (c *Chats) nextList(ctx context.Context, following *listFollower) (ListChange, error) {
	var change ListChange

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		cursor, err := from.Position(ctx)
		if err != nil {
			return err
		}

		change = ListChange{Snapshot: following.whole}

		if !following.whole {
			rows, changedErr := store.ChangedRows(ctx, from, following.since)
			change.Chats = rowsOf(rows)
			*following = listFollower{since: cursor}

			return changedErr
		}

		roots, err := store.RootRows(ctx, from, store.Top, listRows+1)
		if err != nil {
			return err
		}

		busy, err := store.BusyChildRows(ctx, from)
		if err != nil {
			return err
		}

		// A chat an agent started that is asking or working is what the
		// owner most needs to see, so those rows are fitted first.
		left := listBytes
		working, _ := fit(rowsOf(busy[:min(len(busy), busyRows)]), &left)
		shown, cut := fit(rowsOf(roots[:min(len(roots), listRows)]), &left)

		if len(shown) == 0 && len(roots) > 0 {
			shown = rowsOf(roots[:1])
		}

		change.More = cut || len(roots) > listRows
		change.Chats = slices.Concat(shown, working)
		*following = listFollower{since: cursor}

		return nil
	})

	return change, err
}

type helloParams struct {
	api.Object

	Version string `json:"version"`
}

// hello is how an engine says it is this server's own: one of another
// version is refused, because the two ship together and speak one protocol.
func (c *Chats) hello(_ context.Context, _ api.Engine, p helloParams) (api.None, error) {
	if p.Version != c.version {
		return api.None{}, &api.Error{Code: api.CodeDenied, Message: fmt.Sprintf("This server is version %s and takes only an engine of the same version; this one is %s. Start the engine that came with the server.", c.version, p.Version)}
	}

	return api.None{}, nil
}

// write runs one write. A client sees it in the chats it watches.
func (c *Chats) write(ctx context.Context, change func(*store.Tx) error) (api.None, error) {
	return api.None{}, c.store.Write(ctx, change)
}

func requireChat(ctx context.Context, from store.Reader, chat id.Chat) (store.Chat, error) {
	saved, found, err := store.GetChat(ctx, from, chat)
	if err != nil {
		return store.Chat{}, err
	}

	if !found {
		return store.Chat{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("chat %s doesn't exist", chat)}
	}

	return saved, nil
}

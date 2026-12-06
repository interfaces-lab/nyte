// Package chats owns chats and what happens in them.
//
// A chat is a tree of entries: messages and tool results, each linked to its
// parent, with a head that says where the chat continues. What the owner
// sends waits in the chat's inbox until it is delivered. A run is one stretch
// of an engine's work on the chat; a chat has at most one run that is queued,
// running or stopping.
//
// Clients read a chat by watching it: every write answers with a cursor, and
// a watcher that has reached that cursor has seen the write.
package chats

import (
	"context"
	"fmt"
	"path/filepath"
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
}

// written is what a write answers: the position after it.
type written struct {
	api.Object

	Cursor store.Sequence `json:"cursor"`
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

type watchListParams struct {
	api.Object

	After *store.Sequence `json:"after,omitzero"`
}

// Summary is a chat as a list shows it: the chat, its newest run whatever
// its status, how many messages wait in its inbox, and how many questions
// its run is waiting on the owner to answer.
type Summary struct {
	Chat    store.Chat `json:"chat"`
	Run     *store.Run `json:"run,omitzero"`
	Waiting int        `json:"waiting"`
	Asking  int        `json:"asking"`
}

// ListChange brings a watcher of the chat list up to date through its
// cursor.
type ListChange struct {
	api.Object

	Cursor   store.Sequence `json:"cursor"`
	Snapshot bool           `json:"snapshot,omitzero"`
	Chats    []Summary      `json:"chats"`
}

// listFollower is what one watcher of the chat list has been sent.
type listFollower struct {
	since store.Sequence

	// whole says the next event must carry every chat: the caller gave no
	// cursor, or one this store never issued.
	whole bool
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
	return &Chats{store: s, folders: folders, version: version, catalog: catalog, resources: folderResources, working: map[id.Run]*working{}}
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
		api.Define("chats.create", "Start a chat with the ID given. folder is the absolute path its tools run in; without one it has none. model names the model that answers, by its provider and its ID there, and thinking how hard it thinks; models.list names the providers and their models, and the provider decides which engine answers. A model the engine doesn't offer is refused, and a chat that leaves one out follows the server's default, which models.set_default sets. A chat without a title takes one from its first message."+ids, c.create),
		api.Define("chats.update", "Change a chat: give it another title, another model or another thinking level, whichever are given. A model or thinking level takes effect with the chat's next run; the run that is going keeps what it was claimed with.", c.update),
		api.Define("chats.list", "Read every chat, newest first, each with its newest run, how many messages wait in its inbox and how many questions its run is asking. It is the first event of chats.watch_list as a plain result.", c.list),
		api.Stream("chats.watch_list", "Follow the list of chats. The call stays open and sends an event whenever any chat has changed: was created or renamed, got a message, or its run or inbox changed. An event carries each changed chat as it is now, newest first; replace the ones you hold. Without after, or when after is from another history, the first event carries every chat and says snapshot. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop.", c.watchList),
		api.Define("chats.read", "Read a chat once: the first event chats.watch would send for the same params, as a plain result.", c.read),
		api.Stream("chats.watch", "Follow one chat. The call stays open and sends an event whenever the chat has changed. An event brings the chat up to date through its cursor: the chat as it is now, with its head and whether its inbox is held; the entries that landed since; the runs that started or changed, as they are now; the whole inbox; and every question its run is waiting on. Entries form a tree through parent, and the transcript is the path from a root to the chat's head. A run carries before and after, snapshots of the chat's folder from when it was claimed and when it ended, and a tool result's entry carries after, the folder's state once that tool had run; they hold everyone's changes to the folder, not only this chat's, and are absent when the folder is in no git repository. A tool result carries edits, the edit records of what that call wrote: each file's path, status, the lines added and removed, and old and new, the text before and after as git blobs when the folder is in a repository. A run carries changes, its change card, once one of its results has an edit record: files lists each file its own records name, once, in the order it first changed them, with every record's lines summed, so a line added and removed again counts +1 −1. When the run has ended, changes also has before and after, two trees that hold just those files as they were before the run's first edit of each and after its last, in the folder's repository: pass them to git.changes and git.patches as old and new to review what the run left changed, where that line shows nothing, and to git.restore as to and from to undo it. A shell command's writes have no record, so they are on no card. Several changes can arrive as one event, so a state a run only passed through may never be seen. To apply an event, add its entries, replace the runs it names, and replace the chat, the inbox and the questions. live is the run's unsaved work, from runs.progress and from tools the server is running: each item carries the text added after offset, so append it to what you hold of that item, or replace the item when offset is 0, and drop every item an event doesn't list. A tool item is named by its call's ID and is gone once the call's result has landed; if an event brings both, the result is what counts. Without after, or when after is from another history, the first event is the whole chat and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop.", c.watch),
		api.Define("chats.send", "Send a message. On an idle chat it lands at once and starts a run. While a run is live it waits in the inbox: a steer (the default) joins the run at its next step, and a queued message waits for the run to end. A message keeps its ID when it lands as an entry. Sending to a chat whose inbox is held lifts the hold. files are files on the server's host to send with the text, or without it: each path absolute, or relative to the chat's folder. A client on another host uploads a file with PUT /api/attachments first and sends the path it answers. Each must be a regular file the server can read when the message is sent, or the message is refused, naming the path. The message lands as its text part followed by a file part for each file, which carries its absolute path, its name, its media type and its size; a message waiting in the inbox carries its files the same way. GET /api/attachments serves the bytes of a file part."+ids, c.send),
		api.Define("chats.edit", "Replace one of your messages: the new message becomes a sibling of the old one, the chat continues from it and a run starts. A run that is live is stopped first, as runs.stop would. The old branch stays. Editing a chat's first message starts another root, an entry with no parent. Messages waiting in the inbox stay, and are delivered after the new run. files are as chats.send takes them."+ids, c.edit),
		api.Define("chats.move", "Continue the chat from any of its entries, which makes that branch the transcript. It needs an idle chat: stop the run first. An entry that would leave a tool call without its result is refused; move to one after the results.", c.move),
		api.Define("inbox.remove", "Take a waiting message out of the inbox.", c.removeFromInbox),
		api.Define("inbox.deliver", "Deliver a held inbox: start the next run from it, as the end of a run would. Nothing starts when a run is live or nothing waits, so calling it again is safe.", c.deliverInbox),
		api.Define("runs.stop", "Stop the chat's run, if one is queued or going, and answer once it has stopped. Pass run to stop only that run: if it has already ended nothing is stopped, so a Stop that arrives late or is sent twice can't stop the run after it. The run takes no more writes from its engine at once and reads stopping while the server ends the processes of the tools it is running; it reads stopped only when they have exited. Text the run was showing through runs.progress and hadn't saved is saved as its last message, so what was read stays. A tool call left open gets a result with the outcome unknown, and a tool the server was running gets the outcome stopped. Messages still waiting are then held, and the chat says so, until inbox.deliver, until another message is sent, or until an edit starts a run.", c.stopRun),
		api.Define("questions.answer", "Answer a question a run is waiting on: with one of its options, or with text when it gave none. The first answer counts: answering a question that was answered, or whose run has ended, is refused as a conflict. The question is then gone from the chat, and what came of it shows in what the run writes next.", c.answer),
		api.Define("engine.hello", "Say that this engine is the server's own, once after connecting. version is the engine's and must be the server's, which server.version reports: the two ship together, and an engine of another version is refused as denied. What the engine offers it says with engine.publish.", c.hello),
		api.Stream("runs.claim", "Take the oldest queued run and hold it. Messages steered while it waited land first, so the history is complete. The call sends one event with the run, its chat and its history, and with the model and thinking level to answer with: the chat's own, or the server's default for what the chat leaves out, and absent when neither names one. instructions are what the chat's folder and the owner's home add to the system prompt, as catalog.watch says where they are found: sections, each placed by its order among the engine's own and wrapped in a tag of its order and ID such as <0010-project-context>; system, the text of .nyte/SYSTEM.md, which replaces every section; and append, the text of .nyte/APPEND_SYSTEM.md, which goes after them. It then stays open and answers with the run once it has been asked to end, so a Stop reaches the engine at once. Only the connection holding the claim can write to the run. If the call is canceled or its connection closes first, the run fails as interrupted and the chat's next waiting message starts. With wait, the call waits for a run to be queued; without it, it answers with no run when none is waiting.", c.claimRun),
		api.Define("runs.progress", "Show work the run hasn't saved yet: the text or thinking of the reply being written, or the output of a tool the engine is running. text is added to the end of the item named by item: an ID of the engine's choosing, or the call's ID for a tool. Nothing is saved and no cursor moves; chats.watch carries the items as live. Text and thinking are gone from it in the same event that brings the next entry, so call runs.append as before; a tool's output is gone once its result is recorded. Send text in batches a few times a second, not one call per token.", c.progress),
		api.Define("runs.ask", "Put a question to the owner and wait for the answer. The call stays open until it is answered and answers with the option chosen, or the text given when the question had no options. call names the tool call the question is about, when it is about one, such as a call the owner must approve. While it is open the question shows in chats.watch and counts in the chat list, on every client. The question is gone, and this call refused as ended, once the run is asked to end; canceling the call withdraws it. The engine makes the question's ID.", c.ask),
		api.Define("runs.append", "Add the assistant's message after the chat's latest entry: its text, thinking and tool_call parts, in the order the model produced them. A tool_call part carries the model's id for the call, the tool's name and its input. signature holds whatever the provider needs back with a part; the server keeps it as it is. Every call needs a result before the next message, so appending with a call still open is refused."+ids, c.appendRun),
		api.Define("runs.compact", "Save a compaction after the chat's latest entry: the engine's summary of the chat so far, which a model is given in place of every entry before it, so a chat that has outgrown its model's context window can go on. The entries before it stay in the chat, and chats.watch carries the compaction as an entry with the role compaction, to show where the chat was shortened. Compacting with a tool call open is refused."+ids, c.compactRun),
		api.Define("runs.result", "Record the result of a tool call the engine ran itself, after the chat's latest entry: its text and its outcome, ok unless given. edits are the files it wrote, each with its absolute path and its whole text before and after as old_text and new_text, leaving out old_text for a file it made and new_text for one it removed; they become the result's edit records, and the run's change card. Each call takes one result; recording one again answers with the first. A call the server is running through tools.call takes its result from there. A call still open when its run ends gets a result with the outcome unknown from the server, because nothing saved whether the tool ran.", c.recordResult),
		api.Define("runs.attachment", "Read a file sent to the run's chat, to give it to a model: its bytes as base64 and its media type as they are now. path is a file part's path, of any entry of the chat or of a message waiting in its inbox; any other path is refused. Only the connection holding the run's claim can read. A file larger than 20 MB is refused.", c.readAttachment),
		api.Define("runs.take", "Between steps, take the messages steered into the run: they land after the chat's latest entry. While a tool call is open nothing lands, so a call and its result stay together. Returns the entries after the given one on the run's branch, so a retry misses nothing.", c.takeRun),
		api.Define("runs.finish", "End a claimed run: completed, or failed when an error is given, then start the chat's next waiting message. Completing with a tool call still open is refused. The call answers once the tools the server was running for the run have exited. A run that is stopping or has ended is returned as it is.", c.finishRun),
	}
}

func (c *Chats) create(ctx context.Context, _ api.Owner, p createParams) (written, error) {
	if p.Folder != "" && !filepath.IsAbs(p.Folder) {
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chats.create: folder is %q; give an absolute path", p.Folder)}
	}

	return c.write(ctx, func(tx *store.Tx) error {
		made, exists, err := store.GetChat(ctx, tx, p.ID)
		if err != nil {
			return err
		}

		if exists && made.Folder != p.Folder {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a chat with another folder; make a new ID for each chat", p.ID)}
		}

		if err := c.offered(p.Model); err != nil {
			return err
		}

		if exists {
			return nil
		}

		now := time.Now().UTC()

		return store.InsertChat(ctx, tx, store.Chat{ID: p.ID, Title: p.Title, Folder: p.Folder, Model: p.Model, Thinking: p.Thinking, CreatedAt: now, UpdatedAt: now})
	})
}

func (c *Chats) update(ctx context.Context, _ api.Owner, p updateParams) (written, error) {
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

func (c *Chats) list(ctx context.Context, _ api.Owner, _ api.None) (ListChange, error) {
	return c.nextList(ctx, &listFollower{whole: true})
}

func (c *Chats) watchList(ctx context.Context, _ api.Owner, p watchListParams, emit func(ListChange) error) (api.None, error) {
	changed, forget := c.store.WatchList()
	defer forget()

	following := &listFollower{whole: p.After == nil}

	if p.After != nil {
		following.since = *p.After
	}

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

		// A cursor ahead of the store came from another history, such as a
		// restored backup, so nothing the client holds can be trusted.
		if following.since > cursor {
			following.since, following.whole = 0, true
		}

		chats, err := store.ChangedChats(ctx, from, following.since)
		if err != nil {
			return err
		}

		change = ListChange{Cursor: cursor, Snapshot: following.whole, Chats: make([]Summary, len(chats))}

		for i, chat := range chats {
			summary := Summary{Chat: chat}

			run, ran, runErr := store.LatestRun(ctx, from, chat.ID)
			if runErr != nil {
				return runErr
			}

			if ran {
				summary.Run = &run
			}

			waiting, inboxErr := store.Inbox(ctx, from, chat.ID)
			if inboxErr != nil {
				return inboxErr
			}

			asking, askErr := store.Questions(ctx, from, chat.ID)
			if askErr != nil {
				return askErr
			}

			summary.Waiting, summary.Asking = len(waiting), len(asking)
			change.Chats[i] = summary
		}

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

// write runs one write and answers with the position after it.
func (c *Chats) write(ctx context.Context, change func(*store.Tx) error) (written, error) {
	var result written

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if err := change(tx); err != nil {
			return err
		}

		var err error

		result.Cursor, err = tx.Position(ctx)

		return err
	})

	return result, err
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

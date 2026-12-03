// Package chats owns chats and what happens in them.
//
// A chat is a tree of entries: messages and tool results, each linked to its
// parent. What the owner sends waits in the chat's inbox until it is
// delivered. A run is one stretch of an engine's work on the chat; a chat has
// at most one run that is queued, running or stopping.
package chats

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	methodCreate = "chats.create"
	methodSend   = "chats.send"
	methodEdit   = "chats.edit"
	methodMove   = "chats.move"
	methodAppend = "runs.append"
)

type Chat struct {
	ID        id.Chat   `json:"id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"created_at"`
}

type Chats struct {
	store *store.Store

	mu      sync.Mutex
	holders map[id.Run]uint64
}

type createParams struct {
	api.Object

	Request id.Request `json:"request"`
	Title   string     `json:"title,omitzero"`
}

type chatParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
}

type chatResult struct {
	api.Object

	Chat Chat `json:"chat"`
}

type Summary struct {
	Chat    Chat `json:"chat"`
	Run     *Run `json:"run,omitzero"`
	Waiting int  `json:"waiting"`
	Held    bool `json:"held"`
}

type summaryResult struct {
	api.Object
	Summary
}

type listParams struct {
	api.Object

	Limit  int      `json:"limit,omitzero"`
	Before *id.Chat `json:"before,omitzero"`
}

type listResult struct {
	api.Object

	Chats []Summary `json:"chats"`
	Next  *id.Chat  `json:"next,omitzero"`
}

func New(s *store.Store) *Chats {
	return &Chats{store: s, holders: map[id.Run]uint64{}}
}

func (c *Chats) Methods() []api.Method {
	return []api.Method{
		api.Define(methodCreate, "Start a chat. Sending the same request ID again returns the same chat.", c.create),
		api.Define("chats.get", "Read one chat by its ID, with its live run, how many items wait in its inbox and whether they are held. Items are held after runs.stop: they wait with no run to deliver them until inbox.deliver starts the next one.", c.get),
		api.Define("chats.list", "List chats, newest first, with each one's live run, waiting count and hold. limit defaults to 50 and goes up to 500. When more chats remain the result carries next; pass it as before to read the following page.", c.list),
		api.Stream("chats.watch", "Follow one chat. The call stays open and sends an event whenever the chat has changed. An event brings the chat up to date through its cursor: the entries that landed, the runs that started or changed as they are now, the head when it moved, the inbox when it changed, and whether the inbox is held. Several changes can arrive as one event, so a state a run only passed through may never be seen. To apply an event, add its entries, replace the runs it names, and replace the head and the inbox when present. The first event always carries the inbox, and the head if the chat has one, with everything after the cursor given as after. Without after, or when after is from another history, the first event is the whole chat and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop.", c.watch),
		api.Define(methodSend, "Send a message. It waits in the chat's inbox until it is delivered, and keeps its ID when it lands as an entry: steer (the default) joins the running run at its next step or starts one, queue waits for the running run to end, attach goes along with the next delivery. When the chat is idle a steer or queue message starts a run at once, steers before queued messages. run is reported only when this message started it; an entry that lands later carries its run.", c.send),
		api.Define(methodEdit, "Replace one of your messages: the new message becomes a sibling of the old one, the chat moves to it and a run starts. While a run is going the edit waits in the inbox until the run ends; stop the run to apply it now. On a held inbox it goes ahead of the held messages. The old branch stays. Editing a chat's first message starts another root, an entry with no parent.", c.edit),
		api.Define(methodMove, "Move the chat to any of its entries, to continue from that branch. An entry that would leave a tool call without its result is refused; move to one after the results. While a run is going the move waits in the inbox until the run ends; stop the run to move now. On a held inbox it applies at once and the hold stays. Sending the same request ID again returns the same result.", c.move),
		api.Define("chats.history", "Read the messages from a root to an entry, or to the chat's current entry.", c.history),
		api.Define("chats.tree", "Read every entry in the chat in the order they landed, with each entry's number, parent and run, to draw its branches. A chat can have several roots: every entry without a parent is one, and editing the first message adds another.", c.tree),
		api.Define("chats.compare", "Compare two entries: their nearest shared entry, and each side's messages after it. Entries under different roots share nothing, so ancestor is absent and each side starts at its root.", c.compare),
		api.Define("runs.get", "Read one run.", c.getRun),
		api.Define("inbox.list", "Read the items waiting in the chat's inbox, in the order they wait. That is the order of delivery, except that a steer is delivered before the queued messages ahead of it. A message carries its delivery; an edit or a move carries its target instead.", c.listInbox),
		api.Define("inbox.edit", "Replace a waiting message's text and delivery; send both. Changing an attached message to a steer or queue message on an idle chat delivers it. Waiting edits and moves can only be removed.", c.editInbox),
		api.Define("inbox.remove", "Remove a waiting item.", c.removeFromInbox),
		api.Define("inbox.reorder", "Set the order of the waiting items; list each one exactly once.", c.reorderInbox),
		api.Define("inbox.deliver", "Deliver a held inbox: start the next waiting item's run, as the end of a run would. Returns the run it started. Nothing starts when a run is live or nothing waits, so calling it again is safe.", c.deliverInbox),
		api.Define("runs.stop", "Stop the chat's run, if one is queued or going. Pass run to stop only that run: if it has already ended, nothing is stopped and it is returned as it ended, so a Stop that arrives late or is sent twice can't stop the run after it. The run's later messages are refused at once, and the engine holding it is told. While the server ends the processes of the tools it is running for the run, the run reads stopping; it reads stopped only once they have exited, which is when this answers. A tool call left open gets a result with the outcome unknown. Edits and moves waiting at the front of the inbox then apply. Waiting messages are then held, and chats.get reports held, until inbox.deliver, until you send a steer or queue message, or until an edit starts a run.", c.stopRun),
		api.Stream("runs.claim", "Take the oldest queued run and hold it. Messages steered or attached while it waited land first, so the history is complete. The call sends one event with the run and its history, then stays open and answers with the run once it is stopping or has ended, so a Stop reaches the engine at once. Only the connection holding the claim can write to the run. If the call is canceled or its connection closes first, the run fails as interrupted and the chat's next waiting item starts. With wait, the call waits for a run to be queued; without it, it answers with no run when none is waiting.", c.claimRun),
		api.Define(methodAppend, "Add the assistant's message after the run's latest entry: its text, thinking and tool_call parts, in the order the model produced them. A tool_call part carries the model's id for the call, the tool's name and its input. signature holds whatever the provider needs back with a part; the server keeps it as it is. Every call needs a result before the next message, so appending with a call still open is refused. Sending the same request ID again returns the same entry.", c.appendRun),
		api.Define(methodResult, "Record a tool call's result after the run's latest entry: its text, and error when the tool failed. Each call takes one result, and a call the server is running through tools.call takes it from there. A call still open when its run stops, fails or is interrupted gets a result with the outcome unknown from the server, because nothing saved whether the tool ran. Sending the same request ID again returns the same entry.", c.recordResult),
		api.Define("runs.take", "Between steps, take the messages steered into the run: they land after the run's latest entry. While a tool call is open nothing lands, so a call and its result stay together. Returns the run's entries after the given one, so a retry misses nothing.", c.takeRun),
		api.Define("runs.finish", "End a claimed run: completed, or failed when an error is given, then start the next waiting item's run. Completing with a tool call still open is refused. A run that fails while the server is running one of its tools answers as stopping, and fails once the tool's processes have exited. A run that already ended is returned as it is.", c.finishRun),
	}
}

func (c *Chats) create(ctx context.Context, _ api.Owner, p createParams) (chatResult, error) {
	return writeOnce(ctx, c.store, methodCreate, p.Request, p, func(tx *store.Tx) (chatResult, error) {
		chat := Chat{ID: id.NewChat(), Title: p.Title, CreatedAt: time.Now().UTC()}

		return chatResult{Chat: chat}, store.Insert(ctx, tx, chat.ID, chat)
	})
}

func (c *Chats) get(ctx context.Context, _ api.Owner, p chatParams) (summaryResult, error) {
	var result summaryResult

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}

		result.Summary, err = summarize(ctx, from, chat)

		return err
	})

	return result, err
}

func (c *Chats) list(ctx context.Context, _ api.Owner, p listParams) (listResult, error) {
	limit := cmp.Or(p.Limit, 50)
	if limit < 1 || limit > 500 {
		return listResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chats.list: limit is %d; use 1 to 500", p.Limit)}
	}

	var result listResult

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chats, err := store.List[Chat](ctx, from, p.Before, limit+1)
		if err != nil {
			return err
		}

		if len(chats) > limit {
			chats = chats[:limit]
			result.Next = &chats[limit-1].ID
		}

		result.Chats = make([]Summary, len(chats))

		for i, chat := range chats {
			if result.Chats[i], err = summarize(ctx, from, chat); err != nil {
				return err
			}
		}

		return nil
	})

	return result, err
}

func summarize(ctx context.Context, from store.Reader, chat Chat) (Summary, error) {
	summary := Summary{Chat: chat}

	run, live, err := store.LiveRun(ctx, from, chat.ID)
	if err != nil {
		return summary, err
	}

	if live {
		summary.Run = new(runFrom(run))
	}

	waiting, err := store.Inbox(ctx, from, chat.ID)
	if err != nil {
		return summary, err
	}

	summary.Waiting = len(waiting)
	summary.Held, err = held(ctx, from, chat.ID, waiting)

	return summary, err
}

// held reports whether the chat's inbox is on hold with something to deliver.
// The hold is set when a run is stopped; it is lifted by inbox.deliver, by a
// steer or queue message, and by any run starting.
func held(ctx context.Context, from store.Reader, chat id.Chat, waiting []store.Item) (bool, error) {
	if !deliverable(waiting) {
		return false, nil
	}

	return store.Held(ctx, from, chat)
}

// deliverable reports whether something waits that a delivery would start.
// An attached message doesn't count: it only goes along with another
// delivery.
func deliverable(waiting []store.Item) bool {
	return slices.ContainsFunc(waiting, func(item store.Item) bool { return Delivery(item.Delivery) != DeliveryAttach })
}

func requireChat(ctx context.Context, from store.Reader, chat id.Chat) (Chat, error) {
	saved, found, err := store.Get[Chat](ctx, from, chat)
	if err != nil {
		return Chat{}, err
	}

	if !found {
		return Chat{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("chat %s doesn't exist", chat)}
	}

	return saved, nil
}

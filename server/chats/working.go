package chats

import (
	"context"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// working is a run an engine holds the claim of. While it stands, entries come
// to the run only through add and take, which note each here once it is on
// disk, so what working says was saved is what the store has. A run nobody
// holds has only the store to say what it did.
type working struct {
	run        id.Run
	connection uint64
	chat       id.Chat
	model      *store.Model
	compacts   bool
	folder     string
	began      time.Time
	parent     *id.Chat
	reach      Reach
	// queueHeld says the chat's queue was held when the run was claimed, as it is
	// when a failed run is tried again. A run that goes meets no later hold.
	queueHeld bool
	ended     context.Context
	end       context.CancelFunc
	endedAs   store.Run
	tools     sync.WaitGroup

	// write is held to add entries, from reading where the run stands until
	// what was added is noted. Chats.mu guards everything below.
	write sync.Mutex

	external bool
	ending   bool
	byOwner  bool
	// heldBefore says the queue was held already when the stop came.
	heldBefore bool
	keeps      bool
	settling   *settling

	head     id.Entry
	usage    *store.Usage
	open     []Part
	answered map[string]id.Entry
	edits    []Edit
	// steersRead is where the chat stood when no message waited to join the run.
	steersRead store.Sequence

	calls   map[string]*ToolCall
	unsaved map[string]*unsavedCalls
	waits   []*wait
	draft   draft
}

func (w *working) endAs(run store.Run) {
	if w.ended.Err() == nil {
		w.endedAs = run
	}
	w.end()
}

func (w *working) note(node store.Node[Message]) {
	w.head = node.ID
	switch message := node.Body; message.Role {
	case RoleAssistant:
		for _, part := range message.Parts {
			if part.Type == PartToolCall {
				w.open = append(w.open, part)
			}
		}
	case RoleTool:
		w.answered[message.Call] = node.ID
		w.open = slices.DeleteFunc(w.open, func(call Part) bool { return call.ID == message.Call })
		w.edits = append(w.edits, message.Edits...)
	}
}

// made finds a call the run made. answer is its result's entry, once it has one.
func (w *working) made(call string) (part Part, answer *id.Entry, made bool) {
	if entry, answered := w.answered[call]; answered {
		return Part{}, &entry, true
	}
	at := slices.IndexFunc(w.open, func(part Part) bool { return part.ID == call })
	if at < 0 {
		return Part{}, nil, false
	}
	return w.open[at], nil, true
}

func (c *Chats) workOf(run id.Run) *working {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.working[run]
}

// claimed is the run as the engine that claimed it holds it.
func (c *Chats) claimed(ctx context.Context, run id.Run, engine api.Engine) (*working, error) {
	c.mu.Lock()
	work := c.working[run]
	going := work != nil && !work.ending
	c.mu.Unlock()
	if going && work.connection == engine.Connection {
		return work, nil
	}
	saved, err := requireRun(ctx, c.store, run)
	switch {
	case err != nil:
		return nil, err
	case saved.Status == store.RunQueued:
		return nil, apiErrf(api.CodeConflict, "run %s hasn't been claimed yet", run)
	case saved.Status != store.RunRunning || work == nil:
		return nil, ended(run, string(saved.Status))
	case work.connection != engine.Connection:
		return nil, apiErrf(api.CodeDenied, "run %s is held by another connection's runs.claim; only that connection can write to it", run)
	}
	return nil, ended(run, "ending")
}

func ended(run id.Run, status string) error {
	return apiErrf(api.CodeEnded, "run %s is %s, so it takes no more writes", run, status)
}

func requireRun(ctx context.Context, from store.Reader, run id.Run) (store.Run, error) {
	saved, found, err := store.GetRun(ctx, from, run)
	if err != nil {
		return store.Run{}, err
	}
	if !found {
		return store.Run{}, apiErrf(api.CodeNotFound, "run %s doesn't exist", run)
	}
	return saved, nil
}

// going refuses a write to a run that began to end before the write's turn on
// the store came.
func (c *Chats) going(work *working) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if work.ending {
		return ended(work.run, "ending")
	}
	return nil
}

// add saves a message at the end of the run, whose write the caller holds.
func (c *Chats) add(ctx context.Context, work *working, entry id.Entry, msg Message, may func(*working) error) (store.Node[Message], error) {
	var added store.Node[Message]
	run := store.Run{ID: work.run, Chat: work.chat, Usage: work.usage}
	err := c.store.Write(ctx, func(tx *store.Tx) (err error) {
		if err := may(work); err != nil {
			return err
		}
		if added, err = appendTo(ctx, tx, run, &work.head, entry, msg); err != nil {
			return err
		}
		if len(msg.Edits) > 0 {
			if err := saveCardFrom(ctx, tx, run, trees{}, work.edits, msg.Edits); err != nil {
				return err
			}
		}
		if msg.Usage != nil {
			if run.Usage, err = store.AddRunUsage(ctx, tx, run, *msg.Usage); err != nil {
				return err
			}
		}
		tx.AfterCommit(func() {
			before, _ := c.store.ChatSequence(work.chat)
			c.mu.Lock()
			defer c.mu.Unlock()
			work.note(added)
			work.usage = run.Usage
			if work.steersRead == before {
				work.steersRead = tx.Position()
			}
			if msg.Role == RoleTool {
				work.draft.forget(msg.Call)
			}
			c.tellViews(work.chat, addedEntry{since: before, sequence: tx.Position(), node: added, usage: run.Usage})
		})
		return nil
	})
	return added, err
}

func appendTo(ctx context.Context, tx *store.Tx, run store.Run, parent *id.Entry, entry id.Entry, msg Message) (store.Node[Message], error) {
	added, err := store.Append(ctx, tx, run.Chat, entry, new(*parent), run.ID, msg)
	if err != nil {
		return added, err
	}
	return added, store.MoveHead(ctx, tx, run.Chat, added.ID)
}

func (c *Chats) Working() (int, <-chan struct{}) {
	c.mu.Lock()
	defer c.mu.Unlock()

	return len(c.working), c.workingChanged
}

// AtWork is a run an engine works on now.
type AtWork struct {
	Run    id.Run
	Chat   id.Chat
	Parent *id.Chat
	Folder string
	Began  time.Time
}

// AtWork lists the runs engines work on, but for compactions, the longest at
// it first, and answers with a channel closed when a run starts or ends.
func (c *Chats) AtWork() ([]AtWork, <-chan struct{}) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var going []AtWork
	for _, work := range c.working {
		if !work.compacts {
			going = append(going, AtWork{Run: work.run, Chat: work.chat, Parent: work.parent, Folder: work.folder, Began: work.began})
		}
	}
	slices.SortFunc(going, func(a, b AtWork) int { return a.Began.Compare(b.Began) })
	return going, c.workingChanged
}

func (c *Chats) wakeWorking() {
	close(c.workingChanged)
	c.workingChanged = make(chan struct{})
}

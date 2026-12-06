package chats

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

type appendParams struct {
	api.Object

	Run   id.Run   `json:"run"`
	ID    id.Entry `json:"id"`
	Parts []Part   `json:"parts"`
}

type compactParams struct {
	api.Object

	Run  id.Run   `json:"run"`
	ID   id.Entry `json:"id"`
	Text string   `json:"text"`
}

type resultParams struct {
	api.Object

	Run     id.Run  `json:"run"`
	Call    string  `json:"call"`
	Text    string  `json:"text"`
	Outcome Outcome `json:"outcome,omitzero"`
	Edits   []Write `json:"edits,omitzero"`
}

type finishParams struct {
	api.Object

	Run   id.Run `json:"run"`
	Error string `json:"error,omitzero"`
}

type runResult struct {
	api.Object

	Run store.Run `json:"run"`
}

type claimParams struct {
	api.Object

	Wait bool `json:"wait,omitzero"`
}

type claimed struct {
	api.Object

	Run     store.Run  `json:"run"`
	Chat    store.Chat `json:"chat"`
	History []Entry    `json:"history"`

	// Model and Thinking are what the run is answered with: the chat's own,
	// or the server's default for what the chat leaves out.
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`

	// Instructions are what the chat's folder adds to the system prompt,
	// read when the run is claimed.
	Instructions resources.Instructions `json:"instructions,omitzero"`
}

type claimResult struct {
	api.Object

	Run *store.Run `json:"run,omitzero"`
}

type takeParams struct {
	api.Object

	Run   id.Run   `json:"run"`
	After id.Entry `json:"after"`
}

type takeResult struct {
	api.Object

	Entries []Entry `json:"entries"`
}

type stopParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
	Run  *id.Run `json:"run,omitzero"`
}

// working is a claimed run for as long as it hasn't ended. Everything about
// a run that isn't saved is here: who holds it, the tools the server is
// running for it, and the reply it is writing. Its fields are guarded by
// Chats.mu.
type working struct {
	// connection is the engine connection whose runs.claim holds the run.
	connection uint64

	// chat, folder and head mirror the claimed run's chat so runs.progress
	// updates live output without hitting SQLite.
	chat   id.Chat
	folder string
	head   id.Entry

	// ended ends when the run is asked to end. From then the engine's writes
	// are refused, and whatever works for the run has to stop.
	ended  context.Context
	end    context.CancelFunc
	ending bool

	// calls are the tool calls the server is running, and tools is done when
	// each has saved its result.
	calls map[string]struct{}
	tools sync.WaitGroup

	// asked has, for each question the run is waiting on, where its answer
	// goes.
	asked map[id.Question]chan Answer

	draft draft
}

type conclusion struct {
	outcome store.RunStatus
	reason  string
	read    shown
	after   string
	net     trees
}

func (c *Chats) setHead(run id.Run, head id.Entry) {
	c.mu.Lock()
	if work := c.working[run]; work != nil {
		work.head = head
	}
	c.mu.Unlock()
}

// Recover ends the runs a server left unfinished when it went down. Nothing
// is working on them any more: one that was being stopped is stopped, and
// the others fail as interrupted. It runs before anything else can write, so
// the runs it reads first are still the unfinished ones when it writes.
func (c *Chats) Recover(ctx context.Context) error {
	unfinished, err := store.UnfinishedRuns(ctx, c.store)
	if err != nil {
		return err
	}

	// Each run's folder is as it was left, which is the closest there is to
	// how the run left it.
	after, net := make([]string, len(unfinished)), make([]trees, len(unfinished))

	for i, run := range unfinished {
		chat, err := requireChat(ctx, c.store, run.Chat)
		if err != nil {
			return err
		}

		after[i], net[i] = c.snapshot(ctx, chat.Folder), c.writeTrees(ctx, chat.Folder, run.ID)
	}

	return c.store.Write(ctx, func(tx *store.Tx) error {
		for i, run := range unfinished {
			if err := conclude(ctx, tx, run, conclusion{
				outcome: store.RunFailed,
				reason:  "interrupted: the server stopped while the run was running",
				after:   after[i],
				net:     net[i],
			}); err != nil {
				return err
			}
		}

		return nil
	})
}

// claimRun is the engine's lease on a run: the run is the engine's for as long
// as this call stays open. That needs no timer, which a sleeping laptop would
// expire, and the engine learns of a Stop the moment the call answers.
func (c *Chats) claimRun(ctx context.Context, engine api.Engine, p claimParams, emit func(claimed) error) (claimResult, error) {
	taken, work, err := c.claimQueued(ctx, engine)
	if err != nil {
		return claimResult{}, err
	}

	if taken == nil {
		if !p.Wait {
			return claimResult{}, nil
		}

		queued, forget := c.store.WatchQueue()
		defer forget()

		for taken == nil {
			taken, work, err = c.claimQueued(ctx, engine)
			if err != nil {
				return claimResult{}, err
			}

			if taken != nil {
				break
			}

			select {
			case <-queued:
			case <-ctx.Done():
				return claimResult{}, ctx.Err()
			}
		}
	}

	// The engine learns of the run only from the event, so nothing it does can
	// be in the folder yet.
	taken.Run.Before = c.snapshot(ctx, work.folder)

	// Without a snapshot the run stays as the claim wrote it: a write that
	// changes nothing would still move every watcher's cursor.
	if taken.Run.Before != "" {
		if beforeErr := c.store.Write(ctx, func(tx *store.Tx) error { return store.SetRunBefore(ctx, tx, taken.Run, taken.Run.Before) }); beforeErr != nil {
			return claimResult{}, c.dropped(ctx, taken.Run.ID, beforeErr)
		}
	}

	if c.resources != nil {
		if taken.Instructions, err = c.resources.Instructions(ctx, work.folder); err != nil {
			return claimResult{}, c.dropped(ctx, taken.Run.ID, err)
		}
	}

	if emitErr := emit(*taken); emitErr != nil {
		return claimResult{}, c.dropped(ctx, taken.Run.ID, emitErr)
	}

	select {
	case <-work.ended.Done():
	case <-ctx.Done():
		return claimResult{}, c.dropped(ctx, taken.Run.ID, ctx.Err())
	}

	run, err := requireRun(context.WithoutCancel(ctx), c.store, taken.Run.ID)

	return claimResult{Run: &run}, err
}

// claimQueued takes the oldest queued run for the engine's connection, or
// returns nil when none waits.
func (c *Chats) claimQueued(ctx context.Context, engine api.Engine) (*claimed, *working, error) {
	var taken *claimed

	var work *working

	var running id.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, found, err := store.OldestQueuedRun(ctx, tx)
		if err != nil || !found {
			return err
		}

		running = run.ID

		if startErr := store.SetRunStatus(ctx, tx, run, store.RunRunning, ""); startErr != nil {
			return startErr
		}

		run.Status = store.RunRunning

		if landErr := landSteers(ctx, tx, run); landErr != nil {
			return landErr
		}

		chat, err := requireChat(ctx, tx, run.Chat)
		if err != nil {
			return err
		}

		// The run is working from inside the write that makes it running, so
		// whatever reads it as running finds it here to end it.
		asked, end := context.WithCancel(context.Background())
		var head id.Entry
		if chat.Head != nil {
			head = *chat.Head
		}

		work = &working{connection: engine.Connection, chat: run.Chat, folder: chat.Folder, head: head, ended: asked, end: end, calls: map[string]struct{}{}, asked: map[id.Question]chan Answer{}}

		c.mu.Lock()
		c.working[run.ID] = work
		c.mu.Unlock()

		chosen, err := store.GetDefault(ctx, tx)
		if err != nil {
			return err
		}

		path, err := store.Path[Message](ctx, tx, run.Chat, *chat.Head)
		taken = &claimed{Run: run, Chat: chat, History: entriesFrom(path), Model: cmp.Or(chat.Model, chosen.Model), Thinking: cmp.Or(chat.Thinking, chosen.Thinking)}

		return err
	})
	if err != nil {
		// The write didn't happen, so neither did the claim.
		if work != nil {
			work.end()
		}

		c.mu.Lock()
		delete(c.working, running)
		c.mu.Unlock()

		return nil, nil, err
	}

	return taken, work, nil
}

// dropped handles a claim that ended before its run was asked to end, and
// returns why it ended. An engine that let go fails the run. A server that is
// stopping leaves it alone: the engine did nothing wrong, and Recover gives
// the run the right reason at the next start.
func (c *Chats) dropped(ctx context.Context, run id.Run, cause error) error {
	if errors.Is(context.Cause(ctx), api.ErrStopping) {
		return cause
	}

	_, err := c.end(ctx, run, store.RunFailed, "interrupted: the engine let go of the run before finishing it")

	return errors.Join(cause, err)
}

// compactRun saves the engine's summary of the chat so far as an entry of
// its own.
func (c *Chats) compactRun(ctx context.Context, engine api.Engine, p compactParams) (entryResult, error) {
	if p.Text == "" {
		return entryResult{}, &api.Error{Code: api.CodeBadRequest, Message: "runs.compact: text is empty"}
	}

	var result entryResult

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		compacted, again, err := store.Lookup[Message](ctx, tx, p.ID)
		if err != nil {
			return err
		}

		if again {
			result.Entry = entryFrom(compacted)
			if compacted.Run != run.ID || compacted.Body.Role != RoleCompaction {
				return idConflict(p.ID)
			}

			return nil
		}

		if _, err = c.requireClaim(run, engine); err != nil {
			return err
		}

		_, open, err := toolCalls(ctx, tx, run.ID)
		if err != nil {
			return err
		}

		if len(open) > 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s is waiting on the result of tool call %q; record it before compacting, so a call and its result stay on one side of the summary", run.ID, open[0].ID)}
		}

		result.Entry, err = appendToRun(ctx, tx, run, p.ID, textMessage(RoleCompaction, p.Text), "")
		if err == nil {
			c.setHead(run.ID, result.Entry.ID)
		}

		return err
	})

	return result, err
}

func (c *Chats) appendRun(ctx context.Context, engine api.Engine, p appendParams) (entryResult, error) {
	if err := checkParts(p.Parts); err != nil {
		return entryResult{}, err
	}

	var result entryResult

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		appended, again, err := store.Lookup[Message](ctx, tx, p.ID)
		if err != nil {
			return err
		}

		// A resend of a message this run already saved answers with it.
		if again {
			result.Entry = entryFrom(appended)
			if appended.Run != run.ID || appended.Body.Role != RoleAssistant {
				return idConflict(p.ID)
			}

			return nil
		}

		if _, err = c.requireClaim(run, engine); err != nil {
			return err
		}

		made, open, err := toolCalls(ctx, tx, run.ID)
		if err != nil {
			return err
		}

		if len(open) > 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s is waiting on the result of tool call %q; record it with runs.result first", run.ID, open[0].ID)}
		}

		for _, part := range p.Parts {
			if part.Type == PartToolCall && slices.ContainsFunc(made, func(call Part) bool { return call.ID == part.ID }) {
				return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s already made a tool call with the id %q", run.ID, part.ID)}
			}
		}

		result.Entry, err = appendToRun(ctx, tx, run, p.ID, Message{Role: RoleAssistant, Parts: p.Parts}, "")
		if err == nil {
			c.setHead(run.ID, result.Entry.ID)
		}

		return err
	})

	return result, err
}

func (c *Chats) recordResult(ctx context.Context, engine api.Engine, p resultParams) (entryResult, error) {
	if err := checkWrites(p.Edits); err != nil {
		return entryResult{}, err
	}

	var first *Entry

	var folder string

	// The folder is read before the write, which mustn't wait on files, so the
	// call's result is looked for first: a resend takes no snapshot, because
	// the folder may have changed since the first.
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		run, err := requireRun(ctx, from, p.Run)
		if err != nil {
			return err
		}

		if _, first, err = findCall(ctx, from, run, p.Call); err != nil || first != nil {
			return err
		}

		chat, err := requireChat(ctx, from, run.Chat)
		folder = chat.Folder

		return err
	}); err != nil {
		return entryResult{}, err
	}

	// Each call takes one result, so a second answers with the first.
	if first != nil {
		return entryResult{Entry: *first}, nil
	}

	snapshot, edits := c.snapshot(ctx, folder), c.record(ctx, folder, p.Edits)

	var result entryResult

	var run store.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		var err error

		if run, err = requireRun(ctx, tx, p.Run); err != nil {
			return err
		}

		called, answer, err := findCall(ctx, tx, run, p.Call)
		if err != nil {
			return err
		}

		// A resend that raced the first result answers with it, too.
		if answer != nil {
			result.Entry = *answer

			return nil
		}

		work, err := c.requireClaim(run, engine)
		if err != nil {
			return err
		}

		c.mu.Lock()
		_, serverRunning := work.calls[p.Call]
		c.mu.Unlock()

		if serverRunning {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the server is running tool call %q; tools.call answers with its result", p.Call)}
		}

		result.Entry, err = appendToRun(ctx, tx, run, id.NewEntry(), resultMessage(called, p.Text, cmp.Or(p.Outcome, OutcomeOK), edits), snapshot)
		if err == nil {
			c.setHead(run.ID, result.Entry.ID)
		}

		return err
	})
	if err != nil {
		return entryResult{}, err
	}

	c.mu.Lock()
	if work := c.working[run.ID]; work != nil {
		work.draft.forget(p.Call)
	}
	c.mu.Unlock()

	c.store.Wake(run.Chat)

	return result, nil
}

func (c *Chats) finishRun(ctx context.Context, engine api.Engine, p finishParams) (runResult, error) {
	run, err := requireRun(ctx, c.store, p.Run)
	if err != nil {
		return runResult{}, err
	}

	if run.Status != store.RunQueued && run.Status != store.RunRunning {
		return runResult{Run: run}, nil
	}

	if _, claimErr := c.requireClaim(run, engine); claimErr != nil {
		return runResult{}, claimErr
	}

	outcome := store.RunFailed

	if p.Error == "" {
		outcome = store.RunCompleted

		_, open, callsErr := toolCalls(ctx, c.store, run.ID)
		if callsErr != nil {
			return runResult{}, callsErr
		}

		if len(open) > 0 {
			return runResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s can't complete with tool call %q still open; record its result, or finish with an error", run.ID, open[0].ID)}
		}
	}

	if _, endErr := c.end(ctx, run.ID, outcome, p.Error); endErr != nil {
		return runResult{}, endErr
	}

	run, err = requireRun(context.WithoutCancel(ctx), c.store, p.Run)

	return runResult{Run: run}, err
}

func (c *Chats) takeRun(ctx context.Context, engine api.Engine, p takeParams) (takeResult, error) {
	var result takeResult

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		if _, claimErr := c.requireClaim(run, engine); claimErr != nil {
			return claimErr
		}

		// A message that landed between a tool call and its result would split
		// them, and model providers refuse such a history. Steered messages
		// wait until every call has its result.
		_, open, err := toolCalls(ctx, tx, run.ID)
		if err != nil {
			return err
		}

		if len(open) == 0 {
			if landErr := landSteers(ctx, tx, run); landErr != nil {
				return landErr
			}
		}

		chat, err := requireChat(ctx, tx, run.Chat)
		if err != nil {
			return err
		}

		if chat.Head != nil {
			c.setHead(run.ID, *chat.Head)
		}

		path, err := store.Path[Message](ctx, tx, run.Chat, *chat.Head)
		if err != nil {
			return err
		}

		seen := slices.IndexFunc(path, func(node store.Node[Message]) bool { return node.ID == p.After })
		if seen < 0 {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("entry %s isn't on run %s's branch", p.After, run.ID)}
		}

		result.Entries = entriesFrom(path[seen+1:])

		return nil
	})

	return result, err
}

func (c *Chats) stopRun(ctx context.Context, _ api.Owner, p stopParams) (written, error) {
	var live *store.Run

	// The cursor is read here for the case where nothing is stopped.
	result, err := c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}

		run, found, err := store.LiveRun(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		// A run that is named and is no longer the live one has ended. A Stop
		// that arrives late, or is sent twice, must not stop the run after it.
		if p.Run != nil && (!found || run.ID != *p.Run) {
			named, err := requireRun(ctx, tx, *p.Run)
			if err != nil {
				return err
			}

			if named.Chat != p.Chat {
				return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("run %s isn't in chat %s", named.ID, p.Chat)}
			}

			return nil
		}

		if found {
			live = &run
		}

		return nil
	})
	if err != nil || live == nil {
		return result, err
	}

	cursor, err := c.stop(ctx, *live)

	return written{Cursor: cursor}, err
}

// stop ends a live run as stopped and returns the position after. A run no
// engine has claimed is stopped in one write. A running one is first made
// stopping, which everyone sees at once and a restart would remember, and
// then takes the same end every run takes.
//
// The inbox is held from the moment the stop is asked, not from when the run
// has stopped. A message sent in between lifts the hold like any other, so
// the chat goes on with it once the run is out of the way.
func (c *Chats) stop(ctx context.Context, run store.Run) (store.Sequence, error) {
	// A stop runs to the end once begun, whatever happens to the request that
	// asked: one that hung up halfway would leave some of what the run
	// delegated still running.
	ctx = context.WithoutCancel(ctx)

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		now, err := requireRun(ctx, tx, run.ID)
		if err != nil || !now.Status.Live() {
			return err
		}

		if err := store.SetHeld(ctx, tx, now.Chat, true); err != nil {
			return err
		}

		if now.Status == store.RunQueued {
			return conclude(ctx, tx, now, conclusion{outcome: store.RunStopped})
		}

		return store.SetRunStatus(ctx, tx, now, store.RunStopping, "")
	})
	if err != nil {
		return 0, err
	}

	// A stop reaches what the run delegated, too, and before the run itself
	// has stopped: a report that a stopped child then gives lands in an inbox
	// that is already held, so it can't start the parent again.
	delegated, err := store.ChildrenOfRun(ctx, c.store, run.ID)
	if err != nil {
		return 0, err
	}

	for _, child := range delegated {
		live, found, err := store.LiveRun(ctx, c.store, child.ID)
		if err != nil {
			return 0, err
		}

		if !found {
			continue
		}

		if _, err := c.stop(ctx, live); err != nil {
			return 0, err
		}
	}

	return c.end(ctx, run.ID, store.RunStopped, "")
}

// end is the one way a run ends. The engine's writes stop at once and what
// works for the run is told to stop; the tools the server was running are
// waited for, so the run doesn't read as ended while they still work; then
// one write records the outcome, with the folder as the run left it and the
// trees of its own net change, and moves the chat on. Once begun it runs to
// the end, whatever happens to the request that asked.
func (c *Chats) end(ctx context.Context, run id.Run, outcome store.RunStatus, reason string) (store.Sequence, error) {
	ctx = context.WithoutCancel(ctx)

	c.mu.Lock()
	work := c.working[run]

	if work != nil {
		work.ending = true
		work.end()
	}

	c.mu.Unlock()

	var read shown

	var after string

	var net trees

	// Only a run this server claimed is working. Any other was never claimed,
	// or has already ended, so it takes no snapshot.
	if work != nil {
		work.tools.Wait()

		// The server's tools have exited, so the folder is as the run left it,
		// and the run takes no more results, so its records are all in.
		after, net = c.snapshot(ctx, work.folder), c.writeTrees(ctx, work.folder, run)

		c.mu.Lock()
		read = work.draft.read()
		c.mu.Unlock()
	}

	var cursor store.Sequence

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		saved, err := requireRun(ctx, tx, run)
		if err != nil {
			return err
		}

		if saved.Status.Live() {
			if endErr := conclude(ctx, tx, saved, conclusion{outcome: outcome, reason: reason, read: read, after: after, net: net}); endErr != nil {
				return endErr
			}
		}

		cursor, err = tx.Position(ctx)

		return err
	})
	if err != nil {
		return 0, err
	}

	c.mu.Lock()
	delete(c.working, run)
	c.mu.Unlock()

	return cursor, nil
}

// conclude records how a run ended, the state of its folder after, and its
// change card with the trees of its net change, and moves the chat on: the
// next waiting message starts, unless the inbox is held, as a stop leaves
// it.
func conclude(ctx context.Context, tx *store.Tx, run store.Run, end conclusion) error {
	// A run that was being stopped is stopped, whatever else then asked it to
	// end: a Stop is what holds the inbox.
	if run.Status == store.RunStopping {
		end.outcome, end.reason = store.RunStopped, ""
	}

	chat, err := requireChat(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	_, open, err := toolCalls(ctx, tx, run.ID)
	if err != nil {
		return err
	}

	// Every tool call still open gets a result, so the history stays one a
	// model provider accepts. Nothing saved whether those tools ran, which is
	// what the unknown outcome says.
	for _, call := range open {
		unknown := resultMessage(call, "No result was saved for this call before its run ended. The tool may or may not have run.", OutcomeUnknown, nil)

		if _, err = appendToRun(ctx, tx, run, id.NewEntry(), unknown, ""); err != nil {
			return err
		}
	}

	// What the owner has read of a reply stays in the chat, though the engine
	// never got to save it. It can't follow a call that was left open, and a
	// run that completed chose what to save.
	if len(open) == 0 && end.outcome != store.RunCompleted && chat.Head != nil && end.read.after == *chat.Head && len(end.read.text) > 0 {
		if _, err = appendToRun(ctx, tx, run, id.NewEntry(), Message{Role: RoleAssistant, Parts: end.read.text}, ""); err != nil {
			return err
		}
	}

	if endErr := store.SetRunStatus(ctx, tx, run, end.outcome, end.reason); endErr != nil {
		return endErr
	}

	if afterErr := store.SetRunAfter(ctx, tx, run, end.after); afterErr != nil {
		return afterErr
	}

	if cardErr := saveCard(ctx, tx, run, end.net); cardErr != nil {
		return cardErr
	}

	// Nobody is left to hear an answer to what the run had asked.
	if closeErr := store.CloseRunQuestions(ctx, tx, run); closeErr != nil {
		return closeErr
	}

	run.Status, run.Error = end.outcome, end.reason

	if reportErr := reportToParent(ctx, tx, chat, run); reportErr != nil {
		return reportErr
	}

	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	// A hold with nothing to hold is over.
	if chat.Held && len(waiting) == 0 {
		return store.SetHeld(ctx, tx, run.Chat, false)
	}

	return dispatch(ctx, tx, run.Chat)
}

// landSteers lands the messages steered into the run.
func landSteers(ctx context.Context, tx *store.Tx, run store.Run) error {
	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	steering := steers(waiting)
	if len(steering) == 0 {
		return nil
	}

	chat, err := requireChat(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	_, err = land(ctx, tx, run.Chat, chat.Head, run.ID, steering)

	return err
}

// appendToRun adds an entry of the run's after the chat's head and moves the
// head to it. snapshot is the folder's state after a tool, for its result. A
// result with edit records brings the run's change card up to date.
func appendToRun(ctx context.Context, tx *store.Tx, run store.Run, entry id.Entry, message Message, snapshot string) (Entry, error) {
	chat, err := requireChat(ctx, tx, run.Chat)
	if err != nil {
		return Entry{}, err
	}

	node, err := store.Append(ctx, tx, run.Chat, entry, chat.Head, run.ID, message, snapshot)
	if err != nil {
		return Entry{}, err
	}

	if len(message.Edits) > 0 {
		if cardErr := saveCard(ctx, tx, run, trees{}); cardErr != nil {
			return Entry{}, cardErr
		}
	}

	return entryFrom(node), store.MoveHead(ctx, tx, run.Chat, node.ID)
}

// requireClaim is the fence on an engine's writes: the run has to be running,
// not asked to end, and claimed by the connection that is asking.
func (c *Chats) requireClaim(run store.Run, engine api.Engine) (*working, error) {
	if run.Status == store.RunQueued {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s hasn't been claimed yet", run.ID)}
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	work := c.working[run.ID]

	if run.Status != store.RunRunning || work == nil {
		return nil, ended(run.ID, string(run.Status))
	}

	if work.connection != engine.Connection {
		return nil, &api.Error{Code: api.CodeDenied, Message: fmt.Sprintf("run %s is held by another connection's runs.claim; only that connection can write to it", run.ID)}
	}

	if work.ending {
		return nil, ended(run.ID, "ending")
	}

	return work, nil
}

func ended(run id.Run, status string) error {
	return &api.Error{Code: api.CodeEnded, Message: fmt.Sprintf("run %s is %s, so it takes no more writes", run, status)}
}

func requireRun(ctx context.Context, from store.Reader, run id.Run) (store.Run, error) {
	saved, found, err := store.GetRun(ctx, from, run)
	if err != nil {
		return store.Run{}, err
	}

	if !found {
		return store.Run{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("run %s doesn't exist", run)}
	}

	return saved, nil
}

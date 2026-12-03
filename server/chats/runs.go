package chats

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	methodResult = "runs.result"

	interruptedByRestart = "interrupted: the server stopped while the run was running"
	interruptedByEngine  = "interrupted: the engine let go of the run before finishing it"
)

type Run struct {
	ID     id.Run          `json:"id"`
	Chat   id.Chat         `json:"chat"`
	Input  id.Entry        `json:"input"`
	Tip    id.Entry        `json:"tip"`
	Status store.RunStatus `json:"status"`
	Error  string          `json:"error,omitzero"`
}

type runParams struct {
	api.Object

	Run id.Run `json:"run"`
}

type appendParams struct {
	api.Object

	Run     id.Run     `json:"run"`
	Request id.Request `json:"request"`
	Parts   []Part     `json:"parts"`
}

type resultParams struct {
	api.Object

	Run     id.Run     `json:"run"`
	Request id.Request `json:"request"`
	Call    string     `json:"call"`
	Text    string     `json:"text"`
	Error   bool       `json:"error,omitzero"`
}

type finishParams struct {
	api.Object

	Run   id.Run `json:"run"`
	Error string `json:"error,omitzero"`
}

type runResult struct {
	api.Object

	Run Run `json:"run"`
}

type claimParams struct {
	api.Object

	Wait bool `json:"wait,omitzero"`
}

type claimed struct {
	api.Object

	Run     Run     `json:"run"`
	History []Entry `json:"history"`
}

type claimResult struct {
	api.Object

	Run *Run `json:"run,omitzero"`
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

type stopResult struct {
	api.Object

	Run    *Run           `json:"run,omitzero"`
	Cursor store.Sequence `json:"cursor"`
}

// Recover ends the runs a server left running when it went down. Nothing is
// running for them any more, so each takes the outcome it was already waiting
// for, or fails as interrupted.
func (c *Chats) Recover(ctx context.Context) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		running, err := store.RunningRuns(ctx, tx)
		if err != nil {
			return err
		}

		for _, run := range running {
			outcome, reason := store.RunFailed, interruptedByRestart

			if run.Status == store.RunStopping {
				outcome, reason = run.Ending, run.Error
			}

			if err := conclude(ctx, tx, run, outcome, reason); err != nil {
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
	taken, err := c.claimQueued(ctx)
	if err != nil {
		return claimResult{}, err
	}

	if taken == nil {
		if !p.Wait {
			return claimResult{}, nil
		}

		if taken, err = c.waitToClaim(ctx); err != nil {
			return claimResult{}, err
		}
	}

	c.hold(taken.Run.ID, engine)
	defer c.release(taken.Run.ID)

	if emitErr := emit(*taken); emitErr != nil {
		return claimResult{}, c.dropped(ctx, taken.Run.ID, emitErr)
	}

	run, err := c.waitUntil(ctx, taken.Run.ID, func(run store.Run) bool { return run.Status != store.RunRunning })
	if err != nil {
		return claimResult{}, c.dropped(ctx, taken.Run.ID, err)
	}

	return claimResult{Run: new(runFrom(run))}, nil
}

// claimQueued takes the oldest queued run, or returns nil when none waits.
func (c *Chats) claimQueued(ctx context.Context) (*claimed, error) {
	var taken *claimed

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, found, err := store.ClaimRun(ctx, tx)
		if err != nil {
			return err
		}

		if !found {
			return nil
		}

		if run, err = landSteering(ctx, tx, run); err != nil {
			return err
		}

		path, err := store.Path[Message](ctx, tx, run.Chat, run.Tip)
		taken = &claimed{Run: runFrom(run), History: entriesFrom(path)}

		return err
	})

	return taken, err
}

// waitToClaim claims the next run to be queued. It listens before it looks,
// so a run queued between the two still wakes it.
func (c *Chats) waitToClaim(ctx context.Context) (*claimed, error) {
	queued, forget := c.store.WatchQueue()
	defer forget()

	for {
		taken, err := c.claimQueued(ctx)
		if err != nil {
			return nil, err
		}

		if taken != nil {
			return taken, nil
		}

		select {
		case <-queued:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

// dropped handles a claim that ended before its run did. An engine that let
// go fails the run. A server that is stopping leaves it alone: the engine did
// nothing wrong, and Recover gives the run the right reason at the next start.
func (c *Chats) dropped(ctx context.Context, run id.Run, cause error) error {
	if errors.Is(context.Cause(ctx), api.ErrStopping) {
		return cause
	}

	return errors.Join(cause, c.letGo(ctx, run))
}

// letGo fails a run whose engine dropped its claim. The caller's context is
// already canceled, so the write gets one of its own.
func (c *Chats) letGo(ctx context.Context, run id.Run) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()

	return c.store.Write(ctx, func(tx *store.Tx) error {
		saved, err := requireRun(ctx, tx, run)
		if err != nil {
			return err
		}

		// A run that is already stopping or has ended needs nothing more.
		if saved.Status != store.RunRunning {
			return nil
		}

		return end(ctx, tx, saved, store.RunFailed, interruptedByEngine)
	})
}

func (c *Chats) appendRun(ctx context.Context, engine api.Engine, p appendParams) (entryResult, error) {
	if err := checkParts(p.Parts); err != nil {
		return entryResult{}, err
	}

	return writeOnce(ctx, c.store, methodAppend, p.Request, p, func(tx *store.Tx) (entryResult, error) {
		run, err := c.requireHeld(ctx, tx, engine, p.Run)
		if err != nil {
			return entryResult{}, err
		}

		made, open, err := toolCalls(ctx, tx, run.ID)
		if err != nil {
			return entryResult{}, err
		}

		if len(open) > 0 {
			return entryResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s is waiting on the result of tool call %q; record it with runs.result first", run.ID, open[0].ID)}
		}

		for _, part := range p.Parts {
			if part.Type == PartToolCall && slices.ContainsFunc(made, func(call Part) bool { return call.ID == part.ID }) {
				return entryResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s already made a tool call with the id %q", run.ID, part.ID)}
			}
		}

		node, err := appendToRun(ctx, tx, &run, Message{Role: RoleAssistant, Parts: p.Parts})

		return entryResult{Entry: entryFrom(node)}, err
	})
}

func (c *Chats) recordResult(ctx context.Context, engine api.Engine, p resultParams) (entryResult, error) {
	return writeOnce(ctx, c.store, methodResult, p.Request, p, func(tx *store.Tx) (entryResult, error) {
		run, err := c.requireHeld(ctx, tx, engine, p.Run)
		if err != nil {
			return entryResult{}, err
		}

		started, err := store.StartedCalls(ctx, tx, run.ID)
		if err != nil {
			return entryResult{}, err
		}

		if slices.Contains(started, p.Call) {
			return entryResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the server is running tool call %q; tools.call answers with its result", p.Call)}
		}

		outcome := OutcomeOK

		if p.Error {
			outcome = OutcomeError
		}

		entry, err := appendResult(ctx, tx, run, p.Call, p.Text, outcome)

		return entryResult{Entry: entry}, err
	})
}

// OpenCall reads one of the run's tool calls that has no result yet, for the
// engine connection that holds the run.
func (c *Chats) OpenCall(ctx context.Context, engine api.Engine, run id.Run, call string) (Part, error) {
	var found Part

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		saved, err := c.requireHeld(ctx, from, engine, run)
		if err != nil {
			return err
		}

		found, err = openCall(ctx, from, saved, call)

		return err
	})

	return found, err
}

// StartCall records that the server is about to run a tool call. From then
// until Result, the engine can't record a result for the call itself, and the
// run can't end: an end asked for meanwhile waits as stopping. Because this
// and every end are writes to one store, a call can never start for a run
// that has already been told to end.
func (c *Chats) StartCall(ctx context.Context, engine api.Engine, run id.Run, call string) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		saved, err := c.requireHeld(ctx, tx, engine, run)
		if err != nil {
			return err
		}

		if _, openErr := openCall(ctx, tx, saved, call); openErr != nil {
			return openErr
		}

		started, err := store.StartedCalls(ctx, tx, run)
		if err != nil {
			return err
		}

		if slices.Contains(started, call) {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the server already started tool call %q", call)}
		}

		return store.StartCall(ctx, tx, run, call)
	})
}

// Result records the result of a call the server started, then lets the run
// end if it was only waiting for that.
func (c *Chats) Result(ctx context.Context, run id.Run, call, text string, outcome Outcome) (Entry, error) {
	var entry Entry

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		saved, err := requireRun(ctx, tx, run)
		if err != nil {
			return err
		}

		if saved.Status != store.RunRunning && saved.Status != store.RunStopping {
			return &api.Error{Code: api.CodeEnded, Message: fmt.Sprintf("run %s is %s, so it takes no more results", saved.ID, saved.Status)}
		}

		if entry, err = appendResult(ctx, tx, saved, call, text, outcome); err != nil {
			return err
		}

		if finishErr := store.FinishCall(ctx, tx, run, call); finishErr != nil {
			return finishErr
		}

		started, err := store.StartedCalls(ctx, tx, run)
		if err != nil {
			return err
		}

		if saved.Status != store.RunStopping || len(started) > 0 {
			return nil
		}

		// This was the last call the stopping run was waiting for. Its tip
		// moved with the result just saved, so read it again.
		if saved, err = requireRun(ctx, tx, run); err != nil {
			return err
		}

		return conclude(ctx, tx, saved, saved.Ending, saved.Error)
	})

	return entry, err
}

// WaitWhileRunning returns once the run is stopping or has ended, which is
// when whatever the server is running for it has to end too.
func (c *Chats) WaitWhileRunning(ctx context.Context, run id.Run) error {
	_, err := c.waitUntil(ctx, run, func(run store.Run) bool { return run.Status != store.RunRunning })

	return err
}

func (c *Chats) finishRun(ctx context.Context, engine api.Engine, p finishParams) (runResult, error) {
	var ended store.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		if run.Status != store.RunQueued && run.Status != store.RunRunning {
			ended = run

			return nil
		}

		if run, err = c.requireHeld(ctx, tx, engine, p.Run); err != nil {
			return err
		}

		if p.Error != "" {
			err = end(ctx, tx, run, store.RunFailed, p.Error)
		} else {
			err = complete(ctx, tx, run)
		}

		if err != nil {
			return err
		}

		ended, err = requireRun(ctx, tx, p.Run)

		return err
	})
	if err != nil {
		return runResult{}, err
	}

	return runResult{Run: runFrom(ended)}, nil
}

func (c *Chats) takeRun(ctx context.Context, engine api.Engine, p takeParams) (takeResult, error) {
	var path []store.Node[Message]

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := c.requireHeld(ctx, tx, engine, p.Run)
		if err != nil {
			return err
		}

		// A message that landed between a tool call and its result would split
		// them, and model providers refuse such a history. Steered messages
		// wait until every call has its result.
		_, open, err := toolCalls(ctx, tx, run.ID)
		if err != nil {
			return err
		}

		if len(open) == 0 {
			if run, err = landSteering(ctx, tx, run); err != nil {
				return err
			}
		}

		loaded, loadErr := store.Path[Message](ctx, tx, run.Chat, run.Tip)
		if loadErr != nil {
			return loadErr
		}

		seen := slices.IndexFunc(loaded, func(node store.Node[Message]) bool { return node.ID == p.After })
		if seen < 0 {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("entry %s isn't on run %s's branch", p.After, run.ID)}
		}

		path = loaded[seen+1:]

		return nil
	})
	if err != nil {
		return takeResult{}, err
	}

	return takeResult{Entries: entriesFrom(path)}, nil
}

func (c *Chats) stopRun(ctx context.Context, _ api.Owner, p stopParams) (stopResult, error) {
	var asked *store.Run

	var result stopResult

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		var err error

		if asked, err = askToStop(ctx, tx, p); err != nil {
			return err
		}

		result.Cursor, err = store.Position(ctx, tx)

		return err
	})
	if err != nil {
		return stopResult{}, err
	}

	if asked == nil {
		return result, nil
	}

	stopped, err := c.waitUntil(ctx, asked.ID, func(run store.Run) bool { return run.Status != store.RunStopping })
	if err != nil {
		return stopResult{}, err
	}

	result.Run = new(runFrom(stopped))
	result.Cursor, err = store.Position(ctx, c.store)

	return result, err
}

// askToStop asks the chat's live run to stop and returns it. When the caller
// names a run that is no longer the live one, nothing is stopped and that run
// is returned as it ended: a Stop that arrives late, or is sent twice, must
// not stop the run that came after.
func askToStop(ctx context.Context, tx *store.Tx, p stopParams) (*store.Run, error) {
	if _, err := requireChat(ctx, tx, p.Chat); err != nil {
		return nil, err
	}

	live, found, err := store.LiveRun(ctx, tx, p.Chat)
	if err != nil {
		return nil, err
	}

	if p.Run != nil && (!found || live.ID != *p.Run) {
		named, err := requireRun(ctx, tx, *p.Run)
		if err != nil {
			return nil, err
		}

		if named.Chat != p.Chat {
			return nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("run %s isn't in chat %s", named.ID, p.Chat)}
		}

		return &named, nil
	}

	if !found {
		return nil, nil
	}

	return &live, end(ctx, tx, live, store.RunStopped, "")
}

func (c *Chats) getRun(ctx context.Context, _ api.Owner, p runParams) (runResult, error) {
	run, err := requireRun(ctx, c.store, p.Run)
	if err != nil {
		return runResult{}, err
	}

	return runResult{Run: runFrom(run)}, nil
}

// end asks a running or queued run to end with the given outcome. If the
// server is running tool calls for it, the run is only fenced here and reads
// as stopping; Result concludes it once the last of those calls has its
// result, so a run never reads as ended while its tools are still working.
func end(ctx context.Context, tx *store.Tx, run store.Run, outcome store.RunStatus, reason string) error {
	if run.Status == store.RunStopping {
		return nil
	}

	started, err := store.StartedCalls(ctx, tx, run.ID)
	if err != nil {
		return err
	}

	if len(started) > 0 {
		return store.MarkEnding(ctx, tx, run, outcome, reason)
	}

	return conclude(ctx, tx, run, outcome, reason)
}

func complete(ctx context.Context, tx *store.Tx, run store.Run) error {
	_, open, err := toolCalls(ctx, tx, run.ID)
	if err != nil {
		return err
	}

	if len(open) > 0 {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s can't complete with tool call %q still open; record its result, or finish with an error", run.ID, open[0].ID)}
	}

	return conclude(ctx, tx, run, store.RunCompleted, "")
}

// conclude records how a run ended and moves the chat on. A stopped run holds
// the messages waiting behind it; any other end starts the next one.
func conclude(ctx context.Context, tx *store.Tx, run store.Run, outcome store.RunStatus, reason string) error {
	run, err := closeCalls(ctx, tx, run)
	if err != nil {
		return err
	}

	if forgetErr := store.ForgetCalls(ctx, tx, run.ID); forgetErr != nil {
		return forgetErr
	}

	if endErr := store.EndRun(ctx, tx, run, outcome, reason); endErr != nil {
		return endErr
	}

	if outcome != store.RunStopped {
		_, err = dispatch(ctx, tx, run.Chat)

		return err
	}

	// A waiting edit applies at once and starts its run, which keeps the chat
	// going. Otherwise the stop holds whatever is left to deliver.
	started, err := applyBranchChanges(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	if started != nil {
		return nil
	}

	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	return store.SetHeld(ctx, tx, run.Chat, deliverable(waiting))
}

func appendResult(ctx context.Context, tx *store.Tx, run store.Run, call, text string, outcome Outcome) (Entry, error) {
	answered, err := openCall(ctx, tx, run, call)
	if err != nil {
		return Entry{}, err
	}

	result := textMessage(RoleTool, text)
	result.Call, result.Name, result.Outcome = call, answered.Name, outcome

	node, err := appendToRun(ctx, tx, &run, result)

	return entryFrom(node), err
}

func openCall(ctx context.Context, from store.Reader, run store.Run, call string) (Part, error) {
	made, open, err := toolCalls(ctx, from, run.ID)
	if err != nil {
		return Part{}, err
	}

	answers := func(part Part) bool { return part.ID == call }

	if at := slices.IndexFunc(open, answers); at >= 0 {
		return open[at], nil
	}

	if slices.ContainsFunc(made, answers) {
		return Part{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("tool call %q already has a result", call)}
	}

	return Part{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("run %s made no tool call %q", run.ID, call)}
}

// closeCalls gives every tool call still open a result, so the history stays
// one a model provider accepts. Nothing saved whether those tools ran, which
// is what the unknown outcome says.
func closeCalls(ctx context.Context, tx *store.Tx, run store.Run) (store.Run, error) {
	if run.Status != store.RunRunning && run.Status != store.RunStopping {
		return run, nil
	}

	_, open, err := toolCalls(ctx, tx, run.ID)
	if err != nil {
		return run, err
	}

	for _, call := range open {
		result := textMessage(RoleTool, "No result was saved for this call before its run ended. The tool may or may not have run.")
		result.Call, result.Name, result.Outcome = call.ID, call.Name, OutcomeUnknown

		if _, err := appendToRun(ctx, tx, &run, result); err != nil {
			return run, err
		}
	}

	return run, nil
}

// toolCalls lists the calls the run's assistant messages made, and those among
// them without a result. Only the run's own entries are read: every run ends
// with its calls closed, so earlier runs can't leave one open.
func toolCalls(ctx context.Context, from store.Reader, run id.Run) (made, open []Part, err error) {
	written, err := store.RunEntries[Message](ctx, from, run)
	if err != nil {
		return nil, nil, err
	}

	for _, node := range written {
		for _, part := range node.Body.Parts {
			if node.Body.Role == RoleAssistant && part.Type == PartToolCall {
				made, open = append(made, part), append(open, part)
			}
		}

		if node.Body.Role == RoleTool {
			open = slices.DeleteFunc(open, func(call Part) bool { return call.ID == node.Body.Call })
		}
	}

	return made, open, nil
}

func appendToRun(ctx context.Context, tx *store.Tx, run *store.Run, message Message) (store.Node[Message], error) {
	node, err := store.Append(ctx, tx, run.Chat, id.NewEntry(), new(run.Tip), run.ID, message)
	if err != nil {
		return node, err
	}

	if err := store.AdvanceRun(ctx, tx, *run, node.ID); err != nil {
		return node, err
	}

	run.Tip = node.ID

	return node, store.MoveHead(ctx, tx, run.Chat, node.ID)
}

func landSteering(ctx context.Context, tx *store.Tx, run store.Run) (store.Run, error) {
	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil {
		return run, err
	}

	var steering []store.Item

	for _, item := range waiting {
		if Kind(item.Kind) != KindMessage {
			break
		}

		if Delivery(item.Delivery) != DeliveryQueue {
			steering = append(steering, item)
		}
	}

	if len(steering) == 0 {
		return run, nil
	}

	tip, err := land(ctx, tx, run.Chat, &run.Tip, run.ID, steering)
	if err != nil {
		return run, err
	}

	if err := store.AdvanceRun(ctx, tx, run, tip); err != nil {
		return run, err
	}

	run.Tip = tip

	return run, nil
}

// waitUntil reads the run after each change to its chat until done accepts
// it. It subscribes before the read that decides, so a change between the two
// still wakes it.
func (c *Chats) waitUntil(ctx context.Context, run id.Run, done func(store.Run) bool) (store.Run, error) {
	saved, err := requireRun(ctx, c.store, run)
	if err != nil {
		return saved, err
	}

	changed, forget := c.store.WatchChat(saved.Chat)
	defer forget()

	for {
		if saved, err = requireRun(ctx, c.store, run); err != nil {
			return saved, err
		}

		if done(saved) {
			return saved, nil
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return saved, ctx.Err()
		}
	}
}

func (c *Chats) hold(run id.Run, engine api.Engine) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.holders[run] = engine.Connection
}

func (c *Chats) release(run id.Run) {
	c.mu.Lock()
	defer c.mu.Unlock()

	delete(c.holders, run)
}

// requireHeld is the fence on an engine's writes: the run has to be running,
// not stopping, and claimed by the connection that is asking.
func (c *Chats) requireHeld(ctx context.Context, from store.Reader, engine api.Engine, run id.Run) (store.Run, error) {
	saved, err := requireRun(ctx, from, run)
	if err != nil {
		return saved, err
	}

	if saved.Status == store.RunQueued {
		return saved, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s hasn't been claimed yet", saved.ID)}
	}

	if saved.Status != store.RunRunning {
		return saved, &api.Error{Code: api.CodeEnded, Message: fmt.Sprintf("run %s is %s, so it takes no more messages", saved.ID, saved.Status)}
	}

	c.mu.Lock()
	holder, held := c.holders[run]
	c.mu.Unlock()

	if !held || holder != engine.Connection {
		return saved, &api.Error{Code: api.CodeDenied, Message: fmt.Sprintf("run %s is held by another connection's runs.claim; only that connection can write to it", saved.ID)}
	}

	return saved, nil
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

func runFrom(run store.Run) Run {
	return Run{ID: run.ID, Chat: run.Chat, Input: run.Input, Tip: run.Tip, Status: run.Status, Error: run.Error}
}

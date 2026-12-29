package chats

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	stopConfirm = 10 * time.Second

	unresponsiveReason = "The engine didn't confirm the stop within 10 seconds. A force stop kills its processes."
	forcedReason       = "Force stopped: the engine didn't confirm the stop, so the server killed its processes."

	noResult = "No result was saved for this call. The tool may or may not have run."
)

type stopParams struct {
	api.Object
	Chat  id.Chat `json:"chat"`
	Run   id.Run  `json:"run"`
	Force bool    `json:"force,omitzero"`
	Keep  bool    `json:"keep,omitzero" jsonschema:"the caller calls inbox.release once a draft holds what was withdrawn"`
}

type stopResult struct {
	api.Object
	Withdrawn []Withdrawn `json:"withdrawn,omitzero" jsonschema:"when the run had answered nothing yet, the messages taken back, oldest first, followed by the steers sent to join it: put them back in the composer"`
}

type Withdrawn struct {
	ID    id.Entry     `json:"id"`
	Text  string       `json:"text"`
	Files []store.File `json:"files,omitzero"`
}

type stopper int

const (
	stopOnTheWay stopper = iota
	stopByOwner
)

type conclusion struct {
	outcome store.RunStatus
	reason  string
	failure store.Failure
	by      stopper
	// heldBefore says the queue was held already when the stop came.
	heldBefore bool
	told       bool
	read       shown
	after      string
	net        trees
	work       *working
}

func (c *Chats) Recover(ctx context.Context) error {
	deleting, err := store.Deleting(ctx, c.store)
	if err != nil {
		return err
	}
	for _, chat := range deleting {
		if err := c.removeDeleted(ctx, chat); err != nil {
			return err
		}
	}

	unreleased, err := store.AllUnreleased(ctx, c.store)
	if err != nil {
		return err
	}
	c.mu.Lock()
	for _, message := range unreleased {
		c.unreleased[message.Chat] = append(c.unreleased[message.Chat], message)
	}
	c.mu.Unlock()

	unfinished, err := store.UnfinishedRuns(ctx, c.store)
	if err != nil {
		return err
	}
	var requeued, failed []store.Run
	var cutOff [][]Part
	var failedEdits [][]Edit
	for _, run := range unfinished {
		entries, err := store.RunEntries[Message](ctx, c.store, run.ID)
		if err != nil {
			return err
		}
		if run.Status == store.RunRunning && resumes(run, entries) {
			_, open := calls(entries)
			requeued, cutOff = append(requeued, run), append(cutOff, open)
		} else {
			failed, failedEdits = append(failed, run), append(failedEdits, collectEdits(entries))
		}
	}

	after, net := make([]string, len(failed)), make([]trees, len(failed))
	for i, run := range failed {
		chat, err := requireChat(ctx, c.store, run.Chat)
		if err != nil {
			return err
		}
		after[i], net[i] = c.folders.Snapshot(ctx, chat.Folder), c.writeTreesFrom(ctx, chat.Folder, failedEdits[i])
	}

	return c.store.Write(ctx, func(tx *store.Tx) error {
		for i, run := range requeued {
			chat, err := requireChat(ctx, tx, run.Chat)
			if err != nil {
				return err
			}
			if _, err := answerOpen(ctx, tx, run, chat.Head, cutOff[i], nil); err != nil {
				return err
			}
			if err := store.SetRunStatus(ctx, tx, run, store.RunQueued, "", ""); err != nil {
				return err
			}
			// The call that waited on a subagent is over, so its report has to
			// come as a message.
			children, err := store.ChildrenOfRun(ctx, tx, run.ID)
			if err != nil {
				return err
			}
			for _, child := range children {
				if !child.Parent.Background && slices.ContainsFunc(cutOff[i], func(call Part) bool { return call.ID == child.Parent.Call }) {
					if err := reportLater(ctx, tx, child); err != nil {
						return err
					}
				}
			}
		}
		for i, run := range failed {
			if run.Inner {
				chat, err := requireChat(ctx, tx, run.Chat)
				if err != nil {
					return err
				}
				if !chat.Parent.Background && chat.Parent.Call != "" {
					if err := reportLater(ctx, tx, chat); err != nil {
						return err
					}
				}
			}
			if _, err := c.conclude(ctx, tx, run, conclusion{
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

// resumes says whether the next server takes the run up again. A continuation
// run can't be: its input is an entry of an earlier run, and only the engine
// that started it knew what it was recording. An inner run ended with the
// process of the agent it ran in.
func resumes(run store.Run, written []store.Node[Message]) bool {
	return !run.Inner && (run.Compact != nil || slices.ContainsFunc(written, func(node store.Node[Message]) bool { return node.ID == run.Input }))
}

type retryParams struct {
	api.Object
	Chat id.Chat `json:"chat"`
	Run  id.Run  `json:"run"`
}

func (c *Chats) retryRun(ctx context.Context, _ api.Owner, p retryParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		run, found, err := store.LatestRun(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		if found && run.ID == p.Run && run.Status.Live() {
			return nil
		}
		if !found || run.ID != p.Run || run.Status != store.RunFailed || chat.Parent != nil {
			return apiErr(api.CodeConflict, "Only the newest run of a chat can be tried again, once it has failed.")
		}
		written, err := store.RunEntries[Message](ctx, tx, run.ID)
		if err != nil {
			return err
		}
		at := slices.IndexFunc(written, func(node store.Node[Message]) bool { return node.ID == *chat.Head })
		if !resumes(run, written) || at < 0 && run.Compact == nil {
			return apiErr(api.CodeConflict, "This run can't be tried again. Send a message instead.")
		}
		// The next try writes the reply from its start: some models refuse a
		// history that ends in a reply of their own. An external agent goes on
		// from what it wrote.
		if at >= 0 && !run.External && cutOff(written[at].Body) {
			if err := store.DropLast(ctx, tx, chat.ID, written[at].ID, *written[at].Parent); err != nil {
				return err
			}
		}
		chosen, err := c.chosen(ctx, tx, chat)
		if err != nil {
			return err
		}
		c.mu.Lock()
		delete(c.failed, chat.ID)
		c.mu.Unlock()
		return store.RetryRun(ctx, tx, run, chosen.Model)
	})
}

// cutOff is of the reply conclude saved from what a run was still writing. One
// the engine saved says what it used.
func cutOff(message Message) bool {
	return message.Role == RoleAssistant && message.Usage == nil
}

func (c *Chats) stopRun(ctx context.Context, _ api.Owner, p stopParams) (stopResult, error) {
	leave := c.give(ctx, p.Chat, p.Run)
	stopped, err := c.stopNamed(ctx, p)
	if err != nil || ctx.Err() != nil || len(stopped.Withdrawn) == 0 {
		leave()
		return stopped, err
	}
	if p.Keep {
		return stopped, nil
	}
	defer leave()
	given := make([]id.Entry, len(stopped.Withdrawn))
	for i, message := range stopped.Withdrawn {
		given[i] = message.ID
	}
	_, err = c.releaseWithdrawn(ctx, api.Owner{}, releaseParams{Chat: p.Chat, Items: given})
	return stopped, err
}

type releaseParams struct {
	api.Object
	Chat  id.Chat    `json:"chat"`
	Items []id.Entry `json:"items"`
}

func (c *Chats) releaseWithdrawn(ctx context.Context, _ api.Owner, p releaseParams) (api.None, error) {
	_, err := c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}
		tx.AfterCommit(func() {
			c.mu.Lock()
			defer c.mu.Unlock()
			left := slices.DeleteFunc(slices.Clone(c.unreleased[p.Chat]), func(message store.Unreleased) bool { return slices.Contains(p.Items, message.ID) })
			if c.unreleased[p.Chat] = left; len(left) == 0 {
				delete(c.unreleased, p.Chat)
			}
		})
		return store.ReleaseWithdrawn(ctx, tx, p.Chat, p.Items)
	})
	if err == nil {
		c.store.Wake(p.Chat)
	}
	return api.None{}, err
}

// give leaves what a stop of the run takes back to the caller, until it leaves
// or its connection closes.
func (c *Chats) give(ctx context.Context, chat id.Chat, run id.Run) (leave func()) {
	c.mu.Lock()
	c.giving[run]++
	c.mu.Unlock()
	left := sync.OnceFunc(func() {
		c.mu.Lock()
		if c.giving[run]--; c.giving[run] == 0 {
			delete(c.giving, run)
		}
		waits := len(c.unreleased[chat]) > 0
		c.mu.Unlock()
		if waits {
			c.store.Wake(chat)
		}
	})
	stop := context.AfterFunc(api.Connection(ctx), left)
	return func() {
		stop()
		left()
	}
}

// unclaimed is what stops took back of the chat that is for any client to put
// in a draft.
func (c *Chats) unclaimed(chat id.Chat) []Withdrawn {
	c.mu.Lock()
	defer c.mu.Unlock()
	var messages []Withdrawn
	for _, message := range c.unreleased[chat] {
		if c.giving[message.Run] == 0 {
			messages = append(messages, withdrawn([]store.Item{message.Item})...)
		}
	}
	return messages
}

func (c *Chats) stopNamed(ctx context.Context, p stopParams) (stopResult, error) {
	var live *store.Run
	var again stopResult
	_, err := c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}
		run, found, err := store.LiveRun(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		if !found || run.ID != p.Run {
			taken, from, err := store.TakenBack(ctx, tx, p.Run)
			if err != nil || from == p.Chat {
				again.Withdrawn = withdrawn(taken)
				return err
			}
			named, err := requireRun(ctx, tx, p.Run)
			if err != nil {
				return err
			}
			if named.Chat != p.Chat {
				return apiErrf(api.CodeNotFound, "run %s isn't in chat %s", named.ID, p.Chat)
			}
			return nil
		}
		live = &run
		return nil
	})
	if err != nil || live == nil {
		return again, err
	}
	if !p.Force {
		taken, err := c.stop(ctx, *live, stopByOwner)
		return stopResult{Withdrawn: taken}, err
	}
	s, err := c.halt(ctx, *live, stopByOwner)
	if err != nil {
		return stopResult{}, err
	}
	if err := c.force(context.WithoutCancel(ctx), live.ID); err != nil {
		return stopResult{}, err
	}
	<-s.done
	return stopResult{Withdrawn: s.taken}, s.err
}

type settling struct {
	done  chan struct{}
	err   error
	taken []Withdrawn

	late  chan struct{}
	timed sync.Once

	forced chan struct{}
	force  func()
}

func newSettling() *settling {
	forced := make(chan struct{})
	return &settling{done: make(chan struct{}), late: make(chan struct{}), forced: forced, force: sync.OnceFunc(func() { close(forced) })}
}

func (c *Chats) stop(ctx context.Context, run store.Run, by stopper) ([]Withdrawn, error) {
	s, err := c.halt(ctx, run, by)
	if err != nil {
		return nil, err
	}
	select {
	case <-s.done:
	case <-s.late:
		select {
		case <-s.done:
		default:
			return nil, apiErrf(api.CodeConflict, "run %s is unresponsive: %s", run.ID, unresponsiveReason)
		}
	}
	return s.taken, s.err
}

func isNotFound(err error) bool {
	refused, ok := errors.AsType[*api.Error](err)
	return ok && refused.Code == api.CodeNotFound
}

// stopAll stops runs at once, by force where the engine doesn't confirm.
func (c *Chats) stopAll(ctx context.Context, runs []store.Run) error {
	halted := make([]*settling, len(runs))
	for i, run := range runs {
		var err error
		// Another delete can take the chat of one of them away meanwhile.
		if halted[i], err = c.halt(ctx, run, stopOnTheWay); err != nil && !isNotFound(err) {
			return err
		}
	}
	for i, s := range halted {
		if s == nil {
			continue
		}
		select {
		case <-s.done:
		case <-s.late:
			if err := c.force(ctx, runs[i].ID); err != nil {
				return err
			}
			<-s.done
		}
		if s.err != nil {
			return s.err
		}
	}
	return nil
}

func (c *Chats) force(ctx context.Context, run id.Run) error {
	c.mu.Lock()
	if work := c.working[run]; work != nil && work.settling != nil {
		work.settling.force()
	}
	c.mu.Unlock()

	awaited, err := c.waitedOn(ctx, run)
	for _, child := range awaited {
		err = errors.Join(err, c.force(ctx, child.ID))
	}
	return err
}

// waitedOn lists the live runs of the subagents a run waits on, which end with
// it. A background one goes on, as do the agents of a workflow, which no call
// waits on. Each has a Stop of its own.
func (c *Chats) waitedOn(ctx context.Context, run id.Run) ([]store.Run, error) {
	delegated, err := store.ChildrenOfRun(ctx, c.store, run)
	errs := []error{err}
	var awaited []store.Run
	for _, child := range delegated {
		live, found, err := store.LiveRun(ctx, c.store, child.ID)
		errs = append(errs, err)
		if found && !child.Parent.Background && (!live.Inner || child.Parent.Call != "") {
			awaited = append(awaited, live)
		}
	}
	return awaited, errors.Join(errs...)
}

var (
	halting   = func(*Chats, id.Run) {}
	concluded = func(*Chats, id.Run) {}
)

func (c *Chats) halt(ctx context.Context, run store.Run, by stopper) (*settling, error) {
	ctx = context.WithoutCancel(ctx)
	var going *store.Run
	var fenced *working
	var taken []Withdrawn
	var heldBefore bool
	if err := c.store.Write(ctx, func(tx *store.Tx) error {
		now, err := requireRun(ctx, tx, run.ID)
		if err != nil || !now.Status.Live() {
			return err
		}
		chat, err := requireChat(ctx, tx, now.Chat)
		if err != nil {
			return err
		}
		if err := holdQueue(ctx, tx, now.Chat); err != nil {
			return err
		}
		// A run that is stopping already is held by that stop, not by what came before.
		heldBefore = chat.Held && !now.Status.Stopping()
		if now.Status == store.RunQueued {
			taken, err = c.conclude(ctx, tx, now, conclusion{outcome: store.RunStopped, by: by, heldBefore: heldBefore})
			return err
		}
		if !now.Status.Stopping() {
			if err := store.SetRunStatus(ctx, tx, now, store.RunStopping, "", ""); err != nil {
				return err
			}
			now.Status, now.Error, now.Failure = store.RunStopping, "", ""
		}
		c.mu.Lock()
		if w := c.working[now.ID]; w != nil {
			if by == stopByOwner {
				w.byOwner = true
			}
			if heldBefore || !chat.Held {
				w.heldBefore = heldBefore
			}
			if !w.ending {
				w.ending = true
				fenced = w
			}
		}
		c.mu.Unlock()
		going = &now
		return nil
	}); err != nil {
		c.mu.Lock()
		if fenced != nil && fenced.settling == nil {
			fenced.ending = false
		}
		c.mu.Unlock()
		return nil, err
	}
	if going == nil {
		s := newSettling()
		s.taken = taken
		close(s.done)
		return s, nil
	}

	awaited, err := c.waitedOn(ctx, run.ID)
	errs := []error{err}
	var first []*settling
	for _, child := range awaited {
		halted, err := c.halt(ctx, child, stopOnTheWay)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		first = append(first, halted)
	}
	halting(c, run.ID)

	s := c.settle(ctx, *going, conclusion{outcome: store.RunStopped, by: by, heldBefore: heldBefore}, first)
	s.timed.Do(func() { go c.confirm(ctx, run.ID, s) })
	return s, errors.Join(errs...)
}

func (c *Chats) confirm(ctx context.Context, run id.Run, s *settling) {
	defer close(s.late)
	select {
	case <-s.done:
		return
	case <-c.after(stopConfirm):
	}
	_ = c.store.Write(ctx, func(tx *store.Tx) error {
		now, err := requireRun(ctx, tx, run)
		if err != nil || now.Status != store.RunStopping {
			return err
		}
		return store.SetRunStatus(ctx, tx, now, store.RunUnresponsive, unresponsiveReason, "")
	})
}

func (c *Chats) end(ctx context.Context, run store.Run, outcome store.RunStatus, reason string, failure store.Failure) error {
	s := c.settle(ctx, run, conclusion{outcome: outcome, reason: reason, failure: failure}, nil)
	<-s.done
	return s.err
}

func (c *Chats) settle(ctx context.Context, asked store.Run, end conclusion, first []*settling) *settling {
	ctx = context.WithoutCancel(ctx)
	run := asked.ID
	c.mu.Lock()
	work := c.working[run]
	if work != nil && work.settling != nil {
		s := work.settling
		c.mu.Unlock()
		return s
	}
	s := newSettling()
	if work != nil {
		work.settling, work.ending = s, true
		work.endAs(asked)
	}
	c.mu.Unlock()

	go func() {
		if work != nil {
			work.tools.Wait()
		}
		for _, child := range first {
			<-child.done
		}
		late := false
		select {
		case <-s.forced:
			end.reason, end.failure = forcedReason, ""
		default:
			select {
			case <-s.late:
				late, end.by = true, stopOnTheWay
			default:
			}
		}

		c.mu.Lock()
		closed := c.sleep.closed
		if !closed {
			c.settling.Add(1)
			defer c.settling.Done()
		}
		c.mu.Unlock()

		later := false
		if work != nil {
			if saved, err := requireRun(ctx, c.store, run); err == nil && saved.Status.Stopping() && !closed {
				later = true
			} else {
				end.after = c.folders.Snapshot(ctx, work.folder)
			}

			work.write.Lock()
			c.mu.Lock()
			end.read = work.draft.read()
			c.mu.Unlock()
			end.net = c.writeTreesFrom(ctx, work.folder, work.edits)
			end.work = work
		}

		s.err = c.store.Write(ctx, func(tx *store.Tx) error {
			saved, err := requireRun(ctx, tx, run)
			if err != nil || !saved.Status.Live() {
				return err
			}
			if work != nil && !late {
				c.mu.Lock()
				if work.byOwner {
					end.by, end.heldBefore = stopByOwner, work.heldBefore
				}
				c.mu.Unlock()
			}
			s.taken, err = c.conclude(ctx, tx, saved, end)
			return err
		})
		if work != nil {
			work.write.Unlock()
		}
		concluded(c, run)
		c.mu.Lock()
		if s.err == nil {
			// A run tried again since is another engine's work.
			if work != nil && c.working[run] == work {
				delete(c.working, run)
				c.wakeWorking()
			}
		} else if work != nil {
			work.settling = nil
		}
		if s.err != nil {
			s.taken = nil
		}
		c.mu.Unlock()
		if s.err == nil && work != nil && !later {
			c.tellEnded(work)
		}
		close(s.done)

		if s.err != nil || !later {
			return
		}
		if after := c.folders.Snapshot(ctx, work.folder); after != "" {
			_ = c.store.Write(ctx, func(tx *store.Tx) error {
				saved, err := requireRun(ctx, tx, run)
				if err != nil {
					return err
				}
				return store.SetRunAfter(ctx, tx, saved, after)
			})
		}
		c.tellEnded(work)
	}()
	return s
}

func (c *Chats) conclude(ctx context.Context, tx *store.Tx, run store.Run, end conclusion) ([]Withdrawn, error) {
	if run.Status.Stopping() && end.outcome != store.RunStopped {
		end.outcome, end.reason, end.failure = store.RunStopped, "", ""
	} else if run.InnerError != nil && end.outcome != store.RunStopped {
		end.outcome, end.reason, end.failure = store.RunFailed, *run.InnerError, ""
		if end.reason == "" {
			end.outcome = store.RunCompleted
		}
	}
	chat, err := requireChat(ctx, tx, run.Chat)
	if err != nil {
		return nil, err
	}

	var open []Part
	var edits []Edit
	var unsaved map[string]*unsavedCalls
	if end.work != nil {
		c.mu.Lock()
		open, edits, unsaved = end.work.open, end.work.edits, end.work.unsaved
		c.mu.Unlock()
	} else {
		entries, err := store.RunEntries[Message](ctx, tx, run.ID)
		if err != nil {
			return nil, err
		}
		_, open = calls(entries)
		edits = collectEdits(entries)
	}

	head, err := answerOpen(ctx, tx, run, chat.Head, open, unsaved)
	if err != nil {
		return nil, err
	}
	if len(open) == 0 && end.outcome != store.RunCompleted && head != nil && end.read.after == *head && len(end.read.text) > 0 {
		added, err := appendTo(ctx, tx, run, head, id.NewEntry(), Message{Role: RoleAssistant, Parts: end.read.text})
		if err != nil {
			return nil, err
		}
		head = &added.ID
	}
	if err := store.SetRunStatus(ctx, tx, run, end.outcome, end.reason, end.failure); err != nil {
		return nil, err
	}
	if err := store.SetRunAfter(ctx, tx, run, end.after); err != nil {
		return nil, err
	}
	if err := saveCardFrom(ctx, tx, run, end.net, edits); err != nil {
		return nil, err
	}

	if end.outcome == store.RunFailed && chat.Archived {
		if err := store.SetArchived(ctx, tx, chat.ID, false); err != nil {
			return nil, err
		}
	}

	if end.outcome == store.RunFailed {
		c.mu.Lock()
		c.failed[chat.ID] = run.ID
		c.mu.Unlock()
	}

	run.Status, run.Error, run.Failure = end.outcome, end.reason, end.failure
	if end.told {
		err = store.SetReported(ctx, tx, chat.ID)
	} else {
		err = reportToParent(ctx, tx, chat, run)
	}
	if err != nil {
		return nil, err
	}
	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil {
		return nil, err
	}
	var taken []Withdrawn
	if end.by == stopByOwner {
		kept := chat.Held && end.heldBefore
		if taken, waiting, err = c.takeBack(ctx, tx, chat, run, waiting, kept); err != nil {
			return nil, err
		}
		// What the owner sent into the run goes on without it, and the hold was
		// only this stop's.
		if !kept && taken == nil && slices.ContainsFunc(waiting, ownSteer) {
			if err := sendOn(ctx, tx, &chat); err != nil {
				return nil, err
			}
			return nil, startRun(ctx, tx, run.Chat, head, steers(waiting))
		}
	}
	switch {
	case len(waiting) == 0 && !chat.Held:
		return taken, nil
	case end.outcome == store.RunStopped && taken == nil && chat.Held && len(waiting) > 0:
		// A stop that gave nothing back starts nothing, whatever waits.
		return nil, nil
	case end.outcome == store.RunFailed && failsNextToo(end.failure):
		if err := holdQueue(ctx, tx, run.Chat); err != nil {
			return nil, err
		}
	case chat.Held && end.outcome != store.RunStopped && slices.ContainsFunc(waiting, func(item store.Item) bool { return item.SentBy != nil }):
		return taken, startRun(ctx, tx, run.Chat, head, steers(free(chat, waiting)))
	}
	return taken, goOn(ctx, tx, run.Chat)
}

// failsNextToo is of a failure the next message would only meet again until the
// owner has done something about it.
func failsNextToo(failure store.Failure) bool {
	return failure == store.FailureQuota || failure == store.FailureAuth || failure == store.FailureContextWindow
}

// answerOpen gives each call still open the outcome unknown, and returns the
// chat's head after them.
func answerOpen(ctx context.Context, tx *store.Tx, run store.Run, head *id.Entry, open []Part, unsaved map[string]*unsavedCalls) (*id.Entry, error) {
	for _, call := range open {
		unknown := resultMessage(call, noResult, OutcomeUnknown, nil, 0)
		if inside, ok := unsaved[call.ID]; ok {
			unknown.Calls, unknown.MoreCalls = settledCalls(inside.calls), inside.more
			unknown.Child = inside.child
		}
		added, err := appendTo(ctx, tx, run, head, id.NewEntry(), unknown)
		if err != nil {
			return nil, err
		}
		head = &added.ID
	}
	return head, nil
}

func (c *Chats) takeBack(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run, waiting []store.Item, kept bool) ([]Withdrawn, []store.Item, error) {
	if chat.Parent != nil {
		return nil, waiting, nil
	}
	written, err := store.RunEntries[Message](ctx, tx, run.ID)
	if err != nil || len(written) == 0 || slices.ContainsFunc(written, func(node store.Node[Message]) bool {
		return node.Body.Role != RoleUser || node.Body.From != nil || node.Body.Job != nil || node.Body.Answers != nil
	}) {
		return nil, waiting, err
	}
	if started, err := store.ChildrenOfRun(ctx, tx, run.ID); err != nil || len(started) > 0 {
		return nil, waiting, err
	}

	messages := make([]store.Item, 0, len(written))
	for _, node := range written {
		var files []store.File
		for _, part := range node.Body.Parts {
			if part.Type == PartFile {
				files = append(files, store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size})
			}
		}
		messages = append(messages, store.Item{ID: node.ID, Text: spoken(node.Body), Files: files})
	}
	var left []store.Item
	for _, item := range waiting {
		if kept || !chat.Held || !ownSteer(item) || item.Answers != nil {
			left = append(left, item)
			continue
		}
		messages = append(messages, item)
	}

	first := written[0]
	if first.Parent == nil && titledByFirst(chat, first) {
		if err := store.RenameChat(ctx, tx, chat.ID, ""); err != nil {
			return nil, nil, err
		}
	}
	if err := store.TakeBack(ctx, tx, run, messages, first.Parent); err != nil {
		return nil, nil, err
	}
	tx.AfterCommit(func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		for _, message := range messages {
			c.unreleased[chat.ID] = append(c.unreleased[chat.ID], store.Unreleased{Item: message, Chat: chat.ID, Run: run.ID})
		}
	})
	return withdrawn(messages), left, nil
}

func withdrawn(messages []store.Item) []Withdrawn {
	taken := make([]Withdrawn, len(messages))
	for i, message := range messages {
		taken[i] = Withdrawn{ID: message.ID, Text: message.Text, Files: message.Files}
	}
	return taken
}

func ownSteer(item store.Item) bool {
	return item.Delivery == store.DeliverySteer && item.From == nil && item.Job == nil
}

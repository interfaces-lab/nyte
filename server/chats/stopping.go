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
	told    bool
	read    shown
	after   string
	net     trees
	work    *working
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
		// Some models refuse a history that ends in a reply of their own.
		if at >= 0 && !run.External && written[at].Parent != nil && cutShort(written[at].Body) {
			if err := store.MoveHead(ctx, tx, chat.ID, *written[at].Parent); err != nil {
				return err
			}
		}
		c.mu.Lock()
		delete(c.failed, chat.ID)
		c.mu.Unlock()
		return store.SetRunStatus(ctx, tx, run, store.RunQueued, "", "")
	})
}

func cutShort(message Message) bool {
	return message.Role == RoleAssistant && !slices.ContainsFunc(message.Parts, func(part Part) bool { return part.Type == PartToolCall })
}

func (c *Chats) stopRun(ctx context.Context, _ api.Owner, p stopParams) (stopResult, error) {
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

var halting = func(*Chats, id.Run) {}

func (c *Chats) halt(ctx context.Context, run store.Run, by stopper) (*settling, error) {
	ctx = context.WithoutCancel(ctx)
	var going *store.Run
	var fenced *working
	var taken []Withdrawn
	if err := c.store.Write(ctx, func(tx *store.Tx) error {
		now, err := requireRun(ctx, tx, run.ID)
		if err != nil || !now.Status.Live() {
			return err
		}
		if err := store.SetHeld(ctx, tx, now.Chat, true); err != nil {
			return err
		}
		if now.Status == store.RunQueued {
			taken, err = c.conclude(ctx, tx, now, conclusion{outcome: store.RunStopped, by: by})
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

	s := c.settle(ctx, *going, conclusion{outcome: store.RunStopped, by: by}, first)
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
					end.by = stopByOwner
				}
				c.mu.Unlock()
			}
			s.taken, err = c.conclude(ctx, tx, saved, end)
			return err
		})
		if work != nil {
			work.write.Unlock()
		}
		c.mu.Lock()
		if s.err == nil {
			if _, ok := c.working[run]; ok {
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
		if taken, waiting, err = takeBack(ctx, tx, chat, run, waiting); err != nil {
			return nil, err
		}
		if taken == nil && slices.ContainsFunc(waiting, ownSteer) {
			return nil, startRun(ctx, tx, run.Chat, head, steers(waiting))
		}
	}
	if len(waiting) == 0 {
		if chat.Held {
			return taken, store.SetHeld(ctx, tx, run.Chat, false)
		}
		return taken, nil
	}
	return taken, dispatch(ctx, tx, run.Chat)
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

func takeBack(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run, waiting []store.Item) ([]Withdrawn, []store.Item, error) {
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
		if !chat.Held || !ownSteer(item) || item.Answers != nil {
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

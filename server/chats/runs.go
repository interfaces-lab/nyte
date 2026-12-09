package chats

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tree"
)

const (
	holdStopGrace = 5 * time.Second
	holdReapGrace = time.Second
)

type appendParams struct {
	api.Object

	Run   id.Run   `json:"run"`
	ID    id.Entry `json:"id"`
	Parts []Part   `json:"parts"`
	Usage *Usage   `json:"usage,omitzero"`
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

	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`

	Instructions resources.Instructions `json:"instructions,omitzero"`

	Compact *store.Compaction `json:"compact,omitzero"`
}

type claimResult struct {
	api.Object

	Run *store.Run `json:"run,omitzero"`
}

type continueParams struct {
	api.Object

	Chat  id.Chat  `json:"chat"`
	After id.Entry `json:"after"`
}

type holdParams struct {
	api.Object

	Run  id.Run `json:"run"`
	Tree string `json:"tree,omitzero"`
}

type holdEvent struct {
	api.Object

	State string `json:"state"`
}

type takeParams struct {
	api.Object

	Run   id.Run   `json:"run"`
	After id.Entry `json:"after"`
	Wait  bool     `json:"wait,omitzero"`
}

type takeResult struct {
	api.Object

	Entries []Entry `json:"entries"`
}

type stopParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
	Run  id.Run  `json:"run"`
}

type working struct {
	connection uint64

	chat   id.Chat
	folder string
	head   id.Entry

	ended  context.Context
	end    context.CancelFunc
	ending bool

	calls map[string]struct{}
	tools sync.WaitGroup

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

func (c *Chats) Recover(ctx context.Context) error {
	unfinished, err := store.UnfinishedRuns(ctx, c.store)
	if err != nil {
		return err
	}

	var requeued, failed []store.Run

	for _, run := range unfinished {
		_, open, err := toolCalls(ctx, c.store, run.ID)
		if err != nil {
			return err
		}

		if run.Status == store.RunRunning && !run.External && len(open) == 0 {
			requeued = append(requeued, run)
		} else {
			failed = append(failed, run)
		}
	}

	after, net := make([]string, len(failed)), make([]trees, len(failed))

	for i, run := range failed {
		chat, err := requireChat(ctx, c.store, run.Chat)
		if err != nil {
			return err
		}

		after[i], net[i] = c.snapshot(ctx, chat.Folder), c.writeTrees(ctx, chat.Folder, run.ID)
	}

	return c.store.Write(ctx, func(tx *store.Tx) error {
		for _, run := range requeued {
			if err := store.SetRunStatus(ctx, tx, run, store.RunQueued, ""); err != nil {
				return err
			}
		}

		for i, run := range failed {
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

	return c.serveClaim(ctx, taken, work, emit)
}

func (c *Chats) continueRun(ctx context.Context, engine api.Engine, p continueParams, emit func(claimed) error) (claimResult, error) {
	var taken *claimed

	var work *working

	var running id.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		if chat.Head == nil || *chat.Head != p.After {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("chat %s moved past %s; can't continue from it", p.Chat, p.After)}
		}

		if chat.Held {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("chat %s is held; can't continue while its inbox is held", p.Chat)}
		}

		if _, live, err := store.LiveRun(ctx, tx, p.Chat); err != nil {
			return err
		} else if live {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("chat %s already has a live run", p.Chat)}
		}

		run, err := store.StartContinuation(ctx, tx, id.NewRun(), p.Chat, *chat.Head)
		if err != nil {
			return err
		}

		running = run.ID

		asked, end := context.WithCancel(context.Background())
		work = &working{connection: engine.Connection, chat: run.Chat, folder: chat.Folder, head: *chat.Head, ended: asked, end: end, calls: map[string]struct{}{}}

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
		if work != nil {
			work.end()
		}

		c.mu.Lock()
		delete(c.working, running)
		c.mu.Unlock()

		return claimResult{}, err
	}

	return c.serveClaim(ctx, taken, work, emit)
}

func (c *Chats) serveClaim(ctx context.Context, taken *claimed, work *working, emit func(claimed) error) (claimResult, error) {
	if taken.Run.Before == "" {
		taken.Run.Before = c.snapshot(ctx, work.folder)

		if taken.Run.Before != "" {
			if beforeErr := c.store.Write(ctx, func(tx *store.Tx) error { return store.SetRunBefore(ctx, tx, taken.Run, taken.Run.Before) }); beforeErr != nil {
				return claimResult{}, c.dropped(ctx, taken.Run.ID, beforeErr)
			}
		}
	}

	if c.resources != nil {
		var err error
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

func (c *Chats) holdRun(ctx context.Context, engine api.Engine, p holdParams, emit func(holdEvent) error) (api.None, error) {
	var work *working

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		if work, err = c.requireClaim(run, engine); err != nil {
			return err
		}

		return store.SetRunExternal(ctx, tx, run.ID)
	})
	if err != nil {
		return api.None{}, err
	}

	c.mu.Lock()
	if c.working[p.Run] != work || work.ending {
		c.mu.Unlock()

		return api.None{}, ended(p.Run, "ending")
	}

	work.tools.Add(1)
	c.mu.Unlock()

	reap := false

	defer func() {
		if reap && p.Tree != "" {
			_ = tree.Tree{Tag: p.Tree}.End(holdReapGrace)
		}

		work.tools.Done()
	}()

	if emitErr := emit(holdEvent{State: "ready"}); emitErr != nil {
		if api.Connection(ctx).Err() != nil || work.ended.Err() != nil {
			reap = true
		}

		return api.None{}, emitErr
	}

	select {
	case <-work.ended.Done():
		reap = true

		if emit(holdEvent{State: "stopping"}) == nil {
			select {
			case <-ctx.Done():
			case <-time.After(holdStopGrace):
			}
		}

		return api.None{}, nil
	case <-ctx.Done():
		if api.Connection(ctx).Err() != nil || work.ended.Err() != nil {
			reap = true
		}

		return api.None{}, ctx.Err()
	}
}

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

		asked, end := context.WithCancel(context.Background())
		var head id.Entry
		if chat.Head != nil {
			head = *chat.Head
		}

		work = &working{connection: engine.Connection, chat: run.Chat, folder: chat.Folder, head: head, ended: asked, end: end, calls: map[string]struct{}{}}

		c.mu.Lock()
		c.working[run.ID] = work
		c.mu.Unlock()

		chosen, err := store.GetDefault(ctx, tx)
		if err != nil {
			return err
		}

		path, err := store.Path[Message](ctx, tx, run.Chat, *chat.Head)
		taken = &claimed{Run: run, Chat: chat, History: entriesFrom(path), Model: cmp.Or(chat.Model, chosen.Model), Thinking: cmp.Or(chat.Thinking, chosen.Thinking), Compact: run.Compact}

		return err
	})
	if err != nil {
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

func (c *Chats) dropped(ctx context.Context, run id.Run, cause error) error {
	if errors.Is(context.Cause(ctx), api.ErrStopping) {
		return cause
	}

	err := c.end(ctx, run, store.RunFailed, "interrupted: the engine let go of the run before finishing it")

	return errors.Join(cause, err)
}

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

		result.Entry, err = appendToRun(ctx, tx, run, p.ID, Message{Role: RoleAssistant, Parts: p.Parts, Usage: p.Usage}, "")
		if err != nil {
			return err
		}

		c.setHead(run.ID, result.Entry.ID)

		if p.Usage == nil {
			return nil
		}

		return store.AddRunUsage(ctx, tx, run, *p.Usage)
	})

	return result, err
}

func (c *Chats) recordResult(ctx context.Context, engine api.Engine, p resultParams) (entryResult, error) {
	if err := checkWrites(p.Edits); err != nil {
		return entryResult{}, err
	}

	var first *Entry

	var folder string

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

	if endErr := c.end(ctx, run.ID, outcome, p.Error); endErr != nil {
		return runResult{}, endErr
	}

	run, err = requireRun(context.WithoutCancel(ctx), c.store, p.Run)

	return runResult{Run: run}, err
}

func (c *Chats) takeRun(ctx context.Context, engine api.Engine, p takeParams) (takeResult, error) {
	result, work, err := c.tryTake(ctx, engine, p)
	if err != nil || len(result.Entries) > 0 || !p.Wait {
		return result, err
	}

	changed, forget := c.store.WatchChat(work.chat)
	defer forget()

	for {
		result, _, err = c.tryTake(ctx, engine, p)
		if err != nil || len(result.Entries) > 0 {
			return result, err
		}

		select {
		case <-changed:
		case <-work.ended.Done():
			return takeResult{}, ended(p.Run, "ending")
		case <-ctx.Done():
			return takeResult{}, ctx.Err()
		}
	}
}

func (c *Chats) tryTake(ctx context.Context, engine api.Engine, p takeParams) (takeResult, *working, error) {
	var result takeResult

	var work *working

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		if work, err = c.requireClaim(run, engine); err != nil {
			return err
		}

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

	return result, work, err
}

func (c *Chats) stopRun(ctx context.Context, _ api.Owner, p stopParams) (api.None, error) {
	var live *store.Run

	result, err := c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}

		run, found, err := store.LiveRun(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		if !found || run.ID != p.Run {
			named, err := requireRun(ctx, tx, p.Run)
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

	return api.None{}, c.stop(ctx, *live)
}

func (c *Chats) stop(ctx context.Context, run store.Run) error {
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
		return err
	}

	delegated, err := store.ChildrenOfRun(ctx, c.store, run.ID)
	if err != nil {
		return err
	}

	for _, child := range delegated {
		live, found, err := store.LiveRun(ctx, c.store, child.ID)
		if err != nil {
			return err
		}

		if !found {
			continue
		}

		if err := c.stop(ctx, live); err != nil {
			return err
		}
	}

	return c.end(ctx, run.ID, store.RunStopped, "")
}

func (c *Chats) end(ctx context.Context, run id.Run, outcome store.RunStatus, reason string) error {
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

	if work != nil {
		work.tools.Wait()

		after, net = c.snapshot(ctx, work.folder), c.writeTrees(ctx, work.folder, run)

		c.mu.Lock()
		read = work.draft.read()
		c.mu.Unlock()
	}

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		saved, err := requireRun(ctx, tx, run)
		if err != nil {
			return err
		}

		if saved.Status.Live() {
			return conclude(ctx, tx, saved, conclusion{outcome: outcome, reason: reason, read: read, after: after, net: net})
		}

		return nil
	})
	if err != nil {
		return err
	}

	c.mu.Lock()
	delete(c.working, run)
	c.mu.Unlock()

	return nil
}

func conclude(ctx context.Context, tx *store.Tx, run store.Run, end conclusion) error {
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

	for _, call := range open {
		unknown := resultMessage(call, "No result was saved for this call before its run ended. The tool may or may not have run.", OutcomeUnknown, nil)

		if _, err = appendToRun(ctx, tx, run, id.NewEntry(), unknown, ""); err != nil {
			return err
		}
	}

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

	run.Status, run.Error = end.outcome, end.reason

	if reportErr := reportToParent(ctx, tx, chat, run); reportErr != nil {
		return reportErr
	}

	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil {
		return err
	}

	if chat.Held && len(waiting) == 0 {
		return store.SetHeld(ctx, tx, run.Chat, false)
	}

	return dispatch(ctx, tx, run.Chat)
}

func landSteers(ctx context.Context, tx *store.Tx, run store.Run) error {
	if run.Compact != nil {
		return nil
	}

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

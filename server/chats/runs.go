package chats

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	reapGrace = time.Second

	reportHead = 1 << 10
	reportTail = 3 << 10
)

type (
	appendParams struct {
		api.Object
		Run   id.Run   `json:"run"`
		ID    id.Entry `json:"id"`
		Parts []Part   `json:"parts"`
		Usage *Usage   `json:"usage,omitzero"`
	}
	spendParams struct {
		api.Object
		Run   id.Run `json:"run"`
		Usage Usage  `json:"usage"`
	}
	compactParams struct {
		api.Object
		Run  id.Run   `json:"run"`
		ID   id.Entry `json:"id"`
		Text string   `json:"text"`
	}
	resultParams struct {
		api.Object
		Run     id.Run   `json:"run"`
		Call    string   `json:"call"`
		Text    string   `json:"text"`
		Outcome Outcome  `json:"outcome,omitzero"`
		Edits   []Write  `json:"edits,omitzero"`
		Child   *id.Chat `json:"child,omitzero" jsonschema:"the chat of the subagent the call waited on, from runs.delegate"`
	}
	outcomeParams struct {
		api.Object
		Run   id.Run `json:"run"`
		Error string `json:"error,omitzero" jsonschema:"the subagent's error, omitted on success"`
	}
	finishParams struct {
		api.Object
		Run      id.Run        `json:"run"`
		Error    string        `json:"error,omitzero"`
		Failure  store.Failure `json:"failure,omitzero" jsonschema:"what kind of error failed the run, which turns.watch shows with it so a client can offer the recovery that fits: compacting for context_window, signing in for auth, another model for quota; leave it out when the engine can't tell"`
		Told     bool          `json:"told,omitzero" jsonschema:"the run is a subagent's from runs.delegate, and the agent that started it has its report already, so the server doesn't send it on"`
		ResetsAt time.Time     `json:"resets_at,omitzero" jsonschema:"with failure quota, when the provider said the quota resets, which turns.watch shows with it; leave it out when the provider didn't say"`
	}
	runResult struct {
		api.Object
		Run store.Run `json:"run"`
	}
	claimParams struct {
		api.Object
		Wait bool `json:"wait,omitzero"`
	}
	claimed struct {
		api.Object
		Run          store.Run              `json:"run"`
		Chat         store.Chat             `json:"chat"`
		History      []Entry                `json:"history"`
		Model        *store.Model           `json:"model,omitzero"`
		Thinking     store.Thinking         `json:"thinking,omitzero"`
		Instructions resources.Instructions `json:"instructions,omitzero"`
		Compact      *store.Compaction      `json:"compact,omitzero"`
		Untitled     bool                   `json:"untitled,omitzero"`
		CutOff       bool                   `json:"cut_off,omitzero" jsonschema:"the server stopped while an engine held the run with runs.hold; what it did last may be missing from history, so go on from there instead of answering the message anew"`
		Untrusted    bool                   `json:"untrusted,omitzero" jsonschema:"the owner doesn't trust the chat's folder and the whole of the repository it is in, or it can't be told; an agent with a trust of its own must not be made to trust the folder"`
		Distrust     []string               `json:"distrust,omitzero" jsonschema:"the folders an agent with a trust of its own has to take for untrusted in this run, whatever it has on file, because the owner denied the chat's folder or one around it whose config the agent would load; absent in a folder nobody decided on"`
		Tools        []ToolKind             `json:"tools,omitzero" jsonschema:"the tool kinds the run may use, which its chat was made with, absent when it may use every kind; offer it only the tools tools.list names for it, and run no engine whose own tools are beyond them"`
	}
	claimResult struct {
		api.Object
		Run *store.Run `json:"run,omitzero"`
	}
	continueParams struct {
		api.Object
		Chat       id.Chat      `json:"chat"`
		Model      *store.Model `json:"model,omitzero" jsonschema:"what the work runs on; the chat's own unless given, which the owner may have changed since it began"`
		After      *id.Entry    `json:"after,omitzero" jsonschema:"where the chat must still stand; without it the run goes on from wherever the chat is"`
		Background bool         `json:"background,omitzero" jsonschema:"the chat is a subagent's from runs.delegate, whose agent gave it more to do; its next report goes to the parent chat too"`
	}
	reportParams struct {
		api.Object
		Chat    id.Chat `json:"chat"`
		Command string  `json:"command"`
		Text    string  `json:"text,omitzero" jsonschema:"what it printed"`
		Outcome Outcome `json:"outcome,omitzero"`
	}
	delegateParams struct {
		api.Object
		Chat       id.Chat `json:"chat" jsonschema:"the chat whose agent started the subagent"`
		Call       string  `json:"call,omitzero" jsonschema:"the call that started it, so the call shows the subagent's chat; leave it out when no one call did, as for the agents of a workflow"`
		Title      string  `json:"title,omitzero"`
		Task       string  `json:"task"`
		Model      string  `json:"model,omitzero" jsonschema:"the model it runs on, of the parent's provider; the parent's own unless given"`
		Background bool    `json:"background,omitzero" jsonschema:"the call doesn't wait for the subagent, whose report goes to the chat as a message"`
	}
	holdParams struct {
		api.Object
		Run  id.Run `json:"run"`
		Tree string `json:"tree,omitzero"`
	}
	keepParams struct {
		api.Object
		Run id.Run `json:"run"`
	}
	holdEvent struct {
		api.Object
		State string `json:"state"`
	}
	waitParams struct {
		api.Object
		Run id.Run `json:"run"`
	}
	takeParams struct {
		api.Object
		Run   id.Run   `json:"run"`
		After id.Entry `json:"after"`
	}
	takeResult struct {
		api.Object
		Entries []Entry `json:"entries"`
	}
)

func (c *Chats) claimRun(ctx context.Context, engine api.Engine, p claimParams, emit func(claimed) error) (claimResult, error) {
	var queued <-chan struct{}
	var forget func()
	defer func() {
		if forget != nil {
			forget()
		}
	}()

	for {
		taken, work, err := c.claimOldest(ctx, engine)
		if err != nil {
			return claimResult{}, err
		}
		if taken != nil {
			taken.CutOff = taken.Run.External
			if forget != nil {
				forget()
				forget = nil
			}
			return c.serveClaim(ctx, taken, work, emit)
		}
		if !p.Wait {
			return claimResult{}, nil
		}
		if queued == nil {
			queued, forget = c.store.WatchQueue()
			continue
		}
		select {
		case <-queued:
		case <-ctx.Done():
			return claimResult{}, ctx.Err()
		}
	}
}

func (c *Chats) claimOldest(ctx context.Context, engine api.Engine) (*claimed, *working, error) {
	read, err := c.readAhead(ctx, func(from store.Reader) (store.Run, store.Chat, error) {
		if c.paused() {
			return store.Run{}, store.Chat{}, nil
		}
		run, found, err := store.OldestQueuedRun(ctx, from)
		if err != nil || !found {
			return store.Run{}, store.Chat{}, err
		}
		chat, err := requireChat(ctx, from, run.Chat)
		return run, chat, err
	})
	if err != nil || len(read) == 0 {
		return nil, nil, err
	}
	return c.claimInTx(ctx, engine, read, func(tx *store.Tx) (store.Run, store.Chat, error) {
		if c.paused() {
			return store.Run{}, store.Chat{}, nil
		}
		run, found, err := store.OldestQueuedRun(ctx, tx)
		if err != nil || !found {
			return store.Run{}, store.Chat{}, err
		}
		if statusErr := store.SetRunStatus(ctx, tx, run, store.RunRunning, "", ""); statusErr != nil {
			return store.Run{}, store.Chat{}, statusErr
		}
		run.Status = store.RunRunning
		chat, err := requireChat(ctx, tx, run.Chat)
		if err != nil || run.Compact != nil {
			return run, chat, err
		}
		waiting, err := store.Inbox(ctx, tx, chat.ID)
		if steering := steers(free(chat, waiting)); err == nil && len(steering) > 0 {
			var head id.Entry
			head, err = land(ctx, tx, chat.ID, chat.Head, run.ID, steering)
			chat.Head = &head
		}
		return run, chat, err
	})
}

func (c *Chats) continueRun(ctx context.Context, engine api.Engine, p continueParams, emit func(claimed) error) (claimResult, error) {
	read, err := c.readAhead(ctx, func(from store.Reader) (store.Run, store.Chat, error) {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil || chat.Head == nil {
			return store.Run{}, store.Chat{}, err
		}
		// An engine asks again until it isn't refused, which mustn't read a long chat each time.
		if _, live, err := store.LiveRun(ctx, from, p.Chat); err != nil || live || chat.Held || p.After != nil && *chat.Head != *p.After {
			return store.Run{}, store.Chat{}, err
		}
		return store.Run{Input: *chat.Head}, chat, nil
	})
	if err != nil {
		return claimResult{}, err
	}
	taken, work, err := c.claimInTx(ctx, engine, read, func(tx *store.Tx) (store.Run, store.Chat, error) {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return store.Run{}, store.Chat{}, err
		}
		if chat.Head == nil || p.After != nil && *chat.Head != *p.After {
			return store.Run{}, store.Chat{}, apiErrf(api.CodeConflict, "chat %s isn't at the entry to continue from", p.Chat)
		}
		waiting, err := store.Inbox(ctx, tx, p.Chat)
		if err != nil {
			return store.Run{}, store.Chat{}, err
		}
		if err := holdNothing(ctx, tx, &chat, waiting); err != nil {
			return store.Run{}, store.Chat{}, err
		}
		if chat.Held {
			return store.Run{}, store.Chat{}, apiErrf(api.CodeConflict, "chat %s is held; can't continue while its inbox is held", p.Chat)
		}
		if _, live, liveErr := store.LiveRun(ctx, tx, p.Chat); liveErr != nil {
			return store.Run{}, store.Chat{}, liveErr
		} else if live {
			return store.Run{}, store.Chat{}, apiErrf(api.CodeConflict, "chat %s already has a live run", p.Chat)
		}
		start := store.StartContinuation
		if chat.Parent != nil {
			latest, _, err := store.LatestRun(ctx, tx, p.Chat)
			if err != nil {
				return store.Run{}, store.Chat{}, err
			}
			if latest.Inner {
				start = store.StartInner
			}
			if p.Background {
				chat.Parent.Background, chat.Parent.Reported = true, false
				if err := store.SetParent(ctx, tx, chat.ID, *chat.Parent); err != nil {
					return store.Run{}, store.Chat{}, err
				}
			}
		}
		run, startErr := start(ctx, tx, id.NewRun(), p.Chat, *chat.Head)
		run.Model = p.Model
		return run, chat, startErr
	})
	if err != nil {
		return claimResult{}, err
	}
	return c.serveClaim(ctx, taken, work, emit)
}

// delegateRun gives a subagent that an external agent runs inside itself a chat
// below the agent's own, and a run there for the engine to record it in.
func (c *Chats) delegateRun(ctx context.Context, engine api.Engine, p delegateParams, emit func(claimed) error) (claimResult, error) {
	var parentRun id.Run
	taken, work, err := c.claimInTx(ctx, engine, nil, func(tx *store.Tx) (store.Run, store.Chat, error) {
		parent, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return store.Run{}, store.Chat{}, err
		}
		latest, _, err := store.LatestRun(ctx, tx, p.Chat)
		if err != nil {
			return store.Run{}, store.Chat{}, err
		}
		parentRun = latest.ID
		model := cmp.Or(latest.Model, parent.Model)
		if model != nil && p.Model != "" {
			model = &store.Model{Provider: model.Provider, ID: p.Model}
		}
		now := time.Now().UTC()
		chat := store.Chat{
			ID:        id.NewChat(),
			Title:     titleFrom(cmp.Or(p.Title, p.Task)),
			Folder:    parent.Folder,
			Project:   parent.Project,
			Model:     model,
			Thinking:  parent.Thinking,
			Parent:    &store.Parent{Chat: parent.ID, Run: latest.ID, Call: p.Call, Background: p.Background},
			Tools:     parent.Tools,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := store.InsertChat(ctx, tx, chat); err != nil {
			return store.Run{}, store.Chat{}, err
		}
		run := id.NewRun()
		input, err := appendItem(ctx, tx, chat.ID, nil, run, store.Item{ID: id.NewEntry(), Text: p.Task, SentBy: &Sender{Chat: parent.ID, Model: latest.Model}})
		if err != nil {
			return store.Run{}, store.Chat{}, err
		}
		if err := store.MoveHead(ctx, tx, chat.ID, input); err != nil {
			return store.Run{}, store.Chat{}, err
		}
		chat.Head = &input
		started, err := store.StartInner(ctx, tx, run, chat.ID, input)
		return started, chat, err
	})
	if err != nil {
		return claimResult{}, err
	}
	if p.Call != "" {
		c.mu.Lock()
		if parent := c.working[parentRun]; parent != nil {
			parent.keep(p.Call).child = &taken.Chat.ID
		}
		c.mu.Unlock()
		c.store.Wake(p.Chat)
	}
	return c.serveClaim(ctx, taken, work, emit)
}

// readAhead reads the history of the run next finds, so that the write that
// claims the run, which every other write waits for, reads only what the chat
// gained since. next queries first: that is what pins the snapshot, which an
// outline held in memory could otherwise be ahead of.
func (c *Chats) readAhead(ctx context.Context, next func(store.Reader) (store.Run, store.Chat, error)) (read []store.Node[Message], err error) {
	err = c.store.Read(ctx, func(from *store.Snapshot) error {
		run, chat, err := next(from)
		if err != nil || chat.Head == nil {
			return err
		}
		read, _, err = history(ctx, from, chat, run, nil)
		return err
	})
	if len(read) > 0 {
		pathRead(read[0].Chat)
	}
	return read, err
}

func (c *Chats) claimInTx(ctx context.Context, engine api.Engine, read []store.Node[Message], pick func(*store.Tx) (store.Run, store.Chat, error)) (*claimed, *working, error) {
	var taken *claimed
	var work *working
	var running id.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, chat, err := pick(tx)
		if err != nil || run.ID == (id.Run{}) {
			return err
		}
		chosen, err := c.chosen(ctx, tx, chat)
		if err != nil {
			return err
		}
		path, replaceable, err := history(ctx, tx, chat, run, read)
		if err != nil {
			return err
		}
		tools := recast[ToolKind](chat.Tools)

		running = run.ID
		model := cmp.Or(run.Model, chosen.Model)
		asked, end := context.WithCancel(context.Background())
		work = &working{
			run: run.ID, connection: engine.Connection, chat: run.Chat, model: model, compacts: run.Compact != nil, folder: chat.Folder, began: time.Now(),
			reach: Reach{Kinds: tools, Agents: startsAgents(chat)}, ended: asked, end: end, external: run.External, head: *chat.Head, usage: run.Usage, queueHeld: chat.Held,
			answered: map[string]id.Entry{}, calls: map[string]*ToolCall{}, unsaved: map[string]*unsavedCalls{},
		}
		if chat.Parent != nil {
			work.parent = &chat.Parent.Chat
		}
		for _, node := range path {
			if node.Run == run.ID {
				work.note(node)
			}
		}

		c.mu.Lock()
		c.working[run.ID] = work
		delete(c.started, run.Chat)
		c.wakeWorking()
		c.mu.Unlock()

		taken = &claimed{
			Run:      run,
			Chat:     chat,
			History:  entriesFrom(path),
			Model:    model,
			Thinking: chosen.Thinking,
			Compact:  run.Compact,
			Untitled: replaceable,
			Tools:    tools,
		}
		for i := range taken.History {
			taken.History[i].Message.Calls, taken.History[i].Message.MoreCalls = nil, 0
		}
		if taken.Model == nil {
			return nil
		}
		return store.SetRunModel(ctx, tx, run.ID, *taken.Model)
	})
	if err != nil {
		if work != nil {
			work.end()
		}
		c.mu.Lock()
		if work != nil && c.working[running] == work {
			delete(c.working, running)
			c.wakeWorking()
		}
		c.mu.Unlock()
		return nil, nil, err
	}
	return taken, work, nil
}

// chosen is the model and thinking level a run of the chat starts with now.
func (c *Chats) chosen(ctx context.Context, tx *store.Tx, chat store.Chat) (store.Default, error) {
	chosen, err := store.GetDefault(ctx, tx)
	if err != nil {
		return store.Default{}, err
	}
	if chat.Model == nil {
		listings, err := store.GetListings(ctx, tx)
		if err != nil {
			return store.Default{}, err
		}
		disabled, err := store.GetDisabled(ctx, tx)
		if err != nil {
			return store.Default{}, err
		}
		chosen = c.catalog.Starting(chosen, listings, disabled)
	}
	return store.Default{Model: cmp.Or(chat.Model, chosen.Model), Thinking: cmp.Or(chat.Thinking, chosen.Thinking)}, nil
}

// history reads what the run's model is given: the chat's path from the last
// compaction before the run, or from its start. untitled is as claimed has it.
// What read, an earlier history, has in common with the path isn't read again:
// an entry never changes, and one taken back can return under its ID only in
// another run.
func history(ctx context.Context, from store.Reader, chat store.Chat, run store.Run, read []store.Node[Message]) (path []store.Node[Message], untitled bool, err error) {
	outline, err := store.Outline(ctx, from, chat.ID, *chat.Head)
	if err != nil {
		return nil, false, err
	}
	start, wanted := 0, make([]id.Entry, 0, len(outline))
	for i, entry := range outline {
		if entry.ID == run.Input {
			break
		}
		if Role(entry.Role) == RoleCompaction {
			start = i
		}
	}
	for _, entry := range outline[start:] {
		wanted = append(wanted, entry.ID)
	}
	common := 0
	for common < min(len(read), len(wanted)) && read[common].ID == wanted[common] && read[common].Run == outline[start+common].Run {
		common++
	}
	rest, err := store.EntriesByID[Message](ctx, from, chat.ID, wanted[common:])
	if err != nil {
		return nil, false, err
	}
	path = append(slices.Clip(read[:common]), rest...)
	first := path[0]
	if start > 0 {
		if first, _, err = store.Lookup[Message](ctx, from, outline[0].ID); err != nil {
			return nil, false, err
		}
	}
	return path, titledByFirst(chat, first), nil
}

func (c *Chats) serveClaim(ctx context.Context, taken *claimed, work *working, emit func(claimed) error) (claimResult, error) {
	if taken.Run.Before == "" {
		if taken.Run.Before = c.folders.Snapshot(ctx, work.folder); taken.Run.Before != "" {
			if err := c.store.Write(ctx, func(tx *store.Tx) error { return store.SetRunBefore(ctx, tx, taken.Run, taken.Run.Before) }); err != nil {
				return claimResult{}, c.dropped(ctx, taken.Run, work, err)
			}
		}
	}
	var err error
	if taken.Instructions, err = c.resources.Instructions(ctx, work.folder); err != nil {
		return claimResult{}, c.dropped(ctx, taken.Run, work, err)
	}
	trusted, distrust, err := c.resources.AgentTrust(ctx, work.folder)
	if err != nil {
		return claimResult{}, c.dropped(ctx, taken.Run, work, err)
	}
	taken.Untrusted, taken.Distrust = !trusted, distrust
	if side := taken.Chat.Side; side != nil {
		section, err := c.sideSection(ctx, *side)
		if err != nil {
			return claimResult{}, c.dropped(ctx, taken.Run, work, err)
		}
		taken.Instructions.Sections = append(taken.Instructions.Sections, section)
	}
	err = emit(*taken)
	if err != nil {
		return claimResult{}, c.dropped(ctx, taken.Run, work, err)
	}

	select {
	case <-work.ended.Done():
	case <-ctx.Done():
		return claimResult{}, c.dropped(ctx, taken.Run, work, ctx.Err())
	}
	return claimResult{Run: &work.endedAs}, nil
}

func (c *Chats) holdRun(ctx context.Context, engine api.Engine, p holdParams, emit func(holdEvent) error) (api.None, error) {
	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		return api.None{}, err
	}
	if err := c.goExternal(ctx, work); err != nil {
		return api.None{}, err
	}

	c.mu.Lock()
	if c.working[p.Run] != work || work.ending {
		c.mu.Unlock()
		return api.None{}, ended(p.Run, "ending")
	}
	work.tools.Add(1)
	c.mu.Unlock()

	if p.Tree != "" {
		c.mu.Lock()
		kept, known := c.harnesses[p.Tree]
		c.harnesses[p.Tree] = harness{chat: work.chat, holds: kept.holds + 1}
		c.mu.Unlock()
		// After the hold is counted, so that forgetEnded can't take the record away.
		if err := c.trees.Add(p.Tree); err != nil {
			c.letGoOf(p.Tree)
			work.tools.Done()
			return api.None{}, err
		}
		if !known {
			c.forgetEnded()
		}
	}
	held := tree.Tree{Tag: p.Tree}
	var reap func(time.Duration) error
	defer func() {
		if reap != nil && reap(reapGrace) == nil {
			c.forgetTree(p.Tree)
		}
		c.letGoOf(p.Tree)
		work.tools.Done()
	}()

	if err := emit(holdEvent{State: "ready"}); err != nil {
		if api.Connection(ctx).Err() != nil || work.ended.Err() != nil {
			reap = held.End
		}
		return api.None{}, err
	}
	select {
	case <-work.ended.Done():
		reap = held.End
		var forced <-chan struct{}
		c.mu.Lock()
		if work.settling != nil {
			forced = work.settling.forced
		}
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			c.mu.Lock()
			if work.keeps {
				reap = nil
			}
			c.mu.Unlock()
		case <-forced:
			reap = held.Kill
		}
		return api.None{}, nil
	case <-ctx.Done():
		if api.Connection(ctx).Err() != nil {
			reap = held.End
		}
		return api.None{}, ctx.Err()
	}
}

func (c *Chats) letGoOf(tag string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if kept, ok := c.harnesses[tag]; ok {
		kept.holds--
		c.harnesses[tag] = kept
	}
}

var scanned = func(tag string) {}

// forgetEnded drops the tags of harnesses that ended with no run to say so. An
// engine keeps a harness for the chat's next run and ends it later by itself.
func (c *Chats) forgetEnded() {
	c.mu.Lock()
	defer c.mu.Unlock()
	var idle []string
	for tag, kept := range c.harnesses {
		if kept.holds == 0 {
			idle = append(idle, tag)
		}
	}
	if len(idle) == 0 || c.sleep.closed {
		return
	}
	slices.Sort(idle)
	c.settling.Go(func() {
		running, err := tree.Running(idle)
		if err != nil {
			return
		}
		for _, tag := range idle {
			if running[tag] {
				continue
			}
			scanned(tag)
			c.mu.Lock()
			if kept, ok := c.harnesses[tag]; ok && kept.holds == 0 {
				c.trees.Remove(tag)
				delete(c.harnesses, tag)
			}
			c.mu.Unlock()
		}
	})
}

func (c *Chats) forgetTree(tag string) {
	c.trees.Remove(tag)
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.harnesses, tag)
}

// reportCommand tells a chat that a command its external agent left running has
// ended, as a background subagent's report does.
func (c *Chats) reportCommand(ctx context.Context, _ api.Engine, p reportParams) (api.None, error) {
	end, note := store.EndCompleted, "ended"
	if p.Outcome == OutcomeError {
		end, note = store.EndFailed, "failed"
	}
	printed := p.Text
	if len(printed) > reportHead+reportTail {
		head, _ := clip(printed, reportHead)
		from, _ := tail(printed, reportTail)
		printed = fmt.Sprintf("%s\n[… %d bytes cut …]\n%s", head, from-len(head), printed[from:])
	}
	return c.write(ctx, func(tx *store.Tx) error {
		return tell(ctx, tx, p.Chat, store.Item{
			ID: id.NewEntry(), Delivery: store.DeliverySteer, End: end,
			Text: fmt.Sprintf("[background command %s]\n$ %s\n%s", note, p.Command, printed),
			Job:  &Job{ID: id.NewTerminal(), Command: p.Command},
		})
	})
}

// keepRun leaves the processes a stopping run's hold names alone: the agent's
// own turn has ended, and what it left working in the background goes on.
func (c *Chats) keepRun(_ context.Context, engine api.Engine, p keepParams) (api.None, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	work := c.working[p.Run]
	if work == nil || work.connection != engine.Connection {
		return api.None{}, apiErrf(api.CodeNotFound, "this connection holds no run %s", p.Run)
	}
	work.keeps = true
	return api.None{}, nil
}

// goExternal keeps a stopping server from pausing the run: what it does outside
// the server ends where the server can't see.
func (c *Chats) goExternal(ctx context.Context, work *working) error {
	c.mu.Lock()
	external := work.external
	c.mu.Unlock()
	if external {
		return nil
	}
	return c.store.Write(ctx, func(tx *store.Tx) error {
		if err := c.going(work); err != nil {
			return err
		}
		tx.AfterCommit(func() {
			c.mu.Lock()
			defer c.mu.Unlock()
			work.external = true
		})
		return store.SetRunExternal(ctx, tx, work.run)
	})
}

func (c *Chats) dropped(ctx context.Context, run store.Run, work *working, cause error) error {
	if errors.Is(context.Cause(ctx), api.ErrStopping) {
		return cause
	}
	if kept, err := c.keepOnDrop(ctx, run.ID, work); kept || err != nil {
		return errors.Join(cause, err)
	}
	return errors.Join(cause, c.end(ctx, run, store.RunFailed, "interrupted: the engine let go of the run before finishing it", ""))
}

func (c *Chats) compactRun(ctx context.Context, engine api.Engine, p compactParams) (entryResult, error) {
	if p.Text == "" {
		return entryResult{}, apiErr(api.CodeBadRequest, "runs.compact: text is empty")
	}
	return c.writeRunEntry(ctx, engine, p.Run, p.ID, textMessage(RoleCompaction, p.Text),
		"record it before compacting, so a call and its result stay on one side of the summary")
}

func (c *Chats) appendRun(ctx context.Context, engine api.Engine, p appendParams) (entryResult, error) {
	if err := checkParts(p.Parts); err != nil {
		return entryResult{}, err
	}
	return c.writeRunEntry(ctx, engine, p.Run, p.ID, Message{Role: RoleAssistant, Parts: p.Parts, Usage: p.Usage},
		"record it with runs.result first")
}

func (c *Chats) spend(ctx context.Context, engine api.Engine, p spendParams) (api.None, error) {
	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		return api.None{}, err
	}
	work.write.Lock()
	defer work.write.Unlock()

	run := store.Run{ID: work.run, Chat: work.chat, Usage: work.usage}
	return c.write(ctx, func(tx *store.Tx) error {
		if err := c.going(work); err != nil {
			return err
		}
		total, err := store.AddRunUsage(ctx, tx, run, p.Usage)
		tx.AfterCommit(func() {
			c.mu.Lock()
			defer c.mu.Unlock()
			work.usage = total
		})
		return err
	})
}

func (c *Chats) writeRunEntry(ctx context.Context, engine api.Engine, run id.Run, entry id.Entry, msg Message, openHint string) (entryResult, error) {
	added, err := c.say(ctx, engine, run, entry, msg, openHint)
	if err == nil {
		return entryResult{Entry: entryFrom(added)}, nil
	}
	// A call sent again finds the entry the first one made, even once the run
	// has gone on or ended.
	made, found, lookupErr := store.Lookup[Message](ctx, c.store, entry)
	switch {
	case lookupErr != nil || !found:
		return entryResult{}, err
	case made.Run != run || made.Body.Role != msg.Role:
		return entryResult{}, idConflict(entry)
	}
	return entryResult{Entry: entryFrom(made)}, nil
}

func (c *Chats) say(ctx context.Context, engine api.Engine, run id.Run, entry id.Entry, msg Message, openHint string) (store.Node[Message], error) {
	work, err := c.claimed(ctx, run, engine)
	if err != nil {
		return store.Node[Message]{}, err
	}
	work.write.Lock()
	defer work.write.Unlock()

	c.mu.Lock()
	switch {
	case len(work.open) > 0:
		err = apiErrf(api.CodeConflict, "run %s is waiting on the result of tool call %q; %s", run, work.open[0].ID, openHint)
	default:
		for _, part := range msg.Parts {
			if _, again := work.answered[part.ID]; again && part.Type == PartToolCall {
				err = apiErrf(api.CodeConflict, "run %s already made a tool call with the id %q", run, part.ID)
			}
		}
	}
	var reply ReplyText
	if err == nil && msg.Role == RoleAssistant {
		msg.Spans = work.draft.spans(work.head, msg.Parts)
		reply = ReplyText{Chat: work.chat, Run: run, Entry: entry, Items: work.draft.textItems(work.head), Text: spoken(msg), Ended: work.ended}
	}
	c.mu.Unlock()
	if err != nil {
		return store.Node[Message]{}, err
	}

	added, err := c.add(ctx, work, entry, msg, c.going)
	if err == nil && msg.Role == RoleAssistant {
		c.replyText(reply)
	}
	return added, err
}

func (c *Chats) recordResult(ctx context.Context, engine api.Engine, p resultParams) (entryResult, error) {
	for i, w := range p.Edits {
		if !filepath.IsAbs(w.Path) {
			return entryResult{}, apiErrf(api.CodeBadRequest, "runs.result: edits[%d]: path is %q; give an absolute path", i, w.Path)
		}
		if w.OldText == nil && w.NewText == nil {
			return entryResult{}, apiErrf(api.CodeBadRequest, "runs.result: edits[%d]: give old_text, new_text or both; a write with neither changed no file", i)
		}
	}

	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		// The first result stands even once the run has ended.
		written, readErr := store.RunEntries[Message](ctx, c.store, p.Run)
		at := slices.IndexFunc(written, func(node store.Node[Message]) bool { return node.Body.Role == RoleTool && node.Body.Call == p.Call })
		if at < 0 {
			return entryResult{}, cmp.Or(readErr, err)
		}
		return entryResult{Entry: entryFrom(written[at])}, nil
	}
	work.write.Lock()
	defer work.write.Unlock()
	c.mu.Lock()
	called, entry, made := work.made(p.Call)
	c.mu.Unlock()
	switch {
	case !made:
		return entryResult{}, apiErrf(api.CodeNotFound, "run %s made no tool call %q", p.Run, p.Call)
	case entry != nil:
		answer, _, err := store.Lookup[Message](ctx, c.store, *entry)
		return entryResult{Entry: entryFrom(answer)}, err
	}
	edits, moreEdits := c.record(ctx, work.folder, p.Edits)
	c.review(ctx, work.chat, p.Edits)
	text, output, err := c.clipResult(work.chat, p.Text)
	if err != nil {
		return entryResult{}, err
	}

	answered := resultMessage(called, text, cmp.Or(p.Outcome, OutcomeOK), edits, moreEdits)
	if output != nil {
		answered.Parts = append(answered.Parts, *output)
	}
	c.mu.Lock()
	running := work.calls[p.Call]
	nested, more, child := work.inside(p.Call)
	answered.Calls, answered.MoreCalls, answered.Child = settledCalls(nested), more, cmp.Or(p.Child, child)
	c.mu.Unlock()
	if running != nil && !running.direct {
		return entryResult{}, apiErrf(api.CodeConflict, "the server is running tool call %q; tools.call answers with its result", p.Call)
	}
	added, err := c.add(ctx, work, id.NewEntry(), answered, c.going)
	if err == nil && child != nil {
		err = c.outlives(ctx, *child)
	}
	if err != nil {
		return entryResult{}, err
	}
	return entryResult{Entry: entryFrom(added)}, nil
}

// outlives has a subagent that works on once its call has a result count as a
// background one. An agent can move one there while it works.
func (c *Chats) outlives(ctx context.Context, child id.Chat) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		live, found, err := store.LiveRun(ctx, tx, child)
		if err != nil || !found || !live.Inner {
			return err
		}
		chat, err := requireChat(ctx, tx, child)
		if err != nil || chat.Parent.Background {
			return err
		}
		return reportLater(ctx, tx, chat)
	})
}

func (c *Chats) recordOutcome(ctx context.Context, engine api.Engine, p outcomeParams) (api.None, error) {
	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		return api.None{}, err
	}
	work.write.Lock()
	defer work.write.Unlock()
	return c.write(ctx, func(tx *store.Tx) error {
		if err := c.going(work); err != nil {
			return err
		}
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}
		if !run.Inner {
			return apiErr(api.CodeBadRequest, "runs.outcome: give a subagent run from runs.delegate or its continuation")
		}
		if p.Error == "" {
			if err := c.noOpenCalls(work); err != nil {
				return err
			}
		}
		return store.SetInnerOutcome(ctx, tx, run.ID, p.Error)
	})
}

func (c *Chats) noOpenCalls(work *working) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(work.open) > 0 {
		return apiErrf(api.CodeConflict, "run %s can't complete with tool call %q still open; record its result, or finish with an error", work.run, work.open[0].ID)
	}
	return nil
}

func (c *Chats) canComplete(work *working) error {
	work.write.Lock()
	defer work.write.Unlock()
	return c.noOpenCalls(work)
}

func (c *Chats) finishRun(ctx context.Context, engine api.Engine, p finishParams) (runResult, error) {
	run, err := requireRun(ctx, c.store, p.Run)
	if err != nil {
		return runResult{}, err
	}
	if run.Status != store.RunQueued && run.Status != store.RunRunning {
		return runResult{Run: run}, nil
	}
	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		return runResult{}, err
	}

	if !p.ResetsAt.IsZero() {
		if p.Failure != store.FailureQuota {
			return runResult{}, apiErr(api.CodeBadRequest, "runs.finish: only a quota failure takes resets_at")
		}
		err = c.store.Write(ctx, func(tx *store.Tx) error { return store.SetRunResetsAt(ctx, tx, run.ID, p.ResetsAt) })
		if err != nil {
			return runResult{}, err
		}
	}

	outcome, failure := store.RunFailed, p.Failure
	if p.Error == "" {
		outcome, failure = store.RunCompleted, ""
		if err := c.canComplete(work); err != nil {
			return runResult{}, err
		}
	}
	s := c.settle(ctx, run, conclusion{outcome: outcome, reason: p.Error, failure: failure, told: p.Told}, nil)
	<-s.done
	if s.err != nil {
		return runResult{}, s.err
	}
	run, err = requireRun(context.WithoutCancel(ctx), c.store, p.Run)
	return runResult{Run: run}, err
}

func (c *Chats) waitRun(ctx context.Context, engine api.Engine, p waitParams) (api.None, error) {
	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		return api.None{}, err
	}
	watched, forget := c.store.WatchChat(work.chat)
	defer forget()
	for {
		ready, err := c.steersReady(ctx, work)
		if err != nil || ready {
			return api.None{}, err
		}
		select {
		case <-watched:
		case <-work.ended.Done():
			return api.None{}, ended(p.Run, "ending")
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (c *Chats) steersReady(ctx context.Context, work *working) (bool, error) {
	c.mu.Lock()
	lands := len(work.open) == 0 && !work.compacts
	c.mu.Unlock()
	if !lands {
		return false, nil
	}
	steering, err := work.joining(ctx, c.store)
	return len(steering) > 0, err
}

func (c *Chats) takeRun(ctx context.Context, engine api.Engine, p takeParams) (takeResult, error) {
	work, err := c.claimed(ctx, p.Run, engine)
	if err != nil {
		return takeResult{}, err
	}
	entries, err := c.take(ctx, work, p.After)
	return takeResult{Entries: entries}, err
}

// take lands the messages steered into the run, unless a call is open, and
// reads what the chat gained after the entry the engine has.
func (c *Chats) take(ctx context.Context, work *working, after id.Entry) ([]Entry, error) {
	work.write.Lock()
	defer work.write.Unlock()

	entries, err := c.between(ctx, work, after, work.head)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	lands, read, retrying := len(work.open) == 0 && !work.compacts, work.steersRead, work.retry() != nil
	c.mu.Unlock()
	at, _ := c.store.ChatSequence(work.chat)
	if !lands || at == read {
		return entries, nil
	}
	steering, err := work.joining(ctx, c.store)
	if err != nil {
		return nil, err
	}
	if len(steering) == 0 {
		c.mu.Lock()
		work.steersRead = at
		c.mu.Unlock()
		return entries, nil
	}
	before := work.head
	if err := c.landSteers(ctx, work); err != nil {
		return nil, err
	}
	if retrying {
		c.store.WakeList(work.chat)
	}
	landed, err := c.between(ctx, work, before, work.head)
	return append(entries, landed...), err
}

// between reads the entries after one, up to head, which its branch leads to.
func (c *Chats) between(ctx context.Context, work *working, after, head id.Entry) ([]Entry, error) {
	entries := []Entry{}
	for at := head; at != after; {
		node, _, err := store.Lookup[Message](ctx, c.store, at)
		if err != nil {
			return nil, err
		}
		if node.Parent == nil {
			return nil, apiErrf(api.CodeBadRequest, "entry %s isn't on run %s's branch", after, work.run)
		}
		entries = append(entries, entryFrom(node))
		at = *node.Parent
	}
	slices.Reverse(entries)
	return entries, nil
}

// landSteers reads the messages again in its write, because their owner can
// edit one or take it back until it lands.
func (c *Chats) landSteers(ctx context.Context, work *working) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		if err := c.going(work); err != nil {
			return err
		}
		steering, err := work.joining(ctx, tx)
		if err != nil || len(steering) == 0 {
			return err
		}
		landed, err := land(ctx, tx, work.chat, &work.head, work.run, steering)
		tx.AfterCommit(func() {
			c.mu.Lock()
			defer c.mu.Unlock()
			work.head = landed
			// An external agent can take the steer before its tool reads the inbox.
			if len(work.waits) > 0 && slices.ContainsFunc(steering, ownSteer) {
				for _, waiting := range work.waits {
					if waiting.state == waitActive {
						waiting.state = waitSteered
					}
				}
			}
		})
		return err
	})
}

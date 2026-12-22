package chats

import (
	"cmp"
	"context"
	"errors"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	holdReapGrace = time.Second
	stopConfirm   = 10 * time.Second

	unresponsiveReason = "The engine didn't confirm the stop within 10 seconds. A force stop kills its processes."
	forcedReason       = "Force stopped: the engine didn't confirm the stop, so the server killed its processes."
)

type (
	appendParams struct {
		api.Object
		Run   id.Run   `json:"run"`
		ID    id.Entry `json:"id"`
		Parts []Part   `json:"parts"`
		Usage *Usage   `json:"usage,omitzero"`
	}
	compactParams struct {
		api.Object
		Run  id.Run   `json:"run"`
		ID   id.Entry `json:"id"`
		Text string   `json:"text"`
	}
	resultParams struct {
		api.Object
		Run     id.Run  `json:"run"`
		Call    string  `json:"call"`
		Text    string  `json:"text"`
		Outcome Outcome `json:"outcome,omitzero"`
		Edits   []Write `json:"edits,omitzero"`
	}
	finishParams struct {
		api.Object
		Run      id.Run        `json:"run"`
		Error    string        `json:"error,omitzero"`
		Failure  store.Failure `json:"failure,omitzero" jsonschema:"what kind of error failed the run, which turns.watch shows with it so a client can offer the recovery that fits: compacting for context_window, signing in for auth, another model for quota; leave it out when the engine can't tell"`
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
		Tools        []ToolKind             `json:"tools,omitzero" jsonschema:"the tool kinds the run may use, which its chat was made with, absent when it may use every kind; offer it only the tools tools.list names for it, and run no engine whose own tools are beyond them"`
	}
	claimResult struct {
		api.Object
		Run *store.Run `json:"run,omitzero"`
	}
	continueParams struct {
		api.Object
		Chat  id.Chat  `json:"chat"`
		After id.Entry `json:"after"`
	}
	holdParams struct {
		api.Object
		Run  id.Run `json:"run"`
		Tree string `json:"tree,omitzero"`
	}
	holdEvent struct {
		api.Object
		State string `json:"state"`
	}
	takeParams struct {
		api.Object
		Run   id.Run   `json:"run"`
		After id.Entry `json:"after"`
		Wait  bool     `json:"wait,omitzero"`
	}
	takeResult struct {
		api.Object
		Entries []Entry `json:"entries"`
	}
	stopParams struct {
		api.Object
		Chat  id.Chat `json:"chat"`
		Run   id.Run  `json:"run"`
		Force bool    `json:"force,omitzero"`
	}
	stopResult struct {
		api.Object
		Withdrawn []Withdrawn `json:"withdrawn,omitzero" jsonschema:"when the run had answered nothing yet, the messages taken back, oldest first, followed by the steers sent to join it: put them back in the composer"`
	}
)

// Withdrawn is a message runs.stop took back from the chat, with its ID, text
// and files, for the client to put back in its composer.
type Withdrawn struct {
	ID    id.Entry     `json:"id"`
	Text  string       `json:"text"`
	Files []store.File `json:"files,omitzero"`
}

// stopper is who asks a run to stop. Only the owner's runs.stop takes back a
// run that answered nothing, and starts the steers it held at once.
type stopper int

const (
	// stopOnTheWay is any other stop: one an edit makes, a parent's stop
	// reaching its subagents, an agent stopping a subagent, or a wait that
	// was canceled.
	stopOnTheWay stopper = iota
	// stopByOwner is the owner's runs.stop.
	stopByOwner
)

// committedCap is how many of its latest appends a run keeps in memory, for
// watches to read without the store.
const committedCap = 8

// committedAppend is an entry a run appended, kept in memory once its write
// committed: the chat's and the store's sequences before it, the sequence it
// committed at, and the usage it set.
type committedAppend struct {
	prevChatSeq   store.Sequence
	prevGlobalSeq store.Sequence
	nextSeq       store.Sequence
	node          *store.Node[Message]
	usage         *store.Usage
	updatedAt     time.Time
}

type working struct {
	connection uint64
	chat       id.Chat
	isChild    bool
	folder     string
	head       id.Entry
	ended      context.Context
	end        context.CancelFunc
	endedAs    store.Run
	ending     bool
	byOwner    bool // the owner's Stop reached it, even once ending
	calls      map[string]*ToolCall
	unsaved    map[string]unsavedCalls
	nestedGen  atomic.Uint64
	tools      sync.WaitGroup
	draft      draft
	waits      []*wait
	reach      Reach
	settling   *settling

	committed     [committedCap]committedAppend
	committedHead int
	committedLen  int

	writeMu  sync.RWMutex
	synced   bool
	usage    *store.Usage
	made     map[string]Part
	open     []Part
	answered map[string]Entry
	edits    []Edit
}

// pushCommitted keeps a, dropping the oldest kept append when full. The caller
// holds c.mu.
func (w *working) pushCommitted(a committedAppend) {
	if w.committedLen == committedCap {
		w.committedHead = (w.committedHead + 1) % committedCap
		w.committedLen--
	}
	*w.committedAt(w.committedLen) = a
	w.committedLen++
}

// committedAt returns the ith kept append, oldest first.
func (w *working) committedAt(i int) *committedAppend {
	return &w.committed[(w.committedHead+i)%committedCap]
}

// committedChain finds the kept appends that moved a sequence from from to to,
// one after another, and returns their span as [start, end). prev reads the
// sequence an append followed. ok is false unless w kept every append in that
// span. The caller holds c.mu.
func (w *working) committedChain(from, to store.Sequence, prev func(*committedAppend) store.Sequence) (start, end int, ok bool) {
	start = -1
	for i := range w.committedLen {
		if prev(w.committedAt(i)) == from {
			start = i
			break
		}
	}
	if start < 0 {
		return 0, 0, false
	}
	cur := from
	for i := start; i < w.committedLen; i++ {
		entry := w.committedAt(i)
		if prev(entry) != cur {
			return 0, 0, false
		}
		if cur = entry.nextSeq; cur == to {
			return start, i + 1, true
		}
	}
	return 0, 0, false
}

// committedGlobal reports whether w's kept appends alone moved the store's
// sequence from fromSeq to toSeq, and returns when the last of them was
// written. The caller holds c.mu.
func (w *working) committedGlobal(fromSeq, toSeq store.Sequence) (time.Time, bool) {
	_, end, ok := w.committedChain(fromSeq, toSeq, func(a *committedAppend) store.Sequence { return a.prevGlobalSeq })
	if !ok {
		return time.Time{}, false
	}
	return w.committedAt(end - 1).updatedAt, true
}

// endAs ends the claim, which answers with run, the run as it stood when it
// was first asked to end. The caller holds c.mu.
func (w *working) endAs(run store.Run) {
	if w.ended.Err() == nil {
		w.endedAs = run
	}
	w.end()
}

func (w *working) seed(nodes []store.Node[Message]) {
	w.made, w.open, w.answered, w.edits = nil, nil, nil, nil
	for _, node := range nodes {
		w.record(entryFrom(node))
	}
	w.synced = true
}

func (w *working) record(entry Entry) {
	switch entry.Message.Role {
	case RoleAssistant:
		for _, part := range entry.Message.Parts {
			if part.Type != PartToolCall {
				continue
			}
			if w.made == nil {
				w.made = make(map[string]Part)
			}
			w.made[part.ID] = part
			w.open = append(w.open, part)
		}
	case RoleTool:
		if w.answered == nil {
			w.answered = make(map[string]Entry)
		}
		w.answered[entry.Message.Call] = entry
		w.open = slices.DeleteFunc(w.open, func(call Part) bool { return call.ID == entry.Message.Call })
		if len(entry.Message.Edits) > 0 {
			w.edits = append(w.edits, entry.Message.Edits...)
		}
	}
}

// remade returns the ID of a tool call in msg that w's run made already, and
// false when there is none. The caller holds c.mu.
func (w *working) remade(msg Message) (string, bool) {
	for _, part := range msg.Parts {
		if part.Type == PartToolCall {
			if _, ok := w.made[part.ID]; ok {
				return part.ID, true
			}
		}
	}
	return "", false
}

type conclusion struct {
	outcome store.RunStatus
	reason  string
	failure store.Failure
	by      stopper
	read    shown
	after   string
	net     trees
	work    *working
}

func (c *Chats) workOf(run id.Run) *working {
	c.mu.Lock()
	work := c.working[run]
	c.mu.Unlock()
	return work
}

func (c *Chats) ensureSynced(ctx context.Context, from store.Reader, run id.Run, work *working) error {
	c.mu.Lock()
	ok := work.synced
	c.mu.Unlock()
	if ok {
		return nil
	}
	entries, err := store.RunEntries[Message](ctx, from, run)
	if err != nil {
		return err
	}
	c.mu.Lock()
	work.seed(entries)
	c.mu.Unlock()
	return nil
}

// commitEntry records node, which tx appends to claimed's run, in claimed
// once tx commits: as its head, in its mirror of the run when locked is
// the one that wrote it, and among the entries a watch reads from memory.
// It drops the live item of forgetCall, the call node answers, and takes
// usage as the run's when it isn't nil.
func (c *Chats) commitEntry(tx *store.Tx, locked, claimed *working, node store.Node[Message], forgetCall string, usage *store.Usage) {
	if claimed == nil {
		return
	}
	tx.AfterCommit(func(prevChat, prevGlobal store.Sequence) {
		entry := entryFrom(node)
		c.mu.Lock()
		defer c.mu.Unlock()
		claimed.head = node.ID
		if claimed == locked && claimed.synced {
			claimed.record(entry)
		} else {
			claimed.synced = false
		}
		if forgetCall != "" {
			claimed.draft.forget(forgetCall)
		}
		if usage != nil {
			claimed.usage = usage
		}
		if len(node.Body.Edits) == 0 {
			claimed.pushCommitted(committedAppend{
				prevChatSeq:   prevChat,
				prevGlobalSeq: prevGlobal,
				nextSeq:       tx.Sequence(),
				node:          &node,
				usage:         usage,
				updatedAt:     tx.NowTime(),
			})
		}
	})
}

// committedSince returns the entries work appended that moved its chat's
// sequence from fromSeq to toSeq, appended to dst[:0], and the run's usage
// after the last of them, nil when none set it. It reports false when work
// didn't keep every one of them.
func (c *Chats) committedSince(work *working, fromSeq, toSeq store.Sequence, dst []*store.Node[Message]) ([]*store.Node[Message], *store.Usage, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	start, end, ok := work.committedChain(fromSeq, toSeq, func(a *committedAppend) store.Sequence { return a.prevChatSeq })
	if !ok {
		return nil, nil, false
	}
	var usage *store.Usage
	out := dst[:0]
	for i := start; i < end; i++ {
		entry := work.committedAt(i)
		out = append(out, entry.node)
		if entry.usage != nil {
			usage = entry.usage
		}
	}
	return out, usage, true
}

func (c *Chats) findRunCall(ctx context.Context, from store.Reader, run store.Run, work *working, call string) (Part, *Entry, error) {
	if work != nil {
		c.mu.Lock()
		if work.synced && !work.ending {
			part, ok := work.made[call]
			ans, answered := work.answered[call]
			c.mu.Unlock()
			if answered {
				return part, &ans, nil
			}
			if !ok {
				return Part{}, nil, apiErrf(api.CodeNotFound, "run %s made no tool call %q", run.ID, call)
			}
			return part, nil, nil
		}
		c.mu.Unlock()
	}
	return findCall(ctx, from, run, call)
}

// Recover finishes the deletions a server that stopped left unfinished, and
// settles the runs it left unfinished: a run that was running with no tool
// call open and no external work held is queued again, and any other ends as
// failed.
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
	var failedEdits [][]Edit
	for _, run := range unfinished {
		entries, err := store.RunEntries[Message](ctx, c.store, run.ID)
		if err != nil {
			return err
		}
		if _, open := calls(entries); run.Status == store.RunRunning && !run.External && len(open) == 0 {
			requeued = append(requeued, run)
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
		for _, run := range requeued {
			if err := store.SetRunStatus(ctx, tx, run, store.RunQueued, "", ""); err != nil {
				return err
			}
		}
		for i, run := range failed {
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

func (c *Chats) claimRun(ctx context.Context, engine api.Engine, p claimParams, emit func(claimed) error) (claimResult, error) {
	var queued <-chan struct{}
	var forget func()
	defer func() {
		if forget != nil {
			forget()
		}
	}()

	for {
		taken, work, err := c.claimInTx(ctx, engine, func(tx *store.Tx) (store.Run, store.Chat, error) {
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
			if steerErr := landSteers(ctx, tx, run); steerErr != nil {
				return store.Run{}, store.Chat{}, steerErr
			}
			chat, chatErr := requireChat(ctx, tx, run.Chat)
			return run, chat, chatErr
		})
		if err != nil || taken != nil || !p.Wait {
			if err != nil || taken == nil {
				return claimResult{}, err
			}
			if forget != nil {
				forget()
				forget = nil
			}
			return c.serveClaim(ctx, taken, work, emit)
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

func (c *Chats) continueRun(ctx context.Context, engine api.Engine, p continueParams, emit func(claimed) error) (claimResult, error) {
	taken, work, err := c.claimInTx(ctx, engine, func(tx *store.Tx) (store.Run, store.Chat, error) {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return store.Run{}, store.Chat{}, err
		}
		if chat.Head == nil || *chat.Head != p.After {
			return store.Run{}, store.Chat{}, apiErrf(api.CodeConflict, "chat %s moved past %s; can't continue from it", p.Chat, p.After)
		}
		if chat.Held {
			return store.Run{}, store.Chat{}, apiErrf(api.CodeConflict, "chat %s is held; can't continue while its inbox is held", p.Chat)
		}
		if _, live, liveErr := store.LiveRun(ctx, tx, p.Chat); liveErr != nil {
			return store.Run{}, store.Chat{}, liveErr
		} else if live {
			return store.Run{}, store.Chat{}, apiErrf(api.CodeConflict, "chat %s already has a live run", p.Chat)
		}
		run, startErr := store.StartContinuation(ctx, tx, id.NewRun(), p.Chat, *chat.Head)
		return run, chat, startErr
	})
	if err != nil {
		return claimResult{}, err
	}
	return c.serveClaim(ctx, taken, work, emit)
}

func (c *Chats) claimInTx(ctx context.Context, engine api.Engine, pick func(*store.Tx) (store.Run, store.Chat, error)) (*claimed, *working, error) {
	var taken *claimed
	var work *working
	var running id.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, chat, err := pick(tx)
		if err != nil || run.ID == (id.Run{}) {
			return err
		}
		chosen, err := store.GetDefault(ctx, tx)
		if err != nil {
			return err
		}
		if chat.Model == nil {
			var (
				listings []store.Listing
				disabled []string
			)
			listings, err = store.GetListings(ctx, tx)
			if err != nil {
				return err
			}
			disabled, err = store.GetDisabled(ctx, tx)
			if err != nil {
				return err
			}
			chosen = c.catalog.Starting(chosen, listings, disabled)
		}
		path, err := store.Path[Message](ctx, tx, run.Chat, *chat.Head)
		if err != nil {
			return err
		}
		tools := recast[ToolKind](chat.Tools)

		running = run.ID
		asked, end := context.WithCancel(context.Background())
		var runUsage *store.Usage
		if run.Usage != nil {
			u := *run.Usage
			runUsage = &u
		}
		work = &working{connection: engine.Connection, chat: run.Chat, isChild: chat.Parent != nil, folder: chat.Folder, head: *chat.Head, ended: asked, end: end, calls: map[string]*ToolCall{}, unsaved: map[string]unsavedCalls{}, reach: Reach{Kinds: tools, Agents: startsAgents(chat)}, usage: runUsage}
		start := len(path)
		for start > 0 && path[start-1].Run == run.ID {
			start--
		}
		work.seed(path[start:])

		// A model is given a compaction in place of every entry before it, but a
		// run that compacted after its input still needs to see what it was asked.
		from := 0
		for i, node := range path {
			if node.ID == run.Input {
				break
			}
			if node.Body.Role == RoleCompaction {
				from = i
			}
		}

		c.mu.Lock()
		c.working[run.ID] = work
		c.wakeWorking()
		c.mu.Unlock()

		taken = &claimed{
			Run:      run,
			Chat:     chat,
			History:  entriesFrom(path[from:]),
			Model:    cmp.Or(chat.Model, chosen.Model),
			Thinking: cmp.Or(chat.Thinking, chosen.Thinking),
			Compact:  run.Compact,
			Untitled: untitled(chat, path),
			Tools:    tools,
		}
		// A model reads none of the calls a tool made inside its own.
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
		if _, ok := c.working[running]; ok {
			delete(c.working, running)
			c.wakeWorking()
		}
		c.mu.Unlock()
		return nil, nil, err
	}
	return taken, work, nil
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
	var work *working
	if err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, claimedWork, err := c.requireClaimed(ctx, tx, p.Run, engine)
		if err != nil {
			return err
		}
		work = claimedWork
		return store.SetRunExternal(ctx, tx, run.ID)
	}); err != nil {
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
		if err := c.Trees.Add(p.Tree); err != nil {
			work.tools.Done()
			return api.None{}, err
		}
	}
	held := tree.Tree{Tag: p.Tree}
	var reap func(time.Duration) error
	defer func() {
		if reap != nil && reap(holdReapGrace) == nil {
			c.Trees.Remove(p.Tree)
		}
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

// writeRunEntry appends msg as entryID to the claimed run, for runs.append and
// runs.compact. openHint tells the engine what to do when a tool call still
// waits on its result. While the run's state in memory is current, it skips
// reading the run from the store. If the entry turns out to exist, it tries
// again the slow way, which answers a resend as the first write did.
func (c *Chats) writeRunEntry(ctx context.Context, engine api.Engine, runID id.Run, entryID id.Entry, msg Message, openHint string) (entryResult, error) {
	locked := c.workOf(runID)
	if locked != nil {
		locked.writeMu.Lock()
		defer locked.writeMu.Unlock()
	}

	var result entryResult
	var reply *ReplyText
	tryFast := locked != nil
	for {
		reply = nil
		err := c.store.Write(ctx, func(tx *store.Tx) error {
			var run store.Run
			var work *working
			fast := false
			if tryFast {
				c.mu.Lock()
				if w := c.working[runID]; w == locked && !w.ending && w.connection == engine.Connection && w.synced && len(w.open) == 0 {
					if _, again := w.remade(msg); !again {
						work = w
						run = store.Run{ID: runID, Chat: w.chat, Status: store.RunRunning, Usage: w.usage}
						if msg.Role == RoleAssistant {
							msg.Spans = w.draft.spans(w.head, msg.Parts)
							reply = c.savedReply(runID, w, msg)
						}
						fast = true
					}
				}
				c.mu.Unlock()
			}
			if !fast {
				var err error
				run, err = requireRun(ctx, tx, runID)
				if err != nil {
					return err
				}
				if existing, again, err := store.Lookup[Message](ctx, tx, entryID); err != nil {
					return err
				} else if again {
					result.Entry = entryFrom(existing)
					if existing.Run != run.ID || existing.Body.Role != msg.Role {
						return idConflict(entryID)
					}
					return nil
				}
				if work, err = c.requireClaim(run, engine); err != nil {
					return err
				}
				if err := c.ensureSynced(ctx, tx, run.ID, work); err != nil {
					return err
				}

				c.mu.Lock()
				if len(work.open) > 0 {
					openID := work.open[0].ID
					c.mu.Unlock()
					return apiErrf(api.CodeConflict, "run %s is waiting on the result of tool call %q; %s", run.ID, openID, openHint)
				}
				if call, again := work.remade(msg); again {
					c.mu.Unlock()
					return apiErrf(api.CodeConflict, "run %s already made a tool call with the id %q", run.ID, call)
				}
				if msg.Role == RoleAssistant {
					msg.Spans = work.draft.spans(work.head, msg.Parts)
					reply = c.savedReply(runID, work, msg)
				}
				c.mu.Unlock()
			}

			node, err := c.appendToRun(ctx, tx, run, work, nil, entryID, msg)
			if err != nil {
				return err
			}
			result.Entry = entryFrom(node)
			var usage *store.Usage
			if msg.Usage != nil {
				if usage, err = store.AddRunUsage(ctx, tx, run, *msg.Usage); err != nil {
					return err
				}
			}
			c.commitEntry(tx, locked, work, node, "", usage)
			return nil
		})
		if errors.Is(err, store.ErrEntryExists) && tryFast {
			tryFast = false
			continue
		}
		if err == nil && reply != nil {
			reply.Entry = entryID
			c.ReplyText(*reply)
		}
		return result, err
	}
}

// savedReply is what ReplyText hears of msg, which work saves, or nil when
// nothing hears it. The caller holds c.mu.
func (c *Chats) savedReply(run id.Run, work *working, msg Message) *ReplyText {
	if c.ReplyText == nil {
		return nil
	}
	return &ReplyText{Chat: work.chat, Run: run, Items: work.draft.textItems(work.head), Text: spoken(msg), Ended: work.ended}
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

	var edits []Edit
	var moreEdits int
	if len(p.Edits) > 0 {
		var first *Entry
		var folder string
		var chat id.Chat
		if work := c.workOf(p.Run); work != nil {
			work.writeMu.RLock()
			var err error
			_, first, err = c.findRunCall(ctx, c.store, store.Run{ID: p.Run}, work, p.Call)
			folder, chat = work.folder, work.chat
			work.writeMu.RUnlock()
			if err != nil {
				return entryResult{}, err
			}
		} else if err := c.store.Read(ctx, func(from *store.Snapshot) error {
			run, err := requireRun(ctx, from, p.Run)
			if err != nil {
				return err
			}
			if _, first, err = findCall(ctx, from, run, p.Call); err != nil || first != nil {
				return err
			}
			found, err := requireChat(ctx, from, run.Chat)
			folder, chat = found.Folder, run.Chat
			return err
		}); err != nil {
			return entryResult{}, err
		}
		if first != nil {
			return entryResult{Entry: *first}, nil
		}
		edits, moreEdits = c.record(ctx, folder, p.Edits)
		c.review(ctx, chat, p.Edits)
	}

	text, output, clipErr := c.clipResult(ctx, p.Run, p.Text)
	if clipErr != nil {
		return entryResult{}, clipErr
	}

	locked := c.workOf(p.Run)
	if locked != nil {
		locked.writeMu.Lock()
	}

	var result entryResult
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		var run store.Run
		var work *working
		var called Part
		fast := false
		if locked != nil {
			c.mu.Lock()
			if w := c.working[p.Run]; w == locked && !w.ending && w.connection == engine.Connection && w.synced {
				if part, ok := w.made[p.Call]; ok {
					if _, answered := w.answered[p.Call]; !answered {
						if running := w.calls[p.Call]; running == nil || running.direct {
							work = w
							run = store.Run{ID: p.Run, Chat: w.chat, Status: store.RunRunning}
							called = part
							fast = true
						}
					}
				}
			}
			c.mu.Unlock()
		}
		if !fast {
			var err error
			run, err = requireRun(ctx, tx, p.Run)
			if err != nil {
				return err
			}
			var answer *Entry
			called, answer, err = c.findRunCall(ctx, tx, run, locked, p.Call)
			if err != nil {
				return err
			}
			if answer != nil {
				result.Entry = *answer
				return nil
			}
			work, err = c.requireClaim(run, engine)
			if err != nil {
				return err
			}
			c.mu.Lock()
			running := work.calls[p.Call]
			c.mu.Unlock()
			if running != nil && !running.direct {
				return apiErrf(api.CodeConflict, "the server is running tool call %q; tools.call answers with its result", p.Call)
			}
		}
		answered := resultMessage(called, text, cmp.Or(p.Outcome, OutcomeOK), edits, moreEdits)
		if output != nil {
			answered.Parts = append(answered.Parts, *output)
		}
		node, err := c.appendToRun(ctx, tx, run, work, nil, id.NewEntry(), answered)
		if err != nil {
			return err
		}
		result.Entry = entryFrom(node)
		c.commitEntry(tx, locked, work, node, p.Call, nil)
		return nil
	})
	if locked != nil {
		locked.writeMu.Unlock()
	}
	if err != nil {
		return entryResult{}, err
	}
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
	work, err := c.requireClaim(run, engine)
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
		work.writeMu.RLock()
		err := c.ensureSynced(ctx, c.store, run.ID, work)
		var openID string
		if err == nil {
			c.mu.Lock()
			if len(work.open) > 0 {
				openID = work.open[0].ID
			}
			c.mu.Unlock()
		}
		work.writeMu.RUnlock()
		if err != nil {
			return runResult{}, err
		}
		if openID != "" {
			return runResult{}, apiErrf(api.CodeConflict, "run %s can't complete with tool call %q still open; record its result, or finish with an error", run.ID, openID)
		}
	}
	if err := c.end(ctx, run, outcome, p.Error, failure); err != nil {
		return runResult{}, err
	}
	run, err = requireRun(context.WithoutCancel(ctx), c.store, p.Run)
	return runResult{Run: run}, err
}

func (c *Chats) takeRun(ctx context.Context, engine api.Engine, p takeParams) (takeResult, error) {
	var changed <-chan struct{}
	var forget func()
	defer func() {
		if forget != nil {
			forget()
		}
	}()

	for {
		result, work, err := c.takeOnce(ctx, engine, p)
		if err != nil || len(result.Entries) > 0 || !p.Wait {
			return result, err
		}
		if changed == nil {
			changed, forget = c.store.WatchChat(work.chat)
			continue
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

func (c *Chats) takeRead(ctx context.Context, run store.Run, work *working, after id.Entry) ([]Entry, bool, error) {
	work.writeMu.RLock()
	defer work.writeMu.RUnlock()
	if err := c.ensureSynced(ctx, c.store, run.ID, work); err != nil {
		return nil, false, err
	}
	c.mu.Lock()
	hasOpen, head := len(work.open) > 0, work.head
	c.mu.Unlock()

	if !hasOpen && run.Compact == nil {
		waiting, err := store.Inbox(ctx, c.store, run.Chat)
		if err != nil {
			return nil, false, err
		}
		if hasSteers(waiting) {
			return nil, true, nil
		}
	}
	if head == after {
		return []Entry{}, false, nil
	}
	var entries []Entry
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		entries, _, err = entriesAfter(ctx, from, run, after)
		return err
	})
	return entries, false, err
}

func (c *Chats) takeOnce(ctx context.Context, engine api.Engine, p takeParams) (takeResult, *working, error) {
	run, work, err := c.requireClaimed(ctx, c.store, p.Run, engine)
	if err != nil {
		return takeResult{}, nil, err
	}
	entries, needLand, err := c.takeRead(ctx, run, work, p.After)
	if err != nil || !needLand {
		return takeResult{Entries: entries}, work, err
	}

	work.writeMu.Lock()
	defer work.writeMu.Unlock()

	var newHead id.Entry
	err = c.store.Write(ctx, func(tx *store.Tx) error {
		claimedRun, claimedWork, err := c.requireClaimed(ctx, tx, p.Run, engine)
		if err != nil {
			return err
		}
		if syncErr := c.ensureSynced(ctx, tx, claimedRun.ID, claimedWork); syncErr != nil {
			return syncErr
		}
		c.mu.Lock()
		openNow := len(claimedWork.open) > 0
		c.mu.Unlock()
		if !openNow {
			if steerErr := landSteers(ctx, tx, claimedRun); steerErr != nil {
				return steerErr
			}
		}
		entries, newHead, err = entriesAfter(ctx, tx, claimedRun, p.After)
		return err
	})
	if err == nil && newHead != (id.Entry{}) {
		c.mu.Lock()
		retrying := work.retry() != nil
		work.head = newHead
		c.mu.Unlock()
		if retrying {
			c.store.WakeList()
		}
	}
	return takeResult{Entries: entries}, work, err
}

func entriesAfter(ctx context.Context, from store.Reader, run store.Run, after id.Entry) ([]Entry, id.Entry, error) {
	chat, err := requireChat(ctx, from, run.Chat)
	if err != nil {
		return nil, id.Entry{}, err
	}
	if chat.Head == nil {
		return nil, id.Entry{}, apiErrf(api.CodeBadRequest, "entry %s isn't on run %s's branch", after, run.ID)
	}
	if *chat.Head == after {
		return []Entry{}, *chat.Head, nil
	}
	outline, err := store.Outline(ctx, from, run.Chat, *chat.Head)
	if err != nil {
		return nil, id.Entry{}, err
	}
	seen := slices.IndexFunc(outline, func(e store.Outlined) bool { return e.ID == after })
	if seen < 0 {
		return nil, id.Entry{}, apiErrf(api.CodeBadRequest, "entry %s isn't on run %s's branch", after, run.ID)
	}
	rest := outline[seen+1:]
	if len(rest) == 0 {
		return []Entry{}, *chat.Head, nil
	}
	ids := make([]id.Entry, len(rest))
	for i, e := range rest {
		ids[i] = e.ID
	}
	nodes, err := store.EntriesByID[Message](ctx, from, run.Chat, ids)
	if err != nil {
		return nil, id.Entry{}, err
	}
	return entriesFrom(nodes), *chat.Head, nil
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
	// A forced stop kills the process trees of the run's holds and of every
	// run it delegated to, without waiting for the engine, and answers once
	// they are gone.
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

// settling is a run on its way to its end. Whatever ends the run shares it,
// so a second Stop waits on the first.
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

// stop stops run and returns once it has stopped, with the messages the stop
// took back. It returns a conflict error once run has been unresponsive for
// stopConfirm.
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

// force tells the settling of run, and of every run it delegated to, to kill
// the process trees of their holds without waiting for the engine.
func (c *Chats) force(ctx context.Context, run id.Run) error {
	c.mu.Lock()
	if work := c.working[run]; work != nil && work.settling != nil {
		work.settling.force()
	}
	c.mu.Unlock()

	delegated, err := store.ChildrenOfRun(ctx, c.store, run)
	if err != nil {
		return err
	}
	for _, child := range delegated {
		going, found, err := store.LiveRun(ctx, c.store, child.ID)
		if err != nil {
			return err
		}
		if found {
			if err := c.force(ctx, going.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

// halting is called once halt has interrupted the runs run delegated to and
// before it ends run's own claim. Tests hold a stop there.
var halting = func(*Chats, id.Run) {}

// halt fences run, then interrupts every run it delegated to and run itself:
// their claims end, their holds are told to stop and the tools the server
// runs for them are canceled. It doesn't wait for any of them to let go.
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

	delegated, err := store.ChildrenOfRun(ctx, c.store, run.ID)
	errs := []error{err}
	var first []*settling
	for _, child := range delegated {
		live, found, err := store.LiveRun(ctx, c.store, child.ID)
		if err != nil || !found {
			errs = append(errs, err)
			continue
		}
		halted, err := c.halt(ctx, live, stopOnTheWay)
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

// confirm marks run unresponsive when it hasn't settled stopConfirm after it
// was interrupted.
func (c *Chats) confirm(ctx context.Context, run id.Run, s *settling) {
	defer close(s.late)
	after := time.After
	if c.After != nil {
		after = c.After
	}
	select {
	case <-s.done:
		return
	case <-after(stopConfirm):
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

// settle ends the claim of asked, the run as it stands when asked to end,
// and interrupts its holds and tools, then concludes it once they have let
// go and the runs in first have settled. A run that was stopped reads
// stopped before its after snapshot is taken. A run already settling keeps
// the settling it has.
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

		later := false
		if work != nil {
			if saved, err := requireRun(ctx, c.store, run); err == nil && saved.Status.Stopping() {
				later = true
			} else {
				end.after = c.folders.Snapshot(ctx, work.folder)
			}

			work.writeMu.RLock()
			_ = c.ensureSynced(ctx, c.store, run, work)
			c.mu.Lock()
			var edits []Edit
			if len(work.edits) > 0 {
				edits = slices.Clone(work.edits)
			}
			end.read = work.draft.read()
			c.mu.Unlock()
			work.writeMu.RUnlock()

			end.net = c.writeTreesFrom(ctx, work.folder, edits)
			end.work = work
			work.writeMu.Lock()
		}

		s.err = c.store.Write(ctx, func(tx *store.Tx) error {
			saved, err := requireRun(ctx, tx, run)
			if err != nil || !saved.Status.Live() {
				return err
			}
			// The owner's Stop may have reached a run already ending, whose
			// settling another end began: it concludes as the owner's.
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
			work.writeMu.Unlock()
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
		close(s.done)

		if s.err != nil || !later {
			return
		}
		after := c.folders.Snapshot(ctx, work.folder)
		if after == "" {
			return
		}
		_ = c.store.Write(ctx, func(tx *store.Tx) error {
			saved, err := requireRun(ctx, tx, run)
			if err != nil {
				return err
			}
			return store.SetRunAfter(ctx, tx, saved, after)
		})
	}()
	return s
}

// conclude ends run as end says within tx. It answers the calls left open as
// unknown, saves the text the run was showing, records its status, after
// snapshot and change card, and reports to its parent. On the owner's stop it
// takes the run back when it answered nothing, and returns what it took, or
// else starts the owner's steers at once. Otherwise what waits in the inbox
// starts, unless the inbox is held.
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
	var unsaved map[string]unsavedCalls
	if end.work != nil {
		if err := c.ensureSynced(ctx, tx, run.ID, end.work); err != nil {
			return nil, err
		}
		c.mu.Lock()
		open, edits, unsaved = slices.Clone(end.work.open), slices.Clone(end.work.edits), end.work.unsaved
		c.mu.Unlock()
	} else {
		entries, err := store.RunEntries[Message](ctx, tx, run.ID)
		if err != nil {
			return nil, err
		}
		_, open = calls(entries)
		edits = collectEdits(entries)
	}

	head := chat.Head
	for _, call := range open {
		unknown := resultMessage(call, "No result was saved for this call before its run ended. The tool may or may not have run.", OutcomeUnknown, nil, 0)
		if inside, ok := unsaved[call.ID]; ok {
			unknown.Calls, unknown.MoreCalls = settledCalls(inside.calls), inside.more
		}
		added, err := c.appendToRun(ctx, tx, run, nil, head, id.NewEntry(), unknown)
		if err != nil {
			return nil, err
		}
		head = &added.ID
	}
	if len(open) == 0 && end.outcome != store.RunCompleted && head != nil && end.read.after == *head && len(end.read.text) > 0 {
		added, err := c.appendToRun(ctx, tx, run, nil, head, id.NewEntry(), Message{Role: RoleAssistant, Parts: end.read.text})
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

	run.Status, run.Error, run.Failure = end.outcome, end.reason, end.failure
	if err := reportToParent(ctx, tx, chat, run); err != nil {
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

// takeBack takes run back out of chat when it answered nothing, so every entry
// it wrote is one of the owner's messages. It removes the run and those
// messages, ends the chat's path where it was before them, and returns them
// followed by the owner's steers from waiting that the held inbox kept, with
// the rest of waiting. A subagent's run is never taken back.
func takeBack(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run, waiting []store.Item) ([]Withdrawn, []store.Item, error) {
	if chat.Parent != nil {
		return nil, waiting, nil
	}
	written, err := store.RunEntries[Message](ctx, tx, run.ID)
	if err != nil || len(written) == 0 || slices.ContainsFunc(written, func(node store.Node[Message]) bool {
		return node.Body.Role != RoleUser || node.Body.From != nil || node.Body.Answers != nil
	}) {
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
	if first.Parent == nil && untitled(chat, written[:1]) {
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

// ownSteer reports whether item is a steer the owner sent, not a subagent's
// report.
func ownSteer(item store.Item) bool {
	return item.Delivery == store.DeliverySteer && item.From == nil
}

func hasSteers(waiting []store.Item) bool {
	for _, item := range waiting {
		if item.Delivery == store.DeliverySteer {
			return true
		}
	}
	return false
}

func landSteers(ctx context.Context, tx *store.Tx, run store.Run) error {
	if run.Compact != nil {
		return nil
	}
	waiting, err := store.Inbox(ctx, tx, run.Chat)
	if err != nil || !hasSteers(waiting) {
		return err
	}
	chat, err := requireChat(ctx, tx, run.Chat)
	if err != nil {
		return err
	}
	_, err = land(ctx, tx, run.Chat, chat.Head, run.ID, steers(waiting))
	return err
}

func (c *Chats) appendToRun(ctx context.Context, tx *store.Tx, run store.Run, work *working, parent *id.Entry, entry id.Entry, msg Message) (store.Node[Message], error) {
	var prevEdits []Edit
	synced := false
	if work != nil {
		c.mu.Lock()
		if work.synced {
			synced = true
			if parent == nil && work.head != (id.Entry{}) {
				head := work.head
				parent = &head
			}
			if len(msg.Edits) > 0 {
				prevEdits = work.edits
			}
		}
		c.mu.Unlock()
	}
	if parent == nil {
		chat, err := requireChat(ctx, tx, run.Chat)
		if err != nil {
			return store.Node[Message]{}, err
		}
		parent = chat.Head
	}
	node, err := store.Append(ctx, tx, run.Chat, entry, parent, run.ID, msg)
	if err != nil {
		return store.Node[Message]{}, err
	}
	if len(msg.Edits) > 0 {
		if synced {
			if err := saveCardFrom(ctx, tx, run, trees{}, prevEdits, msg.Edits); err != nil {
				return store.Node[Message]{}, err
			}
		} else if entries, err := store.RunEntries[Message](ctx, tx, run.ID); err != nil {
			return store.Node[Message]{}, err
		} else if cardErr := saveCardFrom(ctx, tx, run, trees{}, collectEdits(entries)); cardErr != nil {
			return store.Node[Message]{}, cardErr
		}
	}
	if err := store.MoveHead(ctx, tx, run.Chat, node.ID); err != nil {
		return store.Node[Message]{}, err
	}
	return node, nil
}

func (c *Chats) requireClaimed(ctx context.Context, from store.Reader, run id.Run, engine api.Engine) (store.Run, *working, error) {
	saved, err := requireRun(ctx, from, run)
	if err != nil {
		return store.Run{}, nil, err
	}
	work, err := c.requireClaim(saved, engine)
	return saved, work, err
}

func (c *Chats) requireClaim(run store.Run, engine api.Engine) (*working, error) {
	if run.Status == store.RunQueued {
		return nil, apiErrf(api.CodeConflict, "run %s hasn't been claimed yet", run.ID)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	work := c.working[run.ID]
	if run.Status != store.RunRunning || work == nil {
		return nil, ended(run.ID, string(run.Status))
	}
	if work.connection != engine.Connection {
		return nil, apiErrf(api.CodeDenied, "run %s is held by another connection's runs.claim; only that connection can write to it", run.ID)
	}
	if work.ending {
		return nil, ended(run.ID, "ending")
	}
	return work, nil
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

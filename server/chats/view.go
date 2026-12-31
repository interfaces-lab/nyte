package chats

import (
	"context"
	"maps"
	"reflect"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type readChatParams struct {
	api.Object
	Chat      id.Chat `json:"chat"`
	FullInbox bool    `json:"full_inbox,omitzero"`
	Brief     bool    `json:"brief,omitzero" jsonschema:"read each turn's steps as work.list does with brief, and only those a chat draws of an ended turn before its latest: its delegates, canvases, questions and compactions, with a thinking step without text where others were left out, and the answer's step without its text; work.list has them all, and live as work.watch does with brief"`
}

type watchChatParams struct {
	api.Object
	Chat  id.Chat        `json:"chat"`
	Brief bool           `json:"brief,omitzero" jsonschema:"read each turn's steps as work.list does with brief, and only those a chat draws of an ended turn before its latest: its delegates, canvases, questions and compactions, with a thinking step without text where others were left out, and the answer's step without its text; work.list has them all, and live as work.watch does with brief"`
	After store.Sequence `json:"after,omitzero" jsonschema:"the chat sequence the caller already holds; when the chat hasn't moved and has no run going, the watch waits without resending the opening snapshot"`
}

type Change struct {
	ReadThrough store.Sequence `json:"read_through"`
	Sequence    store.Sequence `json:"sequence,omitzero"`
	api.Object
	Chat       ChatHeader   `json:"chat"`
	Head       *id.Entry    `json:"head,omitzero"`
	Turns      []Turn       `json:"turns"`
	Runs       []RunView    `json:"runs"`
	Earlier    *id.Entry    `json:"earlier,omitzero"`
	Inbox      []store.Item `json:"inbox"`
	Waiting    int          `json:"waiting,omitzero"`
	WaitingIDs []id.Entry   `json:"waiting_ids,omitzero"`
	Live       *Live        `json:"live,omitzero"`
	Withdrawn  []Withdrawn  `json:"withdrawn,omitzero" jsonschema:"the messages a stop took back that no client has in a draft yet, oldest first: put them in the chat's draft, and call inbox.release once it is kept. While the client that asked for the stop with keep is connected they are left to it"`
}

type ChatHeader struct {
	ID       id.Chat        `json:"id"`
	Title    string         `json:"title"`
	Folder   string         `json:"folder,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
	Held     bool           `json:"held"`
	Archived bool           `json:"archived,omitzero"`
	Parent   *store.Parent  `json:"parent,omitzero"`
	Context  int64          `json:"context,omitzero"`
	Tools    []ToolKind     `json:"tools,omitzero" jsonschema:"the tool kinds the chat's runs may use, absent when they may use every kind"`
}

// view is a chat as its watchers see it, shared by every watch that asks for
// the same detail. What the chat saved comes from the store: a chat that only
// went on is read from where the view left it, any other change reads the page
// again. What its run hasn't saved comes from working. Watchers compare one
// Change with the next, so a view replaces what a Change points to and never
// writes to it.
type view struct {
	chats     *Chats
	chat      id.Chat
	detail    stepDetail
	fullInbox bool
	// starts has the turn each watch began at. told has the entries added, and
	// joined says a watch came, since the view was last looked at. Chats.mu
	// guards them.
	starts map[*id.Entry]struct{}
	told   []addedEntry
	joined bool

	mu    sync.Mutex
	woken int
	viewed
}

type viewed struct {
	change Change
	pages  []turnPage
	going  *store.Run
	latest latestTurn
	// quiet is how many entries came after the one the context is from.
	quiet int
	// stale says the latest steps may have changed without the chat moving.
	stale bool
}

// latestTurn is where the chat goes on.
type latestTurn struct {
	run   id.Run
	ends  map[id.Run]int
	steps stepPage
}

type viewKey struct {
	chat   id.Chat
	detail stepDetail
}

func (c *Chats) viewOf(chat id.Chat, detail stepDetail) (v *view, start *id.Entry, leave func()) {
	key := viewKey{chat: chat, detail: detail}
	c.mu.Lock()
	defer c.mu.Unlock()
	if v = c.views[key]; v == nil {
		v = &view{chats: c, chat: chat, detail: key.detail, starts: map[*id.Entry]struct{}{}}
		c.views[key] = v
	}
	start = new(id.Entry)
	v.starts[start], v.joined = struct{}{}, true
	return v, start, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		if delete(v.starts, start); len(v.starts) == 0 {
			delete(c.views, key)
		}
	}
}

// addedEntry is an entry an agent added to a chat, which was at since until
// then.
type addedEntry struct {
	since, sequence store.Sequence
	node            store.Node[Message]
	usage           *store.Usage
}

// tellViews spares the chat's views reading an entry back. The caller holds
// Chats.mu. A result with edits changes its run's card too, so views read it.
func (c *Chats) tellViews(chat id.Chat, added addedEntry) {
	for _, detail := range [...]stepDetail{stepFull, stepBrief} {
		if v := c.views[viewKey{chat, detail}]; v != nil && len(added.node.Body.Edits) == 0 {
			if len(v.told) == toldEntries {
				v.told = nil
			}
			v.told = append(v.told, added)
		}
	}
}

func (c *Chats) read(ctx context.Context, _ api.Owner, p readChatParams) (Change, error) {
	v := view{chats: c, chat: p.Chat, detail: detailOf(p.Brief), fullInbox: p.FullInbox}
	err := v.refresh(ctx)
	return v.change, err
}

func (c *Chats) watch(ctx context.Context, _ api.Owner, p watchChatParams, snap *api.Snapshotter[Change]) (api.None, error) {
	leaveChat := c.viewing(p.Chat)
	defer leaveChat()
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	for p.After > 0 {
		if seq, ok := c.store.ChatSequence(p.Chat); !ok || seq != p.After || len(c.unclaimed(p.Chat)) > 0 {
			break
		}
		if _, live, err := store.LiveRun(ctx, c.store, p.Chat); err != nil {
			return api.None{}, err
		} else if live {
			break
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}

	v, start, leave := c.viewOf(p.Chat, detailOf(p.Brief))
	defer leave()
	for {
		change, err := v.from(ctx, start)
		if err != nil {
			return api.None{}, err
		}
		if err := snap.Send(change); err != nil {
			return api.None{}, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

type viewers struct {
	count int
	gone  chan struct{}
}

func (c *Chats) viewing(chat id.Chat) func() {
	c.mu.Lock()
	defer c.mu.Unlock()
	v := c.viewers[chat]
	if v == nil {
		v = &viewers{gone: make(chan struct{})}
		c.viewers[chat] = v
	}
	v.count++
	return func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		v.count--
		if v.count == 0 {
			delete(c.viewers, chat)
			close(v.gone)
		}
	}
}

func (c *Chats) unwatched(ctx context.Context, _ api.Engine, p chatParams) (api.None, error) {
	c.mu.Lock()
	v := c.viewers[p.Chat]
	c.mu.Unlock()
	if v != nil {
		select {
		case <-v.gone:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
	return api.None{}, nil
}

// from is the chat from the turn a watch began at, or from the start of a new
// page once that turn has left the view.
func (v *view) from(ctx context.Context, start *id.Entry) (Change, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.refresh(ctx); err != nil {
		return Change{}, err
	}
	change := v.change
	at := slices.IndexFunc(change.Turns, func(turn Turn) bool { return turn.ID == *start })
	if at < 0 {
		at = pageStart(v.pages)
	}
	if len(change.Turns) > 0 {
		v.chats.mu.Lock()
		*start = change.Turns[at].ID
		v.chats.mu.Unlock()
	}
	if at > 0 {
		change.Turns, change.Earlier = change.Turns[at:], &change.Turns[at].ID
		change.Runs = v.runsFrom(at)
	}
	return change, nil
}

// runsFrom are the runs of the turns from at on, and the one going.
func (v *viewed) runsFrom(at int) []RunView {
	return slices.DeleteFunc(slices.Clone(v.change.Runs), func(run RunView) bool {
		return (v.going == nil || run.ID != v.going.ID) &&
			!slices.ContainsFunc(v.pages[at:], func(page turnPage) bool { return slices.Contains(page.runs, run.ID) })
	})
}

func (v *view) whole(ctx context.Context) (Change, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	err := v.refresh(ctx)
	return v.change, err
}

// refresh brings the view up to date, unless it is: every watch of the chat
// asks after each change, and one of them does the work.
func (v *view) refresh(ctx context.Context) error {
	c := v.chats
	woken := c.store.Woken(v.chat)
	c.mu.Lock()
	told, joined := v.told, v.joined
	v.told, v.joined = nil, false
	starts := make([]id.Entry, 0, len(v.starts))
	for start := range v.starts {
		starts = append(starts, *start)
	}
	c.mu.Unlock()

	seq, known := c.store.ChatSequence(v.chat)
	still := known && seq == v.change.Sequence
	if still && woken == v.woken && !joined {
		return nil
	}
	if !still && (!known || !v.hear(told, seq)) {
		if err := v.reread(ctx, starts); err != nil {
			return err
		}
	}
	if err := v.overlay(ctx); err != nil {
		return err
	}
	v.woken = woken
	return nil
}

func (v *view) reread(ctx context.Context, starts []id.Entry) error {
	return v.chats.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, v.chat)
		if err != nil {
			return err
		}
		inbox, err := store.Inbox(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		next, on, err := v.goOn(ctx, from, chat)
		if err == nil && !on {
			next, err = v.load(ctx, from, chat, starts)
		}
		if err != nil {
			return err
		}
		next.change.fillInbox(inbox, v.fullInbox)
		next.change.Sequence, next.change.ReadThrough, next.change.Head = chat.Version(), chat.ReadThrough, chat.Head
		v.viewed = next
		return nil
	})
}

// hear takes the view to seq by the steps it was told of, when they are all
// that happened since.
func (v *view) hear(told []addedEntry, seq store.Sequence) bool {
	at := v.change.Sequence
	var usage *store.Usage
	nodes := make([]*store.Node[Message], len(told))
	for i := range told {
		if told[i].since != at {
			return false
		}
		at, nodes[i] = told[i].sequence, &told[i].node
		usage = told[i].usage
	}
	if at != seq || v.going == nil {
		return false
	}
	next, on := v.grow(nodes)
	if !on {
		return false
	}
	next.change.Sequence = seq
	next.change.Runs = slices.Clone(next.change.Runs)
	next.change.Runs[next.goingAt()].Usage = usage
	v.viewed = next
	return true
}

func (v *viewed) goingAt() int {
	return slices.IndexFunc(v.change.Runs, func(run RunView) bool { return run.ID == v.going.ID })
}

// grow adds entries to the end of the chat's latest turn. It says no when they
// don't belong there, or when the turns outgrow the most a view holds.
func (v *view) grow(nodes []*store.Node[Message]) (next viewed, on bool) {
	next = v.viewed
	head, last := *v.change.Head, len(v.pages)-1
	turn, page, tokens := v.change.Turns[last], v.pages[last], v.change.Chat.Context
	next.latest.ends = maps.Clone(v.latest.ends)
	for _, node := range nodes {
		if node.Parent == nil || *node.Parent != head {
			continue
		}
		if node.Body.Role == RoleUser || node.Body.Role == RoleCompaction && node.Run != next.latest.run {
			return next, false
		}
		head = node.ID
		next.quiet++
		if used, says := node.Body.tokens(); says {
			tokens, next.quiet = used, 0
		} else if next.quiet >= contextLook {
			tokens = 0
		}
		turn.goOn(node)
		if !slices.Contains(page.runs, node.Run) {
			page.runs = append(slices.Clip(page.runs), node.Run)
		}
		next.latest.run, next.latest.ends[node.Run] = node.Run, node.Number
		next.latest.steps.add(v.chats, node, v.detail)
	}
	page.size = turnJSONSize(&turn)
	next.pages = append(slices.Clip(v.pages[:last]), page)
	next.change.Turns = append(slices.Clip(v.change.Turns[:last]), turn)
	next.change.Head, next.change.Chat.Context = &head, tokens
	next.stale = true
	size := 0
	for _, page := range next.pages {
		size += page.size
	}
	return next, last == 0 || size <= 2*turnBytes
}

// goOn reads what the chat gained at the end of its latest turn. It says no
// when the chat did anything else.
func (v *view) goOn(ctx context.Context, from store.Reader, chat store.Chat) (next viewed, on bool, err error) {
	if v.change.Head == nil || chat.Head == nil {
		return next, false, nil
	}
	added, err := readEntriesAfter(ctx, from, chat.ID, v.change.Sequence, v.detail)
	if err != nil {
		return next, false, err
	}
	nodes := make([]*store.Node[Message], len(added))
	for i := range added {
		nodes[i] = &added[i]
	}
	if next, on = v.grow(nodes); !on || *next.change.Head != *chat.Head {
		return next, false, nil
	}
	next.change.Chat = header(chat, next.change.Chat.Context)
	if next.going, err = liveRun(ctx, from, chat.ID); err != nil {
		return next, false, err
	}
	changed, err := store.RunsAfter(ctx, from, chat.ID, v.change.Sequence)
	if err != nil {
		return next, false, err
	}
	updated, err := views(ctx, from, changed, next.latest.ends)
	if err != nil {
		return next, false, err
	}
	next.change.Runs = slices.Clone(v.change.Runs)
	for _, run := range updated {
		_, onLatest := next.latest.ends[run.ID]
		at := slices.IndexFunc(next.change.Runs, func(shown RunView) bool { return shown.ID == run.ID })
		switch {
		case at < 0 && (onLatest || next.going != nil && next.going.ID == run.ID):
			next.change.Runs = append(next.change.Runs, run)
		case at < 0:
		case next.change.Runs[at].Partial && !onLatest:
			next.change.Runs[at] = RunView{ID: run.ID, CreatedAt: run.CreatedAt, Partial: true}
		default:
			next.change.Runs[at] = run
		}
	}
	next.change.Runs = next.runsFrom(0)
	return next, true, nil
}

// load reads the chat's latest page, from the earliest turn a watch began at
// that a view still holds.
func (v *view) load(ctx context.Context, from store.Reader, chat store.Chat, starts []id.Entry) (next viewed, err error) {
	next.change = Change{Chat: header(chat, 0), Turns: []Turn{}, Runs: []RunView{}}
	next.stale = true
	if chat.Head == nil {
		return next, nil
	}
	if next.going, err = liveRun(ctx, from, chat.ID); err != nil {
		return next, err
	}
	turns := pageTurns
	if len(starts) > 0 {
		turns = 2 * pageTurns
	}
	path, truncated, err := store.OutlineTail(ctx, from, chat.ID, *chat.Head, turns)
	if err != nil {
		return next, err
	}
	bodies := bodiesOf(ctx, from, chat.ID, v.detail)
	paged, err := v.chats.page(ctx, from, chat.ID, pathRange{path: path, end: len(path), truncated: truncated, keep: starts, detail: v.detail}, bodies)
	if err != nil {
		return next, err
	}
	next.change.Turns, next.change.Earlier, next.pages = paged.turns, paged.earlier, paged.pages
	if next.latest.steps, err = v.chats.latestSteps(bodies, paged.latest, v.detail); err != nil {
		return next, err
	}
	next.latest.run, next.latest.ends = path[len(path)-1].Run, map[id.Run]int{}
	for _, entry := range paged.latest {
		next.latest.ends[entry.Run] = entry.Number
	}
	named := paged.named()
	if next.going != nil {
		named = append(named, next.going.ID)
	}
	if next.change.Runs, err = runsOn(ctx, from, path, named); err != nil {
		return next, err
	}
	next.change.Chat.Context, next.quiet, err = contextOf(ctx, from, *chat.Head, bodies.held)
	return next, err
}

func liveRun(ctx context.Context, from store.Reader, chat id.Chat) (*store.Run, error) {
	run, live, err := store.LiveRun(ctx, from, chat)
	if err != nil || !live {
		return nil, err
	}
	return &run, nil
}

// contextOf looks for the latest entry that says how full the model's context
// is, and says how many came after it.
func contextOf(ctx context.Context, from store.Reader, head id.Entry, held map[id.Entry]*store.Node[Message]) (tokens int64, quiet int, err error) {
	at := &head
	for ; at != nil && quiet < contextLook; quiet++ {
		node := held[*at]
		if node == nil {
			looked, found, err := store.Lookup[Message](ctx, from, *at)
			if err != nil || !found {
				return 0, 0, err
			}
			node = &looked
		}
		if used, says := node.Body.tokens(); says {
			return used, quiet, nil
		}
		at = node.Parent
	}
	return 0, quiet, nil
}

// tokens is how full the model's context is after m, when m says.
func (m *Message) tokens() (used int64, says bool) {
	switch {
	case m.Role == RoleCompaction:
		return 0, true
	case m.Role == RoleAssistant && m.Usage != nil:
		return m.Usage.Input + m.Usage.CacheRead + m.Usage.CacheWrite + m.Usage.Output, true
	}
	return 0, false
}

func (t *Turn) goOn(node *store.Node[Message]) {
	t.Run, t.Answer = node.Run, nil
	switch node.Body.Role {
	case RoleAssistant:
		t.Work.Steps++
		if call, calls := lastCall(node.Body); calls {
			t.Work.Last = label(call.Name, "", call.Input)
			return
		}
		t.Work.Last = ""
		t.Answer = answerFrom(node)
	case RoleTool:
		t.Work.Calls++
		if node.Body.Outcome != "" && node.Body.Outcome != OutcomeOK {
			t.Work.Failed++
		}
	}
}

func answerFrom(node *store.Node[Message]) *Reply {
	text, whole := clip(spoken(node.Body), answerLimit)
	return &Reply{ID: node.ID, CreatedAt: node.At, Sequence: node.Sequence, Text: text, Clipped: whole}
}

func (change *Change) fillInbox(inbox []store.Item, full bool) {
	change.Waiting, change.WaitingIDs = len(inbox), nil
	change.Inbox = slices.Clone(inbox[:min(len(inbox), inboxItems)])
	for i := range change.Inbox {
		if item := &change.Inbox[i]; !full {
			item.Text, item.Clipped = clip(item.Text, inboxLimit)
		}
	}
	for _, item := range inbox {
		change.WaitingIDs = append(change.WaitingIDs, item.ID)
	}
}

func header(chat store.Chat, tokens int64) ChatHeader {
	title, _ := clip(chat.Title, titleSize)
	return ChatHeader{
		ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model,
		Thinking: chat.Thinking, Held: chat.Held, Archived: chat.Archived,
		Parent: chat.Parent, Context: tokens, Tools: recast[ToolKind](chat.Tools),
	}
}

// overlay shows what the going run hasn't saved.
func (v *view) overlay(ctx context.Context) error {
	c := v.chats
	var work *working
	v.change.Live, v.change.Withdrawn = nil, c.unclaimed(v.chat)
	if v.going != nil {
		work = c.workOf(v.going.ID)
		waiting, retry, err := c.waitingOf(ctx, v.going.ID, work)
		if err != nil {
			return err
		}
		// A stop that comes late is no longer the owner's, and leaves them held.
		c.mu.Lock()
		steersFree := v.going.Status == store.RunStopping && work != nil && work.byOwner && !work.heldBefore
		c.mu.Unlock()
		at := v.goingAt()
		if run := v.change.Runs[at]; !reflect.DeepEqual(run.Waiting, waiting) || !reflect.DeepEqual(run.Retry, retry) || run.SteersFree != steersFree {
			run.Waiting, run.Retry, run.SteersFree = waiting, retry, steersFree
			v.change.Runs = slices.Clone(v.change.Runs)
			v.change.Runs[at] = run
		}
		v.change.Live = c.snapshotLive(*v.going, v.change.Head, v.detail)
	}

	inside := work != nil && c.runsInside(work)
	if last := len(v.change.Turns) - 1; last >= 0 && (v.stale || inside) && v.latest.steps.show(c, work, v.detail) {
		turn := v.change.Turns[last]
		turn.Steps, turn.Earlier = v.latest.steps.page()
		v.change.Turns = append(slices.Clip(v.change.Turns[:last]), turn)
	}
	v.stale = inside
	return nil
}

func (c *Chats) waitingOf(ctx context.Context, run id.Run, work *working) (*Waiting, *Retry, error) {
	if work == nil {
		return nil, nil, nil
	}
	c.mu.Lock()
	retry := work.retry()
	var child *id.Chat
	if len(work.waits) > 0 {
		child = &work.waits[0].chat
	}
	c.mu.Unlock()

	if c.asking(run) {
		return &Waiting{On: WaitOwner}, retry, nil
	}
	if child == nil {
		return nil, retry, nil
	}
	chat, _, err := store.GetChat(ctx, c.store, *child)
	title, _ := clip(chat.Title, titleSize)
	return &Waiting{On: WaitSubagent, Chat: child, Title: title}, retry, err
}

func runsOn(ctx context.Context, from store.Reader, path []store.Outlined, named []id.Run) ([]RunView, error) {
	ends := make(map[id.Run]int, len(named))
	for _, entry := range path {
		ends[entry.Run] = entry.Number
	}
	runs, err := store.GetRuns(ctx, from, named)
	if err != nil {
		return nil, err
	}
	return views(ctx, from, runs, ends)
}

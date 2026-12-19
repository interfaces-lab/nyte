package chats

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type readChatParams struct {
	api.Object
	Chat      id.Chat `json:"chat"`
	FullInbox bool    `json:"full_inbox,omitzero"`
	Brief     bool    `json:"brief,omitzero" jsonschema:"read each turn's steps as work.list does with brief, and live as work.watch does with brief"`
}

type watchChatParams struct {
	api.Object
	Chat  id.Chat        `json:"chat"`
	Brief bool           `json:"brief,omitzero" jsonschema:"read each turn's steps as work.list does with brief, and live as work.watch does with brief"`
	After store.Sequence `json:"after,omitzero" jsonschema:"the chat sequence the caller already holds; when the chat hasn't moved and has no run going, the watch waits without resending the opening snapshot"`
}

// turnsDelta is what moved between the snapshot a watch sent last and the
// next one, when the next was built from it.
type turnsDelta struct {
	// incremental is set when the next snapshot was built from the last.
	incremental bool
	// liveOnly is set when the chat stood still, so only live and the going
	// run can have moved.
	liveOnly bool
	// turnChanged is set when the latest turn moved: its steps as steps says
	// or, with stepsRebuilt, read again whole.
	turnChanged  bool
	stepsRebuilt bool
	steps        stepDelta
	// changedRuns are the places in Runs of the runs that changed.
	changedRuns []int
}

// built is one snapshot of a chat's turns and what it was built from. A watch
// keeps the last one so the next can build on it instead of reading the
// chat again.
type built struct {
	change   Change
	sequence store.Sequence
	// going is the chat's going run, at goingIdx in change.Runs or -1, and
	// work its state in memory, whose nested calls had moved nestedGen times.
	going     *store.Run
	goingIdx  int
	work      *working
	nestedGen uint64
	// latest is the path's entries from the latest turn's first on, and
	// latestNodes the bodies of those read so far.
	latest      []store.Outlined
	latestNodes map[id.Entry]*store.Node[Message]
	// olderTurnsBytes is what the turns before the latest take as JSON, and
	// stepsBytes what the latest turn's steps take.
	olderTurnsBytes int
	stepsBytes      int
	// contextDepth is how many entries back from the head the response that
	// gave the chat's context sits, or -1 when none within contextLook did.
	contextDepth int
	delta        turnsDelta
}

// inherit makes b a copy of last that b can change without changing last.
// b's turns and runs go back into the arrays b held before, which no other
// state shares, so a watch copies them rather than allocating.
func (b *built) inherit(last *built) {
	turns, runs := b.change.Turns[:0], b.change.Runs[:0]
	turns = append(turns, last.change.Turns...)
	runs = append(runs, last.change.Runs...)
	*b = *last
	b.change.Turns, b.change.Runs = turns, runs
	b.change.Live = nil
	b.delta = turnsDelta{incremental: true}
}

// nestedMoved reports whether the calls inside the going run's tools moved
// since a state was built with its work and gen, for work, the run's state
// now.
func nestedMoved(was *working, gen uint64, work *working) bool {
	return work.gen() != gen || work != was && gen > 0
}

// gen is how many times the calls inside w's tools moved, 0 for no run.
func (w *working) gen() uint64 {
	if w == nil {
		return 0
	}
	return w.nestedGen.Load()
}

// continues is where chain, entries in the order they were written, leads
// from head, and whether each followed the one before.
func continues(head id.Entry, chain []*store.Node[Message]) (id.Entry, bool) {
	for _, node := range chain {
		if node.Parent == nil || *node.Parent != head {
			return head, false
		}
		head = node.ID
	}
	return head, true
}

// Change is a chat and its latest turns, as chats.read and turns.watch send
// it.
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
}

// ChatHeader is what a Change says of its chat.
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

// header is what a Change says of chat, with tokens what its latest response
// took in all.
func header(chat store.Chat, tokens int64) ChatHeader {
	title, _ := clip(chat.Title, titleSize)
	return ChatHeader{
		ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model,
		Thinking: chat.Thinking, Held: chat.Held, Archived: chat.Archived,
		Parent: chat.Parent, Context: tokens, Tools: recast[ToolKind](chat.Tools),
	}
}

func (c *Chats) read(ctx context.Context, _ api.Owner, p readChatParams) (Change, error) {
	var out built
	err := c.turnsSnapshot(ctx, p, id.Entry{}, nil, &out)
	return out.change, err
}

func (c *Chats) watch(ctx context.Context, _ api.Owner, p watchChatParams, snap *api.Snapshotter[Change]) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	for p.After > 0 {
		seq, ok := c.store.ChatSequence(p.Chat)
		if !ok || seq != p.After {
			break
		}
		_, live, err := store.LiveRun(ctx, c.store, p.Chat)
		if err != nil {
			return api.None{}, err
		}
		if live {
			break
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}

	detail := liveFull
	if p.Brief {
		detail = liveBrief
	}
	var states [2]built
	var last *built
	var live liveWire
	for slot := 0; ; slot ^= 1 {
		var keep id.Entry
		if last != nil && len(last.change.Turns) > 0 {
			keep = last.change.Turns[0].ID
		}
		next := &states[slot]
		if err := c.turnsSnapshot(ctx, readChatParams{Chat: p.Chat, Brief: p.Brief}, keep, last, next); err != nil {
			return api.None{}, err
		}
		if next.delta.incremental && snap.TakesPatch() {
			patch, err := c.patchTurns(&live, last, next, detail)
			if err != nil {
				return api.None{}, err
			}
			if patch != nil {
				if err := snap.SendPatch(patch); err != nil {
					return api.None{}, err
				}
			}
		} else {
			if next.delta.incremental && next.going != nil {
				next.change.Live = c.snapshotLive(*next.going, next.change.Head, detail)
			}
			if err := snap.Send(next.change); err != nil {
				return api.None{}, err
			}
			live.reset(next.change.Live, nil)
		}

		// The bodies of the latest turn spare a going run's next steps a
		// read; a watch that waits on an idle chat lets go of them.
		if next.going == nil {
			next.latestNodes, states[slot^1].latestNodes = nil, nil
		}
		last = next
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// patchTurns is the patch from last, the snapshot the client holds, to next,
// built from it.
func (c *Chats) patchTurns(live *liveWire, last, next *built, detail liveDetail) (jsontext.Value, error) {
	p := newObjPatch()
	was, now := &last.change, &next.change
	added := false
	if !next.delta.liveOnly {
		if was.ReadThrough != now.ReadThrough {
			p.replace("read_through", p.marshal(now.ReadThrough))
		}
		if was.Sequence != now.Sequence {
			p.replace("sequence", p.marshal(now.Sequence))
		}
		p.diff("chat", p.marshal(&was.Chat), p.marshal(&now.Chat))
		if *was.Head != *now.Head {
			p.replace("head", p.marshal(now.Head))
		}
		if next.delta.turnChanged {
			at := len(now.Turns) - 1
			p.turn(len(now.Turns), &was.Turns[at], &now.Turns[at], next.delta)
		}
		if was.Waiting > 0 || now.Waiting > 0 {
			p.diff("inbox", p.marshal(was.Inbox), p.marshal(now.Inbox))
			added = p.diff("waiting", p.omitted(was.Waiting, was.Waiting == 0), p.omitted(now.Waiting, now.Waiting == 0)) || added
			added = p.diff("waiting_ids", p.omitted(was.WaitingIDs, len(was.WaitingIDs) == 0), p.omitted(now.WaitingIDs, len(now.WaitingIDs) == 0)) || added
		}
	}

	var mods []indexedPatch
	slices.Sort(next.delta.changedRuns)
	for _, at := range next.delta.changedRuns {
		if at >= len(was.Runs) {
			continue
		}
		before, after := p.marshal(&was.Runs[at]), p.marshal(&now.Runs[at])
		if !bytes.Equal(before, after) {
			mods = append(mods, indexedPatch{at, api.DiffJSON(before, after)})
		}
	}
	var tail []jsontext.Value
	for i := len(was.Runs); i < len(now.Runs); i++ {
		tail = append(tail, p.marshal(&now.Runs[i]))
	}
	if len(mods) > 0 || len(tail) > 0 {
		p.array("runs", len(was.Runs), mods, tail)
	}

	if err := c.patchLive(&p, live, next.going, now.Head, detail); err != nil {
		return nil, err
	}
	var order []string
	if added {
		order = changeOrder(now, live.valid)
	}
	return p.finish(order)
}

// changeOrder lists the keys c marshals with, in order, for a patch that adds
// a key the client must place.
func changeOrder(c *Change, hasLive bool) []string {
	order := make([]string, 0, 11)
	order = append(order, "read_through")
	if c.Sequence != 0 {
		order = append(order, "sequence")
	}
	order = append(order, "chat")
	if c.Head != nil {
		order = append(order, "head")
	}
	order = append(order, "turns", "runs")
	if c.Earlier != nil {
		order = append(order, "earlier")
	}
	order = append(order, "inbox")
	if c.Waiting != 0 {
		order = append(order, "waiting")
	}
	if len(c.WaitingIDs) > 0 {
		order = append(order, "waiting_ids")
	}
	if hasLive {
		order = append(order, "live")
	}
	return order
}

// turnsSnapshot builds the next snapshot of p's chat into dst. keep is the
// turn a watch began at, zero for none. Given last, the snapshot sent before,
// it builds on last where it can: when only live work moved, when the going
// run appended entries it holds in memory, or when the path only grew on its
// latest turn. Otherwise it reads the chat again.
func (c *Chats) turnsSnapshot(ctx context.Context, p readChatParams, keep id.Entry, last, dst *built) error {
	detail := stepFull
	lDetail := liveFull
	if p.Brief {
		detail = stepBrief
		lDetail = liveBrief
	}
	inLimit := inboxLimit
	if p.FullInbox {
		inLimit = 0
	}

	if last != nil {
		var work *working
		if last.going != nil {
			work = c.workOf(last.going.ID)
		}
		moved := nestedMoved(last.work, last.nestedGen, work)
		seq, _ := c.store.ChatSequence(p.Chat)
		if seq == last.sequence && !moved {
			dst.inherit(last)
			dst.work = work
			dst.delta.liveOnly = true
			return c.updateGoingRun(ctx, dst)
		}
		// Entries the going run appended are in memory, with the usage they
		// added, while nothing else moved the chat.
		if seq > last.sequence && work != nil && work == last.work && !moved && last.goingIdx >= 0 && !last.change.Runs[last.goingIdx].Partial {
			var buf [committedCap]*store.Node[Message]
			if chain, usage, hit := c.committedSince(work, last.sequence, seq, buf[:0]); hit {
				dst.inherit(last)
				if c.extend(dst, chain, false, detail) && !dst.delta.stepsRebuilt {
					dst.sequence, dst.change.Sequence = seq, seq
					if usage != nil {
						dst.change.Runs[dst.goingIdx].Usage = usage
						dst.delta.changedRuns = append(dst.delta.changedRuns, dst.goingIdx)
					}
					return c.updateGoingRun(ctx, dst)
				}
			}
		}
	}

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}

		if last != nil && chat.Head != nil {
			if ok, err := c.advance(ctx, from, chat, last, dst, detail, inLimit); err != nil || ok {
				return err
			}
		}

		ver := chat.Version()
		*dst = built{sequence: ver, goingIdx: -1, contextDepth: -1}
		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		if live {
			dst.going, dst.work = &run, c.workOf(run.ID)
			dst.nestedGen = dst.work.gen()
		}
		change := &dst.change

		*change = Change{
			ReadThrough: chat.ReadThrough,
			Sequence:    ver,
			Chat:        header(chat, 0),
			Head:        chat.Head,
			Turns:       []Turn{},
			Runs:        []RunView{},
		}

		if chat.Head != nil {
			maxTurns := pageTurns
			if keep != (id.Entry{}) {
				maxTurns = 2 * pageTurns
			}
			path, truncated, err := store.OutlineTail(ctx, from, chat.ID, *chat.Head, maxTurns)
			if err != nil {
				return err
			}
			paged, err := page(ctx, from, chat.ID, pathRange{
				path:      path,
				end:       len(path),
				truncated: truncated,
				keep:      keep,
				detail:    detail,
			})
			if err != nil {
				return err
			}
			change.Turns, change.Earlier = paged.turns, paged.earlier
			held := paged.held
			dst.olderTurnsBytes = paged.olderTurnsBytes

			named := paged.named
			if dst.going != nil {
				named = append(named, dst.going.ID)
			}
			if change.Runs, err = runsOn(ctx, from, path, named); err != nil {
				return err
			}
			if dst.stepsBytes, err = c.stepTurns(ctx, from, chat.ID, path, change.Turns, held, dst.work, detail); err != nil {
				return err
			}
			if len(path) > 0 {
				start := len(path) - 1
				for start > 0 && !opensTurn(path, start) {
					start--
				}
				dst.latest = path[start:]
				// Each node is copied out of the batch page read it in, so
				// keeping it doesn't keep the batch.
				dst.latestNodes = make(map[id.Entry]*store.Node[Message], len(dst.latest))
				for _, entry := range dst.latest {
					if node, ok := held[entry.ID]; ok {
						kept := *node
						dst.latestNodes[entry.ID] = &kept
					}
				}
			}

			left := contextLook
			for i := len(path) - 1; i >= 0 && left > 0; i-- {
				entry := path[i]
				left--
				switch Role(entry.Role) {
				case RoleCompaction:
					left = 0
				case RoleAssistant:
					node, ok := held[entry.ID]
					if !ok {
						looked, found, err := store.Lookup[Message](ctx, from, entry.ID)
						if err != nil {
							return err
						}
						if !found {
							left = 0
							continue
						}
						node = &looked
					}
					if node.Body.Usage != nil {
						u := node.Body.Usage
						change.Chat.Context = u.Input + u.CacheRead + u.CacheWrite + u.Output
						dst.contextDepth = len(path) - 1 - i
						left = 0
					}
				}
			}
			if left > 0 && len(path) > 0 && path[0].Parent != nil {
				for at := path[0].Parent; at != nil && left > 0; left-- {
					node, found, err := store.Lookup[Message](ctx, from, *at)
					if err != nil {
						return err
					}
					if !found || node.Body.Role == RoleCompaction {
						break
					}
					if node.Body.Role == RoleAssistant && node.Body.Usage != nil {
						u := node.Body.Usage
						change.Chat.Context = u.Input + u.CacheRead + u.CacheWrite + u.Output
						dst.contextDepth = contextLook - left
						break
					}
					at = node.Parent
				}
			}
		}

		inbox, err := store.Inbox(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		fillInbox(change, inbox, inLimit)
		return nil
	})
	if err != nil {
		return err
	}
	dst.goingIdx = -1
	if dst.going != nil {
		dst.goingIdx = slices.IndexFunc(dst.change.Runs, func(run RunView) bool { return run.ID == dst.going.ID })
		if !dst.delta.incremental {
			dst.change.Live = c.snapshotLive(*dst.going, dst.change.Head, lDetail)
		}
	}
	if err := c.updateGoingRun(ctx, dst); err != nil {
		return err
	}
	// The run that went before waits on nothing now.
	if dst.delta.incremental && last.goingIdx >= 0 && last.goingIdx != dst.goingIdx {
		if was := &dst.change.Runs[last.goingIdx]; was.Waiting != nil || was.Retry != nil {
			was.Waiting, was.Retry = nil, nil
			dst.delta.changedRuns = addUniqueInt(dst.delta.changedRuns, last.goingIdx)
		}
	}
	return nil
}

// applyChainToTurn counts chain, entries that followed on the latest turn,
// into its work and answer, as page would have.
func applyChainToTurn(latestTurn *Turn, chain []*store.Node[Message]) {
	for _, node := range chain {
		latestTurn.Run = node.Run
		switch node.Body.Role {
		case RoleAssistant:
			latestTurn.Work.Steps++
			latestTurn.Answer = nil
			if call, hasCall := lastCall(node.Body); hasCall {
				latestTurn.Work.Last = label(call.Name, "", call.Input)
			} else {
				latestTurn.Work.Last = ""
				text, whole := clip(spoken(node.Body), answerLimit)
				latestTurn.Answer = &Reply{ID: node.ID, CreatedAt: node.At, Sequence: node.Sequence, Text: text, Clipped: whole}
			}
		case RoleTool:
			latestTurn.Work.Calls++
			latestTurn.Answer = nil
			if node.Body.Outcome != "" && node.Body.Outcome != OutcomeOK {
				latestTurn.Work.Failed++
			}
		case RoleCompaction:
			latestTurn.Work.Compacted = true
			latestTurn.Answer = nil
		}
	}
}

// advanceContext returns the chat's context tokens and contextDepth once chain
// follows the head: the tokens of chain's latest response, none after a
// compaction, or else what they were, deeper by chain's length.
func advanceContext(ctxTokens int64, ctxDepth int, chain []*store.Node[Message]) (int64, int) {
	if len(chain) == 0 {
		return ctxTokens, ctxDepth
	}
	for i, node := range slices.Backward(chain) {
		if node.Body.Role == RoleCompaction {
			return 0, -1
		}
		if node.Body.Role == RoleAssistant && node.Body.Usage != nil {
			u := node.Body.Usage
			return u.Input + u.CacheRead + u.CacheWrite + u.Output, len(chain) - 1 - i
		}
	}
	if ctxDepth >= 0 {
		ctxDepth += len(chain)
		if ctxDepth >= contextLook {
			return 0, -1
		}
	}
	return ctxTokens, ctxDepth
}

// extend moves dst, a copy of the state it was built from, past chain, the
// entries that followed its head on its latest turn. It reports false when
// chain opens a turn or the turn outgrows the page, and sets stepsRebuilt
// when the turn's steps have to be read again: when they moved, which
// nested says, or grew past what appending them can keep.
func (c *Chats) extend(dst *built, chain []*store.Node[Message], nested bool, detail stepDetail) bool {
	if dst.change.Head == nil || len(dst.change.Turns) == 0 || len(dst.latest) == 0 {
		return false
	}
	head, ok := continues(*dst.change.Head, chain)
	if !ok || within(dst.latest[len(dst.latest)-1], chain) < len(chain) {
		return false
	}
	if len(chain) == 0 && !nested {
		return true
	}
	turn := &dst.change.Turns[len(dst.change.Turns)-1]
	applyChainToTurn(turn, chain)
	if len(dst.change.Turns) > 1 && dst.olderTurnsBytes+turnJSONSize(turn) > 2*turnBytes {
		return false
	}
	if dst.latestNodes == nil {
		dst.latestNodes = make(map[id.Entry]*store.Node[Message], len(chain))
	}
	for _, node := range chain {
		dst.latest = append(dst.latest, store.Outlined{ID: node.ID, Parent: node.Parent, Run: node.Run, Number: node.Number, Role: string(node.Body.Role)})
		dst.latestNodes[node.ID] = node
	}
	dst.change.Head = &head
	dst.change.Chat.Context, dst.contextDepth = advanceContext(dst.change.Chat.Context, dst.contextDepth, chain)
	dst.delta.turnChanged = true
	if !nested {
		if steps, earlier, used, delta, ok := c.appendSteps(turn.Steps, turn.Earlier, dst.stepsBytes, chain, dst.work, detail); ok {
			turn.Steps, turn.Earlier, dst.stepsBytes, dst.delta.steps = steps, earlier, used, delta
			return true
		}
	}
	dst.delta.stepsRebuilt = true
	return true
}

// advance builds dst from last and what the store holds past it, and reports
// whether it could: not when the chat's path moved other than on from last's
// latest turn.
func (c *Chats) advance(ctx context.Context, from *store.Snapshot, chat store.Chat, last, dst *built, detail stepDetail, inLimit int) (bool, error) {
	if last.change.Head == nil {
		return false, nil
	}
	added, err := readEntriesAfter(ctx, from, chat.ID, last.sequence, detail)
	if err != nil {
		return false, err
	}
	chain, ok := chainAfter(*last.change.Head, *chat.Head, added)
	if !ok {
		return false, nil
	}
	run, live, err := store.LiveRun(ctx, from, chat.ID)
	if err != nil {
		return false, err
	}
	dst.inherit(last)
	dst.going, dst.work, dst.nestedGen = nil, nil, 0
	if live {
		dst.going, dst.work = &run, c.workOf(run.ID)
		dst.nestedGen = dst.work.gen()
	}
	if !c.extend(dst, chain, nestedMoved(last.work, last.nestedGen, dst.work), detail) {
		return false, nil
	}
	if dst.delta.stepsRebuilt {
		cache := &bodyCache{held: dst.latestNodes, load: storeBodies(ctx, from, chat.ID, detail)}
		turn := &dst.change.Turns[len(dst.change.Turns)-1]
		if turn.Steps, turn.Earlier, dst.stepsBytes, err = c.turnSteps(cache, dst.latest, dst.work, "", detail); err != nil {
			return false, err
		}
		dst.latestNodes = cache.held
	}

	dst.sequence = chat.Version()
	dst.change.Chat = header(chat, dst.change.Chat.Context)
	dst.change.ReadThrough, dst.change.Sequence, dst.change.Head = chat.ReadThrough, dst.sequence, chat.Head

	changed, err := store.RunsAfter(ctx, from, chat.ID, last.sequence)
	if err != nil {
		return false, err
	}
	if live && !slices.ContainsFunc(changed, func(r store.Run) bool { return r.ID == run.ID }) &&
		!slices.ContainsFunc(dst.change.Runs, func(r RunView) bool { return r.ID == run.ID }) {
		changed = append(changed, run)
	}
	if len(changed) > 0 {
		ends := make(map[id.Run]int, len(changed))
		for _, entry := range dst.latest {
			ends[entry.Run] = entry.Number
		}
		updated, err := views(ctx, from, changed, ends)
		if err != nil {
			return false, err
		}
		for _, view := range updated {
			_, onLatest := ends[view.ID]
			at := slices.IndexFunc(dst.change.Runs, func(r RunView) bool { return r.ID == view.ID })
			switch {
			case at >= 0:
				if dst.change.Runs[at].Partial && !onLatest {
					view = RunView{ID: view.ID, CreatedAt: view.CreatedAt, Partial: true}
				}
				dst.change.Runs[at] = view
				dst.delta.changedRuns = addUniqueInt(dst.delta.changedRuns, at)
			case onLatest || live && view.ID == run.ID:
				dst.change.Runs = append(dst.change.Runs, view)
			}
		}
	}

	inbox, err := store.Inbox(ctx, from, chat.ID)
	if err != nil {
		return false, err
	}
	fillInbox(&dst.change, inbox, inLimit)
	return true, nil
}

// fillInbox sets change's inbox from inbox: its first inboxItems messages, each
// text clipped to limit bytes unless limit is 0, and every message's ID.
func fillInbox(change *Change, inbox []store.Item, limit int) {
	change.Waiting = len(inbox)
	change.Inbox = make([]store.Item, min(len(inbox), inboxItems))
	for i := range change.Inbox {
		change.Inbox[i] = inbox[i]
		if limit > 0 {
			change.Inbox[i].Text, change.Inbox[i].Clipped = clip(change.Inbox[i].Text, limit)
		}
	}
	change.WaitingIDs = nil
	if len(inbox) > 0 {
		change.WaitingIDs = make([]id.Entry, len(inbox))
		for i, item := range inbox {
			change.WaitingIDs[i] = item.ID
		}
	}
}

// chainAfter returns the entries of added that lead from prevHead to newHead,
// each the child of the one before, and false when they don't get there.
func chainAfter(prevHead, newHead id.Entry, added []store.Node[Message]) ([]*store.Node[Message], bool) {
	if len(added) == 0 {
		return nil, prevHead == newHead
	}
	var chain []*store.Node[Message]
	cur := prevHead
	for i := range added {
		node := &added[i]
		if node.Parent != nil && *node.Parent == cur {
			chain = append(chain, node)
			cur = node.ID
		}
	}
	if cur != newHead {
		return nil, false
	}
	return chain, true
}

func sameWaiting(a, b *Waiting) bool {
	if a == nil || b == nil {
		return a == b
	}
	if a.On != b.On || a.Title != b.Title {
		return false
	}
	if a.Chat == nil || b.Chat == nil {
		return a.Chat == b.Chat
	}
	return *a.Chat == *b.Chat
}

func sameRetry(a, b *Retry) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Attempt == b.Attempt && a.Reason == b.Reason && a.Until.Equal(b.Until)
}

// updateGoingRun fills in what b's going run is waiting on and the error it
// is waiting out.
func (c *Chats) updateGoingRun(ctx context.Context, b *built) error {
	if b.goingIdx < 0 {
		return nil
	}
	var retry *Retry
	var child *id.Chat
	if b.work != nil {
		c.mu.Lock()
		retry = b.work.retry()
		if len(b.work.waits) > 0 {
			child = &b.work.waits[0].chat
		}
		c.mu.Unlock()
	}

	var waiting *Waiting
	switch {
	case b.work == nil:
	case c.Asking != nil && c.Asking(b.going.ID):
		waiting = &Waiting{On: WaitOwner}
	case child != nil:
		chat, found, err := store.GetChat(ctx, c.store, *child)
		if err != nil {
			return err
		}
		waiting = &Waiting{On: WaitSubagent, Chat: child}
		if found {
			waiting.Title, _ = clip(chat.Title, titleSize)
		}
	}

	run := &b.change.Runs[b.goingIdx]
	if sameWaiting(run.Waiting, waiting) && sameRetry(run.Retry, retry) {
		return nil
	}
	run.Waiting, run.Retry = waiting, retry
	if b.delta.incremental {
		b.delta.changedRuns = addUniqueInt(b.delta.changedRuns, b.goingIdx)
	}
	return nil
}

// runsOn reads the runs named as views, each marked partial when it goes on
// past where path holds it.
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

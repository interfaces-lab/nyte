package chats

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strconv"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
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

type turnsDelta struct {
	liveOnly     bool
	incremental  bool
	turnChanged  bool
	stepsRebuilt bool
	steps        stepDelta
	prevTurn     Turn
	hasPrevRun   bool
	prevRunIdx   int
	prevRun      RunView
	changedRuns  []int
}

type built struct {
	change          Change
	sequence        store.Sequence
	going           *store.Run
	goingIdx        int
	work            *working
	nestedGen       uint64
	latest          []store.Outlined
	latestNodes     map[id.Entry]*store.Node[Message]
	olderTurnsBytes int
	stepsBytes      int
	contextDepth    int
	delta           turnsDelta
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

func (c *Chats) read(ctx context.Context, _ api.Owner, p readChatParams) (Change, error) {
	var out built
	err := c.turnsSnapshot(ctx, p, id.Entry{}, nil, &out)
	return out.change, err
}

type turnsWire struct {
	live        liveWire
	chatRaw     jsontext.Value
	goingRunID  id.Run
	goingRunRaw jsontext.Value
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
		if seq2, ok2 := c.store.ChatSequence(p.Chat); !ok2 || seq2 != p.After {
			break
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}

	lDetail := liveFull
	if p.Brief {
		lDetail = liveInputs
	}
	var states [2]built
	slot := 0
	var last *built
	var wire turnsWire
	for {
		var keep id.Entry
		if last != nil && len(last.change.Turns) > 0 {
			keep = last.change.Turns[0].ID
		}
		next := &states[slot]
		if err := c.turnsSnapshot(ctx, readChatParams{Chat: p.Chat, Brief: p.Brief}, keep, last, next); err != nil {
			return api.None{}, err
		}

		switch {
		case last == nil:
			if err := snap.Send(next.change); err != nil {
				return api.None{}, err
			}
			wire = turnsWire{}
			wire.live.reset(next.change.Live, nil)
		case next.delta.liveOnly:
			if snap.TakesPatch() {
				patch, err := c.patchTurnsChange(&wire, last, next, lDetail)
				if err != nil {
					return api.None{}, err
				}
				if patch != nil {
					if err := snap.SendPatch(patch, nil); err != nil {
						return api.None{}, err
					}
				}
			} else {
				if next.going != nil {
					next.change.Live = c.snapshotLive(*next.going, next.change.Head, lDetail)
				}
				if !sameLive(last.change.Live, next.change.Live) || len(next.delta.changedRuns) > 0 {
					if err := snap.Send(next.change); err != nil {
						return api.None{}, err
					}
				}
			}
		case next.delta.incremental && snap.TakesPatch():
			patch, err := c.patchTurnsChange(&wire, last, next, lDetail)
			if err != nil {
				return api.None{}, err
			}
			if patch != nil {
				if err := snap.SendPatch(patch, nil); err != nil {
					return api.None{}, err
				}
			}
		default:
			if next.delta.incremental && next.going != nil {
				next.change.Live = c.snapshotLive(*next.going, next.change.Head, lDetail)
			}
			if err := snap.Send(next.change); err != nil {
				return api.None{}, err
			}
			wire = turnsWire{}
			wire.live.reset(next.change.Live, nil)
		}

		last = next
		slot ^= 1
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (c *Chats) patchTurnsChange(wire *turnsWire, last, next *built, lDetail liveDetail) (jsontext.Value, error) {
	p := newObjPatch()
	needOrder := false

	if !next.delta.liveOnly {
		if last.change.ReadThrough != next.change.ReadThrough {
			p.replaceSeq("read_through", next.change.ReadThrough)
		}
		if last.change.Sequence != next.change.Sequence {
			if next.change.Sequence == 0 {
				p.remove("sequence")
			} else {
				p.replaceSeq("sequence", next.change.Sequence)
				if last.change.Sequence == 0 {
					needOrder = true
				}
			}
		}
		if !sameChatHeader(&last.change.Chat, &next.change.Chat) {
			if last.change.Chat.Context > 0 && next.change.Chat.Context > 0 && sameChatHeaderExceptContext(&last.change.Chat, &next.change.Chat) {
				p.key("chat")
				p.buf = append(p.buf, `[1,{"context":[0,`...)
				p.buf = strconv.AppendInt(p.buf, next.change.Chat.Context, 10)
				p.buf = append(p.buf, "]}]"...)
				wire.chatRaw = nil
			} else {
				if wire.chatRaw == nil {
					raw, err := json.Marshal(last.change.Chat)
					if err != nil {
						return nil, err
					}
					wire.chatRaw = raw
				}
				nextChatRaw, err := json.Marshal(next.change.Chat)
				if err != nil {
					return nil, err
				}
				if !bytes.Equal(wire.chatRaw, nextChatRaw) {
					p.set("chat", api.DiffJSON(wire.chatRaw, nextChatRaw))
				}
				wire.chatRaw = nextChatRaw
			}
		}
		if !sameEntryPtr(last.change.Head, next.change.Head) {
			if next.change.Head == nil {
				p.remove("head")
			} else {
				p.replaceString("head", next.change.Head.String())
				if last.change.Head == nil {
					needOrder = true
				}
			}
		}
		if next.delta.turnChanged && len(next.change.Turns) > 0 {
			idx := len(next.change.Turns) - 1
			oldTurn, newTurn := &next.delta.prevTurn, &next.change.Turns[idx]
			var turnPatch jsontext.Value
			if next.delta.stepsRebuilt {
				oldRaw, err := json.Marshal(oldTurn)
				if err != nil {
					return nil, err
				}
				newRaw, err := json.Marshal(newTurn)
				if err != nil {
					return nil, err
				}
				if !bytes.Equal(oldRaw, newRaw) {
					turnPatch = api.DiffJSON(oldRaw, newRaw)
				}
			} else {
				tp := newObjPatch()
				needTurnOrder := false
				if oldTurn.Run != newTurn.Run {
					tp.replaceString("run", newTurn.Run.String())
				}
				if oldTurn.Work != newTurn.Work {
					wp := newObjPatch()
					needWorkOrder := false
					if oldTurn.Work.Steps != newTurn.Work.Steps {
						wp.replaceInt("steps", int64(newTurn.Work.Steps))
						if oldTurn.Work.Steps == 0 {
							needWorkOrder = true
						}
					}
					if oldTurn.Work.Calls != newTurn.Work.Calls {
						wp.replaceInt("calls", int64(newTurn.Work.Calls))
						if oldTurn.Work.Calls == 0 {
							needWorkOrder = true
						}
					}
					if oldTurn.Work.Failed != newTurn.Work.Failed {
						wp.replaceInt("failed", int64(newTurn.Work.Failed))
						if oldTurn.Work.Failed == 0 {
							needWorkOrder = true
						}
					}
					if oldTurn.Work.Last != newTurn.Work.Last {
						if newTurn.Work.Last == "" {
							wp.remove("last")
						} else {
							wp.replaceString("last", newTurn.Work.Last)
							if oldTurn.Work.Last == "" {
								needWorkOrder = true
							}
						}
					}
					if oldTurn.Work.Compacted != newTurn.Work.Compacted {
						wp.replace("compacted", []byte("true"))
						needWorkOrder = true
					}
					var workOrder []string
					if needWorkOrder {
						var buf [5]string
						workOrder = buf[:0]
						if newTurn.Work.Steps != 0 {
							workOrder = append(workOrder, "steps")
						}
						if newTurn.Work.Calls != 0 {
							workOrder = append(workOrder, "calls")
						}
						if newTurn.Work.Failed != 0 {
							workOrder = append(workOrder, "failed")
						}
						if newTurn.Work.Last != "" {
							workOrder = append(workOrder, "last")
						}
						if newTurn.Work.Compacted {
							workOrder = append(workOrder, "compacted")
						}
					}
					if workPatch := wp.finish(workOrder); workPatch != nil {
						tp.set("work", workPatch)
					}
				}
				if !sameReply(oldTurn.Answer, newTurn.Answer) {
					switch {
					case newTurn.Answer == nil:
						tp.remove("answer")
					case oldTurn.Answer == nil:
						newAnsRaw, err := json.Marshal(newTurn.Answer)
						if err != nil {
							return nil, err
						}
						tp.replace("answer", newAnsRaw)
						needTurnOrder = true
					default:
						newAnsRaw, err := json.Marshal(newTurn.Answer)
						if err != nil {
							return nil, err
						}
						tp.replace("answer", newAnsRaw)
					}
				}
				if err := tp.setSteps("steps", oldTurn.Steps, newTurn.Steps, next.delta.steps); err != nil {
					return nil, err
				}
				var order []string
				if needTurnOrder {
					order = turnOrder(newTurn)
				}
				turnPatch = tp.finish(order)
			}
			if turnPatch != nil {
				p.key("turns")
				p.buf = append(p.buf, "[2,0,"...)
				p.buf = strconv.AppendInt(p.buf, int64(len(next.change.Turns)), 10)
				p.buf = append(p.buf, `,{"`...)
				p.buf = strconv.AppendInt(p.buf, int64(idx), 10)
				p.buf = append(p.buf, `":`...)
				p.buf = append(p.buf, turnPatch...)
				p.buf = append(p.buf, "}]"...)
			}
		}
	}

	oldRunsLen := len(last.change.Runs)
	if len(next.delta.changedRuns) == 1 && len(next.change.Runs) == oldRunsLen {
		ri := next.delta.changedRuns[0]
		oldRun := &last.change.Runs[ri]
		if next.delta.hasPrevRun && ri == next.delta.prevRunIdx {
			oldRun = &next.delta.prevRun
		}
		newRun := &next.change.Runs[ri]
		if oldRun.Usage != nil && newRun.Usage != nil && sameRunViewExceptUsage(oldRun, newRun) {
			if *oldRun.Usage != *newRun.Usage {
				usageRaw, err := json.Marshal(newRun.Usage)
				if err != nil {
					return nil, err
				}
				p.key("runs")
				p.buf = append(p.buf, "[2,0,"...)
				p.buf = strconv.AppendInt(p.buf, int64(oldRunsLen), 10)
				p.buf = append(p.buf, `,{"`...)
				p.buf = strconv.AppendInt(p.buf, int64(ri), 10)
				p.buf = append(p.buf, `":[1,{"usage":[0,`...)
				p.buf = append(p.buf, usageRaw...)
				p.buf = append(p.buf, "]}]}]"...)
			}
			if oldRun.ID == wire.goingRunID {
				wire.goingRunRaw = nil
			}
			goto afterRuns
		}
	}
	if len(next.delta.changedRuns) > 0 || len(next.change.Runs) > oldRunsLen {
		changedRuns := next.delta.changedRuns
		if len(changedRuns) > 1 {
			slices.Sort(changedRuns)
		}
		var modsBuf [2]indexedPatch
		mods := modsBuf[:0]
		for _, ri := range changedRuns {
			oldRun := &last.change.Runs[ri]
			if next.delta.hasPrevRun && ri == next.delta.prevRunIdx {
				oldRun = &next.delta.prevRun
			}
			newRun := &next.change.Runs[ri]
			if oldRun.Usage != nil && newRun.Usage != nil && sameRunViewExceptUsage(oldRun, newRun) {
				if *oldRun.Usage != *newRun.Usage {
					usageRaw, err := json.Marshal(newRun.Usage)
					if err != nil {
						return nil, err
					}
					rp := make([]byte, 0, len(usageRaw)+18)
					rp = append(rp, `[1,{"usage":[0,`...)
					rp = append(rp, usageRaw...)
					rp = append(rp, "]}]"...)
					mods = append(mods, indexedPatch{idx: ri, patch: jsontext.Value(rp)})
				}
				if oldRun.ID == wire.goingRunID {
					wire.goingRunRaw = nil
				}
				continue
			}
			var oldRaw jsontext.Value
			if wire.goingRunRaw != nil && oldRun.ID == wire.goingRunID {
				oldRaw = wire.goingRunRaw
			} else {
				var err error
				if oldRaw, err = json.Marshal(oldRun); err != nil {
					return nil, err
				}
			}
			newRaw, err := json.Marshal(newRun)
			if err != nil {
				return nil, err
			}
			if !bytes.Equal(oldRaw, newRaw) {
				mods = append(mods, indexedPatch{idx: ri, patch: api.DiffJSON(oldRaw, newRaw)})
			}
			if next.going != nil && newRun.ID == next.going.ID {
				wire.goingRunID = next.going.ID
				wire.goingRunRaw = newRaw
			} else if oldRun.ID == wire.goingRunID {
				wire.goingRunRaw = nil
			}
		}
		var tail []jsontext.Value
		if len(next.change.Runs) > oldRunsLen {
			tail = make([]jsontext.Value, len(next.change.Runs)-oldRunsLen)
			for i := oldRunsLen; i < len(next.change.Runs); i++ {
				raw, err := json.Marshal(next.change.Runs[i])
				if err != nil {
					return nil, err
				}
				tail[i-oldRunsLen] = raw
				if next.going != nil && next.change.Runs[i].ID == next.going.ID {
					wire.goingRunID = next.going.ID
					wire.goingRunRaw = raw
				}
			}
		}
		if len(mods) > 0 || len(tail) > 0 {
			p.set("runs", arrayPatch(oldRunsLen, mods, tail))
		}
	}
afterRuns:

	if !next.delta.liveOnly && (last.change.Waiting > 0 || next.change.Waiting > 0) {
		oldInboxRaw, err := json.Marshal(last.change.Inbox)
		if err != nil {
			return nil, err
		}
		newInboxRaw, err := json.Marshal(next.change.Inbox)
		if err != nil {
			return nil, err
		}
		if !bytes.Equal(oldInboxRaw, newInboxRaw) {
			p.set("inbox", api.DiffJSON(oldInboxRaw, newInboxRaw))
		}
		if last.change.Waiting != next.change.Waiting {
			if next.change.Waiting == 0 {
				p.remove("waiting")
			} else {
				p.replaceInt("waiting", int64(next.change.Waiting))
				if last.change.Waiting == 0 {
					needOrder = true
				}
			}
		}
		if !slices.Equal(last.change.WaitingIDs, next.change.WaitingIDs) {
			switch {
			case len(next.change.WaitingIDs) == 0:
				p.remove("waiting_ids")
			case len(last.change.WaitingIDs) == 0:
				raw, err := json.Marshal(next.change.WaitingIDs)
				if err != nil {
					return nil, err
				}
				p.replace("waiting_ids", raw)
				needOrder = true
			default:
				oldRaw, err := json.Marshal(last.change.WaitingIDs)
				if err != nil {
					return nil, err
				}
				newRaw, err := json.Marshal(next.change.WaitingIDs)
				if err != nil {
					return nil, err
				}
				if !bytes.Equal(oldRaw, newRaw) {
					p.set("waiting_ids", api.DiffJSON(oldRaw, newRaw))
				}
			}
		}
	}

	if err := c.patchLiveDirect(&p, &wire.live, next.going, next.change.Head, lDetail); err != nil {
		return nil, err
	}

	var order []string
	if needOrder {
		order = changeOrder(&next.change, wire.live.valid)
	}
	return p.finish(order), nil
}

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

func turnOrder(t *Turn) []string {
	order := make([]string, 0, 15)
	if t.Files != nil {
		order = append(order, "files")
	}
	order = append(order, "created_at", "sequence", "id", "run")
	if t.From != nil {
		order = append(order, "from")
	}
	if t.End != "" {
		order = append(order, "end")
	}
	if t.Answers != nil {
		order = append(order, "answers")
	}
	if t.Text != "" {
		order = append(order, "text")
	}
	if t.Clipped != 0 {
		order = append(order, "clipped")
	}
	if t.Branch != nil {
		order = append(order, "branch")
	}
	order = append(order, "work")
	if t.Answer != nil {
		order = append(order, "answer")
	}
	order = append(order, "steps")
	if t.Earlier != "" {
		order = append(order, "earlier_steps")
	}
	return order
}

func sameChatHeader(a, b *ChatHeader) bool {
	return a.Context == b.Context && sameChatHeaderExceptContext(a, b)
}

func sameChatHeaderExceptContext(a, b *ChatHeader) bool {
	if a.ID != b.ID || a.Title != b.Title || a.Folder != b.Folder ||
		a.Thinking != b.Thinking || a.Held != b.Held || a.Archived != b.Archived {
		return false
	}
	if (a.Model == nil) != (b.Model == nil) || (a.Model != nil && *a.Model != *b.Model) {
		return false
	}
	if (a.Parent == nil) != (b.Parent == nil) || (a.Parent != nil && *a.Parent != *b.Parent) {
		return false
	}
	return (a.Tools == nil) == (b.Tools == nil) && slices.Equal(a.Tools, b.Tools)
}

func sameRunViewExceptUsage(a, b *RunView) bool {
	if a.ID != b.ID || a.Status != b.Status || a.Error != b.Error || a.Failure != b.Failure ||
		!a.CreatedAt.Equal(b.CreatedAt) || a.Before != b.Before || a.After != b.After ||
		a.Changes != b.Changes || a.Partial != b.Partial {
		return false
	}
	if (a.EndedAt == nil) != (b.EndedAt == nil) || (a.EndedAt != nil && !a.EndedAt.Equal(*b.EndedAt)) {
		return false
	}
	if (a.ResetsAt == nil) != (b.ResetsAt == nil) || (a.ResetsAt != nil && !a.ResetsAt.Equal(*b.ResetsAt)) {
		return false
	}
	return sameWaiting(a.Waiting, b.Waiting) && sameRetry(a.Retry, b.Retry)
}

func sameReply(a, b *Reply) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.ID == b.ID && a.Sequence == b.Sequence && a.Text == b.Text && a.Clipped == b.Clipped && a.CreatedAt.Equal(b.CreatedAt)
}

func (c *Chats) turnsSnapshot(ctx context.Context, p readChatParams, keep id.Entry, last, dst *built) error {
	detail := stepFull
	lDetail := liveFull
	if p.Brief {
		detail = stepBrief
		lDetail = liveInputs
	}
	inLimit := inboxLimit
	if p.FullInbox {
		inLimit = 0
	}

	if last != nil {
		if seq, ok := c.store.ChatSequence(p.Chat); ok {
			if seq == last.sequence {
				var work *working
				var curGen uint64
				if last.going != nil {
					work = c.workOf(last.going.ID)
					if work != nil {
						curGen = work.nestedGen.Load()
					}
				}
				nestedChanged := curGen != last.nestedGen || (last.going != nil && work != last.work && (last.nestedGen > 0 || curGen > 0))
				if !nestedChanged {
					*dst = *last
					dst.work = work
					dst.change.Live = nil
					dst.delta = turnsDelta{liveOnly: true}
					if dst.going != nil {
						runChanged, err := c.updateGoingRun(ctx, dst, last)
						if err != nil {
							return err
						}
						if runChanged && dst.goingIdx >= 0 && dst.goingIdx < len(last.change.Runs) {
							dst.delta.changedRuns = []int{dst.goingIdx}
						}
					}
					return nil
				}
				*dst = *last
				dst.work = work
				dst.nestedGen = curGen
				dst.change.Live = nil
				dst.delta = turnsDelta{incremental: true}
				if dst.going != nil && len(dst.change.Turns) > 0 {
					idx := len(dst.change.Turns) - 1
					cache := &bodyCache{held: dst.latestNodes, load: storeBodies(ctx, c.store, p.Chat, detail)}
					steps, earlier, used, err := c.turnSteps(cache, dst.latest, work, "", detail)
					if err != nil {
						return err
					}
					dst.latestNodes = cache.held
					dst.stepsBytes = used
					dst.delta.prevTurn = last.change.Turns[idx]
					dst.change.Turns = last.change.Turns
					dst.change.Turns[idx].Steps, dst.change.Turns[idx].Earlier = steps, earlier
					dst.delta.turnChanged = true
					dst.delta.stepsRebuilt = true
				}
				if dst.going != nil {
					runChanged, err := c.updateGoingRun(ctx, dst, last)
					if err != nil {
						return err
					}
					if runChanged && dst.goingIdx >= 0 && dst.goingIdx < len(last.change.Runs) {
						dst.delta.changedRuns = []int{dst.goingIdx}
					}
				}
				return nil
			}
			if seq > last.sequence && last.going != nil && last.work != nil && last.change.Head != nil &&
				len(last.change.Turns) > 0 && len(last.latest) > 0 &&
				last.goingIdx >= 0 && last.goingIdx < len(last.change.Runs) && !last.change.Runs[last.goingIdx].Partial {
				var chainBuf [committedCap]*store.Node[Message]
				if chain, usage, hit := c.committedSince(last.work, last.sequence, seq, chainBuf[:0]); hit && len(chain) > 0 {
					if work := c.workOf(last.going.ID); work == last.work && work != nil && work.nestedGen.Load() == last.nestedGen {
						curHead := *last.change.Head
						prevRun := last.latest[len(last.latest)-1].Run
						sameTurn := true
						for _, node := range chain {
							if node.Parent == nil || *node.Parent != curHead || node.Run != last.going.ID ||
								node.Body.Role == RoleUser || (node.Body.Role == RoleCompaction && node.Run != prevRun) {
								sameTurn = false
								break
							}
							curHead = node.ID
							prevRun = node.Run
						}
						if sameTurn {
							idx := len(last.change.Turns) - 1
							latestTurn := last.change.Turns[idx]
							applyChainToTurn(&latestTurn, chain)
							if len(last.change.Turns) == 1 || last.olderTurnsBytes+turnJSONSize(&latestTurn) <= 2*turnBytes {
								if steps, used, stepDelta, ok := c.appendSteps(latestTurn.Steps, latestTurn.Earlier, last.stepsBytes, chain, work, detail); ok {
									*dst = *last
									dst.sequence = seq
									dst.change.Sequence = seq
									newHead := curHead
									dst.change.Head = &newHead
									dst.change.Live = nil
									dst.change.Chat.Context, dst.contextDepth = advanceContext(last.change.Chat.Context, last.contextDepth, chain)
									dst.stepsBytes = used
									dst.delta = turnsDelta{
										incremental: true,
										turnChanged: true,
										steps:       stepDelta,
										prevTurn:    last.change.Turns[idx],
									}
									latestTurn.Steps = steps
									dst.change.Turns = last.change.Turns
									dst.change.Turns[idx] = latestTurn
									if dst.latestNodes == nil {
										dst.latestNodes = make(map[id.Entry]*store.Node[Message], len(chain))
									}
									dst.latest = last.latest
									for _, node := range chain {
										dst.latest = append(dst.latest, store.Outlined{ID: node.ID, Parent: node.Parent, Run: node.Run, Number: node.Number, Role: string(node.Body.Role)})
										dst.latestNodes[node.ID] = node
									}
									if usage != nil {
										dst.delta.prevRun = last.change.Runs[last.goingIdx]
										dst.delta.prevRunIdx = last.goingIdx
										dst.delta.hasPrevRun = true
										dst.change.Runs = last.change.Runs
										dst.change.Runs[last.goingIdx].Usage = usage
										dst.delta.changedRuns = []int{last.goingIdx}
									}
									runChanged, err := c.updateGoingRun(ctx, dst, last)
									if err != nil {
										return err
									}
									if runChanged {
										dst.delta.changedRuns = addUniqueInt(dst.delta.changedRuns, last.goingIdx)
									}
									return nil
								}
							}
						}
					}
				}
			}
		}
	}

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}

		if last != nil && last.change.Head != nil && chat.Head != nil && len(last.change.Turns) > 0 && len(last.latest) > 0 {
			inc, ok, incErr := c.incrementalTurns(ctx, from, chat, last, detail, inLimit)
			if incErr != nil {
				return incErr
			}
			if ok {
				*dst = inc
				return nil
			}
		}

		ver := chat.Version()
		*dst = built{sequence: ver, goingIdx: -1, contextDepth: -1}
		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		if live {
			dst.going = &run
			dst.work = c.workOf(run.ID)
			if dst.work != nil {
				dst.nestedGen = dst.work.nestedGen.Load()
			}
		}
		change := &dst.change

		title, _ := clip(chat.Title, titleSize)
		*change = Change{
			ReadThrough: chat.ReadThrough,
			Sequence:    ver,
			Chat:        ChatHeader{ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model, Thinking: chat.Thinking, Held: chat.Held, Archived: chat.Archived, Parent: chat.Parent, Tools: recast[ToolKind](chat.Tools)},
			Head:        chat.Head,
			Turns:       []Turn{},
			Runs:        []RunView{},
		}

		var path []store.Outlined
		var held map[id.Entry]*store.Node[Message]
		if chat.Head != nil {
			maxTurns := pageTurns
			if keep != (id.Entry{}) {
				maxTurns = 2 * pageTurns
			}
			var truncated bool
			if path, truncated, err = store.OutlineTail(ctx, from, chat.ID, *chat.Head, maxTurns); err != nil {
				return err
			}
			paged, pageErr := page(ctx, from, chat.ID, pathRange{
				path:      path,
				end:       len(path),
				truncated: truncated,
				keep:      keep,
				detail:    detail,
			})
			if pageErr != nil {
				return pageErr
			}
			change.Turns, change.Earlier = paged.turns, paged.earlier
			held = paged.held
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
				dst.latestNodes = make(map[id.Entry]*store.Node[Message], len(dst.latest))
				for _, entry := range dst.latest {
					if node, ok := held[entry.ID]; ok {
						dst.latestNodes[entry.ID] = node
					}
				}
			}
		}

		if chat.Head != nil {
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
						looked, found, lookupErr := store.Lookup[Message](ctx, from, entry.ID)
						if lookupErr != nil {
							return lookupErr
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
					node, found, lookupErr := store.Lookup[Message](ctx, from, *at)
					if lookupErr != nil {
						return lookupErr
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
	if dst.going != nil {
		dst.goingIdx = slices.IndexFunc(dst.change.Runs, func(run RunView) bool { return run.ID == dst.going.ID })
		if !dst.delta.incremental {
			dst.change.Live = c.snapshotLive(*dst.going, dst.change.Head, lDetail)
		} else {
			dst.change.Live = nil
		}
		runChanged, err := c.updateGoingRun(ctx, dst, last)
		if err != nil {
			return err
		}
		if runChanged && dst.delta.incremental && dst.goingIdx >= 0 && dst.goingIdx < len(last.change.Runs) {
			dst.delta.changedRuns = addUniqueInt(dst.delta.changedRuns, dst.goingIdx)
		}
	} else {
		dst.goingIdx = -1
		dst.change.Live = nil
	}
	if dst.delta.incremental && last != nil && last.goingIdx >= 0 && last.goingIdx != dst.goingIdx && last.goingIdx < len(dst.change.Runs) {
		prev := &dst.change.Runs[last.goingIdx]
		if prev.Waiting != nil || prev.Retry != nil {
			dst.change.Runs = slices.Clone(dst.change.Runs)
			dst.change.Runs[last.goingIdx].Waiting = nil
			dst.change.Runs[last.goingIdx].Retry = nil
			dst.delta.changedRuns = addUniqueInt(dst.delta.changedRuns, last.goingIdx)
		}
	}
	return nil
}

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

func (c *Chats) incrementalTurns(ctx context.Context, from *store.Snapshot, chat store.Chat, last *built, detail stepDetail, inLimit int) (built, bool, error) {
	added, err := readEntriesAfter(ctx, from, chat.ID, last.sequence, detail)
	if err != nil {
		return built{}, false, err
	}
	chain, ok := chainAfter(*last.change.Head, *chat.Head, added)
	if !ok {
		return built{}, false, nil
	}

	prevRun := last.latest[len(last.latest)-1].Run
	for _, node := range chain {
		if node.Body.Role == RoleUser || (node.Body.Role == RoleCompaction && node.Run != prevRun) {
			return built{}, false, nil
		}
		prevRun = node.Run
	}

	// Update latest turn summary and check the turn-bytes window before committing.
	idx := len(last.change.Turns) - 1
	latestTurn := last.change.Turns[idx]
	applyChainToTurn(&latestTurn, chain)
	if len(last.change.Turns) > 1 && last.olderTurnsBytes+turnJSONSize(&latestTurn) > 2*turnBytes {
		return built{}, false, nil
	}

	run, live, err := store.LiveRun(ctx, from, chat.ID)
	if err != nil {
		return built{}, false, err
	}
	changedRuns, err := store.RunsAfter(ctx, from, chat.ID, last.sequence)
	if err != nil {
		return built{}, false, err
	}
	inbox, err := store.Inbox(ctx, from, chat.ID)
	if err != nil {
		return built{}, false, err
	}

	ver := chat.Version()
	next := *last
	next.sequence = ver
	next.delta = turnsDelta{incremental: true}
	next.going, next.work, next.nestedGen = nil, nil, 0
	if live {
		next.going = &run
		next.work = c.workOf(run.ID)
		if next.work != nil {
			next.nestedGen = next.work.nestedGen.Load()
		}
	}

	title, _ := clip(chat.Title, titleSize)
	ctxTokens, ctxDepth := advanceContext(last.change.Chat.Context, last.contextDepth, chain)
	next.contextDepth = ctxDepth
	next.change.ReadThrough = chat.ReadThrough
	next.change.Sequence = ver
	next.change.Head = chat.Head
	next.change.Chat = ChatHeader{
		ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model,
		Thinking: chat.Thinking, Held: chat.Held, Archived: chat.Archived,
		Parent: chat.Parent, Context: ctxTokens, Tools: recast[ToolKind](chat.Tools),
	}

	if len(chain) > 0 {
		next.latest = last.latest
		if next.latestNodes == nil {
			next.latestNodes = make(map[id.Entry]*store.Node[Message], len(chain))
		}
		for _, node := range chain {
			next.latest = append(next.latest, store.Outlined{ID: node.ID, Parent: node.Parent, Run: node.Run, Number: node.Number, Role: string(node.Body.Role)})
			next.latestNodes[node.ID] = node
		}
	}

	turnChanged := false
	nestedChanged := next.nestedGen != last.nestedGen || (next.work != last.work && (last.nestedGen > 0 || next.nestedGen > 0))
	if len(chain) > 0 || nestedChanged {
		appended := false
		if len(chain) > 0 && !nestedChanged {
			if steps, used, delta, ok := c.appendSteps(latestTurn.Steps, latestTurn.Earlier, last.stepsBytes, chain, next.work, detail); ok {
				latestTurn.Steps = steps
				next.stepsBytes = used
				next.delta.steps = delta
				appended = true
			}
		}
		if !appended {
			cache := &bodyCache{held: next.latestNodes, load: storeBodies(ctx, from, chat.ID, detail)}
			steps, earlier, used, err := c.turnSteps(cache, next.latest, next.work, "", detail)
			if err != nil {
				return built{}, false, err
			}
			next.latestNodes = cache.held
			next.stepsBytes = used
			latestTurn.Steps, latestTurn.Earlier = steps, earlier
			next.delta.stepsRebuilt = true
		}
		turnChanged = true
	}

	if live && !slices.ContainsFunc(changedRuns, func(r store.Run) bool { return r.ID == run.ID }) &&
		!slices.ContainsFunc(last.change.Runs, func(r RunView) bool { return r.ID == run.ID }) {
		changedRuns = append(changedRuns, run)
	}
	if len(changedRuns) > 0 {
		ends := make(map[id.Run]int, len(changedRuns))
		for _, entry := range next.latest {
			ends[entry.Run] = entry.Number
		}
		updated, err := views(ctx, from, changedRuns, ends)
		if err != nil {
			return built{}, false, err
		}
		oldRunsLen := len(last.change.Runs)
		if len(updated) == 1 {
			view := updated[0]
			if ri := slices.IndexFunc(last.change.Runs, func(r RunView) bool { return r.ID == view.ID }); ri >= 0 {
				if last.change.Runs[ri].Partial {
					if _, onLatest := ends[view.ID]; !onLatest {
						view = RunView{ID: view.ID, CreatedAt: view.CreatedAt, Partial: true}
					}
				}
				next.delta.prevRun = last.change.Runs[ri]
				next.delta.prevRunIdx = ri
				next.delta.hasPrevRun = true
				next.change.Runs = last.change.Runs
				next.change.Runs[ri] = view
				next.delta.changedRuns = addUniqueInt(next.delta.changedRuns, ri)
			} else if _, onLatest := ends[view.ID]; onLatest || (live && view.ID == run.ID) {
				runs := make([]RunView, oldRunsLen+1)
				copy(runs, last.change.Runs)
				runs[oldRunsLen] = view
				next.change.Runs = runs
			}
		} else {
			runs := slices.Clone(last.change.Runs)
			for _, view := range updated {
				if ri := slices.IndexFunc(runs, func(r RunView) bool { return r.ID == view.ID }); ri >= 0 {
					if runs[ri].Partial {
						if _, onLatest := ends[view.ID]; !onLatest {
							view = RunView{ID: view.ID, CreatedAt: view.CreatedAt, Partial: true}
						}
					}
					runs[ri] = view
					if ri < oldRunsLen {
						next.delta.changedRuns = addUniqueInt(next.delta.changedRuns, ri)
					}
					continue
				}
				if _, onLatest := ends[view.ID]; onLatest || (live && view.ID == run.ID) {
					runs = append(runs, view)
				}
			}
			next.change.Runs = runs
		}
	}

	if turnChanged {
		next.delta.prevTurn = last.change.Turns[idx]
		next.change.Turns = last.change.Turns
		next.change.Turns[idx] = latestTurn
		next.delta.turnChanged = true
	}

	fillInbox(&next.change, inbox, inLimit)
	return next, true, nil
}

func fillInbox(change *Change, inbox []store.Item, limit int) {
	change.Waiting = len(inbox)
	change.Inbox = make([]store.Item, min(len(inbox), inboxItems))
	for i := range change.Inbox {
		change.Inbox[i] = inbox[i]
		if limit > 0 {
			change.Inbox[i].Text, change.Inbox[i].Clipped = clip(change.Inbox[i].Text, limit)
		}
	}
	if len(inbox) > 0 {
		change.WaitingIDs = make([]id.Entry, len(inbox))
		for i, item := range inbox {
			change.WaitingIDs[i] = item.ID
		}
	} else {
		change.WaitingIDs = nil
	}
}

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

func sameLive(a, b *Live) bool {
	if a == nil || b == nil {
		return a == b
	}
	if a.Run != b.Run || len(a.Items) != len(b.Items) {
		return false
	}
	for i := range a.Items {
		ai, bi := &a.Items[i], &b.Items[i]
		if ai.ID != bi.ID || ai.Kind != bi.Kind || ai.Offset != bi.Offset ||
			ai.Text != bi.Text || ai.Name != bi.Name || ai.Label != bi.Label ||
			!bytes.Equal(ai.Input, bi.Input) {
			return false
		}
		if (ai.Tool == nil) != (bi.Tool == nil) || (ai.Tool != nil && *ai.Tool != *bi.Tool) {
			return false
		}
	}
	return true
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

func sameEntryPtr(a, b *id.Entry) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// updateGoingRun fills in what the going run is waiting on and the error it is
// waiting out, preserving last.change.Runs[goingIdx] when mutating in place.
func (c *Chats) updateGoingRun(ctx context.Context, next, last *built) (bool, error) {
	goingIdx := next.goingIdx
	if goingIdx < 0 {
		return false, nil
	}
	goingID := next.going.ID
	work := next.work
	var retry *Retry
	var child *id.Chat
	if work != nil {
		c.mu.Lock()
		retry = work.retry()
		if len(work.waits) > 0 {
			child = &work.waits[0].chat
		}
		c.mu.Unlock()
	}

	var waiting *Waiting
	switch {
	case work == nil:
	case c.Asking != nil && c.Asking(goingID):
		waiting = &Waiting{On: WaitOwner}
	case child != nil:
		chat, found, err := store.GetChat(ctx, c.store, *child)
		if err != nil {
			return false, err
		}
		waiting = &Waiting{On: WaitSubagent, Chat: child}
		if found {
			waiting.Title, _ = clip(chat.Title, titleSize)
		}
	}

	cur := &next.change.Runs[goingIdx]
	if sameWaiting(cur.Waiting, waiting) && sameRetry(cur.Retry, retry) {
		return false, nil
	}
	if last != nil && len(last.change.Runs) > goingIdx && len(next.change.Runs) > 0 && &next.change.Runs[0] == &last.change.Runs[0] {
		switch {
		case !next.delta.hasPrevRun:
			next.delta.prevRun = *cur
			next.delta.prevRunIdx = goingIdx
			next.delta.hasPrevRun = true
		case next.delta.prevRunIdx != goingIdx:
			next.change.Runs = slices.Clone(next.change.Runs)
			cur = &next.change.Runs[goingIdx]
		}
	}
	cur.Waiting = waiting
	cur.Retry = retry
	return true, nil
}

func runsOn(ctx context.Context, from store.Reader, path []store.Outlined, named []id.Run) ([]RunView, error) {
	ends := make(map[id.Run]int, len(named))
	for _, entry := range path {
		ends[entry.Run] = entry.Number
	}
	unique := make([]id.Run, 0, len(named))
	seen := make(map[id.Run]bool, len(named))
	for _, name := range named {
		if seen[name] {
			continue
		}
		seen[name] = true
		unique = append(unique, name)
	}
	fetched, err := store.GetRuns(ctx, from, unique)
	if err != nil {
		return nil, err
	}
	byID := make(map[id.Run]store.Run, len(fetched))
	for _, run := range fetched {
		byID[run.ID] = run
	}
	runs := make([]store.Run, 0, len(fetched))
	for _, name := range unique {
		if run, ok := byID[name]; ok {
			runs = append(runs, run)
		}
	}
	return views(ctx, from, runs, ends)
}

package chats

import (
	"cmp"
	"context"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// StepKind is what a step of a turn's work is.
type StepKind string

// The step kinds: text, thinking, a tool call and a compaction.
const (
	StepText       StepKind = "text"
	StepThinking   StepKind = "thinking"
	StepTool       StepKind = "tool"
	StepCompaction StepKind = "compaction"
)

// JSONSchema describes a StepKind as a string that takes one of the kinds.
func (StepKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StepText, StepThinking, StepTool, StepCompaction}}
}

// Step is one piece of a turn's work, named by its key.
type Step struct {
	Child     *id.Chat       `json:"child,omitzero"`
	CreatedAt time.Time      `json:"created_at"`
	StartedAt time.Time      `json:"started_at,omitzero" jsonschema:"when a text or thinking step began to stream through runs.progress; absent when it didn't stream"`
	EndedAt   time.Time      `json:"ended_at,omitzero" jsonschema:"when the step finished: a text or thinking step's last runs.progress, or the time a tool's result was recorded"`
	Sequence  store.Sequence `json:"sequence,omitzero" jsonschema:"the sequence the step's entry was written at: it is unread while it is past the chat's read_through"`
	Key       string         `json:"key"`
	Entry     id.Entry       `json:"entry"`
	Kind      StepKind       `json:"kind"`
	Text      string         `json:"text,omitzero"`
	Clipped   int            `json:"clipped,omitzero"`
	Name      string         `json:"name,omitzero"`
	Label     string         `json:"label,omitzero"`
	Tool      *ToolView      `json:"tool,omitzero"`
	Input     api.JSONObject `json:"input,omitzero"`
	Result    *id.Entry      `json:"result,omitzero"`
	Outcome   Outcome        `json:"outcome,omitzero"`
	Edits     []EditView     `json:"edits,omitzero"`
	More      int            `json:"more_edits,omitzero" jsonschema:"how many files the tool wrote past those in edits"`
	Calls     []CallView     `json:"calls,omitzero" jsonschema:"the calls the tool made inside its own with tools.nest, such as a script's, in the order they started, the first 64; entries.read on result has up to 256"`
	MoreCalls int            `json:"more_calls,omitzero" jsonschema:"how many calls it made past those in calls"`
	Images    []store.File   `json:"images,omitzero" jsonschema:"the images the tool returned, which the model saw with its result; the attachments path serves each by its path"`
}

// CallView is a call a tool made inside its own, as a step shows it.
type CallView struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Label     string         `json:"label"`
	Tool      *ToolView      `json:"tool,omitzero"`
	Input     api.JSONObject `json:"input,omitzero" jsonschema:"left out when over 512 bytes"`
	Outcome   Outcome        `json:"outcome,omitzero" jsonschema:"absent while it runs"`
	Text      string         `json:"text,omitzero" jsonschema:"the last 512 bytes of its result, when its outcome isn't ok"`
	Child     *id.Chat       `json:"child,omitzero"`
	CreatedAt time.Time      `json:"created_at"`
}

// EditView is an Edit as a step shows it.
type EditView struct {
	Path    string     `json:"path"`
	Status  EditStatus `json:"status"`
	Added   int        `json:"added"`
	Removed int        `json:"removed"`
	Old     string     `json:"old,omitzero" jsonschema:"the blob the file held before the edit, which git.blob reads; absent for a new file or one the server couldn't keep"`
	New     string     `json:"new,omitzero" jsonschema:"the blob the file held after the edit, which git.blob reads; absent for a deleted file or one the server couldn't keep"`
}

type turnsParams struct {
	api.Object
	Chat   id.Chat  `json:"chat"`
	Before id.Entry `json:"before"`
	Brief  bool     `json:"brief,omitzero" jsonschema:"read each turn's steps as work.list does with brief"`
}

// Turns is a page of a chat's turns, as turns.list reads it.
type Turns struct {
	api.Object
	Head    *id.Entry `json:"head,omitzero"`
	Turns   []Turn    `json:"turns"`
	Runs    []RunView `json:"runs"`
	Earlier *id.Entry `json:"earlier,omitzero"`
}

type workParams struct {
	api.Object
	Chat   id.Chat  `json:"chat"`
	Turn   id.Entry `json:"turn"`
	Before string   `json:"before,omitzero"`
	Brief  bool     `json:"brief,omitzero" jsonschema:"leave out of each tool call's step its output, the files it wrote, the images it returned and the calls made inside it other than those that delegate"`
}

// WorkChange is a turn's work, as work.list and work.watch send it.
type WorkChange struct {
	api.Object
	Head    *id.Entry `json:"head,omitzero"`
	Steps   []Step    `json:"steps"`
	Earlier string    `json:"earlier,omitzero"`
	Live    *Live     `json:"live,omitzero"`
}

func (c *Chats) turns(ctx context.Context, _ api.Owner, p turnsParams) (Turns, error) {
	detail := stepFull
	if p.Brief {
		detail = stepBrief
	}
	var answer Turns
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, p.Chat, p.Before, "turns.list")
		if err != nil {
			return err
		}
		if !opensTurn(path, at) {
			return apiErrf(api.CodeBadRequest, "turns.list: %s doesn't start a turn; pass a turn's id", p.Before)
		}
		paged, err := page(ctx, from, chat.ID, pathRange{path: path, end: at, detail: detail})
		if err != nil {
			return err
		}
		if _, err := c.stepTurns(ctx, from, chat.ID, path, paged.turns, paged.held, nil, detail); err != nil {
			return err
		}
		runs, err := runsOn(ctx, from, path, paged.named)
		answer = Turns{Head: chat.Head, Turns: paged.turns, Runs: runs, Earlier: paged.earlier}
		return err
	})
	return answer, err
}

// onPath reads chat, its path, and where entry is on it. When entry isn't on
// the path, it returns a conflict error that names method.
func onPath(ctx context.Context, from store.Reader, chat id.Chat, entry id.Entry, method string) (store.Chat, []store.Outlined, int, error) {
	found, err := requireChat(ctx, from, chat)
	if err != nil {
		return found, nil, 0, err
	}
	var path []store.Outlined
	if found.Head != nil {
		if path, err = store.Outline(ctx, from, chat, *found.Head); err != nil {
			return found, nil, 0, err
		}
	}
	at := slices.IndexFunc(path, func(on store.Outlined) bool { return on.ID == entry })
	if at < 0 {
		return found, nil, 0, apiErrf(api.CodeConflict, "%s: %s isn't on the chat's path; it was edited or moved since, so read it again", method, entry)
	}
	return found, path, at, nil
}

// onPathTail finds entry on found's path as onPath does, but reads only the
// path's latest turns when entry is among them.
func onPathTail(ctx context.Context, from store.Reader, found store.Chat, entry id.Entry, method string) ([]store.Outlined, int, error) {
	var path []store.Outlined
	if found.Head != nil {
		tail, truncated, err := store.OutlineTail(ctx, from, found.ID, *found.Head, pageTurns)
		if err != nil {
			return nil, 0, err
		}
		if at := slices.IndexFunc(tail, func(on store.Outlined) bool { return on.ID == entry }); at >= 0 {
			return tail, at, nil
		}
		if truncated {
			path, err = store.Outline(ctx, from, found.ID, *found.Head)
			if err != nil {
				return nil, 0, err
			}
		}
	}
	at := slices.IndexFunc(path, func(on store.Outlined) bool { return on.ID == entry })
	if at < 0 {
		return nil, 0, apiErrf(api.CodeConflict, "%s: %s isn't on the chat's path; it was edited or moved since, so read it again", method, entry)
	}
	return path, at, nil
}

func (c *Chats) entry(ctx context.Context, _ api.Owner, p entryParams) (entryResult, error) {
	node, found, err := store.Lookup[Message](ctx, c.store, p.Entry)
	if err != nil {
		return entryResult{}, err
	}
	if !found || node.Chat != p.Chat {
		return entryResult{}, apiErrf(api.CodeNotFound, "entries.read: chat %s has no entry %s", p.Chat, p.Entry)
	}
	read := entryFrom(node)
	read.Message.Parts = slices.Clone(read.Message.Parts)
	for i := range read.Message.Parts {
		read.Message.Parts[i].Signature = ""
	}
	return entryResult{Entry: read}, nil
}

// stepInto appends the steps node makes to dst. A tool result lands on its
// call's step, which calls finds in dst by the call's ID. live is the going
// run, whose running calls show the calls made inside them.
func (c *Chats) stepInto(dst *[]Step, node *store.Node[Message], calls *map[string]int, live *working, detail stepDetail) {
	entry := node.ID
	message := &node.Body
	switch message.Role {
	case RoleAssistant:
		for i, part := range message.Parts {
			switch part.Type {
			case PartText, PartThinking:
				if part.Text == "" {
					continue
				}
				kind := StepText
				if part.Type == PartThinking {
					kind = StepThinking
				}
				text, whole := clip(part.Text, stepLimit)
				said := Step{
					CreatedAt: node.At,
					Sequence:  node.Sequence,
					Key:       entry.String() + ":" + strconv.Itoa(i),
					Entry:     entry,
					Kind:      kind,
					Text:      text,
					Clipped:   whole,
				}
				if at := slices.IndexFunc(message.Spans, func(span Span) bool { return span.Part == i }); at >= 0 {
					said.StartedAt, said.EndedAt = message.Spans[at].Start, message.Spans[at].End
				}
				*dst = append(*dst, said)
			case PartToolCall:
				name, input := harnessCall(part.Name, part.Input)
				view, line := c.present(name, input)
				called := Step{
					CreatedAt: node.At,
					Sequence:  node.Sequence,
					Key:       "call:" + part.ID,
					Entry:     entry,
					Kind:      StepTool,
					Name:      name,
					Label:     line,
					Tool:      view,
				}
				if len(input) <= stepLimit {
					called.Input = input
				}
				if live != nil {
					var nested []NestedCall
					var more int
					nested, more, called.Child = c.runningInside(live, part.ID)
					called.Calls, called.MoreCalls = c.callViews(nested, more, detail)
				}
				if *calls == nil {
					*calls = make(map[string]int, 4)
				}
				(*calls)[part.ID] = len(*dst)
				*dst = append(*dst, called)
			}
		}
	case RoleTool:
		var called *Step
		if *calls != nil {
			if idx, ok := (*calls)[message.Call]; ok {
				called = &(*dst)[idx]
			}
		}
		if called == nil {
			name, _ := harnessCall(message.Name, nil)
			view, _ := c.present(name, nil)
			if *calls == nil {
				*calls = make(map[string]int, 4)
			}
			(*calls)[message.Call] = len(*dst)
			*dst = append(*dst, Step{
				CreatedAt: node.At,
				Sequence:  node.Sequence,
				Key:       "call:" + message.Call,
				Entry:     entry,
				Kind:      StepTool,
				Name:      name,
				Label:     name,
				Tool:      view,
			})
			called = &(*dst)[len(*dst)-1]
		}
		c.applyToolResult(called, node, detail)
	case RoleCompaction:
		text, whole := clip(spoken(*message), stepLimit)
		*dst = append(*dst, Step{
			CreatedAt: node.At,
			Sequence:  node.Sequence,
			Key:       entry.String(),
			Entry:     entry,
			Kind:      StepCompaction,
			Text:      text,
			Clipped:   whole,
		})
	}
}

// applyToolResult sets on called, a call's step, what node, its result, says.
func (c *Chats) applyToolResult(called *Step, node *store.Node[Message], detail stepDetail) {
	message := &node.Body
	result := node.ID
	called.Child = message.Child
	called.Result, called.Outcome = &result, cmp.Or(message.Outcome, OutcomeOK)
	called.EndedAt = node.At
	called.Edits, called.More, called.Images = nil, 0, nil
	if detail == stepFull {
		called.Text, called.Clipped = clip(spoken(*message), stepLimit)
		for _, part := range message.Parts {
			if part.Type == PartFile && strings.HasPrefix(part.Mime, "image/") {
				called.Images = append(called.Images, store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size})
			}
		}
		paths := cardBytes
		for i, edit := range message.Edits {
			if paths -= jsonSize(edit.Path) + 40; i == stepEdits || paths < 0 {
				called.More = len(message.Edits) - i
				break
			}
			called.Edits = append(called.Edits, EditView(edit))
		}
		called.More += message.MoreEdits
	} else {
		called.Text, called.Clipped = "", 0
	}
	called.Calls, called.MoreCalls = c.callViews(message.Calls, message.MoreCalls, detail)
}

// appendSteps moves a page of a turn's steps, the latest that fit its bytes,
// past chain, the entries that followed on the turn: their steps go last and
// the oldest steps leave as reading the page again would drop them. It
// reports false when the page has to be read again, as when a result lands
// on a step before it, or shrinks a step while older steps wait outside it.
func (c *Chats) appendSteps(lastSteps []Step, lastEarlier string, lastBytes int, chain []*store.Node[Message], running *working, detail stepDetail) ([]Step, string, int, stepDelta, bool) {
	oldLen := len(lastSteps)
	delta := stepDelta{oldLen: oldLen}
	steps := lastSteps
	copied := false
	used := lastBytes
	var calls map[string]int
	for _, node := range chain {
		switch node.Body.Role {
		case RoleAssistant, RoleCompaction:
			before := len(steps)
			c.stepInto(&steps, node, &calls, running, detail)
			for j := before; j < len(steps); j++ {
				used += stepJSONSize(&steps[j])
			}
		case RoleTool:
			key := "call:" + node.Body.Call
			idx := -1
			for j, step := range slices.Backward(steps) {
				if step.Key == key {
					idx = j
					break
				}
			}
			switch {
			case idx >= 0:
				if idx < oldLen && !copied {
					cloned := make([]Step, len(steps), max(cap(steps), len(steps)+len(chain)*2))
					copy(cloned, steps)
					steps = cloned
					copied = true
				}
				size := stepJSONSize(&steps[idx])
				c.applyToolResult(&steps[idx], node, detail)
				grown := stepJSONSize(&steps[idx])
				if grown < size && lastEarlier != "" {
					return nil, "", 0, stepDelta{}, false
				}
				used += grown - size
				if idx < oldLen {
					delta.modified = addUniqueInt(delta.modified, idx)
				}
			case lastEarlier != "":
				return nil, "", 0, stepDelta{}, false
			default:
				before := len(steps)
				c.stepInto(&steps, node, &calls, running, detail)
				for j := before; j < len(steps); j++ {
					used += stepJSONSize(&steps[j])
				}
			}
		}
	}
	earlier := lastEarlier
	for len(steps) > 1 && used > pageBytes-envelope {
		used -= stepJSONSize(&steps[0])
		steps = steps[1:]
		earlier = steps[0].Key
		delta.dropped++
	}
	if len(delta.modified) > 1 {
		slices.Sort(delta.modified)
	}
	return steps, earlier, used, delta, true
}

// runningInside is what the call named holds of the calls made inside it,
// while live runs it or keeps them for its unsaved result, and the chat it
// delegated to while it runs.
func (c *Chats) runningInside(live *working, call string) ([]NestedCall, int, *id.Chat) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if running := live.calls[call]; running != nil {
		return slices.Clone(running.nest.calls), running.nest.more, running.child
	}
	kept := live.unsaved[call]
	return kept.calls, kept.more, nil
}

// callViews returns the views of the first stepCalls of calls, and how many
// calls are left out, more counted. With stepBrief it keeps only the calls
// that delegate and counts none left out.
func (c *Chats) callViews(calls []NestedCall, more int, detail stepDetail) ([]CallView, int) {
	if len(calls) == 0 {
		if detail == stepBrief {
			return nil, 0
		}
		return nil, more
	}
	shown := calls[:min(len(calls), stepCalls)]
	var views []CallView
	if detail == stepFull {
		views = make([]CallView, 0, len(shown))
	}
	for _, call := range shown {
		if detail == stepBrief {
			tool, ok := c.tools.Present(call.Name)
			if !ok || tool.Kind != ToolDelegate {
				continue
			}
		}
		view, line := c.present(call.Name, call.Input)
		cv := CallView{ID: call.ID, Name: call.Name, Label: line, Tool: view, Outcome: call.Outcome, Child: call.Child, CreatedAt: call.At}
		if len(call.Input) <= callBytes {
			cv.Input = call.Input
		}
		if call.Outcome != OutcomeOK {
			from, _ := tail([]byte(call.Text), callBytes)
			cv.Text = call.Text[from:]
		}
		views = append(views, cv)
	}
	if detail == stepBrief {
		return views, 0
	}
	return views, more + len(calls) - len(shown)
}

// workDelta is what moved between the snapshot a work watch sent last and the
// next one.
type workDelta struct {
	// incremental is set when the next snapshot was built from the last.
	incremental bool
	// stepsChanged is set when steps took the entries that followed, as
	// steps says.
	stepsChanged bool
	steps        stepDelta
}

// builtWork is one snapshot of a turn's work and what it was built from. A
// watch keeps the last one so the next can build on it.
type builtWork struct {
	change   WorkChange
	sequence store.Sequence
	// going is the chat's going run while the turn is the latest, work its
	// state in memory, and nestedGen how often its nested calls had moved.
	going     *store.Run
	work      *working
	nestedGen uint64
	// isLatest says the turn is the chat's latest.
	isLatest bool
	// turn is the turn's entries on the path, and turnNodes the bodies of
	// those read so far.
	turn       []store.Outlined
	turnNodes  map[id.Entry]*store.Node[Message]
	stepsBytes int
	delta      workDelta
}

func (c *Chats) work(ctx context.Context, _ api.Owner, p workParams) (WorkChange, error) {
	var out builtWork
	err := c.workSnapshot(ctx, p, nil, &out)
	return out.change, err
}

func (c *Chats) watchWork(ctx context.Context, _ api.Owner, p workParams, snap *api.Snapshotter[WorkChange]) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	detail := liveFull
	if p.Brief {
		detail = liveBrief
	}
	var states [2]builtWork
	var last *builtWork
	var live liveWire
	for slot := 0; ; slot ^= 1 {
		next := &states[slot]
		if err := c.workSnapshot(ctx, p, last, next); err != nil {
			return api.None{}, err
		}
		if next.delta.incremental && snap.TakesPatch() {
			patch := newObjPatch()
			if *last.change.Head != *next.change.Head {
				patch.replace("head", patch.marshal(next.change.Head))
			}
			if next.delta.stepsChanged {
				mark, count := len(patch.buf), patch.count
				patch.key("steps")
				if !patch.steps(last.change.Steps, next.change.Steps, next.delta.steps) {
					patch.buf, patch.count = patch.buf[:mark], count
				}
			}
			was, now := last.change.Earlier, next.change.Earlier
			addsEarlier := patch.diff("earlier", patch.omitted(was, was == ""), patch.omitted(now, now == ""))
			if err := c.patchLive(&patch, &live, next.going, next.change.Head, detail); err != nil {
				return api.None{}, err
			}
			var order []string
			if addsEarlier && live.valid {
				order = []string{"head", "steps", "earlier", "live"}
			}
			raw, err := patch.finish(order)
			if err != nil {
				return api.None{}, err
			}
			if raw != nil {
				if err := snap.SendPatch(raw); err != nil {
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

		// A watch that waits on an idle turn lets go of its bodies; a going
		// run's next steps read them again if they have to.
		if next.going == nil {
			next.turnNodes, states[slot^1].turnNodes = map[id.Entry]*store.Node[Message]{}, nil
		}
		last = next
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// workSnapshot builds the next snapshot of key's turn into dst. Given last,
// the snapshot sent before, it builds on last where it can: when nothing
// moved, when the going run appended entries it holds in memory, or when the
// path only grew on the turn. Otherwise it reads the turn again.
func (c *Chats) workSnapshot(ctx context.Context, key workParams, last, dst *builtWork) error {
	detail := stepFull
	lDetail := liveFull
	if key.Brief {
		detail = stepBrief
		lDetail = liveBrief
	}

	if last != nil {
		var work *working
		if last.going != nil {
			work = c.workOf(last.going.ID)
		}
		moved := last.isLatest && nestedMoved(last.work, last.nestedGen, work)
		seq, _ := c.store.ChatSequence(key.Chat)
		if seq == last.sequence && !moved {
			*dst = *last
			dst.work = work
			dst.change.Live = nil
			dst.delta = workDelta{incremental: true}
			return nil
		}
		// Entries the going run appended are in memory while nothing else
		// moved the chat.
		if seq > last.sequence && work != nil && work == last.work && !moved && key.Before == "" {
			var buf [committedCap]*store.Node[Message]
			if chain, _, hit := c.committedSince(work, last.sequence, seq, buf[:0]); hit {
				if head, ok := continues(*last.change.Head, chain); ok && within(last.turn[len(last.turn)-1], chain) == len(chain) {
					*dst = *last
					dst.sequence = seq
					dst.change.Head = &head
					dst.change.Live = nil
					dst.delta = workDelta{incremental: true}
					if c.followWork(dst, chain, false, detail) {
						return nil
					}
				}
			}
		}
	}

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, key.Chat)
		if err != nil {
			return err
		}
		if last != nil && last.change.Head != nil && chat.Head != nil {
			added, err := readEntriesAfter(ctx, from, chat.ID, last.sequence, detail)
			if err != nil {
				return err
			}
			if chain, ok := chainAfter(*last.change.Head, *chat.Head, added); ok {
				*dst = *last
				dst.sequence = chat.Version()
				dst.change.Head = chat.Head
				dst.change.Live = nil
				dst.delta = workDelta{incremental: true}
				dst.going, dst.work, dst.nestedGen = nil, nil, 0
				if !last.isLatest {
					return nil
				}
				in := within(last.turn[len(last.turn)-1], chain)
				dst.isLatest = in == len(chain)
				chain = chain[:in]
				if dst.isLatest {
					run, live, err := store.LiveRun(ctx, from, chat.ID)
					if err != nil {
						return err
					}
					if live {
						dst.going, dst.work = &run, c.workOf(run.ID)
						dst.nestedGen = dst.work.gen()
					}
				}
				moved := nestedMoved(last.work, last.nestedGen, dst.work) || key.Before != ""
				if c.followWork(dst, chain, moved, detail) {
					return nil
				}
				cache := &bodyCache{held: dst.turnNodes, load: storeBodies(ctx, from, chat.ID, detail)}
				if dst.change.Steps, dst.change.Earlier, dst.stepsBytes, err = c.turnSteps(cache, dst.turn, dst.work, key.Before, detail); err != nil {
					return err
				}
				dst.turnNodes = cache.held
				dst.delta = workDelta{}
				return nil
			}
		}

		path, at, err := onPathTail(ctx, from, chat, key.Turn, "work.list")
		if err != nil {
			return err
		}
		end := turnEnd(path, at)
		*dst = builtWork{
			sequence:  chat.Version(),
			isLatest:  end == len(path),
			turn:      path[at:end],
			turnNodes: make(map[id.Entry]*store.Node[Message]),
		}
		if dst.isLatest {
			run, live, err := store.LiveRun(ctx, from, chat.ID)
			if err != nil {
				return err
			}
			if live {
				dst.going, dst.work = &run, c.workOf(run.ID)
				dst.nestedGen = dst.work.gen()
			}
		}
		cache := &bodyCache{held: dst.turnNodes, load: storeBodies(ctx, from, chat.ID, detail)}
		steps, earlier, used, err := c.turnSteps(cache, dst.turn, dst.work, key.Before, detail)
		if err != nil {
			return err
		}
		dst.turnNodes = cache.held
		dst.stepsBytes = used
		dst.change = WorkChange{Head: chat.Head, Steps: steps, Earlier: earlier}
		return nil
	})
	if err != nil {
		return err
	}
	if dst.going != nil && !dst.delta.incremental {
		dst.change.Live = c.snapshotLive(*dst.going, dst.change.Head, lDetail)
	}
	return nil
}

// followWork moves dst, a copy of the state it was built from, past chain,
// entries that followed its head on its turn, and reports whether its steps
// took them: not when they have to be read again, as when they moved inside,
// which nested says.
func (c *Chats) followWork(dst *builtWork, chain []*store.Node[Message], nested bool, detail stepDetail) bool {
	for _, node := range chain {
		dst.turn = append(dst.turn, store.Outlined{ID: node.ID, Parent: node.Parent, Run: node.Run, Number: node.Number, Role: string(node.Body.Role)})
		dst.turnNodes[node.ID] = node
	}
	if len(chain) == 0 && !nested {
		return true
	}
	if !nested {
		if steps, earlier, used, delta, ok := c.appendSteps(dst.change.Steps, dst.change.Earlier, dst.stepsBytes, chain, dst.work, detail); ok {
			dst.change.Steps, dst.change.Earlier, dst.stepsBytes = steps, earlier, used
			dst.delta.stepsChanged, dst.delta.steps = true, delta
			return true
		}
	}
	return false
}

// within is how many of chain's entries go on the turn whose last entry is
// last, before one opens the next turn.
func within(last store.Outlined, chain []*store.Node[Message]) int {
	run := last.Run
	for i, node := range chain {
		if node.Body.Role == RoleUser || node.Body.Role == RoleCompaction && node.Run != run {
			return i
		}
		run = node.Run
	}
	return len(chain)
}

// turnEnd returns where the turn that starts at path[at] ends: the place of
// the next turn's first entry, or len(path).
func turnEnd(path []store.Outlined, at int) int {
	end := at + 1
	for end < len(path) && !opensTurn(path, end) {
		end++
	}
	return end
}

// bodies reads the entries named by ids.
type bodies func(ids []id.Entry) ([]store.Node[Message], error)

// storeBodies reads chat's entries from the store, as detail asks.
func storeBodies(ctx context.Context, from store.Reader, chat id.Chat, detail stepDetail) bodies {
	return func(ids []id.Entry) ([]store.Node[Message], error) {
		return readEntries(ctx, from, chat, ids, detail)
	}
}

// bodyCache holds the entries read so far, and loads the rest with load.
type bodyCache struct {
	held map[id.Entry]*store.Node[Message]
	load bodies
}

// ensure loads the entries of ids that b doesn't hold yet.
func (b *bodyCache) ensure(ids []id.Entry) error {
	var missing []id.Entry
	for _, want := range ids {
		if _, ok := b.held[want]; !ok {
			missing = append(missing, want)
		}
	}
	if len(missing) == 0 {
		return nil
	}
	more, err := b.load(missing)
	if err != nil {
		return err
	}
	if b.held == nil {
		b.held = make(map[id.Entry]*store.Node[Message], len(more))
	}
	for i := range more {
		b.held[more[i].ID] = &more[i]
	}
	return nil
}

// stepScratch holds the buffers turnStepsInto reuses from one turn to the
// next.
type stepScratch struct {
	grouped [][]store.Outlined
	wanted  []id.Entry
	merged  []Step
}

// turnSteps returns the latest page of turn's steps before the step keyed
// before, or the latest when before is empty: the steps oldest first, the key
// of the first when older ones are left, and how many bytes they take.
// running is the going run, whose live calls the steps show. It returns a bad
// request error when no step is keyed before.
func (c *Chats) turnSteps(cache *bodyCache, turn []store.Outlined, running *working, before string, detail stepDetail) ([]Step, string, int, error) {
	var scratch stepScratch
	return c.turnStepsInto(cache, turn, running, before, detail, &scratch)
}

// turnStepsInto is turnSteps with buffers from s.
func (c *Chats) turnStepsInto(cache *bodyCache, turn []store.Outlined, running *working, before string, detail stepDetail, s *stepScratch) ([]Step, string, int, error) {
	grouped := s.grouped[:0]
	for i, entry := range turn {
		if i == 0 && Role(entry.Role) == RoleUser {
			continue
		}
		if Role(entry.Role) != RoleTool || len(grouped) == 0 {
			if len(grouped) < cap(grouped) {
				grouped = grouped[:len(grouped)+1]
				grouped[len(grouped)-1] = grouped[len(grouped)-1][:0]
			} else {
				grouped = append(grouped, nil)
			}
		}
		grouped[len(grouped)-1] = append(grouped[len(grouped)-1], entry)
	}
	s.grouped = grouped

	found, used, start := before == "", 0, len(grouped)
	var steps []Step
	var earlier string
	wanted := s.wanted[:0]
	merged := s.merged[:0]
	for start > 0 && earlier == "" {
		batch := grouped[max(0, start-8):start]
		start -= len(batch)

		wanted = wanted[:0]
		for _, group := range batch {
			for _, entry := range group {
				wanted = append(wanted, entry.ID)
			}
		}
		if err := cache.ensure(wanted); err != nil {
			return nil, "", 0, err
		}

		if cap(merged) < len(wanted)*2 {
			merged = make([]Step, 0, len(wanted)*2)
		} else {
			clear(merged)
			merged = merged[:0]
		}
		var calls map[string]int
		for _, group := range batch {
			for _, entry := range group {
				if node, ok := cache.held[entry.ID]; ok {
					c.stepInto(&merged, node, &calls, running, detail)
				}
			}
		}
		if steps == nil && len(merged) > 0 {
			steps = make([]Step, 0, len(merged))
		}
		for i := len(merged) - 1; i >= 0; i-- {
			next := &merged[i]
			if !found {
				found = next.Key == before
				continue
			}
			size := stepJSONSize(next)
			if len(steps) > 0 && used+size > pageBytes-envelope {
				earlier = steps[len(steps)-1].Key
				break
			}
			used += size
			steps = append(steps, *next)
		}
	}
	clear(merged)
	s.wanted = wanted[:0]
	s.merged = merged[:0]
	if !found {
		return nil, "", 0, apiErrf(api.CodeBadRequest, "work.list: the turn has no step %q; pass a page's earlier as before", before)
	}
	slices.Reverse(steps)
	if steps == nil {
		steps = []Step{}
	}
	return steps, earlier, used, nil
}

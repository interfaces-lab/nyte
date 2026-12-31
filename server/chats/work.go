package chats

import (
	"cmp"
	"context"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type StepKind string

const (
	StepText       StepKind = "text"
	StepThinking   StepKind = "thinking"
	StepTool       StepKind = "tool"
	StepCompaction StepKind = "compaction"
)

func (StepKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StepText, StepThinking, StepTool, StepCompaction}}
}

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
	Brief  bool     `json:"brief,omitzero" jsonschema:"read each turn's steps as work.list does with brief, and only those a chat draws of an ended turn before its latest: its delegates, canvases, questions and compactions, with a thinking step without text where others were left out, and the answer's step without its text; work.list has them all"`
}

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

type WorkChange struct {
	api.Object
	Head    *id.Entry `json:"head,omitzero"`
	Steps   []*Step   `json:"steps"`
	Earlier string    `json:"earlier,omitzero"`
	Live    *Live     `json:"live,omitzero"`
}

func (c *Chats) turns(ctx context.Context, _ api.Owner, p turnsParams) (Turns, error) {
	var answer Turns
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, p.Chat, p.Before, "turns.list")
		if err != nil {
			return err
		}
		if !opensTurn(path, at) {
			return apiErrf(api.CodeBadRequest, "turns.list: %s doesn't start a turn; pass a turn's id", p.Before)
		}
		detail := detailOf(p.Brief)
		paged, err := c.page(ctx, from, chat.ID, pathRange{path: path, end: at, detail: detail}, bodiesOf(ctx, from, chat.ID, detail))
		if err != nil {
			return err
		}
		runs, err := runsOn(ctx, from, path, paged.named())
		answer = Turns{Head: chat.Head, Turns: paged.turns, Runs: runs, Earlier: paged.earlier}
		return err
	})
	return answer, err
}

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

// onPathTail is onPath for an entry that is likely near the path's end.
func onPathTail(ctx context.Context, from store.Reader, found store.Chat, entry id.Entry, method string) ([]store.Outlined, int, error) {
	if found.Head != nil {
		tail, _, err := store.OutlineTail(ctx, from, found.ID, *found.Head, pageTurns)
		if err != nil {
			return nil, 0, err
		}
		if at := slices.IndexFunc(tail, func(on store.Outlined) bool { return on.ID == entry }); at >= 0 {
			return tail, at, nil
		}
	}
	_, path, at, err := onPath(ctx, from, found.ID, entry, method)
	return path, at, err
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

func (c *Chats) stepInto(dst *[]*Step, node *store.Node[Message], calls map[string]*Step, live *working, detail stepDetail) {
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
				said := &Step{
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
				called := &Step{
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
				calls[part.ID] = called
				*dst = append(*dst, called)
			}
		}
	case RoleTool:
		called := calls[message.Call]
		if called == nil {
			name, _ := harnessCall(message.Name, nil)
			view, _ := c.present(name, nil)
			called = &Step{
				CreatedAt: node.At,
				Sequence:  node.Sequence,
				Key:       "call:" + message.Call,
				Entry:     entry,
				Kind:      StepTool,
				Name:      name,
				Label:     name,
				Tool:      view,
			}
			calls[message.Call] = called
			*dst = append(*dst, called)
		}
		c.applyToolResult(called, node, detail)
	case RoleCompaction:
		text, whole := clip(spoken(*message), stepLimit)
		*dst = append(*dst, &Step{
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

func (c *Chats) applyToolResult(called *Step, node *store.Node[Message], detail stepDetail) {
	message := &node.Body
	result := node.ID
	called.Child = message.Child
	called.Result, called.Outcome = &result, cmp.Or(message.Outcome, OutcomeOK)
	called.EndedAt = node.At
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
	}
	called.Calls, called.MoreCalls = c.callViews(message.Calls, message.MoreCalls, detail)
}

// stepPage is the latest page of a turn's steps as the turn goes on. Only the
// steps of the agent's last message can still change, and only until its calls
// have their results: last holds the entries they are made from till then.
type stepPage struct {
	settled []*Step
	sizes   []int
	size    int
	older   bool
	last    []*store.Node[Message]
	open    []*Step
	shown   bool
}

// latestSteps reads a bit more than a page holds, so the page has a step to
// take back when one after it shrinks.
func (c *Chats) latestSteps(bodies *bodyCache, turn []store.Outlined, detail stepDetail) (stepPage, error) {
	at := len(turn) - 1
	for at > 0 && Role(turn[at].Role) == RoleTool {
		at--
	}
	if at == 0 && Role(turn[0].Role) == RoleUser {
		at = len(turn)
	}
	settled, earlier, err := c.turnSteps(bodies, turn[:at], nil, "", detail, stepBytes+stepBytes/4)
	if err != nil {
		return stepPage{}, err
	}
	page := stepPage{older: earlier != ""}
	page.settle(settled)
	for _, entry := range turn[at:] {
		if err := bodies.ensure([]id.Entry{entry.ID}); err != nil {
			return stepPage{}, err
		}
		page.last = append(page.last, bodies.held[entry.ID])
	}
	return page, nil
}

func (p *stepPage) settle(steps []*Step) {
	for _, step := range steps {
		size := stepJSONSize(step)
		p.sizes = append(p.sizes, size)
		p.size += size
	}
	p.settled = append(p.settled, steps...)
	if p.size <= 4*stepBytes {
		return
	}
	cut := 0
	for ; p.size > 2*stepBytes; cut++ {
		p.size -= p.sizes[cut]
	}
	p.settled, p.sizes, p.older = slices.Clone(p.settled[cut:]), slices.Clone(p.sizes[cut:]), true
}

func (p *stepPage) add(c *Chats, node *store.Node[Message], detail stepDetail) {
	if node.Body.Role != RoleTool || p.last == nil {
		p.show(c, nil, detail)
		p.settle(p.open)
		p.last, p.open = nil, nil
	}
	p.last, p.shown = append(slices.Clip(p.last), node), false
}

// show makes the steps that can still change, and says whether they did.
func (p *stepPage) show(c *Chats, running *working, detail stepDetail) (changed bool) {
	if p.last != nil {
		open := c.stepsOf(p.last, running, detail)
		if p.shown && reflect.DeepEqual(open, p.open) {
			return false
		}
		p.open, p.shown = open, false
		if !slices.ContainsFunc(open, func(step *Step) bool { return step.Kind == StepTool && step.Result == nil }) {
			p.last = nil
		}
	}
	changed, p.shown = !p.shown, true
	return changed
}

func (p *stepPage) page() (steps []*Step, earlier string) {
	at, used := len(p.settled)+len(p.open), 0
	for ; at > 0; at-- {
		size := 0
		if i := at - 1 - len(p.settled); i >= 0 {
			size = stepJSONSize(p.open[i])
		} else {
			size = p.sizes[at-1]
		}
		if used += size; used > stepBytes && used > size {
			break
		}
	}
	steps = slices.Concat(p.settled[min(at, len(p.settled)):], p.open[max(at-len(p.settled), 0):])
	if at > 0 || p.older {
		earlier = steps[0].Key
	}
	return steps, earlier
}

func (c *Chats) stepsOf(nodes []*store.Node[Message], running *working, detail stepDetail) []*Step {
	steps := []*Step{}
	calls := map[string]*Step{}
	for _, node := range nodes {
		c.stepInto(&steps, node, calls, running, detail)
	}
	return steps
}

func (c *Chats) runsInside(work *working) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(work.calls)+len(work.unsaved) > 0
}

func (c *Chats) runningInside(live *working, call string) ([]NestedCall, int, *id.Chat) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if running := live.calls[call]; running != nil && !running.direct {
		return slices.Clone(running.nest.calls), running.nest.more, running.child
	}
	return live.inside(call)
}

func (w *working) inside(call string) ([]NestedCall, int, *id.Chat) {
	kept := w.unsaved[call]
	if kept == nil {
		return nil, 0, nil
	}
	return slices.Clone(kept.calls), kept.more, kept.child
}

func (c *Chats) callViews(calls []NestedCall, more int, detail stepDetail) ([]CallView, int) {
	shown := calls[:min(len(calls), stepCalls)]
	var views []CallView
	for _, call := range shown {
		if detail == stepBrief {
			tool, ok := c.toolView(call.Name)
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
			from, _ := tail(call.Text, callBytes)
			cv.Text = call.Text[from:]
		}
		views = append(views, cv)
	}
	if detail == stepBrief {
		return views, 0
	}
	return views, more + len(calls) - len(shown)
}

func (c *Chats) work(ctx context.Context, _ api.Owner, p workParams) (WorkChange, error) {
	var change WorkChange
	var going *store.Run
	detail := detailOf(p.Brief)
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}
		path, at, err := onPathTail(ctx, from, chat, p.Turn, "work.list")
		if err != nil {
			return err
		}
		change.Head = chat.Head
		end := turnEnd(path, at)
		var running *working
		if end == len(path) {
			if going, err = liveRun(ctx, from, chat.ID); err != nil {
				return err
			}
			if going != nil {
				running = c.workOf(going.ID)
			}
		}
		bodies := bodiesOf(ctx, from, chat.ID, detail)
		change.Steps, change.Earlier, err = c.turnSteps(bodies, path[at:end], running, p.Before, detail, stepBytes)
		return err
	})
	if err == nil && going != nil {
		change.Live = c.snapshotLive(*going, change.Head, detail)
	}
	return change, err
}

// watchWork shows a turn as the chat's view has it, and reads a page the view
// doesn't hold each time the chat moves.
func (c *Chats) watchWork(ctx context.Context, _ api.Owner, p workParams, snap *api.Snapshotter[WorkChange]) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()
	v, _, leave := c.viewOf(p.Chat, detailOf(p.Brief))
	defer leave()

	var read store.Sequence
	for {
		chat, err := v.whole(ctx)
		if err != nil {
			return api.None{}, err
		}
		at := slices.IndexFunc(chat.Turns, func(turn Turn) bool { return turn.ID == p.Turn })
		switch {
		case at >= 0 && p.Before == "":
			work := WorkChange{Head: chat.Head, Steps: chat.Turns[at].Steps, Earlier: chat.Turns[at].Earlier}
			if at == len(chat.Turns)-1 {
				work.Live = chat.Live
			}
			err = snap.Send(work)
		case read != chat.Sequence || at == len(chat.Turns)-1:
			var work WorkChange
			if work, err = c.work(ctx, api.Owner{}, p); err == nil {
				err = snap.Send(work)
			}
			read = chat.Sequence
		}
		if err != nil {
			return api.None{}, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func turnEnd(path []store.Outlined, at int) int {
	end := at + 1
	for end < len(path) && !opensTurn(path, end) {
		end++
	}
	return end
}

// bodyCache reads each entry of a chat once.
type bodyCache struct {
	held map[id.Entry]*store.Node[Message]
	load func(ids []id.Entry) ([]store.Node[Message], error)
}

func bodiesOf(ctx context.Context, from store.Reader, chat id.Chat, detail stepDetail) *bodyCache {
	return &bodyCache{held: map[id.Entry]*store.Node[Message]{}, load: func(ids []id.Entry) ([]store.Node[Message], error) {
		return readEntries(ctx, from, chat, ids, detail)
	}}
}

func (b *bodyCache) ensure(ids []id.Entry) error {
	missing := slices.DeleteFunc(slices.Clone(ids), func(entry id.Entry) bool { return b.held[entry] != nil })
	more, err := b.load(missing)
	for i := range more {
		b.held[more[i].ID] = &more[i]
	}
	return err
}

// turnSteps makes the page of a turn's steps that ends before the step before
// names, or with the turn's last, and holds at most budget bytes of them.
func (c *Chats) turnSteps(bodies *bodyCache, turn []store.Outlined, running *working, before string, detail stepDetail, budget int) (steps []*Step, earlier string, err error) {
	var grouped [][]store.Outlined
	for i, entry := range turn {
		if i == 0 && Role(entry.Role) == RoleUser {
			continue
		}
		if Role(entry.Role) != RoleTool || len(grouped) == 0 {
			grouped = append(grouped, nil)
		}
		grouped[len(grouped)-1] = append(grouped[len(grouped)-1], entry)
	}

	steps = []*Step{}
	found, used := before == "", 0
	for end := len(grouped); end > 0 && earlier == ""; end -= stepGroups {
		batch := slices.Concat(grouped[max(0, end-stepGroups):end]...)
		wanted := make([]id.Entry, len(batch))
		for i, entry := range batch {
			wanted[i] = entry.ID
		}
		if err := bodies.ensure(wanted); err != nil {
			return nil, "", err
		}
		nodes := make([]*store.Node[Message], len(batch))
		for i, entry := range batch {
			nodes[i] = bodies.held[entry.ID]
		}
		for _, step := range slices.Backward(c.stepsOf(nodes, running, detail)) {
			if !found {
				found = step.Key == before
				continue
			}
			size := stepJSONSize(step)
			if len(steps) > 0 && used+size > budget {
				earlier = steps[len(steps)-1].Key
				break
			}
			used += size
			steps = append(steps, step)
		}
	}
	if !found {
		return nil, "", apiErrf(api.CodeBadRequest, "work.list: the turn has no step %q; pass a page's earlier as before", before)
	}
	slices.Reverse(steps)
	return steps, earlier, nil
}

package chats

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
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
	More      int            `json:"more_edits,omitzero"`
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
	Steps   []Step    `json:"steps"`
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
		turns, named, earlier, err := page(ctx, from, chat.ID, path, at, id.Entry{})
		if err != nil {
			return err
		}
		if err := c.stepTurns(ctx, from, chat.ID, path, turns, nil, p.Brief); err != nil {
			return err
		}
		runs, err := runsOn(ctx, from, path, named)
		answer = Turns{Head: chat.Head, Turns: turns, Runs: runs, Earlier: earlier}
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

func (c *Chats) step(entry id.Entry, message Message, calls map[string]Step, live *working) []Step {
	switch message.Role {
	case RoleAssistant:
		var steps []Step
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
				said := Step{Key: fmt.Sprintf("%s:%d", entry, i), Entry: entry, Kind: kind, Text: text, Clipped: whole}
				if at := slices.IndexFunc(message.Spans, func(span Span) bool { return span.Part == i }); at >= 0 {
					said.StartedAt, said.EndedAt = message.Spans[at].Start, message.Spans[at].End
				}
				steps = append(steps, said)
			case PartToolCall:
				view, line := c.present(part.Name, part.Input)
				called := Step{Key: "call:" + part.ID, Entry: entry, Kind: StepTool, Name: part.Name, Label: line, Tool: view}
				if len(part.Input) <= stepLimit {
					called.Input = part.Input
				}
				if live != nil {
					var calls []NestedCall
					var more int
					calls, more, called.Child = c.runningInside(live, part.ID)
					called.Calls, called.MoreCalls = c.callViews(calls, more)
				}
				calls[part.ID] = called
				steps = append(steps, called)
			}
		}
		return steps
	case RoleTool:
		called, ok := calls[message.Call]
		if !ok {
			view, _ := c.present(message.Name, nil)
			called = Step{Key: "call:" + message.Call, Entry: entry, Kind: StepTool, Name: message.Name, Label: message.Name, Tool: view}
		}
		result := entry
		called.Child = message.Child
		called.Result, called.Outcome = &result, cmp.Or(message.Outcome, OutcomeOK)
		called.Text, called.Clipped = clip(spoken(message), stepLimit)
		called.Edits, called.More, called.Images = nil, 0, nil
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
		called.Calls, called.MoreCalls = c.callViews(message.Calls, message.MoreCalls)
		calls[message.Call] = called
		return []Step{called}
	case RoleCompaction:
		text, whole := clip(spoken(message), stepLimit)
		return []Step{{Key: entry.String(), Entry: entry, Kind: StepCompaction, Text: text, Clipped: whole}}
	}
	return nil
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

func (c *Chats) callViews(calls []NestedCall, more int) ([]CallView, int) {
	if len(calls) == 0 {
		return nil, more
	}
	shown := calls[:min(len(calls), stepCalls)]
	views := make([]CallView, len(shown))
	for i, call := range shown {
		view, line := c.present(call.Name, call.Input)
		views[i] = CallView{ID: call.ID, Name: call.Name, Label: line, Tool: view, Outcome: call.Outcome, Child: call.Child, CreatedAt: call.At}
		if len(call.Input) <= callBytes {
			views[i].Input = call.Input
		}
		if call.Outcome != OutcomeOK {
			from, _ := tail([]byte(call.Text), callBytes)
			views[i].Text = call.Text[from:]
		}
	}
	return views, more + len(calls) - len(shown)
}

func (c *Chats) work(ctx context.Context, _ api.Owner, p workParams) (WorkChange, error) {
	return c.workSnapshot(ctx, p)
}

func (c *Chats) watchWork(ctx context.Context, _ api.Owner, p workParams, emit func(WorkChange) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	return follow(ctx, changed, func(ctx context.Context) (WorkChange, error) { return c.workSnapshot(ctx, p) }, emit)
}

func (c *Chats) workSnapshot(ctx context.Context, key workParams) (WorkChange, error) {
	var change WorkChange
	var going *store.Run
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, key.Chat, key.Turn, "work.list")
		if err != nil {
			return err
		}
		end := turnEnd(path, at)

		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		var running *working
		if live && end == len(path) {
			going = &run
			running = c.workOf(run.ID)
		}

		steps, earlier, err := c.turnSteps(storeBodies(ctx, from, chat.ID), path[at:end], running, key.Before, key.Brief)
		if err != nil {
			return err
		}
		change = WorkChange{Head: chat.Head, Steps: steps, Earlier: earlier}
		return nil
	})
	if err != nil {
		return WorkChange{}, err
	}
	if going != nil {
		detail := liveFull
		if key.Brief {
			detail = liveInputs
		}
		change.Live = c.snapshotLive(*going, change.Head, detail)
	}
	return change, nil
}

func turnEnd(path []store.Outlined, at int) int {
	end := at + 1
	for end < len(path) && !opensTurn(path, end) {
		end++
	}
	return end
}

type bodies func(ids []id.Entry) ([]store.Node[Message], error)

func storeBodies(ctx context.Context, from *store.Snapshot, chat id.Chat) bodies {
	return func(ids []id.Entry) ([]store.Node[Message], error) {
		return store.EntriesByID[Message](ctx, from, chat, ids)
	}
}

func (c *Chats) turnSteps(read bodies, turn []store.Outlined, running *working, before string, brief bool) ([]Step, string, error) {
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

	found, used, start := before == "", 0, len(grouped)
	var steps []Step
	var earlier string
	var size countWriter
	for start > 0 && earlier == "" {
		batch := grouped[max(0, start-8):start]
		start -= len(batch)

		var wanted []id.Entry
		for _, group := range batch {
			for _, entry := range group {
				wanted = append(wanted, entry.ID)
			}
		}
		nodes, readErr := read(wanted)
		if readErr != nil {
			return nil, "", readErr
		}
		bodies := make(map[id.Entry]store.Node[Message], len(nodes))
		for _, node := range nodes {
			bodies[node.ID] = node
		}

		var merged []Step
		byKey := map[string]int{}
		calls := map[string]Step{}
		for _, group := range batch {
			for _, entry := range group {
				for _, s := range c.step(entry.ID, bodies[entry.ID].Body, calls, running) {
					s.CreatedAt, s.Sequence = bodies[s.Entry].At, bodies[s.Entry].Sequence
					if s.Result != nil {
						s.EndedAt = bodies[*s.Result].At
					}
					if idx, ok := byKey[s.Key]; ok {
						merged[idx] = s
						continue
					}
					byKey[s.Key] = len(merged)
					merged = append(merged, s)
				}
			}
		}
		for _, next := range slices.Backward(merged) {
			if !found {
				found = next.Key == before
				continue
			}
			if brief && next.Kind == StepTool {
				// A transcript draws a call by what it was and how it
				// ended, and the calls inside it that delegate as
				// subagents.
				var delegating []CallView
				for _, call := range next.Calls {
					if call.Tool != nil && call.Tool.Kind == ToolDelegate {
						delegating = append(delegating, call)
					}
				}
				next.Text, next.Clipped, next.Edits, next.More, next.Images, next.Calls, next.MoreCalls = "", 0, nil, 0, nil, delegating, 0
			}
			size = 0
			if marshalErr := json.MarshalWrite(&size, next); marshalErr != nil {
				return nil, "", marshalErr
			}
			if len(steps) > 0 && used+int(size) > pageBytes-envelope {
				earlier = steps[len(steps)-1].Key
				break
			}
			used += int(size)
			steps = append(steps, next)
		}
	}
	if !found {
		return nil, "", apiErrf(api.CodeBadRequest, "work.list: the turn has no step %q; pass a page's earlier as before", before)
	}
	slices.Reverse(steps)
	if steps == nil {
		steps = []Step{}
	}
	return steps, earlier, nil
}

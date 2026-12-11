package chats

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"slices"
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
}

type EditView struct {
	Path    string     `json:"path"`
	Status  EditStatus `json:"status"`
	Added   int        `json:"added"`
	Removed int        `json:"removed"`
}

type turnsParams struct {
	api.Object
	Chat   id.Chat  `json:"chat"`
	Before id.Entry `json:"before"`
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
}

type WorkChange struct {
	api.Object
	Head    *id.Entry `json:"head,omitzero"`
	Steps   []Step    `json:"steps"`
	Earlier string    `json:"earlier,omitzero"`
	Live    *Live     `json:"live,omitzero"`

	raw jsontext.Value
}

func (c WorkChange) EncodedJSON() jsontext.Value { return c.raw }

func (c WorkChange) MarshalJSONTo(enc *jsontext.Encoder) error {
	if len(c.raw) > 0 {
		return enc.WriteValue(c.raw)
	}
	type plain WorkChange
	return json.MarshalEncode(enc, plain(c))
}

func (c *Chats) turns(ctx context.Context, _ api.Owner, p turnsParams) (Turns, error) {
	var answer Turns
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, p.Chat, p.Before, "turns.list")
		if err != nil {
			return err
		}
		if Role(path[at].Role) != RoleUser {
			return apiErrf(api.CodeBadRequest, "turns.list: %s doesn't start a turn; pass a turn's id", p.Before)
		}
		turns, named, earlier, err := page(ctx, from, chat.ID, path, at, id.Entry{})
		if err != nil {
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

func (c *Chats) step(entry id.Entry, message Message, calls map[string]Step) []Step {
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
				steps = append(steps, Step{Key: fmt.Sprintf("%s:%d", entry, i), Entry: entry, Kind: kind, Text: text, Clipped: whole})
			case PartToolCall:
				view, line := c.present(part.Name, part.Input)
				called := Step{Key: "call:" + part.ID, Entry: entry, Kind: StepTool, Name: part.Name, Label: line, Tool: view}
				if len(part.Input) <= stepLimit {
					called.Input = part.Input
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
		called.Edits, called.More = nil, 0
		paths := cardBytes
		for i, edit := range message.Edits {
			if paths -= jsonSize(edit.Path) + 40; i == stepEdits || paths < 0 {
				called.More = len(message.Edits) - i
				break
			}
			called.Edits = append(called.Edits, EditView{Path: edit.Path, Status: edit.Status, Added: edit.Added, Removed: edit.Removed})
		}
		calls[message.Call] = called
		return []Step{called}
	case RoleCompaction:
		text, whole := clip(spoken(message), stepLimit)
		return []Step{{Key: entry.String(), Entry: entry, Kind: StepCompaction, Text: text, Clipped: whole}}
	}
	return nil
}

func (c *Chats) work(ctx context.Context, _ api.Owner, p workParams) (WorkChange, error) {
	raw, err := c.workSnapshot(ctx, workKey{chat: p.Chat, turn: p.Turn, before: p.Before})
	if err != nil {
		return WorkChange{}, err
	}
	return WorkChange{raw: raw}, nil
}

func (c *Chats) watchWork(ctx context.Context, _ api.Owner, p workParams, emit func(WorkChange) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	key := workKey{chat: p.Chat, turn: p.Turn, before: p.Before}
	var last jsontext.Value
	for {
		raw, err := c.workSnapshot(ctx, key)
		if err != nil {
			return api.None{}, err
		}
		if !sameBytes(raw, last) {
			last = raw
			if emitErr := emit(WorkChange{raw: raw}); emitErr != nil {
				return api.None{}, emitErr
			}
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (c *Chats) workSnapshot(ctx context.Context, key workKey) (jsontext.Value, error) {
	raw, _, err := c.snapshots.work.get(ctx, c, key, func(ctx context.Context) (*liveEntry, error) {
		return c.buildWorkBase(ctx, key)
	})
	return raw, err
}

func (c *Chats) buildWorkBase(ctx context.Context, key workKey) (*liveEntry, error) {
	var cursor store.Sequence
	var change WorkChange
	var liveID *id.Run
	var liveHead *id.Entry
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, key.chat, key.turn, "work.list")
		if err != nil {
			return err
		}
		cursor, err = from.Position(ctx)
		if err != nil {
			return err
		}

		end := at + 1
		for end < len(path) && Role(path[end].Role) != RoleUser {
			end++
		}
		turn := path[at:end]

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

		found, used, start := key.before == "", 0, len(grouped)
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
			read, readErr := store.EntriesByID[Message](ctx, from, chat.ID, wanted)
			if readErr != nil {
				return readErr
			}
			bodies := make(map[id.Entry]store.Node[Message], len(read))
			for _, node := range read {
				bodies[node.ID] = node
			}

			var merged []Step
			byKey := map[string]int{}
			calls := map[string]Step{}
			for _, group := range batch {
				for _, entry := range group {
					for _, s := range c.step(entry.ID, bodies[entry.ID].Body, calls) {
						s.CreatedAt = bodies[s.Entry].At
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
					found = next.Key == key.before
					continue
				}
				size = 0
				if marshalErr := json.MarshalWrite(&size, next); marshalErr != nil {
					return marshalErr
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
			return apiErrf(api.CodeBadRequest, "work.list: the turn has no step %q; pass a page's earlier as before", key.before)
		}
		slices.Reverse(steps)
		if steps == nil {
			steps = []Step{}
		}

		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		change = WorkChange{Head: chat.Head, Steps: steps, Earlier: earlier}
		liveHead = chat.Head
		if live && end == len(path) {
			liveID = &run.ID
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(change)
	if err != nil {
		return nil, err
	}
	return &liveEntry{seq: cursor, baseRaw: raw, liveRun: liveID, liveHead: liveHead}, nil
}

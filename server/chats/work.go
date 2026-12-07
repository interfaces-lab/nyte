package chats

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strings"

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

// Step is one piece of a turn's work. Key names it: the entry and the part's
// place in it, or "call:" and a tool call's ID. Entry is the message it is
// part of; the turn's answer is its last step. Text
// is the text, thinking or summary, or a tool's output, at most 2 KB of it;
// Clipped is its whole length when it was cut, and entries.read reads entry,
// or a tool's result, whole. A tool step has Name and Label, a line saying
// what the call does, and once its result has landed Result, Outcome and
// the files it wrote: up to 20, and 2 KB of their paths, with More saying
// how many more there are.
type Step struct {
	Key     string     `json:"key"`
	Entry   id.Entry   `json:"entry"`
	Kind    StepKind   `json:"kind"`
	Text    string     `json:"text,omitzero"`
	Clipped int        `json:"clipped,omitzero"`
	Name    string     `json:"name,omitzero"`
	Label   string     `json:"label,omitzero"`
	Result  *id.Entry  `json:"result,omitzero"`
	Outcome Outcome    `json:"outcome,omitzero"`
	Edits   []EditView `json:"edits,omitzero"`
	More    int        `json:"more_edits,omitzero"`
}

// EditView is an edit record as a step shows it: the start of its patch,
// and PatchClipped the patch's whole length when it was cut.
type EditView struct {
	Path         string     `json:"path"`
	Status       EditStatus `json:"status"`
	Added        int        `json:"added"`
	Removed      int        `json:"removed"`
	Patch        string     `json:"patch,omitzero"`
	PatchClipped int        `json:"patch_clipped,omitzero"`
}

type turnsParams struct {
	api.Object

	Chat   id.Chat  `json:"chat"`
	Before id.Entry `json:"before"`
}

// Turns is a page of a chat's turns.
type Turns struct {
	api.Object

	Head    *id.Entry `json:"head,omitzero"`
	Turns   []Turn    `json:"turns"`
	Runs    []RunView `json:"runs"`
	Earlier *id.Entry `json:"earlier,omitzero"`
}

type entryParams struct {
	api.Object

	Chat  id.Chat  `json:"chat"`
	Entry id.Entry `json:"entry"`
}

type workParams struct {
	api.Object

	Chat   id.Chat  `json:"chat"`
	Turn   id.Entry `json:"turn"`
	Before string   `json:"before,omitzero"`
}

// WorkChange brings a watcher of one turn's work up to date. A snapshot is
// the turn's latest page of steps: replace what you hold. A later event
// carries the steps that changed: replace those you hold with the same key
// and add the others in order. Live is as turns.watch has it, with all its
// text, and only while the turn is the chat's latest.
type WorkChange struct {
	api.Object

	Snapshot bool      `json:"snapshot,omitzero"`
	Head     *id.Entry `json:"head,omitzero"`
	Steps    []Step    `json:"steps,omitzero"`
	Earlier  string    `json:"earlier,omitzero"`
	Live     *Live     `json:"live,omitzero"`
}

// turns reads the page of turns before one on the chat's path.
func (c *Chats) turns(ctx context.Context, _ api.Owner, p turnsParams) (Turns, error) {
	var answer Turns

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, p.Chat, p.Before, "turns.list")
		if err != nil {
			return err
		}

		if Role(path[at].Role) != RoleUser {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("turns.list: %s doesn't start a turn; pass a turn's id", p.Before)}
		}

		turns, _, earlier, err := page(ctx, from, chat.ID, path, at)
		if err != nil {
			return err
		}

		named := make([]id.Run, len(turns))
		for i, turn := range turns {
			named[i] = turn.Run
		}

		runs, err := runsOn(ctx, from, path, named)
		answer = Turns{Head: chat.Head, Turns: turns, Runs: runs, Earlier: earlier}

		return err
	})

	return answer, err
}

// onPath reads the chat's path and where on it entry is. An entry that isn't
// on it, as after the chat was edited or moved, is refused as a conflict.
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
		return found, nil, 0, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s: %s isn't on the chat's path; it was edited or moved since, so read it again", method, entry)}
	}

	return found, path, at, nil
}

// entry reads one entry whole, without what only a provider reads back.
func (c *Chats) entry(ctx context.Context, _ api.Owner, p entryParams) (entryResult, error) {
	node, found, err := store.Lookup[Message](ctx, c.store, p.Entry)
	if err != nil {
		return entryResult{}, err
	}

	if !found || node.Chat != p.Chat {
		return entryResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("entries.read: chat %s has no entry %s", p.Chat, p.Entry)}
	}

	read := entryFrom(node)
	read.Message.Parts = slices.Clone(read.Message.Parts)

	for i := range read.Message.Parts {
		read.Message.Parts[i].Signature = ""
	}

	return entryResult{Entry: read}, nil
}

// segment is a turn's entries on the path: from its message up to the next.
func segment(path []store.Outlined, at int) []store.Outlined {
	end := at + 1
	for end < len(path) && Role(path[end].Role) != RoleUser {
		end++
	}

	return path[at:end]
}

// groups splits a turn's work into what each of the assistant's messages
// and compactions brought: the message and the results of its calls.
func groups(turn []store.Outlined) [][]store.Outlined {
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

	return grouped
}

// step makes the steps one entry brings. A tool result fills in the step of
// its call, which calls holds by the call's ID.
func step(entry id.Entry, message Message, calls map[string]Step) []Step {
	switch message.Role {
	case RoleAssistant:
		var steps []Step

		for i, part := range message.Parts {
			key := fmt.Sprintf("%s:%d", entry, i)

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
				steps = append(steps, Step{Key: key, Entry: entry, Kind: kind, Text: text, Clipped: whole})
			case PartToolCall:
				called := Step{Key: "call:" + part.ID, Entry: entry, Kind: StepTool, Name: part.Name, Label: label(part.Name, part.Input)}
				calls[part.ID] = called
				steps = append(steps, called)
			}
		}

		return steps
	case RoleTool:
		called, ok := calls[message.Call]
		if !ok {
			called = Step{Key: "call:" + message.Call, Entry: entry, Kind: StepTool, Name: message.Name, Label: message.Name}
		}

		result := entry
		called.Result, called.Outcome = &result, cmp.Or(message.Outcome, OutcomeOK)
		called.Text, called.Clipped = clip(spoken(message), stepLimit)
		called.Edits, called.More = nil, 0
		paths, patches := cardBytes, stepLimit

		for i, edit := range message.Edits {
			if paths -= jsonSize(edit.Path) + 40; i == stepEdits || paths < 0 {
				called.More = len(message.Edits) - i

				break
			}

			shown := EditView{Path: edit.Path, Status: edit.Status, Added: edit.Added, Removed: edit.Removed}
			shown.Patch, shown.PatchClipped = clip(edit.Patch, max(patches, 0))
			patches -= jsonSize(shown.Patch)

			called.Edits = append(called.Edits, shown)
		}

		calls[message.Call] = called

		return []Step{called}
	case RoleCompaction:
		text, whole := clip(spoken(message), stepLimit)

		return []Step{{Key: entry.String(), Entry: entry, Kind: StepCompaction, Text: text, Clipped: whole}}
	}

	return nil
}

// merge folds the steps a tool result filled in into the step of its call,
// so each key shows once.
func merge(steps []Step) []Step {
	at := map[string]int{}

	var merged []Step

	for _, s := range steps {
		if i, ok := at[s.Key]; ok {
			merged[i] = s

			continue
		}

		at[s.Key] = len(merged)
		merged = append(merged, s)
	}

	return merged
}

// workPage reads the steps of a turn's work before the one keyed before, or
// its latest ones, until they fill a page. earlier is the key of the first
// step sent when older ones are left.
func workPage(ctx context.Context, from store.Reader, chat id.Chat, turn []store.Outlined, before string) (steps []Step, earlier string, err error) {
	grouped := groups(turn)

	found := before == ""
	used := 0
	start := len(grouped)

	var taken []Step

	// Steps are made a few messages at a time, newest first; a message and
	// its calls' results always come in one batch.
	for start > 0 {
		batch := grouped[max(0, start-8):start]
		start -= len(batch)

		var wanted []id.Entry

		for _, group := range batch {
			for _, entry := range group {
				wanted = append(wanted, entry.ID)
			}
		}

		read, err := store.EntriesByID[Message](ctx, from, chat, wanted)
		if err != nil {
			return nil, "", err
		}

		bodies := make(map[id.Entry]Message, len(read))
		for _, node := range read {
			bodies[node.ID] = node.Body
		}

		var made []Step

		calls := map[string]Step{}

		for _, group := range batch {
			for _, entry := range group {
				made = append(made, step(entry.ID, bodies[entry.ID], calls)...)
			}
		}

		made = merge(made)

		for _, next := range slices.Backward(made) {
			if !found {
				found = next.Key == before

				continue
			}

			encoded, err := json.Marshal(next)
			if err != nil {
				return nil, "", err
			}

			if len(taken) > 0 && used+len(encoded) > pageBytes-envelope {
				slices.Reverse(taken)

				return taken, taken[0].Key, nil
			}

			used += len(encoded)
			taken = append(taken, next)
		}
	}

	if !found {
		return nil, "", &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("work.list: the turn has no step %q; pass a page's earlier as before", before)}
	}

	slices.Reverse(taken)

	if taken == nil {
		taken = []Step{}
	}

	return taken, "", nil
}

func (c *Chats) work(ctx context.Context, _ api.Owner, p workParams) (WorkChange, error) {
	change, _, err := c.nextWork(ctx, &workFollower{chat: p.Chat, turn: p.Turn, before: p.Before})

	return change, err
}

func (c *Chats) watchWork(ctx context.Context, _ api.Owner, p workParams, emit func(WorkChange) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	following := &workFollower{chat: p.Chat, turn: p.Turn, before: p.Before}

	for {
		change, send, err := c.nextWork(ctx, following)
		if err != nil {
			return api.None{}, err
		}

		if send {
			if err := emit(change); err != nil {
				return api.None{}, err
			}
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// workFollower is what one watcher of a turn's work has been sent.
type workFollower struct {
	chat   id.Chat
	turn   id.Entry
	before string

	since    store.Sequence
	sentOnce bool
	head     *id.Entry
	calls    map[string]Step

	// shown holds the keys of the steps the watcher was sent. A result for
	// a call it wasn't sent, on a page it didn't read, isn't sent: it is on
	// that page when the watcher reads it.
	shown map[string]bool

	// closed says a message has started the next turn, so nothing more
	// lands in this one.
	closed bool

	hasLive  bool
	liveRun  id.Run
	liveHead *id.Entry
	live     sent
}

func (c *Chats) nextWork(ctx context.Context, following *workFollower) (WorkChange, bool, error) {
	if following.sentOnce && c.store.Seq() == following.since {
		if !following.hasLive {
			return WorkChange{}, false, nil
		}

		live, next, changed := c.deltaLiveFor(following.liveRun, following.liveHead, following.live)
		following.live = next
		if !changed {
			return WorkChange{}, false, nil
		}

		return WorkChange{Live: live}, true, nil
	}

	var change WorkChange

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, following.chat)
		if err != nil {
			return err
		}

		cursor, err := from.Position(ctx)
		if err != nil {
			return err
		}

		if following.sentOnce {
			change, err = c.workChanges(ctx, from, chat, following)
		} else {
			change, err = c.workWhole(ctx, from, chat, following)
		}

		if err != nil {
			return err
		}

		change.Head = chat.Head

		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		had := following.live
		if change.Snapshot {
			had = sent{}
		}

		following.live = sent{}
		following.hasLive = live && !following.closed
		following.liveRun = run.ID
		following.liveHead = chat.Head

		if following.hasLive {
			change.Live, following.live = c.snapshotLiveFor(run.ID, chat.Head, had)
		}

		following.since, following.sentOnce, following.head = cursor, true, chat.Head

		return nil
	})

	return change, true, err
}

func (c *Chats) workWhole(ctx context.Context, from store.Reader, chat store.Chat, following *workFollower) (WorkChange, error) {
	_, path, at, err := onPath(ctx, from, chat.ID, following.turn, "work.list")
	if err != nil {
		return WorkChange{}, err
	}

	turn := segment(path, at)

	steps, earlier, err := workPage(ctx, from, chat.ID, turn, following.before)
	if err != nil {
		return WorkChange{}, err
	}

	following.calls, following.shown = map[string]Step{}, map[string]bool{}

	for _, s := range steps {
		following.shown[s.Key] = true

		if call, ok := strings.CutPrefix(s.Key, "call:"); ok {
			following.calls[call] = s
		}
	}

	following.closed = at+len(turn) < len(path)

	return WorkChange{Snapshot: true, Steps: steps, Earlier: earlier}, nil
}

// workChanges reads the steps that landed in the turn since the watcher's
// last event. When the chat's path no longer continues the one the watcher
// holds, the turn is read again, or refused once it is off the path.
func (c *Chats) workChanges(ctx context.Context, from store.Reader, chat store.Chat, following *workFollower) (WorkChange, error) {
	landed, err := store.EntriesAfter[Message](ctx, from, chat.ID, following.since)
	if err != nil {
		return WorkChange{}, err
	}

	byID := make(map[id.Entry]store.Node[Message], len(landed))
	for _, node := range landed {
		byID[node.ID] = node
	}

	var chain []store.Node[Message]

	at := chat.Head
	for at != nil {
		node, ok := byID[*at]
		if !ok {
			break
		}

		chain = append(chain, node)
		at = node.Parent
	}

	if !samePlace(at, following.head) || len(chain) != len(landed) {
		following.before = ""

		return c.workWhole(ctx, from, chat, following)
	}

	slices.Reverse(chain)

	change := WorkChange{}

	if following.closed {
		return change, nil
	}

	for _, node := range chain {
		if node.Body.Role == RoleUser {
			following.closed = true

			break
		}

		if node.Body.Role == RoleTool {
			if err := c.recall(ctx, from, chat, following, node.Body.Call); err != nil {
				return WorkChange{}, err
			}

			if called := step(node.ID, node.Body, following.calls); following.shown["call:"+node.Body.Call] {
				change.Steps = append(change.Steps, called...)
			}

			continue
		}

		for _, made := range step(node.ID, node.Body, following.calls) {
			following.shown[made.Key] = true
			change.Steps = append(change.Steps, made)
		}
	}

	change.Steps = merge(change.Steps)

	return change, nil
}

// recall finds the step of a call the watcher wasn't sent, as on a page it
// didn't read, so its result fills in the call's own step.
func (c *Chats) recall(ctx context.Context, from store.Reader, chat store.Chat, following *workFollower, call string) error {
	if _, ok := following.calls[call]; ok {
		return nil
	}

	_, path, at, err := onPath(ctx, from, chat.ID, following.turn, "work.watch")
	if err != nil {
		return err
	}

	for _, entry := range slices.Backward(segment(path, at)) {
		if Role(entry.Role) != RoleAssistant {
			continue
		}

		read, err := store.EntriesByID[Message](ctx, from, chat.ID, []id.Entry{entry.ID})
		if err != nil || len(read) == 0 {
			return err
		}

		if slices.ContainsFunc(read[0].Body.Parts, func(part Part) bool { return part.Type == PartToolCall && part.ID == call }) {
			step(entry.ID, read[0].Body, following.calls)

			return nil
		}
	}

	return nil
}

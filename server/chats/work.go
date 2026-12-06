package chats

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"fmt"
	"slices"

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
// place in it, or a tool call's ID. Entry is the message it is part of. Text
// is the text, thinking or summary, or a tool's output, at most 2 KB of it;
// Clipped is its whole length when it was cut, and chats.entry reads entry,
// or a tool's result, whole. A tool step has Name and Label, a line saying
// what the call does, and once its result has landed Result, Outcome and
// the files it wrote.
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
}

// EditView is an edit record as a step shows it.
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

	Chat   id.Chat   `json:"chat"`
	Turn   id.Entry  `json:"turn"`
	Before *id.Entry `json:"before,omitzero"`
}

// WorkChange brings a watcher of one turn's work up to date. A snapshot is
// the turn's latest page of steps: replace what you hold. A later event
// carries the steps that changed: replace those you hold with the same key
// and add the others in order. Live is as chats.watch has it, with all its
// text, and only while the turn is the chat's latest.
type WorkChange struct {
	api.Object

	Cursor   store.Sequence `json:"cursor"`
	Snapshot bool           `json:"snapshot,omitzero"`
	Head     *id.Entry      `json:"head,omitzero"`
	Steps    []Step         `json:"steps,omitzero"`
	Earlier  *id.Entry      `json:"earlier,omitzero"`
	Live     *Live          `json:"live,omitzero"`
}

// turns reads the page of turns before one on the chat's path.
func (c *Chats) turns(ctx context.Context, _ api.Owner, p turnsParams) (Turns, error) {
	var answer Turns

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, path, at, err := onPath(ctx, from, p.Chat, p.Before, "chats.turns")
		if err != nil {
			return err
		}

		if Role(path[at].Role) != RoleUser {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chats.turns: %s doesn't start a turn; pass a turn's id", p.Before)}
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
		return entryResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("chats.entry: chat %s has no entry %s", p.Chat, p.Entry)}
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

// stepsOf makes the steps of whole groups. answer is the turn's answer,
// whose text the turn carries, so it isn't a step.
func stepsOf(grouped [][]store.Outlined, bodies map[id.Entry]Message, answer *id.Entry, calls map[string]Step) []Step {
	var steps []Step

	for _, group := range grouped {
		for _, entry := range group {
			message := bodies[entry.ID]
			steps = append(steps, step(entry.ID, message, answer, calls)...)
		}
	}

	return steps
}

// step makes the steps one entry brings. A tool result fills in the step of
// its call, which calls holds by the call's ID.
func step(entry id.Entry, message Message, answer *id.Entry, calls map[string]Step) []Step {
	switch message.Role {
	case RoleAssistant:
		var steps []Step

		for i, part := range message.Parts {
			key := fmt.Sprintf("%s:%d", entry, i)

			switch part.Type {
			case PartText:
				if answer != nil && *answer == entry || part.Text == "" {
					continue
				}

				text, whole := clip(part.Text, stepLimit)
				steps = append(steps, Step{Key: key, Entry: entry, Kind: StepText, Text: text, Clipped: whole})
			case PartThinking:
				if part.Text == "" {
					continue
				}

				text, whole := clip(part.Text, stepLimit)
				steps = append(steps, Step{Key: key, Entry: entry, Kind: StepThinking, Text: text, Clipped: whole})
			case PartToolCall:
				called := Step{Key: part.ID, Entry: entry, Kind: StepTool, Name: part.Name, Label: label(part.Name, part.Input)}
				calls[part.ID] = called
				steps = append(steps, called)
			}
		}

		return steps
	case RoleTool:
		called, ok := calls[message.Call]
		if !ok {
			called = Step{Key: message.Call, Entry: entry, Kind: StepTool, Name: message.Name, Label: message.Name}
		}

		result := entry
		called.Result, called.Outcome = &result, cmp.Or(message.Outcome, OutcomeOK)
		called.Text, called.Clipped = clip(spoken(message), stepLimit)
		called.Edits = nil

		for _, edit := range message.Edits {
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

// workPage reads the steps of a turn's work that come before the group
// starting at before, or its latest ones, until they fill a page.
func workPage(ctx context.Context, from store.Reader, chat id.Chat, turn []store.Outlined, before *id.Entry) (steps []Step, earlier *id.Entry, err error) {
	grouped := groups(turn)

	end := len(grouped)
	if before != nil {
		end = slices.IndexFunc(grouped, func(group []store.Outlined) bool { return group[0].ID == *before })
		if end < 0 {
			return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chats.work: %s doesn't start a step of the turn; pass a page's earlier", *before)}
		}
	}

	var answer *id.Entry

	last := turn[len(turn)-1]

	start := end
	used := 0

	var pages [][]Step

	for start > 0 {
		batch := grouped[max(0, start-8):start]

		var wanted []id.Entry

		for _, group := range batch {
			for _, entry := range group {
				wanted = append(wanted, entry.ID)
			}
		}

		read, err := store.EntriesByID[Message](ctx, from, chat, wanted)
		if err != nil {
			return nil, nil, err
		}

		bodies := make(map[id.Entry]Message, len(read))
		for _, node := range read {
			bodies[node.ID] = node.Body
		}

		if message, ok := bodies[last.ID]; ok && message.Role == RoleAssistant {
			if _, calls := lastCall(message); !calls {
				answer = &last.ID
			}
		}

		full := false

		for i := len(batch) - 1; i >= 0; i-- {
			made := merge(stepsOf(batch[i:i+1], bodies, answer, map[string]Step{}))

			encoded, err := json.Marshal(made)
			if err != nil {
				return nil, nil, err
			}

			if len(pages) > 0 && used+len(encoded) > pageBytes {
				full = true

				break
			}

			used += len(encoded)
			pages = append(pages, made)
			start--
		}

		if full {
			break
		}
	}

	slices.Reverse(pages)

	for _, made := range pages {
		steps = append(steps, made...)
	}

	if start > 0 {
		earlier = &grouped[start][0].ID
	}

	if steps == nil {
		steps = []Step{}
	}

	return steps, earlier, nil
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
	before *id.Entry

	since    store.Sequence
	sentOnce bool
	head     *id.Entry
	calls    map[string]Step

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

		return WorkChange{Cursor: following.since, Live: live}, true, nil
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

		change.Cursor, change.Head = cursor, chat.Head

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
	_, path, at, err := onPath(ctx, from, chat.ID, following.turn, "chats.work")
	if err != nil {
		return WorkChange{}, err
	}

	turn := segment(path, at)

	steps, earlier, err := workPage(ctx, from, chat.ID, turn, following.before)
	if err != nil {
		return WorkChange{}, err
	}

	following.calls = map[string]Step{}

	for _, s := range steps {
		if s.Kind == StepTool {
			following.calls[s.Key] = s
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

	if !samePlace(at, following.head) {
		following.before = nil

		return c.workWhole(ctx, from, chat, following)
	}

	slices.Reverse(chain)

	change := WorkChange{}

	if following.closed {
		return change, nil
	}

	// A message that may be the turn's answer is a step here too: more
	// work can still land after it.
	for _, node := range chain {
		if node.Body.Role == RoleUser {
			following.closed = true

			break
		}

		change.Steps = append(change.Steps, step(node.ID, node.Body, nil, following.calls)...)
	}

	change.Steps = merge(change.Steps)

	return change, nil
}

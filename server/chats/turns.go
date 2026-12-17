package chats

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	messageLimit = 8 << 10
	answerLimit  = 16 << 10
	inboxLimit   = 1 << 10
	stepLimit    = 2 << 10
	errorLimit   = 512
	nameLimit    = 256
	labelLimit   = 160
	liveLimit    = 16 << 10
	pageBytes    = 96 << 10
	turnBytes    = 64 << 10
	pageTurns    = 20
	envelope     = 2 << 10
	cardFiles    = 10
	cardBytes    = 2 << 10
	stepEdits    = 20
	stepCalls    = 64
	callBytes    = 512
	liveItems    = 64
	folderLimit  = 1 << 10
	inboxItems   = 10
	contextLook  = 64
	stepsRead    = 256
)

type countWriter int

func (w *countWriter) Write(p []byte) (int, error) {
	*w += countWriter(len(p))
	return len(p), nil
}

type Turn struct {
	Files     []store.File   `json:"files,omitzero"`
	CreatedAt time.Time      `json:"created_at"`
	Sequence  store.Sequence `json:"sequence"`
	ID        id.Entry       `json:"id"`
	Run       id.Run         `json:"run"`
	From      *id.Chat       `json:"from,omitzero" jsonschema:"on a subagent's report to its parent, the subagent's chat"`
	End       store.End      `json:"end,omitzero" jsonschema:"with from, how the run that wrote the report ended"`
	Answers   *Answers       `json:"answers,omitzero" jsonschema:"on the owner's answer to a question the agent stopped waiting on, what it answers; absent on any other message"`
	Text      string         `json:"text,omitzero"`
	Clipped   int            `json:"clipped,omitzero"`
	Branch    *Branch        `json:"branch,omitzero"`
	Work      Work           `json:"work"`
	Answer    *Reply         `json:"answer,omitzero"`
	Steps     []Step         `json:"steps" jsonschema:"the turn's latest steps as work.list sends them, brief when the call asked for it"`
	Earlier   string         `json:"earlier_steps,omitzero" jsonschema:"with steps, the first step's key when older ones are left, to pass to work.list as before"`
}

type Branch struct {
	Prev  *id.Entry `json:"prev,omitzero"`
	Next  *id.Entry `json:"next,omitzero"`
	Index int       `json:"index"`
	Count int       `json:"count"`
}

type Work struct {
	Steps     int    `json:"steps,omitzero"`
	Calls     int    `json:"calls,omitzero"`
	Failed    int    `json:"failed,omitzero"`
	Last      string `json:"last,omitzero"`
	Compacted bool   `json:"compacted,omitzero"`
}

type Reply struct {
	CreatedAt time.Time      `json:"created_at"`
	Sequence  store.Sequence `json:"sequence,omitzero" jsonschema:"the sequence the reply was written at: it is unread while it is past the chat's read_through"`
	ID        id.Entry       `json:"id"`
	Text      string         `json:"text"`
	Clipped   int            `json:"clipped,omitzero"`
}

type RunView struct {
	ID        id.Run          `json:"id"`
	Status    store.RunStatus `json:"status,omitzero"`
	Error     string          `json:"error,omitzero"`
	Failure   store.Failure   `json:"failure,omitzero"`
	CreatedAt time.Time       `json:"created_at"`
	EndedAt   *time.Time      `json:"ended_at,omitzero"`
	Before    string          `json:"before,omitzero"`
	After     string          `json:"after,omitzero"`
	Changes   *Card           `json:"changes,omitzero"`
	Usage     *Usage          `json:"usage,omitzero"`
	ResetsAt  *time.Time      `json:"resets_at,omitzero" jsonschema:"with failure quota, when the provider said the quota resets"`
	Partial   bool            `json:"partial,omitzero"`
	Waiting   *Waiting        `json:"waiting,omitzero" jsonschema:"what the going run is waiting on, while it waits"`
	Retry     *Retry          `json:"retry,omitzero" jsonschema:"the provider error the going run is waiting out before it tries again"`
}

type WaitKind string

const (
	// WaitOwner is a run waiting on the owner's answer to something it
	// asked: a question, a secret or a permission.
	WaitOwner WaitKind = "owner"
	// WaitSubagent is a run waiting on a subagent's run to end.
	WaitSubagent WaitKind = "subagent"
)

func (WaitKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{WaitOwner, WaitSubagent}}
}

// Waiting is what a going run is waiting on.
type Waiting struct {
	On    WaitKind `json:"on"`
	Chat  *id.Chat `json:"chat,omitzero" jsonschema:"with on subagent, the subagent's chat, the first the run began waiting on"`
	Title string   `json:"title,omitzero" jsonschema:"with on subagent, the subagent's title"`
}

type Card struct {
	Files   []store.ChangedFile `json:"files"`
	More    int                 `json:"more,omitzero"`
	Added   int                 `json:"added"`
	Removed int                 `json:"removed"`
	Before  string              `json:"before,omitzero"`
	After   string              `json:"after,omitzero"`
}

func runeJSONSize(r rune) int {
	switch {
	case r == '"' || r == '\\' || r == '\n' || r == '\r' || r == '\t' || r == '\b' || r == '\f':
		return 2
	case r < 0x20 || r == 0x2028 || r == 0x2029 || r == utf8.RuneError:
		return 6
	default:
		return utf8.RuneLen(r)
	}
}

func clip(text string, limit int) (cut string, whole int) {
	written := 0
	for at, r := range text {
		size := runeJSONSize(r)
		if written+size > limit {
			return text[:at], len(text)
		}
		written += size
	}
	return text, 0
}

func jsonSize(text string) int {
	size := 0
	for _, r := range text {
		size += runeJSONSize(r)
	}
	return size
}

func tail(text []byte, limit int) (offset, used int) {
	for at := len(text); at > 0; {
		r, size := utf8.DecodeLastRune(text[:at])
		weight := runeJSONSize(r)
		if used+weight > limit {
			return at, used
		}
		used += weight
		at -= size
	}
	return 0, used
}

func label(name, subject string, input []byte) string {
	var fields map[string]jsontext.Value
	_ = json.Unmarshal(input, &fields)

	text := func(key string) string {
		var value string
		if raw, ok := fields[key]; ok {
			_ = json.Unmarshal(raw, &value)
		}
		return value
	}

	line := name
	switch {
	case text("command") != "":
		line = "$ " + text("command")
	case text("task") != "" && text("title") != "":
		line = name + ": " + text("title")
	case text("task") != "" || text("prompt") != "":
		line = name + ": " + text("task") + text("prompt")
	case text("path") != "":
		line = name + " " + text("path")
	case text("pattern") != "":
		line = name + " " + text("pattern")
	case subject != "" && text(subject) != "":
		line = name + " " + text(subject)
	case len(fields) > 0:
		line = name + " " + string(input)
	}
	line, _, _ = strings.Cut(line, "\n")
	line, _ = clip(strings.TrimSuffix(line, "\r"), labelLimit)
	return line
}

func lastCall(message Message) (Part, bool) {
	for _, part := range slices.Backward(message.Parts) {
		if part.Type == PartToolCall {
			return part, true
		}
	}
	return Part{}, false
}

func spoken(message Message) string {
	var said []string
	for _, part := range message.Parts {
		if part.Type == PartText && part.Text != "" {
			said = append(said, part.Text)
		}
	}
	return strings.Join(said, "\n\n")
}

// opensTurn reports whether the entry at i on path starts a turn: a message,
// or a compaction that a run of its own wrote, as chats.compact asks for. A
// compaction a run saves in the middle of its work stays in that turn.
func opensTurn(path []store.Outlined, i int) bool {
	switch Role(path[i].Role) {
	case RoleUser:
		return true
	case RoleCompaction:
		return i > 0 && path[i-1].Run != path[i].Run
	}
	return false
}

func page(ctx context.Context, from store.Reader, chat id.Chat, path []store.Outlined, end int, keep id.Entry) (turns []Turn, named []id.Run, earlier *id.Entry, err error) {
	var all [][]store.Outlined
	for i, entry := range path[:end] {
		if i == 0 || opensTurn(path, i) {
			all = append(all, nil)
		}
		all[len(all)-1] = append(all[len(all)-1], entry)
	}
	if len(all) == 0 {
		return []Turn{}, nil, nil, nil
	}

	var latestID id.Entry
	if end == len(path) {
		latestID = all[len(all)-1][0].ID
	}

	users, err := store.UserOutline(ctx, from, chat)
	if err != nil {
		return nil, nil, nil, err
	}
	byParent := map[id.Entry][]id.Entry{}
	for _, user := range users {
		var parent id.Entry
		if user.Parent != nil {
			parent = *user.Parent
		}
		byParent[parent] = append(byParent[parent], user.ID)
	}
	siblings := map[id.Entry]*Branch{}
	var tips map[id.Entry]id.Entry
	for _, group := range byParent {
		if len(group) < 2 {
			continue
		}
		if tips == nil {
			if tips, err = branchTips(ctx, from, chat); err != nil {
				return nil, nil, nil, err
			}
		}
		for i, sibling := range group {
			branch := &Branch{Index: i + 1, Count: len(group)}
			if i > 0 {
				prev := tips[group[i-1]]
				branch.Prev = &prev
			}
			if i+1 < len(group) {
				next := tips[group[i+1]]
				branch.Next = &next
			}
			siblings[sibling] = branch
		}
	}

	floor := -1
	if keep != (id.Entry{}) {
		floor = slices.IndexFunc(all, func(turn []store.Outlined) bool { return turn[0].ID == keep })
	}

	used, at, window := 0, len(all), -1
	var size countWriter
	for at > 0 {
		batch := all[max(0, at-5):at]
		var msgIDs, resIDs []id.Entry
		for _, turn := range batch {
			answering := -1
			if latestID != (id.Entry{}) && turn[0].ID == latestID {
				for i, entry := range slices.Backward(turn) {
					if Role(entry.Role) == RoleAssistant {
						answering = i
						break
					}
				}
			}
			for i, entry := range turn {
				switch {
				case Role(entry.Role) == RoleTool:
					resIDs = append(resIDs, entry.ID)
				case i == 0 || i == len(turn)-1 || i == answering:
					msgIDs = append(msgIDs, entry.ID)
				}
			}
		}

		read, readErr := store.EntriesByID[Message](ctx, from, chat, msgIDs)
		if readErr != nil {
			return nil, nil, nil, readErr
		}
		outcomes, outErr := store.Outcomes(ctx, from, chat, resIDs)
		if outErr != nil {
			return nil, nil, nil, outErr
		}
		messages := make(map[id.Entry]store.Node[Message], len(read))
		for _, node := range read {
			messages[node.ID] = node
		}

		full := false
		for _, entries := range slices.Backward(batch) {
			var t Turn
			for i, entry := range entries {
				t.Run = entry.Run
				switch Role(entry.Role) {
				case RoleUser:
					t.ID = entry.ID
					if node, ok := messages[entry.ID]; ok {
						msg := node.Body
						t.CreatedAt, t.Sequence = node.At, node.Sequence
						t.From, t.End, t.Answers = msg.From, msg.End, msg.Answers
						for _, part := range msg.Parts {
							if part.Type == PartFile {
								t.Files = append(t.Files, store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size})
							}
						}
						t.Text, t.Clipped = clip(spoken(msg), messageLimit)
					}
				case RoleAssistant:
					t.Work.Steps++
					t.Answer = nil
					if node, ok := messages[entry.ID]; ok {
						msg := node.Body
						if call, hasCall := lastCall(msg); hasCall {
							t.Work.Last = label(call.Name, "", call.Input)
						} else {
							t.Work.Last = ""
							text, whole := clip(spoken(msg), answerLimit)
							t.Answer = &Reply{ID: entry.ID, CreatedAt: node.At, Sequence: node.Sequence, Text: text, Clipped: whole}
						}
					}
				case RoleTool:
					t.Work.Calls++
					t.Answer = nil
					if out := Outcome(outcomes[entry.ID]); out != "" && out != OutcomeOK {
						t.Work.Failed++
					}
				case RoleCompaction:
					t.Work.Compacted = true
					t.Answer = nil
					if i == 0 {
						node := messages[entry.ID]
						t.ID, t.CreatedAt, t.Sequence = entry.ID, node.At, node.Sequence
					}
				}
			}
			if latestID == (id.Entry{}) || entries[0].ID != latestID {
				t.Work.Last = ""
			}
			t.Branch = siblings[t.ID]

			size = 0
			if marshalErr := json.MarshalWrite(&size, t); marshalErr != nil {
				return nil, nil, nil, marshalErr
			}
			if len(turns) > 0 && window < 0 && (used+int(size) > turnBytes || len(turns) == pageTurns) {
				window = len(turns)
				if floor < 0 {
					full = true
					break
				}
			}
			if len(turns) > 0 && (used+int(size) > 2*turnBytes || len(turns) == 2*pageTurns) {
				full = true
				break
			}
			used += int(size)
			turns = append(turns, t)
			if at--; at == floor {
				full = true
				break
			}
		}
		if full {
			break
		}
	}
	if window >= 0 && at != floor {
		turns, at = turns[:window], len(all)-window
	}

	slices.Reverse(turns)
	for _, turn := range all[at:] {
		for _, entry := range turn {
			named = append(named, entry.Run)
		}
	}
	if at > 0 {
		earlier = &turns[0].ID
	}
	return turns, named, earlier, nil
}

// branchTips maps every entry of the chat to the newest entry under it,
// itself when nothing is: where chats.move takes a branch up again.
func branchTips(ctx context.Context, from store.Reader, chat id.Chat) (map[id.Entry]id.Entry, error) {
	all, err := store.ChatOutline(ctx, from, chat)
	if err != nil {
		return nil, err
	}
	tips := make(map[id.Entry]store.Outlined, len(all))
	for _, entry := range slices.Backward(all) {
		tip, ok := tips[entry.ID]
		if !ok {
			tip = entry
			tips[entry.ID] = tip
		}
		if entry.Parent == nil {
			continue
		}
		if above, ok := tips[*entry.Parent]; !ok || tip.Number > above.Number {
			tips[*entry.Parent] = tip
		}
	}
	ids := make(map[id.Entry]id.Entry, len(tips))
	for entry, tip := range tips {
		ids[entry] = tip.ID
	}
	return ids, nil
}

func views(ctx context.Context, from store.Reader, runs []store.Run, ends map[id.Run]int) ([]RunView, error) {
	if len(runs) == 0 {
		return []RunView{}, nil
	}

	ids := make([]id.Run, len(runs))
	for i, run := range runs {
		ids[i] = run.ID
	}
	tips, err := store.RunTips(ctx, from, ids)
	if err != nil {
		return nil, err
	}

	shown := make([]RunView, len(runs))
	for i, run := range runs {
		view := RunView{ID: run.ID, CreatedAt: run.CreatedAt}
		if end, ok := ends[run.ID]; ok && end < tips[run.ID] {
			view.Partial = true
			shown[i] = view
			continue
		}

		view.Status = run.Status
		view.Error, _ = clip(run.Error, errorLimit)
		view.Failure = run.Failure
		view.EndedAt, view.Before, view.After, view.Usage = run.EndedAt, run.Before, run.After, run.Usage
		if run.Failure == store.FailureQuota {
			view.ResetsAt = run.ResetsAt
		}

		if run.Changes != nil {
			card := Card{Before: run.Changes.Before, After: run.Changes.After, Files: []store.ChangedFile{}}
			paths := cardBytes
			for _, file := range run.Changes.Files {
				card.Added += file.Added
				card.Removed += file.Removed
				if len(card.Files) < cardFiles && paths >= 0 {
					if paths -= jsonSize(file.Path) + 40; paths >= 0 {
						card.Files = append(card.Files, file)
					}
				}
			}
			card.More = len(run.Changes.Files) - len(card.Files)
			view.Changes = &card
		}
		shown[i] = view
	}
	return shown, nil
}

func (c *Chats) stepTurns(ctx context.Context, from *store.Snapshot, chat id.Chat, path []store.Outlined, turns []Turn, running *working, brief bool) error {
	starts := make(map[id.Entry]int, len(path))
	for i, entry := range path {
		starts[entry.ID] = i
	}
	var wanted []id.Entry
	for _, turn := range turns {
		if at, found := starts[turn.ID]; found {
			end := turnEnd(path, at)
			for _, entry := range path[max(at, end-stepsRead):end] {
				wanted = append(wanted, entry.ID)
			}
		}
	}
	read, err := store.EntriesByID[Message](ctx, from, chat, wanted)
	if err != nil {
		return err
	}
	held := make(map[id.Entry]store.Node[Message], len(read))
	for _, node := range read {
		held[node.ID] = node
	}
	fromStore := storeBodies(ctx, from, chat)
	readHeld := func(ids []id.Entry) ([]store.Node[Message], error) {
		nodes := make([]store.Node[Message], 0, len(ids))
		var missing []id.Entry
		for _, want := range ids {
			if node, found := held[want]; found {
				nodes = append(nodes, node)
			} else {
				missing = append(missing, want)
			}
		}
		if len(missing) == 0 {
			return nodes, nil
		}
		more, err := fromStore(missing)
		return append(nodes, more...), err
	}

	for i := range turns {
		at, found := starts[turns[i].ID]
		if !found {
			continue
		}
		end := turnEnd(path, at)
		live := running
		if end != len(path) {
			live = nil
		}
		steps, earlier, err := c.turnSteps(readHeld, path[at:end], live, "", brief)
		if err != nil {
			return err
		}
		turns[i].Steps, turns[i].Earlier = steps, earlier
	}
	return nil
}

package chats

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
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
	entryBatch   = 500
)

type stepDetail uint8

const (
	stepFull stepDetail = iota
	stepBrief
)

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
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			if written+1 > limit {
				return text[:i], len(text)
			}
			written++
			i++
			continue
		}
		r, w := utf8.DecodeRuneInString(text[i:])
		size := runeJSONSize(r)
		if written+size > limit {
			return text[:i], len(text)
		}
		written += size
		i += w
	}
	return text, 0
}

func jsonSize(text string) int {
	size := 0
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			size++
			i++
			continue
		}
		r, w := utf8.DecodeRuneInString(text[i:])
		size += runeJSONSize(r)
		i += w
	}
	return size
}

func tail(text []byte, limit int) (offset, used int) {
	for at := len(text); at > 0; {
		b := text[at-1]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			if used+1 > limit {
				return at, used
			}
			used++
			at--
			continue
		}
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

type labelFields struct {
	Command string `json:"command"`
	Task    string `json:"task"`
	Title   string `json:"title"`
	Prompt  string `json:"prompt"`
	Path    string `json:"path"`
	Pattern string `json:"pattern"`
}

func label(name, subject string, input []byte) string {
	trimmed := bytes.TrimSpace(input)
	line := name
	if len(trimmed) > 2 {
		var f labelFields
		if err := json.Unmarshal(trimmed, &f); err == nil {
			switch {
			case f.Command != "":
				line = "$ " + f.Command
			case f.Task != "" && f.Title != "":
				line = name + ": " + f.Title
			case f.Task != "" || f.Prompt != "":
				line = name + ": " + f.Task + f.Prompt
			case f.Path != "":
				line = name + " " + f.Path
			case f.Pattern != "":
				line = name + " " + f.Pattern
			default:
				line = labelFallback(name, subject, input)
			}
		} else {
			line = labelFallback(name, subject, input)
		}
	}
	line, _, _ = strings.Cut(line, "\n")
	line, _ = clip(strings.TrimSuffix(line, "\r"), labelLimit)
	return line
}

func labelFallback(name, subject string, input []byte) string {
	var fields map[string]jsontext.Value
	_ = json.Unmarshal(input, &fields)

	text := func(key string) string {
		var value string
		if raw, ok := fields[key]; ok {
			_ = json.Unmarshal(raw, &value)
		}
		return value
	}

	switch {
	case text("command") != "":
		return "$ " + text("command")
	case text("task") != "" && text("title") != "":
		return name + ": " + text("title")
	case text("task") != "" || text("prompt") != "":
		return name + ": " + text("task") + text("prompt")
	case text("path") != "":
		return name + " " + text("path")
	case text("pattern") != "":
		return name + " " + text("pattern")
	case subject != "" && text(subject) != "":
		return name + " " + text(subject)
	case len(fields) > 0:
		return name + " " + string(input)
	default:
		return name
	}
}

func fileJSONSize(f store.File) int {
	return 52 + jsonSize(f.Path) + jsonSize(f.Name) + jsonSize(f.Mime)
}

func turnJSONSize(t *Turn) int {
	size := 215
	if t.Text != "" {
		size += 10 + jsonSize(t.Text)
	}
	if t.Clipped != 0 {
		size += 16
	}
	for _, f := range t.Files {
		size += fileJSONSize(f)
	}
	if t.From != nil {
		size += 68
	}
	if t.Answers != nil {
		size += 28 + jsonSize(t.Answers.Question)
	}
	if t.Branch != nil {
		size += 130
	}
	if t.Work.Last != "" {
		size += 10 + jsonSize(t.Work.Last)
	}
	if t.Answer != nil {
		size += 130 + jsonSize(t.Answer.Text)
		if t.Answer.Clipped != 0 {
			size += 16
		}
	}
	return size
}

func stepJSONSize(s *Step) int {
	size := 175 + len(s.Key) + len(s.Kind)
	if !s.StartedAt.IsZero() {
		size += 46
	}
	if !s.EndedAt.IsZero() {
		size += 46
	}
	if s.Child != nil {
		size += 54
	}
	if s.Text != "" {
		size += 10 + jsonSize(s.Text)
	}
	if s.Clipped != 0 {
		size += 16
	}
	if s.Name != "" {
		size += 10 + jsonSize(s.Name)
	}
	if s.Label != "" {
		size += 11 + jsonSize(s.Label)
	}
	if s.Tool != nil {
		size += 44 + len(s.Tool.Kind) + jsonSize(s.Tool.Title) + jsonSize(s.Tool.Extension)
	}
	if len(s.Input) > 0 {
		size += 9 + len(s.Input)
	}
	if s.Result != nil {
		size += 56
	}
	if s.Outcome != "" {
		size += 13 + len(s.Outcome)
	}
	for _, e := range s.Edits {
		size += 150 + jsonSize(e.Path)
	}
	if s.More != 0 {
		size += 18
	}
	for _, img := range s.Images {
		size += fileJSONSize(img)
	}
	for _, call := range s.Calls {
		size += 125 + len(call.ID) + len(call.Name) + jsonSize(call.Label) + len(call.Input) + jsonSize(call.Text)
		if call.Tool != nil {
			size += 44 + len(call.Tool.Kind) + jsonSize(call.Tool.Title) + jsonSize(call.Tool.Extension)
		}
		if call.Child != nil {
			size += 54
		}
	}
	if s.MoreCalls != 0 {
		size += 18
	}
	return size
}

func rowJSONSize(r *Row) int {
	size := 230 + jsonSize(r.Title)
	if r.Folder != "" {
		size += 12 + jsonSize(r.Folder)
	}
	if r.Parent != nil {
		size += 54
	}
	if r.Model != nil {
		size += 34 + jsonSize(r.Model.Provider) + jsonSize(r.Model.ID)
	}
	for _, tool := range r.Tools {
		size += 4 + len(tool)
	}
	if !r.StartedAt.IsZero() {
		size += 46
	}
	if r.Error != "" {
		size += 11 + jsonSize(r.Error)
	}
	if r.Failure != "" {
		size += 13 + len(r.Failure)
	}
	if r.Activity != nil {
		size += 70 + len(r.Activity.Name) + jsonSize(r.Activity.Label) + len(r.Activity.Input)
		if r.Activity.Tool != nil {
			size += 44 + len(r.Activity.Tool.Kind) + jsonSize(r.Activity.Tool.Title) + jsonSize(r.Activity.Tool.Extension)
		}
	}
	return size
}

// briefMessage unmarshals a Message while skipping tool-result parts and edits
// that brief views discard.
type briefMessage Message

func (m *briefMessage) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	tok, err := dec.ReadToken()
	if err != nil {
		return err
	}
	if tok.Kind() != '{' {
		return fmt.Errorf("expected object, got %v", tok.Kind())
	}
	for dec.PeekKind() != '}' {
		keyTok, keyErr := dec.ReadToken()
		if keyErr != nil {
			return keyErr
		}
		switch keyTok.String() {
		case "role":
			if dec.PeekKind() == '"' {
				v, err := dec.ReadToken()
				if err != nil {
					return err
				}
				m.Role = Role(v.String())
			} else if err := json.UnmarshalDecode(dec, &m.Role); err != nil {
				return err
			}
		case "parts":
			if m.Role == RoleTool {
				if err := dec.SkipValue(); err != nil {
					return err
				}
			} else if err := json.UnmarshalDecode(dec, &m.Parts); err != nil {
				return err
			}
		case "edits":
			if m.Role == RoleTool {
				if err := dec.SkipValue(); err != nil {
					return err
				}
			} else if err := json.UnmarshalDecode(dec, &m.Edits); err != nil {
				return err
			}
		case "child":
			if err := json.UnmarshalDecode(dec, &m.Child); err != nil {
				return err
			}
		case "call":
			if dec.PeekKind() == '"' {
				v, err := dec.ReadToken()
				if err != nil {
					return err
				}
				m.Call = v.String()
			} else if err := json.UnmarshalDecode(dec, &m.Call); err != nil {
				return err
			}
		case "name":
			if dec.PeekKind() == '"' {
				v, err := dec.ReadToken()
				if err != nil {
					return err
				}
				m.Name = v.String()
			} else if err := json.UnmarshalDecode(dec, &m.Name); err != nil {
				return err
			}
		case "outcome":
			if dec.PeekKind() == '"' {
				v, err := dec.ReadToken()
				if err != nil {
					return err
				}
				m.Outcome = Outcome(v.String())
			} else if err := json.UnmarshalDecode(dec, &m.Outcome); err != nil {
				return err
			}
		case "from":
			if err := json.UnmarshalDecode(dec, &m.From); err != nil {
				return err
			}
		case "end":
			if dec.PeekKind() == '"' {
				v, err := dec.ReadToken()
				if err != nil {
					return err
				}
				m.End = store.End(v.String())
			} else if err := json.UnmarshalDecode(dec, &m.End); err != nil {
				return err
			}
		case "answers":
			if err := json.UnmarshalDecode(dec, &m.Answers); err != nil {
				return err
			}
		case "usage":
			if err := json.UnmarshalDecode(dec, &m.Usage); err != nil {
				return err
			}
		case "calls":
			if err := json.UnmarshalDecode(dec, &m.Calls); err != nil {
				return err
			}
		case "spans":
			if err := json.UnmarshalDecode(dec, &m.Spans); err != nil {
				return err
			}
		default:
			if err := dec.SkipValue(); err != nil {
				return err
			}
		}
	}
	_, err = dec.ReadToken()
	return err
}

func readEntries(ctx context.Context, from store.Reader, chat id.Chat, ids []id.Entry, detail stepDetail) ([]store.Node[Message], error) {
	if detail == stepFull {
		return store.EntriesByID[Message](ctx, from, chat, ids)
	}
	raw, err := store.EntriesByID[briefMessage](ctx, from, chat, ids)
	if err != nil {
		return nil, err
	}
	nodes := make([]store.Node[Message], len(raw))
	for i, n := range raw {
		nodes[i] = store.Node[Message]{
			ID: n.ID, Chat: n.Chat, Number: n.Number, Parent: n.Parent,
			Run: n.Run, At: n.At, Sequence: n.Sequence, Body: Message(n.Body),
		}
	}
	return nodes, nil
}

func readEntriesAfter(ctx context.Context, from store.Reader, chat id.Chat, after store.Sequence, detail stepDetail) ([]store.Node[Message], error) {
	if detail == stepFull {
		return store.EntriesAfter[Message](ctx, from, chat, after)
	}
	raw, err := store.EntriesAfter[briefMessage](ctx, from, chat, after)
	if err != nil {
		return nil, err
	}
	nodes := make([]store.Node[Message], len(raw))
	for i, n := range raw {
		nodes[i] = store.Node[Message]{
			ID: n.ID, Chat: n.Chat, Number: n.Number, Parent: n.Parent,
			Run: n.Run, At: n.At, Sequence: n.Sequence, Body: Message(n.Body),
		}
	}
	return nodes, nil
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

type pathRange struct {
	path      []store.Outlined
	end       int
	truncated bool
	keep      id.Entry
	detail    stepDetail
}

type pageResult struct {
	turns           []Turn
	named           []id.Run
	earlier         *id.Entry
	held            map[id.Entry]*store.Node[Message]
	olderTurnsBytes int
}

func page(ctx context.Context, from store.Reader, chat id.Chat, r pathRange) (pageResult, error) {
	var all [][]store.Outlined
	for i, entry := range r.path[:r.end] {
		if i == 0 || opensTurn(r.path, i) {
			all = append(all, nil)
		}
		all[len(all)-1] = append(all[len(all)-1], entry)
	}
	if len(all) == 0 {
		return pageResult{turns: []Turn{}}, nil
	}

	var latestID id.Entry
	if r.end == len(r.path) {
		latestID = all[len(all)-1][0].ID
	}

	floor := -1
	if r.keep != (id.Entry{}) {
		floor = slices.IndexFunc(all, func(turn []store.Outlined) bool { return turn[0].ID == r.keep })
	}

	candStart := max(0, len(all)-pageTurns)
	if floor >= 0 {
		candStart = max(floor, len(all)-2*pageTurns)
	}

	var siblingParents []*id.Entry
	for _, turn := range all[candStart:] {
		if Role(turn[0].Role) == RoleUser {
			siblingParents = append(siblingParents, turn[0].Parent)
		}
	}
	users, err := store.UserSiblings(ctx, from, chat, siblingParents)
	if err != nil {
		return pageResult{}, err
	}
	byParent := make(map[id.Entry][]id.Entry, len(users))
	for _, user := range users {
		var parent id.Entry
		if user.Parent != nil {
			parent = *user.Parent
		}
		byParent[parent] = append(byParent[parent], user.ID)
	}
	var siblings map[id.Entry]*Branch
	var tips map[id.Entry]id.Entry
	for _, group := range byParent {
		if len(group) < 2 {
			continue
		}
		if tips == nil {
			if tips, err = branchTips(ctx, from, chat); err != nil {
				return pageResult{}, err
			}
			siblings = map[id.Entry]*Branch{}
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

	candEntries := 0
	for _, turn := range all[candStart:] {
		candEntries += min(len(turn), stepsRead) + 2
	}
	held := make(map[id.Entry]*store.Node[Message], min(candEntries, entryBatch))
	turns := make([]Turn, 0, len(all)-candStart)
	turnSizes := make([]int, 0, len(all)-candStart)
	used, at, window := 0, len(all), -1
	for at > candStart {
		batchStart, batchEntries := at, 0
		for batchStart > candStart {
			nextTurn := all[batchStart-1]
			need := min(len(nextTurn), stepsRead) + 2
			if batchStart < at && batchEntries+need > entryBatch {
				break
			}
			batchEntries += need
			batchStart--
		}
		batch := all[batchStart:at]

		msgIDs := make([]id.Entry, 0, batchEntries)
		var resIDs []id.Entry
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
			tailStart := max(0, len(turn)-stepsRead)
			for i, entry := range turn {
				switch {
				case i >= tailStart || i == 0 || i == len(turn)-1 || i == answering:
					msgIDs = append(msgIDs, entry.ID)
				case Role(entry.Role) == RoleTool:
					resIDs = append(resIDs, entry.ID)
				}
			}
		}

		read, readErr := readEntries(ctx, from, chat, msgIDs, r.detail)
		if readErr != nil {
			return pageResult{}, readErr
		}
		for i := range read {
			held[read[i].ID] = &read[i]
		}
		var outcomes map[id.Entry]string
		if len(resIDs) > 0 {
			var outErr error
			outcomes, outErr = store.Outcomes(ctx, from, chat, resIDs)
			if outErr != nil {
				return pageResult{}, outErr
			}
		}

		full := false
		for _, entries := range slices.Backward(batch) {
			isLatest := latestID != (id.Entry{}) && entries[0].ID == latestID
			lastAsst := -1
			if isLatest {
				for i, e := range slices.Backward(entries) {
					if Role(e.Role) == RoleAssistant {
						lastAsst = i
						break
					}
				}
			}
			var t Turn
			for i, entry := range entries {
				t.Run = entry.Run
				switch Role(entry.Role) {
				case RoleUser:
					t.ID = entry.ID
					if node, ok := held[entry.ID]; ok {
						msg := &node.Body
						t.CreatedAt, t.Sequence = node.At, node.Sequence
						t.From, t.End, t.Answers = msg.From, msg.End, msg.Answers
						for _, part := range msg.Parts {
							if part.Type == PartFile {
								t.Files = append(t.Files, store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size})
							}
						}
						t.Text, t.Clipped = clip(spoken(*msg), messageLimit)
					}
				case RoleAssistant:
					t.Work.Steps++
					t.Answer = nil
					if i == len(entries)-1 || i == lastAsst {
						if node, ok := held[entry.ID]; ok {
							msg := node.Body
							if call, hasCall := lastCall(msg); hasCall {
								t.Work.Last = label(call.Name, "", call.Input)
							} else {
								t.Work.Last = ""
								if i == len(entries)-1 {
									text, whole := clip(spoken(msg), answerLimit)
									t.Answer = &Reply{ID: entry.ID, CreatedAt: node.At, Sequence: node.Sequence, Text: text, Clipped: whole}
								}
							}
						}
					}
				case RoleTool:
					t.Work.Calls++
					t.Answer = nil
					var out Outcome
					if node, ok := held[entry.ID]; ok {
						out = node.Body.Outcome
					} else {
						out = Outcome(outcomes[entry.ID])
					}
					if out != "" && out != OutcomeOK {
						t.Work.Failed++
					}
				case RoleCompaction:
					t.Work.Compacted = true
					t.Answer = nil
					if i == 0 {
						node := held[entry.ID]
						t.ID, t.CreatedAt, t.Sequence = entry.ID, node.At, node.Sequence
					}
				}
			}
			if !isLatest {
				t.Work.Last = ""
			}
			t.Branch = siblings[t.ID]

			size := turnJSONSize(&t)
			if len(turns) > 0 && window < 0 && (used+size > turnBytes || len(turns) == pageTurns) {
				window = len(turns)
				if floor < 0 {
					full = true
					break
				}
			}
			if len(turns) > 0 && (used+size > 2*turnBytes || len(turns) == 2*pageTurns) {
				full = true
				break
			}
			used += size
			turns = append(turns, t)
			turnSizes = append(turnSizes, size)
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
		turns, turnSizes, at = turns[:window], turnSizes[:window], len(all)-window
	}

	slices.Reverse(turns)
	slices.Reverse(turnSizes)
	olderTurnsBytes := 0
	for i := range len(turnSizes) - 1 {
		olderTurnsBytes += turnSizes[i]
	}

	var named []id.Run
	for _, turn := range all[at:] {
		for _, entry := range turn {
			named = append(named, entry.Run)
		}
	}
	var earlier *id.Entry
	if at > 0 || r.truncated {
		earlier = &turns[0].ID
	}
	return pageResult{
		turns:           turns,
		named:           named,
		earlier:         earlier,
		held:            held,
		olderTurnsBytes: olderTurnsBytes,
	}, nil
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

	var tipIDs []id.Run
	for _, run := range runs {
		if !run.Status.Live() {
			if _, onPath := ends[run.ID]; onPath {
				tipIDs = append(tipIDs, run.ID)
			}
		}
	}
	var tips map[id.Run]int
	if len(tipIDs) > 0 {
		var err error
		tips, err = store.RunTips(ctx, from, tipIDs)
		if err != nil {
			return nil, err
		}
	}

	shown := make([]RunView, len(runs))
	for i, run := range runs {
		view := RunView{ID: run.ID, CreatedAt: run.CreatedAt}
		if !run.Status.Live() {
			if end, ok := ends[run.ID]; ok && end < tips[run.ID] {
				view.Partial = true
				shown[i] = view
				continue
			}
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

func (c *Chats) stepTurns(ctx context.Context, from store.Reader, chat id.Chat, path []store.Outlined, turns []Turn, held map[id.Entry]*store.Node[Message], running *working, detail stepDetail) (int, error) {
	starts := make(map[id.Entry]int, len(path))
	for i, entry := range path {
		starts[entry.ID] = i
	}
	if held == nil {
		held = make(map[id.Entry]*store.Node[Message])
	}
	var missing []id.Entry
	for _, turn := range turns {
		if at, found := starts[turn.ID]; found {
			end := turnEnd(path, at)
			for _, entry := range path[max(at, end-stepsRead):end] {
				if _, ok := held[entry.ID]; !ok {
					missing = append(missing, entry.ID)
				}
			}
		}
	}
	if len(missing) > 0 {
		read, err := readEntries(ctx, from, chat, missing, detail)
		if err != nil {
			return 0, err
		}
		for i := range read {
			held[read[i].ID] = &read[i]
		}
	}
	cache := &bodyCache{held: held, load: storeBodies(ctx, from, chat, detail)}

	var scratch stepScratch
	lastStepsBytes := 0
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
		steps, earlier, used, err := c.turnStepsInto(cache, path[at:end], live, "", detail, &scratch)
		if err != nil {
			return 0, err
		}
		turns[i].Steps, turns[i].Earlier = steps, earlier
		if i == len(turns)-1 {
			lastStepsBytes = used
		}
	}
	return lastStepsBytes, nil
}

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

	"github.com/interfaces-lab/nyte/server/internal/id"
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

// stepDetail is how much of each step a view carries.
type stepDetail uint8

const (
	// stepFull carries every step whole.
	stepFull stepDetail = iota
	// stepBrief carries steps as a transcript draws them: a tool call's step
	// without its output, files or images, and with only the calls made inside
	// it that delegate.
	stepBrief
)

// Turn is one of the owner's messages on a chat's path and the work that
// answered it.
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

// Branch is a message's place among the messages an edit made beside it:
// Index of Count. Prev and Next are the entries to pass to chats.move to take
// up the branch before or after it where it was left.
type Branch struct {
	Prev  *id.Entry `json:"prev,omitzero"`
	Next  *id.Entry `json:"next,omitzero"`
	Index int       `json:"index"`
	Count int       `json:"count"`
}

// Work counts what a turn took to answer: Steps counts the assistant's
// messages, Calls the tool results and Failed the results that didn't end ok.
// Last is the latest call as a line while the turn is the latest, and
// Compacted says the turn holds a compaction.
type Work struct {
	Steps     int    `json:"steps,omitzero"`
	Calls     int    `json:"calls,omitzero"`
	Failed    int    `json:"failed,omitzero"`
	Last      string `json:"last,omitzero"`
	Compacted bool   `json:"compacted,omitzero"`
}

// Reply is a turn's answer: its last entry, when that is the assistant's
// message without tool calls.
type Reply struct {
	CreatedAt time.Time      `json:"created_at"`
	Sequence  store.Sequence `json:"sequence,omitzero" jsonschema:"the sequence the reply was written at: it is unread while it is past the chat's read_through"`
	ID        id.Entry       `json:"id"`
	Text      string         `json:"text"`
	Clipped   int            `json:"clipped,omitzero"`
}

// RunView is a run as turns.watch and turns.list show it beside the turns it
// wrote. Before and After name the folder's snapshots when the run was
// claimed and when it ended.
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

// WaitKind is what a going run waits on.
type WaitKind string

const (
	// WaitOwner is a run waiting on the owner's answer to something it
	// asked: a question, a secret or a permission.
	WaitOwner WaitKind = "owner"
	// WaitSubagent is a run waiting on a subagent's run to end.
	WaitSubagent WaitKind = "subagent"
)

// JSONSchema describes a WaitKind as a string that takes one of the kinds.
func (WaitKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{WaitOwner, WaitSubagent}}
}

// Waiting is what a going run is waiting on.
type Waiting struct {
	On    WaitKind `json:"on"`
	Chat  *id.Chat `json:"chat,omitzero" jsonschema:"with on subagent, the subagent's chat, the first the run began waiting on"`
	Title string   `json:"title,omitzero" jsonschema:"with on subagent, the subagent's title"`
}

// Card is the change card of a run: the first files it changed, how many more
// there are, the lines added and removed across every file, and the git trees
// before and after it.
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

// clip cuts text to what takes at most limit bytes written as JSON. It returns
// the cut text and, when it cut, the length of the whole text. The cut text is
// a copy, so keeping it doesn't keep the whole text, often a tool's whole
// output, in memory.
func clip(text string, limit int) (cut string, whole int) {
	written := 0
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			if written+1 > limit {
				return strings.Clone(text[:i]), len(text)
			}
			written++
			i++
			continue
		}
		r, w := utf8.DecodeRuneInString(text[i:])
		size := runeJSONSize(r)
		if written+size > limit {
			return strings.Clone(text[:i]), len(text)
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

// fileJSONSize, turnJSONSize, stepJSONSize and rowJSONSize estimate how many
// bytes a value takes written as JSON without marshaling it, to fit pages in
// their byte budgets. Each constant counts a field's key and punctuation, and
// the values whose size never changes.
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

// briefMessage reads a Message without a tool result's parts and edits,
// which brief views leave out. It takes the role to come before them, as a
// Message marshals.
type briefMessage Message

// UnmarshalJSONFrom decodes a Message from dec, skipping a tool result's parts
// and edits.
func (m *briefMessage) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if _, err := dec.ReadToken(); err != nil {
		return err
	}
	for dec.PeekKind() != '}' {
		name, err := dec.ReadToken()
		if err != nil {
			return err
		}
		key := name.String()
		var field any
		switch key {
		case "role":
			field = &m.Role
		case "parts":
			field = &m.Parts
		case "edits":
			field = &m.Edits
		case "child":
			field = &m.Child
		case "call":
			field = &m.Call
		case "name":
			field = &m.Name
		case "outcome":
			field = &m.Outcome
		case "from":
			field = &m.From
		case "end":
			field = &m.End
		case "answers":
			field = &m.Answers
		case "usage":
			field = &m.Usage
		case "calls":
			field = &m.Calls
		case "more_calls":
			field = &m.MoreCalls
		case "spans":
			field = &m.Spans
		}
		if field == nil || m.Role == RoleTool && (key == "parts" || key == "edits") {
			err = dec.SkipValue()
		} else {
			err = json.UnmarshalDecode(dec, field)
		}
		if err != nil {
			return err
		}
	}
	_, err := dec.ReadToken()
	return err
}

// readEntries reads chat's entries named by ids. With stepBrief, it skips
// decoding the parts and edits of tool results, which brief views leave out.
func readEntries(ctx context.Context, from store.Reader, chat id.Chat, ids []id.Entry, detail stepDetail) ([]store.Node[Message], error) {
	if detail == stepFull {
		return store.EntriesByID[Message](ctx, from, chat, ids)
	}
	return briefly(store.EntriesByID[briefMessage](ctx, from, chat, ids))
}

// readEntriesAfter reads chat's entries written after the sequence after, as
// readEntries does.
func readEntriesAfter(ctx context.Context, from store.Reader, chat id.Chat, after store.Sequence, detail stepDetail) ([]store.Node[Message], error) {
	if detail == stepFull {
		return store.EntriesAfter[Message](ctx, from, chat, after)
	}
	return briefly(store.EntriesAfter[briefMessage](ctx, from, chat, after))
}

func briefly(read []store.Node[briefMessage], err error) ([]store.Node[Message], error) {
	nodes := make([]store.Node[Message], len(read))
	for i, n := range read {
		nodes[i] = store.Node[Message]{ID: n.ID, Chat: n.Chat, Number: n.Number, Parent: n.Parent, Run: n.Run, At: n.At, Sequence: n.Sequence, Body: Message(n.Body)}
	}
	return nodes, err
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

// pathRange is the part of a chat's path page reads turns from.
type pathRange struct {
	// path is the outline of the path, and page reads the turns before
	// path[end].
	path []store.Outlined
	end  int
	// truncated says path starts after the chat's first entry, so older
	// turns are left even when page reads back to path[0].
	truncated bool
	// keep is the turn a watch began at, which the page reaches back to
	// while it stays on the path; zero for none.
	keep   id.Entry
	detail stepDetail
}

// pageResult is a page of turns and what page read to make it.
type pageResult struct {
	turns []Turn
	// named lists the runs the turns' entries belong to.
	named []id.Run
	// earlier is the oldest turn's ID when older turns are left.
	earlier *id.Entry
	// held is the entries page read, for steps to reuse.
	held map[id.Entry]*store.Node[Message]
	// olderTurnsBytes is how many bytes every turn but the latest takes.
	olderTurnsBytes int
}

// page reads the latest turns of r's path that fit in a page, oldest first.
// With r.keep on the path, it reads back to that turn, within a bigger budget.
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

	// The latest turn's last assistant message says its latest call.
	var latestID id.Entry
	lastAsst := -1
	if r.end == len(r.path) {
		latest := all[len(all)-1]
		latestID = latest[0].ID
		for i, entry := range slices.Backward(latest) {
			if Role(entry.Role) == RoleAssistant {
				lastAsst = i
				break
			}
		}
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
				answering = lastAsst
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

		read, err := readEntries(ctx, from, chat, msgIDs, r.detail)
		if err != nil {
			return pageResult{}, err
		}
		for i := range read {
			held[read[i].ID] = &read[i]
		}
		outcomes, err := store.Outcomes(ctx, from, chat, resIDs)
		if err != nil {
			return pageResult{}, err
		}

		full := false
		for _, entries := range slices.Backward(batch) {
			isLatest := latestID != (id.Entry{}) && entries[0].ID == latestID
			answering := -1
			if isLatest {
				answering = lastAsst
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
					if i == len(entries)-1 || i == answering {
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
	tips, err := store.RunTips(ctx, from, tipIDs)
	if err != nil {
		return nil, err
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

// stepTurns fills in the latest page of steps of each of turns, reading the
// entries held doesn't have yet. running is the going run, whose live work
// the latest turn shows. It returns how many bytes the latest turn's steps
// take.
func (c *Chats) stepTurns(ctx context.Context, from store.Reader, chat id.Chat, path []store.Outlined, turns []Turn, held map[id.Entry]*store.Node[Message], running *working, detail stepDetail) (int, error) {
	starts := make(map[id.Entry]int, len(path))
	for i, entry := range path {
		starts[entry.ID] = i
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

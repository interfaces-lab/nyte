package chats

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// What a view of a chat sends of any one text before it clips it, and how
// much of the view it fills before it stops. A clipped text says how long
// it is whole, and chats.entry reads it whole.
const (
	messageLimit = 8 << 10
	answerLimit  = 16 << 10
	inboxLimit   = 1 << 10
	stepLimit    = 2 << 10
	errorLimit   = 512

	// nameLimit is what an ID or name the engine makes, such as a tool
	// call's, may take written out. A view sends those whole.
	nameLimit  = 256
	labelLimit = 160
	liveLimit  = 16 << 10

	// pageBytes is how much a page of steps may fill, and turnBytes how much
	// of a chat's view its turns may, so that with every other part at its
	// limit a chat and the list open in under 300 KB. A page always has at
	// least one.
	pageBytes = 96 << 10
	turnBytes = 64 << 10
	pageTurns = 20

	// envelope is what a page leaves for what comes around its turns or
	// steps, so the whole of it fits pageBytes.
	envelope = 2 << 10

	cardFiles     = 10
	cardBytes     = 2 << 10
	stepEdits     = 20

	// liveItems is how many items a run may show at once.
	liveItems = 64

	// folderLimit is what a chat's folder may take written out, a path the
	// longest any system takes.
	folderLimit = 1 << 10
	inboxItems    = 10
	openQuestions = 3
)

// Turn is one of the owner's messages and the work that answered it: every
// entry after it on the chat's path up to the next user message. A run that
// takes a steer spans two turns.
//
// Text, From and Clipped are sent the first time a watch sends the turn and
// left out when it sends the turn again, since a message never changes.
// Answer is the turn's last entry when that is the assistant's message with
// no tool calls. While its run hasn't completed it may not be its last word.
type Turn struct {
	ID      id.Entry `json:"id"`
	Run     id.Run   `json:"run"`
	From    *id.Chat `json:"from,omitzero"`
	Text    string   `json:"text,omitzero"`
	Clipped int      `json:"clipped,omitzero"`
	Branch  *Branch  `json:"branch,omitzero"`
	Work    Work     `json:"work"`
	Answer  *Reply   `json:"answer,omitzero"`
}

// Branch places a message among the owner's messages that share its parent,
// the branches edits made there: Index counts from 1, oldest first.
type Branch struct {
	Index int `json:"index"`
	Count int `json:"count"`
}

// Work counts what a turn did between its message and its answer: the
// assistant's messages, the tool results and how many of them didn't end ok.
// Last is the latest tool call, as a line, while the turn is the chat's
// latest and its latest message of the assistant's made calls. Compacted says the chat was compacted in the turn.
type Work struct {
	Steps     int    `json:"steps,omitzero"`
	Calls     int    `json:"calls,omitzero"`
	Failed    int    `json:"failed,omitzero"`
	Last      string `json:"last,omitzero"`
	Compacted bool   `json:"compacted,omitzero"`
}

// Reply is the text of one of the assistant's messages.
type Reply struct {
	ID      id.Entry `json:"id"`
	Text    string   `json:"text"`
	Clipped int      `json:"clipped,omitzero"`
}

// RunView is a run as a chat's view shows it. Before and After name the
// chat's folder when the run was claimed and when it ended, to undo all it
// left changed with git.restore, a shell command's writes too. Partial says
// the chat's path leaves the run before its end, because the chat was moved
// back into it: then it has no status, and neither its ending nor its
// change card is shown.
type RunView struct {
	ID        id.Run          `json:"id"`
	Status    store.RunStatus `json:"status,omitzero"`
	Error     string          `json:"error,omitzero"`
	CreatedAt time.Time       `json:"created_at"`
	EndedAt   *time.Time      `json:"ended_at,omitzero"`
	Before    string          `json:"before,omitzero"`
	After     string          `json:"after,omitzero"`
	Changes   *Card           `json:"changes,omitzero"`
	Partial   bool            `json:"partial,omitzero"`
}

// Card is a run's change card as a view shows it: its first files, up to 10
// and 2 KB of paths, how many more there are, and the lines of every file summed. Before and After are
// as on the run's own card; git.changes lists every file between them.
type Card struct {
	Files   []store.ChangedFile `json:"files"`
	More    int                 `json:"more,omitzero"`
	Added   int                 `json:"added"`
	Removed int                 `json:"removed"`
	Before  string              `json:"before,omitzero"`
	After   string              `json:"after,omitzero"`
}

// clip cuts text so that, written as a JSON string, it takes at most limit
// bytes, on a character boundary. whole is its length in bytes when it was
// cut, and 0 when it wasn't.
func clip(text string, limit int) (cut string, whole int) {
	written := 0

	for at, r := range text {
		size := encoded(r, utf8.RuneLen(r))
		if r == utf8.RuneError {
			size = 6
		}

		if written+size > limit {
			return text[:at], len(text)
		}

		written += size
	}

	return text, 0
}

// jsonSize is how many bytes text takes as a JSON string, quotes aside.
func jsonSize(text string) int {
	size := 0

	for _, r := range text {
		if r == utf8.RuneError {
			size += 6
		} else {
			size += encoded(r, utf8.RuneLen(r))
		}
	}

	return size
}

// encoded is how many bytes a character takes in a JSON string.
func encoded(r rune, size int) int {
	switch {
	case r == '"' || r == '\\' || r == '\n' || r == '\r' || r == '\t' || r == '\b' || r == '\f':
		return 2
	case r < 0x20 || r == 0x2028 || r == 0x2029:
		return 6
	}

	return size
}

// tail is where the end of text starts that, written as a JSON string,
// takes at most limit bytes, on a character boundary.
func tail(text []byte, limit int) int {
	sizes := 0

	for at := len(text); at > 0; {
		r, size := utf8.DecodeLastRune(text[:at])

		weight := encoded(r, size)
		if r == utf8.RuneError {
			weight = 6
		}

		if sizes+weight > limit {
			return at
		}

		sizes += weight
		at -= size
	}

	return 0
}

// label says in a line what a tool call does.
func label(name string, input []byte) string {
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
	case text("task") != "" || text("prompt") != "":
		line = name + ": " + text("task") + text("prompt")
	case text("path") != "":
		line = name + " " + text("path")
	case text("pattern") != "":
		line = name + " " + text("pattern")
	case len(fields) > 0:
		line = name + " " + string(input)
	}

	line, _ = strings.CutSuffix(strings.SplitN(line, "\n", 2)[0], "\r")
	line, _ = clip(line, labelLimit)

	return line
}

// lastCall is the latest tool call of an assistant message, if it has one.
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

// fold is a turn being put together from its entries in path order. Bodies
// a turn needs: its message, its last entry, and its last assistant message
// when it is the chat's latest turn. Tool results need only their outcome.
type fold struct {
	turn Turn
	last store.Outlined
}

func (f *fold) add(entry store.Outlined, message *Message, outcome *Outcome) {
	f.last = entry
	f.turn.Run = entry.Run

	switch Role(entry.Role) {
	case RoleUser:
		f.turn.ID = entry.ID

		if message != nil {
			f.turn.From = message.From
			f.turn.Text, f.turn.Clipped = clip(spoken(*message), messageLimit)
		}
	case RoleAssistant:
		f.turn.Work.Steps++
		f.turn.Answer = nil

		if message == nil {
			return
		}

		if call, ok := lastCall(*message); ok {
			f.turn.Work.Last = label(call.Name, call.Input)

			return
		}

		f.turn.Work.Last = ""
		text, whole := clip(spoken(*message), answerLimit)
		f.turn.Answer = &Reply{ID: entry.ID, Text: text, Clipped: whole}
	case RoleTool:
		f.turn.Work.Calls++
		f.turn.Answer = nil

		if outcome != nil && *outcome != "" && *outcome != OutcomeOK {
			f.turn.Work.Failed++
		}
	case RoleCompaction:
		f.turn.Work.Compacted = true
		f.turn.Answer = nil
	}
}

// segments splits a path into its turns: each starts at a user message. What
// comes before the first one, in a chat whose first entry isn't the owner's,
// is a turn of its own with no message.
func segments(path []store.Outlined) [][]store.Outlined {
	var turns [][]store.Outlined

	for i, entry := range path {
		if i == 0 || Role(entry.Role) == RoleUser {
			turns = append(turns, nil)
		}

		turns[len(turns)-1] = append(turns[len(turns)-1], entry)
	}

	return turns
}

// bodies reads what folding the given turns needs: the message and the last
// entry of each, the latest turn's last assistant message, for its last
// call, and only the outcome of each tool result.
func bodies(ctx context.Context, from store.Reader, chat id.Chat, turns [][]store.Outlined, open []store.Outlined) (map[id.Entry]Message, map[id.Entry]Outcome, error) {
	var messages, results []id.Entry

	for _, turn := range turns {
		latest := len(open) > 0 && open[0].ID == turn[0].ID
		answering := -1

		for i, entry := range slices.Backward(turn) {
			if latest && Role(entry.Role) == RoleAssistant {
				answering = i

				break
			}
		}

		for i, entry := range turn {
			switch {
			case Role(entry.Role) == RoleTool:
				results = append(results, entry.ID)
			case i == 0 || i == len(turn)-1 || i == answering:
				messages = append(messages, entry.ID)
			}
		}
	}

	read, err := store.EntriesByID[Message](ctx, from, chat, messages)
	if err != nil {
		return nil, nil, err
	}

	outcomes, err := store.Outcomes(ctx, from, chat, results)
	if err != nil {
		return nil, nil, err
	}

	byID := make(map[id.Entry]Message, len(read))
	for _, node := range read {
		byID[node.ID] = node.Body
	}

	outcome := make(map[id.Entry]Outcome, len(outcomes))
	for entry, said := range outcomes {
		outcome[entry] = Outcome(said)
	}

	return byID, outcome, nil
}

func folded(turn []store.Outlined, messages map[id.Entry]Message, outcomes map[id.Entry]Outcome, latest bool) fold {
	var f fold

	for _, entry := range turn {
		var message *Message
		if read, ok := messages[entry.ID]; ok {
			message = &read
		}

		var outcome *Outcome
		if read, ok := outcomes[entry.ID]; ok {
			outcome = &read
		}

		f.add(entry, message, outcome)
	}

	if !latest {
		f.turn.Work.Last = ""
	}

	return f
}

// page folds the turns of path that end before end, newest last, until they
// fill a page. earlier names the oldest turn sent when older ones are left.
func page(ctx context.Context, from store.Reader, chat id.Chat, path []store.Outlined, end int) (turns []Turn, latest *fold, earlier *id.Entry, err error) {
	all := segments(path[:end])
	if len(all) == 0 {
		return []Turn{}, nil, nil, nil
	}

	var open []store.Outlined
	if end == len(path) {
		open = all[len(all)-1]
	}

	siblings, err := branches(ctx, from, chat)
	if err != nil {
		return nil, nil, nil, err
	}

	used := 0
	at := len(all)

	// Turns are read a few at a time, newest first, until the page is full.
	for at > 0 && len(turns) < pageTurns {
		batch := all[max(0, at-5):at]

		messages, outcomes, err := bodies(ctx, from, chat, batch, open)
		if err != nil {
			return nil, nil, nil, err
		}

		full := false

		for _, turn := range slices.Backward(batch) {
			isOpen := len(open) > 0 && turn[0].ID == open[0].ID
			f := folded(turn, messages, outcomes, isOpen)
			f.turn.Branch = siblings[f.turn.ID]

			encoded, err := json.Marshal(f.turn)
			if err != nil {
				return nil, nil, nil, err
			}

			if len(turns) > 0 && (used+len(encoded) > turnBytes || len(turns) == pageTurns) {
				full = true

				break
			}

			used += len(encoded)
			turns = append(turns, f.turn)
			at--

			if isOpen {
				latest = &f
			}
		}

		if full {
			break
		}
	}

	slices.Reverse(turns)

	if at > 0 {
		earlier = &turns[0].ID
	}

	return turns, latest, earlier, nil
}

// branches places every message of the owner's that has siblings.
func branches(ctx context.Context, from store.Reader, chat id.Chat) (map[id.Entry]*Branch, error) {
	users, err := store.UserOutline(ctx, from, chat)
	if err != nil {
		return nil, err
	}

	byParent := map[id.Entry][]id.Entry{}

	for _, user := range users {
		var parent id.Entry
		if user.Parent != nil {
			parent = *user.Parent
		}

		byParent[parent] = append(byParent[parent], user.ID)
	}

	placed := map[id.Entry]*Branch{}

	for _, siblings := range byParent {
		if len(siblings) < 2 {
			continue
		}

		for i, sibling := range siblings {
			placed[sibling] = &Branch{Index: i + 1, Count: len(siblings)}
		}
	}

	return placed, nil
}

// views makes the views of runs whose entries end on path at the given
// numbers: a run with entries past that is partial.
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
		view.EndedAt, view.Before, view.After = run.EndedAt, run.Before, run.After

		if run.Changes != nil {
			card := Card{Before: run.Changes.Before, After: run.Changes.After, Files: []store.ChangedFile{}}

			// A card's paths take at most cardBytes, the same in every view
			// that shows the run.
			paths := cardBytes

			for _, file := range run.Changes.Files[:min(len(run.Changes.Files), cardFiles)] {
				if paths -= jsonSize(file.Path) + 40; paths < 0 {
					break
				}

				card.Files = append(card.Files, file)
			}

			card.More = len(run.Changes.Files) - len(card.Files)

			for _, file := range run.Changes.Files {
				card.Added += file.Added
				card.Removed += file.Removed
			}

			view.Changes = &card
		}

		shown[i] = view
	}

	return shown, nil
}

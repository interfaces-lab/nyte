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
	liveItems    = 64
	folderLimit  = 1 << 10
	inboxItems   = 10
	contextLook  = 64
)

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

type Branch struct {
	Index int `json:"index"`
	Count int `json:"count"`
}

type Work struct {
	Steps     int    `json:"steps,omitzero"`
	Calls     int    `json:"calls,omitzero"`
	Failed    int    `json:"failed,omitzero"`
	Last      string `json:"last,omitzero"`
	Compacted bool   `json:"compacted,omitzero"`
}

type Reply struct {
	ID      id.Entry `json:"id"`
	Text    string   `json:"text"`
	Clipped int      `json:"clipped,omitzero"`
}

type RunView struct {
	ID        id.Run          `json:"id"`
	Status    store.RunStatus `json:"status,omitzero"`
	Error     string          `json:"error,omitzero"`
	CreatedAt time.Time       `json:"created_at"`
	EndedAt   *time.Time      `json:"ended_at,omitzero"`
	Before    string          `json:"before,omitzero"`
	After     string          `json:"after,omitzero"`
	Changes   *Card           `json:"changes,omitzero"`
	Usage     *Usage          `json:"usage,omitzero"`
	Partial   bool            `json:"partial,omitzero"`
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

func page(ctx context.Context, from store.Reader, chat id.Chat, path []store.Outlined, end int) (turns []Turn, named []id.Run, earlier *id.Entry, err error) {
	var all [][]store.Outlined
	for i, entry := range path[:end] {
		if i == 0 || Role(entry.Role) == RoleUser {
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
	for _, group := range byParent {
		if len(group) < 2 {
			continue
		}
		for i, sibling := range group {
			siblings[sibling] = &Branch{Index: i + 1, Count: len(group)}
		}
	}

	used, at := 0, len(all)
	var size countWriter
	for at > 0 && len(turns) < pageTurns {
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
		messages := make(map[id.Entry]Message, len(read))
		for _, node := range read {
			messages[node.ID] = node.Body
		}

		full := false
		for _, entries := range slices.Backward(batch) {
			var t Turn
			for _, entry := range entries {
				t.Run = entry.Run
				switch Role(entry.Role) {
				case RoleUser:
					t.ID = entry.ID
					if msg, ok := messages[entry.ID]; ok {
						t.From = msg.From
						t.Text, t.Clipped = clip(spoken(msg), messageLimit)
					}
				case RoleAssistant:
					t.Work.Steps++
					t.Answer = nil
					if msg, ok := messages[entry.ID]; ok {
						if call, hasCall := lastCall(msg); hasCall {
							t.Work.Last = label(call.Name, "", call.Input)
						} else {
							t.Work.Last = ""
							text, whole := clip(spoken(msg), answerLimit)
							t.Answer = &Reply{ID: entry.ID, Text: text, Clipped: whole}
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
			if len(turns) > 0 && (used+int(size) > turnBytes || len(turns) == pageTurns) {
				full = true
				break
			}
			used += int(size)
			turns = append(turns, t)
			at--
		}
		if full {
			break
		}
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
		view.EndedAt, view.Before, view.After, view.Usage = run.EndedAt, run.Before, run.After, run.Usage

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

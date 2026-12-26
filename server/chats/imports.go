package chats

import (
	"cmp"
	"context"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// Said is a message as an agent's own session holds it, with when it was written there.
type Said struct {
	At      time.Time `json:"at"`
	Message Message   `json:"message"`
}

// Imported is a chat made from a session an agent such as Claude Code ran
// outside Nyte, or from a chat another server exported.
type Imported struct {
	ID     id.Chat
	Title  string
	Folder string
	// Model is what the chat answers with. Without one it follows the server's default.
	Model    store.Model
	Thinking store.Thinking
	Tools    []string
	Said     []Said
}

// Import makes the chat with what was said in the session, read through. Each of
// the owner's messages starts a run, completed, that holds what followed it. A
// tool call left without a result gets one with the outcome unknown, a result
// with no call before it is left out, and so are parts a run couldn't append.
// A file part stays when its file is in the chat's own folder of attachments,
// where the caller puts it first.
// then runs in the same write, with the last entry. Import changes nothing when
// the chat is there already, and refuses an ID whose chat was deleted.
func (c *Chats) Import(ctx context.Context, imported Imported, then func(tx *store.Tx, last id.Entry) error) error {
	if !filepath.IsAbs(imported.Folder) {
		return apiErrf(api.CodeBadRequest, "the folder %q isn't an absolute path", imported.Folder)
	}
	project, err := c.projectOf(ctx, imported.Folder)
	if err != nil {
		return err
	}

	var runs [][]store.Timed[Message]
	var open []Part
	called := map[string]bool{}
	var at time.Time
	add := func(message Message) {
		if len(runs) == 0 {
			runs = append(runs, nil)
		}
		runs[len(runs)-1] = append(runs[len(runs)-1], store.Timed[Message]{At: at, Body: message})
	}
	settle := func() {
		for _, call := range open {
			add(resultMessage(call, noResult, OutcomeUnknown, nil, 0))
		}
		open = nil
	}
	for _, said := range imported.Said {
		message := said.Message
		if said.At.After(at) {
			at = said.At
		}
		switch message.Role {
		case RoleUser:
			own := func(part Part) bool { return c.keeps(imported.ID, part) }
			if message.Parts = appendable(message.Parts, called, own); len(message.Parts) == 0 {
				continue
			}
			settle()
			runs = append(runs, nil)
			add(Message{Role: RoleUser, Parts: message.Parts, Job: message.Job, End: message.End, Answers: message.Answers})
		case RoleAssistant:
			if message.Parts = appendable(message.Parts, called, nil); len(message.Parts) == 0 {
				continue
			}
			settle()
			for _, part := range message.Parts {
				if part.Type == PartToolCall {
					open, called[part.ID] = append(open, part), true
				}
			}
			add(Message{Role: RoleAssistant, Parts: message.Parts})
		case RoleTool:
			called := slices.IndexFunc(open, func(call Part) bool { return call.ID == message.Call })
			if called < 0 {
				continue
			}
			call := open[called]
			open = slices.Delete(open, called, called+1)
			files := slices.DeleteFunc(slices.Clone(message.Parts), func(part Part) bool { return !c.keeps(imported.ID, part) })
			text, whole := spoken(message), (*Part)(nil)
			// A text cut before has its whole text in a file already.
			if !slices.ContainsFunc(files, func(part Part) bool { return strings.HasPrefix(part.Mime, "text/plain") }) {
				if text, whole, err = c.clipResult(imported.ID, text); err != nil {
					return err
				}
			}
			result := resultMessage(call, text, cmp.Or(message.Outcome, OutcomeOK), nil, 0)
			if whole != nil {
				result.Parts = append(result.Parts, *whole)
			}
			result.Parts = append(result.Parts, files...)
			add(result)
		case RoleCompaction:
			if text := spoken(message); text != "" {
				settle()
				add(textMessage(RoleCompaction, text))
			}
		}
	}
	settle()
	if len(runs) == 0 {
		return apiErr(api.CodeBadRequest, "the session holds no message to show")
	}

	return c.store.Write(ctx, func(tx *store.Tx) error {
		if _, exists, err := store.GetChat(ctx, tx, imported.ID); err != nil || exists {
			return err
		}
		if err := rejectDeleted(ctx, tx, imported.ID); err != nil {
			return err
		}
		first := runs[0][0].At
		chat := store.Chat{ID: imported.ID, Title: imported.Title, Folder: imported.Folder, Project: project, Thinking: imported.Thinking, Tools: imported.Tools, CreatedAt: first, UpdatedAt: first}
		if imported.Model != (store.Model{}) {
			chat.Model = &imported.Model
		}
		if err := store.InsertChat(ctx, tx, chat); err != nil {
			return err
		}
		last, err := store.InsertTranscript(ctx, tx, imported.ID, imported.Model, runs)
		if err != nil {
			return err
		}
		if err := store.MarkRead(ctx, tx, imported.ID, tx.Position()); err != nil {
			return err
		}
		return then(tx, last)
	})
}

// appendable keeps the parts runs.append would take, leaving out a tool call
// whose ID the chat or the message used already, and the files that are own.
func appendable(parts []Part, called map[string]bool, own func(Part) bool) []Part {
	kept := make([]Part, 0, len(parts))
	for _, part := range parts {
		if own != nil && own(part) {
			kept = append(kept, part)
			continue
		}
		if checkParts([]Part{part}) != nil || part.Type == PartToolCall && (called[part.ID] || slices.ContainsFunc(kept, func(other Part) bool { return other.ID == part.ID })) {
			continue
		}
		kept = append(kept, part)
	}
	return kept
}

package chats

import (
	"context"
	"os"
	"path/filepath"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// Exported is what was said in a chat, for another server to import.
type Exported struct {
	Title    string
	Model    *store.Model
	Thinking store.Thinking
	Tools    []string
	Said     []Said
	// Files are the files kept for the chat's messages, by the path a file
	// part names and with the path each is at now.
	Files map[string]string
}

// Export reads the messages on a chat's path, for Import on another server. A
// chat with a live run is refused. Subagents' chats stay behind, so a report of
// one reads as a message that says what it is, and names no chat.
func (c *Chats) Export(ctx context.Context, chat id.Chat) (Exported, error) {
	exported := Exported{Files: map[string]string{}}
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		saved, err := requireChat(ctx, from, chat)
		if err != nil {
			return err
		}
		if err := requireIdle(ctx, from, chat, "move it"); err != nil {
			return err
		}
		exported.Title, exported.Model, exported.Thinking, exported.Tools = saved.Title, saved.Model, saved.Thinking, saved.Tools
		if saved.Head == nil {
			return nil
		}
		path, err := store.Path[Message](ctx, from, chat, *saved.Head)
		if err != nil {
			return err
		}
		for _, node := range path {
			exported.Said = append(exported.Said, Said{At: node.At, Message: c.portable(node.Body, exported.Files)})
		}
		return nil
	})
	return exported, err
}

// portable is a message without what only this server can make sense of. The
// files it has that the server keeps are added to files.
func (c *Chats) portable(message Message, files map[string]string) Message {
	carried := Message{Role: message.Role, Parts: message.Parts, Call: message.Call, Outcome: message.Outcome, Answers: message.Answers}
	if message.Job != nil {
		carried.Job, carried.End = message.Job, message.End
	}
	if message.From != nil {
		carried.Parts = append([]Part{{Type: PartText, Text: "[Report from a subagent]"}}, message.Parts...)
	}
	for _, part := range carried.Parts {
		if part.Type != PartFile {
			continue
		}
		if _, kept := Uploaded(c.outputs, part.Path); !kept {
			continue
		}
		now := c.located(part.Path)
		if info, err := os.Stat(now); err == nil && info.Mode().IsRegular() {
			files[part.Path] = now
		}
	}
	return carried
}

// keeps says whether a file part is of a file in the chat's own folder.
func (c *Chats) keeps(chat id.Chat, part Part) bool {
	inside, ok := Uploaded(c.outputs, part.Path)
	return ok && part.Type == PartFile && filepath.Join(c.outputs, inside) == part.Path && filepath.Dir(filepath.Dir(inside)) == chat.String()
}

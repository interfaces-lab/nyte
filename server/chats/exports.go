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
	// Files are the files kept for the chat's messages, by the path a file part names and with the path each is at now.
	Files map[string]string
}

// Export reads the messages on a chat's path, for Import on another server.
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

func (c *Chats) keeps(chat id.Chat, part Part) bool {
	inside, ok := Uploaded(c.outputs, part.Path)
	return ok && part.Type == PartFile && filepath.Join(c.outputs, inside) == part.Path && filepath.Dir(filepath.Dir(inside)) == chat.String()
}

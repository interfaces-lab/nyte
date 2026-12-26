package moves

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// transcript is a chat as chat.json has it.
type transcript struct {
	Title    string         `json:"title,omitzero"`
	Model    store.Model    `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
	Tools    []string       `json:"tools,omitzero"`
	Said     []chats.Said   `json:"said"`
	// Files are the files that go along, in the order of their entries, each by
	// the path its parts name.
	Files []string `json:"files,omitzero"`
}

// pack encodes a chat and picks the files that fit in room beside it, the
// newest first. It answers with where they are.
func pack(said *chats.Exported, room int64) (encoded []byte, files []string, err error) {
	sent := transcript{Title: said.Title, Thinking: said.Thinking, Tools: said.Tools, Said: said.Said}
	if said.Model != nil {
		sent.Model = *said.Model
	}
	// The names of all the files are counted, whether they fit or not.
	sent.Files = slices.Collect(maps.Keys(said.Files))
	if encoded, err = json.Marshal(sent); err != nil {
		return nil, nil, err
	}
	room -= inTar(int64(len(encoded)))
	sent.Files = nil
	for _, message := range slices.Backward(said.Said) {
		for _, part := range message.Message.Parts {
			at, kept := said.Files[part.Path]
			if part.Type != chats.PartFile || !kept || slices.Contains(sent.Files, part.Path) {
				continue
			}
			info, err := os.Stat(at)
			if err != nil || inTar(info.Size()) > room {
				continue
			}
			room -= inTar(info.Size())
			sent.Files, files = append(sent.Files, part.Path), append(files, at)
		}
	}
	encoded, err = json.Marshal(sent)
	return encoded, files, err
}

// makeChat makes the chat a package has, in folder. Its files go where the
// server keeps those sent to the chat.
func (m *Moves) makeChat(ctx context.Context, from *contents, chat id.Chat, folder string) (err error) {
	var sent transcript
	if err := from.decode(chatEntry, &sent); err != nil {
		return err
	}
	kept := filepath.Join(m.opts.Attachments, chat.String())
	paths := map[string]string{}
	defer func() {
		if err == nil {
			return
		}
		for _, path := range paths {
			_ = os.RemoveAll(filepath.Dir(path))
		}
		_ = os.Remove(kept)
	}()
	for i, path := range sent.Files {
		name := filepath.Base(path)
		if name == "." || name == ".." || name == string(filepath.Separator) {
			return damaged(fmt.Sprintf("it names a file %q", path))
		}
		to := filepath.Join(kept, uuid.NewV7().String(), name)
		paths[path] = to
		if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
			return err
		}
		if err := from.extract(fmt.Sprintf(fileEntry, i), to); err != nil {
			return err
		}
	}
	for i := range sent.Said {
		sent.Said[i].Message.Parts = placed(sent.Said[i].Message.Parts, paths)
	}

	if sent.Model != (store.Model{}) && m.opts.Models.Check(sent.Model) != nil {
		sent.Model = store.Model{}
	}
	made := false
	err = m.opts.Chats.Import(ctx, chats.Imported{ID: chat, Title: sent.Title, Folder: folder, Model: sent.Model, Thinking: sent.Thinking, Tools: sent.Tools, Said: sent.Said}, func(*store.Tx, id.Entry) error {
		made = true
		return nil
	})
	if err == nil && !made {
		err = &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for another chat; make a new ID for each chat", chat)}
	}
	return err
}

// placed has the parts name files where they are now. One that didn't go along
// becomes a line that names it.
func placed(parts []chats.Part, paths map[string]string) []chats.Part {
	moved := slices.Clone(parts)
	for i, part := range moved {
		if part.Type != chats.PartFile {
			continue
		}
		to, here := paths[part.Path]
		if !here {
			moved[i] = chats.Part{Type: chats.PartText, Text: fmt.Sprintf("[The file %s stayed on the machine this chat was moved from.]", part.Name)}
			continue
		}
		moved[i].Path = to
		// A text that was cut names the file that has all of it.
		for j := range moved {
			if moved[j].Type == chats.PartText {
				moved[j].Text = strings.ReplaceAll(moved[j].Text, part.Path, to)
			}
		}
	}
	return moved
}

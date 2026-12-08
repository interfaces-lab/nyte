package chats

import (
	"cmp"
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Role string

const (
	RoleUser      Role = "user"
	RoleAssistant Role = "assistant"
	RoleTool      Role = "tool"

	RoleCompaction Role = "compaction"
)

func (Role) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{RoleUser, RoleAssistant, RoleTool, RoleCompaction}}
}

type PartType string

const (
	PartText     PartType = "text"
	PartThinking PartType = "thinking"
	PartToolCall PartType = "tool_call"

	PartFile PartType = "file"
)

func (PartType) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{PartText, PartThinking, PartToolCall, PartFile}}
}

type Outcome string

const (
	OutcomeOK      Outcome = "ok"
	OutcomeError   Outcome = "error"
	OutcomeUnknown Outcome = "unknown"

	OutcomeStopped Outcome = "stopped"
)

func (Outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OutcomeOK, OutcomeError, OutcomeUnknown, OutcomeStopped}}
}

type Part struct {
	Type      PartType       `json:"type"`
	Text      string         `json:"text,omitzero"`
	ID        string         `json:"id,omitzero"`
	Name      string         `json:"name,omitzero"`
	Input     api.JSONObject `json:"input,omitzero"`
	Signature string         `json:"signature,omitzero"`
	Path      string         `json:"path,omitzero"`
	Mime      string         `json:"mime,omitzero"`
	Size      int64          `json:"size,omitzero"`
}

type Message struct {
	Role    Role     `json:"role"`
	Parts   []Part   `json:"parts"`
	Call    string   `json:"call,omitzero"`
	Name    string   `json:"name,omitzero"`
	Outcome Outcome  `json:"outcome,omitzero"`
	Edits   []Edit   `json:"edits,omitzero"`
	From    *id.Chat `json:"from,omitzero"`
	Usage   *Usage   `json:"usage,omitzero"`
}

type Usage = store.Usage

type Entry struct {
	ID        id.Entry  `json:"id"`
	Number    int       `json:"number"`
	Parent    *id.Entry `json:"parent,omitzero"`
	Run       id.Run    `json:"run"`
	CreatedAt time.Time `json:"created_at"`
	Message   Message   `json:"message"`
	Snapshot  string    `json:"after,omitzero"`
}

type sendParams struct {
	api.Object

	Chat     id.Chat        `json:"chat"`
	ID       id.Entry       `json:"id"`
	Text     string         `json:"text,omitzero"`
	Files    []Attachment   `json:"files,omitzero"`
	Delivery store.Delivery `json:"delivery,omitzero"`
}

type editParams struct {
	api.Object

	Chat  id.Chat      `json:"chat"`
	ID    id.Entry     `json:"id"`
	Entry id.Entry     `json:"entry"`
	Text  string       `json:"text,omitzero"`
	Files []Attachment `json:"files,omitzero"`
}

type moveParams struct {
	api.Object

	Chat  id.Chat  `json:"chat"`
	Entry id.Entry `json:"entry"`
}

type entryResult struct {
	api.Object

	Entry Entry `json:"entry"`
}

func (c *Chats) send(ctx context.Context, _ api.Owner, p sendParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "chats.send: the message is empty; give text, files or both"}
	}

	defer c.sendingAlone(p.ID)()

	chat, err := requireChat(ctx, c.store, p.Chat)
	if err != nil {
		return api.None{}, err
	}

	paths, err := resolve(chat.Folder, p.Files)
	if err != nil {
		return api.None{}, err
	}

	again, err := resent(ctx, c.store, p.Chat, p.ID, p.Text, paths)
	if err != nil {
		return api.None{}, err
	}

	if again {
		return api.None{}, nil
	}

	files, err := describe(paths)
	if err != nil {
		return api.None{}, err
	}

	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		again, err := resent(ctx, tx, p.Chat, p.ID, p.Text, paths)
		if err != nil || again {
			return err
		}

		if chat.Title == "" {
			title := p.Text
			if title == "" {
				title = files[0].Name
			}

			if err := store.RenameChat(ctx, tx, p.Chat, titleFrom(title)); err != nil {
				return err
			}
		}

		return enqueue(ctx, tx, chat, store.Item{ID: p.ID, Delivery: cmp.Or(p.Delivery, store.DeliverySteer), Text: p.Text, Files: files})
	})
}

func (c *Chats) edit(ctx context.Context, _ api.Owner, p editParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "chats.edit: the message is empty; give text, files or both"}
	}

	defer c.sendingAlone(p.ID)()

	chat, err := requireChat(ctx, c.store, p.Chat)
	if err != nil {
		return api.None{}, err
	}

	paths, err := resolve(chat.Folder, p.Files)
	if err != nil {
		return api.None{}, err
	}

	again, err := resent(ctx, c.store, p.Chat, p.ID, p.Text, paths)
	if err != nil {
		return api.None{}, err
	}

	if again {
		return api.None{}, nil
	}

	if _, targetErr := editable(ctx, c.store, p); targetErr != nil {
		return api.None{}, targetErr
	}

	files, err := describe(paths)
	if err != nil {
		return api.None{}, err
	}

	live, running, err := store.LiveRun(ctx, c.store, p.Chat)
	if err != nil {
		return api.None{}, err
	}

	if running {
		if err := c.stop(ctx, live); err != nil {
			return api.None{}, err
		}
	}

	return c.write(ctx, func(tx *store.Tx) error {
		target, err := editable(ctx, tx, p)
		if err != nil {
			return err
		}

		if err := requireIdle(ctx, tx, p.Chat, "edit a message"); err != nil {
			return err
		}

		return startRun(ctx, tx, p.Chat, target.Parent, []store.Item{{ID: p.ID, Text: p.Text, Files: files}})
	})
}

func (c *Chats) sendingAlone(message id.Entry) func() {
	for {
		c.mu.Lock()

		other, busy := c.sending[message]
		if !busy {
			done := make(chan struct{})
			c.sending[message] = done
			c.mu.Unlock()

			return func() {
				c.mu.Lock()
				delete(c.sending, message)
				c.mu.Unlock()
				close(done)
			}
		}

		c.mu.Unlock()
		<-other
	}
}

func editable(ctx context.Context, from store.Reader, p editParams) (store.Node[Message], error) {
	target, err := requireEntry(ctx, from, p.Chat, p.Entry)
	if err != nil {
		return target, err
	}

	if target.Body.Role != RoleUser {
		return target, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("entry %s isn't your message, so it can't be edited", p.Entry)}
	}

	return target, nil
}

func (c *Chats) move(ctx context.Context, _ api.Owner, p moveParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		target, err := requireEntry(ctx, tx, p.Chat, p.Entry)
		if err != nil {
			return err
		}

		if idleErr := requireIdle(ctx, tx, p.Chat, "move to another entry"); idleErr != nil {
			return idleErr
		}

		path, err := store.Path[Message](ctx, tx, p.Chat, target.ID)
		if err != nil {
			return err
		}

		if _, open := calls(path); len(open) > 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("entry %s leaves tool call %q without its result; move to an entry after the results", target.ID, open[0].ID)}
		}

		return store.MoveHead(ctx, tx, p.Chat, target.ID)
	})
}

func resent(ctx context.Context, from store.Reader, chat id.Chat, message id.Entry, text string, paths []string) (bool, error) {
	asked := asSent{text: text, files: strings.Join(paths, "\x00")}

	landed, found, err := store.Lookup[Message](ctx, from, message)
	if err != nil {
		return false, err
	}

	if found {
		if landed.Chat != chat || landed.Body.Role != RoleUser || sentAs(landed.Body) != asked {
			return true, idConflict(message)
		}

		return true, nil
	}

	waiting, in, found, err := store.Waiting(ctx, from, message)
	if err != nil {
		return false, err
	}

	if !found {
		waiting, in, found, err = store.Withdrawn(ctx, from, message)
		if err != nil || !found {
			return false, err
		}
	}

	if in != chat || sentAs(userMessage(waiting.Text, waiting.Files)) != asked {
		return true, idConflict(message)
	}

	return true, nil
}

type asSent struct {
	text  string
	files string
}

func sentAs(message Message) asSent {
	var sent asSent

	var paths []string

	for _, part := range message.Parts {
		switch part.Type {
		case PartText:
			sent.text += part.Text
		case PartFile:
			paths = append(paths, part.Path)
		}
	}

	sent.files = strings.Join(paths, "\x00")

	return sent
}

func idConflict(used id.Entry) error {
	return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for something else; make a new ID for each message", used)}
}

func requireIdle(ctx context.Context, from store.Reader, chat id.Chat, change string) error {
	run, live, err := store.LiveRun(ctx, from, chat)
	if err != nil {
		return err
	}

	if live {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("run %s is %s in chat %s; stop it to %s", run.ID, run.Status, chat, change)}
	}

	return nil
}

func requireEntry(ctx context.Context, from store.Reader, chat id.Chat, entry id.Entry) (store.Node[Message], error) {
	node, found, err := store.Lookup[Message](ctx, from, entry)
	if err != nil {
		return node, err
	}

	if !found || node.Chat != chat {
		return node, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("entry %s isn't in chat %s", entry, chat)}
	}

	return node, nil
}

func titleFrom(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")

	if cut := []rune(line); len(cut) > 60 {
		return strings.TrimSpace(string(cut[:60])) + "…"
	}

	return line
}

func textMessage(role Role, text string) Message {
	if text == "" {
		return Message{Role: role, Parts: []Part{}}
	}

	return Message{Role: role, Parts: []Part{{Type: PartText, Text: text}}}
}

func checkParts(parts []Part) error {
	if len(parts) == 0 {
		return &api.Error{Code: api.CodeBadRequest, Message: "runs.append: parts is empty"}
	}

	called := map[string]bool{}

	for i, part := range parts {
		problem := partProblem(part)

		if problem == "" && part.Type == PartToolCall && called[part.ID] {
			problem = fmt.Sprintf("tool call id %q is already used in this message", part.ID)
		}

		if problem != "" {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("runs.append: parts[%d]: %s", i, problem)}
		}

		if part.Type == PartToolCall {
			called[part.ID] = true
		}
	}

	return nil
}

func partProblem(part Part) string {
	hasCall := part.ID != "" || part.Name != "" || part.Input != nil

	switch part.Type {
	case PartText:
		if part.Text == "" || hasCall {
			return "a text part takes text, and no id, name or input"
		}
	case PartThinking:
		if (part.Text == "" && part.Signature == "") || hasCall {
			return "a thinking part takes text or a signature, and no id, name or input"
		}
	case PartToolCall:
		if part.ID == "" || part.Name == "" || part.Input == nil || part.Text != "" {
			return "a tool_call part takes id, name and input, and no text"
		}

		if jsonSize(part.ID) > nameLimit || jsonSize(part.Name) > nameLimit {
			return fmt.Sprintf("a tool_call's id and name take at most %d bytes each written out", nameLimit)
		}
	case PartFile:
		return "a file part comes only with one of the owner's messages, from the files sent with it"
	}

	return ""
}

func entryFrom(node store.Node[Message]) Entry {
	return Entry{ID: node.ID, Number: node.Number, Parent: node.Parent, Run: node.Run, CreatedAt: node.At, Message: node.Body, Snapshot: node.Snapshot}
}

func entriesFrom(nodes []store.Node[Message]) []Entry {
	entries := make([]Entry, len(nodes))

	for i, node := range nodes {
		entries[i] = entryFrom(node)
	}

	return entries
}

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

	// RoleCompaction is a summary that stands in for every entry before it
	// when the chat is given to a model.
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
)

func (PartType) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{PartText, PartThinking, PartToolCall}}
}

type Outcome string

const (
	OutcomeOK      Outcome = "ok"
	OutcomeError   Outcome = "error"
	OutcomeUnknown Outcome = "unknown"

	// OutcomeStopped is a tool that was ended before it finished, because
	// its run was. It didn't fail.
	OutcomeStopped Outcome = "stopped"
)

func (Outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OutcomeOK, OutcomeError, OutcomeUnknown, OutcomeStopped}}
}

// Part is one piece of a message. Which fields it uses depends on Type: text
// and thinking use Text, and a tool_call uses ID, Name and Input.
type Part struct {
	Type      PartType       `json:"type"`
	Text      string         `json:"text,omitzero"`
	ID        string         `json:"id,omitzero"`
	Name      string         `json:"name,omitzero"`
	Input     api.JSONObject `json:"input,omitzero"`
	Signature string         `json:"signature,omitzero"`
}

// Message is an entry's content. A tool message is the result of one tool
// call: Call and Name say which, Outcome says how it went, and Edits are the
// edit records of the files it wrote.
//
// A user message is the owner's unless From names the chat that sent it: the
// report of a chat an agent started.
//
// A compaction is the engine's summary of the chat so far, as one text part.
// The entries before it stay in the chat for the owner to read; a model is
// given the summary in their place.
type Message struct {
	Role    Role     `json:"role"`
	Parts   []Part   `json:"parts"`
	Call    string   `json:"call,omitzero"`
	Name    string   `json:"name,omitzero"`
	Outcome Outcome  `json:"outcome,omitzero"`
	Edits   []Edit   `json:"edits,omitzero"`
	From    *id.Chat `json:"from,omitzero"`
}

// Entry is a message in a chat's tree. Snapshot names the state of the
// chat's folder right after the tool whose result the entry is.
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
	Text     string         `json:"text"`
	Delivery store.Delivery `json:"delivery,omitzero"`
}

type editParams struct {
	api.Object

	Chat  id.Chat  `json:"chat"`
	ID    id.Entry `json:"id"`
	Entry id.Entry `json:"entry"`
	Text  string   `json:"text"`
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

func (c *Chats) send(ctx context.Context, _ api.Owner, p sendParams) (written, error) {
	if p.Text == "" {
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: "chats.send: text is empty"}
	}

	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		again, err := resent(ctx, tx, p.Chat, p.ID, p.Text)
		if err != nil || again {
			return err
		}

		if chat.Title == "" {
			if err := store.RenameChat(ctx, tx, p.Chat, titleFrom(p.Text)); err != nil {
				return err
			}
		}

		return enqueue(ctx, tx, chat, store.Item{ID: p.ID, Delivery: cmp.Or(p.Delivery, store.DeliverySteer), Text: p.Text})
	})
}

func (c *Chats) edit(ctx context.Context, _ api.Owner, p editParams) (written, error) {
	if p.Text == "" {
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: "chats.edit: text is empty"}
	}

	// An edit that will be refused, or that already applied, must not stop a
	// run. So it is checked before the run is stopped, and stopping takes as
	// long as the run's tools take to end, so it can't happen inside a write.
	again, err := resent(ctx, c.store, p.Chat, p.ID, p.Text)
	if err != nil {
		return written{}, err
	}

	if again {
		return written{Cursor: c.store.Seq()}, nil
	}

	if _, targetErr := editable(ctx, c.store, p); targetErr != nil {
		return written{}, targetErr
	}

	live, running, err := store.LiveRun(ctx, c.store, p.Chat)
	if err != nil {
		return written{}, err
	}

	if running {
		if _, err := c.stop(ctx, live); err != nil {
			return written{}, err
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

		return startRun(ctx, tx, p.Chat, target.Parent, []store.Item{{ID: p.ID, Text: p.Text}})
	})
}

// editable returns the message an edit replaces, which has to be one of the
// owner's.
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

func (c *Chats) move(ctx context.Context, _ api.Owner, p moveParams) (written, error) {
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

		// A branch that continued from here would carry a tool call with no
		// result, and nothing could ever give it one: its results are on the
		// branch being left.
		if _, open := calls(path); len(open) > 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("entry %s leaves tool call %q without its result; move to an entry after the results", target.ID, open[0].ID)}
		}

		return store.MoveHead(ctx, tx, p.Chat, target.ID)
	})
}

// resent reports whether the chat already has this message under this ID,
// landed or waiting: the call is then a resend of one that took effect. An
// ID that names anything else is refused, because answering as if the message
// had been taken would lose it.
func resent(ctx context.Context, from store.Reader, chat id.Chat, message id.Entry, text string) (bool, error) {
	landed, found, err := store.Lookup[Message](ctx, from, message)
	if err != nil {
		return false, err
	}

	if found {
		if landed.Chat != chat || landed.Body.Role != RoleUser || len(landed.Body.Parts) != 1 || landed.Body.Parts[0].Text != text {
			return true, idConflict(message)
		}

		return true, nil
	}

	waiting, in, found, err := store.Waiting(ctx, from, message)
	if err != nil || !found {
		return false, err
	}

	if in != chat || waiting.Text != text {
		return true, idConflict(message)
	}

	return true, nil
}

// idConflict refuses an ID that was already used for something else.
func idConflict(used id.Entry) error {
	return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for something else; make a new ID for each message", used)}
}

// requireIdle refuses a change of branch while a run is live: the run writes
// after the chat's head, which the change would move from under it.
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

// titleFrom makes a chat's title from its first message: the first line, cut
// to a length that fits a list.
func titleFrom(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")

	if cut := []rune(line); len(cut) > 60 {
		return strings.TrimSpace(string(cut[:60])) + "…"
	}

	return line
}

// textMessage builds a message of plain text. No text makes a message with
// no parts, which is what a tool that printed nothing leaves.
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

// partProblem says what is wrong with a part's fields for its type, or
// nothing when they fit.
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

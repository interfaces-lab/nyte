package chats

import (
	"cmp"
	"context"
	"fmt"
	"slices"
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
)

func (Role) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{RoleUser, RoleAssistant, RoleTool}}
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
)

func (Outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OutcomeOK, OutcomeError, OutcomeUnknown}}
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
// call: Call and Name say which, and Outcome says how it went.
type Message struct {
	Role    Role    `json:"role"`
	Parts   []Part  `json:"parts"`
	Call    string  `json:"call,omitzero"`
	Name    string  `json:"name,omitzero"`
	Outcome Outcome `json:"outcome,omitzero"`
}

type Entry struct {
	ID        id.Entry  `json:"id"`
	Number    int       `json:"number"`
	Parent    *id.Entry `json:"parent,omitzero"`
	Run       *id.Run   `json:"run,omitzero"`
	CreatedAt time.Time `json:"created_at"`
	Message   Message   `json:"message"`
}

type sendParams struct {
	api.Object

	Chat     id.Chat    `json:"chat"`
	Request  id.Request `json:"request"`
	Text     string     `json:"text"`
	Delivery Delivery   `json:"delivery,omitzero"`
}

type editParams struct {
	api.Object

	Chat    id.Chat    `json:"chat"`
	Request id.Request `json:"request"`
	Entry   id.Entry   `json:"entry"`
	Text    string     `json:"text"`
}

type moveParams struct {
	api.Object

	Chat    id.Chat    `json:"chat"`
	Request id.Request `json:"request"`
	Entry   id.Entry   `json:"entry"`
}

type historyParams struct {
	api.Object

	Chat  id.Chat   `json:"chat"`
	Entry *id.Entry `json:"entry,omitzero"`
}

type compareParams struct {
	api.Object

	Chat id.Chat  `json:"chat"`
	A    id.Entry `json:"a"`
	B    id.Entry `json:"b"`
}

type entryResult struct {
	api.Object

	Entry Entry `json:"entry"`
}

type deliveryResult struct {
	api.Object

	Item   id.Entry       `json:"item"`
	Entry  *Entry         `json:"entry,omitzero"`
	Run    *Run           `json:"run,omitzero"`
	Cursor store.Sequence `json:"cursor"`
}

type moveResult struct {
	api.Object

	Item   id.Entry       `json:"item"`
	Entry  *Entry         `json:"entry,omitzero"`
	Cursor store.Sequence `json:"cursor"`
}

type historyResult struct {
	api.Object

	Entries []Entry `json:"entries"`
}

type treeResult struct {
	api.Object

	Head    *id.Entry `json:"head,omitzero"`
	Entries []Entry   `json:"entries"`
}

type compareResult struct {
	api.Object

	Ancestor *Entry  `json:"ancestor,omitzero"`
	A        []Entry `json:"a"`
	B        []Entry `json:"b"`
}

func (c *Chats) send(ctx context.Context, _ api.Owner, p sendParams) (deliveryResult, error) {
	if p.Text == "" {
		return deliveryResult{}, &api.Error{Code: api.CodeBadRequest, Message: "chats.send: text is empty"}
	}

	return writeOnce(ctx, c.store, methodSend, p.Request, p, func(tx *store.Tx) (deliveryResult, error) {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return deliveryResult{}, err
		}

		return enqueue(ctx, tx, p.Chat, store.Item{
			ID:       id.NewEntry(),
			Kind:     string(KindMessage),
			Delivery: string(cmp.Or(p.Delivery, DeliverySteer)),
			Text:     p.Text,
		})
	})
}

func (c *Chats) edit(ctx context.Context, _ api.Owner, p editParams) (deliveryResult, error) {
	if p.Text == "" {
		return deliveryResult{}, &api.Error{Code: api.CodeBadRequest, Message: "chats.edit: text is empty"}
	}

	return writeOnce(ctx, c.store, methodEdit, p.Request, p, func(tx *store.Tx) (deliveryResult, error) {
		target, err := requireEntry(ctx, tx, p.Chat, p.Entry)
		if err != nil {
			return deliveryResult{}, err
		}

		if target.Body.Role != RoleUser {
			return deliveryResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("entry %s isn't your message, so it can't be edited", p.Entry)}
		}

		return enqueue(ctx, tx, p.Chat, store.Item{ID: id.NewEntry(), Kind: string(KindEdit), Text: p.Text, Target: &target.ID})
	})
}

func (c *Chats) move(ctx context.Context, _ api.Owner, p moveParams) (moveResult, error) {
	return writeOnce(ctx, c.store, methodMove, p.Request, p, func(tx *store.Tx) (moveResult, error) {
		target, err := requireEntry(ctx, tx, p.Chat, p.Entry)
		if err != nil {
			return moveResult{}, err
		}

		path, err := requirePath(ctx, tx, p.Chat, target.ID)
		if err != nil {
			return moveResult{}, err
		}

		// A branch that continued from here would carry a tool call with no
		// result, and nothing could ever give it one: its results are on the
		// branch being left.
		if open := unanswered(path); len(open) > 0 {
			return moveResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("entry %s leaves tool call %q without its result; move to an entry after the results", target.ID, open[0].ID)}
		}

		moved, err := enqueue(ctx, tx, p.Chat, store.Item{ID: id.NewEntry(), Kind: string(KindMove), Target: &target.ID})

		return moveResult{Item: moved.Item, Entry: moved.Entry, Cursor: moved.Cursor}, err
	})
}

func (c *Chats) history(ctx context.Context, _ api.Owner, p historyParams) (historyResult, error) {
	result := historyResult{Entries: []Entry{}}

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		if _, err := requireChat(ctx, from, p.Chat); err != nil {
			return err
		}

		tip := p.Entry

		if tip == nil {
			head, err := store.Head(ctx, from, p.Chat)
			if err != nil {
				return err
			}

			if head == nil {
				return nil
			}

			tip = head
		}

		path, err := requirePath(ctx, from, p.Chat, *tip)
		result.Entries = entriesFrom(path)

		return err
	})

	return result, err
}

func (c *Chats) tree(ctx context.Context, _ api.Owner, p chatParams) (treeResult, error) {
	var result treeResult

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		if _, err := requireChat(ctx, from, p.Chat); err != nil {
			return err
		}

		nodes, err := store.Tree[Message](ctx, from, p.Chat)
		if err != nil {
			return err
		}

		result.Entries = entriesFrom(nodes)
		result.Head, err = store.Head(ctx, from, p.Chat)

		return err
	})

	return result, err
}

func (c *Chats) compare(ctx context.Context, _ api.Owner, p compareParams) (compareResult, error) {
	var result compareResult

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		a, err := requirePath(ctx, from, p.Chat, p.A)
		if err != nil {
			return err
		}

		b, err := requirePath(ctx, from, p.Chat, p.B)
		if err != nil {
			return err
		}

		shared := 0

		for shared < min(len(a), len(b)) && a[shared].ID == b[shared].ID {
			shared++
		}

		result.A, result.B = entriesFrom(a[shared:]), entriesFrom(b[shared:])

		if shared > 0 {
			result.Ancestor = new(entryFrom(a[shared-1]))
		}

		return nil
	})

	return result, err
}

// unanswered lists the tool calls on a branch that have no result on it.
func unanswered(path []store.Node[Message]) []Part {
	var open []Part

	for _, node := range path {
		switch node.Body.Role {
		case RoleAssistant:
			for _, part := range node.Body.Parts {
				if part.Type == PartToolCall {
					open = append(open, part)
				}
			}
		case RoleTool:
			open = slices.DeleteFunc(open, func(call Part) bool { return call.ID == node.Body.Call })
		}
	}

	return open
}

func requireEntry(ctx context.Context, from store.Reader, chat id.Chat, entry id.Entry) (store.Node[Message], error) {
	node, found, err := store.Lookup[Message](ctx, from, chat, entry)
	if err != nil {
		return node, err
	}

	if !found {
		return node, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("entry %s isn't in chat %s", entry, chat)}
	}

	return node, nil
}

func requirePath(ctx context.Context, from store.Reader, chat id.Chat, tip id.Entry) ([]store.Node[Message], error) {
	path, err := store.Path[Message](ctx, from, chat, tip)
	if err != nil {
		return nil, err
	}

	if len(path) == 0 {
		return nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("entry %s isn't in chat %s", tip, chat)}
	}

	return path, nil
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
	}

	return ""
}

func entryFrom(node store.Node[Message]) Entry {
	return Entry{ID: node.ID, Number: node.Number, Parent: node.Parent, Run: node.Run, CreatedAt: node.At, Message: node.Body}
}

func entriesFrom(nodes []store.Node[Message]) []Entry {
	entries := make([]Entry, len(nodes))

	for i, node := range nodes {
		entries[i] = entryFrom(node)
	}

	return entries
}

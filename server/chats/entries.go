package chats

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Role string

const (
	RoleUser       Role = "user"
	RoleAssistant  Role = "assistant"
	RoleTool       Role = "tool"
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
	PartFile     PartType = "file"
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
	Text      string         `json:"text,omitzero" jsonschema:"a text or thinking part's text; on an image a tool returned, how it was scaled to send to the model"`
	ID        string         `json:"id,omitzero"`
	Name      string         `json:"name,omitzero"`
	Input     api.JSONObject `json:"input,omitzero"`
	Signature string         `json:"signature,omitzero"`
	Path      string         `json:"path,omitzero"`
	Mime      string         `json:"mime,omitzero"`
	Size      int64          `json:"size,omitzero"`
}

type Message struct {
	Child     *id.Chat     `json:"child,omitzero"`
	Role      Role         `json:"role"`
	Parts     []Part       `json:"parts"`
	Call      string       `json:"call,omitzero"`
	Name      string       `json:"name,omitzero"`
	Outcome   Outcome      `json:"outcome,omitzero"`
	Edits     []Edit       `json:"edits,omitzero" jsonschema:"on a tool result, the first 256 files it wrote"`
	MoreEdits int          `json:"more_edits,omitzero" jsonschema:"how many files it wrote past those in edits"`
	From      *id.Chat     `json:"from,omitzero" jsonschema:"on a subagent's report to its parent, the subagent's chat"`
	End       store.End    `json:"end,omitzero" jsonschema:"with from, how the run that wrote the report ended; with job, how the job did"`
	Job       *Job         `json:"job,omitzero" jsonschema:"on the server's report that a background job ended, the job; absent on any other message"`
	Answers   *Answers     `json:"answers,omitzero" jsonschema:"on the owner's answer to a question the agent stopped waiting on, what it answers; absent on any other message"`
	SentBy    *Sender      `json:"sent_by,omitzero" jsonschema:"on what an agent sent its subagent, the task or a later message: the agent; absent on any other message"`
	Usage     *Usage       `json:"usage,omitzero"`
	Calls     []NestedCall `json:"calls,omitzero" jsonschema:"on a tool result, the calls its tool made inside it with tools.nest, such as a script's, in the order they started, the first 256"`
	MoreCalls int          `json:"more_calls,omitzero" jsonschema:"how many calls it made past those in calls"`
	Spans     []Span       `json:"spans,omitzero" jsonschema:"on an assistant message, when its text and thinking parts streamed through runs.progress, by the part's index; a part that didn't stream has none"`
}

type Span struct {
	Part  int       `json:"part"`
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
}

type Usage = store.Usage

type Answers = store.Answers

type Sender = store.Sender

type Job = store.Job

type Entry struct {
	ID        id.Entry  `json:"id"`
	Number    int       `json:"number"`
	Parent    *id.Entry `json:"parent,omitzero"`
	Run       id.Run    `json:"run"`
	CreatedAt time.Time `json:"created_at"`
	Message   Message   `json:"message"`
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
	Chat     id.Chat        `json:"chat"`
	ID       id.Entry       `json:"id"`
	Entry    id.Entry       `json:"entry"`
	Text     string         `json:"text,omitzero"`
	Files    []Attachment   `json:"files,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
}

type entryParams struct {
	api.Object
	Chat  id.Chat  `json:"chat"`
	Entry id.Entry `json:"entry"`
}

type entryResult struct {
	api.Object
	Entry Entry `json:"entry"`
}

func apiErr(code api.Code, msg string) error {
	return &api.Error{Code: code, Message: msg}
}

func apiErrf(code api.Code, format string, args ...any) error {
	return &api.Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

func (c *Chats) send(ctx context.Context, _ api.Owner, p sendParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, apiErr(api.CodeBadRequest, "chats.send: the message is empty; give text, files or both")
	}
	var paths []string
	var files []store.File
	var unread error
	if len(p.Files) > 0 {
		var again bool
		if err := c.store.Read(ctx, func(from *store.Snapshot) error {
			chat, err := requireChat(ctx, from, p.Chat)
			if err != nil {
				return err
			}
			if paths, err = resolvePaths(chat.Folder, p.Files); err != nil {
				return err
			}
			again, err = resent(ctx, from, p.Chat, p.ID, p.Text, paths)
			return err
		}); err != nil || again {
			return api.None{}, err
		}
		files, unread = describeFiles(paths)
	}
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		if dup, err := resent(ctx, tx, p.Chat, p.ID, p.Text, paths); err != nil || dup {
			return err
		}
		// Its files don't matter if another send of it landed since the read.
		if unread != nil {
			return unread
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
		return api.None{}, apiErr(api.CodeBadRequest, "chats.edit: the message is empty; give text, files or both")
	}
	if err := c.offered(p.Model); err != nil {
		return api.None{}, err
	}
	var paths []string
	var again, running bool
	var live store.Run
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}
		if paths, err = resolvePaths(chat.Folder, p.Files); err != nil {
			return err
		}
		if again, err = resent(ctx, from, p.Chat, p.ID, p.Text, paths); err != nil || again {
			return err
		}
		if _, err = editable(ctx, from, p); err != nil {
			return err
		}
		live, running, err = store.LiveRun(ctx, from, p.Chat)
		return err
	}); err != nil || again {
		return api.None{}, err
	}
	files, err := describeFiles(paths)
	if err != nil {
		return api.None{}, err
	}
	if running {
		if _, err := c.stop(ctx, live, stopOnTheWay); err != nil {
			return api.None{}, err
		}
	}

	return c.write(ctx, func(tx *store.Tx) error {
		if dup, err := resent(ctx, tx, p.Chat, p.ID, p.Text, paths); err != nil || dup {
			return err
		}
		target, err := editable(ctx, tx, p)
		if err != nil {
			return err
		}
		if err := requireIdle(ctx, tx, p.Chat, "edit a message"); err != nil {
			return err
		}
		if err := setModel(ctx, tx, p.Chat, p.Model, p.Thinking); err != nil {
			return err
		}
		return startRun(ctx, tx, p.Chat, target.Parent, []store.Item{{ID: p.ID, Text: p.Text, Files: files}})
	})
}

func editable(ctx context.Context, from store.Reader, p editParams) (store.Node[Message], error) {
	target, err := requireEntry(ctx, from, p.Chat, p.Entry)
	if err != nil {
		return target, err
	}
	if target.Body.Role != RoleUser {
		return target, apiErrf(api.CodeBadRequest, "entry %s isn't your message, so it can't be edited", p.Entry)
	}
	return target, nil
}

func (c *Chats) move(ctx context.Context, _ api.Owner, p entryParams) (api.None, error) {
	// The path to an entry of an idle chat never changes, so it is read before
	// the write, which every other write waits for.
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		if err := movable(ctx, from, p); err != nil {
			return err
		}
		path, err := store.Path[Message](ctx, from, p.Chat, p.Entry)
		if err != nil {
			return err
		}
		if _, open := calls(path); len(open) > 0 {
			return apiErrf(api.CodeConflict, "entry %s leaves tool call %q without its result; move to an entry after the results", p.Entry, open[0].ID)
		}
		return nil
	}); err != nil {
		return api.None{}, err
	}
	pathRead(p.Chat)

	return c.write(ctx, func(tx *store.Tx) error {
		if err := movable(ctx, tx, p); err != nil {
			return err
		}
		return store.MoveHead(ctx, tx, p.Chat, p.Entry)
	})
}

func movable(ctx context.Context, from store.Reader, p entryParams) error {
	if _, err := requireEntry(ctx, from, p.Chat, p.Entry); err != nil {
		return err
	}
	return requireIdle(ctx, from, p.Chat, "move to another entry")
}

func resent(ctx context.Context, from store.Reader, chat id.Chat, message id.Entry, text string, paths []string) (bool, error) {
	if landed, found, err := store.Lookup[Message](ctx, from, message); err != nil {
		return false, err
	} else if found {
		if landed.Chat != chat || landed.Body.Role != RoleUser || !sameSent(landed.Body, text, paths) {
			return true, idConflict(message)
		}
		return true, nil
	}

	waiting, in, found, err := store.Waiting(ctx, from, message)
	if err != nil {
		return false, err
	}
	if !found {
		if waiting, in, found, err = store.Withdrawn(ctx, from, message); err != nil || !found {
			return false, err
		}
	}
	if in != chat || waiting.Text != text || !slices.EqualFunc(waiting.Files, paths, func(f store.File, p string) bool { return f.Path == p }) {
		return true, idConflict(message)
	}
	return true, nil
}

func sameSent(msg Message, text string, paths []string) bool {
	var got strings.Builder
	var files []string
	for _, part := range msg.Parts {
		switch part.Type {
		case PartText:
			got.WriteString(part.Text)
		case PartFile:
			files = append(files, part.Path)
		}
	}
	return got.String() == text && slices.Equal(files, paths)
}

func idConflict(used id.Entry) error {
	return apiErrf(api.CodeConflict, "the ID %s is already used for something else; make a new ID for each message", used)
}

func requireIdle(ctx context.Context, from store.Reader, chat id.Chat, change string) error {
	if run, live, err := store.LiveRun(ctx, from, chat); err != nil {
		return err
	} else if live {
		return apiErrf(api.CodeConflict, "run %s is %s in chat %s; stop it to %s", run.ID, run.Status, chat, change)
	}
	return nil
}

func requireEntry(ctx context.Context, from store.Reader, chat id.Chat, entry id.Entry) (store.Node[Message], error) {
	node, found, err := store.Lookup[Message](ctx, from, entry)
	if err != nil {
		return node, err
	}
	if !found || node.Chat != chat {
		return node, apiErrf(api.CodeNotFound, "entry %s isn't in chat %s", entry, chat)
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
		return apiErr(api.CodeBadRequest, "runs.append: parts is empty")
	}

	var called map[string]bool
	for i, part := range parts {
		hasCall := part.ID != "" || part.Name != "" || part.Input != nil
		problem := ""
		switch part.Type {
		case PartText:
			if part.Text == "" || hasCall {
				problem = "a text part takes text, and no id, name or input"
			}
		case PartThinking:
			if (part.Text == "" && part.Signature == "") || hasCall {
				problem = "a thinking part takes text or a signature, and no id, name or input"
			}
		case PartToolCall:
			switch {
			case part.ID == "" || part.Name == "" || part.Input == nil || part.Text != "":
				problem = "a tool_call part takes id, name and input, and no text"
			case jsonSize(part.ID) > nameLimit || jsonSize(part.Name) > nameLimit:
				problem = fmt.Sprintf("a tool_call's id and name take at most %d bytes each written out", nameLimit)
			case called[part.ID]:
				problem = fmt.Sprintf("tool call id %q is already used in this message", part.ID)
			default:
				if called == nil {
					called = map[string]bool{}
				}
				called[part.ID] = true
			}
		case PartFile:
			problem = "a file part comes only from the files sent with one of the owner's messages, or the images a tool returns with its result"
		}
		if problem != "" {
			return apiErrf(api.CodeBadRequest, "runs.append: parts[%d]: %s", i, problem)
		}
	}
	return nil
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

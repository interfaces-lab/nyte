package extensions

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

type Listed struct {
	Command
	Completes bool   `json:"completes,omitzero" jsonschema:"the command offers argument suggestions in options"`
	Source    string `json:"source" jsonschema:"server, or the name of the extension that runs it"`
}

type commandsResult struct {
	api.Object
	Commands []Listed `json:"commands"`
}

type runParams struct {
	api.Object
	Name   string   `json:"name"`
	Text   string   `json:"text,omitzero" jsonschema:"what the owner typed after the name"`
	Chat   *id.Chat `json:"chat,omitzero" jsonschema:"the chat it was typed in"`
	Folder string   `json:"folder,omitzero" jsonschema:"the folder it was typed in, when there is no chat"`
	ID     id.Entry `json:"id" jsonschema:"the ID of the entry it makes, a message or a compaction; resending with the same ID is safe for compact, not for an extension's command, which runs again"`
}

type ranResult struct {
	api.Object
	Sent   bool         `json:"sent,omitzero" jsonschema:"a message was sent to the chat under the ID given"`
	Entry  *chats.Entry `json:"entry,omitzero" jsonschema:"the entry the command made, such as compact's compaction"`
	Notice string       `json:"notice,omitzero" jsonschema:"a line to show the owner"`
}

var compact = Command{Name: "compact", TakesText: true, Description: "Summarize the chat so far, so a chat filling its model's context window can go on.", Hint: "[what the summary should keep]"}

var rename = Command{Name: "rename", TakesText: true, Description: "Give the chat another title.", Hint: "[title]"}

// builtIn lists the commands the server runs itself, whose names no extension
// can take.
var builtIn = []Listed{{Command: compact, Source: "server"}, {Command: rename, Source: "server"}}

func isBuiltIn(name string) bool {
	return slices.ContainsFunc(builtIn, func(c Listed) bool { return c.Name == name })
}

func (e *Extensions) commands(context.Context, api.Owner, api.None) (commandsResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return commandsResult{Commands: e.snap.commands}, nil
}

func (e *Extensions) run(ctx context.Context, _ api.Owner, p runParams) (ranResult, error) {
	if isBuiltIn(p.Name) && p.Chat == nil {
		return ranResult{}, apiErrorf(api.CodeBadRequest, "commands.run: %s needs the chat to %s", p.Name, p.Name)
	}
	switch p.Name {
	case compact.Name:
		compacted, err := e.chats.Compact(ctx, *p.Chat, p.ID, p.Text)
		return ranResult{Entry: &compacted}, err
	case rename.Name:
		title := strings.TrimSpace(p.Text)
		if title == "" || strings.ContainsAny(title, "\r\n") {
			return ranResult{}, apiErrorf(api.CodeBadRequest, "Type a title on one line after /rename.")
		}
		return ranResult{}, e.chats.Rename(ctx, *p.Chat, title)
	}

	owner, calling, finish := e.open(ctx, e.byCommand, p.Name)
	if owner == nil {
		return ranResult{}, apiErrorf(api.CodeNotFound, "commands.run: no command is named %q; commands.list names them", p.Name)
	}
	defer finish()
	result, err := e.cmdCall.CallOn(calling, owner.answerer, commandParams{Extension: owner.name, Command: p.Name, Text: p.Text, Chat: p.Chat, Folder: p.Folder}, nil)
	finish()

	switch refused, isAPI := errors.AsType[*api.Error](err); {
	case errors.Is(context.Cause(calling), errWithdrawn) && ctx.Err() == nil,
		errors.Is(err, api.ErrAnswererGone), errors.Is(err, api.ErrUnanswered):
		return ranResult{}, apiErrorf(api.CodeConflict, "commands.run: the extension %s went away before it answered", owner.name)
	case isAPI && refused.Code != api.CodeCanceled:
		return ranResult{}, apiErrorf(api.CodeConflict, "commands.run: %s: %s", owner.name, refused.Message)
	case err != nil:
		return ranResult{}, err
	case result.Send != "" && p.Chat == nil:
		return ranResult{Notice: result.Notice}, apiErrorf(api.CodeConflict, "commands.run: %s answered with a message to send, and no chat was given", owner.name)
	case result.Send != "":
		return ranResult{Sent: true, Notice: result.Notice}, e.chats.Send(ctx, *p.Chat, p.ID, result.Send)
	default:
		return ranResult{Notice: result.Notice}, nil
	}
}

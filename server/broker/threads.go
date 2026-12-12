package broker

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/interfaces-lab/nyte/server/chats"
)

// listRead and listShown are how many chats thread_list reads before keeping
// those in the folder asked about, and how many of them it shows.
const (
	listRead  = 200
	listShown = 20
)

type threadStartInput struct {
	Prompt    string `json:"prompt"`
	Title     string `json:"title,omitzero" jsonschema:"Sidebar name."`
	Workspace string "json:\"workspace,omitzero\" jsonschema:\"Folder path from `thread_list`.\""
	Model     string `json:"model,omitzero" jsonschema:"provider/id. Only when the user asks for one."`
}

func (b *Broker) threadStart(ctx context.Context, call *chats.ToolCall, input threadStartInput) (string, chats.Outcome) {
	if strings.TrimSpace(input.Prompt) == "" {
		return "prompt is empty; say what the chat should do.", chats.OutcomeError
	}
	opening := chats.Opening{Prompt: input.Prompt, Title: strings.TrimSpace(input.Title)}
	if input.Workspace != "" {
		if info, err := os.Stat(input.Workspace); !filepath.IsAbs(input.Workspace) || err != nil || !info.IsDir() {
			return fmt.Sprintf("No folder is %s. Pass a folder's absolute path, as `thread_list` shows it.", input.Workspace), chats.OutcomeError
		}
		opening.Folder = filepath.Clean(input.Workspace)
	}
	if input.Model != "" {
		provider, model, ok := strings.Cut(input.Model, "/")
		if !ok || provider == "" || model == "" {
			return fmt.Sprintf("model is %q; name it as provider/id.", input.Model), chats.OutcomeError
		}
		opening.Model = &chats.Model{Provider: provider, ID: model}
	}
	started, err := b.chats.Open(ctx, call, opening)
	if err != nil {
		return "Couldn't start the chat: " + err.Error(), chats.OutcomeError
	}
	return fmt.Sprintf("Started chat %s.", started), chats.OutcomeOK
}

type threadListInput struct {
	Query      string `json:"query,omitzero" jsonschema:"Match chat names."`
	Everywhere bool   `json:"everywhere,omitzero" jsonschema:"Every folder, not only yours."`
}

func (b *Broker) threadList(ctx context.Context, call *chats.ToolCall, input threadListInput) (string, chats.Outcome) {
	rows, err := b.chats.Roots(ctx, call, input.Query, listRead)
	if err != nil {
		return "Couldn't list the chats: " + err.Error(), chats.OutcomeError
	}
	var lines []string
	for _, row := range rows {
		if !input.Everywhere && row.Folder != call.Folder {
			continue
		}
		title := row.Title
		if title == "" {
			title = "untitled"
		}
		folder := row.Folder
		if folder == "" {
			folder = "no folder"
		}
		state := "idle"
		if row.Status.Live() {
			state = "working"
		}
		lines = append(lines, fmt.Sprintf("- %s %s in %s, %s, active %s", row.ID, `"`+title+`"`, folder, state, row.UpdatedAt.UTC().Format("2006-01-02T15:04:05.000Z")))
		if len(lines) == listShown {
			break
		}
	}
	if len(lines) == 0 {
		return "No other chats match.", chats.OutcomeOK
	}
	return strings.Join(lines, "\n"), chats.OutcomeOK
}

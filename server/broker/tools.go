package broker

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
)

type delegateInput struct {
	Task       nonBlank     `json:"task" jsonschema:"everything the agent is told: what to do and what it needs to know"`
	Title      string       `json:"title,omitzero" jsonschema:"a few words the owner reads in place of the task"`
	Model      *chats.Model `json:"model,omitzero" jsonschema:"the model to work on it, by its provider and its ID there; this chat's when left out"`
	Background bool         `json:"background,omitzero" jsonschema:"return at once with the agent's chat ID, and get the report later as a message"`
}

func (b *Broker) delegate(ctx context.Context, call *chats.ToolCall, input delegateInput) (string, chats.Outcome) {
	delegated, err := b.chats.Delegate(ctx, call, chats.Delegation{Task: string(input.Task), Title: input.Title, Model: input.Model, Background: input.Background})
	if err != nil {
		return "Couldn't start the other agent: " + err.Error(), chats.OutcomeError
	}
	if input.Background {
		return "Started in " + delegated.Chat.String() + ". Its report will arrive as a message.", chats.OutcomeOK
	}

	awaited, err := b.chats.Await(ctx, call, delegated)
	switch {
	case err != nil:
		return "Couldn't read the other agent's report: " + err.Error(), chats.OutcomeError
	case awaited.Working:
		return delegated.Chat.String() + " is still working. Its report will arrive as a message.", chats.OutcomeOK
	}
	return awaited.Report, awaited.Outcome
}

type editInput struct {
	Path string `json:"path" jsonschema:"the file: absolute, relative to the chat's folder (the owner's home in a chat with none), or under ~"`
	Old  string `json:"old,omitzero" jsonschema:"the text to replace, exactly as the file has it, once unless all is set; leave it out to make a file"`
	New  string `json:"new" jsonschema:"the text to put in its place, or the whole text of a new file"`
	All  bool   `json:"all,omitzero" jsonschema:"replace every place old appears"`
}

func (b *Broker) edit(_ context.Context, call *chats.ToolCall, input editInput) (string, chats.Outcome) {
	path, refused := b.resolve(call, input.Path)
	if refused != "" {
		return refused, chats.OutcomeError
	}

	replaced := 0
	before, after, err := b.files.Edit(path, func(data []byte) ([]byte, error) {
		switch {
		case input.Old == "" && data != nil:
			return nil, errors.New("it is already there; give old to change it")
		case input.Old == "":
			return []byte(input.New), nil
		case data == nil:
			return nil, errors.New("it is not there; leave old out to make it")
		case !utf8.Valid(data):
			return nil, errors.New("it is not text")
		}

		replaced = bytes.Count(data, []byte(input.Old))
		switch {
		case replaced == 0:
			return nil, errors.New("old doesn't appear in it; give the text exactly as the file has it")
		case replaced > 1 && !input.All:
			return nil, fmt.Errorf("old appears %d times in it; give more of the text around it, or all to replace every one", replaced)
		}
		return bytes.ReplaceAll(data, []byte(input.Old), []byte(input.New)), nil
	})
	if err != nil {
		return fmt.Sprintf("Couldn't edit %s: %v", path, err), chats.OutcomeError
	}

	wrote := chats.Write{Path: path, NewText: new(string(after))}
	if before != nil {
		wrote.OldText = new(string(before))
	}
	call.Wrote(wrote)

	if before == nil {
		return "Made " + path + ".", chats.OutcomeOK
	}
	if replaced == 1 {
		return "Edited " + path + ".", chats.OutcomeOK
	}
	return fmt.Sprintf("Edited %s in %d places.", path, replaced), chats.OutcomeOK
}

type shellInput struct {
	Command    string `json:"command" jsonschema:"the command line to run"`
	Dir        string `json:"cwd,omitzero" jsonschema:"the folder to run in, as an absolute path; the chat's folder when left out"`
	Background bool   `json:"background,omitzero" jsonschema:"let it go on as a job"`
}

func (b *Broker) shell(ctx context.Context, call *chats.ToolCall, input shellInput) (string, chats.Outcome) {
	// An empty cwd is a left-out one, as a model sends it.
	dir := cmp.Or(input.Dir, call.Folder, b.home)
	switch {
	case dir == "":
		return "This chat has no folder and the owner's home is unknown; give cwd.", chats.OutcomeError
	case !filepath.IsAbs(dir):
		return fmt.Sprintf("cwd is %q; give an absolute path", dir), chats.OutcomeError
	}
	if input.Background {
		return b.startJob(ctx, call, dir, input.Command)
	}

	progress := newStreamed(call)
	defer progress.stop()

	exit, err := supervisor.Run(ctx, supervisor.Command{Path: "/bin/sh", Args: []string{"-c", input.Command}, Dir: dir, Output: progress, Ledger: b.chats.Trees})
	if err != nil {
		return "Couldn't run the command: " + err.Error(), chats.OutcomeError
	}

	output := exit.Output
	note, outcome := "", chats.OutcomeOK
	switch {
	case exit.Killed:
		note, outcome = "Stopped before it finished.", chats.OutcomeStopped
	case exit.Code != 0:
		note, outcome = fmt.Sprintf("Exit code %d.", exit.Code), chats.OutcomeError
	}
	if note == "" {
		return output, outcome
	}
	if output != "" && !strings.HasSuffix(output, "\n") {
		output += "\n"
	}
	return output + note, outcome
}

type sendInput struct {
	Chat id.Chat  `json:"chat" jsonschema:"the subagent's chat ID"`
	Text nonBlank `json:"text" jsonschema:"the message"`
}

func (b *Broker) send(ctx context.Context, call *chats.ToolCall, input sendInput) (string, chats.Outcome) {
	if err := b.chats.SendTo(ctx, call, input.Chat, string(input.Text)); err != nil {
		return "Couldn't send: " + err.Error(), chats.OutcomeError
	}
	return fmt.Sprintf("Sent to %s. Its report will arrive as a message, or take it with await.", input.Chat), chats.OutcomeOK
}

type awaitInput struct {
	Chat    id.Chat `json:"chat" jsonschema:"the subagent's chat ID"`
	Timeout int     `json:"timeout,omitzero" jsonschema:"seconds to wait; until it is done when left out"`
}

func (b *Broker) await(ctx context.Context, call *chats.ToolCall, input awaitInput) (string, chats.Outcome) {
	awaited, err := b.chats.AwaitSubagent(ctx, call, input.Chat, time.Duration(input.Timeout)*time.Second)
	if err != nil {
		return "Couldn't wait for it: " + err.Error(), chats.OutcomeError
	}
	if awaited.Working {
		return fmt.Sprintf("%s is still working. Its report will arrive as a message.", input.Chat), chats.OutcomeOK
	}
	return awaited.Report, awaited.Outcome
}

type agentInput struct {
	Chat id.Chat `json:"chat" jsonschema:"the subagent's chat ID"`
}

const (
	transcriptHead = 4 << 10
	transcriptTail = 12 << 10
	transcriptPart = 512
)

func (b *Broker) readAgent(ctx context.Context, call *chats.ToolCall, input agentInput) (string, chats.Outcome) {
	path, err := b.chats.SubagentPath(ctx, call, input.Chat)
	if err != nil {
		return "Couldn't read it: " + err.Error(), chats.OutcomeError
	}

	transcript := supervisor.Clip{Head: transcriptHead, Tail: transcriptTail}
	for _, m := range path {
		for _, part := range m.Parts {
			switch {
			case m.Role == chats.RoleTool:
				fmt.Fprintf(&transcript, "← %s (%s): %s\n", m.Name, cmp.Or(m.Outcome, chats.OutcomeOK), truncate(part.Text, transcriptPart))
			case part.Type == chats.PartToolCall:
				fmt.Fprintf(&transcript, "→ %s %s\n", part.Name, truncate(string(part.Input), transcriptPart))
			case part.Type == chats.PartFile:
				fmt.Fprintf(&transcript, "%s: [file %s]\n", m.Role, part.Path)
			case part.Type == chats.PartText:
				fmt.Fprintf(&transcript, "%s: %s\n", m.Role, part.Text)
			}
		}
	}
	return transcript.String(), chats.OutcomeOK
}

// truncate cuts s at limit bytes on a whole character, ending it with … when
// it cut.
func truncate(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	return s[:runeEnd(s[:limit])] + "…"
}

func (b *Broker) stop(ctx context.Context, call *chats.ToolCall, input agentInput) (string, chats.Outcome) {
	stopped, err := b.chats.StopSubagent(ctx, call, input.Chat)
	if err != nil {
		return "Couldn't stop it: " + err.Error(), chats.OutcomeError
	}
	if !stopped {
		return fmt.Sprintf("%s wasn't working.", input.Chat), chats.OutcomeOK
	}
	return fmt.Sprintf("Stopped %s.", input.Chat), chats.OutcomeOK
}

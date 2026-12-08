package broker

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
	"uuid"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/supervisor"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type delegateInput struct {
	Task       string       `json:"task" jsonschema:"what the other agent is asked to do, with everything it needs to know"`
	Model      *chats.Model `json:"model,omitzero" jsonschema:"the model that works on the task, by its provider and its id there; this chat's own when left out"`
	Background bool         `json:"background,omitzero" jsonschema:"return at once and get the report later as a message"`
	Isolated   bool         `json:"isolated,omitzero" jsonschema:"have the other agent work in a copy of this folder, so its writes stay apart from yours until it is done"`
}

func (b *Broker) delegate(ctx context.Context, where place, input delegateInput) (string, chats.Outcome) {
	if input.Task == "" {
		return "task is empty; say what the other agent should do", chats.OutcomeError
	}

	task := chats.Delegation{Task: input.Task, Model: input.Model, Background: input.Background}

	var copied *workspace.Copy

	if input.Isolated {
		var err error

		if copied, err = b.files.Isolate(ctx, where.folder, uuid.NewV7().String()); err != nil {
			return "Couldn't make a copy of the folder for the other agent: " + err.Error(), chats.OutcomeError
		}

		task.Folder = copied.Folder
	}

	delegated, err := b.chats.Delegate(ctx, where.call, task)
	if err != nil {
		return "Couldn't start the other agent: " + err.Error(), chats.OutcomeError
	}

	if input.Background && input.Isolated {
		return fmt.Sprintf("Started in %s, working in a copy of the folder at %s. Its report will arrive as a message; its changes stay in the copy.", delegated.Chat, copied.Folder), chats.OutcomeOK
	}

	if input.Background {
		return fmt.Sprintf("Started in %s. Its report will arrive as a message.", delegated.Chat), chats.OutcomeOK
	}

	report, outcome, err := b.chats.Await(ctx, delegated)
	if err != nil {
		return "Couldn't read the other agent's report: " + err.Error(), chats.OutcomeError
	}

	if copied == nil {
		return report, outcome
	}

	applied, err := b.files.Apply(context.WithoutCancel(ctx), copied)
	if err != nil {
		return fmt.Sprintf("%s\n\nIts changes couldn't be applied to this folder: %v. They are in %s.", report, err, copied.Folder), outcome
	}

	var summary string

	switch {
	case len(applied.Changed) == 0 && len(applied.Kept) == 0:
		summary = "It changed no files."
	case len(applied.Changed) == 0:
		summary = fmt.Sprintf("Left alone, because they changed here meanwhile: %s. Its versions are in %s.", strings.Join(applied.Kept, ", "), applied.Folder)
	case len(applied.Kept) == 0:
		summary = fmt.Sprintf("Applied its changes to %d files here: %s.", len(applied.Changed), strings.Join(applied.Changed, ", "))
	default:
		summary = fmt.Sprintf("Applied its changes to %d files here: %s. Left alone, because they changed here meanwhile: %s. Its versions are in %s.", len(applied.Changed), strings.Join(applied.Changed, ", "), strings.Join(applied.Kept, ", "), applied.Folder)
	}

	return strings.TrimSpace(report + "\n\n" + summary), outcome
}

type editInput struct {
	Path string `json:"path" jsonschema:"the file, as an absolute path or relative to the chat's folder"`
	Old  string `json:"old,omitzero" jsonschema:"the text to replace, exactly as the file has it; leave it out to make a new file"`
	New  string `json:"new" jsonschema:"the text to put in its place, or the whole text of a new file"`
	All  bool   `json:"all,omitzero" jsonschema:"replace every place old appears; without it old has to appear once"`
}

func (b *Broker) edit(_ context.Context, where place, input editInput) (string, chats.Outcome) {
	path := input.Path

	if !filepath.IsAbs(path) {
		if where.folder == "" {
			return fmt.Sprintf("path is %q and this chat has no folder; give an absolute path", path), chats.OutcomeError
		}

		path = filepath.Join(where.folder, path)
	}

	replaced := 0

	before, after, err := b.files.Edit(path, func(held []byte) ([]byte, error) {
		switch {
		case input.Old == "" && held != nil:
			return nil, errors.New("it is already there; give old to change it")
		case input.Old == "":
			return []byte(input.New), nil
		case held == nil:
			return nil, errors.New("it is not there; leave old out to make it")
		case !utf8.Valid(held):
			return nil, errors.New("it is not text")
		}

		replaced = bytes.Count(held, []byte(input.Old))

		switch {
		case replaced == 0:
			return nil, errors.New("old doesn't appear in it; give the text exactly as the file has it")
		case replaced > 1 && !input.All:
			return nil, fmt.Errorf("old appears %d times in it; give more of the text around it, or all to replace every one", replaced)
		}

		return bytes.ReplaceAll(held, []byte(input.Old), []byte(input.New)), nil
	})
	if err != nil {
		return fmt.Sprintf("Couldn't edit %s: %v", path, err), chats.OutcomeError
	}

	wrote := chats.Write{Path: path, NewText: new(string(after))}

	if before != nil {
		wrote.OldText = new(string(before))
	}

	where.call.Wrote(wrote)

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
	Background bool   `json:"background,omitzero" jsonschema:"run it as a job that goes on after a second, and after this run"`
}

func (b *Broker) shell(ctx context.Context, where place, input shellInput) (string, chats.Outcome) {
	dir := cmp.Or(input.Dir, where.folder)

	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "Can't find the home folder to run in: " + err.Error(), chats.OutcomeError
		}

		dir = home
	}

	if !filepath.IsAbs(dir) {
		return fmt.Sprintf("cwd is %q; give an absolute path", dir), chats.OutcomeError
	}

	if input.Background {
		return b.startJob(ctx, where, dir, input.Command)
	}

	exit, err := supervisor.Run(ctx, supervisor.Command{Path: "/bin/sh", Args: []string{"-c", input.Command}, Dir: dir, Output: where.output})
	if err != nil {
		return "Couldn't run the command: " + err.Error(), chats.OutcomeError
	}

	var output strings.Builder

	if exit.Dropped {
		output.WriteString("[earlier output dropped]\n")
	}

	output.WriteString(exit.Output)

	note, outcome := "", chats.OutcomeOK

	switch {
	case exit.Killed:
		note, outcome = "Stopped before it finished.", chats.OutcomeStopped
	case exit.Code != 0:
		note, outcome = fmt.Sprintf("Exit code %d.", exit.Code), chats.OutcomeError
	}

	if note == "" {
		return output.String(), outcome
	}

	if output.Len() > 0 && !strings.HasSuffix(output.String(), "\n") {
		output.WriteString("\n")
	}

	output.WriteString(note)

	return output.String(), outcome
}

type sendInput struct {
	Chat id.Chat `json:"chat" jsonschema:"the subagent, by the ID delegate answered with"`
	Text string  `json:"text" jsonschema:"the message"`
}

func (b *Broker) send(ctx context.Context, where place, input sendInput) (string, chats.Outcome) {
	if err := b.chats.SendTo(ctx, where.call, input.Chat, input.Text); err != nil {
		return "Couldn't send: " + err.Error(), chats.OutcomeError
	}

	return fmt.Sprintf("Sent to %s. Its report will arrive as a message, or take it with await.", input.Chat), chats.OutcomeOK
}

type awaitInput struct {
	Chat    id.Chat `json:"chat" jsonschema:"the subagent, by the ID delegate answered with"`
	Timeout int     `json:"timeout,omitzero" jsonschema:"seconds to wait; without it, until the subagent is done"`
}

func (b *Broker) await(ctx context.Context, where place, input awaitInput) (string, chats.Outcome) {
	awaited, err := b.chats.AwaitSubagent(ctx, where.call, input.Chat, time.Duration(input.Timeout)*time.Second)
	if err != nil {
		return "Couldn't wait for it: " + err.Error(), chats.OutcomeError
	}

	if awaited.Working {
		return fmt.Sprintf("%s is still working. Its report will arrive as a message.", input.Chat), chats.OutcomeOK
	}

	return awaited.Report, awaited.Outcome
}

type agentInput struct {
	Chat id.Chat `json:"chat" jsonschema:"the subagent, by the ID delegate answered with"`
}

const (
	transcriptLimit = 64 << 10
	transcriptPart  = 2 << 10
)

func (b *Broker) readAgent(ctx context.Context, where place, input agentInput) (string, chats.Outcome) {
	path, err := b.chats.SubagentPath(ctx, where.call, input.Chat)
	if err != nil {
		return "Couldn't read it: " + err.Error(), chats.OutcomeError
	}

	var transcript strings.Builder

	for _, said := range path {
		for _, part := range said.Parts {
			switch {
			case said.Role == chats.RoleTool:
				fmt.Fprintf(&transcript, "← %s (%s): %s\n", said.Name, cmp.Or(said.Outcome, chats.OutcomeOK), clipped(part.Text))
			case part.Type == chats.PartToolCall:
				fmt.Fprintf(&transcript, "→ %s %s\n", part.Name, clipped(string(part.Input)))
			case part.Type == chats.PartFile:
				fmt.Fprintf(&transcript, "%s: [file %s]\n", said.Role, part.Path)
			case part.Type == chats.PartText:
				fmt.Fprintf(&transcript, "%s: %s\n", said.Role, part.Text)
			}
		}
	}

	return keepLast(transcript.String()), chats.OutcomeOK
}

func keepLast(whole string) string {
	if len(whole) <= transcriptLimit {
		return whole
	}

	kept := whole[len(whole)-transcriptLimit:]
	if line := strings.IndexByte(kept, '\n'); line >= 0 {
		kept = kept[line+1:]
	}

	return "[earlier output dropped]\n" + kept
}

func clipped(text string) string {
	if len(text) <= transcriptPart {
		return text
	}

	cut := text[:transcriptPart]
	for !utf8.ValidString(cut) {
		cut = cut[:len(cut)-1]
	}

	return cut + "…"
}

func (b *Broker) stop(ctx context.Context, where place, input agentInput) (string, chats.Outcome) {
	stopped, err := b.chats.StopSubagent(ctx, where.call, input.Chat)
	if err != nil {
		return "Couldn't stop it: " + err.Error(), chats.OutcomeError
	}

	if !stopped {
		return fmt.Sprintf("%s wasn't working.", input.Chat), chats.OutcomeOK
	}

	return fmt.Sprintf("Stopped %s.", input.Chat), chats.OutcomeOK
}

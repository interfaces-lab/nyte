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
	Task       nonBlank     `json:"task" jsonschema:"all the agent is told"`
	Title      string       `json:"title,omitzero" jsonschema:"a few words for the owner"`
	Model      *chats.Model `json:"model,omitzero" jsonschema:"this chat's when left out"`
	Background bool         `json:"background,omitzero" jsonschema:"return at once; the report arrives as a message"`
	Worktree   bool         `json:"worktree,omitzero" jsonschema:"work in a git worktree on a new branch from the last commit, without uncommitted changes"`
	Timeout    int          `json:"timeout,omitzero" jsonschema:"seconds to wait; until it is done when left out"`
}

func (b *Broker) delegate(ctx context.Context, call *chats.ToolCall, input delegateInput) (string, chats.Outcome) {
	delegated, err := b.chats.Delegate(ctx, call, chats.Delegation{Task: string(input.Task), Title: input.Title, Model: input.Model, Background: input.Background, Worktree: input.Worktree})
	if err != nil {
		return "Couldn't start the other agent: " + err.Error(), chats.OutcomeError
	}
	place := ""
	if input.Worktree {
		place = fmt.Sprintf("\n\nIt works in %[1]s on the branch %[2]s. Once its commits are merged, remove both: git worktree remove \"$(git -C '%[1]s' rev-parse --show-toplevel)\" && git branch -d %[2]s", delegated.Folder, delegated.Branch)
	}
	if input.Background {
		return "Started in " + delegated.Chat.String() + ". Its report will arrive as a message." + place, chats.OutcomeOK
	}

	awaited, err := b.chats.Await(ctx, call, delegated.Run, time.Duration(input.Timeout)*time.Second)
	switch {
	case err != nil:
		return "Couldn't read the other agent's report: " + err.Error(), chats.OutcomeError
	case awaited.Working:
		return delegated.Chat.String() + " is still working. Its report will arrive as a message." + place, chats.OutcomeOK
	}
	return awaited.Report + place, awaited.Outcome
}

type editInput struct {
	Path string `json:"path" jsonschema:"absolute, relative to the chat's folder, or under ~"`
	Old  string `json:"old,omitzero" jsonschema:"the exact text to replace, found once unless all is set; leave it out to make a file or replace all of it"`
	New  string `json:"new" jsonschema:"the new text, or a new file's whole text"`
	All  bool   `json:"all,omitzero"`
}

func (b *Broker) edit(_ context.Context, call *chats.ToolCall, input editInput) (string, chats.Outcome) {
	path, refused := b.resolve(call, input.Path)
	if refused != "" {
		return refused, chats.OutcomeError
	}

	replaced := 0
	before, after, err := b.files.Edit(path, func(data []byte) ([]byte, error) {
		switch {
		case !utf8.Valid(data):
			return nil, errors.New("it is not text")
		case input.Old == "" && bytes.Contains(data, []byte("\r\n")):
			return withCRLF([]byte(input.New)), nil
		case input.Old == "":
			return []byte(input.New), nil
		case data == nil:
			return nil, errors.New("it is not there; leave old out to make it")
		}

		old, text := []byte(input.Old), []byte(input.New)
		replaced = bytes.Count(data, old)
		if replaced == 0 && bytes.Contains(data, []byte("\r\n")) {
			// read shows a file's lines without what ends them.
			old, text = withCRLF(old), withCRLF(text)
			replaced = bytes.Count(data, old)
		}
		switch {
		case replaced == 0:
			return nil, errors.New("old doesn't appear in it; give the text exactly as the file has it")
		case replaced > 1 && !input.All:
			return nil, fmt.Errorf("old appears %d times in it; give more of the text around it, or all to replace every one", replaced)
		}
		return bytes.ReplaceAll(data, old, text), nil
	})
	if err != nil {
		return fmt.Sprintf("Couldn't edit %s: %v", path, err), chats.OutcomeError
	}

	wrote := chats.Write{Path: path, NewText: new(string(after))}
	if before != nil {
		wrote.OldText = new(string(before))
	}
	call.Wrote(wrote)

	switch {
	case before == nil:
		return "Made " + path + ".", chats.OutcomeOK
	case input.Old == "":
		return "Replaced all of " + path + ".", chats.OutcomeOK
	case replaced == 1:
		return "Edited " + path + ".", chats.OutcomeOK
	}
	return fmt.Sprintf("Edited %s in %d places.", path, replaced), chats.OutcomeOK
}

func withCRLF(text []byte) []byte {
	return bytes.ReplaceAll(bytes.ReplaceAll(text, []byte("\r\n"), []byte("\n")), []byte("\n"), []byte("\r\n"))
}

type shellInput struct {
	Command    string `json:"command"`
	Dir        string `json:"cwd,omitzero" jsonschema:"an absolute path; the chat's folder when left out"`
	Background bool   `json:"background,omitzero"`
	Timeout    uint32 `json:"timeout,omitzero" jsonschema:"seconds until the command is ended: 600 when left out, and 3600 at most. A background job is only ended when this is given, and can take longer"`
}

func (b *Broker) shell(ctx context.Context, call *chats.ToolCall, input shellInput) (string, chats.Outcome) {
	dir := cmp.Or(input.Dir, call.Folder, b.home)
	switch {
	case dir == "":
		return "This chat has no folder and the owner's home is unknown; give cwd.", chats.OutcomeError
	case !filepath.IsAbs(dir):
		return fmt.Sprintf("cwd is %q; give an absolute path", dir), chats.OutcomeError
	}
	within := time.Duration(input.Timeout) * time.Second
	if input.Background {
		return b.startJob(ctx, call, dir, input.Command, within)
	}

	progress := newStreamed(call)
	defer progress.stop()

	within = min(cmp.Or(within, 10*time.Minute), time.Hour)
	limited, cancel := context.WithTimeout(ctx, within)
	defer cancel()

	chat := call.Chat()
	exit, err := supervisor.Run(limited, supervisor.Command{Path: "/bin/sh", Args: []string{"-c", input.Command}, Dir: dir, Env: b.env.Vars(&chat), Output: progress, Ledger: b.trees})
	if err != nil {
		return "Couldn't run the command: " + err.Error(), chats.OutcomeError
	}

	output := exit.Output
	note, outcome := "", chats.OutcomeOK
	switch {
	case exit.Killed && ctx.Err() == nil:
		note, outcome = fmt.Sprintf("Ended at its time limit of %s. If it hung, find out why before you run it again. If it needs longer, give it a timeout or run it in the background.", within), chats.OutcomeError
	case exit.Killed:
		note, outcome = chats.CutOff(ctx), chats.OutcomeStopped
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
	Text nonBlank `json:"text"`
}

func (b *Broker) send(ctx context.Context, call *chats.ToolCall, input sendInput) (string, chats.Outcome) {
	if err := b.chats.SendTo(ctx, call, input.Chat, string(input.Text)); err != nil {
		return "Couldn't send: " + err.Error(), chats.OutcomeError
	}
	return fmt.Sprintf("Sent to %s. Its report will arrive as a message, or take it with await.", input.Chat), chats.OutcomeOK
}

// awaitedID is a chat's ID to the model, and is parsed in await so that a job's
// ID, which models give too, gets an answer of its own.
type awaitedID string

type awaitInput struct {
	Chat    awaitedID `json:"chat" jsonschema:"the subagent's chat ID"`
	Timeout int       `json:"timeout,omitzero" jsonschema:"seconds to wait; until it is done when left out"`
}

func (b *Broker) await(ctx context.Context, call *chats.ToolCall, input awaitInput) (string, chats.Outcome) {
	var (
		job  id.Terminal
		chat id.Chat
	)
	if job.UnmarshalText([]byte(input.Chat)) == nil {
		return fmt.Sprintf("%s is a background job, not a subagent. Read or stop it with job, or end your turn: its result arrives as a message once it ends.", job), chats.OutcomeError
	}
	if err := chat.UnmarshalText([]byte(input.Chat)); err != nil {
		return "The input doesn't fit await: " + err.Error(), chats.OutcomeError
	}

	awaited, err := b.chats.AwaitSubagent(ctx, call, chat, time.Duration(input.Timeout)*time.Second)
	if err != nil {
		return "Couldn't wait for it: " + err.Error(), chats.OutcomeError
	}
	if awaited.Working {
		return fmt.Sprintf("%s is still working. Its report will arrive as a message.", chat), chats.OutcomeOK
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

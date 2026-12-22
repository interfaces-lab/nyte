package app

import (
	"context"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Work struct {
	api.Object

	Runs      []WorkRun      `json:"runs" jsonschema:"every run queued, running or stopping, in every chat, archived ones included, oldest first"`
	Terminals []WorkTerminal `json:"terminals" jsonschema:"every terminal a command runs in, sorted by ID"`
	Documents []WorkDocument `json:"documents" jsonschema:"every open document with unsaved text, which goes with the server when it stops, sorted by path"`
}

type WorkRun struct {
	ID       id.Run          `json:"id"`
	Chat     id.Chat         `json:"chat"`
	Title    string          `json:"title" jsonschema:"the chat's title"`
	Archived bool            `json:"archived,omitzero" jsonschema:"the chat is archived; its run goes on all the same"`
	Status   store.RunStatus `json:"status"`
	Model    *store.Model    `json:"model,omitzero" jsonschema:"the model the run was claimed with; its provider names the agent of an external run, such as claude-code"`
	External bool            `json:"external,omitzero" jsonschema:"the engine runs the run's tools itself, as Claude Code, Codex and ACP agents do, so a stop cuts it off where it is"`
	Calling  bool            `json:"calling,omitzero" jsonschema:"a tool call the run made has no result yet"`
	Waiting  bool            `json:"waiting,omitzero" jsonschema:"a message waits in the chat, and starts a run of its own once this one ends"`
	Fate     Fate            `json:"fate"`
}

type WorkTerminal struct {
	ID      id.Terminal `json:"id"`
	Name    string      `json:"name" jsonschema:"what the owner knows the terminal by: the title terminals.rename gave it, else the command it was started with, else the command line of the program in its foreground, such as pnpm dev; empty when none can be read"`
	Chat    *id.Chat    `json:"chat,omitzero" jsonschema:"the chat the terminal was started in, as for an agent's background job"`
	Resumes bool        `json:"resumes,omitzero" jsonschema:"the next server starts the terminal's program again, as terminals.watch's resume says; without it the command ends with the server"`
}

type WorkDocument struct {
	Path string `json:"path" jsonschema:"the absolute path of the document's file"`
}

type Fate string

const (
	FateResumes Fate = "resumes"
	FateWaits   Fate = "waits"
	FateFails   Fate = "fails"
	FateStops   Fate = "stops"
)

func (Fate) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{FateResumes, FateWaits, FateFails, FateStops}}
}

func (s *services) work(ctx context.Context) (Work, error) {
	going, err := s.chats.Going(ctx)
	if err != nil {
		return Work{}, err
	}

	work := Work{Runs: workRuns(going), Terminals: s.workTerminals(), Documents: []WorkDocument{}}

	for _, path := range s.files.Unsaved() {
		work.Documents = append(work.Documents, WorkDocument{Path: path})
	}

	return work, nil
}

func workRuns(going []chats.Going) []WorkRun {
	runs := make([]WorkRun, len(going))

	for i, g := range going {
		fate := FateResumes

		switch {
		case g.Run.Status.Stopping():
			fate = FateStops
		case !g.Resumes:
			fate = FateFails
		case g.Calling, g.Run.External:
			fate = FateWaits
		}

		runs[i] = WorkRun{
			ID: g.Run.ID, Chat: g.Chat.ID, Title: g.Chat.Title, Archived: g.Chat.Archived, Status: g.Run.Status, Model: g.Run.Model,
			External: g.Run.External, Calling: g.Calling, Waiting: g.Waiting, Fate: fate,
		}
	}

	return runs
}

func (s *services) workTerminals() []WorkTerminal {
	terminals := []WorkTerminal{}

	for _, busy := range s.terminals.Busy() {
		terminals = append(terminals, WorkTerminal{ID: busy.ID, Name: busy.Name, Chat: busy.Chat, Resumes: busy.Resumes})
	}

	return terminals
}

package chats

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// An observation is what the server found in a folder after a run that
// changed files there ended. It is the owner's: a run view carries it, and it
// is in no entry, so in nothing a model is given.

type ObservationState string

const (
	ObservedClean       ObservationState = "clean"
	ObservedFindings    ObservationState = "findings"
	ObservedUnfinished  ObservationState = "unfinished"
	ObservedUnavailable ObservationState = "unavailable"
)

func (ObservationState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ObservedClean, ObservedFindings, ObservedUnfinished, ObservedUnavailable}}
}

// Compared says what the errors of a scope were held against.
type Compared string

const (
	ComparedStart   Compared = "start"
	ComparedEarlier Compared = "earlier"
	ComparedNone    Compared = "none"
)

func (Compared) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ComparedStart, ComparedEarlier, ComparedNone}}
}

type FindingStatus string

const (
	FindingNew     FindingStatus = "new"
	FindingPresent FindingStatus = "present"
)

func (FindingStatus) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{FindingNew, FindingPresent}}
}

type Observation struct {
	State    ObservationState  `json:"state" jsonschema:"clean: the check found no error in what it checked. findings: it found errors, counted in counts. unfinished: it did not run to its end, for the reason given, and says nothing of the code. unavailable: nothing could be checked, for the reason given"`
	Reason   string            `json:"reason,omitzero" jsonschema:"why the observation is unfinished or unavailable"`
	At       time.Time         `json:"at" jsonschema:"when the check ended"`
	Changed  int               `json:"changed" jsonschema:"how many files under the chat's folder changed while the run was going, whoever changed them"`
	Edited   int               `json:"edited,omitzero" jsonschema:"how many of those the run's own edit tool wrote; the rest were changed by a command, by an agent's own tools, by another chat or by the owner"`
	Scopes   []ObservedScope   `json:"scopes" jsonschema:"the folders and files that were checked, sorted by path"`
	Findings []ObservedFinding `json:"findings" jsonschema:"the errors that are new or present, the new ones first, then by path, line and column; at most 50"`
	More     int               `json:"more,omitzero" jsonschema:"how many new or present errors findings leaves out"`
	Counts   ObservedCounts    `json:"counts"`
	Answer   *ObservedAnswer   `json:"answer,omitzero" jsonschema:"how much of the scopes was checked, as code.check ended its result; absent when the check did not answer"`
}

type ObservedScope struct {
	Path     string   `json:"path" jsonschema:"relative to the chat's folder, with slashes; . for the folder itself"`
	Compared Compared `json:"compared" jsonschema:"start: an earlier check found the folder as the run started on it, and nothing but the run's time lies between, so what is new appeared while the run was going. earlier: an earlier check is compared with, and the folder also changed outside the run, before it started or after it ended. none: no earlier check covers the scope, so nothing in it is called new"`
}

// ObservedFinding is a row of code.check, with the scope it is in and how it
// compares.
type ObservedFinding struct {
	Path     string        `json:"path" jsonschema:"relative to the chat's folder, with slashes"`
	Line     int           `json:"line" jsonschema:"counted from 1; 0 for a finding about the whole file"`
	Column   int           `json:"column" jsonschema:"counted from 1, in UTF-16 units"`
	Text     string        `json:"text,omitzero" jsonschema:"that line, without the space around it"`
	Code     string        `json:"code,omitzero"`
	Source   string        `json:"source,omitzero"`
	Message  string        `json:"message" jsonschema:"at most 400 bytes"`
	Checkers []string      `json:"checkers" jsonschema:"the checkers that found it"`
	Scope    string        `json:"scope" jsonschema:"the path of the scope it is in"`
	Status   FindingStatus `json:"status" jsonschema:"new: the earlier check of its scope did not have it. present: no earlier check covers its scope, so it may have been there before the run"`
}

type ObservedCounts struct {
	New       int `json:"new" jsonschema:"errors the earlier check did not have"`
	Present   int `json:"present" jsonschema:"errors in scopes no earlier check covers"`
	Unchanged int `json:"unchanged" jsonschema:"errors the earlier check had too; findings does not list them"`
	Fixed     int `json:"fixed" jsonschema:"errors the earlier check had that are gone, counted only where what found them ran again over all it covers"`
}

// ObservedAnswer is the answer code.check ended its result with.
type ObservedAnswer struct {
	State     string              `json:"state" jsonschema:"complete, partial or unavailable, as code.check says"`
	Provider  string              `json:"provider,omitzero"`
	Checked   string              `json:"checked,omitzero"`
	Unchecked []ObservedUnchecked `json:"unchecked,omitzero"`
	Reason    string              `json:"reason,omitzero"`
	Declared  string              `json:"declared,omitzero"`
}

type ObservedUnchecked struct {
	What string `json:"what"`
	Why  string `json:"why"`
}

// Shown says the observation has something for the owner to see: an error
// that is new, or one nothing says was there before.
func (o Observation) Shown() bool { return o.Counts.New+o.Counts.Present > 0 }

// Ended is a run that ended after an engine held it, as what looks at its
// folder afterwards is told of it. The run is read from the store, where it
// is saved as ended; a run taken back is not there.
type Ended struct {
	Run    id.Run
	Chat   id.Chat
	Folder string
	// Shell says the run was allowed to run commands in the chat's folder.
	Shell bool
	// Edited is the files the run's own edit tool wrote, as absolute paths.
	Edited []string
}

func (c *Chats) tellEnded(work *working) {
	if c.ended == nil {
		return
	}
	ended := Ended{Run: work.run, Chat: work.chat, Folder: work.folder, Shell: Allows(work.reach.Kinds, ToolShell)}
	c.mu.Lock()
	for _, edit := range work.edits {
		ended.Edited = append(ended.Edited, edit.Path)
	}
	c.mu.Unlock()
	c.ended(ended)
}

// Observed saves what was found after a run. One with something to show is a
// change to the run, which the chat's watchers are sent. Any other is kept
// for a read of the chat, and neither wakes a watcher nor makes the chat
// unread. A run that is gone is left alone.
func (c *Chats) Observed(ctx context.Context, run id.Run, observed Observation) error {
	encoded, err := json.Marshal(observed)
	if err != nil {
		return err
	}
	return c.store.Write(ctx, func(tx *store.Tx) error {
		saved, found, err := store.GetRun(ctx, tx, run)
		if err != nil || !found {
			return err
		}
		if observed.Shown() {
			return store.SetRunObservation(ctx, tx, saved, string(encoded))
		}
		return store.KeepRunObservation(ctx, tx, run, string(encoded))
	})
}

func observationOf(run store.Run) (*Observation, error) {
	if run.Observation == "" {
		return nil, nil
	}
	var observed Observation
	if err := json.Unmarshal([]byte(run.Observation), &observed); err != nil {
		return nil, fmt.Errorf("run %s: its observation: %w", run.ID, err)
	}
	return &observed, nil
}

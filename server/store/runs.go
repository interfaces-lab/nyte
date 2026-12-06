package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type RunStatus string

const (
	RunQueued    RunStatus = "queued"
	RunRunning   RunStatus = "running"
	RunStopping  RunStatus = "stopping"
	RunCompleted RunStatus = "completed"
	RunFailed    RunStatus = "failed"
	RunStopped   RunStatus = "stopped"
)

func (RunStatus) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{RunQueued, RunRunning, RunStopping, RunCompleted, RunFailed, RunStopped}}
}

// Live reports whether the run is still the chat's one run that is queued,
// running or stopping.
func (s RunStatus) Live() bool {
	return s == RunQueued || s == RunRunning || s == RunStopping
}

// Run is one stretch of an engine's work on a chat. Input is the entry that
// started it. Before and After name the state of the chat's folder when the
// run was claimed and when it ended, and are empty when there was none to
// name. Changes is the run's change card, absent until one of its tool
// results carries an edit record.
type Run struct {
	ID        id.Run     `json:"id"`
	Chat      id.Chat    `json:"chat"`
	Input     id.Entry   `json:"input"`
	Status    RunStatus  `json:"status"`
	Error     string     `json:"error,omitzero"`
	CreatedAt time.Time  `json:"created_at"`
	EndedAt   *time.Time `json:"ended_at,omitzero"`
	Before    string     `json:"before,omitzero"`
	After     string     `json:"after,omitzero"`
	Changes   *Changes   `json:"changes,omitzero"`
}

// Changes is a run's change card: the files its own tool calls changed, from
// their edit records, each with the lines those records added and removed.
// Before and After are trees that hold just those files, as they were before
// the run's first edit of each and after its last; they are written when the
// run ends, and only for files in a git repository.
type Changes struct {
	Files  []ChangedFile `json:"files"`
	Before string        `json:"before,omitzero"`
	After  string        `json:"after,omitzero"`
}

type ChangedFile struct {
	Path    string `json:"path"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
}

func AdmitRun(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry) error {
	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return err
	}

	tx.queuedRun = true

	return tx.write.InsertRun(ctx, db.InsertRunParams{ID: run, Chat: chat, Input: input, CreatedAt: timestamp(time.Now()), Sequence: sequence})
}

func GetRun(ctx context.Context, from Reader, run id.Run) (Run, bool, error) {
	return runFrom(from.queries().GetRun(ctx, run))
}

// LiveRun reads the chat's run that is queued, running or stopping.
func LiveRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LiveRun(ctx, chat))
}

// LatestRun reads the chat's newest run, whatever its status.
func LatestRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LatestRun(ctx, chat))
}

func OldestQueuedRun(ctx context.Context, from Reader) (Run, bool, error) {
	return runFrom(from.queries().OldestQueuedRun(ctx))
}

// UnfinishedRuns lists the runs that are running or stopping. Right after a
// start, those are the ones the last server left behind.
func UnfinishedRuns(ctx context.Context, from Reader) ([]Run, error) {
	return runsFrom(from.queries().UnfinishedRuns(ctx))
}

func ChangedRuns(ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Run, error) {
	return runsFrom(from.queries().ChangedRuns(ctx, db.ChangedRunsParams{Chat: chat, After: int64(after)}))
}

// SetRunStatus moves the run to a status. A status that isn't live ends the
// run, and reason says why when it failed.
func SetRunStatus(ctx context.Context, tx *Tx, run Run, status RunStatus, reason string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	ended := ""

	if !status.Live() {
		ended = timestamp(time.Now())
	}

	return tx.write.SetRunStatus(ctx, db.SetRunStatusParams{ID: run.ID, Status: string(status), Reason: reason, EndedAt: ended, Sequence: sequence})
}

// SetRunBefore names the state of the run's folder when it was claimed.
func SetRunBefore(ctx context.Context, tx *Tx, run Run, before string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	return tx.write.SetRunBefore(ctx, db.SetRunBeforeParams{ID: run.ID, Before: before, Sequence: sequence})
}

// SetRunAfter names the state of the run's folder when it ended.
func SetRunAfter(ctx context.Context, tx *Tx, run Run, after string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	return tx.write.SetRunAfter(ctx, db.SetRunAfterParams{ID: run.ID, After: after, Sequence: sequence})
}

// SetRunChanges saves the run's change card.
func SetRunChanges(ctx context.Context, tx *Tx, run Run, changes Changes) error {
	encoded, err := json.Marshal(changes)
	if err != nil {
		return err
	}

	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	return tx.write.SetRunChanges(ctx, db.SetRunChangesParams{ID: run.ID, Changes: string(encoded), Sequence: sequence})
}

func runsFrom(rows []db.Run, err error) ([]Run, error) {
	if err != nil {
		return nil, err
	}

	runs := make([]Run, len(rows))

	for i, row := range rows {
		if runs[i], _, err = runFrom(row, nil); err != nil {
			return nil, err
		}
	}

	return runs, nil
}

func runFrom(row db.Run, err error) (Run, bool, error) {
	if errors.Is(err, sql.ErrNoRows) {
		return Run{}, false, nil
	}

	if err != nil {
		return Run{}, false, err
	}

	run := Run{ID: row.ID, Chat: row.Chat, Input: row.Input, Status: RunStatus(row.Status), Error: row.Error, Before: row.Before, After: row.After}

	if row.Changes != "" {
		run.Changes = &Changes{}

		if decodeErr := json.Unmarshal([]byte(row.Changes), run.Changes); decodeErr != nil {
			return Run{}, false, fmt.Errorf("run %s: %w", row.ID, decodeErr)
		}
	}

	if run.CreatedAt, err = time.Parse(time.RFC3339Nano, row.CreatedAt); err != nil {
		return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
	}

	if row.EndedAt == "" {
		return run, true, nil
	}

	ended, err := time.Parse(time.RFC3339Nano, row.EndedAt)
	if err != nil {
		return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
	}

	run.EndedAt = &ended

	return run, true, nil
}

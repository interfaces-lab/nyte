package store

import (
	"context"
	"database/sql"
	"errors"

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

type Run struct {
	ID     id.Run
	Chat   id.Chat
	Input  id.Entry
	Tip    id.Entry
	Status RunStatus
	Error  string

	// Ending is how a stopping run will end, RunStopped or RunFailed, once the
	// calls the server started for it have their results.
	Ending RunStatus
}

func (r Run) Live() bool {
	return r.Status == RunQueued || r.Status == RunRunning || r.Status == RunStopping
}

func AdmitRun(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry) (Run, error) {
	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return Run{}, err
	}

	tx.queuedRun = true

	return Run{ID: run, Chat: chat, Input: input, Tip: input, Status: RunQueued}, tx.write.InsertRun(ctx, db.InsertRunParams{ID: run, Chat: chat, Input: input, Sequence: sequence})
}

func GetRun(ctx context.Context, from Reader, run id.Run) (Run, bool, error) {
	return runFrom(from.queries().GetRun(ctx, run))
}

func LiveRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LiveRun(ctx, chat))
}

func ClaimRun(ctx context.Context, tx *Tx) (Run, bool, error) {
	run, found, err := runFrom(tx.write.OldestQueuedRun(ctx))
	if err != nil {
		return run, false, err
	}

	if !found {
		return run, false, nil
	}

	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return run, false, err
	}

	run.Status = RunRunning

	_, err = tx.write.StartRun(ctx, db.StartRunParams{ID: run.ID, Sequence: sequence})

	return run, err == nil, err
}

func RunningRuns(ctx context.Context, from Reader) ([]Run, error) {
	return runsFrom(from.queries().RunningRuns(ctx))
}

func ChangedRuns(ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Run, error) {
	return runsFrom(from.queries().ChangedRuns(ctx, db.ChangedRunsParams{Chat: chat, After: int64(after)}))
}

func AdvanceRun(ctx context.Context, tx *Tx, run Run, tip id.Entry) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	_, err = tx.write.AdvanceRun(ctx, db.AdvanceRunParams{ID: run.ID, Tip: tip, Sequence: sequence})

	return err
}

// MarkEnding fences a running run: it reads as stopping, engines can no longer
// write to it, and it keeps the outcome it will end with.
func MarkEnding(ctx context.Context, tx *Tx, run Run, outcome RunStatus, reason string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	_, err = tx.write.MarkEnding(ctx, db.MarkEndingParams{ID: run.ID, Ending: string(outcome), Reason: reason, Sequence: sequence})

	return err
}

func StartCall(ctx context.Context, tx *Tx, run id.Run, call string) error {
	return tx.write.StartCall(ctx, db.StartCallParams{Run: run, Call: call})
}

func FinishCall(ctx context.Context, tx *Tx, run id.Run, call string) error {
	return tx.write.FinishCall(ctx, db.FinishCallParams{Run: run, Call: call})
}

func ForgetCalls(ctx context.Context, tx *Tx, run id.Run) error {
	return tx.write.ForgetCalls(ctx, run)
}

func StartedCalls(ctx context.Context, from Reader, run id.Run) ([]string, error) {
	return from.queries().StartedCalls(ctx, run)
}

func EndRun(ctx context.Context, tx *Tx, run Run, status RunStatus, reason string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}

	_, err = tx.write.EndRun(ctx, db.EndRunParams{ID: run.ID, Status: string(status), Reason: reason, Sequence: sequence})

	return err
}

func runsFrom(rows []db.Run, err error) ([]Run, error) {
	if err != nil {
		return nil, err
	}

	runs := make([]Run, len(rows))

	for i, row := range rows {
		runs[i], _, _ = runFrom(row, nil)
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

	run := Run{ID: row.ID, Chat: row.Chat, Input: row.Input, Tip: row.Tip, Status: RunStatus(row.Status), Error: row.Error}

	// A stopping run is stored as running with the outcome it is waiting to
	// take. The row has to stay running so the server can still save the
	// results of the calls it is ending; only engines are fenced.
	if run.Status == RunRunning && row.Ending != "" {
		run.Status, run.Ending = RunStopping, RunStatus(row.Ending)
	}

	return run, true, nil
}

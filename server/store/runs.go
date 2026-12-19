package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// RunStatus is where a run is in its life.
type RunStatus string

// The statuses of a run: queued, running and stopping while it lives, then
// how it ended.
const (
	RunQueued   RunStatus = "queued"
	RunRunning  RunStatus = "running"
	RunStopping RunStatus = "stopping"
	// RunUnresponsive is a stopping run whose engine hasn't confirmed the stop
	// in time. The store keeps it as stopping, with the reason as its error.
	RunUnresponsive RunStatus = "unresponsive"
	RunCompleted    RunStatus = "completed"
	RunFailed       RunStatus = "failed"
	RunStopped      RunStatus = "stopped"
)

// JSONSchema returns the schema of a RunStatus.
func (RunStatus) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{RunQueued, RunRunning, RunStopping, RunUnresponsive, RunCompleted, RunFailed, RunStopped}}
}

// Failure is the kind of error that ended a failed run, as the engine that
// ran it classed the error, so a client can offer the recovery that fits.
type Failure string

// The classes of error that end a run.
const (
	FailureRateLimit     Failure = "rate_limit"
	FailureAuth          Failure = "auth"
	FailureQuota         Failure = "quota"
	FailureContextWindow Failure = "context_window"
	FailureOverloaded    Failure = "overloaded"
	FailureNetwork       Failure = "network"
	FailureAborted       Failure = "aborted"
	FailureProvider      Failure = "provider"
	FailureRunner        Failure = "runner"
)

// JSONSchema returns the schema of a Failure.
func (Failure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{FailureRateLimit, FailureAuth, FailureQuota, FailureContextWindow, FailureOverloaded, FailureNetwork, FailureAborted, FailureProvider, FailureRunner}}
}

// Live reports whether s is a status of a run that hasn't ended: queued,
// running or stopping.
func (s RunStatus) Live() bool {
	return s == RunQueued || s == RunRunning || s.Stopping()
}

// Stopping reports whether a run was asked to stop and hasn't ended yet.
func (s RunStatus) Stopping() bool {
	return s == RunStopping || s == RunUnresponsive
}

// Run is a run as the store keeps it.
type Run struct {
	ID        id.Run     `json:"id"`
	Chat      id.Chat    `json:"chat"`
	Input     id.Entry   `json:"input"`
	Status    RunStatus  `json:"status"`
	Error     string     `json:"error,omitzero"`
	Failure   Failure    `json:"failure,omitzero"`
	ResetsAt  *time.Time `json:"resets_at,omitzero" jsonschema:"with failure quota, when the provider said the quota resets"`
	CreatedAt time.Time  `json:"created_at"`
	EndedAt   *time.Time `json:"ended_at,omitzero"`
	Before    string     `json:"before,omitzero"`
	After     string     `json:"after,omitzero"`
	Changes   *Changes   `json:"changes,omitzero"`
	Usage     *Usage     `json:"usage,omitzero"`

	Compact  *Compaction `json:"-"`
	External bool        `json:"-"`
	// Model is the model the run was claimed to answer with, nil until it is
	// claimed with one.
	Model *Model `json:"-"`
}

// Compaction is what a compaction run writes, as chats.compact asked for it:
// the entry of the summary, and what the summary should keep.
type Compaction struct {
	ID           id.Entry `json:"id" jsonschema:"the ID the compaction's entry takes"`
	Instructions string   `json:"instructions,omitzero" jsonschema:"what the owner asked the summary to keep or focus on"`
}

// Usage is what responses took, in tokens and cost.
type Usage struct {
	Input      int64   `json:"input,omitzero" jsonschema:"tokens read that no cache held"`
	Output     int64   `json:"output,omitzero" jsonschema:"tokens written, thinking included"`
	CacheRead  int64   `json:"cache_read,omitzero" jsonschema:"tokens read from the provider's cache"`
	CacheWrite int64   `json:"cache_write,omitzero" jsonschema:"tokens written to the provider's cache"`
	Cost       float64 `json:"cost,omitzero" jsonschema:"what it cost in US dollars, as the provider prices it"`
}

// Changes is what a run changed: the files with the lines it added and
// removed, and the trees that hold those files as they were before the run
// and after it.
type Changes struct {
	Files  []ChangedFile `json:"files"`
	Before string        `json:"before,omitzero"`
	After  string        `json:"after,omitzero"`
}

// ChangedFile is a file a run changed, with the lines it added and removed.
type ChangedFile struct {
	Path    string `json:"path"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
}

// AdmitRun queues run on chat to answer input.
func AdmitRun(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry) error {
	return admit(ctx, tx, db.InsertRunParams{ID: run, Chat: chat, Input: input})
}

// AdmitCompaction queues run on chat to write compaction after input.
func AdmitCompaction(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry, compaction Compaction) error {
	encoded, err := json.Marshal(compaction)
	if err != nil {
		return err
	}
	return admit(ctx, tx, db.InsertRunParams{ID: run, Chat: chat, Input: input, Compact: string(encoded)})
}

func admit(ctx context.Context, tx *Tx, insert db.InsertRunParams) error {
	sequence, err := tx.stamp(ctx, insert.Chat)
	if err != nil {
		return err
	}
	tx.queuedRun = true
	insert.CreatedAt, insert.Sequence = timestamp(time.Now()), sequence
	return tx.write.InsertRun(ctx, insert)
}

// StartContinuation adds run to chat as already running and external,
// without queueing it, for an engine that goes on from input. It returns the
// run as added.
func StartContinuation(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry) (Run, error) {
	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return Run{}, err
	}
	now := time.Now().UTC()
	if err := tx.write.InsertRunningRun(ctx, db.InsertRunningRunParams{ID: run, Chat: chat, Input: input, CreatedAt: timestamp(now), Sequence: sequence}); err != nil {
		return Run{}, err
	}
	return Run{ID: run, Chat: chat, Input: input, Status: RunRunning, External: true, CreatedAt: now}, nil
}

// SetRunModel records the model run answers with.
func SetRunModel(ctx context.Context, tx *Tx, run id.Run, model Model) error {
	return tx.write.SetRunModel(ctx, db.SetRunModelParams{ID: run, Provider: model.Provider, Model: model.ID})
}

// SetRunExternal marks that run holds external work, which recovery never
// queues again.
func SetRunExternal(ctx context.Context, tx *Tx, run id.Run) error {
	return tx.write.SetRunExternal(ctx, run)
}

// CompactionRun reads the latest run that writes the compaction entry, or
// reports there is none.
func CompactionRun(ctx context.Context, from Reader, entry id.Entry) (Run, bool, error) {
	return runFrom(from.queries().CompactionRun(ctx, entry.String()))
}

// GetRun reads run, or reports there is none.
func GetRun(ctx context.Context, from Reader, run id.Run) (Run, bool, error) {
	return runFrom(from.queries().GetRun(ctx, run))
}

// GetRuns reads the runs that ids names, in the order ids names them. A run
// named twice comes back once, and a run that doesn't exist is left out.
func GetRuns(ctx context.Context, from Reader, ids []id.Run) ([]Run, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	return runsFrom(from.queries().GetRuns(ctx, marshalIDArray(ids)))
}

// RunsAfter reads chat's runs that changed after the sequence after, oldest
// run first.
func RunsAfter(ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Run, error) {
	return runsFrom(from.queries().RunsAfter(ctx, db.RunsAfterParams{Chat: chat, After: int64(after)}))
}

// LiveRun reads chat's run that is queued or going, or reports there is none.
func LiveRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LiveRun(ctx, chat))
}

// LatestRun reads chat's newest run, or reports there is none.
func LatestRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LatestRun(ctx, chat))
}

// OldestQueuedRun reads the run queued longest, or reports there is none.
func OldestQueuedRun(ctx context.Context, from Reader) (Run, bool, error) {
	return runFrom(from.queries().OldestQueuedRun(ctx))
}

// UnfinishedRuns reads the runs that are running or stopping.
func UnfinishedRuns(ctx context.Context, from Reader) ([]Run, error) {
	return runsFrom(from.queries().UnfinishedRuns(ctx))
}

// LiveRuns reads the runs that are queued, running or stopping, in every
// chat.
func LiveRuns(ctx context.Context, from Reader) ([]Run, error) {
	return runsFrom(from.queries().LiveRuns(ctx))
}

// SetRunStatus moves run to status, with the reason and failure class of an
// error when there is one. A status that ends the run also records when it
// ended. RunUnresponsive is kept as RunStopping with its reason, and reads
// back as RunUnresponsive.
func SetRunStatus(ctx context.Context, tx *Tx, run Run, status RunStatus, reason string, failure Failure) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}
	ended := ""
	if !status.Live() {
		ended = timestamp(time.Now())
	}
	if status == RunUnresponsive {
		status = RunStopping
	}
	if err := tx.write.SetRunStatus(ctx, db.SetRunStatusParams{ID: run.ID, Status: string(status), Reason: reason, Failure: string(failure), EndedAt: ended, Sequence: sequence}); err != nil {
		return err
	}
	return nil
}

// SetRunResetsAt records when the provider said its quota resets, for a run
// about to fail on quota. The failure that follows stamps the change.
func SetRunResetsAt(ctx context.Context, tx *Tx, run id.Run, at time.Time) error {
	return tx.write.SetRunResetsAt(ctx, db.SetRunResetsAtParams{ID: run, ResetsAt: timestamp(at)})
}

// SetRunBefore records the snapshot of run's folder when it was claimed.
func SetRunBefore(ctx context.Context, tx *Tx, run Run, before string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}
	return tx.write.SetRunBefore(ctx, db.SetRunBeforeParams{ID: run.ID, Before: before, Sequence: sequence})
}

// SetRunAfter records the snapshot of run's folder when it ended.
func SetRunAfter(ctx context.Context, tx *Tx, run Run, after string) error {
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return err
	}
	return tx.write.SetRunAfter(ctx, db.SetRunAfterParams{ID: run.ID, After: after, Sequence: sequence})
}

// AddRunUsage adds more to run.Usage, saves the sum as the run's usage and
// returns it. run must carry the usage the store holds for it.
func AddRunUsage(ctx context.Context, tx *Tx, run Run, more Usage) (*Usage, error) {
	total := more
	if run.Usage != nil {
		total.Input += run.Usage.Input
		total.Output += run.Usage.Output
		total.CacheRead += run.Usage.CacheRead
		total.CacheWrite += run.Usage.CacheWrite
		total.Cost += run.Usage.Cost
	}
	encoded, err := json.Marshal(total)
	if err != nil {
		return nil, err
	}
	sequence, err := tx.stamp(ctx, run.Chat)
	if err != nil {
		return nil, err
	}
	return &total, tx.write.SetRunUsage(ctx, db.SetRunUsageParams{ID: run.ID, Usage: string(encoded), Sequence: sequence})
}

// SetRunChanges records what run changed.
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

	run := Run{
		ID: row.ID, Chat: row.Chat, Input: row.Input, Status: RunStatus(row.Status),
		Error: row.Error, Failure: Failure(row.Failure), Before: row.Before, After: row.After, External: row.External,
	}
	if run.Status == RunStopping && run.Error != "" {
		run.Status = RunUnresponsive
	}
	if row.Provider != "" || row.Model != "" {
		run.Model = &Model{Provider: row.Provider, ID: row.Model}
	}
	if run.Changes, err = decodeJSON[Changes](row.Changes); err != nil {
		return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
	}
	if run.Compact, err = decodeJSON[Compaction](row.Compact); err != nil {
		return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
	}
	if run.Usage, err = decodeJSON[Usage](row.Usage); err != nil {
		return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
	}
	if run.CreatedAt, err = time.Parse(time.RFC3339Nano, row.CreatedAt); err != nil {
		return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
	}
	if row.EndedAt != "" {
		ended, err := time.Parse(time.RFC3339Nano, row.EndedAt)
		if err != nil {
			return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
		}
		run.EndedAt = &ended
	}
	if row.ResetsAt != "" {
		resets, err := time.Parse(time.RFC3339Nano, row.ResetsAt)
		if err != nil {
			return Run{}, false, fmt.Errorf("run %s: %w", row.ID, err)
		}
		run.ResetsAt = &resets
	}
	return run, true, nil
}

// Spent is what one run spent: when it was claimed, its chat, the model it
// ran on and the tokens and cost its responses added up to.
type Spent struct {
	At    time.Time
	Chat  id.Chat
	Model Model
	Usage Usage
}

// Spending reads what the runs claimed from since until before until spent,
// oldest first. A run a fork copied spent nothing of its own and is left out.
func Spending(ctx context.Context, from Reader, since, until time.Time) ([]Spent, error) {
	// created_at sorts as text only to the second, so read a second either
	// side and keep what falls within.
	rows, err := from.queries().Spending(ctx, db.SpendingParams{Since: timestamp(since.Add(-time.Second)), Until: timestamp(until.Add(time.Second))})
	if err != nil {
		return nil, err
	}
	spent := make([]Spent, 0, len(rows))
	for _, row := range rows {
		at, err := time.Parse(time.RFC3339Nano, row.CreatedAt)
		if err != nil {
			return nil, fmt.Errorf("run of chat %s: %w", row.Chat, err)
		}
		if at.Before(since) || !at.Before(until) {
			continue
		}
		usage, err := decodeJSON[Usage](row.Usage)
		if err != nil {
			return nil, fmt.Errorf("run of chat %s: %w", row.Chat, err)
		}
		spent = append(spent, Spent{At: at, Chat: row.Chat, Model: Model{Provider: row.Provider, ID: row.Model}, Usage: *usage})
	}
	return spent, nil
}

// FirstSpent answers when the first run that spent anything was claimed, and
// false when none has.
func FirstSpent(ctx context.Context, from Reader) (time.Time, bool, error) {
	first, err := from.queries().FirstSpent(ctx)
	if err != nil || first == "" {
		return time.Time{}, false, err
	}
	at, err := time.Parse(time.RFC3339Nano, first)
	return at, err == nil, err
}

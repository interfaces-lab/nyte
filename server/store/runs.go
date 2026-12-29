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

type RunStatus string

const (
	RunQueued       RunStatus = "queued"
	RunRunning      RunStatus = "running"
	RunStopping     RunStatus = "stopping"
	RunUnresponsive RunStatus = "unresponsive"
	RunCompleted    RunStatus = "completed"
	RunFailed       RunStatus = "failed"
	RunStopped      RunStatus = "stopped"
)

func (RunStatus) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{RunQueued, RunRunning, RunStopping, RunUnresponsive, RunCompleted, RunFailed, RunStopped}}
}

type Failure string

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

func (Failure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{FailureRateLimit, FailureAuth, FailureQuota, FailureContextWindow, FailureOverloaded, FailureNetwork, FailureAborted, FailureProvider, FailureRunner}}
}

func (s RunStatus) Live() bool {
	return s == RunQueued || s == RunRunning || s.Stopping()
}

func (s RunStatus) Stopping() bool {
	return s == RunStopping || s == RunUnresponsive
}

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
	// Observation is what the server found in the folder after the run ended,
	// as the JSON chats writes it; empty when it checked nothing. It is the
	// owner's, and is in nothing an engine is sent.
	Observation string `json:"-"`
	// Inner marks the run of a subagent an external agent runs inside itself.
	Inner      bool    `json:"-"`
	InnerError *string `json:"-"`
	Model      *Model  `json:"-"`
}

type Compaction struct {
	ID           id.Entry `json:"id" jsonschema:"the ID the compaction's entry takes"`
	Instructions string   `json:"instructions,omitzero" jsonschema:"what the owner asked the summary to keep or focus on"`
}

type Usage struct {
	Input      int64   `json:"input,omitzero" jsonschema:"tokens read that no cache held"`
	Output     int64   `json:"output,omitzero" jsonschema:"tokens written, thinking included"`
	CacheRead  int64   `json:"cache_read,omitzero" jsonschema:"tokens read from the provider's cache"`
	CacheWrite int64   `json:"cache_write,omitzero" jsonschema:"tokens written to the provider's cache"`
	Cost       float64 `json:"cost,omitzero" jsonschema:"what it cost in US dollars, as the provider prices it"`
}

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
	return admit(ctx, tx, db.InsertRunParams{ID: run, Chat: chat, Input: input})
}

func AdmitCompaction(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry, compaction Compaction) error {
	encoded, err := json.Marshal(compaction)
	if err != nil {
		return err
	}
	return admit(ctx, tx, db.InsertRunParams{ID: run, Chat: chat, Input: input, Compact: string(encoded)})
}

func admit(ctx context.Context, tx *Tx, insert db.InsertRunParams) error {
	sequence := tx.touch(insert.Chat)
	tx.queuedRun = true
	insert.CreatedAt, insert.Sequence = timestamp(time.Now()), sequence
	return tx.write.InsertRun(ctx, insert)
}

func StartContinuation(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry) (Run, error) {
	return startExternal(ctx, tx, Run{ID: run, Chat: chat, Input: input})
}

func StartInner(ctx context.Context, tx *Tx, run id.Run, chat id.Chat, input id.Entry) (Run, error) {
	return startExternal(ctx, tx, Run{ID: run, Chat: chat, Input: input, Inner: true})
}

func startExternal(ctx context.Context, tx *Tx, run Run) (Run, error) {
	run.Status, run.External, run.CreatedAt = RunRunning, true, time.Now().UTC()
	sequence := tx.touch(run.Chat)
	return run, tx.write.InsertRunningRun(ctx, db.InsertRunningRunParams{ID: run.ID, Chat: run.Chat, Input: run.Input, CreatedAt: timestamp(run.CreatedAt), Sequence: sequence, InnerRun: run.Inner})
}

func SetRunModel(ctx context.Context, tx *Tx, run id.Run, model Model) error {
	return tx.write.SetRunModel(ctx, db.SetRunModelParams{ID: run, Provider: model.Provider, Model: model.ID})
}

func SetRunExternal(ctx context.Context, tx *Tx, run id.Run) error {
	return tx.write.SetRunExternal(ctx, run)
}

func CompactionRun(ctx context.Context, from Reader, entry id.Entry) (Run, bool, error) {
	return runFrom(from.queries().CompactionRun(ctx, entry.String()))
}

func GetRun(ctx context.Context, from Reader, run id.Run) (Run, bool, error) {
	return runFrom(from.queries().GetRun(ctx, run))
}

func GetRuns(ctx context.Context, from Reader, ids []id.Run) ([]Run, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	return runsFrom(from.queries().GetRuns(ctx, marshalIDArray(ids)))
}

func RunsAfter(ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Run, error) {
	return runsFrom(from.queries().RunsAfter(ctx, db.RunsAfterParams{Chat: chat, After: int64(after)}))
}

func LiveRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LiveRun(ctx, chat))
}

func LatestRun(ctx context.Context, from Reader, chat id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LatestRun(ctx, chat))
}

func OldestQueuedRun(ctx context.Context, from Reader) (Run, bool, error) {
	return runFrom(from.queries().OldestQueuedRun(ctx))
}

func UnfinishedRuns(ctx context.Context, from Reader) ([]Run, error) {
	return runsFrom(from.queries().UnfinishedRuns(ctx))
}

func LiveRuns(ctx context.Context, from Reader) ([]Run, error) {
	return runsFrom(from.queries().LiveRuns(ctx))
}

func SetRunStatus(ctx context.Context, tx *Tx, run Run, status RunStatus, reason string, failure Failure) error {
	sequence := tx.touch(run.Chat)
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

// SetInnerOutcome keeps the first outcome while the agent decides whether its parent needs the report.
func SetInnerOutcome(ctx context.Context, tx *Tx, run id.Run, reason string) error {
	return tx.write.SetInnerOutcome(ctx, db.SetInnerOutcomeParams{ID: run, Reason: sql.NullString{String: reason, Valid: true}})
}

// RetryRun queues a run that failed again, as one that starts now.
func RetryRun(ctx context.Context, tx *Tx, run Run, model *Model) error {
	sequence := tx.touch(run.Chat)
	tx.queuedRun = true
	retry := db.RetryRunParams{ID: run.ID, CreatedAt: timestamp(time.Now()), Sequence: sequence}
	if model != nil {
		retry.Provider, retry.Model = model.Provider, model.ID
	}
	return tx.write.RetryRun(ctx, retry)
}

func SetRunResetsAt(ctx context.Context, tx *Tx, run id.Run, at time.Time) error {
	return tx.write.SetRunResetsAt(ctx, db.SetRunResetsAtParams{ID: run, ResetsAt: timestamp(at)})
}

func SetRunBefore(ctx context.Context, tx *Tx, run Run, before string) error {
	sequence := tx.touch(run.Chat)
	return tx.write.SetRunBefore(ctx, db.SetRunBeforeParams{ID: run.ID, Before: before, Sequence: sequence})
}

func SetRunAfter(ctx context.Context, tx *Tx, run Run, after string) error {
	sequence := tx.touch(run.Chat)
	return tx.write.SetRunAfter(ctx, db.SetRunAfterParams{ID: run.ID, After: after, Sequence: sequence})
}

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
	sequence := tx.grow(run.Chat)
	return &total, tx.write.SetRunUsage(ctx, db.SetRunUsageParams{ID: run.ID, Usage: string(encoded), Sequence: sequence})
}

func SetRunChanges(ctx context.Context, tx *Tx, run Run, changes Changes) error {
	encoded, err := json.Marshal(changes)
	if err != nil {
		return err
	}
	sequence := tx.grow(run.Chat)
	return tx.write.SetRunChanges(ctx, db.SetRunChangesParams{ID: run.ID, Changes: string(encoded), Sequence: sequence})
}

// SetRunObservation saves what was observed after a run as a change to the
// run: the chat's watchers are sent it, and the chat reads unread.
func SetRunObservation(ctx context.Context, tx *Tx, run Run, observation string) error {
	sequence := tx.touch(run.Chat)
	return tx.write.SetRunObservation(ctx, db.SetRunObservationParams{ID: run.ID, Observation: observation, Sequence: sequence})
}

// KeepRunObservation saves what was observed after a run without changing
// the run for anyone who follows it: a read of the chat has it, the chat's
// watchers are not sent it, and the chat stays read.
func KeepRunObservation(ctx context.Context, tx *Tx, run id.Run, observation string) error {
	return tx.write.KeepRunObservation(ctx, db.KeepRunObservationParams{ID: run, Observation: observation})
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
		Error: row.Error, Failure: Failure(row.Failure), Before: row.Before, After: row.After, External: row.External, Inner: row.InnerRun,
		Observation: row.Observation,
	}
	if run.Status == RunStopping && run.Error != "" {
		run.Status = RunUnresponsive
	}
	if row.InnerError.Valid {
		run.InnerError = new(row.InnerError.String)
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

type Spent struct {
	At    time.Time
	Chat  id.Chat
	Model Model
	Usage Usage
}

// Spending reads what every chat's runs claimed from since until until spent.
func Spending(ctx context.Context, from Reader, since, until time.Time) ([]Spent, error) {
	rows, err := from.queries().Spending(ctx, db.SpendingParams{Since: timestamp(since.Add(-time.Second)), Until: timestamp(until.Add(time.Second))})
	if err != nil {
		return nil, err
	}
	return spentFrom(rows, since, until)
}

// SpendingBelow is Spending for one chat and the chats below it. It reads no
// other chat's runs.
func SpendingBelow(ctx context.Context, from Reader, chat id.Chat, since, until time.Time) ([]Spent, error) {
	rows, err := from.queries().SpendingBelow(ctx, db.SpendingBelowParams{Chat: chat, Since: timestamp(since.Add(-time.Second)), Until: timestamp(until.Add(time.Second))})
	if err != nil {
		return nil, err
	}
	return spentFrom(rows, since, until)
}

func spentFrom[Row db.SpendingRow | db.SpendingBelowRow](rows []Row, since, until time.Time) ([]Spent, error) {
	spent := make([]Spent, 0, len(rows))
	for _, each := range rows {
		row := db.SpendingRow(each)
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

func FirstSpent(ctx context.Context, from Reader) (time.Time, bool, error) {
	first, err := from.queries().FirstSpent(ctx)
	if err != nil || first == "" {
		return time.Time{}, false, err
	}
	at, err := time.Parse(time.RFC3339Nano, first)
	return at, err == nil, err
}

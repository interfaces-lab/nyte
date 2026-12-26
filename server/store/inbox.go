package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Delivery string

const (
	DeliverySteer Delivery = "steer"
	DeliveryQueue Delivery = "queue"
)

func (Delivery) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{DeliverySteer, DeliveryQueue}}
}

type End string

const (
	EndCompleted End = "completed"
	EndStopped   End = "stopped"
	EndFailed    End = "failed"
)

func (End) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{EndCompleted, EndStopped, EndFailed}}
}

type Answers struct {
	Question string `json:"question" jsonschema:"what was asked: the question when its record asked one, the record's title otherwise"`
}

// Sender is the agent that sent a message, by its chat and the model it ran on
// when it did.
type Sender struct {
	Chat  id.Chat `json:"chat"`
	Model *Model  `json:"model,omitzero"`
}

type Item struct {
	ID       id.Entry `json:"id"`
	Delivery Delivery `json:"delivery"`
	Text     string   `json:"text"`
	Clipped  int      `json:"clipped,omitzero"`
	From     *id.Chat `json:"from,omitzero" jsonschema:"on a subagent's report to its parent, the subagent's chat"`
	End      End      `json:"end,omitzero" jsonschema:"with from, how the run that wrote the report ended; with job, how the job did"`
	Job      *Job     `json:"job,omitzero" jsonschema:"on the server's report that a background job ended, the job; absent on any other message"`
	Answers  *Answers `json:"answers,omitzero" jsonschema:"on the owner's answer to a question the agent stopped waiting on, what it answers; absent on any other message"`
	SentBy   *Sender  `json:"sent_by,omitzero" jsonschema:"on what an agent sent its subagent, the task or a later message: the agent; absent on any other message"`
	Files    []File   `json:"files,omitzero"`
}

type Job struct {
	ID      id.Terminal `json:"id" jsonschema:"the terminal the job ran in"`
	Command string      `json:"command"`
}

type File struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

func Enqueue(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	tx.touch(chat)
	files, err := marshalFiles(item.Files)
	if err != nil {
		return err
	}
	var question sql.NullString
	if item.Answers != nil {
		question = sql.NullString{String: item.Answers.Question, Valid: true}
	}
	job := ""
	if item.Job != nil {
		encoded, err := json.Marshal(item.Job)
		if err != nil {
			return err
		}
		job = string(encoded)
	}
	sender := ""
	if item.SentBy != nil {
		encoded, err := json.Marshal(item.SentBy)
		if err != nil {
			return err
		}
		sender = string(encoded)
	}
	return tx.write.Enqueue(ctx, db.EnqueueParams{ID: item.ID, Chat: chat, Delivery: string(item.Delivery), Text: item.Text, Source: item.From, Ended: string(item.End), Question: question, Job: job, SentBy: sender, Files: files})
}

func Inbox(ctx context.Context, from Reader, chat id.Chat) ([]Item, error) {
	rows, err := from.queries().Inbox(ctx, chat)
	if err != nil {
		return nil, err
	}
	waiting := make([]Item, len(rows))
	for i, row := range rows {
		if waiting[i], err = itemFrom(row); err != nil {
			return nil, err
		}
	}
	return waiting, nil
}

func Waiting(ctx context.Context, from Reader, message id.Entry) (Item, id.Chat, bool, error) {
	row, err := from.queries().Waiting(ctx, message)
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, id.Chat{}, false, nil
	}
	if err != nil {
		return Item{}, id.Chat{}, false, err
	}
	item, err := itemFrom(row)
	return item, row.Chat, err == nil, err
}

func itemFrom(row db.Inbox) (Item, error) {
	files, err := unmarshalFiles(row.Files)
	if err != nil {
		return Item{}, fmt.Errorf("waiting message %s: %w", row.ID, err)
	}
	item := Item{ID: row.ID, Delivery: Delivery(row.Delivery), Text: row.Text, From: row.Source, End: End(row.Ended), Files: files}
	if row.Question.Valid {
		item.Answers = &Answers{Question: row.Question.String}
	}
	if item.Job, err = decodeJSON[Job](row.Job); err != nil {
		return Item{}, fmt.Errorf("waiting message %s: %w", row.ID, err)
	}
	if item.SentBy, err = decodeJSON[Sender](row.SentBy); err != nil {
		return Item{}, fmt.Errorf("waiting message %s: %w", row.ID, err)
	}
	return item, nil
}

func Withdraw(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	if err := tx.write.Withdraw(ctx, db.WithdrawParams{Chat: chat, ID: message}); err != nil {
		return false, err
	}
	return Dequeue(ctx, tx, chat, message)
}

func Withdrawn(ctx context.Context, from Reader, message id.Entry) (Item, id.Chat, bool, error) {
	row, err := from.queries().Withdrawn(ctx, message)
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, id.Chat{}, false, nil
	}
	if err != nil {
		return Item{}, id.Chat{}, false, err
	}
	files, err := unmarshalFiles(row.Files)
	if err != nil {
		return Item{}, row.Chat, false, fmt.Errorf("withdrawn message %s: %w", row.ID, err)
	}
	return Item{ID: row.ID, Text: row.Text, Files: files}, row.Chat, true, nil
}

// unreleased comes before the run of a message a stop took back, in its
// column, until a client has it in a draft. A row from before that was told
// has the run alone, as one that was released.
const unreleased = "unreleased "

// Unreleased is a message a stop took back that no client has in a draft yet.
type Unreleased struct {
	Item
	Chat id.Chat
	Run  id.Run
}

func AllUnreleased(ctx context.Context, from Reader) ([]Unreleased, error) {
	rows, err := from.queries().Unreleased(ctx)
	if err != nil {
		return nil, err
	}
	left := make([]Unreleased, len(rows))
	for i, row := range rows {
		files, err := unmarshalFiles(row.Files)
		if err != nil {
			return nil, fmt.Errorf("withdrawn message %s: %w", row.ID, err)
		}
		left[i] = Unreleased{ID: row.ID, Text: row.Text, Files: files, Chat: row.Chat}
		if err := left[i].Run.UnmarshalText([]byte(strings.TrimPrefix(row.Run, unreleased))); err != nil {
			return nil, fmt.Errorf("withdrawn message %s: %w", row.ID, err)
		}
	}
	return left, nil
}

func ReleaseWithdrawn(ctx context.Context, tx *Tx, chat id.Chat, messages []id.Entry) error {
	return tx.write.ReleaseWithdrawn(ctx, db.ReleaseWithdrawnParams{Chat: chat, Messages: messages})
}

func TakeBack(ctx context.Context, tx *Tx, run Run, messages []Item, head *id.Entry) error {
	for _, message := range messages {
		files, err := marshalFiles(message.Files)
		if err != nil {
			return err
		}
		if err := tx.write.KeepWithdrawn(ctx, db.KeepWithdrawnParams{ID: message.ID, Chat: run.Chat, Text: message.Text, Files: files, Run: unreleased + run.ID.String()}); err != nil {
			return err
		}
		if _, err := Dequeue(ctx, tx, run.Chat, message.ID); err != nil {
			return err
		}
	}
	sequence := tx.touch(run.Chat)
	tx.touching(run.Chat).stamped = true
	if err := tx.write.MoveHead(ctx, db.MoveHeadParams{ID: run.Chat, Head: head, Sequence: sequence, UpdatedAt: tx.now}); err != nil {
		return err
	}
	if err := tx.write.DeleteRun(ctx, run.ID); err != nil {
		return err
	}
	tx.outlines.from.cutting(run.Chat)
	return tx.write.DeleteRunEntries(ctx, run.ID)
}

func TakenBack(ctx context.Context, from Reader, run id.Run) ([]Item, id.Chat, error) {
	rows, err := from.queries().TakenBack(ctx, db.TakenBackParams{Run: run.String(), Unreleased: unreleased + run.String()})
	if err != nil || len(rows) == 0 {
		return nil, id.Chat{}, err
	}
	taken := make([]Item, len(rows))
	for i, row := range rows {
		files, err := unmarshalFiles(row.Files)
		if err != nil {
			return nil, id.Chat{}, fmt.Errorf("withdrawn message %s: %w", row.ID, err)
		}
		taken[i] = Item{ID: row.ID, Text: row.Text, Files: files}
	}
	return taken, rows[0].Chat, nil
}

func Dequeue(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	removed, err := tx.write.Dequeue(ctx, db.DequeueParams{Chat: chat, ID: message})
	if err != nil || removed != 1 {
		return false, err
	}
	tx.touch(chat)
	return true, nil
}

func EditWaiting(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	files, err := marshalFiles(item.Files)
	if err != nil {
		return err
	}
	if err := tx.write.EditWaiting(ctx, db.EditWaitingParams{Chat: chat, ID: item.ID, Delivery: string(item.Delivery), Text: item.Text, Files: files}); err != nil {
		return err
	}
	tx.touch(chat)
	return nil
}

func MoveWaiting(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry, before *id.Entry) error {
	waiting, err := Inbox(ctx, tx, chat)
	if err != nil {
		return err
	}
	order := make([]id.Entry, 0, len(waiting))
	for _, item := range waiting {
		if item.ID != message {
			order = append(order, item.ID)
		}
	}
	at := len(order)
	if before != nil {
		at = slices.Index(order, *before)
	}
	order = slices.Insert(order, at, message)
	for i, item := range order {
		if err := tx.write.PlaceWaiting(ctx, db.PlaceWaitingParams{Chat: chat, ID: item, Place: int64(i) + 1}); err != nil {
			return err
		}
	}
	tx.touch(chat)
	return nil
}

func marshalFiles(files []File) (string, error) {
	if files == nil {
		return "null", nil
	}
	if len(files) == 0 {
		return "[]", nil
	}
	encoded, err := json.Marshal(files)
	return string(encoded), err
}

func unmarshalFiles(raw string) ([]File, error) {
	switch raw {
	case "", "null":
		return nil, nil
	case "[]":
		return []File{}, nil
	}
	var files []File
	err := json.Unmarshal([]byte(raw), &files)
	return files, err
}

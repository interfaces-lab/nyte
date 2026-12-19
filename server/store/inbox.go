package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Delivery is when a waiting message reaches its chat's run.
type Delivery string

// The deliveries: steer reaches the going run at its next step, and queue
// waits for it to end.
const (
	DeliverySteer Delivery = "steer"
	DeliveryQueue Delivery = "queue"
)

// JSONSchema returns the schema of a Delivery.
func (Delivery) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{DeliverySteer, DeliveryQueue}}
}

// End is how a subagent's run ended, as the report it wrote says.
type End string

// The ends of a subagent's run.
const (
	EndCompleted End = "completed"
	EndStopped   End = "stopped"
	EndFailed    End = "failed"
)

// JSONSchema returns the schema of an End.
func (End) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{EndCompleted, EndStopped, EndFailed}}
}

// Answers marks a message as the owner's answer to a question its agent
// stopped waiting on.
type Answers struct {
	Question string `json:"question" jsonschema:"what was asked: the question when its record asked one, the record's title otherwise"`
}

// Item is a message waiting in a chat's inbox.
type Item struct {
	ID       id.Entry `json:"id"`
	Delivery Delivery `json:"delivery"`
	Text     string   `json:"text"`
	Clipped  int      `json:"clipped,omitzero"`
	From     *id.Chat `json:"from,omitzero" jsonschema:"on a subagent's report to its parent, the subagent's chat"`
	End      End      `json:"end,omitzero" jsonschema:"with from, how the run that wrote the report ended"`
	Answers  *Answers `json:"answers,omitzero" jsonschema:"on the owner's answer to a question the agent stopped waiting on, what it answers; absent on any other message"`
	Files    []File   `json:"files,omitzero"`
}

// File is a file sent with a message.
type File struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

// Enqueue adds item to chat's inbox.
func Enqueue(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}
	files, err := marshalFiles(item.Files)
	if err != nil {
		return err
	}
	var question sql.NullString
	if item.Answers != nil {
		question = sql.NullString{String: item.Answers.Question, Valid: true}
	}
	return tx.write.Enqueue(ctx, db.EnqueueParams{ID: item.ID, Chat: chat, Delivery: string(item.Delivery), Text: item.Text, Source: item.From, Ended: string(item.End), Question: question, Files: files})
}

// Inbox reads the messages waiting in chat's inbox, in the order they are
// delivered.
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

// Waiting reads the waiting message, and the chat it waits in, or reports
// there is none.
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
	return item, nil
}

// Withdraw takes message out of chat's inbox and keeps it for [Withdrawn],
// reporting whether it was waiting.
func Withdraw(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	if err := tx.write.Withdraw(ctx, db.WithdrawParams{Chat: chat, ID: message}); err != nil {
		return false, err
	}
	return Dequeue(ctx, tx, chat, message)
}

// Withdrawn reads the withdrawn message, and the chat it was withdrawn from,
// or reports there is none.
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

// TakeBack undoes run, a run that wrote only the owner's messages: it keeps
// messages as withdrawn under run for [TakenBack], takes them out of the
// chat's inbox, moves the chat's path to end at head, or to no entry when
// head is nil, and deletes run with the entries it wrote.
func TakeBack(ctx context.Context, tx *Tx, run Run, messages []Item, head *id.Entry) error {
	for _, message := range messages {
		files, err := marshalFiles(message.Files)
		if err != nil {
			return err
		}
		if err := tx.write.KeepWithdrawn(ctx, db.KeepWithdrawnParams{ID: message.ID, Chat: run.Chat, Text: message.Text, Files: files, Run: run.ID.String()}); err != nil {
			return err
		}
		if _, err := Dequeue(ctx, tx, run.Chat, message.ID); err != nil {
			return err
		}
	}
	sequence, err := tx.stampUpdated(ctx, run.Chat)
	if err != nil {
		return err
	}
	if err := tx.write.MoveHead(ctx, db.MoveHeadParams{ID: run.Chat, Head: head, Sequence: sequence, UpdatedAt: tx.now}); err != nil {
		return err
	}
	if err := tx.write.DeleteRun(ctx, run.ID); err != nil {
		return err
	}
	return tx.write.DeleteRunEntries(ctx, run.ID)
}

// TakenBack reads the messages [TakeBack] withdrew when it undid run, in the
// order they were kept, and the chat they were in. It returns no messages
// and the zero chat when run wasn't taken back.
func TakenBack(ctx context.Context, from Reader, run id.Run) ([]Item, id.Chat, error) {
	rows, err := from.queries().TakenBack(ctx, run.String())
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

// Dequeue takes message out of chat's inbox, reporting whether it was there.
func Dequeue(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	removed, err := tx.write.Dequeue(ctx, db.DequeueParams{Chat: chat, ID: message})
	if err != nil || removed != 1 {
		return false, err
	}
	return true, tx.touch(ctx, chat)
}

// EditWaiting replaces the delivery, text and files of the waiting message
// with item's ID by item's.
func EditWaiting(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	files, err := marshalFiles(item.Files)
	if err != nil {
		return err
	}
	if err := tx.write.EditWaiting(ctx, db.EditWaitingParams{Chat: chat, ID: item.ID, Delivery: string(item.Delivery), Text: item.Text, Files: files}); err != nil {
		return err
	}
	return tx.touch(ctx, chat)
}

// MoveWaiting moves message in chat's inbox to just before the message
// before, or to the end when before is nil. before must be waiting in the
// same inbox.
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
	return tx.touch(ctx, chat)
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

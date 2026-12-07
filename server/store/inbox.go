package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Delivery says when a waiting message is delivered: a steer joins the
// running run at its next step, and a queued message waits for that run to
// end.
type Delivery string

const (
	DeliverySteer Delivery = "steer"
	DeliveryQueue Delivery = "queue"
)

func (Delivery) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{DeliverySteer, DeliveryQueue}}
}

// Item is a message waiting in a chat's inbox. It keeps its ID when it lands
// as an entry. From is the chat that sent it when it is a report from a chat
// an agent started, and absent when the owner sent it. Files are the files
// sent with it, which land as its file parts.
type Item struct {
	ID       id.Entry `json:"id"`
	Delivery Delivery `json:"delivery"`
	Text     string   `json:"text"`
	From     *id.Chat `json:"from,omitzero"`
	Files    []File   `json:"files,omitzero"`
}

// File is a file on the server's host that was sent with a message: its
// absolute path, its leaf name, its media type and its size in bytes when it
// was sent.
type File struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

// Question is something a run is waiting on the owner to answer. Call names
// the tool call it is about, when it is about one. With Options the answer is
// one of them; without, it is free text.
type Question struct {
	ID      id.Question `json:"id"`
	Run     id.Run      `json:"run"`
	Call    string      `json:"call,omitzero"`
	Text    string      `json:"text"`
	Options []Option    `json:"options,omitzero"`
}

type Option struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

func Enqueue(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	files, err := json.Marshal(item.Files, json.FormatNilSliceAsNull(true))
	if err != nil {
		return err
	}

	return tx.write.Enqueue(ctx, db.EnqueueParams{ID: item.ID, Chat: chat, Delivery: string(item.Delivery), Text: item.Text, Source: item.From, Files: string(files)})
}

// Inbox reads the chat's waiting messages in the order they arrived.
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

// Waiting reads a waiting message by its ID, and the chat whose inbox it is
// in.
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
	item := Item{ID: row.ID, Delivery: Delivery(row.Delivery), Text: row.Text, From: row.Source}

	if err := json.Unmarshal([]byte(row.Files), &item.Files); err != nil {
		return item, fmt.Errorf("waiting message %s: %w", row.ID, err)
	}

	return item, nil
}

// Withdraw takes a message out of the inbox at the owner's word and reports
// whether it was there. Its ID stays taken, as Withdrawn reads.
func Withdraw(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	if err := tx.write.Withdraw(ctx, db.WithdrawParams{Chat: chat, ID: message}); err != nil {
		return false, err
	}

	return Dequeue(ctx, tx, chat, message)
}

// Withdrawn reads a message taken out of the inbox before it was delivered,
// and the chat it was sent to.
func Withdrawn(ctx context.Context, from Reader, message id.Entry) (Item, id.Chat, bool, error) {
	row, err := from.queries().Withdrawn(ctx, message)
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, id.Chat{}, false, nil
	}

	if err != nil {
		return Item{}, id.Chat{}, false, err
	}

	item := Item{ID: row.ID, Text: row.Text}
	if err := json.Unmarshal([]byte(row.Files), &item.Files); err != nil {
		return item, row.Chat, false, fmt.Errorf("withdrawn message %s: %w", row.ID, err)
	}

	return item, row.Chat, true, nil
}

// Dequeue takes a message out of the inbox and reports whether it was there.
func Dequeue(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	removed, err := tx.write.Dequeue(ctx, db.DequeueParams{Chat: chat, ID: message})
	if err != nil || removed != 1 {
		return false, err
	}

	return true, tx.touch(ctx, chat)
}

func Ask(ctx context.Context, tx *Tx, chat id.Chat, question Question) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	options, err := json.Marshal(question.Options)
	if err != nil {
		return err
	}

	return tx.write.InsertQuestion(ctx, db.InsertQuestionParams{ID: question.ID, Chat: chat, Run: question.Run, Call: question.Call, Text: question.Text, Options: string(options)})
}

// Questions reads the chat's open questions in the order they were asked.
func Questions(ctx context.Context, from Reader, chat id.Chat) ([]Question, error) {
	rows, err := from.queries().Questions(ctx, chat)
	if err != nil {
		return nil, err
	}

	open := make([]Question, len(rows))

	for i, row := range rows {
		open[i] = Question{ID: row.ID, Run: row.Run, Call: row.Call, Text: row.Text}

		if err := json.Unmarshal([]byte(row.Options), &open[i].Options); err != nil {
			return nil, fmt.Errorf("question %s: %w", row.ID, err)
		}
	}

	return open, nil
}

// CloseQuestion takes an open question away and reports whether it was open.
func CloseQuestion(ctx context.Context, tx *Tx, chat id.Chat, question id.Question) (bool, error) {
	closed, err := tx.write.DeleteQuestion(ctx, db.DeleteQuestionParams{Chat: chat, ID: question})
	if err != nil || closed != 1 {
		return false, err
	}

	return true, tx.touch(ctx, chat)
}

// CloseRunQuestions takes away every question a run still had open.
func CloseRunQuestions(ctx context.Context, tx *Tx, run Run) error {
	if err := tx.touch(ctx, run.Chat); err != nil {
		return err
	}

	return tx.write.DeleteRunQuestions(ctx, run.ID)
}

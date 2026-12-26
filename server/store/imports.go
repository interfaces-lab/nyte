package store

import (
	"context"
	"encoding/json/v2"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Timed is an entry as it was written elsewhere, at the time it was written there.
type Timed[T any] struct {
	At   time.Time
	Body T
}

// Blobs reads every blob whose name starts with prefix, by name.
func Blobs(ctx context.Context, from Reader, prefix string) (map[string]string, error) {
	rows, err := from.queries().BlobsBetween(ctx, db.BlobsBetweenParams{First: prefix, Last: prefix + "\U0010FFFF"})
	if err != nil {
		return nil, err
	}
	blobs := make(map[string]string, len(rows))
	for _, row := range rows {
		blobs[row.Name] = row.Value
	}
	return blobs, nil
}

// InsertTranscript writes the path of a chat that has none: each run, completed and
// answered by model, with its entries in order. The run's input is its first entry.
// The chat's head moves to the last entry, and the chat reads as updated when that
// entry was written. It answers with the last entry.
func InsertTranscript[T any](ctx context.Context, tx *Tx, chat id.Chat, model Model, runs [][]Timed[T]) (id.Entry, error) {
	sequence := tx.touch(chat)
	tx.outlines.from.wrote(chat, 1)

	var parent *id.Entry
	var last time.Time
	number := int64(0)
	for _, entries := range runs {
		run := id.NewRun()
		var input id.Entry
		for i, entry := range entries {
			encoded, err := json.Marshal(entry.Body)
			if err != nil {
				return id.Entry{}, err
			}
			written := id.NewEntry()
			number++
			if err := tx.write.InsertEntry(ctx, db.InsertEntryParams{ID: written, Chat: chat, Number: number, Parent: parent, At: timestamp(entry.At), Body: string(encoded), Sequence: sequence, Run: run}); err != nil {
				return id.Entry{}, err
			}
			if i == 0 {
				input = written
			}
			parent, last = &written, entry.At
		}
		if err := tx.write.InsertEndedRun(ctx, db.InsertEndedRunParams{ID: run, Chat: chat, Input: input, CreatedAt: timestamp(entries[0].At), EndedAt: timestamp(last), Sequence: sequence, Provider: model.Provider, Model: model.ID}); err != nil {
			return id.Entry{}, err
		}
	}

	touched := tx.touching(chat)
	touched.grew, touched.stamped = true, true
	return *parent, tx.write.MoveHead(ctx, db.MoveHeadParams{ID: chat, Head: parent, Sequence: sequence, UpdatedAt: timestamp(last)})
}

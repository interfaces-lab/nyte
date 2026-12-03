package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Node[T any] struct {
	ID     id.Entry
	Number int
	Parent *id.Entry
	Run    *id.Run
	At     time.Time
	Body   T
}

func Append[T any](ctx context.Context, tx *Tx, chat id.Chat, entry id.Entry, parent *id.Entry, run id.Run, body T) (Node[T], error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return Node[T]{}, err
	}

	sum := sha256.Sum256(encoded)
	hash := hex.EncodeToString(sum[:])

	err = tx.write.PutContent(ctx, db.PutContentParams{Hash: hash, Body: string(encoded)})
	if err != nil {
		return Node[T]{}, err
	}

	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return Node[T]{}, err
	}

	node := Node[T]{ID: entry, Parent: parent, Run: &run, At: time.Now().UTC(), Body: body}

	number, err := tx.write.InsertEntry(ctx, db.InsertEntryParams{
		ID:       node.ID,
		Chat:     chat,
		Parent:   parent,
		At:       node.At.Format(time.RFC3339Nano),
		Content:  hash,
		Sequence: sequence,
		Run:      node.Run,
	})
	node.Number = int(number)

	return node, err
}

func Lookup[T any](ctx context.Context, from Reader, chat id.Chat, entry id.Entry) (Node[T], bool, error) {
	row, err := from.queries().LookupEntry(ctx, db.LookupEntryParams{Chat: chat, ID: entry})
	if errors.Is(err, sql.ErrNoRows) {
		return Node[T]{}, false, nil
	}

	if err != nil {
		return Node[T]{}, false, err
	}

	node, err := nodeFrom[T](db.PathRow(row))

	return node, err == nil, err
}

func Path[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Node[T], error) {
	rows, err := from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip})
	if err != nil {
		return nil, err
	}

	return nodesFrom[T](rows)
}

// Tree reads every entry of the chat. Entries from before the sequence
// existed carry 0, so "after -1" is what includes them.
func Tree[T any](ctx context.Context, from Reader, chat id.Chat) ([]Node[T], error) {
	return EntriesAfter[T](ctx, from, chat, -1)
}

// EntriesAfter reads the chat's entries written after the given position, in the
// order they landed.
func EntriesAfter[T any](ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Node[T], error) {
	rows, err := from.queries().EntriesAfter(ctx, db.EntriesAfterParams{Chat: chat, After: int64(after)})
	if err != nil {
		return nil, err
	}

	paths := make([]db.PathRow, len(rows))

	for i, row := range rows {
		paths[i] = db.PathRow(row)
	}

	return nodesFrom[T](paths)
}

// RunEntries reads the entries a run wrote or was given, in the order they
// landed.
func RunEntries[T any](ctx context.Context, from Reader, run id.Run) ([]Node[T], error) {
	rows, err := from.queries().RunEntries(ctx, &run)
	if err != nil {
		return nil, err
	}

	paths := make([]db.PathRow, len(rows))

	for i, row := range rows {
		paths[i] = db.PathRow(row)
	}

	return nodesFrom[T](paths)
}

func Head(ctx context.Context, from Reader, chat id.Chat) (*id.Entry, error) {
	tip, err := from.queries().Head(ctx, chat)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, err
	}

	return &tip, nil
}

func MoveHead(ctx context.Context, tx *Tx, chat id.Chat, tip id.Entry) error {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return err
	}

	return tx.write.MoveHead(ctx, db.MoveHeadParams{Chat: chat, Tip: tip})
}

func nodesFrom[T any](rows []db.PathRow) ([]Node[T], error) {
	nodes := make([]Node[T], len(rows))

	for i, row := range rows {
		node, err := nodeFrom[T](row)
		if err != nil {
			return nil, err
		}

		nodes[i] = node
	}

	return nodes, nil
}

func nodeFrom[T any](row db.PathRow) (Node[T], error) {
	node := Node[T]{ID: row.ID, Number: int(row.Number), Parent: row.Parent, Run: row.Run}

	at, err := time.Parse(time.RFC3339Nano, row.At)
	if err != nil {
		return node, fmt.Errorf("entry %s: %w", row.ID, err)
	}

	node.At = at

	if err := json.Unmarshal([]byte(row.Body), &node.Body); err != nil {
		return node, fmt.Errorf("entry %s: %w", row.ID, err)
	}

	return node, nil
}

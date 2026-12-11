package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Node[T any] struct {
	ID       id.Entry
	Chat     id.Chat
	Number   int
	Parent   *id.Entry
	Run      id.Run
	At       time.Time
	Sequence Sequence
	Body     T
}

type Outlined struct {
	ID     id.Entry
	Parent *id.Entry
	Run    id.Run
	Number int
	Role   string
}

const batch = 500

func Append[T any](ctx context.Context, tx *Tx, chat id.Chat, entry id.Entry, parent *id.Entry, run id.Run, body T) (Node[T], error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return Node[T]{}, err
	}
	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return Node[T]{}, err
	}

	node := Node[T]{ID: entry, Chat: chat, Parent: parent, Run: run, At: time.Now().UTC(), Sequence: Sequence(sequence), Body: body}
	number, err := tx.write.InsertEntry(ctx, db.InsertEntryParams{
		ID:       node.ID,
		Chat:     chat,
		Parent:   parent,
		At:       timestamp(node.At),
		Body:     string(encoded),
		Sequence: sequence,
		Run:      node.Run,
	})
	node.Number = int(number)
	return node, err
}

func Lookup[T any](ctx context.Context, from Reader, entry id.Entry) (Node[T], bool, error) {
	row, err := from.queries().LookupEntry(ctx, entry)
	if errors.Is(err, sql.ErrNoRows) {
		return Node[T]{}, false, nil
	}
	if err != nil {
		return Node[T]{}, false, err
	}
	node, err := nodeFrom[T](row)
	return node, err == nil, err
}

func Path[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Node[T], error) {
	return nodesFrom[T](from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip}))
}

func Outline(ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Outlined, error) {
	return outlinedFrom(from.queries().Outline(ctx, db.OutlineParams{Chat: chat, Tip: tip}))
}

func ChatOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().ChatOutline(ctx, chat))
}

func UserOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().UserOutline(ctx, chat))
}

func outlinedFrom(rows []db.EntryOutline, err error) ([]Outlined, error) {
	if err != nil {
		return nil, err
	}
	outlined := make([]Outlined, len(rows))
	for i, row := range rows {
		outlined[i] = Outlined{ID: row.ID, Parent: row.Parent, Run: row.Run, Number: int(row.Number), Role: row.Role}
	}
	return outlined, nil
}

func RunTips(ctx context.Context, from Reader, runs []id.Run) (map[id.Run]int, error) {
	tips := make(map[id.Run]int, len(runs))
	for chunk := range slices.Chunk(runs, batch) {
		rows, err := from.queries().RunTips(ctx, chunk)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			tips[row.Run] = int(row.Number)
		}
	}
	return tips, nil
}

func Outcomes(ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) (map[id.Entry]string, error) {
	outcomes := make(map[id.Entry]string, len(ids))
	for chunk := range slices.Chunk(ids, batch) {
		rows, err := from.queries().Outcomes(ctx, db.OutcomesParams{Chat: chat, Ids: chunk})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			outcomes[row.ID] = row.Outcome
		}
	}
	return outcomes, nil
}

func EntriesByID[T any](ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) ([]Node[T], error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if len(ids) <= batch {
		return nodesFrom[T](from.queries().EntriesByID(ctx, db.EntriesByIDParams{Chat: chat, Ids: ids}))
	}

	nodes := make([]Node[T], 0, len(ids))
	for chunk := range slices.Chunk(ids, batch) {
		read, err := nodesFrom[T](from.queries().EntriesByID(ctx, db.EntriesByIDParams{Chat: chat, Ids: chunk}))
		if err != nil {
			return nil, err
		}
		nodes = append(nodes, read...)
	}
	slices.SortFunc(nodes, func(a, b Node[T]) int { return cmp.Compare(a.Number, b.Number) })
	return nodes, nil
}

func EntriesAfter[T any](ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Node[T], error) {
	return nodesFrom[T](from.queries().EntriesAfter(ctx, db.EntriesAfterParams{Chat: chat, After: int64(after)}))
}

func RunEntries[T any](ctx context.Context, from Reader, run id.Run) ([]Node[T], error) {
	return nodesFrom[T](from.queries().RunEntries(ctx, run))
}

func nodesFrom[T any](rows []db.Entry, err error) ([]Node[T], error) {
	if err != nil {
		return nil, err
	}
	nodes := make([]Node[T], len(rows))
	for i, row := range rows {
		if nodes[i], err = nodeFrom[T](row); err != nil {
			return nil, err
		}
	}
	return nodes, nil
}

func nodeFrom[T any](row db.Entry) (Node[T], error) {
	at, err := time.Parse(time.RFC3339Nano, row.At)
	if err != nil {
		return Node[T]{}, fmt.Errorf("entry %s: %w", row.ID, err)
	}
	node := Node[T]{ID: row.ID, Chat: row.Chat, Number: int(row.Number), Parent: row.Parent, Run: row.Run, At: at, Sequence: Sequence(row.Sequence)}
	if err := json.Unmarshal([]byte(row.Body), &node.Body); err != nil {
		return node, fmt.Errorf("entry %s: %w", row.ID, err)
	}
	return node, nil
}

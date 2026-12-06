package store

import (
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

// Node is an entry of a chat's tree. Snapshot names the state of the chat's
// folder right after the tool whose result the entry is, when there was one
// to name.
type Node[T any] struct {
	ID       id.Entry
	Chat     id.Chat
	Number   int
	Parent   *id.Entry
	Run      id.Run
	At       time.Time
	Body     T
	Snapshot string
}

func Append[T any](ctx context.Context, tx *Tx, chat id.Chat, entry id.Entry, parent *id.Entry, run id.Run, body T, snapshot string) (Node[T], error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return Node[T]{}, err
	}

	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return Node[T]{}, err
	}

	node := Node[T]{ID: entry, Chat: chat, Parent: parent, Run: run, At: time.Now().UTC(), Body: body, Snapshot: snapshot}

	number, err := tx.write.InsertEntry(ctx, db.InsertEntryParams{
		ID:       node.ID,
		Chat:     chat,
		Parent:   parent,
		At:       timestamp(node.At),
		Body:     string(encoded),
		Snapshot: snapshot,
		Sequence: sequence,
		Run:      node.Run,
	})
	node.Number = int(number)

	return node, err
}

// Lookup reads an entry by its ID, whichever chat it is in.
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

// Path reads the entries from a root down to tip.
func Path[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Node[T], error) {
	return nodesFrom[T](from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip}))
}

// Outlined is an entry without its body: where it sits in the tree, the run
// it belongs to and its message's role.
type Outlined struct {
	ID     id.Entry
	Parent *id.Entry
	Run    id.Run
	Number int
	Role   string
}

// Outline reads the entries from a root down to tip without their bodies.
func Outline(ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Outlined, error) {
	rows, err := from.queries().Outline(ctx, db.OutlineParams{Chat: chat, Tip: tip})
	if err != nil {
		return nil, err
	}

	outlined := make([]Outlined, len(rows))

	for i, row := range rows {
		outlined[i] = Outlined{ID: row.ID, Parent: row.Parent, Run: row.Run, Number: int(row.Number), Role: row.Role}
	}

	return outlined, nil
}

// ChatOutline reads every entry of the chat without its body, in the order
// they landed.
func ChatOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	rows, err := from.queries().ChatOutline(ctx, chat)
	if err != nil {
		return nil, err
	}

	outlined := make([]Outlined, len(rows))

	for i, row := range rows {
		outlined[i] = Outlined{ID: row.ID, Parent: row.Parent, Run: row.Run, Number: int(row.Number), Role: row.Role}
	}

	return outlined, nil
}

// UserOutline reads the chat's user messages without their bodies, in the
// order they landed.
func UserOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	rows, err := from.queries().UserOutline(ctx, chat)
	if err != nil {
		return nil, err
	}

	outlined := make([]Outlined, len(rows))

	for i, row := range rows {
		outlined[i] = Outlined{ID: row.ID, Parent: row.Parent, Run: row.Run, Number: int(row.Number), Role: row.Role}
	}

	return outlined, nil
}

// batch is how many IDs one statement names, well under SQLite's limit on a
// statement's variables.
const batch = 500

// RunTips reads the number of each run's latest entry.
func RunTips(ctx context.Context, from Reader, runs []id.Run) (map[id.Run]int, error) {
	tips := make(map[id.Run]int, len(runs))

	for start := 0; start < len(runs); start += batch {
		rows, err := from.queries().RunTips(ctx, runs[start:min(len(runs), start+batch)])
		if err != nil {
			return nil, err
		}

		for _, row := range rows {
			tips[row.Run] = int(row.Number)
		}
	}

	return tips, nil
}

// Outcomes reads the outcome field of the bodies of the chat's entries with
// the given IDs, without reading the rest of the bodies: "" where a body has
// none.
func Outcomes(ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) (map[id.Entry]string, error) {
	outcomes := make(map[id.Entry]string, len(ids))

	for start := 0; start < len(ids); start += batch {
		rows, err := from.queries().Outcomes(ctx, db.OutcomesParams{Chat: chat, Ids: ids[start:min(len(ids), start+batch)]})
		if err != nil {
			return nil, err
		}

		for _, row := range rows {
			outcomes[row.ID] = row.Outcome
		}
	}

	return outcomes, nil
}

// EntriesByID reads the chat's entries with the given IDs, in the order they
// landed.
func EntriesByID[T any](ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) ([]Node[T], error) {
	var nodes []Node[T]

	for start := 0; start < len(ids); start += batch {
		read, err := nodesFrom[T](from.queries().EntriesByID(ctx, db.EntriesByIDParams{Chat: chat, Ids: ids[start:min(len(ids), start+batch)]}))
		if err != nil {
			return nil, err
		}

		nodes = append(nodes, read...)
	}

	slices.SortFunc(nodes, func(a, b Node[T]) int { return a.Number - b.Number })

	return nodes, nil
}

// EntriesAfter reads the chat's entries written after the given position, in
// the order they landed. Position 0 is before every entry.
func EntriesAfter[T any](ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Node[T], error) {
	return nodesFrom[T](from.queries().EntriesAfter(ctx, db.EntriesAfterParams{Chat: chat, After: int64(after)}))
}

// RunEntries reads the entries a run wrote or was given, in the order they
// landed.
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
	node := Node[T]{ID: row.ID, Chat: row.Chat, Number: int(row.Number), Parent: row.Parent, Run: row.Run, Snapshot: row.Snapshot}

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

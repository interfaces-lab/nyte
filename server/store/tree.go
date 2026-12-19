package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unsafe"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Node is an entry on a chat's tree, its body decoded as T.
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

// Outlined is an entry's place on a chat's tree, without its body.
type Outlined struct {
	ID     id.Entry
	Parent *id.Entry
	Run    id.Run
	Number int
	Role   string
}

// marshalIDArray writes ids as a JSON array of strings, each ID once in the
// order ids first names it, for a query that reads it with json_each. One
// parameter holds any number of IDs, so the query is prepared once.
func marshalIDArray[K id.Kind](ids []id.ID[K]) string {
	var b strings.Builder
	b.Grow(len(ids)*46 + 2)
	b.WriteByte('[')
	seen := make(map[id.ID[K]]struct{}, len(ids))
	wrote := 0
	for _, v := range ids {
		if _, dup := seen[v]; dup {
			continue
		}
		seen[v] = struct{}{}
		if wrote > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('"')
		b.WriteString(v.String())
		b.WriteByte('"')
		wrote++
	}
	b.WriteByte(']')
	return b.String()
}

// ErrEntryExists is what [Append] returns, wrapped, when an entry with its ID
// already exists.
var ErrEntryExists = errors.New("entry already exists")

// Append adds entry to chat under parent, or at the root when parent is
// nil, written by run with body as its content. It returns the entry as
// added.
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
	var failed *sqlite.Error
	if errors.As(err, &failed) && failed.Code() == sqlite3.SQLITE_CONSTRAINT_PRIMARYKEY {
		return Node[T]{}, fmt.Errorf("append entry %s: %w", entry, ErrEntryExists)
	}
	node.Number = int(number)
	return node, err
}

// Lookup reads entry, or reports there is none.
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

// Path reads the entries of chat's path from the root to tip.
func Path[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Node[T], error) {
	return nodesFrom[T](from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip}))
}

// Outline reads the outline of chat's path from the root to tip.
func Outline(ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Outlined, error) {
	outlined, err := outlinedFrom(from.queries().Outline(ctx, db.OutlineParams{Chat: chat, Tip: tip}))
	if err != nil {
		return nil, err
	}
	slices.Reverse(outlined)
	return outlined, nil
}

// OutlineTail reads the outline of the last maxTurns turns of chat's path to
// tip, oldest first. A turn starts at a message the owner wrote, or at a
// compaction. The bool reports whether the path holds older entries than
// those returned.
func OutlineTail(ctx context.Context, from Reader, chat id.Chat, tip id.Entry, maxTurns int) ([]Outlined, bool, error) {
	// The latest entries usually hold the path's tail; follow it through them.
	before, err := from.queries().OutlineBefore(ctx, db.OutlineBeforeParams{Chat: chat, Tip: tip, Count: int64(max(128, maxTurns*9))})
	if err != nil || len(before) == 0 {
		return nil, false, err
	}
	need := tip.String()
	turns := 0
	picked := make([]int, 0, min(len(before), maxTurns*8))
	pickedRow := func(i int) (string, string, string, int64, string) {
		row := &before[picked[i]]
		return row.ID, row.Parent, row.Run, row.Number, row.Role
	}
	var prev *db.OutlineBeforeRow
	for i := range before {
		row := &before[i]
		if row.ID != need {
			continue
		}
		if prev != nil && (prev.Role == "user" || prev.Role == "compaction" && row.Run != prev.Run) {
			if turns++; turns >= maxTurns {
				outlined, err := outlineChain(len(picked), pickedRow)
				return outlined, true, err
			}
		}
		picked = append(picked, i)
		if row.Parent == "" {
			outlined, err := outlineChain(len(picked), pickedRow)
			return outlined, false, err
		}
		prev = row
		need = row.Parent
	}

	rows, err := from.queries().OutlineTail(ctx, db.OutlineTailParams{Chat: chat, Tip: tip, MaxTurns: int64(maxTurns)})
	if err != nil || len(rows) == 0 {
		return nil, false, err
	}
	truncated := rows[len(rows)-1].Turns >= int64(maxTurns)
	if truncated {
		rows = rows[:len(rows)-1]
	}
	outlined, err := outlineChain(len(rows), func(i int) (string, string, string, int64, string) {
		row := &rows[i]
		return row.ID, row.Parent.String, row.Run, row.Number, row.Role
	})
	return outlined, truncated, err
}

// outlineChain decodes a chain of n entries into an outline, oldest first.
// row(i) gives the columns of the i-th entry as the database keeps them,
// newest first, each entry the parent of the one before it.
func outlineChain(n int, row func(i int) (entry, parent, run string, number int64, role string)) ([]Outlined, error) {
	outlined := make([]Outlined, n)
	var run id.Run
	var lastEntry, lastRun string
	for at := range n {
		entry, parent, runText, number, role := row(n - 1 - at)
		out := &outlined[at]
		if err := out.ID.Scan(entry); err != nil {
			return nil, fmt.Errorf("entry %s: %w", entry, err)
		}
		switch {
		case parent == "":
		case at > 0 && parent == lastEntry:
			p := outlined[at-1].ID
			out.Parent = &p
		default:
			var p id.Entry
			if err := p.Scan(parent); err != nil {
				return nil, fmt.Errorf("entry %s parent: %w", entry, err)
			}
			out.Parent = &p
		}
		if at == 0 || runText != lastRun {
			if err := run.Scan(runText); err != nil {
				return nil, fmt.Errorf("entry %s run: %w", entry, err)
			}
			lastRun = runText
		}
		out.Run, out.Number, out.Role = run, int(number), role
		lastEntry = entry
	}
	return outlined, nil
}

// ChatOutline reads the outline of every entry of chat, in the order they
// were written.
func ChatOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().ChatOutline(ctx, chat))
}

// UserOutline reads the outline of every message the owner wrote on chat, in
// the order they were written.
func UserOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().UserOutline(ctx, chat))
}

// UserSiblings reads the outline of the owner's messages on chat whose parent
// is one of parents, in the order they were written. A nil parent stands for
// the root, so it selects the messages that start the chat.
func UserSiblings(ctx context.Context, from Reader, chat id.Chat, parents []*id.Entry) ([]Outlined, error) {
	if len(parents) == 0 {
		return nil, nil
	}
	nonNil := make([]id.Entry, 0, len(parents))
	needRoot := false
	for _, p := range parents {
		if p == nil {
			needRoot = true
			continue
		}
		nonNil = append(nonNil, *p)
	}

	var out []Outlined
	if len(nonNil) > 0 {
		rows, err := outlinedFrom(from.queries().UserSiblings(ctx, db.UserSiblingsParams{Chat: chat, Parents: marshalIDArray(nonNil)}))
		if err != nil {
			return nil, err
		}
		out = append(out, rows...)
	}
	if needRoot {
		rows, err := outlinedFrom(from.queries().RootUserSiblings(ctx, chat))
		if err != nil {
			return nil, err
		}
		out = append(out, rows...)
	}
	if len(out) > 1 {
		slices.SortFunc(out, func(a, b Outlined) int { return cmp.Compare(a.Number, b.Number) })
	}
	return out, nil
}

// AttachedFile reads the file at path that the newest message or tool result
// on chat attached, or reports there is none.
func AttachedFile(ctx context.Context, from Reader, chat id.Chat, path string) (File, bool, error) {
	row, err := from.queries().AttachedFile(ctx, db.AttachedFileParams{Chat: chat, Path: path})
	if errors.Is(err, sql.ErrNoRows) {
		return File{}, false, nil
	}
	if err != nil {
		return File{}, false, err
	}
	return File{Path: row.Path, Name: row.Name, Mime: row.Mime, Size: row.Size}, true, nil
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

// RunTips reads the number of the last entry each of runs wrote. A run that
// wrote none is missing from the map.
func RunTips(ctx context.Context, from Reader, runs []id.Run) (map[id.Run]int, error) {
	if len(runs) == 0 {
		return nil, nil
	}
	rows, err := from.queries().RunTips(ctx, marshalIDArray(runs))
	if err != nil {
		return nil, err
	}
	tips := make(map[id.Run]int, len(rows))
	for _, row := range rows {
		tips[row.Run] = int(row.Number)
	}
	return tips, nil
}

// Outcomes reads the outcome of each of chat's tool results that ids names.
// A result with no outcome maps to "", and an ID chat doesn't hold is
// missing from the map.
func Outcomes(ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) (map[id.Entry]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := from.queries().Outcomes(ctx, db.OutcomesParams{Chat: chat, Ids: marshalIDArray(ids)})
	if err != nil {
		return nil, err
	}
	outcomes := make(map[id.Entry]string, len(rows))
	for _, row := range rows {
		outcomes[row.ID] = row.Outcome
	}
	return outcomes, nil
}

// EntriesByID reads chat's entries that ids names, in the order they were
// written. An ID chat doesn't hold is left out.
func EntriesByID[T any](ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) ([]Node[T], error) {
	if len(ids) == 0 {
		return nil, nil
	}
	nodes, err := nodesFrom[T](from.queries().EntriesByID(ctx, db.EntriesByIDParams{Chat: chat, Ids: marshalIDArray(ids)}))
	if err != nil {
		return nil, err
	}
	slices.SortFunc(nodes, func(a, b Node[T]) int { return cmp.Compare(a.Number, b.Number) })
	return nodes, nil
}

// EntriesAfter reads chat's entries written past after, in the order they
// were written.
func EntriesAfter[T any](ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Node[T], error) {
	return nodesFrom[T](from.queries().EntriesAfter(ctx, db.EntriesAfterParams{Chat: chat, After: int64(after)}))
}

// RunEntries reads the entries run wrote, in the order it wrote them.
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
	raw := unsafe.Slice(unsafe.StringData(row.Body), len(row.Body)) //nolint:gosec // G103: json.Unmarshal reads the immutable string bytes without mutating or aliasing them.
	if err := json.Unmarshal(raw, &node.Body); err != nil {
		return node, fmt.Errorf("entry %s: %w", row.ID, err)
	}
	return node, nil
}

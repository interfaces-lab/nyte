package store

import (
	"fmt"
	"math"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// outlinesHeld is how many entries, of all chats, have their outline held in
// memory, at about 30 bytes each.
const outlinesHeld = 200_000

const (
	noParent   = -1
	lostParent = -2
)

// columns outlines the start of a chat, up to some entry, with a column for
// each thing known of an entry. An entry is named by its place in them. They
// are never written to once made, so they are read without a lock.
type columns struct {
	ids     []id.Entry
	parents []int32
	numbers []int32
	runs    []int32
	roles   []int32

	runIDs    []id.Run
	roleNames []string
}

// outlines holds the columns of the chats last read. An entry's ancestors never
// change, so a path found by its tip's ID is right for every reader, whatever
// the chat gained since. Two things would break that, and are kept out: entries
// not committed yet, and entries a run taken back deleted, whose IDs can come
// back under another parent.
type outlines struct {
	mu    sync.Mutex
	chats map[id.Chat]*heldOutline
	total int
	reads uint64
	// epoch counts the commits that deleted entries of a chat that stays.
	epoch uint64
	// written has the first number the writes under way gave in each chat, and
	// cut the chats they deleted entries of.
	written map[id.Chat]int
	cut     []id.Chat
}

type heldOutline struct {
	columns
	read uint64
}

// outlineReader is a reader's way to the outlines held. It neither takes nor
// leaves any once entries were deleted since the reader began.
type outlineReader struct {
	from  *outlines
	epoch uint64
}

func newOutlines() *outlines {
	return &outlines{chats: map[id.Chat]*heldOutline{}, written: map[id.Chat]int{}}
}

func (o *outlines) reader() outlineReader {
	o.mu.Lock()
	defer o.mu.Unlock()
	return outlineReader{from: o, epoch: o.epoch}
}

func (r outlineReader) get(chat id.Chat) columns {
	o := r.from
	o.mu.Lock()
	defer o.mu.Unlock()
	held := o.chats[chat]
	if held == nil || len(o.cut) > 0 || r.epoch != o.epoch {
		return columns{}
	}
	o.reads++
	held.read = o.reads
	return held.columns
}

func (r outlineReader) put(chat id.Chat, c columns, uncommitted bool) {
	o := r.from
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.cut) > 0 || r.epoch != o.epoch {
		return
	}
	if first, wrote := o.written[chat]; wrote && uncommitted {
		c = c.before(first)
	}
	o.drop(chat)
	if len(c.ids) == 0 {
		return
	}
	o.reads++
	o.chats[chat] = &heldOutline{columns: c, read: o.reads}
	o.total += len(c.ids)
	for o.total > outlinesHeld && len(o.chats) > 1 {
		oldest, read := chat, o.reads
		for other, held := range o.chats {
			if held.read < read {
				oldest, read = other, held.read
			}
		}
		o.drop(oldest)
	}
}

func (o *outlines) drop(chat id.Chat) {
	if held := o.chats[chat]; held != nil {
		o.total -= len(held.ids)
		delete(o.chats, chat)
	}
}

func (o *outlines) forget(chats []id.Chat) {
	o.mu.Lock()
	defer o.mu.Unlock()
	for _, chat := range chats {
		o.drop(chat)
	}
}

func (o *outlines) wrote(chat id.Chat, number int) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if first, wrote := o.written[chat]; !wrote || number < first {
		o.written[chat] = number
	}
}

func (o *outlines) cutting(chat id.Chat) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.cut = append(o.cut, chat)
}

// settle ends the writes under way, committed or rolled back.
func (o *outlines) settle() {
	o.mu.Lock()
	defer o.mu.Unlock()
	clear(o.written)
	if len(o.cut) == 0 {
		return
	}
	o.epoch++
	for _, chat := range o.cut {
		o.drop(chat)
	}
	o.cut = nil
}

func place(n int) int32 { return int32(n) } //nolint:gosec // G115: no chat holds 2^31 entries.

func (c columns) last() int {
	if len(c.numbers) == 0 {
		return 0
	}
	return int(c.numbers[len(c.numbers)-1])
}

func (c columns) before(number int) columns {
	n, _ := slices.BinarySearch(c.numbers, place(number))
	c.ids, c.parents, c.numbers, c.runs, c.roles = c.ids[:n], c.parents[:n], c.numbers[:n], c.runs[:n], c.roles[:n]
	return c
}

// find looks from the end, where the entries asked for are.
func (c columns) find(entry id.Entry) int32 {
	for i, known := range slices.Backward(c.ids) {
		if known == entry {
			return place(i)
		}
	}
	return noParent
}

// grow is c with rows, newest first, after it. It says no when the parent of
// one is in neither.
func (c columns) grow(rows []db.OutlineBeforeRow) (grown columns, whole bool, err error) {
	n := len(c.ids) + len(rows)
	grown = columns{
		ids:       append(make([]id.Entry, 0, n), c.ids...),
		parents:   append(make([]int32, 0, n), c.parents...),
		numbers:   append(make([]int32, 0, n), c.numbers...),
		runs:      append(make([]int32, 0, n), c.runs...),
		roles:     append(make([]int32, 0, n), c.roles...),
		runIDs:    slices.Clone(c.runIDs),
		roleNames: slices.Clone(c.roleNames),
	}
	whole = true
	for i, row := range slices.Backward(rows) {
		var entry id.Entry
		if err := entry.UnmarshalText([]byte(row.ID)); err != nil {
			return columns{}, false, err
		}

		parent := int32(noParent)
		switch {
		case row.Parent == "":
		case i+1 < len(rows) && rows[i+1].ID == row.Parent:
			parent = place(len(grown.ids) - 1)
		default:
			var above id.Entry
			if err := above.UnmarshalText([]byte(row.Parent)); err != nil {
				return columns{}, false, fmt.Errorf("entry %s: %w", row.ID, err)
			}
			if parent = grown.find(above); parent == noParent {
				parent, whole = lostParent, false
			}
		}

		var run int32
		if i+1 < len(rows) && rows[i+1].Run == row.Run {
			run = grown.runs[len(grown.runs)-1]
		} else {
			var named id.Run
			if err := named.UnmarshalText([]byte(row.Run)); err != nil {
				return columns{}, false, fmt.Errorf("entry %s: %w", row.ID, err)
			}
			if run = place(slices.Index(grown.runIDs, named)); run < 0 {
				run = place(len(grown.runIDs))
				grown.runIDs = append(grown.runIDs, named)
			}
		}

		role := slices.Index(grown.roleNames, row.Role)
		if role < 0 {
			role = len(grown.roleNames)
			grown.roleNames = append(grown.roleNames, row.Role)
		}

		grown.ids = append(grown.ids, entry)
		grown.parents = append(grown.parents, parent)
		grown.numbers = append(grown.numbers, place(int(row.Number)))
		grown.runs = append(grown.runs, run)
		grown.roles = append(grown.roles, place(role))
	}
	return grown, whole, nil
}

// path reads the path to tip from where its last maxTurns turns start, and says
// whether more came before.
func (c columns) path(tip int32, maxTurns int) (path []Outlined, truncated bool, err error) {
	places := make([]int32, 0, min(len(c.ids), max(128, 9*min(maxTurns, math.MaxInt32))))
	turns := 0
	for at := tip; at != noParent; at = c.parents[at] {
		if at == lostParent {
			child := places[len(places)-1]
			return nil, false, fmt.Errorf("entry %s: its parent isn't in its chat", c.ids[child])
		}
		if len(places) > 0 {
			below := places[len(places)-1]
			if role := c.roleNames[c.roles[below]]; role == "user" || role == "compaction" && c.runs[at] != c.runs[below] {
				turns++
			}
		}
		if turns == maxTurns {
			truncated = true
			break
		}
		places = append(places, at)
	}

	path = make([]Outlined, len(places))
	for i, at := range slices.Backward(places) {
		on := len(places) - 1 - i
		path[on] = Outlined{ID: c.ids[at], Run: c.runIDs[c.runs[at]], Number: int(c.numbers[at]), Role: c.roleNames[c.roles[at]]}
		if on > 0 {
			path[on].Parent = &path[on-1].ID
		} else if above := c.parents[at]; above != noParent {
			path[on].Parent = new(c.ids[above])
		}
	}
	return path, truncated, nil
}

// tips finds the newest entry at or below each of entries, which are in order.
// Every entry is numbered after its parent, so one pass down the columns tells
// which of them each entry is under, and a second takes the newest up from
// those that are under another.
func (c columns) tips(entries []Outlined) map[id.Entry]id.Entry {
	places, newest := make([]int32, len(entries)), make([]int32, len(entries))
	under := make([]int32, len(c.ids))
	for i, entry := range entries {
		at, _ := slices.BinarySearch(c.numbers, place(entry.Number))
		places[i], under[at] = place(at), place(i+1)
	}
	for at := int(places[0]); at < len(under); at++ {
		if above := c.parents[at]; under[at] == 0 && above >= 0 {
			under[at] = under[above]
		}
		if under[at] > 0 {
			newest[under[at]-1] = place(at)
		}
	}
	tips := make(map[id.Entry]id.Entry, len(entries))
	for i, entry := range slices.Backward(entries) {
		tips[entry.ID] = c.ids[newest[i]]
		if above := c.parents[places[i]]; above >= 0 && under[above] > 0 {
			outer := under[above] - 1
			newest[outer] = max(newest[outer], newest[i])
		}
	}
	return tips
}

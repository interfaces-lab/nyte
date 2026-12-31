package code

import (
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// keptLimit and keptFor bound the moves keptMoves keeps: how many, and for
// how long.
const (
	keptLimit = 8
	keptFor   = 2 * time.Minute
)

// keptMoves keeps the moves code.relocate planned and did not make, so that
// one asked for again with expect is made as planned, without asking the
// servers again, while nothing it moves or changes has changed. It ends with
// the Code that has it.
type keptMoves struct {
	mu    sync.Mutex
	moves []*keptMove
}

// A keptMove is a move planned in folder: what it moves, its plan and the
// answer it had, edited the files its edit changes, versions the version
// each other file it moves had then, by path, and mark the folder's writes
// before it was planned.
type keptMove struct {
	folder, from, dest string
	moved              []string
	made               plan
	edited             []language.Planned
	answer             Answer
	versions           map[string]string
	mark               workspace.Mark
	at                 time.Time
}

// keep keeps a move, in place of the oldest when keptLimit are kept.
func (k *keptMoves) keep(move *keptMove) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.drop(move.folder, move.made.id)
	if len(k.moves) == keptLimit {
		k.moves = slices.Delete(k.moves, 0, 1)
	}
	k.moves = append(k.moves, move)
}

// find answers with the move planned in folder as id, or nil when none was
// kept for keptFor.
func (k *keptMoves) find(folder, id string) *keptMove {
	k.mu.Lock()
	defer k.mu.Unlock()
	if at := slices.IndexFunc(k.moves, func(kept *keptMove) bool { return kept.is(folder, id) && time.Since(kept.at) <= keptFor }); at >= 0 {
		return k.moves[at]
	}
	return nil
}

// forget lets go of the move planned in folder as id.
func (k *keptMoves) forget(folder, id string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.drop(folder, id)
}

// drop lets go of the move planned in folder as id, and of those kept longer
// than keptFor. The caller holds k.mu.
func (k *keptMoves) drop(folder, id string) {
	k.moves = slices.DeleteFunc(k.moves, func(kept *keptMove) bool { return kept.is(folder, id) || time.Since(kept.at) > keptFor })
}

func (kept *keptMove) is(folder, id string) bool { return kept.folder == folder && kept.made.id == id }

package code

import (
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	keptLimit = 8
	keptFor   = 2 * time.Minute
)

type keptMoves struct {
	mu    sync.Mutex
	moves []*keptMove
}

type keptMove struct {
	folder, from, dest string
	moved              []string
	made               plan
	edited             []language.Planned
	answer             Answer
	uneditedVersions   map[string]string
	markBeforePlan     workspace.Mark
	at                 time.Time
}

func (k *keptMoves) keep(move *keptMove) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.drop(move.folder, move.made.id)
	if len(k.moves) == keptLimit {
		k.moves = slices.Delete(k.moves, 0, 1)
	}
	k.moves = append(k.moves, move)
}

func (k *keptMoves) find(folder, id string) *keptMove {
	k.mu.Lock()
	defer k.mu.Unlock()
	if at := slices.IndexFunc(k.moves, func(kept *keptMove) bool { return kept.is(folder, id) && time.Since(kept.at) <= keptFor }); at >= 0 {
		return k.moves[at]
	}
	return nil
}

func (k *keptMoves) forget(folder, id string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.drop(folder, id)
}

func (k *keptMoves) drop(folder, id string) {
	k.moves = slices.DeleteFunc(k.moves, func(kept *keptMove) bool { return kept.is(folder, id) || time.Since(kept.at) > keptFor })
}

func (kept *keptMove) is(folder, id string) bool { return kept.folder == folder && kept.made.id == id }

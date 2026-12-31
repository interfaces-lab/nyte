package code

import (
	"strconv"
	"testing"
	"time"
)

func TestKeptMovesAreFewAndRecent(t *testing.T) {
	t.Parallel()
	var kept keptMoves
	moved := func(folder, id string, at time.Time) *keptMove {
		return &keptMove{folder: folder, made: plan{id: id}, at: at}
	}
	for i := range keptLimit + 1 {
		kept.keep(moved("/a", strconv.Itoa(i), time.Now()))
	}
	if kept.find("/a", "0") != nil || kept.find("/a", "1") == nil || kept.find("/a", strconv.Itoa(keptLimit)) == nil {
		t.Errorf("after %d moves were kept, the first is found or a later one is not: want only the last %d", keptLimit+1, keptLimit)
	}
	if kept.find("/b", "1") != nil {
		t.Error("a move kept in /a is found in /b")
	}
	kept.keep(moved("/a", "old", time.Now().Add(-keptFor-time.Second)))
	if kept.find("/a", "old") != nil {
		t.Errorf("a move kept longer than %v ago is found", keptFor)
	}
	kept.forget("/a", "1")
	if kept.find("/a", "1") != nil {
		t.Error("a move let go of is found")
	}
}

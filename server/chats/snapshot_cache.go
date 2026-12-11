package chats

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const maxSnapshotEntries = 64

type countWriter int

func (w *countWriter) Write(p []byte) (int, error) {
	*w += countWriter(len(p))
	return len(p), nil
}

type workKey struct {
	chat   id.Chat
	turn   id.Entry
	before string
}

type snapshotFlight[T any] struct {
	done chan struct{}
	val  T
	err  error
}

type listEntry struct {
	valid bool
	seq   store.Sequence
	raw   jsontext.Value
}

type listCache struct {
	mu     sync.Mutex
	entry  listEntry
	flight *snapshotFlight[listEntry]
}

type liveEntry struct {
	seq       store.Sequence
	used      uint64
	baseRaw   jsontext.Value
	liveRun   *id.Run
	liveHead  *id.Entry
	liveValid bool
	liveGen   uint64
	liveRaw   jsontext.Value
}

type liveFlight struct {
	done chan struct{}
	seq  store.Sequence
	gen  uint64
	raw  jsontext.Value
	err  error
}

type liveCache[K comparable] struct {
	detail      liveDetail
	mu          sync.Mutex
	stamp       uint64
	entries     map[K]*liveEntry
	flights     map[K]*snapshotFlight[*liveEntry]
	liveFlights map[K]*liveFlight
}

type snapshotCache struct {
	list  listCache
	turns liveCache[id.Chat]
	work  liveCache[workKey]
}

func (sc *snapshotCache) init() {
	sc.turns.detail = liveBrief
	sc.work.detail = liveFull
}

func (sc *snapshotCache) evictChats(deleted []id.Chat) {
	sc.turns.mu.Lock()
	for _, chat := range deleted {
		delete(sc.turns.entries, chat)
	}
	sc.turns.mu.Unlock()

	sc.work.mu.Lock()
	for key := range sc.work.entries {
		if slices.Contains(deleted, key.chat) {
			delete(sc.work.entries, key)
		}
	}
	sc.work.mu.Unlock()
}

func (lc *listCache) get(ctx context.Context, c *Chats, build func(context.Context) (listEntry, error)) (jsontext.Value, error) {
	targetSeq := c.store.Seq()
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		lc.mu.Lock()
		if lc.entry.valid && lc.entry.seq >= targetSeq {
			raw := lc.entry.raw
			lc.mu.Unlock()
			return raw, nil
		}
		if flight := lc.flight; flight != nil {
			lc.mu.Unlock()
			select {
			case <-flight.done:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
			if flight.err != nil {
				if isCtxErr(flight.err) {
					continue
				}
				return nil, flight.err
			}
			if flight.val.seq >= targetSeq {
				return flight.val.raw, nil
			}
			continue
		}

		flight := &snapshotFlight[listEntry]{done: make(chan struct{})}
		lc.flight = flight
		lc.mu.Unlock()

		built, err := build(ctx)

		lc.mu.Lock()
		lc.flight = nil
		if err != nil {
			flight.err = err
			close(flight.done)
			lc.mu.Unlock()
			return nil, err
		}
		if lc.entry.valid && bytes.Equal(built.raw, lc.entry.raw) {
			built.raw = lc.entry.raw
		}
		if !lc.entry.valid || built.seq > lc.entry.seq {
			lc.entry = built
		} else if lc.entry.seq == built.seq {
			built = lc.entry
		}
		flight.val = built
		close(flight.done)
		lc.mu.Unlock()
		return built.raw, nil
	}
}

func (lc *liveCache[K]) get(ctx context.Context, c *Chats, key K, build func(context.Context) (*liveEntry, error)) (jsontext.Value, error) {
	targetSeq := c.store.Seq()
	entry, err := lc.base(ctx, c, key, targetSeq, build)
	if err != nil {
		return nil, err
	}
	if entry.liveRun == nil {
		return entry.baseRaw, nil
	}
	return lc.withLive(ctx, c, key, entry)
}

func (lc *liveCache[K]) base(ctx context.Context, c *Chats, key K, targetSeq store.Sequence, build func(context.Context) (*liveEntry, error)) (*liveEntry, error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		lc.mu.Lock()
		if entry := lc.entries[key]; entry != nil && entry.seq >= targetSeq {
			lc.stamp++
			entry.used = lc.stamp
			lc.mu.Unlock()
			return entry, nil
		}
		if flight := lc.flights[key]; flight != nil {
			lc.mu.Unlock()
			select {
			case <-flight.done:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
			if flight.err != nil {
				if isCtxErr(flight.err) {
					continue
				}
				return nil, flight.err
			}
			if flight.val.seq >= targetSeq {
				return flight.val, nil
			}
			continue
		}

		if lc.flights == nil {
			lc.flights = map[K]*snapshotFlight[*liveEntry]{}
		}
		flight := &snapshotFlight[*liveEntry]{done: make(chan struct{})}
		lc.flights[key] = flight
		lc.mu.Unlock()

		built, err := build(ctx)

		lc.mu.Lock()
		delete(lc.flights, key)
		if err != nil {
			if !isCtxErr(err) {
				delete(lc.entries, key)
			}
			flight.err = err
			close(flight.done)
			lc.mu.Unlock()
			return nil, err
		}

		if existing := lc.entries[key]; existing != nil && bytes.Equal(built.baseRaw, existing.baseRaw) {
			built.baseRaw = existing.baseRaw
		}
		if built.seq >= c.store.Seq() {
			if existing := lc.entries[key]; existing == nil || built.seq > existing.seq {
				lc.putLocked(key, built)
			} else if existing.seq == built.seq {
				built = existing
			}
		}
		flight.val = built
		close(flight.done)
		lc.mu.Unlock()
		return built, nil
	}
}

func (lc *liveCache[K]) withLive(ctx context.Context, c *Chats, key K, entry *liveEntry) (jsontext.Value, error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		gen, active := c.liveVersion(*entry.liveRun, entry.liveHead)
		if !active {
			return entry.baseRaw, nil
		}

		lc.mu.Lock()
		if entry.liveValid && entry.liveGen == gen {
			raw := entry.liveRaw
			lc.mu.Unlock()
			return raw, nil
		}
		if flight := lc.liveFlights[key]; flight != nil {
			lc.mu.Unlock()
			select {
			case <-flight.done:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
			if flight.err != nil {
				return nil, flight.err
			}
			if flight.seq == entry.seq && (flight.gen >= gen || flight.gen == 0) {
				return flight.raw, nil
			}
			continue
		}

		if lc.liveFlights == nil {
			lc.liveFlights = map[K]*liveFlight{}
		}
		flight := &liveFlight{done: make(chan struct{}), seq: entry.seq}
		lc.liveFlights[key] = flight
		lc.mu.Unlock()

		live, snapGen := c.snapshotLiveAt(*entry.liveRun, entry.liveHead, lc.detail)
		raw, err := spliceLive(entry.baseRaw, live)

		lc.mu.Lock()
		delete(lc.liveFlights, key)
		if err != nil {
			flight.err = err
			close(flight.done)
			lc.mu.Unlock()
			return nil, err
		}
		if live != nil {
			if entry.liveValid && bytes.Equal(raw, entry.liveRaw) {
				raw = entry.liveRaw
			}
			if !entry.liveValid || snapGen >= entry.liveGen {
				entry.liveValid = true
				entry.liveGen = snapGen
				entry.liveRaw = raw
			}
			flight.gen = snapGen
		}
		flight.raw = raw
		close(flight.done)
		lc.mu.Unlock()
		return raw, nil
	}
}

func (lc *liveCache[K]) putLocked(key K, entry *liveEntry) {
	if lc.entries == nil {
		lc.entries = map[K]*liveEntry{}
	}
	if _, exists := lc.entries[key]; !exists && len(lc.entries) >= maxSnapshotEntries {
		var oldestKey K
		var oldestUsed uint64
		first := true
		for k, v := range lc.entries {
			if first || v.used < oldestUsed {
				oldestKey, oldestUsed, first = k, v.used, false
			}
		}
		delete(lc.entries, oldestKey)
	}
	lc.stamp++
	entry.used = lc.stamp
	lc.entries[key] = entry
}

func spliceLive(base jsontext.Value, live *Live) (jsontext.Value, error) {
	if live == nil {
		return base, nil
	}
	encoded, err := json.Marshal(live)
	if err != nil {
		return nil, err
	}
	const prefix = `,"live":`
	out := make(jsontext.Value, 0, len(base)+len(prefix)+len(encoded))
	out = append(out, base[:len(base)-1]...)
	out = append(out, prefix...)
	out = append(out, encoded...)
	out = append(out, '}')
	return out, nil
}

func sameBytes(a, b jsontext.Value) bool {
	if len(a) != len(b) {
		return false
	}
	if len(a) == 0 || &a[0] == &b[0] {
		return true
	}
	return bytes.Equal(a, b)
}

func isCtxErr(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

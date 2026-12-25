package store

import (
	"sync/atomic"
	"time"
)

// Costs is what a store was asked to do, which a machine under load doesn't
// change, and the longest a write kept the others waiting, which it does.
type Costs struct {
	Statements, Commits, Snapshots int64
	// Read are the bytes of entries' bodies that were read, and ReadHeld those
	// of them read while every other write waited.
	Read, ReadHeld int64
	Held           time.Duration
}

type costs struct {
	statements, commits, snapshots atomic.Int64
	read, readHeld                 atomic.Int64
	held                           atomic.Int64
}

// TakeCosts returns the costs since it was last called.
func (s *Store) TakeCosts() Costs {
	c := s.costs
	return Costs{
		Statements: c.statements.Swap(0), Commits: c.commits.Swap(0), Snapshots: c.snapshots.Swap(0),
		Read: c.read.Swap(0), ReadHeld: c.readHeld.Swap(0), Held: time.Duration(c.held.Swap(0)),
	}
}

// hold is called only by the write loop; a race with TakeCosts loses one hold.
func (c *costs) hold(took time.Duration) {
	if int64(took) > c.held.Load() {
		c.held.Store(int64(took))
	}
}

func (s *Store) readBodies(bytes int)    { s.costs.read.Add(int64(bytes)) }
func (s *Snapshot) readBodies(bytes int) { s.costs.read.Add(int64(bytes)) }
func (t *Tx) readBodies(bytes int) {
	t.costs.read.Add(int64(bytes))
	t.costs.readHeld.Add(int64(bytes))
}

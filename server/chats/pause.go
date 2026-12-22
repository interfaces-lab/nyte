package chats

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type sleep struct {
	mu sync.Mutex

	paused   bool
	resuming bool
	closed   bool
	letGo    map[id.Run]*working

	// draining says the server is stopping, so nothing resumes the paused
	// runs. drained says Drain has stopped waiting, and the runs still
	// holding their claim are kept to fail, or that DrainIf let go of every
	// run.
	draining bool
	drained  bool

	stopWatching context.CancelFunc
	watchers     sync.WaitGroup
}

// Pause lets go of the runs that are going, for the machine to sleep. Each
// run's claim ends once it has no tool call open, and no run is claimed until
// Resume queues them again. Pausing again before Resume does nothing.
func (c *Chats) Pause(ctx context.Context) error {
	c.sleep.mu.Lock()
	defer c.sleep.mu.Unlock()

	c.mu.Lock()
	if c.sleep.paused || c.sleep.closed {
		c.mu.Unlock()

		return nil
	}
	c.mu.Unlock()

	going := map[id.Run]id.Chat{}
	watching, stop := context.WithCancel(context.WithoutCancel(ctx))

	err := c.store.Write(ctx, func(*store.Tx) error {
		c.mu.Lock()
		defer c.mu.Unlock()

		c.sleep.paused = true
		c.sleep.resuming = false
		c.sleep.letGo = map[id.Run]*working{}

		for run, work := range c.working {
			going[run] = work.chat
		}

		return nil
	})
	if err != nil {
		stop()

		c.mu.Lock()
		if len(c.sleep.letGo) == 0 {
			c.sleep.paused = false
			c.sleep.letGo = nil
		}
		c.mu.Unlock()

		return err
	}

	c.sleep.stopWatching = stop

	var errs []error

	for run, chat := range going {
		done, err := c.letGo(ctx, run)
		if err != nil {
			errs = append(errs, err)
		}

		if !done {
			c.sleep.watchers.Go(func() { c.letGoAfterCalls(watching, run, chat) })
		}
	}

	return errors.Join(errs...)
}

// Resume queues again the runs Pause let go, once their tools are done, and
// lets runs be claimed again. It does nothing unless paused, and nothing
// after Drain. A run it fails to queue stays paused, and its error is
// returned.
func (c *Chats) Resume(ctx context.Context) error {
	c.sleep.mu.Lock()
	defer c.sleep.mu.Unlock()

	c.mu.Lock()
	if !c.sleep.paused || c.sleep.closed || c.sleep.draining {
		c.mu.Unlock()

		return nil
	}
	c.mu.Unlock()

	c.stopPauseWatchers()

	c.mu.Lock()
	c.sleep.resuming = true
	letGo := c.sleep.letGo
	c.mu.Unlock()

	var errs []error
	var remaining map[id.Run]*working

	for run, work := range letGo {
		work.tools.Wait()

		err := c.store.Write(ctx, func(tx *store.Tx) error {
			saved, found, err := store.GetRun(ctx, tx, run)
			if err != nil || !found || saved.Status != store.RunRunning {
				return err
			}

			return store.SetRunStatus(ctx, tx, saved, store.RunQueued, "", "")
		})
		if err != nil {
			errs = append(errs, err)
			if remaining == nil {
				remaining = map[id.Run]*working{}
			}
			remaining[run] = work

			continue
		}

		c.mu.Lock()
		if c.working[run] == work {
			delete(c.working, run)
			c.wakeWorking()
		}
		c.mu.Unlock()
	}

	c.mu.Lock()
	c.sleep.resuming = false
	if len(remaining) > 0 {
		c.sleep.letGo = remaining
	} else {
		c.sleep.paused = false
		c.sleep.letGo = nil
	}
	c.mu.Unlock()

	if len(remaining) == 0 {
		c.store.WakeQueue()
	}

	return errors.Join(errs...)
}

// Drain readies the runs for the server to stop. It pauses them as Pause does
// for sleep and keeps them paused, so no run is claimed from then on and
// Resume does nothing. It waits until every run that can let go has, or until
// within has passed. A run still holding its claim then, because a tool call
// is open or its engine runs its own tools, is marked to fail as interrupted
// when the next server starts, and is never claimed again. The server
// stopping cuts its tool off, and the model must not go on after a side
// effect it never saw end.
func (c *Chats) Drain(ctx context.Context, within time.Duration) error {
	c.mu.Lock()
	c.sleep.draining = true
	c.mu.Unlock()

	err := c.Pause(ctx)

	after := time.After
	if c.After != nil {
		after = c.After
	}
	passed := after(within)

	for waiting := true; waiting; {
		c.mu.Lock()
		changed := c.workingChanged
		holding := c.holding()
		c.mu.Unlock()

		left, readErr := pausable(ctx, c.store, holding)
		if readErr != nil || len(left) == 0 {
			err = errors.Join(err, readErr)

			break
		}

		select {
		case <-changed:
		case <-passed:
			waiting = false
		case <-ctx.Done():
			waiting = false
		}
	}

	return errors.Join(err, c.store.Write(ctx, func(tx *store.Tx) error {
		c.mu.Lock()
		c.sleep.drained = true
		holding := c.holding()
		c.mu.Unlock()

		left, err := pausable(ctx, tx, holding)
		for _, run := range left {
			err = errors.Join(err, store.SetRunExternal(ctx, tx, run))
		}

		return err
	}))
}

// DrainIf readies the runs for the server to stop as Drain does, without
// waiting, if safe allows it. Call it once Pause has paused the runs. It lets
// go of the runs claimed since that can let go, and gives safe every run
// going in the same write that drains them, so no run changes between what
// safe sees and the drain. An error from safe is returned with the runs still
// paused, for Resume to queue again.
func (c *Chats) DrainIf(ctx context.Context, safe func([]Going) error) error {
	var chats []id.Chat

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		c.mu.Lock()
		holding := c.holding()
		c.mu.Unlock()

		for _, run := range holding {
			_, chat, err := c.letGoIn(ctx, tx, run)
			if err != nil {
				return err
			}

			if chat != nil {
				chats = append(chats, *chat)
			}
		}

		going, err := readGoing(ctx, tx)
		if err != nil {
			return err
		}

		if err := safe(going); err != nil {
			return err
		}

		c.mu.Lock()
		c.sleep.draining, c.sleep.drained = true, true
		c.mu.Unlock()

		return nil
	})

	for _, chat := range chats {
		c.store.Wake(chat)
	}

	return err
}

// holding lists the runs whose claim is neither let go nor ending. The caller
// holds c.mu.
func (c *Chats) holding() []id.Run {
	var runs []id.Run

	for run, work := range c.working {
		if !work.ending {
			runs = append(runs, run)
		}
	}

	return runs
}

// pausable returns the runs in runs that can still let go: those running
// whose engine runs no tools of its own.
func pausable(ctx context.Context, from store.Reader, runs []id.Run) ([]id.Run, error) {
	var kept []id.Run

	for _, run := range runs {
		saved, found, err := store.GetRun(ctx, from, run)
		if err != nil {
			return nil, err
		}

		if found && saved.Status == store.RunRunning && !saved.External {
			kept = append(kept, run)
		}
	}

	return kept, nil
}

// Close stops what Pause left watching for open calls to end.
func (c *Chats) Close() {
	c.sleep.mu.Lock()
	defer c.sleep.mu.Unlock()

	c.mu.Lock()
	c.sleep.closed = true
	c.mu.Unlock()

	c.stopPauseWatchers()
}

func (c *Chats) stopPauseWatchers() {
	if c.sleep.stopWatching != nil {
		c.sleep.stopWatching()
		c.sleep.stopWatching = nil
	}

	c.sleep.watchers.Wait()
}

func (c *Chats) paused() bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.sleep.paused
}

func (c *Chats) keepOnDrop(ctx context.Context, run id.Run, work *working) (bool, error) {
	c.mu.Lock()
	if c.working[run] != work || c.sleep.letGo[run] == work {
		c.mu.Unlock()

		return true, nil
	}

	if !c.sleep.paused || c.sleep.resuming || c.sleep.closed {
		c.mu.Unlock()

		return false, nil
	}
	c.mu.Unlock()

	if _, err := c.letGo(context.WithoutCancel(ctx), run); err != nil {
		return false, err
	}

	c.mu.Lock()
	kept := c.working[run] != work || c.sleep.letGo[run] == work
	c.mu.Unlock()

	return kept, nil
}

func (c *Chats) letGoAfterCalls(ctx context.Context, run id.Run, chat id.Chat) {
	changed, forget := c.store.WatchChat(chat)
	defer forget()

	for {
		if done, err := c.letGo(ctx, run); done || err != nil {
			return
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return
		}
	}
}

func (c *Chats) letGo(ctx context.Context, run id.Run) (bool, error) {
	var chat *id.Chat

	done := false

	err := c.store.Write(ctx, func(tx *store.Tx) (err error) {
		done, chat, err = c.letGoIn(ctx, tx, run)

		return err
	})

	if chat != nil {
		c.store.Wake(*chat)
	}

	return done, err
}

// letGoIn lets go of run in tx if it has no tool call open. done says there
// is nothing left to wait for, and chat is the run's chat when this let go of
// it.
func (c *Chats) letGoIn(ctx context.Context, tx *store.Tx, run id.Run) (done bool, chat *id.Chat, err error) {
	saved, found, err := store.GetRun(ctx, tx, run)
	if err != nil || !found || saved.Status != store.RunRunning || saved.External {
		return true, nil, err
	}

	written, err := store.RunEntries[Message](ctx, tx, run)
	if _, open := calls(written); err != nil || len(open) > 0 {
		return false, nil, err
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	work := c.working[run]
	if work == nil || work.ending || !c.sleep.paused || c.sleep.resuming || c.sleep.closed || c.sleep.drained {
		return true, nil, nil
	}

	work.ending = true
	work.draft = draft{after: work.draft.after}
	work.endAs(saved)
	c.sleep.letGo[run] = work
	c.wakeWorking()

	return true, &work.chat, nil
}

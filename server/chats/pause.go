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

	draining bool

	stopWatching context.CancelFunc
	watchers     sync.WaitGroup
}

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

func (c *Chats) Drain(ctx context.Context, within time.Duration) error {
	c.mu.Lock()
	c.sleep.draining = true
	c.mu.Unlock()

	err := c.Pause(ctx)

	passed := c.after(within)

	for {
		c.mu.Lock()
		changed := c.workingChanged
		holding := c.holding()
		c.mu.Unlock()

		left, readErr := c.pausable(ctx, holding)
		if readErr != nil || len(left) == 0 {
			return errors.Join(err, readErr)
		}

		select {
		case <-changed:
		case <-passed:
			return err
		}
	}
}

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
		c.sleep.draining = true
		c.mu.Unlock()

		return nil
	})

	for _, chat := range chats {
		c.store.Wake(chat)
	}

	return err
}

func (c *Chats) holding() []id.Run {
	var runs []id.Run

	for run, work := range c.working {
		if !work.ending {
			runs = append(runs, run)
		}
	}

	return runs
}

func (c *Chats) pausable(ctx context.Context, runs []id.Run) ([]id.Run, error) {
	var kept []id.Run

	for _, run := range runs {
		saved, found, err := store.GetRun(ctx, c.store, run)
		if err != nil {
			return nil, err
		}

		if found && saved.Status == store.RunRunning && !saved.External {
			kept = append(kept, run)
		}
	}

	return kept, nil
}

func (c *Chats) Close() {
	c.sleep.mu.Lock()
	defer c.sleep.mu.Unlock()

	c.mu.Lock()
	c.sleep.closed = true
	c.mu.Unlock()

	c.stopPauseWatchers()
	c.settling.Wait()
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

func (c *Chats) letGoIn(ctx context.Context, tx *store.Tx, run id.Run) (done bool, chat *id.Chat, err error) {
	saved, found, err := store.GetRun(ctx, tx, run)
	if err != nil || !found || saved.Status != store.RunRunning || saved.External {
		return true, nil, err
	}

	// A call this write's batch saved isn't in work yet.
	written, err := store.RunEntries[Message](ctx, tx, run)
	if _, open := calls(written); err != nil || len(open) > 0 {
		return false, nil, err
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	work := c.working[run]
	if work == nil || work.ending || !c.sleep.paused || c.sleep.resuming || c.sleep.closed {
		return true, nil, nil
	}

	work.ending = true
	work.draft = draft{after: work.draft.after}
	work.endAs(saved)
	c.sleep.letGo[run] = work
	c.wakeWorking()

	return true, &work.chat, nil
}

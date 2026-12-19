package chats

import (
	"context"
	"errors"
	"sync"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type sleep struct {
	mu sync.Mutex

	paused   bool
	resuming bool
	closed   bool
	letGo    map[id.Run]*working

	stopWatching context.CancelFunc
	watchers     sync.WaitGroup
}

// Pause lets go of the runs that are going, for the machine to sleep: each
// run's claim ends once it has no tool call open. Resume queues them again.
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

// Resume queues again the runs Pause let go, once their tools are done.
func (c *Chats) Resume(ctx context.Context) error {
	c.sleep.mu.Lock()
	defer c.sleep.mu.Unlock()

	c.mu.Lock()
	if !c.sleep.paused || c.sleep.closed {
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

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		saved, found, err := store.GetRun(ctx, tx, run)
		if err != nil || !found || saved.Status != store.RunRunning || saved.External {
			done = true

			return err
		}

		written, err := store.RunEntries[Message](ctx, tx, run)
		if _, open := calls(written); err != nil || len(open) > 0 {
			return err
		}

		done = true

		c.mu.Lock()
		defer c.mu.Unlock()

		work := c.working[run]
		if work == nil || work.ending || !c.sleep.paused || c.sleep.resuming || c.sleep.closed {
			return nil
		}

		work.ending = true
		work.draft = draft{after: work.draft.after}
		work.endAs(saved)
		c.sleep.letGo[run] = work
		chat = &work.chat

		return nil
	})

	if chat != nil {
		c.store.Wake(*chat)
	}

	return done, err
}

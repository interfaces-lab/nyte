package models

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const keepUnfollowed = 10 * time.Minute

// SignIns holds sign-ins by the ID their caller made, so one outlives the
// call that started it. A call with the same ID follows it again from the
// first step. One nobody follows is cancelled after ten minutes. Its methods
// are safe for concurrent use.
type SignIns struct {
	start string

	mu   sync.Mutex
	byID map[string]*signIn
}

// NewSignIns returns an empty SignIns for sign-ins that the API method named
// start begins. Its errors name start.
func NewSignIns(start string) *SignIns {
	return &SignIns{start: start, byID: map[string]*signIn{}}
}

// signIn is one sign-in: the steps it has sent, whether it has ended, and how
// many calls follow it.
type signIn struct {
	steps     []Step
	ended     bool
	changed   chan struct{}
	followers int
	forget    *time.Timer
	stop      context.CancelFunc
}

// wake tells the followers that a step came. The caller holds the SignIns'
// mutex.
func (s *signIn) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
}

// Follow sends every step of the sign-in id to emit, starting it with run
// when none is held under id, and returns once it has ended or ctx is done.
// run sends steps with step and returns why the sign-in failed, or nil once
// signed in. The sign-in goes on after ctx ends.
func (s *SignIns) Follow(ctx context.Context, id string, run func(ctx context.Context, step func(Step)) error, emit func(Step) error) error {
	s.mu.Lock()
	followed := s.byID[id]
	if followed == nil {
		going, stop := context.WithCancel(context.Background())
		followed = &signIn{changed: make(chan struct{}), stop: stop}
		s.byID[id] = followed
		go s.run(going, followed, run)
	}
	followed.followers++
	if followed.forget != nil {
		followed.forget.Stop()
	}
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		followed.followers--
		if followed.followers > 0 {
			return
		}
		// A sign-in nobody follows is kept a while for its caller to
		// come back to, then cancelled.
		if followed.forget != nil {
			followed.forget.Stop()
		}
		followed.forget = time.AfterFunc(keepUnfollowed, func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.byID[id] != followed || followed.followers > 0 {
				return
			}
			delete(s.byID, id)
			followed.stop()
		})
	}()

	for sent := 0; ; {
		s.mu.Lock()
		steps, ended, changed := followed.steps[sent:], followed.ended, followed.changed
		s.mu.Unlock()

		for _, step := range steps {
			if err := emit(step); err != nil {
				return err
			}
		}
		sent += len(steps)
		if ended {
			return nil
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// run runs the sign-in going and records each step it sends, then the step
// done or failed that ends it.
func (s *SignIns) run(ctx context.Context, going *signIn, run func(context.Context, func(Step)) error) {
	defer going.stop()

	err := run(ctx, func(step Step) {
		s.mu.Lock()
		defer s.mu.Unlock()
		going.steps = append(going.steps, step)
		going.wake()
	})

	last := Step{Type: StepDone}
	switch {
	case err == nil:
	case ctx.Err() != nil:
		last = Step{Type: StepFailed, Message: "The sign-in was cancelled."}
	default:
		last = Step{Type: StepFailed, Message: err.Error()}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	going.ended = true
	going.steps = append(going.steps, last)
	going.wake()
}

// Going fails with a conflict unless the sign-in id is going.
func (s *SignIns) Going(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.require(id)
	return err
}

// Cancel ends the sign-in id. Its followers get the step failed.
func (s *SignIns) Cancel(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	going, err := s.require(id)
	if err != nil {
		return err
	}
	going.stop()
	return nil
}

// require returns the sign-in id while it is going, or a conflict *api.Error.
// The caller holds s.mu.
func (s *SignIns) require(id string) (*signIn, error) {
	found := s.byID[id]
	if found == nil || found.ended {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("no sign-in %s is going; start one with %s", id, s.start)}
	}
	return found, nil
}

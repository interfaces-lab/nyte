package nytetest

import (
	"context"
	"encoding/json/jsontext"
	"sync"
	"testing"
	"time"
)

type Stream struct {
	t      testing.TB
	method string
	cancel context.CancelFunc

	mu      sync.Mutex
	events  []jsontext.Value
	arrived chan struct{}

	done   chan struct{}
	answer *Result
}

func (s *Stream) Next() *JSON {
	s.t.Helper()

	timeout := time.NewTimer(Patience)
	defer timeout.Stop()

	for {
		if event, ok := s.take(); ok {
			return s.decode(event)
		}

		select {
		case <-s.arrived:
		case <-s.done:
			if event, ok := s.take(); ok {
				return s.decode(event)
			}

			s.t.Fatalf("%s answered before its next event: %s %v", s.method, s.answer.raw, s.answer.refused)

			return nil
		case <-timeout.C:
			s.t.Fatalf("%s sent no event within %s", s.method, Patience)

			return nil
		}
	}
}

func (s *Stream) Until(want func(*JSON) bool) *JSON {
	s.t.Helper()

	timeout := time.NewTimer(Patience)
	defer timeout.Stop()

	for {
		if event := s.Next(); want(event) {
			return event
		}

		select {
		case <-timeout.C:
			s.t.Fatalf("%s sent no event that passed within %s", s.method, Patience)
		default:
		}
	}
}

func (s *Stream) AssertNoMore() {
	s.t.Helper()
	s.cancel()
	s.End()

	s.mu.Lock()
	left := s.events
	s.events = nil
	s.mu.Unlock()

	for _, event := range left {
		s.t.Errorf("%s sent an event the test didn't expect: %s", s.method, event)
	}
}

func (s *Stream) Cancel() { s.cancel() }

func (s *Stream) Answered() bool {
	select {
	case <-s.done:
		return true
	default:
		return false
	}
}

func (s *Stream) End() *Result {
	s.t.Helper()

	select {
	case <-s.done:
	case <-time.After(Patience):
		s.t.Fatalf("%s didn't answer within %s", s.method, Patience)
	}

	return s.answer
}

func (s *Stream) take() (jsontext.Value, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.events) == 0 {
		return nil, false
	}

	event := s.events[0]
	s.events = s.events[1:]

	return event, true
}

func (s *Stream) decode(event jsontext.Value) *JSON {
	s.t.Helper()

	return NewJSON(s.t, s.method+"'s event", event)
}

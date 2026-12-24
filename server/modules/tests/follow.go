package tests

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

type Named struct {
	Suite string `json:"suite,omitzero"`
	Name  string `json:"name"`
}

// Progress is what a run says while it goes: that a command started, or
// which tests began and ended since the last event.
type Progress struct {
	api.Object
	Runner string   `json:"runner" jsonschema:"the name of the row that runs"`
	Folder string   `json:"folder" jsonschema:"the package it runs in, relative to folder"`
	Each   bool     `json:"each,omitzero" jsonschema:"the runner says how each test goes while it runs; without it, the command's first event is its only one"`
	Began  []Named  `json:"began,omitzero" jsonschema:"the tests that began, in order, those that group others among them"`
	Ended  []Listed `json:"ended,omitzero" jsonschema:"the tests that ended, in order, and how"`
}

// telling carries what a run says to the one who follows it. A run never
// waits for them: what it says while an event is being sent goes in the next.
type telling struct {
	mu     sync.Mutex
	events []Progress
	more   chan struct{}
}

// began says that a command started, and answers with what its reader tells
// of its tests.
func (t *telling) began(run Run, row *Runner, inFolder func(string) string) func(suite, name string, outcome Outcome) {
	start := Progress{Runner: run.Runner, Folder: run.Folder, Each: row.Report == "" && slices.Contains(tells, row.Reader)}
	t.add(start)
	return func(suite, name string, outcome Outcome) {
		step := start
		if suite = inFolder(suite); outcome == "" {
			step.Began = []Named{{Suite: suite, Name: name}}
		} else {
			step.Ended = []Listed{{Suite: suite, Name: name, Outcome: outcome}}
		}
		t.add(step)
	}
}

func (t *telling) add(p Progress) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if last := len(t.events) - 1; last >= 0 && t.events[last].Folder == p.Folder && t.events[last].Runner == p.Runner {
		t.events[last].Began = append(t.events[last].Began, p.Began...)
		t.events[last].Ended = append(t.events[last].Ended, p.Ended...)
	} else {
		t.events = append(t.events, p)
	}
	select {
	case t.more <- struct{}{}:
	default:
	}
}

func (t *telling) take() []Progress {
	t.mu.Lock()
	defer t.mu.Unlock()
	events := t.events
	t.events = nil
	return events
}

func (t *Tests) follow(ctx context.Context, _ api.Owner, p runParams, emit func(Progress) error) (runResult, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	told := &telling{more: make(chan struct{}, 1)}
	over, sent := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(sent)
		for ended := false; !ended; {
			select {
			case <-told.more:
			case <-over:
				ended = true
			}
			for _, event := range told.take() {
				if err := emit(event); err != nil {
					cancel(err)
					return
				}
			}
		}
	}()
	began := time.Now()
	result, err := t.answer(ctx, p, told)
	close(over)
	<-sent
	if err != nil {
		return runResult{}, err
	}
	result.Versions = t.versions(string(p.Folder), p, result, began)
	return result, nil
}

// versions names the text on disk of each file an answer has something about.
// One written since the run began is left out, since nothing says which text
// of it ran.
func (t *Tests) versions(folder string, p runParams, result runResult, began time.Time) map[string]string {
	named := map[string]string{}
	add := func(file string) {
		if _, seen := named[file]; seen || !filepath.IsLocal(file) {
			return
		}
		info, err := os.Stat(filepath.Join(folder, file))
		if err != nil || !info.Mode().IsRegular() || info.ModTime().After(began) {
			return
		}
		if disk, err := t.files.Disk(folder, file); err == nil {
			named[file] = disk
		}
	}
	for _, file := range p.Paths {
		add(filepath.ToSlash(filepath.Clean(file)))
	}
	for _, f := range result.Failures {
		add(f.Path)
	}
	for _, c := range result.Coverage {
		add(c.Path)
	}
	return named
}

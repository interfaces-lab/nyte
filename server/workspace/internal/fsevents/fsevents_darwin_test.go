package fsevents_test

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

const deadline = 10 * time.Second

type seen struct {
	mu      sync.Mutex
	paths   map[string]bool
	rescans []string
	changed chan struct{}
}

func newSeen() *seen {
	return &seen{paths: map[string]bool{}, changed: make(chan struct{}, 1)}
}

func (s *seen) handle(events []fsevents.Event) {
	s.mu.Lock()
	for _, event := range events {
		if event.Rescan {
			s.rescans = append(s.rescans, event.Path)
		}
		s.paths[event.Path] = true
	}
	s.mu.Unlock()
	select {
	case s.changed <- struct{}{}:
	default:
	}
}

func (s *seen) has(path string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.paths[path] {
		return true
	}
	for _, folder := range s.rescans {
		if path == folder || strings.HasPrefix(path, folder+"/") {
			return true
		}
	}
	return false
}

func (s *seen) wait(t *testing.T, paths ...string) {
	t.Helper()
	timeout := time.After(deadline)
	for _, path := range paths {
		for !s.has(path) {
			select {
			case <-s.changed:
			case <-timeout:
				t.Fatalf("%s didn't arrive within %v", path, deadline)
			}
		}
	}
}

func watch(t *testing.T, opts fsevents.Options, handle func([]fsevents.Event)) *fsevents.Stream {
	t.Helper()
	stream, err := fsevents.Watch(opts, handle)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(stream.Close)
	return stream
}

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestAKilledProcessLeavesNoFolderToTheNext(t *testing.T) {
	t.Parallel()
	const watched = "NYTE_TEST_WATCHED"
	if dir := os.Getenv(watched); dir != "" {
		watch(t, fsevents.Options{Paths: []string{dir}}, func([]fsevents.Event) {})
		fmt.Println("watching")
		select {}
	}

	dir, temporary := t.TempDir(), t.TempDir()
	start := func() *exec.Cmd {
		child := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^"+t.Name()+"$")
		child.Env = append(os.Environ(), watched+"="+dir, "TMPDIR="+temporary)
		out, err := child.StdoutPipe()
		if err != nil {
			t.Fatal(err)
		}
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = child.Process.Kill(), child.Wait() })
		if line, err := bufio.NewReader(out).ReadString('\n'); line != "watching\n" {
			t.Fatalf("the child said %q: %v", line, err)
		}
		return child
	}
	folders := func() []string {
		found, err := filepath.Glob(filepath.Join(temporary, "nyte-fsevents-*"))
		if err != nil {
			t.Fatal(err)
		}
		return found
	}

	living := start()
	killed := start()
	if err := killed.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = killed.Wait()
	if found := folders(); len(found) != 2 {
		t.Fatalf("before the next process, the folders are %v, want 2", found)
	}

	next := start()
	found := folders()
	if len(found) != 2 {
		t.Fatalf("the folders are %v, want those of the 2 living processes", found)
	}
	for _, child := range []*exec.Cmd{living, next} {
		if !slices.ContainsFunc(found, func(path string) bool {
			return strings.HasPrefix(filepath.Base(path), fmt.Sprintf("nyte-fsevents-%d-", child.Process.Pid))
		}) {
			t.Fatalf("the folders are %v, want one of process %d", found, child.Process.Pid)
		}
	}
}

func TestBurstArrivesByFlush(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	got := newSeen()
	stream := watch(t, fsevents.Options{Paths: []string{dir}}, got.handle)
	paths := make([]string, 1000)
	for i := range paths {
		paths[i] = filepath.Join(dir, fmt.Sprintf("file-%d", i))
		write(t, paths[i], "x")
	}
	stream.Flush()
	for _, path := range paths {
		if !got.has(path) {
			t.Fatalf("after Flush, %s hasn't arrived, nor a rescan covering it", path)
		}
	}
}

func TestExcludedFolderIsQuiet(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	excluded := filepath.Join(dir, "excluded")
	if err := os.Mkdir(excluded, 0o700); err != nil {
		t.Fatal(err)
	}
	got := newSeen()
	stream := watch(t, fsevents.Options{Paths: []string{dir}, Exclude: []string{excluded}}, got.handle)
	for i := range 20 {
		write(t, filepath.Join(excluded, fmt.Sprintf("file-%d", i)), "x")
	}
	kept := filepath.Join(dir, "kept")
	write(t, kept, "x")
	stream.Flush()
	if !got.has(kept) {
		t.Fatalf("after Flush, %s hasn't arrived", kept)
	}
	got.mu.Lock()
	defer got.mu.Unlock()
	for path := range got.paths {
		if strings.HasPrefix(path, excluded+"/") {
			t.Fatalf("an event under the excluded folder: %s", path)
		}
	}
}

func TestFlushWaitsForTheHandler(t *testing.T) { //nolint:paralleltest // Beside the other tests, Flush returned before a write was handled once in 10 runs.
	dir := t.TempDir()
	got := newSeen()
	stream := watch(t, fsevents.Options{Paths: []string{dir}}, func(events []fsevents.Event) {
		time.Sleep(5 * time.Millisecond)
		got.handle(events)
	})
	for i := range 20 {
		path := filepath.Join(dir, fmt.Sprintf("file-%d", i))
		write(t, path, "x")
		stream.Flush()
		if !got.has(path) {
			t.Fatalf("Flush returned before %s was handled", path)
		}
	}
}

func TestCloseDuringBurst(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	got := newSeen()
	var (
		mu     sync.Mutex
		closed bool
		late   int
	)
	stream := watch(t, fsevents.Options{Paths: []string{dir}}, func(events []fsevents.Event) {
		mu.Lock()
		if closed {
			late++
		}
		mu.Unlock()
		got.handle(events)
	})
	stop := make(chan struct{})
	var writers sync.WaitGroup
	for w := range 4 {
		writers.Go(func() {
			for i := 0; ; i++ {
				select {
				case <-stop:
					return
				default:
				}
				_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("w%d-%d", w, i)), nil, 0o600)
			}
		})
	}
	writers.Go(func() {
		for {
			select {
			case <-stop:
				return
			default:
			}
			stream.Flush()
		}
	})
	got.wait(t, filepath.Join(dir, "w0-100"))
	stream.Close()
	mu.Lock()
	closed = true
	mu.Unlock()
	stream.Flush()
	close(stop)
	writers.Wait()
	mu.Lock()
	defer mu.Unlock()
	if late > 0 {
		t.Fatalf("the handler ran %d times after Close returned", late)
	}
}

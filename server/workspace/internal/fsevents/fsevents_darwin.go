package fsevents

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

// Flags for FSEventStreamCreate.
const (
	createNoDefer    = 0x02
	createWatchRoot  = 0x04
	createFileEvents = 0x10
)

// Flags the system sets on an event.
const (
	eventMustScanSubDirs = 0x01
	eventUserDropped     = 0x02
	eventKernelDropped   = 0x04
	eventRootChanged     = 0x20
	eventMount           = 0x40
	eventUnmount         = 0x80
)

const (
	sinceNow     = math.MaxUint64 // kFSEventStreamEventIdSinceNow
	utf8Encoding = 0x08000100     // kCFStringEncodingUTF8
	maxExclude   = 8

	// maxQueued is how many changes may wait for the handler. Past it the
	// stream trades them for one Rescan of each root, so a slow handler costs
	// a rescan instead of memory.
	maxQueued = 1 << 16
)

var (
	cfStringCreateWithCString      func(allocator uintptr, s string, encoding uint32) uintptr
	cfArrayCreate                  func(allocator uintptr, values *uintptr, count int, callbacks uintptr) uintptr
	cfRelease                      func(ref uintptr)
	fsEventStreamCreate            func(allocator, callback uintptr, context *streamContext, paths uintptr, since uint64, latency float64, flags uint32) uintptr
	fsEventStreamSetExclusionPaths func(stream, paths uintptr) bool
	fsEventStreamSetDispatchQueue  func(stream, queue uintptr)
	fsEventStreamStart             func(stream uintptr) bool
	fsEventStreamFlushSync         func(stream uintptr)
	fsEventStreamStop              func(stream uintptr)
	fsEventStreamInvalidate        func(stream uintptr)
	fsEventStreamRelease           func(stream uintptr)
	dispatchQueueCreate            func(label string, attributes uintptr) uintptr
	dispatchSyncF                  func(queue, context, work uintptr)
	dispatchRelease                func(object uintptr)

	typeArrayCallBacks uintptr // &kCFTypeArrayCallBacks
	free               uintptr
	callback           uintptr
)

// load binds the system's functions once. The callback is made here too:
// purego has a fixed number of them per process, so every stream shares one
// and the context's info routes each call to its stream.
var load = sync.OnceValue(func() error {
	foundation, err := purego.Dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	services, err := purego.Dlopen("/System/Library/Frameworks/CoreServices.framework/CoreServices", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	typeArrayCallBacks, err = purego.Dlsym(foundation, "kCFTypeArrayCallBacks")
	if err != nil {
		return err
	}

	free, err = purego.Dlsym(system, "free")
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&cfStringCreateWithCString, foundation, "CFStringCreateWithCString")
	purego.RegisterLibFunc(&cfArrayCreate, foundation, "CFArrayCreate")
	purego.RegisterLibFunc(&cfRelease, foundation, "CFRelease")
	purego.RegisterLibFunc(&fsEventStreamCreate, services, "FSEventStreamCreate")
	purego.RegisterLibFunc(&fsEventStreamSetExclusionPaths, services, "FSEventStreamSetExclusionPaths")
	purego.RegisterLibFunc(&fsEventStreamSetDispatchQueue, services, "FSEventStreamSetDispatchQueue")
	purego.RegisterLibFunc(&fsEventStreamStart, services, "FSEventStreamStart")
	purego.RegisterLibFunc(&fsEventStreamFlushSync, services, "FSEventStreamFlushSync")
	purego.RegisterLibFunc(&fsEventStreamStop, services, "FSEventStreamStop")
	purego.RegisterLibFunc(&fsEventStreamInvalidate, services, "FSEventStreamInvalidate")
	purego.RegisterLibFunc(&fsEventStreamRelease, services, "FSEventStreamRelease")
	purego.RegisterLibFunc(&dispatchQueueCreate, system, "dispatch_queue_create")
	purego.RegisterLibFunc(&dispatchSyncF, system, "dispatch_sync_f")
	purego.RegisterLibFunc(&dispatchRelease, system, "dispatch_release")
	callback = purego.NewCallback(receive)

	return nil
})

// streamContext is FSEventStreamContext: version 0, and no retain, release or
// description callbacks.
type streamContext struct {
	_    int
	info uintptr
	_    [3]uintptr
}

var (
	lastID    atomic.Uintptr
	streamsMu sync.Mutex
	streams   = map[uintptr]*Stream{}
)

// change is one path as the system reported it.
type change struct {
	path  string
	flags uint32
}

type root struct {
	path     string // as the caller gave it, made absolute
	resolved string // with symbolic links resolved, as the system reports it
}

// Stream is a running watch. It must be closed.
//
// Flush can't rely on FSEventStreamFlushSync alone: fseventsd learns of a
// write up to tens of milliseconds after it, and flushes only what it knows.
// So the stream also watches a private folder, and Flush writes a cookie
// there. The system reports events in order, so once the cookie's event is
// handled, so is every write made before it.
type Stream struct {
	roots   []root
	cookies string // the private folder, as the system reports it
	handle  func([]Event)
	id      uintptr
	wake    chan struct{}
	quit    chan struct{}
	done    chan struct{}
	issued  atomic.Uint64 // the last cookie Flush wrote

	// system guards ref and queue, which Flush uses and Close releases.
	system sync.Mutex
	ref    uintptr
	queue  uintptr

	mu      sync.Mutex
	moved   sync.Cond // reached grew or the handler ended
	batches [][]change
	size    int    // changes in batches
	reached uint64 // the last cookie handled
	ended   bool
}

// Watch starts a stream and calls handle with each batch, in order, from one
// goroutine, until the stream is closed. handle must not block for long, and
// must not call Flush or Close, which wait for it.
func Watch(opts Options, handle func([]Event)) (*Stream, error) {
	if len(opts.Paths) == 0 {
		return nil, errors.New("fsevents: no folder to watch")
	}

	if len(opts.Exclude) > maxExclude {
		return nil, fmt.Errorf("fsevents: %d folders to exclude, but FSEvents takes at most %d", len(opts.Exclude), maxExclude)
	}

	if err := load(); err != nil {
		return nil, fmt.Errorf("fsevents: %w", err)
	}

	s := &Stream{
		handle: handle,
		id:     lastID.Add(1),
		wake:   make(chan struct{}, 1),
		quit:   make(chan struct{}),
		done:   make(chan struct{}),
	}
	s.moved.L = &s.mu

	for _, path := range opts.Paths {
		abs, err := filepath.Abs(path)
		if err != nil {
			return nil, err
		}

		resolved, err := filepath.EvalSymlinks(abs)
		if err != nil {
			return nil, err
		}

		s.roots = append(s.roots, root{path: abs, resolved: resolved})
	}

	excluded := make([]string, len(opts.Exclude))

	for i, path := range opts.Exclude {
		abs, err := filepath.Abs(path)
		if err != nil {
			return nil, err
		}

		excluded[i] = s.resolve(abs)
	}

	cookies, err := os.MkdirTemp("", "nyte-fsevents-")
	if err != nil {
		return nil, err
	}

	if err := s.start(cookies, excluded, opts.Latency); err != nil {
		_ = os.RemoveAll(cookies)
		return nil, err
	}

	go s.run()

	return s, nil
}

func (s *Stream) start(cookies string, excluded []string, latency time.Duration) error {
	var err error

	s.cookies, err = filepath.EvalSymlinks(cookies)
	if err != nil {
		return err
	}

	watched := []string{s.cookies}

	for _, r := range s.roots {
		watched = append(watched, r.resolved)
	}

	paths, err := cfArray(watched)
	if err != nil {
		return err
	}

	context := streamContext{info: s.id}
	s.ref = fsEventStreamCreate(0, callback, &context, paths, sinceNow, latency.Seconds(), createNoDefer|createWatchRoot|createFileEvents)
	cfRelease(paths)

	if s.ref == 0 {
		return errors.New("fsevents: the system refused the stream")
	}

	if len(excluded) > 0 {
		paths, err = cfArray(excluded)
		if err != nil {
			fsEventStreamRelease(s.ref)
			return err
		}

		set := fsEventStreamSetExclusionPaths(s.ref, paths)
		cfRelease(paths)

		if !set {
			fsEventStreamRelease(s.ref)
			return errors.New("fsevents: the system refused the folders to exclude")
		}
	}

	s.queue = dispatchQueueCreate("sh.nyte.fsevents", 0)
	fsEventStreamSetDispatchQueue(s.ref, s.queue)

	streamsMu.Lock()
	streams[s.id] = s
	streamsMu.Unlock()

	if !fsEventStreamStart(s.ref) {
		s.release()
		return errors.New("fsevents: the stream didn't start")
	}

	return nil
}

// Flush returns once every change made before it has been handled, so a
// caller that just wrote files can be sure the watcher has seen them. It waits
// for its cookie, which can take up to Options.Latency.
func (s *Stream) Flush() {
	cookie := s.issued.Add(1)
	path := filepath.Join(s.cookies, strconv.FormatUint(cookie, 10))

	// The folder is gone only after Close, or if someone removed it. Either
	// way no cookie can arrive to wait for.
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		return
	}

	_ = os.Remove(path)

	s.system.Lock()

	if s.ref != 0 {
		fsEventStreamFlushSync(s.ref)
	}

	s.system.Unlock()

	s.mu.Lock()
	defer s.mu.Unlock()

	for s.reached < cookie && !s.ended {
		s.moved.Wait()
	}
}

// Close stops the stream, waits for the handler to return and removes the
// private folder. Events still queued are dropped.
func (s *Stream) Close() {
	s.system.Lock()
	defer s.system.Unlock()

	if s.ref == 0 {
		return
	}

	fsEventStreamStop(s.ref)
	s.release()
	close(s.quit)
	<-s.done
	_ = os.RemoveAll(s.cookies)
}

// release gives the stream and its queue back to the system, and forgets the
// stream once no callback for it can run.
func (s *Stream) release() {
	fsEventStreamInvalidate(s.ref)
	// free(NULL) does nothing, so it serves as an empty work item that
	// returns once the callbacks queued before it have run.
	dispatchSyncF(s.queue, 0, free)
	fsEventStreamRelease(s.ref)
	dispatchRelease(s.queue)
	s.ref, s.queue = 0, 0

	streamsMu.Lock()
	delete(streams, s.id)
	streamsMu.Unlock()
}

// receive is the system's callback, on the stream's dispatch queue. It only
// copies what it is given: the system drops events while a callback is slow.
func receive(_, info, count uintptr, paths **byte, flags *uint32, _ uintptr) {
	streamsMu.Lock()
	s := streams[info]
	streamsMu.Unlock()

	changes := make([]change, count)
	// The system hands over C arrays of count items; unsafe.Slice is the one
	// way to read them, and nothing keeps them past this call.
	eventFlags := unsafe.Slice(flags, count) //nolint:gosec // G103: reads the system's array of count flags.

	for i, path := range unsafe.Slice(paths, count) { //nolint:gosec // G103: reads the system's array of count C strings.
		changes[i] = change{path: unix.BytePtrToString(path), flags: eventFlags[i]}
	}

	s.mu.Lock()

	if s.size+len(changes) > maxQueued {
		s.batches = [][]change{{{flags: eventUserDropped}}}
		s.size = maxQueued
	} else {
		s.batches = append(s.batches, changes)
		s.size += len(changes)
	}

	s.mu.Unlock()

	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *Stream) run() {
	defer close(s.done)

	defer func() {
		s.mu.Lock()
		s.ended = true
		s.moved.Broadcast()
		s.mu.Unlock()
	}()

	for {
		select {
		case <-s.quit:
			return
		case <-s.wake:
		}

		s.mu.Lock()
		batches := s.batches
		s.batches, s.size = nil, 0
		s.mu.Unlock()

		for _, batch := range batches {
			select {
			case <-s.quit:
				return
			default:
			}

			events, reached := s.events(batch)
			if len(events) > 0 {
				s.handle(events)
			}

			s.mu.Lock()
			s.reached = max(s.reached, reached)
			s.moved.Broadcast()
			s.mu.Unlock()
		}
	}
}

// events turns a batch into what the caller sees, and finds the last cookie
// the batch proves handled. A rescan proves every cookie written before the
// handler reads the folders again.
func (s *Stream) events(batch []change) (events []Event, reached uint64) {
	issued := s.issued.Load()
	events = make([]Event, 0, len(batch))

	for _, c := range batch {
		if c.flags&(eventUserDropped|eventKernelDropped) != 0 || c.path == "" {
			for _, r := range s.roots {
				events = append(events, Event{Path: r.path, Rescan: true})
			}

			reached = issued

			continue
		}

		rescan := c.flags&(eventMustScanSubDirs|eventRootChanged|eventMount|eventUnmount) != 0

		if name, ok := rebase(c.path, s.cookies, ""); ok {
			cookie, _ := strconv.ParseUint(strings.TrimPrefix(name, "/"), 10, 64)
			reached = max(reached, cookie)

			if rescan {
				reached = issued
			}

			continue
		}

		events = append(events, Event{Path: s.local(c.path), Rescan: rescan})
	}

	return events, reached
}

// local turns a path the system reported into one under the root the caller
// gave.
func (s *Stream) local(path string) string {
	if len(path) > 1 {
		path = strings.TrimSuffix(path, "/")
	}

	for _, r := range s.roots {
		if moved, ok := rebase(path, r.resolved, r.path); ok {
			return moved
		}
	}

	return path
}

// resolve turns a path under a root the caller gave into one the system
// knows, without needing the path to exist.
func (s *Stream) resolve(path string) string {
	for _, r := range s.roots {
		if moved, ok := rebase(path, r.path, r.resolved); ok {
			return moved
		}
	}

	return path
}

// rebase moves path from under one folder to under another.
func rebase(path, from, to string) (string, bool) {
	rest, ok := strings.CutPrefix(path, from)
	if !ok || rest != "" && rest[0] != '/' {
		return "", false
	}

	return to + rest, true
}

// cfArray makes a CFArray of CFStrings, for the caller to release.
func cfArray(paths []string) (uintptr, error) {
	refs := make([]uintptr, 0, len(paths))

	defer func() {
		for _, ref := range refs {
			cfRelease(ref)
		}
	}()

	for _, path := range paths {
		ref := cfStringCreateWithCString(0, path, utf8Encoding)
		if ref == 0 {
			return 0, fmt.Errorf("fsevents: %q is not UTF-8", path)
		}

		refs = append(refs, ref)
	}

	return cfArrayCreate(0, &refs[0], len(refs), typeArrayCallBacks), nil
}

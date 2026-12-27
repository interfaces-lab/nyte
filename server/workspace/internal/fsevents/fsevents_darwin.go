package fsevents

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"unsafe"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

const (
	createNoDefer        = 0x02
	createWatchRoot      = 0x04
	createFileEvents     = 0x10
	eventMustScanSubDirs = 0x01
	eventUserDropped     = 0x02
	eventKernelDropped   = 0x04
	eventRootChanged     = 0x20
	eventMount           = 0x40
	eventUnmount         = 0x80
	itemCreated          = 0x100
	itemRenamed          = 0x800
	sinceNow             = ^uint64(0)
	utf8Encoding         = 0x08000100
	maxQueued            = 1 << 16
	latency              = 0.002
	cookiesPrefix        = "nyte-fsevents-"
)

var (
	cfStringCreate                                                                       func(uintptr, string, uint32) uintptr
	cfArrayCreate                                                                        func(uintptr, *uintptr, int, uintptr) uintptr
	streamCreate                                                                         func(allocator, cb uintptr, ctx *streamContext, paths uintptr, since uint64, latency float64, flags uint32) uintptr
	streamExclude                                                                        func(stream, paths uintptr) bool
	streamSetQueue                                                                       func(stream, queue uintptr)
	streamStart                                                                          func(stream uintptr) bool
	dispatchQueueCreate                                                                  func(label string, attr uintptr) uintptr
	dispatchSyncF                                                                        func(queue, ctx, work uintptr)
	cfRelease, dispatchRelease, streamFlush, streamStop, streamInvalidate, streamRelease func(uintptr)

	typeArrayCallBacks, free, callback uintptr
	lastID                             atomic.Uintptr
	streams                            sync.Map
)

var load = sync.OnceValue(func() error {
	if _, err := purego.Dlopen("/System/Library/Frameworks/CoreServices.framework/CoreServices", purego.RTLD_NOW|purego.RTLD_GLOBAL); err != nil {
		return err
	}
	var err1, err2 error
	typeArrayCallBacks, err1 = purego.Dlsym(purego.RTLD_DEFAULT, "kCFTypeArrayCallBacks")
	free, err2 = purego.Dlsym(purego.RTLD_DEFAULT, "free")
	if err := errors.Join(err1, err2); err != nil {
		return err
	}
	purego.RegisterLibFunc(&cfStringCreate, purego.RTLD_DEFAULT, "CFStringCreateWithCString")
	purego.RegisterLibFunc(&cfArrayCreate, purego.RTLD_DEFAULT, "CFArrayCreate")
	purego.RegisterLibFunc(&cfRelease, purego.RTLD_DEFAULT, "CFRelease")
	purego.RegisterLibFunc(&streamCreate, purego.RTLD_DEFAULT, "FSEventStreamCreate")
	purego.RegisterLibFunc(&streamExclude, purego.RTLD_DEFAULT, "FSEventStreamSetExclusionPaths")
	purego.RegisterLibFunc(&streamSetQueue, purego.RTLD_DEFAULT, "FSEventStreamSetDispatchQueue")
	purego.RegisterLibFunc(&streamStart, purego.RTLD_DEFAULT, "FSEventStreamStart")
	purego.RegisterLibFunc(&streamFlush, purego.RTLD_DEFAULT, "FSEventStreamFlushSync")
	purego.RegisterLibFunc(&streamStop, purego.RTLD_DEFAULT, "FSEventStreamStop")
	purego.RegisterLibFunc(&streamInvalidate, purego.RTLD_DEFAULT, "FSEventStreamInvalidate")
	purego.RegisterLibFunc(&streamRelease, purego.RTLD_DEFAULT, "FSEventStreamRelease")
	purego.RegisterLibFunc(&dispatchQueueCreate, purego.RTLD_DEFAULT, "dispatch_queue_create")
	purego.RegisterLibFunc(&dispatchSyncF, purego.RTLD_DEFAULT, "dispatch_sync_f")
	purego.RegisterLibFunc(&dispatchRelease, purego.RTLD_DEFAULT, "dispatch_release")
	callback = purego.NewCallback(receive)
	sweep()
	return nil
})

// sweep removes the cookie folders of processes that were killed before they
// closed their streams.
func sweep() {
	left, _ := filepath.Glob(filepath.Join(os.TempDir(), cookiesPrefix+"*-*"))
	for _, dir := range left {
		owner, _, _ := strings.Cut(strings.TrimPrefix(filepath.Base(dir), cookiesPrefix), "-")
		if pid, err := strconv.Atoi(owner); err == nil && pid > 0 && errors.Is(unix.Kill(pid, 0), unix.ESRCH) {
			_ = os.RemoveAll(dir)
		}
	}
}

type streamContext struct {
	_    int
	info uintptr
	_    [3]uintptr
}

type root struct {
	path, resolved string
}

type Stream struct {
	roots   []root
	cookies string
	handle  func([]Event)
	id      uintptr
	issued  atomic.Uint64

	system     sync.Mutex
	ref, queue uintptr

	mu                      sync.Mutex
	cond                    sync.Cond
	pending                 []Event
	pendingReached, reached uint64
	dropped, closing, ended bool
}

func Watch(opts Options, handle func([]Event)) (*Stream, error) {
	if err := load(); err != nil {
		return nil, fmt.Errorf("fsevents: %w", err)
	}

	s := &Stream{roots: make([]root, len(opts.Paths)), handle: handle, id: lastID.Add(1)}
	s.cond.L = &s.mu

	watched := make([]string, 1, 1+len(opts.Paths))
	for i, path := range opts.Paths {
		abs, err := filepath.Abs(path)
		if err != nil {
			return nil, err
		}
		resolved, err := filepath.EvalSymlinks(abs)
		if err != nil {
			return nil, err
		}
		s.roots[i] = root{path: abs, resolved: resolved}
		watched = append(watched, resolved)
	}

	cookies, err := os.MkdirTemp("", fmt.Sprintf("%s%d-", cookiesPrefix, os.Getpid()))
	if err != nil {
		return nil, err
	}
	started := false
	defer func() {
		if !started {
			if s.ref != 0 {
				streamRelease(s.ref)
			}
			_ = os.RemoveAll(cookies)
		}
	}()
	if s.cookies, err = filepath.EvalSymlinks(cookies); err != nil {
		return nil, err
	}
	watched[0] = s.cookies

	paths, err := cfArray(watched)
	if err != nil {
		return nil, err
	}
	s.ref = streamCreate(0, callback, &streamContext{info: s.id}, paths, sinceNow, latency, createNoDefer|createWatchRoot|createFileEvents)
	cfRelease(paths)
	if s.ref == 0 {
		return nil, errors.New("fsevents: the system refused the stream")
	}

	if len(opts.Exclude) > 0 {
		excluded := make([]string, len(opts.Exclude))
		for i, path := range opts.Exclude {
			var abs string
			if abs, err = filepath.Abs(path); err != nil {
				return nil, err
			}
			for _, r := range s.roots {
				if moved, ok := rebase(abs, r.path, r.resolved); ok {
					abs = moved
					break
				}
			}
			excluded[i] = abs
		}
		if paths, err = cfArray(excluded); err != nil {
			return nil, err
		}
		set := streamExclude(s.ref, paths)
		cfRelease(paths)
		if !set {
			return nil, errors.New("fsevents: the system refused the folders to exclude")
		}
	}

	s.queue = dispatchQueueCreate("sh.nyte.fsevents", 0)
	streamSetQueue(s.ref, s.queue)
	streams.Store(s.id, s)
	if !streamStart(s.ref) {
		s.release()
		return nil, errors.New("fsevents: the stream didn't start")
	}
	started = true
	go s.run()
	return s, nil
}

func (s *Stream) Flush() {
	s.system.Lock()
	if s.ref == 0 {
		s.system.Unlock()
		return
	}
	cookie := s.issued.Add(1)
	path := filepath.Join(s.cookies, strconv.FormatUint(cookie, 10))
	err := os.WriteFile(path, nil, 0o600)
	if err == nil {
		_ = os.Remove(path)
		streamFlush(s.ref)
	}
	s.system.Unlock()
	if err != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for s.reached < cookie && !s.ended {
		s.cond.Wait()
	}
}

func (s *Stream) Close() {
	s.system.Lock()
	defer s.system.Unlock()
	if s.ref == 0 {
		return
	}
	streamStop(s.ref)
	s.release()
	s.mu.Lock()
	s.closing = true
	s.cond.Broadcast()
	for !s.ended {
		s.cond.Wait()
	}
	s.mu.Unlock()
	_ = os.RemoveAll(s.cookies)
}

func (s *Stream) release() {
	streamInvalidate(s.ref)
	dispatchSyncF(s.queue, 0, free)
	streamRelease(s.ref)
	dispatchRelease(s.queue)
	s.ref, s.queue = 0, 0
	streams.Delete(s.id)
}

func receive(_, info, count uintptr, paths **byte, flags *uint32, _ uintptr) {
	v, _ := streams.Load(info)
	s, ok := v.(*Stream)
	if !ok || count == 0 {
		return
	}
	at := s.issued.Load()
	eventFlags := unsafe.Slice(flags, count) //nolint:gosec // G103: reads the system's array of count flags.
	events := make([]Event, 0, count)
	var reached uint64
	dropped := false

	for i, raw := range unsafe.Slice(paths, count) { //nolint:gosec // G103: reads the system's array of count C strings.
		flag := eventFlags[i]
		path := unix.BytePtrToString(raw)
		if flag&(eventUserDropped|eventKernelDropped) != 0 || path == "" {
			dropped = true
			break
		}
		rescan := flag&(eventMustScanSubDirs|eventRootChanged|eventMount|eventUnmount) != 0
		if len(path) > 1 {
			path = strings.TrimSuffix(path, "/")
		}
		if name, isCookie := rebase(path, s.cookies, ""); isCookie {
			if rescan {
				reached = max(reached, at)
			} else if cookie, err := strconv.ParseUint(strings.TrimPrefix(name, "/"), 10, 64); err == nil {
				reached = max(reached, cookie)
			}
			continue
		}
		for _, r := range s.roots {
			if moved, matched := rebase(path, r.resolved, r.path); matched {
				path = moved
				break
			}
		}
		events = append(events, Event{Path: path, Rescan: rescan, Made: flag&(itemCreated|itemRenamed) != 0})
	}

	if !dropped && len(events) == 0 && reached == 0 {
		return
	}
	s.mu.Lock()
	if dropped || s.dropped || len(s.pending)+len(events) > maxQueued {
		s.dropped, s.pending, s.pendingReached = true, nil, max(s.pendingReached, at)
	} else {
		s.pending = append(s.pending, events...)
		s.pendingReached = max(s.pendingReached, reached)
	}
	s.cond.Broadcast()
	s.mu.Unlock()
}

func (s *Stream) run() {
	defer func() {
		s.mu.Lock()
		s.ended = true
		s.cond.Broadcast()
		s.mu.Unlock()
	}()
	for {
		s.mu.Lock()
		for len(s.pending) == 0 && !s.dropped && s.pendingReached <= s.reached && !s.closing {
			s.cond.Wait()
		}
		if s.closing {
			s.mu.Unlock()
			return
		}
		events, dropped, reached := s.pending, s.dropped, s.pendingReached
		s.pending, s.dropped = nil, false
		s.mu.Unlock()

		if dropped {
			events = make([]Event, len(s.roots))
			for i, r := range s.roots {
				events[i] = Event{Path: r.path, Rescan: true}
			}
		}
		if len(events) > 0 {
			s.handle(events)
		}
		s.mu.Lock()
		if reached > s.reached {
			s.reached = reached
			s.cond.Broadcast()
		}
		s.mu.Unlock()
	}
}

func rebase(path, from, to string) (string, bool) {
	rest, ok := strings.CutPrefix(path, from)
	if !ok || rest != "" && rest[0] != '/' {
		return "", false
	}
	if from == to {
		return path, true
	}
	return to + rest, true
}

func cfArray(paths []string) (uintptr, error) {
	refs := make([]uintptr, 0, len(paths))
	defer func() {
		for _, ref := range refs {
			cfRelease(ref)
		}
	}()
	for _, path := range paths {
		ref := cfStringCreate(0, path, utf8Encoding)
		if ref == 0 {
			return 0, fmt.Errorf("fsevents: %q is not UTF-8", path)
		}
		refs = append(refs, ref)
	}
	return cfArrayCreate(0, &refs[0], len(refs), typeArrayCallBacks), nil
}

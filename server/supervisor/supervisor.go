// Package supervisor runs commands as child processes and makes sure they
// end.
//
// A command never runs as a direct child of the server. Between them sits a
// watcher: a second copy of this program that starts the command in its own
// process group and holds one end of a pipe to the server. When that pipe
// closes, the watcher ends the whole group. The server closes it to stop a
// command, and the kernel closes it when the server dies, however it dies, so
// a command can't outlive the server that started it.
//
// A process that moves itself to another group or session is out of reach.
package supervisor

import (
	"strings"
	"sync"
	"time"
)

const (
	outputLimit = 64 << 10
	killAfter   = 2 * time.Second
	drainFor    = 250 * time.Millisecond

	// watchFlag is the first argument of a process started to be a watcher.
	watchFlag = "__watch-command"

	// exitNotStarted is the watcher's exit code when the command couldn't be
	// started, as a shell reports a command it can't find.
	exitNotStarted = 127
)

type Command struct {
	Path string
	Args []string
	Dir  string
}

// Exit is how a command ended. Output holds the end of what it printed;
// Dropped says an earlier part was cut. Killed says Run ended it because its
// context was canceled. Code is the command's exit code, or 128 plus the
// signal's number when a signal ended it, as a shell reports it.
type Exit struct {
	Code    int
	Output  string
	Dropped bool
	Killed  bool
}

type tail struct {
	mu      sync.Mutex
	kept    []byte
	dropped bool
}

func (t *tail) Write(output []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.kept = append(t.kept, output...)

	if over := len(t.kept) - outputLimit; over > 0 {
		t.kept = t.kept[over:]
		t.dropped = true
	}

	return len(output), nil
}

// read returns the output as text. A command can print bytes that aren't
// UTF-8, and the cut at the limit can split a character; both would make the
// output impossible to save as JSON, so they become U+FFFD.
func (t *tail) read() (string, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()

	return strings.ToValidUTF8(string(t.kept), "\uFFFD"), t.dropped
}

// Package debug runs a program under a debugger for agents, the CLI and the
// editor alike, and answers with what the running program holds: where it
// stopped, how it got there, and the values asked for. It speaks the Debug
// Adapter Protocol to the adapter for the program's language, and has no code
// for any one of them. An adapter is a row of data, an Adapter.
//
// A session is one adapter process and the one program it started. Only a
// program the engine started is debugged: nothing here attaches to a process
// or to a port. A session belongs to a chat, or to the owner, and ends when
// it is stopped, when the call that started it for one stop answers, when
// its chat's run ends, when nothing has asked it anything for ten minutes,
// and when the server stops. Ending it ends every process it started. The
// owner reaches a chat's sessions, and keeps one that is open in an editor
// when the chat's run ends. A chat is told what the owner did with its
// program before anything it asks of the program is done.
package debug

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/declared"
)

const (
	// sessionsEach is how many sessions one chat, or the owner, may have.
	sessionsEach = 4
	// idleFor is how long a session nothing asks anything of is kept.
	idleFor = 10 * time.Minute
	// launchWithin and moveWithin are how long a call waits for a stop when
	// it names no wait, and waitLimit the longest it may name.
	launchWithin = 2 * time.Minute
	moveWithin   = 30 * time.Second
	waitLimit    = 30 * time.Minute
	// stopWithin is how long an adapter has to end its program and itself
	// before everything the session started is killed.
	stopWithin = 2 * time.Second

	// A stop has the frames from its place outward and the variables of its
	// place's frame, each up to these, and a value up to valueBytes.
	// seekFrames is how far down the stack an exception's place is looked
	// for.
	frameLimit = 8
	seekFrames = 20
	localLimit = 20
	valueBytes = 120
	// debug.stack, debug.variables and debug.evaluate answer more: what was
	// asked for is worth its bytes.
	stackLimit    = 50
	variableLimit = 100
	askedBytes    = 400
	lengthLimit   = 16 << 10
	// textBytes bounds the text of a source line.
	textBytes = 200
	// The output since the last stop keeps its first outputHead bytes and its
	// last outputTail, and says how many it cut between them.
	outputHead = 512
	outputTail = 1536
	// hitLimit is how many logpoint hits since the last stop are kept, each
	// up to hitBytes.
	hitLimit = 200
	hitBytes = 200
	// saidLimit is how much of what an adapter wrote outside the protocol is
	// kept, to say why it failed.
	saidLimit = 4 << 10
	// printedLimit is how much of what a program wrote is kept for a client
	// that follows it, and hitsKept how many logpoint hits.
	printedLimit = 256 << 10
	hitsKept     = 2000
	// threadLimit is how many threads debug.threads lists.
	threadLimit = 100

	breakLimit    = 500
	evaluateLimit = 16
	// goneKept is how many ended sessions are remembered, so that a call
	// for one says why it is gone.
	goneKept = 32

	declaredIn = ".nyte/code.json"
)

type Debug struct {
	trees *tree.Ledger
	env   agentenv.Env
	after func(time.Duration) <-chan time.Time
	// declares answers with how a folder has adapters started, by the name
	// of each, and why none of that is used.
	declares func(ctx context.Context, folder string) (map[string]declared.Adapter, string, error)
	// scratch holds a folder for each session: the socket its adapter dials
	// and the program its adapter builds.
	scratch string
	// fetched holds the builds of adapters that were fetched, and fetching
	// is held while one is fetched or removed.
	fetched  string
	fetching chan struct{}

	mu       sync.Mutex
	closed   bool
	sessions map[string]*session
	gone     []gone

	// news is closed when the list of sessions has changed.
	newsMu sync.Mutex
	news   chan struct{}
}

type gone struct{ id, chat, why string }

// New makes the debugger. An adapter it starts is in trees, so that all it
// started ends with its session and with the server, and gets env, as a
// chat's shell command does. after is how it waits; time.After when nil.
// declares answers with what a folder declares for the adapters, as its
// owner lets it. What a server that was killed left in its scratch folder is
// removed.
func New(trees *tree.Ledger, env agentenv.Env, after func(time.Duration) <-chan time.Time, declares func(ctx context.Context, folder string) (map[string]declared.Adapter, string, error)) *Debug {
	if after == nil {
		after = time.After
	}
	d := &Debug{trees: trees, env: env, after: after, declares: declares, sessions: map[string]*session{}, fetching: make(chan struct{}, 1), news: make(chan struct{})}
	if env.Home != "" {
		// The folder is short, since a Unix socket's path is, and is the
		// same for a home each time, so that what was left is found.
		sum := sha256.Sum256([]byte(env.Home))
		d.scratch = filepath.Join(os.TempDir(), "nyte-debug-"+hex.EncodeToString(sum[:4]))
		_ = os.RemoveAll(d.scratch)
		d.fetched = filepath.Join(env.Home, "server", "adapters")
		left, _ := filepath.Glob(filepath.Join(d.fetched, unpacking+"*"))
		for _, half := range left {
			_ = os.RemoveAll(half)
		}
	}
	return d
}

// Close ends every session, and all each started.
func (d *Debug) Close() error {
	d.mu.Lock()
	d.closed = true
	running := slices.Collect(maps.Values(d.sessions))
	d.mu.Unlock()

	var ending sync.WaitGroup
	for _, s := range running {
		ending.Go(func() { s.end(End{Why: ServerStopped}) })
	}
	ending.Wait()
	if d.scratch == "" {
		return nil
	}
	return os.RemoveAll(d.scratch)
}

// RunEnded ends the sessions of a chat whose run has ended. It does not
// wait for them. One the owner has open, and keeps, is the owner's from then
// on.
func (d *Debug) RunEnded(chat id.Chat) {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, s := range d.sessions {
		if s.chat != chat.String() {
			continue
		}
		s.mu.Lock()
		if s.kept == 0 {
			s.mu.Unlock()
			go s.end(End{Why: RunEnded})
			continue
		}
		s.chat, s.owner, s.unseen = "", nil, ""
		s.wake()
		s.mu.Unlock()
		d.went(gone{id: s.id, chat: chat.String(), why: "its chat's run ended, and the owner, who has it open, keeps it"})
		d.stir()
	}
}

// went remembers why a session is gone, for all or for its chat. mu is held.
func (d *Debug) went(was gone) {
	d.gone = append(d.gone, was)
	if over := len(d.gone) - goneKept; over > 0 {
		d.gone = slices.Delete(d.gone, 0, over)
	}
}

// stir tells the clients that follow the list of sessions that it changed.
func (d *Debug) stir() {
	d.newsMu.Lock()
	defer d.newsMu.Unlock()
	close(d.news)
	d.news = make(chan struct{})
}

type Status string

const (
	Starting Status = "starting"
	Running  Status = "running"
	Stopped  Status = "stopped"
	Ended    Status = "ended"
)

func (Status) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Starting, Running, Stopped, Ended}}
}

type Why string

const (
	// Exited: the program ended by itself. Asked: the call that started the
	// session for one stop has answered. StoppedByOwner: debug.stop.
	// TimedOut: the wait of the call that started it for one stop was over.
	// Idle: nothing asked it anything for ten minutes. RunEnded: its chat's
	// run ended. ServerStopped: the server is stopping. Refused: the adapter
	// refused to launch the program, or lacks what was asked of it. Failed:
	// the adapter could not be started, or exited.
	Exited         Why = "exited"
	Asked          Why = "asked"
	StoppedByOwner Why = "stopped"
	TimedOut       Why = "timeout"
	Idle           Why = "idle"
	RunEnded       Why = "run_ended"
	ServerStopped  Why = "server_stopped"
	Refused        Why = "refused"
	Failed         Why = "failed"
)

func (Why) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Exited, Asked, StoppedByOwner, TimedOut, Idle, RunEnded, ServerStopped, Refused, Failed}}
}

// Session is a session as it is now. It is what debug.watch sends and what
// every call that moves a session answers with.
type Session struct {
	api.Object
	ID      string   `json:"id"`
	Status  Status   `json:"status" jsonschema:"starting: the adapter is starting or launching the program, which for dlv is building it. running: the program runs. stopped: it is at stop. ended: the session is over, and everything it started is gone"`
	Adapter string   `json:"adapter" jsonschema:"the name of the row that debugs it"`
	Kind    string   `json:"kind" jsonschema:"the kind of target that was launched: test, program or binary"`
	Target  string   `json:"target" jsonschema:"what was launched, relative to folder: a package's folder, a file"`
	Folder  string   `json:"folder" jsonschema:"the absolute folder its paths are relative to"`
	Chat    *id.Chat `json:"chat,omitzero" jsonschema:"the chat it belongs to; absent when it is the owner's"`
	Stop    *Stop    `json:"stop,omitzero" jsonschema:"where the program is stopped; in an ended session, where it was when a call or its owner ended it there"`
	End     *End     `json:"end,omitzero" jsonschema:"why an ended session ended"`
	// Breakpoints are the session's, in the order they were set.
	Breakpoints []Breakpoint `json:"breakpoints,omitzero"`
	Output      string       `json:"output,omitzero" jsonschema:"what the program printed since it last stopped, or since it started: its first 512 bytes and its last 1536, with a line between them that says how many bytes were cut. In a session whose launch was refused, what the adapter printed, such as a compiler's errors"`
	Logged      []Hit        `json:"logged,omitzero" jsonschema:"the logpoint hits since it last stopped, or since it started, in order, up to 200"`
	LoggedCut   int          `json:"logged_cut,omitzero" jsonschema:"how many hits after those were left out"`
	Printed     *Printed     `json:"printed,omitzero" jsonschema:"what the program printed since what the client has had; only in the events of a debug.watch that asked with printed"`
}

// Printed is a piece of all a program printed since it started, by its place
// in bytes.
type Printed struct {
	From int    `json:"from" jsonschema:"where the piece begins, in bytes from the start of what the program printed. When that is past what the client asked from, the bytes between are no longer kept"`
	Next int    `json:"next" jsonschema:"where the piece ends: what to give as printed to go on from here in another debug.watch"`
	Text string `json:"text"`
}

// Stop is where a program is stopped and what it holds there: the compact
// state an agent reads in one call and an editor draws.
type Stop struct {
	Number  int    `json:"number" jsonschema:"which stop of the session it is, counted from 1: what the calls that move the program or ask about it take as stop"`
	Reason  string `json:"reason" jsonschema:"why it stopped, as the adapter names it: breakpoint, step, exception, pause, entry"`
	Message string `json:"message,omitzero" jsonschema:"what an exception says, as the adapter gives it: for a Go panic, panic and its value"`
	Path    string `json:"path,omitzero" jsonschema:"the file of the place, relative to folder, with slashes; absolute when it is outside. The place is the top frame, and for an exception or a pause the first frame in a file under folder, since the top ones are the runtime's"`
	Line    int    `json:"line,omitzero" jsonschema:"counted from 1"`
	Unwound bool   `json:"unwound,omitzero" jsonschema:"the place is where the exception says it was thrown: the program stopped after those frames had gone, as at an error that ends a JavaScript module, so frames are of where it is now, and there are no locals"`
	// Function is the function the place is in, as the adapter names it.
	Function string `json:"function,omitzero"`
	Text     string `json:"text,omitzero" jsonschema:"that line as the file has it now, without the space around it, cut at 200 bytes"`
	Thread   int    `json:"thread,omitzero" jsonschema:"the ID of the thread that stopped, as debug.threads lists it"`
	Child    string `json:"child,omitzero" jsonschema:"the part of the program that thread is in, such as a worker thread or a child process, as the adapter names it; absent for an adapter that starts no child sessions"`
	Waiting  int    `json:"waiting,omitzero" jsonschema:"how many other threads stopped by themselves after this one and wait where they are: debug.continue goes to the next of them"`

	Frames []Frame `json:"frames" jsonschema:"the stack from the place outward, the place first, up to 8"`
	Above  int     `json:"above,omitzero" jsonschema:"how many frames are above the place, for an exception or a pause"`
	More   int     `json:"more,omitzero" jsonschema:"how many frames are below those listed; debug.stack lists them"`

	Locals    []Variable `json:"locals" jsonschema:"the arguments and the local variables of the place's frame, as the adapter orders them, up to 20, each value cut at 120 bytes"`
	LocalsCut int        `json:"locals_cut,omitzero" jsonschema:"how many variables after those were left out; debug.variables lists them"`
}

type Frame struct {
	Index    int    `json:"index" jsonschema:"its place in the stack, from 0 at the top; what debug.evaluate and debug.variables take as frame"`
	Function string `json:"function"`
	Path     string `json:"path,omitzero" jsonschema:"relative to folder, or absolute outside it; absent when the adapter knows no file"`
	Line     int    `json:"line,omitzero"`
	Library  bool   `json:"library,omitzero" jsonschema:"it is in a file under folder that the adapter counts as not the program's own, such as one in node_modules"`
}

type Variable struct {
	Name  string `json:"name"`
	Type  string `json:"type,omitzero" jsonschema:"as the adapter writes it; absent when it gives none"`
	Value string `json:"value" jsonschema:"as the adapter writes it, cut at a rune"`
	Cut   int    `json:"cut,omitzero" jsonschema:"how many bytes of the value were cut"`
	Ref   int    `json:"ref,omitzero" jsonschema:"what debug.variables takes to list what is inside it, while the session stays at this stop; absent when nothing is"`
}

type Value struct {
	Expression string `json:"expression"`
	Type       string `json:"type,omitzero"`
	Value      string `json:"value,omitzero"`
	Cut        int    `json:"cut,omitzero" jsonschema:"how many bytes of the value were cut"`
	Ref        int    `json:"ref,omitzero" jsonschema:"what debug.variables takes to list what is inside it"`
	Error      string `json:"error,omitzero" jsonschema:"why the adapter did not evaluate it, in its words"`
}

type Breakpoint struct {
	Path      string `json:"path" jsonschema:"relative to folder, or absolute outside it"`
	Line      int    `json:"line" jsonschema:"the line asked for, counted from 1"`
	Condition string `json:"condition,omitzero" jsonschema:"an expression, in the program's language as the adapter reads it: the program stops there only when it is true"`
	Hits      int    `json:"hits,omitzero" jsonschema:"the program stops there the hits-th time it gets there"`
	Log       string `json:"log,omitzero" jsonschema:"a logpoint: the program does not stop there, and each time it gets there the message is a hit, with each {expression} in it evaluated"`
	Bound     bool   `json:"bound" jsonschema:"the adapter put it on a line with code. One that is not bound never stops the program"`
	Moved     int    `json:"moved,omitzero" jsonschema:"the line the adapter moved it to, when that is not the line asked for"`
	Message   string `json:"message,omitzero" jsonschema:"why it is not bound, in the adapter's words"`
}

type Hit struct {
	Path string `json:"path"`
	Line int    `json:"line"`
	Text string `json:"text" jsonschema:"the logpoint's message with its expressions evaluated, cut at 200 bytes"`
	Cut  int    `json:"cut,omitzero"`
}

type End struct {
	Why     Why    `json:"why" jsonschema:"exited: the program ended by itself. asked: the call that started the session for one stop answered. stopped: debug.stop. timeout: that call's wait was over with the program still running. idle: nothing asked it anything for ten minutes. run_ended: its chat's run ended. server_stopped. refused: the adapter refused to launch the program, or lacks what was asked. failed: the adapter could not be started, or exited"`
	Code    *int   `json:"code,omitzero" jsonschema:"the program's exit code, when it exited and the adapter said it"`
	Message string `json:"message,omitzero" jsonschema:"what the adapter said, for refused and failed"`
}

// Thread is a thread of a program that is stopped: a goroutine, a worker
// thread, the one thread of a child process.
type Thread struct {
	ID      int     `json:"id" jsonschema:"what debug.stack, debug.evaluate, debug.variables, debug.set and the calls that move a program take as thread; the adapter's own ID, unless a thread of another part has the same"`
	Name    string  `json:"name" jsonschema:"as the adapter names it"`
	Status  Status  `json:"status" jsonschema:"stopped or running: in a program in several parts the others run on while one is stopped"`
	Current bool    `json:"current,omitzero" jsonschema:"it is the thread the session's stop is of"`
	Reason  string  `json:"reason,omitzero" jsonschema:"why it stopped, when it stopped by itself"`
	Frames  []Frame `json:"frames,omitzero" jsonschema:"its stack from its place outward, up to 8, where its place is its first frame in a file under folder, else its top one; absent while it runs"`
	Above   int     `json:"above,omitzero" jsonschema:"how many frames are above the place"`
	More    int     `json:"more,omitzero" jsonschema:"how many frames are below those listed"`
}

// Exceptions is a kind of exception an adapter can stop the program at.
type Exceptions struct {
	Filter      string `json:"filter" jsonschema:"what stops takes"`
	Label       string `json:"label,omitzero" jsonschema:"as the adapter writes it for its owner to read"`
	Description string `json:"description,omitzero"`
	Stops       bool   `json:"stops" jsonschema:"the program stops at them"`
}

// Build is the build of an adapter that debug.install fetches.
type Build struct {
	Version   string `json:"version"`
	URL       string `json:"url"`
	Size      int64  `json:"size" jsonschema:"bytes to download"`
	Installed bool   `json:"installed" jsonschema:"it was fetched and is in the server's home; one on the PATH is used before it"`
}

// Row is an adapter's row as debug.adapters lists it.
type Row struct {
	Name     string   `json:"name"`
	Files    []string `json:"files,omitzero" jsonschema:"the names of the files it debugs, as globs"`
	State    string   `json:"state" jsonschema:"ready, or missing when its program is not installed"`
	Message  string   `json:"message,omitzero" jsonschema:"what to install"`
	Launches []string `json:"launches" jsonschema:"the kinds of target it launches, sorted"`
	Program  string   `json:"program,omitzero" jsonschema:"what is used: the adapter's program on the PATH, or the folder of the build that was fetched"`
	Build    *Build   `json:"build,omitzero" jsonschema:"the build debug.install fetches; absent for an adapter Nyte fetches none of"`
}

type (
	breakParams struct {
		api.Object
		Path      string `json:"path" jsonschema:"relative to folder, or absolute"`
		Line      int    `json:"line" jsonschema:"counted from 1"`
		Condition string `json:"condition,omitzero"`
		Hits      int    `json:"hits,omitzero"`
		Log       string `json:"log,omitzero"`
	}
	launchParams struct {
		api.Object
		Folder      abs.Path      `json:"folder"`
		Kind        string        `json:"kind" jsonschema:"test, program or binary: a kind of target the adapter's row has a launch for"`
		Path        string        `json:"path" jsonschema:"what to launch, relative to folder: a package's folder or a file"`
		Adapter     string        `json:"adapter,omitzero" jsonschema:"the name of the row to use, whatever the target's files are; needed for a binary, which no file name tells apart"`
		Run         string        `json:"run,omitzero" jsonschema:"for a test: run the tests whose name matches, written as the adapter's row passes it on"`
		Args        []string      `json:"args,omitzero" jsonschema:"the program's arguments"`
		Breakpoints []breakParams `json:"breakpoints,omitzero"`
		Anyway      bool          `json:"anyway,omitzero" jsonschema:"run the program though none of the breakpoints bound, as an editor wants that sends all it has"`
		Stops       []string      `json:"stops,omitzero" jsonschema:"the exceptions to stop at, as the adapter names its filters for them, such as uncaught and all for js-debug; empty for none, and the row's own or the adapter's defaults when absent"`
		Evaluate    []string      `json:"evaluate,omitzero" jsonschema:"expressions to evaluate at the stop, in the place's frame"`
		Keep        bool          `json:"keep,omitzero" jsonschema:"leave the session as it is when the call answers; without it the session is ended before the call answers, whatever happened"`
		Wait        *int          `json:"wait,omitzero" jsonschema:"seconds to wait for the program to stop or end, up to 1800; 120 when absent. 0 answers at once and keeps the session, as an editor that follows debug.watch wants"`
		Idle        int           `json:"idle,omitzero" jsonschema:"seconds the session is kept with nothing asking it anything, from 60 to 600; 600 when absent. An editor that follows it gives a short one, so that a window that went away leaves no program running"`
		Chat        *id.Chat      `json:"chat,omitzero" jsonschema:"the chat the session belongs to; the owner when absent"`
	}
	moveParams struct {
		api.Object
		Session  string       `json:"session"`
		Chat     *id.Chat     `json:"chat,omitzero" jsonschema:"the chat that asks; a chat reaches only its own sessions"`
		To       *breakParams `json:"to,omitzero" jsonschema:"debug.continue: a place to run to, as a breakpoint that is removed once the program stops"`
		Thread   *int         `json:"thread,omitzero" jsonschema:"the thread to move, or for debug.pause to stop; the one at the stop when absent. The thread that was at the stop then waits where it is"`
		Stop     *int         `json:"stop,omitzero" jsonschema:"the number of the stop the call is about: when the program is at another by then, or runs, the call is a conflict and does nothing. The program is taken as it is when absent"`
		Count    int          `json:"count,omitzero" jsonschema:"debug.next, debug.step_in and debug.step_out: how many times, up to 100; 1 when absent. It ends early at a stop that is not a step's"`
		Evaluate []string     `json:"evaluate,omitzero" jsonschema:"expressions to evaluate at the stop, in the place's frame"`
		Wait     *int         `json:"wait,omitzero" jsonschema:"seconds to wait for the program to stop or end, up to 1800; 30 when absent. 0 answers once the program is on its way, as an editor that follows debug.watch wants"`
	}
	threadsParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero"`
		Stop    *int     `json:"stop,omitzero" jsonschema:"the number of the stop the call is about: when the program is at another by then, or runs, the call is a conflict and does nothing. The program is taken as it is when absent"`
	}
	sessionParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero" jsonschema:"the chat that asks; a chat reaches only its own sessions"`
	}
	evaluateParams struct {
		api.Object
		Session     string   `json:"session"`
		Chat        *id.Chat `json:"chat,omitzero"`
		Expressions []string `json:"expressions" jsonschema:"up to 16"`
		Stop        *int     `json:"stop,omitzero" jsonschema:"the number of the stop the call is about: when the program is at another by then, or runs, the call is a conflict and does nothing. The program is taken as it is when absent"`
		Thread      *int     `json:"thread,omitzero" jsonschema:"the ID of the thread whose frame it is; the one at the stop when absent"`
		Frame       *int     `json:"frame,omitzero" jsonschema:"the index of the frame to evaluate in; the place's when absent"`
		Length      int      `json:"length,omitzero" jsonschema:"bytes a value is cut at, up to 16384; 400 when absent"`
	}
	stackParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero"`
		Stop    *int     `json:"stop,omitzero" jsonschema:"the number of the stop the call is about: when the program is at another by then, or runs, the call is a conflict and does nothing. The program is taken as it is when absent"`
		Thread  *int     `json:"thread,omitzero" jsonschema:"the ID of a thread that is stopped; the one at the stop when absent"`
	}
	watchParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero" jsonschema:"the chat that asks; a chat reaches only its own sessions"`
		Keep    bool     `json:"keep,omitzero" jsonschema:"when the run of the session's chat ends while this follows it, the session is not ended but becomes the owner's, as an editor the owner has it open in wants"`
		Printed *int     `json:"printed,omitzero" jsonschema:"send what the program prints in pieces, from this many bytes of it on: 0 at first, and the last event's printed.next to go on after a break"`
	}
	exceptionsParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero"`
		Stops   []string `json:"stops,omitzero" jsonschema:"stop at these from now on, and at no others; empty for none. Nothing changes when absent"`
	}
	assignParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero"`
		Stop    *int     `json:"stop,omitzero" jsonschema:"the number of the stop the call is about: when the program is at another by then, or runs, the call is a conflict and does nothing. The program is taken as it is when absent"`
		Thread  *int     `json:"thread,omitzero" jsonschema:"the ID of the thread whose frame it is; the one at the stop when absent"`
		Frame   *int     `json:"frame,omitzero" jsonschema:"the index of the frame whose variable it is; the place's when absent"`
		Ref     int      `json:"ref,omitzero" jsonschema:"the ref of the variable it is inside, for a field or an element"`
		Name    string   `json:"name" jsonschema:"as debug.variables lists it"`
		Value   string   `json:"value" jsonschema:"an expression in the program's language, as the adapter reads it"`
	}
	adapterParams struct {
		api.Object
		Adapter string `json:"adapter" jsonschema:"the name of the row"`
	}
	variablesParams struct {
		api.Object
		Session string   `json:"session"`
		Chat    *id.Chat `json:"chat,omitzero"`
		Stop    *int     `json:"stop,omitzero" jsonschema:"the number of the stop the call is about: when the program is at another by then, or runs, the call is a conflict and does nothing. The program is taken as it is when absent"`
		Thread  *int     `json:"thread,omitzero" jsonschema:"the ID of the thread whose frame it is; the one at the stop when absent"`
		Frame   *int     `json:"frame,omitzero" jsonschema:"the index of the frame whose arguments and local variables to list; the place's when absent"`
		Ref     int      `json:"ref,omitzero" jsonschema:"list what is inside the variable or the value that has this ref, not a frame's"`
		Length  int      `json:"length,omitzero" jsonschema:"bytes a value is cut at, up to 16384; 400 when absent"`
	}
	breakpointParams struct {
		api.Object
		Session   string   `json:"session"`
		Chat      *id.Chat `json:"chat,omitzero"`
		Path      string   `json:"path" jsonschema:"relative to the session's folder, or absolute"`
		Line      int      `json:"line" jsonschema:"counted from 1"`
		Condition string   `json:"condition,omitzero"`
		Hits      int      `json:"hits,omitzero"`
		Log       string   `json:"log,omitzero"`
		Remove    bool     `json:"remove,omitzero" jsonschema:"remove the breakpoint at that line"`
	}
	listParams struct {
		api.Object
		Chat *id.Chat `json:"chat,omitzero" jsonschema:"list this chat's sessions; every session when absent"`
	}
	adaptersParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"a file or a folder relative to folder: list the row that debugs it"`
	}

	outcome struct {
		api.Object
		Session *Session    `json:"session,omitzero" jsonschema:"the session as the call left it; absent when none was started"`
		Values  []Value     `json:"values,omitzero" jsonschema:"what was asked to be evaluated, in the order asked"`
		Answer  code.Answer `json:"answer"`
	}
	stackResult struct {
		api.Object
		Folder string      `json:"folder" jsonschema:"the session's folder, which the paths are relative to"`
		Frames []Frame     `json:"frames"`
		More   int         `json:"more,omitzero" jsonschema:"how many frames are below the 50 listed"`
		Answer code.Answer `json:"answer"`
	}
	variablesResult struct {
		api.Object
		Variables []Variable  `json:"variables"`
		Cut       int         `json:"cut,omitzero" jsonschema:"how many variables after the 100 listed were left out"`
		Answer    code.Answer `json:"answer"`
	}
	listResult struct {
		api.Object
		Sessions []Session   `json:"sessions" jsonschema:"sorted by ID; each without its locals, its output and its hits"`
		Answer   code.Answer `json:"answer"`
	}
	threadsResult struct {
		api.Object
		Folder  string      `json:"folder" jsonschema:"the session's folder, which the paths are relative to"`
		Threads []Thread    `json:"threads" jsonschema:"the one at the stop first, then those that wait at a stop of their own, in the order they are gone to, then the others as the adapter lists them"`
		More    int         `json:"more,omitzero" jsonschema:"how many threads after the 100 listed were left out"`
		Answer  code.Answer `json:"answer"`
	}
	exceptionsResult struct {
		api.Object
		Exceptions []Exceptions `json:"exceptions" jsonschema:"every kind the adapter offers, in its order"`
		Answer     code.Answer  `json:"answer"`
	}
	adaptersResult struct {
		api.Object
		Adapters []Row       `json:"adapters"`
		Fetched  bool        `json:"fetched,omitzero" jsonschema:"debug.install fetched the adapter; it was there before when absent"`
		Answer   code.Answer `json:"answer"`
	}
)

func (d *Debug) Methods() []api.Method {
	const (
		answered = " answer ends the result and says how the call ended. Its state is complete when all that was asked for is in the result; partial when unchecked lists what is not, each with why: a breakpoint the adapter did not bind, with its words, an expression it did not evaluate, or the program, still running when the wait was over; and unavailable, with reason, when nothing was debugged: no row debugs the target, the row's adapter is not installed, with what to install, the adapter lacks what was asked of it, as one without logpoints does, it refused to launch the program, in its words, as when the program does not build, or no breakpoint that was asked for bound, in which case the program was not run. provider is the adapter's row. declared says what the folder's .nyte/code.json declares for the adapter that was not used, and why. Partial and unavailable are results, not errors."
		session  = " session is an ID debug.launch or debug.list answered. One that is not there is not_found, and one that has ended is ended, with why it ended. With chat, only that chat's sessions are reached."
		shared   = " The owner reaches a chat's sessions too. When the owner has moved or paused a chat's program, or set a variable in it, since the chat's last call, the chat's next call that moves the program or asks about its stop is a conflict that says what the owner did and where the program is, and does nothing. The one after it is taken."
		moved    = " The call waits for the program to stop or to end, up to wait seconds, and answers with the session as it is then. At a stop, session.stop says why it stopped, where, the frames from there outward, and the arguments and local variables of that frame, and values has each expression of evaluate with its value, evaluated in that frame. When the program ended instead, session.status is ended and session.end has exited and the program's exit code: that is an answer too, and it means nothing stopped it. When the wait is over first, the answer is partial and the program runs on; debug.pause stops it where it is, and debug.continue waits for it again. When the session is ended meanwhile, as by its chat's run ending, the answer is partial and says why. session.output is what the program printed since it last stopped and session.logged the logpoint hits since then, both bounded, with what was cut counted."
	)
	return []api.Method{
		api.Define("debug.adapters", "List the debug adapters. Each is a row of data: its name, the files it debugs, the kinds of target it launches, and whether it can be used here: ready, or missing when its program is not on the PATH the Nyte server gives what it starts, with what to install. build is there for an adapter Nyte can fetch one build of, with whether it has: debug.install fetches it, and nothing else does. With path, a file or a folder relative to folder, adapters has the one row that debugs it, the first whose files match the file's name or the name of a file in the folder, and none when no row does; a TypeScript file has js-debug whoever runs its tests, and whether those can be debugged is debug.launch's to say. dlv debugs Go. js-debug, the DAP server of vscode-js-debug, debugs TypeScript and JavaScript that node runs."+answered, d.adapters, api.Repeatable),
		api.Define("debug.install", "Fetch the one build of an adapter that its row names, and unpack it in the server's home. Only this call fetches anything. The build is downloaded from build.url, checked against the size and the sha256 this server has for it, and unpacked only when both are right; its folder gets its name last, so half a build is never used. An adapter that is on the PATH already, or was fetched before, is left as it is: the answer is complete, without fetched, and nothing is downloaded. Of two calls at once one fetches, and the other waits and finds it there. When it can't be fetched the answer is unavailable, with why, and nothing is left behind: the machine is offline, the address answers with an error, what it sent is not the build, or the disk is full. A row that names no build is unavailable, with what to install. adapters has the row as it is then.", d.install, api.Repeatable),
		api.Define("debug.uninstall", "Remove the build of an adapter that debug.install fetched. While a debug session runs under it that is a conflict, and when none was fetched it is not_found. An adapter on the PATH is not Nyte's, and stays.", d.uninstall),
		api.Define("debug.launch", "Start a program under the debug adapter for its language, run it to a stop, and answer with what it holds there. Only a program this call starts is debugged: nothing attaches to a process or to a port. folder is an absolute path, and path, relative to it, is what to launch as kind: a test, the tests of a package or a file, which run selects by name; a program, a main package or a script; or a binary, a file already built, for which adapter names the row. The adapter is the first row whose files match, started in the target's folder with the environment a chat's shell command gets, and with what the folder's .nyte/code.json declares for it once the folder is trusted: words before its command, variables, and launch arguments such as build flags. For Go that is dlv, which builds the program without optimizations into a folder of the session's, removed with it. For JavaScript and TypeScript it is js-debug, under which node runs the script, or the package's own test runner runs the file or the folder: vitest or node --test, by the package's test script, with its test timeouts off. bun's tests can't be debugged, and are unavailable. A breakpoint in TypeScript binds to the line of the source, by the source maps of what runs. A program in several parts, as one with worker threads or child processes is, is one session: a breakpoint is set in each part, session.stop is of the thread that stopped first, with child for the part it is in, and waiting counts those that stopped after it. breakpoints are set before the program runs: each a path and a line, with a condition, a number of hits to stop at, or a log message that makes it a logpoint, which does not stop the program. One the adapter did not bind is in session.breakpoints with bound false and its words, and in the unchecked of this answer, and of no later one. When none of those asked for bound, and the adapter binds a breakpoint when it is set, the program is not run and the answer is unavailable. With anyway it is run all the same, as an editor wants that sends every breakpoint its owner set, of any language. The program also stops at the exceptions stops names, or without it where the adapter's own defaults stop it, as dlv does at a Go panic nothing recovers, and js-debug at an error nothing catches: session.stop then has the reason exception, the panic's value as message, and as its place the first frame in a file under folder. With no breakpoint that stops, the program runs to its end, and session.logged has each logpoint hit in order: what an expression was every time a line ran, in one call."+moved+" Without keep the session is ended before the call answers, whatever happened, and everything it started is gone: the adapter, the program and what the program started. session.stop then still says where it was. With keep the session stays as it is for debug.continue, debug.next, debug.step_in, debug.step_out, debug.evaluate, debug.stack, debug.variables and debug.breakpoint, until debug.stop ends it, its chat's run ends, or nothing has asked it anything for ten minutes. A canceled call ends its session. A chat, or the owner, may have 4 sessions: one more is a conflict. An expression in evaluate, a condition or a log message runs code in the program and can change what it does next."+answered, d.launch),
		api.Define("debug.continue", "Let a stopped program run on to its next stop or its end. Where other threads stopped after the one at the stop, that one goes on and the next of them is the stop at once. With to, a path and a line, it runs to that place: a breakpoint is set there and removed once the program stops, wherever that is. When to does not bind, nothing runs and the answer is unavailable. On a program that is running, nothing is sent and the call waits for the stop."+moved+session+shared+answered, d.move("continue")),
		api.Define("debug.next", "Run a stopped program to the next line of the function it is in, stepping over calls. count repeats it, and ends early at a stop that is not a step's, as at a breakpoint in a function it called. A program that is not stopped is a conflict."+moved+session+answered, d.move("next")),
		api.Define("debug.step_in", "Run a stopped program to the next line, stepping into the function a call there enters. count repeats it. A program that is not stopped is a conflict."+moved+session+answered, d.move("stepIn")),
		api.Define("debug.step_out", "Run a stopped program until the function it is in returns to its caller. count repeats it. A program that is not stopped is a conflict."+moved+session+answered, d.move("stepOut")),
		api.Define("debug.pause", "Stop a running program where it is. session.stop then has the reason pause, and as its place the first frame in a file under folder, since a program that waits is in its runtime. A program that is already stopped stays there, and the call answers with that stop. In a program in several parts every part is asked, the first thread to stop is the answer, and the others are let go on; thread names one instead."+moved+session+answered, d.move("pause")),
		api.Define("debug.evaluate", "Evaluate expressions in a stopped program. Each is written in the program's language as its adapter reads it, and is evaluated in the frame named by its index in session.stop.frames or debug.stack, the place's when absent. values has each in the order asked, with its type and its value as the adapter writes them, cut at length bytes with the cut counted, or with error, the adapter's words for why not. An expression the adapter did not evaluate is in unchecked too, and makes the answer partial. Evaluating runs code in the program: an expression that calls a function or assigns can change what the program does next, and the adapter is not asked to prevent it. A program that is not stopped is a conflict."+session+answered, d.evaluate),
		api.Define("debug.stack", "List the frames of the thread that stopped, or of the one thread names, from the top, up to 50: each with its index, its function, its file and its line. more counts those below. A program that is not stopped is a conflict."+session+answered, d.stack),
		api.Define("debug.variables", "List the arguments and the local variables of a frame of a stopped program, up to 100, each value cut at length bytes with the cut counted. frame is the frame's index, the place's when absent. With ref, what a variable or a value has inside it is listed instead: the fields of a struct, the elements of a slice. A ref is good while the session stays at the stop it came from. A program that is not stopped is a conflict."+session+answered, d.variables),
		api.Define("debug.breakpoint", "Set or remove a breakpoint in a session, and answer with the session as it is then. path and line name the place, and condition, hits and log are as in debug.launch. A breakpoint already at the line is replaced. session.breakpoints has every breakpoint of the session afterwards. One the adapter did not bind, as on a line with no code, is not set: the answer is unavailable, with the adapter's words, and so it is when the adapter lacks what the breakpoint asks for, as one without logpoints does. An adapter that binds a breakpoint only once its file loads, as js-debug does, keeps one it has not bound, with bound false, and binds it when the file does. One set while the program is still being launched goes with the launch's own. With remove, the one at the line is removed, and none there is not_found."+session+answered, d.breakpoint),
		api.Define("debug.stop", "End a session: the adapter is asked to end the program and itself, and after 2 seconds everything the session started is killed, the program and what the program started included. The call answers once they are gone and the session's folder is removed. session.stop says where the program was, when it was stopped."+session+answered, d.stop),
		api.Define("debug.list", "List the debug sessions there are, sorted by ID, each as debug.watch sends it but without its locals, its output and its hits. With chat, that chat's. answer is complete: the list is all of them.", d.list, api.Repeatable),
		api.Stream("debug.sessions", "Follow the debug sessions there are. The first event is the list as debug.list answers it, and another comes whenever a session begins, stops, runs on or ends, or a chat's becomes the owner's. A change of a breakpoint is no event of its own. Following the list keeps no session from ending as idle, and starts nothing. With chat, that chat's. Cancel the call to stop following.", d.follow, api.Repeatable),
		api.Define("debug.threads", "List the threads of a stopped program, up to 100, each with its stack from its place outward, up to 8 frames: goroutines for Go, and for JavaScript the one thread of each Node process and each worker thread. The one at the session's stop is first. A program in several parts, as one with workers or child processes is, has threads that run on while another is stopped, and those have no frames. One that stopped by itself after the session's stop has its own reason, and waits: debug.continue goes to it next. debug.stack lists the rest of a thread's frames. A program that is not stopped is a conflict."+session+answered, d.threads),
		api.Define("debug.set", "Give a variable of a stopped program another value: an argument or a local variable of a frame by its name, or with ref a field or an element of what has that ref. value is an expression the adapter evaluates. values has the variable with the value it has now, and session.stop's own variables are read again. A name that is not there is not_found, and when the adapter does not offer it, or refuses the value, the answer is unavailable, in its words."+session+answered, d.assign),
		api.Define("debug.exceptions", "List the kinds of exception the adapter can stop the program at, and whether it does. With stops, the program stops at those from now on, in every part of it, and at no others. js-debug has uncaught, which stops where an exception nothing catches is thrown and is on unless a launch says otherwise, and all, which stops at a caught one too. What nothing catches is node's guess: an error a test runner catches, or one an async function rejects with, is caught. A name the adapter has none of is unavailable."+session+answered, d.exceptions),
		api.Stream("debug.watch", "Follow a session. The first event is the session as it is, and another comes whenever it changes: when it starts running, at each stop, with the same stop a call that waited for it answers with, when the program prints, when a breakpoint binds, and when it ends. The call answers after the event of an ended session. Following a session keeps it from ending as idle. Cancel the call to stop following. With printed, output is left out, and each event has instead in printed what the program printed since the event before, by its place in all it printed, and in logged the hits since the event before. The first event has all the text from the place given, as far back as 256 KiB are kept, and all the hits since the program started, as far back as 2000 are, so a client that joins late or comes back has the same as one that was there. A session whose launch was refused has output all the same."+session, d.watch, api.Repeatable),
	}
}

// unavailable is the answer for a target nothing was started for.
func unavailable(provider, reason, declared string) outcome {
	return outcome{Answer: code.Answer{State: code.Unavailable, Provider: provider, Reason: reason, Declared: declared}}
}

// kinds are the kinds of target a row launches.
func kinds(row *Adapter) []string { return slices.Sorted(maps.Keys(row.Launch)) }

// path is the PATH what the debugger starts gets.
func (d *Debug) path(chat *id.Chat) string {
	path := os.Getenv("PATH")
	for _, v := range d.env.Vars(chat) {
		if inherited, ok := strings.CutPrefix(v, "PATH="); ok {
			path = inherited
		}
	}
	return path
}

func (d *Debug) adapters(_ context.Context, _ api.Owner, p adaptersParams) (adaptersResult, error) {
	if p.Path != "" && !filepath.IsLocal(p.Path) {
		return adaptersResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give a path inside the folder", p.Path)}
	}
	result := adaptersResult{Adapters: []Row{}, Answer: code.Answer{State: code.Complete}}
	only := (*Adapter)(nil)
	if p.Path != "" {
		if only = serving(filepath.Join(string(p.Folder), p.Path)); only == nil {
			return result, nil
		}
	}
	for i := range Adapters {
		row := &Adapters[i]
		if only != nil && row != only {
			continue
		}
		listed, _ := d.usable(row, nil)
		result.Adapters = append(result.Adapters, listed)
	}
	if only != nil {
		result.Answer.Provider = only.Name
	}
	return result, nil
}

func (d *Debug) launch(ctx context.Context, _ api.Owner, p launchParams) (outcome, error) {
	folder := string(p.Folder)
	if !filepath.IsLocal(p.Path) || p.Kind == "" {
		return outcome{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q and kind %q; give a path inside the folder, and test, program or binary", p.Path, p.Kind)}
	}
	wait, err := waits(p.Wait, launchWithin)
	if err != nil {
		return outcome{}, err
	}
	if len(p.Breakpoints) > breakLimit || len(p.Evaluate) > evaluateLimit {
		return outcome{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a call takes up to %d breakpoints and %d expressions", breakLimit, evaluateLimit)}
	}
	at := filepath.Join(folder, p.Path)
	idle := idleFor
	if p.Idle != 0 {
		idle = time.Duration(p.Idle) * time.Second
	}
	if idle < time.Minute || idle > idleFor {
		return outcome{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("idle is %d; give seconds from 60 to %d", p.Idle, int(idleFor.Seconds()))}
	}
	info, err := os.Stat(at)
	if err != nil {
		return outcome{}, &api.Error{Code: api.CodeNotFound, Message: filepath.ToSlash(p.Path) + " is not there"}
	}

	row := serving(at)
	if p.Adapter != "" {
		if row, err = named(p.Adapter); err != nil {
			return outcome{}, err
		}
	}
	// A package's folder may hold none of the files its tests are in.
	for i := range Adapters {
		if row == nil && info.IsDir() && Adapters[i].Launch[p.Kind].Takes == Tests {
			if _, why := Adapters[i].runner(folder, at, ""); why == "" {
				row = &Adapters[i]
			}
		}
	}
	if row == nil && info.IsDir() {
		return unavailable("", fmt.Sprintf("no debug adapter debugs a file in %s itself, and the folders under it are not looked in: the rows are %s", filepath.ToSlash(p.Path), rows()), ""), nil
	}
	if row == nil {
		return unavailable("", fmt.Sprintf("no debug adapter debugs %s: the rows are %s", filepath.ToSlash(p.Path), rows()), ""), nil
	}
	listed, command := d.usable(row, p.Chat)
	if command == nil {
		return unavailable(row.Name, row.Name+" is not installed: "+listed.Message, ""), nil
	}
	l := launching{folder: folder, kind: p.Kind, chat: p.Chat, args: p.Args, breakpoints: p.Breakpoints, stops: p.Stops, anyway: p.Anyway, idle: idle}
	how, ok := row.Launch[p.Kind]
	switch {
	case !ok:
		return unavailable(row.Name, fmt.Sprintf("%s launches no %s: it launches %s", row.Name, p.Kind, strings.Join(kinds(row), ", ")), ""), nil
	case how.Takes == Tests:
		var why string
		if l.ran, why = row.runner(folder, at, p.Run); why != "" {
			return unavailable(row.Name, fmt.Sprintf("the tests of %s can't be debugged: %s", filepath.ToSlash(p.Path), why), ""), nil
		}
		l.dir, l.run = l.ran.dir, l.ran.run
	case p.Run != "" && len(how.Run) == 0:
		return unavailable(row.Name, fmt.Sprintf("%s can't select what a %s runs by name", row.Name, p.Kind), ""), nil
	case how.Takes == File && info.IsDir():
		return unavailable(row.Name, fmt.Sprintf("%s launches a file as a %s, and %s is a folder", row.Name, p.Kind, filepath.ToSlash(p.Path)), ""), nil
	case how.Takes == Folder && !info.IsDir():
		at = filepath.Dir(at)
	}
	if l.at = at; l.dir == "" {
		l.dir = at
		if how.Takes == File {
			l.dir = filepath.Dir(at)
		}
	}
	if p.Run != "" && len(how.Run) > 0 {
		for _, word := range how.Run {
			l.run = append(l.run, strings.ReplaceAll(word, "{pattern}", p.Run))
		}
	}

	// What the folder declares for the row is used once the folder is
	// trusted, and named when it is not.
	started, left := *row, ""
	started.Command = command
	if d.declares != nil {
		over, unused, err := d.declares(ctx, folder)
		if err != nil {
			return outcome{}, err
		}
		switch declared, ok := over[row.Name]; {
		case unused != "" && (ok || len(over) == 0):
			left = fmt.Sprintf("%s declares how %s starts, not used: %s", declaredIn, row.Name, unused)
			if !ok {
				left = declaredIn + " not used: " + unused
			}
		case ok:
			started = started.started(declared, folder)
			how = started.Launch[p.Kind]
		}
	}

	s, err := d.start(started, how, l)
	if err != nil {
		return outcome{}, err
	}
	release := s.hold()
	defer release()
	if wait == 0 {
		result := s.outcome(nil)
		result.Answer.Declared = left
		return result, nil
	}

	timedOut, err := s.settle(ctx, d.after(wait))
	if err != nil {
		s.end(End{Why: Asked})
		return outcome{}, err
	}
	values := s.evaluated(ctx, p.Evaluate, nil, nil, askedBytes)
	late := s.wentOn()
	if timedOut {
		late = s.late(wait)
	}
	switch {
	case p.Keep:
	case timedOut:
		late += ", and was ended"
		s.end(End{Why: TimedOut})
	default:
		s.end(End{Why: Asked})
	}
	result := s.moved(values, late)
	result.Answer.Declared = left
	return result, nil
}

// rows names the rows and what each debugs, for an answer that found none.
func rows() string {
	named := make([]string, len(Adapters))
	for i, row := range Adapters {
		named[i] = row.Name + " for " + strings.Join(row.Files, " ")
	}
	return strings.Join(named, ", ")
}

// waits reads a wait in seconds, or takes the one a call has without it.
func waits(asked *int, otherwise time.Duration) (time.Duration, error) {
	if asked == nil {
		return otherwise, nil
	}
	if *asked < 0 || time.Duration(*asked)*time.Second > waitLimit {
		return 0, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("wait is %d; give seconds from 0 to %d", *asked, int(waitLimit.Seconds()))}
	}
	return time.Duration(*asked) * time.Second, nil
}

// live is the session with an ID that a call can ask something of. One that
// is ending is waited for, and is then ended.
func (d *Debug) live(name string, chat *id.Chat) (*session, error) {
	s, err := d.find(name, chat)
	if err != nil {
		return nil, err
	}
	select {
	case <-s.life.Done():
		<-s.gone
		return d.find(name, chat)
	default:
		return s, nil
	}
}

// find is the session with an ID, as a chat or the owner reaches it.
func (d *Debug) find(name string, chat *id.Chat) (*session, error) {
	owns := func(owner string) bool { return chat == nil || owner == chat.String() }
	d.mu.Lock()
	defer d.mu.Unlock()
	if s := d.sessions[name]; s != nil && owns(s.chat) {
		return s, nil
	}
	for _, was := range d.gone {
		if was.id == name && owns(was.chat) {
			return nil, &api.Error{Code: api.CodeEnded, Message: fmt.Sprintf("the debug session %s has ended: %s", name, was.why)}
		}
	}
	return nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("no debug session %s; debug.list has the ones there are", name)}
}

func (d *Debug) move(command string) func(context.Context, api.Owner, moveParams) (outcome, error) {
	return func(ctx context.Context, _ api.Owner, p moveParams) (outcome, error) {
		wait, err := waits(p.Wait, moveWithin)
		if err != nil {
			return outcome{}, err
		}
		if p.Count < 0 || p.Count > 100 || len(p.Evaluate) > evaluateLimit {
			return outcome{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a call takes a count up to 100 and up to %d expressions", evaluateLimit)}
		}
		s, err := d.live(p.Session, p.Chat)
		if err != nil {
			return outcome{}, err
		}
		release := s.hold()
		defer release()
		did := "moved the program on"
		if command == "pause" {
			did = "paused the program"
		} else {
			s.acting.Lock()
			defer s.acting.Unlock()
			if err := s.about(p.Stop, p.Chat); err != nil {
				return outcome{}, err
			}
		}

		over, late := d.after(wait), ""
		if wait == 0 {
			passed := make(chan time.Time)
			close(passed)
			over = passed
		}
		for range max(p.Count, 1) {
			before := s.snapshot().Stop
			undo := s.touch(p.Chat, did)
			unbound, err := s.resume(ctx, command, p.Thread, p.To)
			if err != nil || unbound != "" || (command == "pause") == (before != nil) {
				undo()
			}
			if err != nil {
				return outcome{}, err
			}
			if unbound != "" {
				result := s.outcome(nil)
				result.Answer = code.Answer{State: code.Unavailable, Provider: s.row.Name, Reason: unbound + "; nothing ran"}
				return result, nil
			}
			timedOut, err := s.settle(ctx, over)
			if err != nil {
				return outcome{}, err
			}
			if timedOut {
				late = s.late(wait)
			}
			if at := s.snapshot().Stop; timedOut || at == nil || at.Reason != "step" {
				break
			}
		}
		s.seen(p.Chat)
		values := s.evaluated(ctx, p.Evaluate, nil, nil, askedBytes)
		return s.moved(values, cmp.Or(late, s.wentOn())), nil
	}
}

func (d *Debug) evaluate(ctx context.Context, _ api.Owner, p evaluateParams) (outcome, error) {
	if len(p.Expressions) == 0 || len(p.Expressions) > evaluateLimit || p.Length < 0 || p.Length > lengthLimit {
		return outcome{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("give 1 to %d expressions, and a length up to %d", evaluateLimit, lengthLimit)}
	}
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return outcome{}, err
	}
	release := s.hold()
	defer release()
	s.acting.Lock()
	defer s.acting.Unlock()
	if err := s.about(p.Stop, p.Chat); err != nil {
		return outcome{}, err
	}
	t, err := s.atStop(p.Thread)
	if err != nil {
		return outcome{}, err
	}
	if _, err := s.frameID(t, p.Frame); err != nil {
		return outcome{}, s.gave(s.lost(err))
	}
	length := askedBytes
	if p.Length > 0 {
		length = p.Length
	}
	return s.outcome(s.evaluated(ctx, p.Expressions, p.Thread, p.Frame, length)), nil
}

func (d *Debug) stack(ctx context.Context, _ api.Owner, p stackParams) (stackResult, error) {
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return stackResult{}, err
	}
	release := s.hold()
	defer release()
	s.acting.Lock()
	defer s.acting.Unlock()
	if err := s.about(p.Stop, p.Chat); err != nil {
		return stackResult{}, err
	}
	t, err := s.atStop(p.Thread)
	if err != nil {
		return stackResult{}, err
	}
	frames, total, _, err := s.frames(t, stackLimit)
	if err != nil {
		return stackResult{}, s.gave(s.lost(err))
	}
	result := stackResult{Folder: s.folder, Frames: make([]Frame, len(frames)), More: total - len(frames), Answer: code.Answer{State: code.Complete, Provider: s.row.Name}}
	for i, held := range frames {
		result.Frames[i] = held.Frame
	}
	return result, nil
}

func (d *Debug) threads(_ context.Context, _ api.Owner, p threadsParams) (threadsResult, error) {
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return threadsResult{}, err
	}
	release := s.hold()
	defer release()
	s.acting.Lock()
	defer s.acting.Unlock()
	if err := s.about(p.Stop, p.Chat); err != nil {
		return threadsResult{}, err
	}
	if _, err := s.atStop(nil); err != nil {
		return threadsResult{}, err
	}
	s.mu.Lock()
	parts := slices.DeleteFunc(slices.Clone(s.parts), func(p *part) bool { return p.over })
	halts := append([]halt{s.current}, s.queue...)
	s.mu.Unlock()

	type found struct {
		thread
		Thread
	}
	result := threadsResult{Folder: s.folder, Threads: []Thread{}, Answer: code.Answer{State: code.Complete, Provider: s.row.Name}}
	var all []found
	for _, p := range parts {
		listed, err := s.threadsOf(p)
		if err != nil && p.number == 0 {
			return threadsResult{}, s.gave(s.lost(err))
		}
		// A part that ended meanwhile has no threads.
		if err != nil && !errors.Is(err, errGone) {
			result.Answer.Unchecked = append(result.Answer.Unchecked, code.Unchecked{What: p.name, Why: "its threads were not listed: " + err.Error()})
		}
		for _, l := range listed {
			all = append(all, found{thread{part: p, id: l.ID}, Thread{Name: l.Name}})
		}
	}
	order := func(f found) int {
		if at := slices.IndexFunc(halts, func(h halt) bool { return h.thread == f.thread }); at >= 0 {
			return at
		}
		return len(halts)
	}
	slices.SortStableFunc(all, func(a, b found) int { return cmp.Compare(order(a), order(b)) })
	result.More = max(0, len(all)-threadLimit)
	for _, f := range all[:min(len(all), threadLimit)] {
		t := f.Thread
		s.mu.Lock()
		t.ID, t.Status, t.Current = s.number(f.thread), Running, f.thread == s.current.thread
		if s.status == Stopped && s.halted(f.thread) {
			t.Status = Stopped
		}
		s.mu.Unlock()
		if at := order(f); at < len(halts) {
			t.Reason = halts[at].reason
		}
		if t.Status == Stopped {
			frames, total, _, err := s.frames(f.thread, seekFrames)
			if err != nil {
				result.Answer.Unchecked = append(result.Answer.Unchecked, code.Unchecked{What: fmt.Sprintf("thread %d", t.ID), Why: "its stack was not read: " + err.Error()})
			} else {
				t.Above = ownFrame(frames)
				for _, frame := range frames[t.Above:min(t.Above+frameLimit, len(frames))] {
					t.Frames = append(t.Frames, frame.Frame)
				}
				t.More = total - t.Above - len(t.Frames)
			}
		}
		result.Threads = append(result.Threads, t)
	}
	if len(result.Answer.Unchecked) > 0 {
		result.Answer.State = code.Partial
	}
	return result, nil
}

func (d *Debug) assign(ctx context.Context, _ api.Owner, p assignParams) (outcome, error) {
	if p.Name == "" || p.Value == "" {
		return outcome{}, &api.Error{Code: api.CodeBadRequest, Message: "give the variable's name and a value"}
	}
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return outcome{}, err
	}
	release := s.hold()
	defer release()
	s.acting.Lock()
	defer s.acting.Unlock()
	if err := s.about(p.Stop, p.Chat); err != nil {
		return outcome{}, err
	}
	if _, err := s.atStop(p.Thread); err != nil {
		return outcome{}, err
	}
	var now Value
	refused := s.row.Name + " does not offer to set a variable"
	undo := s.touch(p.Chat, "set "+p.Name)
	if s.offers.SetVariable {
		refused = ""
		now, err = s.assign(ctx, p)
	}
	if err != nil || refused != "" {
		undo()
	}
	if said, ok := errors.AsType[*refusedError](err); ok {
		refused = said.Error()
	} else if err != nil {
		return outcome{}, s.lost(err)
	}
	if refused != "" {
		result := s.outcome(nil)
		result.Answer = code.Answer{State: code.Unavailable, Provider: s.row.Name, Reason: refused}
		return result, nil
	}
	return s.outcome([]Value{now}), nil
}

func (d *Debug) exceptions(_ context.Context, _ api.Owner, p exceptionsParams) (exceptionsResult, error) {
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return exceptionsResult{}, err
	}
	release := s.hold()
	defer release()
	s.mu.Lock()
	status := s.status
	s.mu.Unlock()
	if status == Starting {
		return exceptionsResult{}, &api.Error{Code: api.CodeConflict, Message: "the session is starting, and its adapter has not said yet what it offers"}
	}
	result := exceptionsResult{Exceptions: []Exceptions{}, Answer: code.Answer{State: code.Complete, Provider: s.row.Name}}
	if lacks := s.lacksFilter(p.Stops); lacks != "" {
		result.Answer.State, result.Answer.Reason = code.Unavailable, lacks+"; nothing was changed"
	} else if p.Stops != nil {
		// A part that starts meanwhile takes the new ones, or is told here.
		s.mu.Lock()
		s.stops = p.Stops
		parts := slices.DeleteFunc(slices.Clone(s.parts), func(p *part) bool { return !p.told || p.over })
		s.mu.Unlock()
		for _, p := range parts {
			if err := s.filter(p); err != nil && (p.number == 0 || !errors.Is(err, errGone)) {
				return exceptionsResult{}, s.gave(s.lost(err))
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, filter := range s.offers.Filters {
		result.Exceptions = append(result.Exceptions, Exceptions{Filter: filter.Filter, Label: filter.Label, Description: filter.Description, Stops: slices.Contains(s.stops, filter.Filter)})
	}
	return result, nil
}

func (d *Debug) variables(ctx context.Context, _ api.Owner, p variablesParams) (variablesResult, error) {
	if p.Length < 0 || p.Length > lengthLimit {
		return variablesResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("length is %d; give up to %d", p.Length, lengthLimit)}
	}
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return variablesResult{}, err
	}
	release := s.hold()
	defer release()
	s.acting.Lock()
	defer s.acting.Unlock()
	if err := s.about(p.Stop, p.Chat); err != nil {
		return variablesResult{}, err
	}
	t, err := s.atStop(p.Thread)
	if err != nil {
		return variablesResult{}, err
	}
	length := askedBytes
	if p.Length > 0 {
		length = p.Length
	}
	result := variablesResult{Answer: code.Answer{State: code.Complete, Provider: s.row.Name}}
	if p.Ref != 0 {
		in, own, stale := s.refers(p.Ref)
		if stale != nil {
			return variablesResult{}, stale
		}
		result.Variables, result.Cut, err = s.inside(ctx, in, own, variableLimit, length)
	} else {
		result.Variables, result.Cut, err = s.locals(ctx, t, p.Frame, variableLimit, length)
	}
	if refused, ok := errors.AsType[*refusedError](err); ok {
		return variablesResult{Variables: []Variable{}, Answer: code.Answer{State: code.Unavailable, Provider: s.row.Name, Reason: refused.Error()}}, nil
	}
	return result, s.lost(err)
}

func (d *Debug) breakpoint(ctx context.Context, _ api.Owner, p breakpointParams) (outcome, error) {
	s, err := d.live(p.Session, p.Chat)
	if err != nil {
		return outcome{}, err
	}
	release := s.hold()
	defer release()

	asked := breakParams{Path: p.Path, Line: p.Line, Condition: p.Condition, Hits: p.Hits, Log: p.Log}
	at, err := s.breakpointAt(asked)
	if err != nil {
		return outcome{}, err
	}
	if p.Remove {
		if !s.unplace(asked) {
			return outcome{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("the session has no breakpoint at %s:%d", p.Path, p.Line)}
		}
		return s.outcome(nil), nil
	}
	unset, err := s.place(ctx, at)
	if err != nil {
		return outcome{}, s.lost(err)
	}
	result := s.outcome(nil)
	if unset != "" {
		result.Answer = code.Answer{State: code.Unavailable, Provider: s.row.Name, Reason: unset + "; nothing was set"}
	}
	return result, nil
}

func (d *Debug) stop(_ context.Context, _ api.Owner, p sessionParams) (outcome, error) {
	s, err := d.find(p.Session, p.Chat)
	if err != nil {
		return outcome{}, err
	}
	s.mu.Lock()
	if p.Chat == nil && s.chat != "" {
		s.ender = "the owner ended it"
	}
	s.mu.Unlock()
	s.end(End{Why: StoppedByOwner})
	result := s.outcome(nil)
	result.Answer = code.Answer{State: code.Complete, Provider: s.row.Name}
	return result, nil
}

// why says why a session that has ended did.
func (d *Debug) why(name string) string {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, was := range d.gone {
		if was.id == name {
			return was.why
		}
	}
	return "it is gone"
}

func (d *Debug) list(_ context.Context, _ api.Owner, p listParams) (listResult, error) {
	return listResult{Sessions: d.Sessions(p.Chat), Answer: code.Answer{State: code.Complete}}, nil
}

// Sessions are a chat's sessions, or all there are, sorted by ID, each
// without its locals, its output and its hits.
func (d *Debug) Sessions(chat *id.Chat) []Session {
	d.mu.Lock()
	sessions := slices.DeleteFunc(slices.Collect(maps.Values(d.sessions)), func(s *session) bool { return chat != nil && s.chat != chat.String() })
	d.mu.Unlock()
	all := []Session{}
	for _, s := range sessions {
		listed := s.snapshot()
		listed.Output, listed.Logged, listed.LoggedCut = "", nil, 0
		if listed.Stop != nil {
			brief := *listed.Stop
			brief.Locals, brief.LocalsCut = []Variable{}, 0
			listed.Stop = &brief
		}
		all = append(all, listed)
	}
	slices.SortFunc(all, func(a, b Session) int { return strings.Compare(a.ID, b.ID) })
	return all
}

// follow sends the list whenever a session begins, stops, runs on or ends.
// It keeps no session from ending as idle.
func (d *Debug) follow(ctx context.Context, _ api.Owner, p listParams, emit func(listResult) error) (api.None, error) {
	var sent []Session
	for {
		d.newsMu.Lock()
		news := d.news
		d.newsMu.Unlock()
		now := d.Sessions(p.Chat)
		if sent == nil || !reflect.DeepEqual(now, sent) {
			if err := emit(listResult{Sessions: now, Answer: code.Answer{State: code.Complete}}); err != nil {
				return api.None{}, err
			}
			sent = now
		}
		select {
		case <-news:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (d *Debug) watch(ctx context.Context, _ api.Owner, p watchParams, emit func(Session) error) (api.None, error) {
	s, err := d.find(p.Session, p.Chat)
	if err != nil {
		return api.None{}, err
	}
	release := s.hold()
	defer release()
	if p.Keep {
		s.mu.Lock()
		s.kept++
		s.mu.Unlock()
		defer func() {
			s.mu.Lock()
			s.kept--
			s.mu.Unlock()
		}()
	}
	hits := 0
	for {
		s.mu.Lock()
		changed := s.changed
		s.mu.Unlock()
		now := s.snapshot()
		if p.Printed != nil {
			now = s.following(*p.Printed, &hits)
			*p.Printed = now.Printed.Next
		}
		if err := emit(now); err != nil {
			return api.None{}, err
		}
		if now.Status == Ended {
			return api.None{}, nil
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// name makes a session's ID: short, since an agent writes it in each command.
func name() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789"
	random := make([]byte, 6)
	_, _ = rand.Read(random)
	for i, b := range random {
		random[i] = letters[int(b)%len(letters)]
	}
	return string(random)
}

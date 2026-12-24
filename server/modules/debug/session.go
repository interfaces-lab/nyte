package debug

import (
	"bufio"
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// session is one adapter process and the one program it started.
type session struct {
	d      *Debug
	id     string
	chat   string
	owner  *id.Chat
	row    Adapter
	kind   string
	folder string
	// real is folder with its symbolic links followed, since an adapter may
	// name a file by either.
	real string
	// at is what was launched, and dir the folder the adapter runs in.
	at, dir, tmp string

	cmd    *exec.Cmd
	tree   tree.Tree
	began  time.Time
	conn   *conn
	said   tail
	offers offers
	// life ends when the session begins to end, and with it what waits on
	// the adapter. exited is closed when the adapter's process has ended,
	// initialized when it is ready for breakpoints, and gone once the
	// session has ended and all it started is gone.
	life                      context.Context
	cancel                    context.CancelFunc
	exited, initialized, gone chan struct{}
	ending                    sync.Once
	logged, unnamed           *regexp.Regexp

	// acting is held by a call while it moves the program or asks about its
	// stop, so that one caller's stop is not another's.
	acting sync.Mutex
	// capturing is held while a stop is read from the adapter.
	capturing sync.Mutex

	mu     sync.Mutex
	status Status
	stop   *Stop
	held   []held
	total  int
	placed int
	thread int
	// code is the program's exit code, and over says the adapter said the
	// program is over.
	code    *int
	over    bool
	ended   *End
	breaks  []*breakpoint
	output  *supervisor.Clip
	hits    []Hit
	hitsCut int
	changed chan struct{}
	holds   int
	touched int
}

type (
	// launching is what debug.launch asks for.
	launching struct {
		folder, at, kind string
		chat             *id.Chat
		run              string
		args             []string
		breakpoints      []breakParams
	}
	// held is a frame of the stop the session is at, with the adapter's ID
	// for it, which is good until the program runs again.
	held struct {
		Frame
		id   int
		file string
	}
	breakpoint struct {
		Breakpoint
		file string
		// id is the adapter's, by which it says later that it bound it.
		id int
		// passing is set on one a call put there to run to and removes,
		// told once the adapter was told of it, and said once an answer
		// said that it did not bind.
		passing, told, said bool
	}
	offers struct {
		ConfigurationDone bool `json:"supportsConfigurationDoneRequest"`
		Conditions        bool `json:"supportsConditionalBreakpoints"`
		Hits              bool `json:"supportsHitConditionalBreakpoints"`
		Logpoints         bool `json:"supportsLogPoints"`
		ExceptionInfo     bool `json:"supportsExceptionInfoRequest"`
		Filters           []struct {
			Filter  string `json:"filter"`
			Default bool   `json:"default"`
		} `json:"exceptionBreakpointFilters"`
	}
	source struct {
		Path string `json:"path,omitzero"`
	}
	// tail keeps the end of what was written to it.
	tail struct {
		mu   sync.Mutex
		kept []byte
	}
)

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.kept = append(t.kept, p...)
	if over := len(t.kept) - saidLimit; over > 0 {
		t.kept = slices.Delete(t.kept, 0, over)
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(strings.ToValidUTF8(string(t.kept), "\uFFFD"))
}

// start makes a session for its owner, if the owner may have one more, and
// begins to start its adapter and launch the program.
func (d *Debug) start(row Adapter, how Launch, l launching) (*session, error) {
	s := &session{
		d: d, id: name(), owner: l.chat, row: row, kind: l.kind, folder: l.folder, real: l.folder, at: l.at, dir: l.at,
		tree:   tree.Tree{Tag: uuid.NewV7().String()},
		exited: make(chan struct{}), initialized: make(chan struct{}), gone: make(chan struct{}),
		status: Starting, output: &supervisor.Clip{Head: outputHead, Tail: outputTail}, changed: make(chan struct{}),
	}
	if l.chat != nil {
		s.chat = l.chat.String()
	}
	if followed, err := filepath.EvalSymlinks(l.folder); err == nil {
		s.real = followed
	}
	if info, err := os.Stat(l.at); err == nil && !info.IsDir() {
		s.dir = filepath.Dir(l.at)
	}
	if row.Logged != "" {
		s.logged = regexp.MustCompile(row.Logged)
	}
	if row.Unnamed != "" {
		s.unnamed = regexp.MustCompile(row.Unnamed)
	}
	for _, asked := range l.breakpoints {
		at, err := s.breakpointAt(asked)
		if err != nil {
			return nil, err
		}
		s.breaks = append(s.breaks, at)
	}
	s.life, s.cancel = context.WithCancel(context.Background())

	d.mu.Lock()
	owned := 0
	for _, other := range d.sessions {
		if other.chat == s.chat {
			owned++
		}
	}
	switch {
	case d.closed:
		d.mu.Unlock()
		return nil, context.Canceled
	case owned >= sessionsEach:
		d.mu.Unlock()
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("there are %d debug sessions already, the most a chat or the owner may have: debug.list has them, and debug.stop ends one", owned)}
	}
	for d.sessions[s.id] != nil {
		s.id = name()
	}
	d.sessions[s.id] = s
	d.mu.Unlock()

	go func() {
		if failed := s.launch(how, l); failed != nil {
			s.end(*failed)
		}
	}()
	return s, nil
}

// breakpointAt reads a breakpoint as a call gives it.
func (s *session) breakpointAt(asked breakParams) (*breakpoint, error) {
	file := filepath.FromSlash(asked.Path)
	if !filepath.IsAbs(file) {
		file = filepath.Join(s.folder, file)
	}
	if asked.Line < 1 || asked.Hits < 0 || asked.Path == "" {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a breakpoint is %s:%d with %d hits; give a path, a line from 1 and hits from 1", asked.Path, asked.Line, asked.Hits)}
	}
	at := &breakpoint{file: file}
	at.Path, at.Line, at.Condition, at.Hits, at.Log = s.shown(file), asked.Line, asked.Condition, asked.Hits, asked.Log
	return at, nil
}

// shown is a path as an answer gives it: relative to the folder, with
// slashes, or absolute when it is outside.
func (s *session) shown(file string) string {
	for _, folder := range []string{s.folder, s.real} {
		if rel, err := filepath.Rel(folder, file); err == nil && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return file
}

// launch starts the adapter, connects to it, has it launch the program with
// the breakpoints set, and returns once the program runs. It answers with
// how the session ended when it could not get that far.
func (s *session) launch(how Launch, l launching) *End {
	failed := func(err error) *End {
		if refused, ok := errors.AsType[*refusedError](err); ok {
			return &End{Why: Refused, Message: refused.Error()}
		}
		message := s.row.Name + " could not be started: " + err.Error()
		if errors.Is(err, errGone) {
			message = s.row.Name + " exited"
		}
		if said := s.said.String(); said != "" {
			message += "; it said: " + said
		}
		return &End{Why: Failed, Message: message}
	}

	var err error
	if s.d.scratch != "" {
		if err = os.MkdirAll(s.d.scratch, 0o700); err != nil {
			return failed(err)
		}
	}
	if s.tmp, err = os.MkdirTemp(s.d.scratch, "nyte-debug-"); err != nil {
		return failed(err)
	}
	arguments, err := how.arguments(target{path: s.at, dir: s.dir, folder: s.folder, tmp: s.tmp, args: l.args, run: l.run})
	if err != nil {
		return failed(err)
	}

	// The engine listens before the adapter starts, so the adapter finds
	// the socket there, and in a folder nothing else can reach.
	socket, port := filepath.Join(s.tmp, "s"), 0
	var listener net.Listener
	switch s.row.Reach {
	case Dials:
		if listener, err = (&net.ListenConfig{}).Listen(s.life, "unix", socket); err != nil {
			return failed(err)
		}
		defer func() { _ = listener.Close() }()
	case Listens:
		free, err := (&net.ListenConfig{}).Listen(s.life, "tcp", "127.0.0.1:0")
		if err != nil {
			return failed(err)
		}
		port = free.Addr().(*net.TCPAddr).Port
		_ = free.Close()
	}
	words := strings.NewReplacer("{socket}", socket, "{port}", strconv.Itoa(port))
	argv := make([]string, len(s.row.Command))
	for i, word := range s.row.Command {
		argv[i] = words.Replace(word)
	}
	s.cmd = exec.Command(argv[0], argv[1:]...) //nolint:gosec,noctx // G204: the command is a row's, or what a folder its owner trusts declares. It ends with its session, not with a call.
	s.cmd.Dir = s.dir
	s.cmd.Env = append(os.Environ(), s.d.env.Vars(s.owner)...)
	for name, value := range s.row.Env {
		s.cmd.Env = append(s.cmd.Env, name+"="+value)
	}
	// A program that asks where it is reads PWD, and a build writes it into
	// the paths the adapter then names files by.
	s.cmd.Env = append(s.cmd.Env, "PWD="+s.dir, s.tree.Env())
	s.cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	s.cmd.Stderr = &s.said
	s.cmd.WaitDelay = stopWithin
	var (
		from io.Reader
		to   io.WriteCloser
	)
	if s.row.Reach == Stdio {
		if to, err = s.cmd.StdinPipe(); err == nil {
			from, err = s.cmd.StdoutPipe()
		}
		if err != nil {
			return failed(err)
		}
	} else {
		s.cmd.Stdout = &s.said
	}
	others, _ := procinfo.Own()
	slices.Sort(others)
	s.tree.Others = others
	if err = s.d.trees.Add(s.tree.Tag); err != nil {
		return failed(err)
	}
	s.began = time.Now()
	if err = s.cmd.Start(); err != nil {
		s.d.trees.Remove(s.tree.Tag)
		s.cmd = nil
		return failed(err)
	}
	s.tree.Session = s.cmd.Process.Pid
	_ = s.d.trees.Lead(s.tree.Tag, s.tree.Session)
	go func() {
		_ = s.cmd.Wait()
		close(s.exited)
		// An adapter that exits takes its session with it, whatever it left.
		s.end(End{Why: Failed, Message: s.row.Name + " exited"})
	}()

	switch s.row.Reach {
	case Dials:
		accepted := make(chan net.Conn, 1)
		go func() {
			dialed, err := listener.Accept()
			if err == nil {
				accepted <- dialed
			}
		}()
		select {
		case dialed := <-accepted:
			from, to = dialed, dialed
		case <-s.exited:
			return failed(errGone)
		case <-s.life.Done():
			return nil
		}
	case Listens:
		for from == nil {
			dialed, err := (&net.Dialer{}).DialContext(s.life, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
			if err == nil {
				from, to = dialed, dialed
				break
			}
			select {
			case <-time.After(20 * time.Millisecond):
			case <-s.exited:
				return failed(errGone)
			case <-s.life.Done():
				return nil
			}
		}
	}
	s.conn = connect(s.row.Name, bufio.NewReader(from), to, s.receive)

	err = s.conn.request(s.life, "initialize", map[string]any{
		"clientID": "nyte", "clientName": "Nyte", "adapterID": s.row.Name,
		"linesStartAt1": true, "columnsStartAt1": true, "pathFormat": "path", "supportsVariableType": true,
	}, &s.offers)
	if err != nil {
		return failed(err)
	}
	for _, at := range s.breaks {
		if lacks := s.lacks(at); lacks != "" {
			return &End{Why: Refused, Message: lacks}
		}
	}

	// An adapter says it is ready for breakpoints with an event, before or
	// after it answers the launch, and may not answer until it is told
	// that they are all set.
	launched := make(chan message, 1)
	if err = s.conn.send(message{Type: "request", Command: "launch", Arguments: arguments}, launched); err != nil {
		return failed(err)
	}
	answered := false
	for ready := false; !ready; {
		select {
		case <-s.initialized:
			ready = true
		case m := <-launched:
			if err := s.conn.answered(m, nil); err != nil {
				return failed(err)
			}
			answered = true
			launched = nil
		case <-s.conn.done:
			return failed(errGone)
		case <-s.life.Done():
			return nil
		}
	}
	files := []string{}
	for _, at := range s.breaks {
		if !slices.Contains(files, at.file) {
			files = append(files, at.file)
		}
	}
	for _, file := range files {
		if err = s.sync(s.life, file); err != nil {
			return failed(err)
		}
	}
	if !s.row.Lazy && len(s.breaks) > 0 && !slices.ContainsFunc(s.breaks, func(b *breakpoint) bool { return b.Bound }) {
		why := make([]string, len(s.breaks))
		for i, at := range s.breaks {
			why[i] = fmt.Sprintf("%s:%d did not bind (%s)", at.Path, at.Line, at.Message)
		}
		s.mu.Lock()
		s.output = &supervisor.Clip{Head: outputHead, Tail: outputTail}
		s.mu.Unlock()
		return &End{Why: Refused, Message: strings.Join(why, "; ") + "; the program was not run"}
	}
	// The program stops where the adapter's defaults stop it, as at an
	// exception nothing catches.
	filters := []string{}
	for _, filter := range s.offers.Filters {
		if filter.Default {
			filters = append(filters, filter.Filter)
		}
	}
	if err = s.conn.request(s.life, "setExceptionBreakpoints", map[string]any{"filters": filters}, nil); err != nil {
		return failed(err)
	}

	// What the adapter printed while it launched, as a build does, is not
	// the program's.
	s.mu.Lock()
	s.status, s.output = Running, &supervisor.Clip{Head: outputHead, Tail: outputTail}
	s.wake()
	s.mu.Unlock()
	if s.offers.ConfigurationDone {
		if err = s.conn.request(s.life, "configurationDone", nil, nil); err != nil {
			return failed(err)
		}
	}
	if !answered {
		select {
		case m := <-launched:
			if err := s.conn.answered(m, nil); err != nil {
				return failed(err)
			}
		case <-s.conn.done:
		case <-s.life.Done():
		}
	}
	return nil
}

// wake tells what waits on the session that it changed. mu is held.
func (s *session) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
}

// receive takes an event, or a request, of the adapter's. It runs where the
// adapter is read, so it asks the adapter nothing itself.
func (s *session) receive(m message) {
	if m.Type == "request" {
		_ = s.conn.send(message{Type: "response", RequestSeq: m.Seq, Command: m.Command, Message: "nyte does not do " + m.Command}, nil)
		if m.Command == "startDebugging" || m.Command == "runInTerminal" {
			go s.end(End{Why: Refused, Message: fmt.Sprintf("%s asked its client for %s, which Nyte does not do", s.row.Name, m.Command)})
		}
		return
	}
	switch m.Event {
	case "initialized":
		s.mu.Lock()
		select {
		case <-s.initialized:
		default:
			close(s.initialized)
		}
		s.mu.Unlock()
	case "output":
		var e struct {
			Category string `json:"category"`
			Output   string `json:"output"`
			Source   source `json:"source"`
			Line     int    `json:"line"`
		}
		_ = json.Unmarshal(m.Body, &e)
		s.printed(e.Category, e.Output, e.Source.Path, e.Line)
	case "breakpoint":
		var e struct {
			Breakpoint bound `json:"breakpoint"`
		}
		_ = json.Unmarshal(m.Body, &e)
		s.mu.Lock()
		for _, at := range s.breaks {
			if at.id != 0 && at.id == e.Breakpoint.ID {
				at.take(e.Breakpoint)
				s.wake()
			}
		}
		s.mu.Unlock()
	case "stopped":
		go s.stopped(m.Body)
	case "exited":
		var e struct {
			Code int `json:"exitCode"`
		}
		_ = json.Unmarshal(m.Body, &e)
		s.mu.Lock()
		s.code = &e.Code
		s.mu.Unlock()
	case "terminated":
		s.mu.Lock()
		s.over = true
		s.mu.Unlock()
		go s.end(End{Why: Exited})
	}
}

// printed takes what an output event carries. What the program wrote is its
// output, and at a logpoint's place it is a hit. The rest is the adapter's
// own talk, and is dropped. What is written before the program runs is the
// launch's, such as a compiler's errors, and is kept only to say why a
// launch failed.
func (s *session) printed(category, text, file string, line int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if category != "stdout" && category != "stderr" {
		return
	}
	if file != "" && slices.ContainsFunc(s.breaks, func(b *breakpoint) bool {
		return b.Log != "" && b.Path == s.shown(file) && (b.Line == line || b.Moved == line)
	}) {
		if len(s.hits) == hitLimit {
			s.hitsCut++
			return
		}
		text = strings.TrimRight(text, "\r\n")
		if s.logged != nil {
			text = s.logged.ReplaceAllString(text, "")
		}
		hit := Hit{Path: s.shown(file), Line: line}
		hit.Text, hit.Cut = clipped(text, hitBytes)
		s.hits = append(s.hits, hit)
		s.wake()
		return
	}
	_, _ = s.output.Write([]byte(text))
	s.wake()
}

// clipped is text cut at a rune within limit bytes, and how many bytes were
// cut.
func clipped(text string, limit int) (string, int) {
	if len(text) <= limit {
		return text, 0
	}
	end := limit
	for end > 0 && !utf8.RuneStart(text[end]) {
		end--
	}
	return text[:end], len(text) - end
}

// bound is a breakpoint as the adapter answers for it.
type bound struct {
	ID       int    `json:"id"`
	Verified bool   `json:"verified"`
	Message  string `json:"message"`
	Line     int    `json:"line"`
}

func (b *breakpoint) take(answer bound) {
	b.id, b.Bound, b.Message, b.Moved = answer.ID, answer.Verified, "", 0
	if !answer.Verified {
		b.Message = answer.Message
	}
	if answer.Verified && answer.Line != 0 && answer.Line != b.Line {
		b.Moved = answer.Line
	}
}

// sync tells the adapter the breakpoints of one file, all of them each
// time, as the protocol has it, and takes what it says of each.
func (s *session) sync(ctx context.Context, file string) error {
	type asked struct {
		Line         int    `json:"line"`
		Condition    string `json:"condition,omitzero"`
		HitCondition string `json:"hitCondition,omitzero"`
		LogMessage   string `json:"logMessage,omitzero"`
	}
	s.mu.Lock()
	var (
		in    []*breakpoint
		lines = []asked{}
	)
	for _, at := range s.breaks {
		if at.file != file {
			continue
		}
		line := asked{Line: at.Line, Condition: at.Condition, LogMessage: at.Log}
		if at.Hits > 0 {
			line.HitCondition = strconv.Itoa(at.Hits)
		}
		in, lines = append(in, at), append(lines, line)
	}
	s.mu.Unlock()

	var answer struct {
		Breakpoints []bound `json:"breakpoints"`
	}
	err := s.conn.request(ctx, "setBreakpoints", map[string]any{"source": source{Path: file}, "breakpoints": lines}, &answer)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, at := range in {
		at.told = true
		if i < len(answer.Breakpoints) {
			at.take(answer.Breakpoints[i])
		}
	}
	s.wake()
	return nil
}

// lacks says what a breakpoint asks for that the adapter does not offer.
func (s *session) lacks(at *breakpoint) string {
	switch {
	case at.Condition != "" && !s.offers.Conditions:
		return s.row.Name + " does not offer conditions on breakpoints"
	case at.Hits > 0 && !s.offers.Hits:
		return s.row.Name + " does not offer hit counts on breakpoints"
	case at.Log != "" && !s.offers.Logpoints:
		return s.row.Name + " does not offer logpoints"
	case at.Log != "" && !s.row.Places:
		return s.row.Name + "'s row does not say its logpoint hits carry their place, so they can't be told from what the program prints"
	}
	return ""
}

// place sets a breakpoint, in place of one already at its line. It says why
// when nothing was set: the adapter lacks what the breakpoint asks for, or
// did not bind it and never will.
func (s *session) place(ctx context.Context, asked breakParams) (unset string, err error) {
	at, err := s.breakpointAt(asked)
	if err != nil {
		return "", err
	}
	if lacks := s.lacks(at); lacks != "" {
		return lacks, nil
	}
	s.mu.Lock()
	if s.status == Starting || s.status == Ended {
		s.mu.Unlock()
		return "", &api.Error{Code: api.CodeConflict, Message: "the session is " + string(s.status) + ", and takes a breakpoint once its program runs"}
	}
	was := slices.IndexFunc(s.breaks, func(b *breakpoint) bool { return b.file == at.file && b.Line == at.Line })
	switch {
	case was >= 0:
		s.breaks[was] = at
	case len(s.breaks) >= breakLimit:
		s.mu.Unlock()
		return "", &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the session has %d breakpoints, the most it may have", breakLimit)}
	default:
		s.breaks = append(s.breaks, at)
	}
	s.mu.Unlock()
	if err := s.sync(ctx, at.file); err != nil {
		return "", err
	}
	s.mu.Lock()
	bound, said := at.Bound, at.Message
	s.mu.Unlock()
	if bound || s.row.Lazy {
		return "", nil
	}
	s.unplace(asked)
	return fmt.Sprintf("%s:%d did not bind (%s)", at.Path, at.Line, said), nil
}

// unplace removes the breakpoint at a place, and says whether one was there.
func (s *session) unplace(asked breakParams) bool {
	at, err := s.breakpointAt(asked)
	if err != nil {
		return false
	}
	s.mu.Lock()
	before := len(s.breaks)
	s.breaks = slices.DeleteFunc(s.breaks, func(b *breakpoint) bool { return b.file == at.file && b.Line == at.Line })
	removed := len(s.breaks) < before
	live := s.status == Running || s.status == Stopped
	s.mu.Unlock()
	if removed && live {
		_ = s.sync(s.life, at.file)
	}
	return removed
}

// stopped reads where the program stopped and what it holds there, and then
// says the session is stopped: what waits for a stop sees all of it at once.
func (s *session) stopped(body jsontext.Value) {
	s.capturing.Lock()
	defer s.capturing.Unlock()
	var e struct {
		Reason      string `json:"reason"`
		Description string `json:"description"`
		Text        string `json:"text"`
		Thread      int    `json:"threadId"`
	}
	_ = json.Unmarshal(body, &e)
	if e.Thread == 0 {
		var threads struct {
			Threads []struct {
				ID int `json:"id"`
			} `json:"threads"`
		}
		if err := s.conn.request(s.life, "threads", nil, &threads); err != nil || len(threads.Threads) == 0 {
			return
		}
		e.Thread = threads.Threads[0].ID
	}
	frames, total, err := s.stackOf(e.Thread, seekFrames)
	if err != nil {
		return
	}

	stop := &Stop{Reason: e.Reason, Thread: e.Thread, Frames: []Frame{}, Locals: []Variable{}}
	place := 0
	// At an exception and at a pause the frames on top are the runtime's:
	// the place is the first in the folder's own code.
	if e.Reason == "exception" || e.Reason == "pause" {
		if own := slices.IndexFunc(frames, func(f held) bool { return f.file != "" && !filepath.IsAbs(f.Path) }); own > 0 {
			place = own
		}
	}
	if e.Reason == "exception" {
		stop.Message = strings.TrimSpace(e.Description + ": " + e.Text)
		var info struct {
			ID          string `json:"exceptionId"`
			Description string `json:"description"`
		}
		if s.offers.ExceptionInfo && s.conn.request(s.life, "exceptionInfo", map[string]any{"threadId": e.Thread}, &info) == nil && info.Description != "" {
			stop.Message = strings.Trim(info.ID+": "+info.Description, ": ")
		}
		stop.Message = strings.Trim(stop.Message, ": ")
	}
	if len(frames) > 0 {
		at := frames[place]
		stop.Path, stop.Line, stop.Function, stop.Above = at.Path, at.Line, at.Function, place
		stop.Text = line(at.file, at.Line)
		for _, frame := range frames[place:min(place+frameLimit, len(frames))] {
			stop.Frames = append(stop.Frames, frame.Frame)
		}
		stop.More = total - place - len(stop.Frames)
	}

	s.mu.Lock()
	if s.status != Running {
		s.mu.Unlock()
		return
	}
	s.held, s.total, s.placed, s.thread = frames, total, place, e.Thread
	s.mu.Unlock()
	if len(frames) > 0 {
		stop.Locals, stop.LocalsCut, _ = s.locals(s.life, nil, localLimit, valueBytes)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status == Running {
		s.status, s.stop = Stopped, stop
		s.wake()
	}
}

// stackOf asks for the top frames of a thread, and how many it has.
func (s *session) stackOf(thread, levels int) ([]held, int, error) {
	var answer struct {
		Frames []struct {
			ID     int    `json:"id"`
			Name   string `json:"name"`
			Source source `json:"source"`
			Line   int    `json:"line"`
		} `json:"stackFrames"`
		Total int `json:"totalFrames"`
	}
	err := s.conn.request(s.life, "stackTrace", map[string]any{"threadId": thread, "startFrame": 0, "levels": levels}, &answer)
	if err != nil {
		return nil, 0, err
	}
	frames := make([]held, len(answer.Frames))
	for i, f := range answer.Frames {
		frames[i] = held{id: f.ID, file: f.Source.Path}
		frames[i].Index, frames[i].Function, frames[i].Line = i, f.Name, f.Line
		if f.Source.Path != "" {
			frames[i].Path = s.shown(f.Source.Path)
		}
	}
	return frames, max(answer.Total, len(frames)), nil
}

// frames has the session hold the top frames of its stop, up to limit, and
// answers with how many the thread has.
func (s *session) frames(limit int) (int, error) {
	s.mu.Lock()
	thread, have, total := s.thread, len(s.held), s.total
	s.mu.Unlock()
	if have >= min(limit, total) {
		return total, nil
	}
	frames, total, err := s.stackOf(thread, limit)
	if err != nil {
		return 0, err
	}
	s.mu.Lock()
	s.held, s.total = frames, total
	s.mu.Unlock()
	return total, nil
}

// line is a line of a file as it is now, without the space around it.
func line(file string, number int) string {
	text, err := os.ReadFile(file) //nolint:gosec // G304: a source file the adapter named for a frame.
	if err != nil {
		return ""
	}
	lines := strings.SplitN(string(text), "\n", number+1)
	if number > len(lines) {
		return ""
	}
	found, _ := clipped(strings.TrimSpace(lines[number-1]), textBytes)
	return strings.ToValidUTF8(found, "\uFFFD")
}

// atStop says why a call that reads a stop can't: the program is not
// stopped, or has no such frame.
func (s *session) atStop(frame *int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status != Stopped {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the program is %s, not stopped; debug.pause stops it where it is", s.status)}
	}
	if frame != nil && (*frame < 0 || *frame >= s.total) {
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("frame is %d; the stack has frames 0 to %d", *frame, s.total-1)}
	}
	return nil
}

// frameID is the adapter's ID of a frame of the stop by its index, the
// place's when there is none.
func (s *session) frameID(frame *int) (int, error) {
	s.mu.Lock()
	index := s.placed
	s.mu.Unlock()
	if frame != nil {
		index = *frame
		if _, err := s.frames(index + 1); err != nil {
			return 0, err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if index >= len(s.held) {
		return 0, &api.Error{Code: api.CodeConflict, Message: "the program is not stopped"}
	}
	return s.held[index].id, nil
}

// locals lists the arguments and the local variables of a frame.
func (s *session) locals(ctx context.Context, frame *int, limit, length int) ([]Variable, int, error) {
	frameID, err := s.frameID(frame)
	if err != nil {
		return nil, 0, err
	}
	var scopes struct {
		Scopes []struct {
			Hint      string `json:"presentationHint"`
			Ref       int    `json:"variablesReference"`
			Expensive bool   `json:"expensive"`
		} `json:"scopes"`
	}
	if err := s.conn.request(ctx, "scopes", map[string]any{"frameId": frameID}, &scopes); err != nil {
		return nil, 0, err
	}
	// An adapter marks the scopes that are a frame's own. One that marks
	// none lists the frame's own scope first.
	var refs []int
	for _, scope := range scopes.Scopes {
		if scope.Hint == "arguments" || scope.Hint == "locals" {
			refs = append(refs, scope.Ref)
		}
	}
	if len(refs) == 0 && len(scopes.Scopes) > 0 {
		refs = []int{scopes.Scopes[0].Ref}
	}
	all, cut := []Variable{}, 0
	for _, ref := range refs {
		inside, more, err := s.inside(ctx, ref, limit-len(all), length)
		if err != nil {
			return nil, 0, err
		}
		all, cut = append(all, inside...), cut+more
	}
	return all, cut, nil
}

// inside lists what a scope, a variable or a value holds.
func (s *session) inside(ctx context.Context, ref, limit, length int) ([]Variable, int, error) {
	var answer struct {
		Variables []struct {
			Name  string `json:"name"`
			Type  string `json:"type"`
			Value string `json:"value"`
			Ref   int    `json:"variablesReference"`
		} `json:"variables"`
	}
	if err := s.conn.request(ctx, "variables", map[string]any{"variablesReference": ref}, &answer); err != nil {
		return nil, 0, err
	}
	listed, cut := []Variable{}, 0
	for _, v := range answer.Variables {
		if s.unnamed != nil && s.unnamed.MatchString(v.Name) {
			continue
		}
		if len(listed) >= limit {
			cut++
			continue
		}
		variable := Variable{Name: v.Name, Type: v.Type, Ref: v.Ref}
		variable.Value, variable.Cut = clipped(v.Value, length)
		listed = append(listed, variable)
	}
	return listed, cut, nil
}

// evaluated evaluates expressions in a frame of the stop the session is at.
// It answers with none when the session is not at a stop.
func (s *session) evaluated(ctx context.Context, expressions []string, frame *int, length int) []Value {
	if len(expressions) == 0 || s.atStop(frame) != nil {
		return nil
	}
	frameID, err := s.frameID(frame)
	if err != nil {
		return nil
	}
	values := make([]Value, len(expressions))
	for i, expression := range expressions {
		var answer struct {
			Result string `json:"result"`
			Type   string `json:"type"`
			Ref    int    `json:"variablesReference"`
		}
		values[i].Expression = expression
		err := s.conn.request(ctx, "evaluate", map[string]any{"expression": expression, "frameId": frameID, "context": cmp.Or(s.row.Context, "repl")}, &answer)
		if refused, ok := errors.AsType[*refusedError](err); ok {
			values[i].Error = refused.said
			continue
		}
		if err != nil {
			values[i].Error = err.Error()
			continue
		}
		values[i].Type, values[i].Ref = answer.Type, answer.Ref
		values[i].Value, values[i].Cut = clipped(answer.Result, length)
	}
	return values
}

// resume sends the program on its way, or for pause stops it. With to, it
// first sets a breakpoint there, and answers with why when that did not
// bind: nothing ran then.
func (s *session) resume(ctx context.Context, command string, to *breakParams) (unbound string, err error) {
	s.mu.Lock()
	status, thread := s.status, s.thread
	s.mu.Unlock()
	switch {
	case status == Ended:
		return "", nil
	case command == "pause" && status == Stopped, command == "continue" && status != Stopped && to == nil:
		return "", nil
	case command == "pause":
		if thread == 0 {
			var threads struct {
				Threads []struct {
					ID int `json:"id"`
				} `json:"threads"`
			}
			if err := s.conn.request(ctx, "threads", nil, &threads); err != nil {
				return "", s.gave(err)
			}
			if len(threads.Threads) > 0 {
				thread = threads.Threads[0].ID
			}
		}
		return "", s.gave(s.conn.request(ctx, "pause", map[string]any{"threadId": thread}, nil))
	case status != Stopped:
		return "", &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the program is %s, not stopped; debug.pause stops it where it is", status)}
	}
	if to != nil {
		unset, err := s.place(ctx, *to)
		if err != nil || unset != "" {
			return unset, err
		}
		at, _ := s.breakpointAt(*to)
		s.mu.Lock()
		s.breaks[slices.IndexFunc(s.breaks, func(b *breakpoint) bool { return b.file == at.file && b.Line == at.Line })].passing = true
		s.mu.Unlock()
	}

	// The session runs from before the adapter is told, so that the stop
	// that follows is never taken for the one it is at.
	s.mu.Lock()
	was := s.stop
	s.status, s.stop, s.held = Running, nil, nil
	s.output, s.hits, s.hitsCut = &supervisor.Clip{Head: outputHead, Tail: outputTail}, nil, 0
	s.wake()
	s.mu.Unlock()
	err = s.conn.request(ctx, command, map[string]any{"threadId": thread}, nil)
	if _, refused := errors.AsType[*refusedError](err); refused {
		s.mu.Lock()
		if s.status == Running {
			s.status, s.stop = Stopped, was
			s.wake()
		}
		s.mu.Unlock()
	}
	return "", s.gave(err)
}

// gave writes what the adapter failed a request with as the call's error.
func (s *session) gave(err error) error {
	if refused, ok := errors.AsType[*refusedError](err); ok {
		return &api.Error{Code: api.CodeConflict, Message: refused.Error()}
	}
	if errors.Is(err, errGone) {
		return nil
	}
	return err
}

// settle waits until the program is stopped or the session has ended, and
// says whether over came first.
func (s *session) settle(ctx context.Context, over <-chan time.Time) (timedOut bool, err error) {
	for {
		s.mu.Lock()
		status, changed := s.status, s.changed
		s.mu.Unlock()
		if status == Stopped || status == Ended {
			return false, nil
		}
		select {
		case <-changed:
		case <-over:
			return true, nil
		case <-ctx.Done():
			return false, ctx.Err()
		}
	}
}

// hold keeps the session from ending as idle while a call uses it.
func (s *session) hold() (release func()) {
	s.mu.Lock()
	s.holds++
	s.touched++
	s.mu.Unlock()
	return func() {
		s.mu.Lock()
		s.holds--
		s.touched++
		last, free := s.touched, s.holds == 0
		s.mu.Unlock()
		if !free {
			return
		}
		go func() {
			select {
			case <-s.d.after(idleFor):
			case <-s.gone:
				return
			}
			s.mu.Lock()
			idle := s.touched == last
			s.mu.Unlock()
			if idle {
				s.end(End{Why: Idle})
			}
		}()
	}
}

func (s *session) snapshot() Session {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := Session{
		ID: s.id, Status: s.status, Adapter: s.row.Name, Kind: s.kind, Target: s.shown(s.at), Folder: s.folder, Chat: s.owner,
		Stop: s.stop, Output: s.output.String(), Logged: slices.Clone(s.hits), LoggedCut: s.hitsCut,
	}
	if s.status == Ended {
		now.End = s.ended
	}
	for _, at := range s.breaks {
		if !at.passing {
			now.Breakpoints = append(now.Breakpoints, at.Breakpoint)
		}
	}
	return now
}

// unbound are the breakpoints the adapter was told of and did not bind,
// each named by the first answer after it was set and by none after that.
func (s *session) unbound() []code.Unchecked {
	s.mu.Lock()
	defer s.mu.Unlock()
	var gaps []code.Unchecked
	for _, at := range s.breaks {
		if at.told && !at.Bound && !at.passing && !at.said {
			at.said = true
			gaps = append(gaps, code.Unchecked{What: fmt.Sprintf("%s:%d", at.Path, at.Line), Why: strings.TrimSuffix("did not bind: "+at.Message, ": ")})
		}
	}
	return gaps
}

// lost writes what a call failed with once its session is ending: the
// session has ended, and why.
func (s *session) lost(err error) error {
	if err == nil || !errors.Is(err, errGone) && s.life.Err() == nil {
		return err
	}
	<-s.gone
	_, ended := s.d.find(s.id, s.owner)
	return ended
}

// late says what the program was doing when a call's wait was over.
func (s *session) late(waited time.Duration) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status == Starting {
		return fmt.Sprintf("%s was still launching it after %d s", s.row.Name, int(waited.Seconds()))
	}
	return fmt.Sprintf("still running after %d s", int(waited.Seconds()))
}

// outcome is the session as a call left it, with the answer that says how
// the call ended. late is what the program was doing when the call's wait
// was over, and empty when it stopped or ended in time.
func (s *session) outcome(values []Value, late string) outcome {
	now := s.snapshot()
	answer := code.Answer{State: code.Complete, Provider: now.Adapter}
	if now.End != nil && (now.End.Why == Refused || now.End.Why == Failed) {
		return outcome{Session: &now, Answer: code.Answer{State: code.Unavailable, Provider: now.Adapter, Reason: now.End.Message}}
	}
	answer.Unchecked = s.unbound()
	for _, value := range values {
		if value.Error != "" {
			answer.Unchecked = append(answer.Unchecked, code.Unchecked{What: value.Expression, Why: "not evaluated: " + value.Error})
		}
	}
	if late != "" {
		answer.Unchecked = append(answer.Unchecked, code.Unchecked{What: "the program", Why: late})
	}
	// A session that something other than the call ended, while the call
	// waited for it, did not give the call what it asked for.
	if now.End != nil && slices.Contains([]Why{StoppedByOwner, Idle, RunEnded, ServerStopped}, now.End.Why) {
		answer.Unchecked = append(answer.Unchecked, code.Unchecked{What: "the program", Why: "ended: " + s.d.why(s.id)})
	}
	if len(answer.Unchecked) > 0 {
		answer.State = code.Partial
	}
	return outcome{Session: &now, Values: values, Answer: answer}
}

// end ends the session and everything it started, once, and returns when
// that is done. The adapter is asked to end the program and itself, and what
// is left after stopWithin is killed.
func (s *session) end(why End) {
	s.ending.Do(func() {
		s.mu.Lock()
		if why.Why == Exited {
			why.Code = s.code
		}
		// An adapter that exits once its program has is not one that failed.
		if why.Why == Failed && (s.over || s.code != nil) {
			why = End{Why: Exited, Code: s.code}
		}
		if said := s.said.String(); why.Why == Failed && said != "" && !strings.Contains(why.Message, said) {
			why.Message += "; it said: " + said
		}
		s.ended = &why
		s.mu.Unlock()

		if s.conn != nil {
			asking, cancel := context.WithTimeout(context.Background(), stopWithin)
			_ = s.conn.request(asking, "disconnect", map[string]any{"terminateDebuggee": true}, nil)
			cancel()
		}
		s.cancel()
		if s.conn != nil {
			_ = s.conn.to.Close()
		}
		if s.cmd != nil {
			select {
			case <-s.exited:
			case <-time.After(stopWithin):
			}
			// PIDs in use when the adapter started are sure to be the same
			// processes only for so long.
			if time.Since(s.began) > time.Minute {
				s.tree.Others = nil
			}
			if s.tree.End(stopWithin) == nil {
				s.d.trees.Remove(s.tree.Tag)
				<-s.exited
			}
		}
		if s.tmp != "" {
			_ = os.RemoveAll(s.tmp)
		}

		said := string(why.Why)
		switch why.Why {
		case Exited:
			said = "its program ended"
			if why.Code != nil {
				said = fmt.Sprintf("its program exited with %d", *why.Code)
			}
		case Asked:
			said = "the call that started it answered"
		case StoppedByOwner:
			said = "it was stopped"
		case TimedOut:
			said = "the wait of the call that started it was over"
		case Idle:
			said = fmt.Sprintf("nothing asked it anything for %d minutes", int(idleFor.Minutes()))
		case RunEnded:
			said = "its chat's run ended"
		case ServerStopped:
			said = "the server stopped"
		case Refused, Failed:
			said = why.Message
		}
		s.d.mu.Lock()
		delete(s.d.sessions, s.id)
		s.d.gone = append(s.d.gone, gone{id: s.id, chat: s.chat, why: said})
		if over := len(s.d.gone) - goneKept; over > 0 {
			s.d.gone = slices.Delete(s.d.gone, 0, over)
		}
		s.d.mu.Unlock()

		s.mu.Lock()
		s.status = Ended
		s.wake()
		s.mu.Unlock()
		close(s.gone)
	})
	<-s.gone
}

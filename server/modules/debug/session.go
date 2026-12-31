package debug

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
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

type session struct {
	d            *Debug
	id           string
	chat         string
	owner        *id.Chat
	row          Adapter
	kind         string
	folder       string
	real         string
	at, dir, tmp string

	cmd                                  *exec.Cmd
	tree                                 tree.Tree
	began                                time.Time
	said                                 tail
	offers                               offers
	dial                                 func() (net.Conn, error)
	life                                 context.Context
	cancel                               context.CancelFunc
	begun, exited, gone                  chan struct{}
	ending                               sync.Once
	logged, unnamed, own, chatter, trace *regexp.Regexp
	exit                                 string
	bins                                 []string
	anyway                               bool

	// acting is held by a call while it moves the program or asks about its
	// stop, so that one caller's stop is not another's. A pause and a change
	// of the breakpoints do without it: another caller may be waiting for a
	// stop, for as long as it likes. sending is held while the adapter is
	// told to let the program run or to pause it, so that a pause is never
	// sent ahead of what it is to stop.
	acting, sending    sync.Mutex
	capturing, telling sync.Mutex

	mu             sync.Mutex
	status         Status
	stop           *Stop
	held           []held
	total          int
	placed         int
	halts          int
	unseen, ender  string
	kept           int
	idle           time.Duration
	parts          []*part
	queue          []halt
	current        halt
	last, stepping thread
	asked, excused []thread
	assigned       []assigned
	numbers        map[thread]int
	taking         bool
	stops          []string
	gaps           []code.Unchecked
	code           *int
	over           bool
	refused        string
	ended          *End
	breaks         []*breakpoint
	output         *supervisor.Clip
	hits           []Hit
	hitsCut        int
	printed        record
	hitting        struct {
		from int
		hits []Hit
	}
	had, hadHits int
	marked       []*breakpoint
	partly       map[string]string
	changed      chan struct{}
	listed       struct {
		status Status
		stop   *Stop
	}
	holds   int
	touched int
}

type (
	launching struct {
		folder, at, kind string
		chat             *id.Chat
		dir              string
		args             []string
		breakpoints      []breakParams
		ran              ran
		run              []string
		stops            []string
		anyway           bool
		idle             time.Duration
	}
	part struct {
		*conn
		number      int
		name        string
		initialized chan struct{}
		told, over  bool
	}
	thread struct {
		part *part
		id   int
	}
	halt struct {
		thread
		reason, said string
		all          bool
		on           []int
		hits         []int
	}
	assigned struct {
		thread
		frame int
		Variable
	}
	record struct {
		from int
		text []byte
	}
	held struct {
		Frame
		id    int
		file  string
		async bool
	}
	breakpoint struct {
		Breakpoint
		file                string
		in                  map[*part]bound
		mark                int
		passing, told, said bool
		before              *breakpoint
	}
	offers struct {
		ConfigurationDone bool `json:"supportsConfigurationDoneRequest"`
		Conditions        bool `json:"supportsConditionalBreakpoints"`
		Hits              bool `json:"supportsHitConditionalBreakpoints"`
		Logpoints         bool `json:"supportsLogPoints"`
		ExceptionInfo     bool `json:"supportsExceptionInfoRequest"`
		SetVariable       bool `json:"supportsSetVariable"`
		Filters           []struct {
			Filter      string `json:"filter"`
			Label       string `json:"label"`
			Description string `json:"description"`
			Default     bool   `json:"default"`
		} `json:"exceptionBreakpointFilters"`
	}
	source struct {
		Path string `json:"path,omitzero"`
		Ref  int    `json:"sourceReference,omitzero"`
	}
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

func (d *Debug) start(row Adapter, how Launch, l launching) (*session, error) {
	s := &session{
		d: d, id: name(), owner: l.chat, row: row, kind: l.kind, folder: l.folder, real: l.folder, at: l.at, dir: l.dir,
		tree:  tree.Tree{Tag: uuid.NewV7().String()},
		begun: make(chan struct{}), exited: make(chan struct{}), gone: make(chan struct{}),
		status: Starting, output: &supervisor.Clip{Head: outputHead, Tail: outputTail}, changed: make(chan struct{}),
		numbers: map[thread]int{}, partly: map[string]string{}, bins: l.ran.bins, stops: l.stops, anyway: l.anyway, idle: l.idle,
	}
	if l.chat != nil {
		s.chat = l.chat.String()
	}
	if followed, err := filepath.EvalSymlinks(l.folder); err == nil {
		s.real = followed
	}
	for text, into := range map[string]**regexp.Regexp{row.Logged: &s.logged, row.Unnamed: &s.unnamed, row.Own: &s.own, row.Chatter: &s.chatter, row.Trace: &s.trace} {
		if text != "" {
			*into = regexp.MustCompile(text)
		}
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
	d.stir()

	go func() {
		if failed := s.launch(how, l); failed != nil {
			s.end(*failed)
		}
	}()
	return s, nil
}

func (s *session) breakpointAt(asked breakParams) (*breakpoint, error) {
	file := filepath.FromSlash(asked.Path)
	if !filepath.IsAbs(file) {
		file = filepath.Join(s.folder, file)
	}
	if asked.Line < 1 || asked.Hits < 0 || asked.Path == "" {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a breakpoint is %s:%d with %d hits; give a path, a line from 1 and hits from 1", asked.Path, asked.Line, asked.Hits)}
	}
	at := &breakpoint{file: file, in: map[*part]bound{}}
	at.Path, at.Line, at.Condition, at.Hits, at.Log = s.shown(file), asked.Line, asked.Condition, asked.Hits, asked.Log
	return at, nil
}

func (s *session) shown(file string) string {
	for _, folder := range []string{s.folder, s.real} {
		if rel, err := filepath.Rel(folder, file); err == nil && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return file
}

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
	begun := sync.OnceFunc(func() { close(s.begun) })
	defer begun()

	var err error
	if s.d.scratch != "" {
		if err = os.MkdirAll(s.d.scratch, 0o700); err != nil {
			return failed(err)
		}
	}
	if s.tmp, err = os.MkdirTemp(s.d.scratch, "nyte-debug-"); err != nil {
		return failed(err)
	}
	arguments, err := how.arguments(target{path: s.at, dir: s.dir, folder: s.folder, tmp: s.tmp, args: l.args, run: l.run, ran: l.ran})
	if err != nil {
		return failed(err)
	}
	s.exit = strings.ReplaceAll(s.row.Exit, "{tmp}", s.tmp)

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
	s.cmd.Env = append(os.Environ(), s.d.env.Vars(l.chat)...)
	if len(s.bins) > 0 {
		s.cmd.Env = append(s.cmd.Env, "PATH="+strings.Join(append(s.bins, s.d.path(l.chat)), string(os.PathListSeparator)))
	}
	for name, value := range s.row.Env {
		s.cmd.Env = append(s.cmd.Env, name+"="+value)
	}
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
	begun()
	go func() {
		_ = s.cmd.Wait()
		close(s.exited)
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
	case Listens, Serves:
		network, address := "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
		if s.row.Reach == Serves {
			network, address = "unix", socket
		}
		s.dial = func() (net.Conn, error) { return (&net.Dialer{}).DialContext(s.life, network, address) }
		for from == nil {
			dialed, err := s.dial()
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
	first := s.join(from, to, "")
	if err = s.initialize(first, &s.offers); err != nil {
		return failed(err)
	}
	if s.stops == nil {
		if s.stops = s.row.Stops; s.stops == nil {
			for _, filter := range s.offers.Filters {
				if filter.Default {
					s.stops = append(s.stops, filter.Filter)
				}
			}
		}
	}
	if lacks := s.lacksFilter(s.stops); lacks != "" {
		return &End{Why: Refused, Message: lacks}
	}
	pending, err := s.begin(first, "launch", arguments)
	if err != nil {
		return failed(err)
	}
	if s.life.Err() != nil {
		return nil
	}
	s.mu.Lock()
	s.taking = true
	for _, at := range s.breaks {
		if lacks := s.lacks(at); lacks != "" {
			s.mu.Unlock()
			return &End{Why: Refused, Message: lacks}
		}
	}
	s.mu.Unlock()
	if err = s.tell(s.life, first); err != nil {
		return failed(err)
	}
	s.mu.Lock()
	if !s.row.Lazy && !s.anyway && len(s.breaks) > 0 && !slices.ContainsFunc(s.breaks, func(b *breakpoint) bool { return b.Bound }) {
		why := make([]string, len(s.breaks))
		for i, at := range s.breaks {
			why[i] = fmt.Sprintf("%s:%d did not bind (%s)", at.Path, at.Line, at.Message)
		}
		s.output = &supervisor.Clip{Head: outputHead, Tail: outputTail}
		s.mu.Unlock()
		return &End{Why: Refused, Message: strings.Join(why, "; ") + "; the program was not run"}
	}
	s.mu.Unlock()
	if err = s.filter(first); err != nil {
		return failed(err)
	}

	s.mu.Lock()
	s.status, s.output = Running, &supervisor.Clip{Head: outputHead, Tail: outputTail}
	s.wake()
	s.mu.Unlock()
	if err = s.run(first, pending); err != nil {
		return failed(err)
	}
	return nil
}

func (s *session) join(from io.Reader, to io.WriteCloser, name string) *part {
	p := &part{conn: connect(s.row.Name, to), name: name, initialized: make(chan struct{})}
	s.mu.Lock()
	p.number = len(s.parts)
	s.parts = append(s.parts, p)
	s.mu.Unlock()
	p.read(from, func(m message) { s.receive(p, m) })
	return p
}

func (s *session) initialize(p *part, offers *offers) error {
	return p.request(s.life, "initialize", map[string]any{
		"clientID": "nyte", "clientName": "Nyte", "adapterID": s.row.Name,
		"linesStartAt1": true, "columnsStartAt1": true, "pathFormat": "path", "supportsVariableType": true,
		"supportsStartDebuggingRequest": s.dial != nil,
	}, offers)
}

func (s *session) begin(p *part, request string, arguments any) (pending chan message, err error) {
	if pending, err = p.ask(request, arguments); err != nil {
		return nil, err
	}
	for {
		select {
		case <-p.initialized:
			return pending, nil
		case m := <-pending:
			if err := p.answered(m, nil); err != nil {
				return nil, err
			}
			pending = nil
		case <-p.done:
			return nil, errGone
		case <-s.life.Done():
			return nil, nil
		}
	}
}

func (s *session) filter(p *part) error {
	s.mu.Lock()
	stops := append([]string{}, s.stops...)
	s.mu.Unlock()
	return p.request(s.life, "setExceptionBreakpoints", map[string]any{"filters": stops}, nil)
}

func (s *session) lacksFilter(stops []string) string {
	has := make([]string, len(s.offers.Filters))
	for i, filter := range s.offers.Filters {
		has[i] = filter.Filter
	}
	for _, name := range stops {
		if !slices.Contains(has, name) {
			return fmt.Sprintf("%s has no exceptions %s to stop at: it has %s", s.row.Name, name, cmp.Or(strings.Join(has, ", "), "none"))
		}
	}
	return ""
}

func (s *session) run(p *part, pending chan message) error {
	if s.offers.ConfigurationDone {
		if err := p.request(s.life, "configurationDone", nil, nil); err != nil {
			return err
		}
	}
	if pending == nil {
		return nil
	}
	select {
	case m := <-pending:
		return p.answered(m, nil)
	case <-p.done:
	case <-s.life.Done():
	}
	return nil
}

func (s *session) branch(parent *part, asked message) {
	var child struct {
		Request       string         `json:"request"`
		Configuration jsontext.Value `json:"configuration"`
	}
	_ = json.Unmarshal(asked.Arguments, &child)
	var named struct {
		Name string `json:"name"`
	}
	_ = json.Unmarshal(child.Configuration, &named)
	named.Name = cmp.Or(named.Name, "a child session")

	answer := message{Type: "response", RequestSeq: asked.Seq, Command: asked.Command, Success: true}
	dialed, err := s.dial()
	if err != nil {
		answer.Success, answer.Message = false, err.Error()
	}
	_ = parent.send(answer, nil)
	if err == nil {
		p := s.join(dialed, dialed, named.Name)
		go func() {
			<-p.done
			s.broke(p)
		}()
		if err = s.debug(p, child.Request, child.Configuration); err != nil {
			_ = p.to.Close()
		}
	}
	if err != nil && s.life.Err() == nil {
		s.mu.Lock()
		s.gaps = append(s.gaps, code.Unchecked{What: named.Name, Why: "not debugged: " + err.Error()})
		s.mu.Unlock()
	}
}

func (s *session) debug(p *part, request string, configuration jsontext.Value) error {
	var offers offers
	if err := s.initialize(p, &offers); err != nil {
		return err
	}
	pending, err := s.begin(p, request, configuration)
	if err != nil || s.life.Err() != nil {
		return err
	}
	if err := s.tell(s.life, p); err != nil {
		return err
	}
	if err := s.filter(p); err != nil {
		return err
	}
	return s.run(p, pending)
}

func (s *session) broke(p *part) {
	s.mu.Lock()
	if !p.over && p.told && s.ended == nil {
		s.gaps = append(s.gaps, code.Unchecked{What: p.name, Why: "its debug session broke off before it said that it ended"})
	}
	s.mu.Unlock()
	s.left(p)
}

func (s *session) left(p *part) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p.over {
		return
	}
	p.over = true
	_ = p.to.Close()
	s.queue = slices.DeleteFunc(s.queue, func(h halt) bool { return h.part == p })
	if s.stepping.part == p {
		s.stepping = thread{}
	}
	switch {
	case s.status != Stopped || s.ended != nil:
	case s.current.part == p:
		s.status, s.stop, s.held = Running, nil, nil
	default:
		s.stop = s.stop.waiting(len(s.queue))
	}
	s.wake()
	go s.surface()
}

func (s *session) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
	if s.listed.status != s.status || s.listed.stop != s.stop {
		s.listed.status, s.listed.stop = s.status, s.stop
		s.d.stir()
	}
}

func (s *session) receive(p *part, m message) {
	if m.Type == "request" {
		if m.Command == "startDebugging" && s.dial != nil {
			go s.branch(p, m)
			return
		}
		_ = p.send(message{Type: "response", RequestSeq: m.Seq, Command: m.Command, Message: "nyte does not do " + m.Command}, nil)
		if m.Command == "startDebugging" || m.Command == "runInTerminal" {
			s.mu.Lock()
			s.refused = fmt.Sprintf("%s asked its client for %s, which Nyte does not do", s.row.Name, m.Command)
			s.mu.Unlock()
			go s.end(End{Why: Refused})
		}
		return
	}
	switch m.Event {
	case "initialized":
		s.mu.Lock()
		select {
		case <-p.initialized:
		default:
			close(p.initialized)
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
		s.wrote(e.Category, e.Output, e.Source.Path, e.Line)
	case "breakpoint":
		var e struct {
			Breakpoint bound `json:"breakpoint"`
		}
		_ = json.Unmarshal(m.Body, &e)
		s.mu.Lock()
		for _, at := range s.breaks {
			if was, ok := at.in[p]; ok && was.ID != nil && e.Breakpoint.ID != nil && *was.ID == *e.Breakpoint.ID {
				s.bind(at, p, e.Breakpoint)
				s.wake()
			}
		}
		s.mu.Unlock()
	case "thread":
		var e struct {
			Reason string `json:"reason"`
			Thread int    `json:"threadId"`
		}
		_ = json.Unmarshal(m.Body, &e)
		t := thread{part: p, id: e.Thread}
		switch e.Reason {
		case "started":
			s.mu.Lock()
			s.number(t)
			s.mu.Unlock()
		case "exited":
			s.mu.Lock()
			if s.stepping == t {
				s.stepping = thread{}
			}
			if s.last == t {
				s.last = thread{}
			}
			s.mu.Unlock()
			s.passed(halt{thread: t})
		}
	case "continued":
		var e struct {
			Thread int   `json:"threadId"`
			All    *bool `json:"allThreadsContinued"`
		}
		_ = json.Unmarshal(m.Body, &e)
		s.passed(halt{part: p, id: e.Thread, all: e.All == nil || *e.All})
	case "stopped":
		s.stopped(p, m.Body)
	case "exited":
		var e struct {
			Code int `json:"exitCode"`
		}
		_ = json.Unmarshal(m.Body, &e)
		s.mu.Lock()
		s.code = &e.Code
		s.mu.Unlock()
	case "terminated":
		if p.number > 0 {
			s.left(p)
			return
		}
		s.mu.Lock()
		s.over = true
		s.mu.Unlock()
		go s.end(End{Why: Exited})
	}
}

func (s *session) wrote(category, text, file string, line int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if category != "stdout" && category != "stderr" {
		return
	}
	if s.ended != nil && s.ended.Why != Exited {
		return
	}
	defer s.wake()
	if s.chatter != nil {
		text = s.chatter.ReplaceAllString(text, "")
	}
	if s.row.Marks {
		s.print(s.unmarked(category, text))
		return
	}
	if file != "" && slices.ContainsFunc(s.breaks, func(b *breakpoint) bool {
		return b.Log != "" && b.Path == s.shown(file) && (b.Line == line || b.Moved == line)
	}) {
		s.hit(s.shown(file), line, text)
		return
	}
	s.print(text)
}

func (s *session) print(text string) {
	_, _ = s.output.Write([]byte(text))
	if s.status != Starting {
		s.printed.add(text)
	}
}

func (s *session) hit(path string, line int, text string) {
	text = strings.TrimRight(text, "\r\n")
	if s.logged != nil {
		text = s.logged.ReplaceAllString(text, "")
	}
	hit := Hit{Path: path, Line: line}
	hit.Text, hit.Cut = clipped(text, hitBytes)
	if s.hitting.hits = append(s.hitting.hits, hit); len(s.hitting.hits) > hitsKept {
		s.hitting.hits, s.hitting.from = s.hitting.hits[1:], s.hitting.from+1
	}
	if len(s.hits) == hitLimit {
		s.hitsCut++
		return
	}
	s.hits = append(s.hits, hit)
}

func (r *record) add(text string) {
	r.text = append(r.text, text...)
	if over := len(r.text) - printedLimit; over > 0 {
		for over < len(r.text) && !utf8.RuneStart(r.text[over]) {
			over++
		}
		r.text, r.from = slices.Delete(r.text, 0, over), r.from+over
	}
}

func (r *record) since(place int) (from int, text string) {
	from = min(max(place, r.from), r.from+len(r.text))
	return from, strings.ToValidUTF8(string(r.text[from-r.from:]), "\uFFFD")
}

func (s *session) mark(number int) string {
	if number == 0 {
		return "</nyte " + s.id + ">"
	}
	return fmt.Sprintf("<nyte %s %d>", s.id, number)
}

func (s *session) unmarked(stream, text string) string {
	text = s.partly[stream] + text
	delete(s.partly, stream)
	opens := "<nyte " + s.id + " "
	var rest strings.Builder
	for {
		start := strings.Index(text, opens)
		if start < 0 {
			break
		}
		inside, after, closed := strings.Cut(text[start+len(opens):], s.mark(0))
		if !closed {
			if len(text)-start < printedLimit {
				_, _ = rest.WriteString(text[:start])
				s.partly[stream] = text[start:]
				return rest.String()
			}
			break
		}
		number, message, _ := strings.Cut(inside, ">")
		_, _ = rest.WriteString(text[:start])
		if n, err := strconv.Atoi(number); err == nil && n > 0 && n <= len(s.marked) {
			at := s.marked[n-1]
			at.Bound, at.Message = true, ""
			s.hit(at.Path, cmp.Or(at.Moved, at.Line), broken.ReplaceAllString(message, " "))
		}
		text = strings.TrimPrefix(after, "\n")
	}
	for held := min(len(opens)-1, len(text)); held > 0; held-- {
		if strings.HasSuffix(text, opens[:held]) {
			s.partly[stream] = text[len(text)-held:]
			text = text[:len(text)-held]
			break
		}
	}
	_, _ = rest.WriteString(text)
	return rest.String()
}

var broken = regexp.MustCompile(`\s*\n\s*`)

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

type bound struct {
	ID       *int   `json:"id"`
	Verified bool   `json:"verified"`
	Message  string `json:"message"`
	Line     int    `json:"line"`
}

func (s *session) bind(b *breakpoint, in *part, answer bound) {
	b.in[in] = answer
	b.Bound, b.Message, b.Moved = false, "", 0
	for _, p := range s.parts {
		said, ok := b.in[p]
		switch {
		case !ok:
		case said.Verified:
			b.Bound, b.Message = true, ""
			if said.Line != 0 && said.Line != b.Line {
				b.Moved = said.Line
			}
			return
		case s.row.Lazy:
			b.Message = "no code at the line in what has loaded so far"
		case b.Message == "":
			b.Message = said.Message
		}
	}
}

func (s *session) sync(ctx context.Context, file string) error {
	s.telling.Lock()
	defer s.telling.Unlock()
	s.mu.Lock()
	parts := slices.DeleteFunc(slices.Clone(s.parts), func(p *part) bool { return !p.told || p.over })
	s.mu.Unlock()
	for _, p := range parts {
		if err := s.set(ctx, p, file); err != nil && (p.number == 0 || !errors.Is(err, errGone)) {
			return err
		}
	}
	return nil
}

func (s *session) tell(ctx context.Context, p *part) error {
	s.telling.Lock()
	defer s.telling.Unlock()
	s.mu.Lock()
	p.told = true
	files := []string{}
	for _, at := range s.breaks {
		if !slices.Contains(files, at.file) {
			files = append(files, at.file)
		}
	}
	s.mu.Unlock()
	for _, file := range files {
		if err := s.set(ctx, p, file); err != nil {
			return err
		}
	}
	return nil
}

// set tells a part the breakpoints of one file, all of them each time, as
// the protocol has it, and takes what it says of each.
func (s *session) set(ctx context.Context, p *part, file string) error {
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
		if at.Log != "" && s.row.Marks {
			if at.mark == 0 {
				s.marked = append(s.marked, at)
				at.mark = len(s.marked)
			}
			line.LogMessage = s.mark(at.mark) + at.Log + s.mark(0)
		}
		in, lines = append(in, at), append(lines, line)
	}
	s.mu.Unlock()

	var answer struct {
		Breakpoints []bound `json:"breakpoints"`
	}
	err := p.request(ctx, "setBreakpoints", map[string]any{"source": source{Path: file}, "breakpoints": lines}, &answer)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, at := range in {
		at.told = true
		if i < len(answer.Breakpoints) {
			s.bind(at, p, answer.Breakpoints[i])
		}
	}
	s.wake()
	return nil
}

func (s *session) lacks(at *breakpoint) string {
	switch {
	case at.Condition != "" && !s.offers.Conditions:
		return s.row.Name + " does not offer conditions on breakpoints"
	case at.Hits > 0 && !s.offers.Hits:
		return s.row.Name + " does not offer hit counts on breakpoints"
	case at.Log != "" && !s.offers.Logpoints:
		return s.row.Name + " does not offer logpoints"
	case at.Log != "" && !s.row.Places && !s.row.Marks:
		return s.row.Name + "'s row does not say its logpoint hits carry their place, so they can't be told from what the program prints"
	}
	return ""
}

func (s *session) place(ctx context.Context, at *breakpoint) (unset string, err error) {
	s.mu.Lock()
	taking := s.taking
	if s.status == Ended {
		s.mu.Unlock()
		return "", &api.Error{Code: api.CodeConflict, Message: "the session has ended"}
	}
	if taking {
		if lacks := s.lacks(at); lacks != "" {
			s.mu.Unlock()
			return lacks, nil
		}
	}
	was := slices.IndexFunc(s.breaks, func(b *breakpoint) bool { return b.file == at.file && b.Line == at.Line })
	var replaced *breakpoint
	switch {
	case was >= 0:
		replaced = s.breaks[was]
		if at.passing {
			at.before = replaced
		}
		s.breaks[was] = at
	case len(s.breaks) >= breakLimit:
		s.mu.Unlock()
		return "", &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the session has %d breakpoints, the most it may have", breakLimit)}
	default:
		s.breaks = append(s.breaks, at)
	}
	s.mu.Unlock()
	if !taking {
		return "", nil
	}
	if err := s.sync(ctx, at.file); err != nil {
		return "", err
	}
	s.mu.Lock()
	unbound, said := !at.Bound && !s.row.Lazy, at.Message
	if unbound {
		at.before = replaced
	}
	s.mu.Unlock()
	if !unbound {
		return "", nil
	}
	s.displace(at)
	return fmt.Sprintf("%s:%d did not bind (%s)", at.Path, at.Line, said), nil
}

func (s *session) displace(at *breakpoint) {
	s.mu.Lock()
	was := slices.Index(s.breaks, at)
	switch {
	case was < 0:
	case at.before != nil:
		s.breaks[was] = at.before
	default:
		s.breaks = slices.Delete(s.breaks, was, was+1)
	}
	live := s.taking && s.status != Ended
	s.mu.Unlock()
	if was >= 0 && live {
		_ = s.sync(s.life, at.file)
	}
}

func (s *session) arrive() {
	s.mu.Lock()
	passing := slices.DeleteFunc(slices.Clone(s.breaks), func(b *breakpoint) bool { return !b.passing })
	s.mu.Unlock()
	for _, at := range passing {
		s.displace(at)
	}
}

func (s *session) unplace(asked breakParams) bool {
	at, err := s.breakpointAt(asked)
	if err != nil {
		return false
	}
	s.mu.Lock()
	was := slices.IndexFunc(s.breaks, func(b *breakpoint) bool { return b.file == at.file && b.Line == at.Line })
	if was >= 0 && s.breaks[was].passing {
		defer s.mu.Unlock()
		had := s.breaks[was].before != nil
		s.breaks[was].before = nil
		return had
	}
	if was >= 0 {
		at = s.breaks[was]
	}
	s.mu.Unlock()
	if was >= 0 {
		s.displace(at)
	}
	return was >= 0
}

func (s *session) stopped(p *part, body jsontext.Value) {
	var e struct {
		Reason      string `json:"reason"`
		Description string `json:"description"`
		Text        string `json:"text"`
		Thread      *int   `json:"threadId"`
		All         bool   `json:"allThreadsStopped"`
		Hits        []int  `json:"hitBreakpointIds"`
	}
	_ = json.Unmarshal(body, &e)
	h := halt{part: p, id: -1, reason: e.Reason, said: strings.Trim(strings.TrimSpace(e.Description+": "+e.Text), ": "), all: e.All, hits: e.Hits}
	if e.Thread != nil {
		h.id = *e.Thread
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	excused := slices.Contains(s.excused, h.thread)
	s.excused = slices.DeleteFunc(s.excused, func(t thread) bool { return t == h.thread })
	switch {
	case excused && h.reason == "pause":
		go s.release(h.thread)
	case s.status == Stopped && s.current.stops(h.thread):
	default:
		s.queue = slices.DeleteFunc(s.queue, func(q halt) bool { return q.thread == h.thread })
		if s.status == Running && s.current.thread == h.thread {
			s.current = halt{}
		}
		s.queue = append(s.queue, h)
		if s.status == Stopped {
			s.stop = s.stop.waiting(len(s.queue))
			s.wake()
		}
		go s.surface()
	}
}

func (h halt) stops(t thread) bool {
	return h.thread == t || h.all && h.part == t.part && !slices.Contains(h.on, t.id)
}

func (s *session) passed(from halt) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended != nil {
		return
	}
	left := func(h halt) halt {
		switch {
		case h.part != from.part:
			return h
		case from.all, h.thread == from.thread && !h.all:
			return halt{}
		case h.thread == from.thread:
			h = halt{part: h.part, id: -1, reason: "pause", all: true, on: h.on}
		}
		h.on = append(slices.Clip(h.on), from.id)
		return h
	}
	at := s.current
	s.current = left(at)
	for i, h := range s.queue {
		s.queue[i] = left(h)
	}
	if s.current.thread != at.thread {
		s.queue = slices.Insert(s.queue, 0, s.current)
		s.current = halt{}
	}
	s.queue = slices.DeleteFunc(s.queue, func(h halt) bool { return h.part == nil })
	if s.status == Stopped {
		s.stop = s.stop.waiting(len(s.queue))
		if s.current.part == nil {
			s.status, s.stop, s.held, s.assigned = Running, nil, nil, nil
		}
		s.wake()
	}
	go s.surface()
}

func (s *session) release(t thread) {
	_ = t.part.request(s.life, "continue", map[string]any{"threadId": t.id}, nil)
}

func (s *session) surface() {
	s.capturing.Lock()
	defer s.capturing.Unlock()
	for {
		s.mu.Lock()
		next := -1
		if s.status == Running {
			next = slices.IndexFunc(s.queue, func(h halt) bool { return s.stepping.part == nil || h.stops(s.stepping) })
		}
		if next < 0 {
			s.mu.Unlock()
			return
		}
		h := s.queue[next]
		s.queue = slices.Delete(s.queue, next, next+1)
		s.current = h
		s.mu.Unlock()
		if s.capture(h) {
			return
		}
	}
}

func (s *session) capture(h halt) (madeStop bool) {
	if h.id < 0 {
		threads, err := s.threadsOf(h.part)
		s.mu.Lock()
		at := slices.IndexFunc(threads, func(t listed) bool { return !slices.Contains(s.current.on, t.ID) })
		if s.current.thread != h.thread || err == nil && len(threads) > 0 && at < 0 {
			s.mu.Unlock()
			return false
		}
		if at >= 0 {
			h.id = threads[at].ID
			s.current.id = h.id
		}
		s.mu.Unlock()
	}
	var gaps []code.Unchecked
	frames, total, err := s.stackOf(h.thread, seekFrames)
	if errors.Is(err, errGone) || s.life.Err() != nil {
		return false
	}
	if err != nil {
		gaps = append(gaps, code.Unchecked{What: "the stack", Why: "not read: " + err.Error()})
	}

	stop := &Stop{Reason: h.reason, Child: h.part.name, Frames: []Frame{}, Locals: []Variable{}}
	place := 0
	if h.reason == "exception" || h.reason == "pause" {
		place = ownFrame(frames)
	}
	if h.reason == "exception" {
		stop.Message = h.said
		var info struct {
			ID          string `json:"exceptionId"`
			Description string `json:"description"`
			Details     struct {
				Trace string `json:"stackTrace"`
			} `json:"details"`
		}
		if s.offers.ExceptionInfo && h.part.request(s.life, "exceptionInfo", map[string]any{"threadId": h.id}, &info) == nil && info.ID+info.Description != "" {
			stop.Message = strings.Trim(info.ID+": "+info.Description, ": ")
		}
		if s.trace != nil && (len(frames) == 0 || !frames[place].own()) {
			s.thrown(stop, info.Details.Trace)
		}
	}
	if len(frames) > 0 && stop.Unwound {
		stop.More = total
	} else if len(frames) > 0 {
		at := frames[place]
		stop.Path, stop.Line, stop.Function, stop.Above = at.Path, at.Line, at.Function, place
		stop.Text = line(at.file, at.Line)
		for _, frame := range frames[place:min(place+frameLimit, len(frames))] {
			stop.Frames = append(stop.Frames, frame.Frame)
		}
		stop.More = total - place - len(stop.Frames)
	}

	s.mu.Lock()
	if !s.reading(h) {
		s.mu.Unlock()
		return false
	}
	s.held, s.total, s.placed, s.last = frames, total, place, h.thread
	stop.Thread = s.number(h.thread)
	s.mu.Unlock()
	if len(frames) > 0 && !stop.Unwound {
		stop.Locals, stop.LocalsCut, err = s.locals(s.life, h.thread, nil, localLimit, valueBytes)
		if errors.Is(err, errGone) || s.life.Err() != nil {
			return false
		}
		if err != nil {
			gaps = append(gaps, code.Unchecked{What: "the local variables", Why: "not read: " + err.Error()})
		}
	}

	s.arrive()

	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.reading(h) {
		return false
	}
	for _, b := range s.breaks {
		if was, ok := b.in[h.part]; ok && was.ID != nil && !was.Verified && slices.Contains(h.hits, *was.ID) && len(frames) > 0 {
			was.Verified, was.Line = true, frames[0].Line
			s.bind(b, h.part, was)
		}
	}
	s.stepping = thread{}
	for _, t := range s.asked {
		if t == h.thread {
			continue
		}
		waits := slices.IndexFunc(s.queue, func(q halt) bool { return q.thread == t && q.reason == "pause" })
		if waits < 0 {
			s.excused = append(s.excused, t)
			continue
		}
		s.queue = slices.Delete(s.queue, waits, waits+1)
		go s.release(t)
	}
	s.asked = nil
	s.gaps = append(s.gaps, gaps...)
	s.halts++
	stop.Number = s.halts
	s.status, s.stop = Stopped, stop.waiting(len(s.queue))
	s.had, s.hadHits = s.reached()
	s.wake()
	return true
}

func (s *session) reading(h halt) bool {
	return s.status == Running && !h.part.over && s.current.thread == h.thread
}

func (s *Stop) waiting(others int) *Stop {
	now := *s
	now.Waiting = others
	return &now
}

func ownFrame(frames []held) int {
	if at := slices.IndexFunc(frames, func(f held) bool { return f.async }); at >= 0 {
		frames = frames[:at]
	}
	return max(0, slices.IndexFunc(frames, held.own))
}

func (f held) own() bool { return f.Path != "" && !filepath.IsAbs(f.Path) && !f.Library }

func (s *session) thrown(stop *Stop, trace string) {
	for _, found := range s.trace.FindAllStringSubmatch(trace, -1) {
		group := func(name string) string { return found[s.trace.SubexpIndex(name)] }
		file := group("path")
		if at, isURL := strings.CutPrefix(file, "file://"); isURL {
			file, _ = url.PathUnescape(at)
		}
		number, _ := strconv.Atoi(group("line"))
		if shown := s.shown(file); !filepath.IsAbs(shown) {
			stop.Path, stop.Line, stop.Function, stop.Text, stop.Unwound = shown, number, cmp.Or(group("function"), "<anonymous>"), line(file, number), true
			return
		}
	}
}

func (s *session) number(t thread) int {
	if known, ok := s.numbers[t]; ok {
		return known
	}
	taken := func(n int) bool {
		for _, other := range s.numbers {
			if other == n {
				return true
			}
		}
		return false
	}
	n := max(t.id, 1)
	for len(s.parts) > 1 && taken(n) {
		n++
	}
	s.numbers[t] = n
	return n
}

type listed struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

func (s *session) threadsOf(p *part) ([]listed, error) {
	var answer struct {
		Threads []listed `json:"threads"`
	}
	err := p.request(s.life, "threads", nil, &answer)
	return answer.Threads, err
}

func (s *session) stackOf(t thread, levels int) ([]held, int, error) {
	var answer struct {
		Frames []struct {
			ID     int    `json:"id"`
			Name   string `json:"name"`
			Source source `json:"source"`
			Line   int    `json:"line"`
			Hint   string `json:"presentationHint"`
		} `json:"stackFrames"`
		Total int `json:"totalFrames"`
	}
	err := t.part.request(s.life, "stackTrace", map[string]any{"threadId": t.id, "startFrame": 0, "levels": levels}, &answer)
	if err != nil {
		return nil, 0, err
	}
	frames := make([]held, len(answer.Frames))
	for i, f := range answer.Frames {
		frames[i] = held{id: f.ID, file: f.Source.Path, async: f.Hint == "label"}
		// The protocol has an adapter send 0 for a frame without a line.
		frames[i].Index, frames[i].Function, frames[i].Line = i, f.Name, max(f.Line, 0)
		if f.Source.Ref != 0 && !filepath.IsAbs(f.Source.Path) {
			frames[i].file, frames[i].Line = "", 0
		}
		if frames[i].file != "" {
			frames[i].Path = s.shown(f.Source.Path)
			frames[i].Library = f.Hint != "" && f.Hint != "normal" && !filepath.IsAbs(frames[i].Path)
		}
	}
	return frames, max(answer.Total, len(frames)), nil
}

func (s *session) frames(t thread, limit int) (frames []held, total, place int, err error) {
	s.mu.Lock()
	current := t == s.current.thread
	frames, total, place = s.held, s.total, s.placed
	s.mu.Unlock()
	if current && len(frames) > 0 && len(frames) >= min(limit, total) {
		return frames, total, place, nil
	}
	if frames, total, err = s.stackOf(t, max(limit, seekFrames)); err != nil {
		return nil, 0, 0, err
	}
	if !current {
		return frames, total, ownFrame(frames), nil
	}
	s.mu.Lock()
	s.held, s.total = frames, total
	s.mu.Unlock()
	return frames, total, place, nil
}

func line(file string, number int) string {
	text, err := os.ReadFile(file) //nolint:gosec // G304: a source file the adapter named for a frame.
	if err != nil {
		return ""
	}
	lines := strings.SplitN(string(text), "\n", number+1)
	if number < 1 || number > len(lines) {
		return ""
	}
	found, _ := clipped(strings.TrimSpace(lines[number-1]), textBytes)
	return strings.ToValidUTF8(found, "\uFFFD")
}

func (s *session) atStop(on *int) (thread, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status != Stopped {
		return thread{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the program is %s, not stopped; debug.pause stops it where it is", s.status)}
	}
	if on == nil {
		return s.current.thread, nil
	}
	for t, number := range s.numbers {
		if number != *on || t.part.over {
			continue
		}
		if !s.halted(t) {
			return thread{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the thread %d is running, not stopped", *on)}
		}
		return t, nil
	}
	return thread{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("the program has no thread %d; debug.threads has the ones there are", *on)}
}

func (s *session) about(stop *int, chat *id.Chat) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := "it is running now"
	if s.status == Stopped {
		now = "it is stopped now"
		if s.stop.Path != "" {
			at := fmt.Sprintf("%s:%d", s.stop.Path, s.stop.Line)
			if s.stop.Line == 0 {
				at = s.stop.Path + ", with no line,"
			}
			now += fmt.Sprintf(" at %s in %s", at, s.stop.Function)
		}
		now += " on " + s.stop.Reason
	}
	if chat != nil && s.unseen != "" {
		did := s.unseen
		s.unseen = ""
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the owner %s since this chat's last call for it: %s. Nothing was done; ask again to go on from there", did, now)}
	}
	if stop != nil && (s.status != Stopped || s.stop.Number != *stop) {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the program is not at its stop %d any more: %s. Nothing was done", *stop, now)}
	}
	return nil
}

func (s *session) touch(chat *id.Chat, did string) (undo func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	was := s.unseen
	if chat == nil && s.chat != "" {
		s.unseen = did
	}
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.unseen = was
	}
}

func (s *session) seen(chat *id.Chat) {
	if chat == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.unseen = ""
}

func (s *session) halted(t thread) bool {
	return s.current.stops(t) || slices.ContainsFunc(s.queue, func(h halt) bool { return h.stops(t) })
}

func (s *session) frameID(t thread, frame *int) (int, error) {
	asked := 0
	if frame != nil {
		asked = max(*frame, 0)
	}
	frames, total, index, err := s.frames(t, asked+1)
	if err != nil {
		return 0, err
	}
	if len(frames) == 0 {
		return 0, &api.Error{Code: api.CodeConflict, Message: "the thread has no frames"}
	}
	if frame != nil {
		index = *frame
	}
	if index < 0 || index >= len(frames) {
		return 0, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("frame is %d; the stack has frames 0 to %d", index, total-1)}
	}
	return frames[index].id, nil
}

func (s *session) scopes(ctx context.Context, t thread, frame *int) (refs []int, frameID int, err error) {
	if frameID, err = s.frameID(t, frame); err != nil {
		return nil, 0, err
	}
	var scopes struct {
		Scopes []struct {
			Name string `json:"name"`
			Hint string `json:"presentationHint"`
			Ref  int    `json:"variablesReference"`
		} `json:"scopes"`
	}
	if err := t.part.request(ctx, "scopes", map[string]any{"frameId": frameID}, &scopes); err != nil {
		return nil, 0, err
	}
	for _, scope := range scopes.Scopes {
		if scope.Hint == "arguments" || scope.Hint == "locals" {
			refs = append(refs, scope.Ref)
			if s.own != nil && s.own.MatchString(scope.Name) {
				break
			}
		}
	}
	if len(refs) == 0 && len(scopes.Scopes) > 0 {
		refs = []int{scopes.Scopes[0].Ref}
	}
	return refs, frameID, nil
}

func (s *session) locals(ctx context.Context, t thread, frame *int, limit, length int) ([]Variable, int, error) {
	refs, frameID, err := s.scopes(ctx, t, frame)
	if err != nil {
		return nil, 0, err
	}
	all, cut := []Variable{}, 0
	for _, ref := range refs {
		inside, more, err := s.inside(ctx, t.part, ref, limit-len(all), length)
		if err != nil {
			return nil, 0, err
		}
		all, cut = append(all, inside...), cut+more
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, now := range s.assigned {
		if at := slices.IndexFunc(all, func(v Variable) bool { return v.Name == now.Name }); at >= 0 && now.thread == t && now.frame == frameID {
			all[at] = now.Variable
			all[at].Value, all[at].Cut = clipped(now.Value, length)
		}
	}
	return all, cut, nil
}

func (p *part) ref(own int) int {
	if own == 0 {
		return 0
	}
	return p.number<<32 | own
}

func (s *session) refers(ref int) (*part, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if n := ref >> 32; n >= 0 && n < len(s.parts) && !s.parts[n].over {
		return s.parts[n], ref & (1<<32 - 1), nil
	}
	return nil, 0, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("nothing has the ref %d now", ref)}
}

func (s *session) inside(ctx context.Context, p *part, ref, limit, length int) ([]Variable, int, error) {
	var answer struct {
		Variables []struct {
			Name  string `json:"name"`
			Type  string `json:"type"`
			Value string `json:"value"`
			Ref   int    `json:"variablesReference"`
		} `json:"variables"`
	}
	if err := p.request(ctx, "variables", map[string]any{"variablesReference": ref}, &answer); err != nil {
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
		variable := Variable{Name: v.Name, Type: v.Type, Ref: p.ref(v.Ref)}
		variable.Value, variable.Cut = clipped(v.Value, length)
		listed = append(listed, variable)
	}
	return listed, cut, nil
}

func (s *session) evaluated(ctx context.Context, expressions []string, on, frame *int, length int) []Value {
	if len(expressions) == 0 {
		return nil
	}
	t, err := s.atStop(on)
	if err != nil {
		return nil
	}
	frameID, frameErr := s.frameID(t, frame)
	values := make([]Value, len(expressions))
	for i, expression := range expressions {
		var answer struct {
			Result string `json:"result"`
			Type   string `json:"type"`
			Ref    int    `json:"variablesReference"`
		}
		values[i].Expression = expression
		if frameErr != nil {
			values[i].Error = frameErr.Error()
			continue
		}
		err := t.part.request(ctx, "evaluate", map[string]any{"expression": expression, "frameId": frameID, "context": cmp.Or(s.row.Context, "repl")}, &answer)
		if refused, ok := errors.AsType[*refusedError](err); ok {
			values[i].Error = refused.said
			continue
		}
		if err != nil {
			values[i].Error = err.Error()
			continue
		}
		values[i].Type, values[i].Ref = answer.Type, t.part.ref(answer.Ref)
		values[i].Value, values[i].Cut = clipped(answer.Result, length)
	}
	return values
}

func (s *session) assign(ctx context.Context, p assignParams) (Value, error) {
	t, err := s.atStop(p.Thread)
	if err != nil {
		return Value{}, err
	}
	in, refs, frameID := t.part, []int{}, 0
	if p.Ref != 0 {
		own := 0
		if in, own, err = s.refers(p.Ref); err != nil {
			return Value{}, err
		}
		refs = append(refs, own)
	} else if refs, frameID, err = s.scopes(ctx, t, p.Frame); err != nil {
		return Value{}, err
	}
	found := -1
	for _, ref := range refs {
		var held struct {
			Variables []struct {
				Name string `json:"name"`
			} `json:"variables"`
		}
		if err := in.request(ctx, "variables", map[string]any{"variablesReference": ref}, &held); err != nil {
			return Value{}, err
		}
		for _, v := range held.Variables {
			if v.Name == p.Name && found < 0 {
				found = ref
			}
		}
	}
	if found < 0 {
		return Value{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("there is no variable %s there", p.Name)}
	}
	var answer struct {
		Value string `json:"value"`
		Type  string `json:"type"`
		Ref   int    `json:"variablesReference"`
	}
	if err := in.request(ctx, "setVariable", map[string]any{"variablesReference": found, "name": p.Name, "value": p.Value}, &answer); err != nil {
		return Value{}, err
	}
	now := Value{Expression: p.Name, Type: answer.Type, Ref: in.ref(answer.Ref)}
	now.Value, now.Cut = clipped(answer.Value, askedBytes)

	s.mu.Lock()
	current := s.current.thread
	if p.Ref == 0 {
		s.assigned = append(s.assigned, assigned{t, frameID, Variable{Name: p.Name, Type: now.Type, Value: answer.Value, Ref: now.Ref}})
	}
	s.mu.Unlock()
	if locals, cut, err := s.locals(ctx, current, nil, localLimit, valueBytes); err == nil {
		s.mu.Lock()
		if s.status == Stopped && s.current.thread == current {
			stop := *s.stop
			stop.Locals, stop.LocalsCut = locals, cut
			s.stop = &stop
			s.wake()
		}
		s.mu.Unlock()
	}
	return now, nil
}

func (s *session) resume(ctx context.Context, command string, on *int, to *breakParams) (unbound string, err error) {
	s.mu.Lock()
	status, number := s.status, s.halts
	s.mu.Unlock()
	switch {
	case status == Ended:
		return "", nil
	case command == "pause" && status == Stopped:
		return "", nil
	case command == "pause":
		return "", s.gave(s.pause(ctx, on))
	case command == "continue" && status != Stopped && to == nil:
		s.attend()
		return "", nil
	}
	t, err := s.atStop(on)
	if err != nil {
		return "", err
	}
	s.arrive()
	if to != nil {
		at, err := s.breakpointAt(*to)
		if err != nil {
			return "", err
		}
		at.passing = true
		unset, err := s.place(ctx, at)
		if err != nil || unset != "" {
			return unset, err
		}
	}

	s.sending.Lock()
	s.mu.Lock()
	if s.status != Stopped || s.halts != number {
		s.mu.Unlock()
		s.sending.Unlock()
		s.arrive()
		return "", &api.Error{Code: api.CodeConflict, Message: "the program went on by itself from the stop this was asked at. Nothing was done"}
	}
	was, at, queue := s.stop, s.current, slices.Clone(s.queue)
	if !at.stops(t) {
		s.queue = slices.Insert(slices.DeleteFunc(s.queue, func(h halt) bool { return h.stops(t) }), 0, at)
	}
	s.current.all = false
	s.last, s.stepping = t, thread{}
	if command != "continue" {
		s.stepping = t
	}
	s.status, s.stop, s.held, s.assigned = Running, nil, nil, nil
	s.output, s.hits, s.hitsCut = &supervisor.Clip{Head: outputHead, Tail: outputTail}, nil, 0
	_, unsaid := s.printed.since(s.had)
	_, _ = s.output.Write([]byte(unsaid))
	s.hits = slices.Clone(s.hitting.hits[max(0, s.hadHits-s.hitting.from):])
	if over := len(s.hits) - hitLimit; over > 0 {
		s.hits, s.hitsCut = s.hits[:hitLimit], over
	}
	s.wake()
	s.mu.Unlock()
	err = t.part.request(ctx, command, map[string]any{"threadId": t.id}, nil)
	s.sending.Unlock()
	if _, refused := errors.AsType[*refusedError](err); refused {
		s.mu.Lock()
		if s.status == Running && s.current.thread == at.thread {
			s.status, s.stop, s.current, s.queue, s.stepping = Stopped, was, at, queue, thread{}
			s.wake()
		}
		s.mu.Unlock()
	}
	s.surface()
	return "", s.gave(err)
}

func (s *session) attend() {
	s.mu.Lock()
	s.stepping = thread{}
	s.mu.Unlock()
	s.surface()
}

func (s *session) pause(ctx context.Context, on *int) error {
	s.sending.Lock()
	defer s.sending.Unlock()
	s.attend()
	s.mu.Lock()
	status, last := s.status, s.last
	parts := slices.DeleteFunc(slices.Clone(s.parts), func(p *part) bool { return p.over })
	var asks []thread
	for t, number := range s.numbers {
		if on != nil && number == *on && !t.part.over {
			asks = append(asks, t)
		}
	}
	s.mu.Unlock()
	if status == Stopped {
		return nil
	}
	if on != nil {
		parts = nil
	}
	for _, p := range parts {
		if last.part == p {
			asks = append(asks, last)
			continue
		}
		if listed, err := s.threadsOf(p); err == nil && len(listed) > 0 {
			asks = append(asks, thread{part: p, id: listed[0].ID})
		}
	}
	if len(asks) == 0 {
		return &api.Error{Code: api.CodeConflict, Message: "the program has no such thread to pause now; debug.threads has the ones there are"}
	}
	s.mu.Lock()
	s.asked = asks
	s.excused = slices.DeleteFunc(s.excused, func(t thread) bool { return slices.Contains(asks, t) })
	s.mu.Unlock()
	failed := 0
	var err error
	for _, t := range asks {
		if refused := t.part.request(ctx, "pause", map[string]any{"threadId": t.id}, nil); refused != nil {
			err, failed = refused, failed+1
		}
	}
	if failed < len(asks) {
		return nil
	}
	return err
}

func (s *session) gave(err error) error {
	if refused, ok := errors.AsType[*refusedError](err); ok {
		return &api.Error{Code: api.CodeConflict, Message: refused.Error()}
	}
	if errors.Is(err, errGone) {
		return nil
	}
	return err
}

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
			case <-s.d.after(s.idle):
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
	return s.now()
}

func (s *session) now() Session {
	now := Session{
		ID: s.id, Status: s.status, Adapter: s.row.Name, Kind: s.kind, Target: s.shown(s.at), Folder: s.folder, Chat: s.owner,
		Stop: s.stop, Output: s.output.String(), Logged: slices.Clone(s.hits), LoggedCut: s.hitsCut,
	}
	if s.status == Ended {
		now.End = s.ended
	}
	for _, at := range s.breaks {
		if at.passing {
			at = at.before
		}
		if at != nil {
			now.Breakpoints = append(now.Breakpoints, at.Breakpoint)
		}
	}
	return now
}

func (s *session) following(place int, hits *int) Session {
	now := s.snapshot()
	s.mu.Lock()
	defer s.mu.Unlock()
	if now.End == nil || now.End.Why != Refused && now.End.Why != Failed {
		now.Output = ""
	}
	from, text := s.printed.since(place)
	now.Printed = &Printed{From: from, Next: from + len(text), Text: text}
	begin := max(*hits, s.hitting.from)
	now.Logged = slices.Clone(s.hitting.hits[begin-s.hitting.from:])
	now.LoggedCut = begin - *hits
	*hits = s.hitting.from + len(s.hitting.hits)
	return now
}

func (s *session) reached() (printed, hits int) {
	return s.printed.from + len(s.printed.text), s.hitting.from + len(s.hitting.hits)
}

func (s *session) unbound() []code.Unchecked {
	s.mu.Lock()
	defer s.mu.Unlock()
	gaps := s.gaps
	s.gaps = nil
	for _, at := range s.breaks {
		if at.told && !at.Bound && !at.passing && !at.said {
			at.said = true
			gaps = append(gaps, code.Unchecked{What: fmt.Sprintf("%s:%d", at.Path, at.Line), Why: strings.TrimSuffix("did not bind: "+at.Message, ": ")})
		}
	}
	return gaps
}

func (s *session) lost(err error) error {
	if err == nil || !errors.Is(err, errGone) && s.life.Err() == nil {
		return err
	}
	s.mu.Lock()
	ending := s.ended != nil
	if !ending {
		select {
		case <-s.parts[0].done:
			ending = true
		default:
		}
	}
	s.mu.Unlock()
	if !ending {
		return &api.Error{Code: api.CodeConflict, Message: "the part of the program this was asked of broke off; debug.threads has the threads there are"}
	}
	<-s.gone
	_, ended := s.d.find(s.id, nil)
	return ended
}

func (s *session) late(waited time.Duration) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status == Starting {
		return fmt.Sprintf("%s was still launching it after %d s", s.row.Name, int(waited.Seconds()))
	}
	return fmt.Sprintf("still running after %d s", int(waited.Seconds()))
}

func (s *session) wentOn() string {
	if s.snapshot().Status == Running {
		return "went on by itself from where it stopped"
	}
	return ""
}

func (s *session) moved(values []Value, late string) outcome {
	s.mu.Lock()
	now := s.now()
	s.had, s.hadHits = s.reached()
	s.mu.Unlock()
	return s.answer(now, values, late)
}

func (s *session) outcome(values []Value) outcome { return s.answer(s.snapshot(), values, "") }

func (s *session) answer(now Session, values []Value, late string) outcome {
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
	if now.End != nil && slices.Contains([]Why{StoppedByOwner, Idle, RunEnded, ServerStopped}, now.End.Why) {
		answer.Unchecked = append(answer.Unchecked, code.Unchecked{What: "the program", Why: "ended: " + s.d.why(s.id)})
	}
	if len(answer.Unchecked) > 0 {
		answer.State = code.Partial
	}
	return outcome{Session: &now, Values: values, Answer: answer}
}

func (s *session) end(why End) {
	s.ending.Do(func() {
		s.mu.Lock()
		if s.refused != "" {
			why = End{Why: Refused, Message: s.refused}
		}
		if why.Why == Exited {
			why.Code = s.code
		}
		if why.Why == Failed && (s.over || s.code != nil) {
			why = End{Why: Exited, Code: s.code}
		}
		if said := s.said.String(); why.Why == Failed && said != "" && !strings.Contains(why.Message, said) {
			why.Message += "; it said: " + said
		}
		for _, held := range s.partly {
			s.print(held)
		}
		clear(s.partly)
		s.ended = &why
		ender := s.ender
		s.mu.Unlock()

		s.leave()
		s.cancel()
		<-s.begun
		s.mu.Lock()
		parts := slices.Clone(s.parts)
		s.mu.Unlock()
		for _, p := range parts {
			_ = p.to.Close()
		}
		if s.cmd != nil {
			if s.row.Reach != Serves {
				select {
				case <-s.exited:
				case <-time.After(stopWithin):
				}
			}
			if time.Since(s.began) > time.Minute {
				s.tree.Others = nil
			}
			if s.tree.End(stopWithin) == nil {
				s.d.trees.Remove(s.tree.Tag)
				<-s.exited
			}
			if s.row.Leaves != "" {
				left, _ := filepath.Glob(filepath.Join(os.TempDir(), strings.ReplaceAll(s.row.Leaves, "{pid}", strconv.Itoa(s.tree.Session))))
				for _, file := range left {
					_ = os.Remove(file)
				}
			}
		}
		if s.tmp != "" {
			if text, err := os.ReadFile(s.exit); err == nil && why.Why == Exited && why.Code == nil {
				if exit, err := strconv.Atoi(strings.TrimSpace(string(text))); err == nil {
					why.Code = &exit
				}
			}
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
			said = cmp.Or(ender, "it was stopped")
		case TimedOut:
			said = "the wait of the call that started it was over"
		case Idle:
			said = fmt.Sprintf("nothing asked it anything for %d minutes", int(s.idle.Minutes()))
		case RunEnded:
			said = "its chat's run ended"
		case ServerStopped:
			said = "the server stopped"
		case Refused, Failed:
			said = why.Message
		}
		s.d.mu.Lock()
		delete(s.d.sessions, s.id)
		s.d.went(gone{id: s.id, chat: s.chat, why: said})
		s.d.mu.Unlock()

		s.mu.Lock()
		s.status = Ended
		s.wake()
		s.mu.Unlock()
		close(s.gone)
	})
	<-s.gone
}

func (s *session) leave() {
	s.mu.Lock()
	parts, over := slices.Clone(s.parts), s.over
	s.mu.Unlock()
	if len(parts) == 0 || over && s.row.Reach == Serves {
		return
	}
	late := make(chan struct{})
	closing := time.AfterFunc(stopWithin, func() {
		_ = parts[0].to.Close()
		close(late)
	})
	defer closing.Stop()
	answer, err := parts[0].ask("disconnect", map[string]any{"terminateDebuggee": true})
	if err != nil {
		return
	}
	for {
		s.mu.Lock()
		changed := s.changed
		done := len(s.parts) > 1 && !slices.ContainsFunc(s.parts[1:], func(p *part) bool { return !p.over })
		s.mu.Unlock()
		if done {
			return
		}
		select {
		case <-answer:
			return
		case <-parts[0].done:
			return
		case <-changed:
		case <-late:
			return
		}
	}
}

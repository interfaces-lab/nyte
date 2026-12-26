package debug_test

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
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

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

const fakeVar = "NYTE_TEST_DEBUG_ADAPTER"

// fakeRows are rows for a scripted adapter, which this test binary is when
// it is started with fakeVar set. They are added to the built-in rows as
// data, and the engine is not told of them any other way: a file's name
// picks its row. Each debugs a program written in the fake's own language,
// one instruction to a line:
//
//	set NAME VALUE   set a variable
//	print TEXT       write a line to stdout
//	enter NAME       enter a function, and leave it with leave
//	panic TEXT       stop as an exception nothing catches does
//	fork             start a child that sleeps, in a session of its own, and set child to its PID
//	pids             print the adapter's PID and the child's
//	wait             run until paused
//	until FILE       run until there is such a file beside the program
//	throw TEXT       stop as an exception that is caught does, where all are asked for
//	part FILE        ask the client to open a child session that runs FILE, by that name
//	tell EVENT X     send the event with the JSON X, and run on
//	drop             the connection closes, with no word to the client
//	drop COMMAND     from here on the client's request COMMAND closes it
//	refuse COMMAND   from here on COMMAND is refused
//	answer COMMAND X from here on COMMAND is answered with the JSON X
//	hold COMMAND F   from here on COMMAND makes the file F.asked, and it and what comes after it are answered once there is a file F
//	crash            the adapter exits at once, with no word to its client
//	exit CODE        end; a program that runs off its end exits 0
//	# slow: FILE     as the first line, the launch is answered once there is such a file
//	# TEXT           a line with no code; so is an empty one
func fakeRows(self string) []debug.Adapter {
	launch := map[string]debug.Launch{
		"program": {Takes: debug.File, Arguments: api.JSONObject(`{"program": "{target}", "args": ["{args}"], "tmp": "{tmp}"}`)},
		"test":    {Takes: debug.File, Arguments: api.JSONObject(`{"program": "{target}", "args": ["{run}", "{args}"]}`), Run: []string{"--only", "{pattern}"}},
	}
	row := func(name string, reach debug.Reach, words ...string) debug.Adapter {
		return debug.Adapter{
			Name: name, Files: []string{"*." + name}, Command: append([]string{self}, words...), Reach: reach,
			Env: map[string]string{fakeVar: name}, Launch: launch, Places: true, Logged: `^LOG: `, Unnamed: `^~`,
		}
	}
	return []debug.Adapter{
		row("fake", debug.Stdio),
		row("dials", debug.Dials, "{socket}"),
		row("listens", debug.Listens, "{port}"),
		// parts takes any number of connections, each a program of its own,
		// and says nothing of what any but its first does to its end. It is
		// over once all of them are.
		func() debug.Adapter { r := row("parts", debug.Serves, "{socket}"); r.Lazy = true; return r }(),
		// marks prints a logpoint's message as the program does its own, and
		// writes the exit code to a file.
		func() debug.Adapter {
			r := row("marks", debug.Serves, "{socket}")
			r.Places, r.Marks, r.Exit, r.Stops, r.Chatter = false, true, "{tmp}/exit", []string{}, `(?m)^being debugged\n`
			return r
		}(),
		// plain offers no conditions, hit counts or logpoints, lazy binds a
		// breakpoint only once the program runs, and asks depends on a
		// request of its client's.
		row("plain", debug.Stdio),
		func() debug.Adapter { r := row("lazy", debug.Stdio); r.Lazy = true; return r }(),
		row("asks", debug.Stdio),
		{Name: "absent", Files: []string{"*.absent"}, Needs: "nyte-test-no-such-adapter", Install: "the adapter of the test", Command: []string{"nyte-test-no-such-adapter"}, Reach: debug.Stdio, Launch: launch},
	}
}

type fake struct {
	kind string
	out  io.WriteCloser
	// family is what the parts of one program share, and child says this is
	// not the first.
	family  *family
	child   bool
	catches bool
	writing sync.Mutex
	seq     int

	mu     sync.Mutex
	file   string
	tmp    string
	lines  []string
	pc     int
	vars   []string
	values map[string]string
	stack  []string
	breaks map[int]*fakeBreak
	// arranged is what the program said is to be done with a request.
	arranged map[string]string
	running  bool
	pausing  bool
	woken    chan struct{}
}

type family struct {
	alive sync.WaitGroup
	mu    sync.Mutex
	first *fake
}

type fakeBreak struct {
	Line      int    `json:"line"`
	Condition string `json:"condition"`
	Hits      string `json:"hitCondition"`
	Log       string `json:"logMessage"`
	seen      int
}

type fakeRequest struct {
	Seq       int    `json:"seq"`
	Type      string `json:"type"`
	Command   string `json:"command"`
	Arguments struct {
		Name    string   `json:"name"`
		Value   string   `json:"value"`
		Filters []string `json:"filters"`
		Tmp     string   `json:"tmp"`
		Program string   `json:"program"`
		Args    []string `json:"args"`
		Source  struct {
			Path string `json:"path"`
		} `json:"source"`
		Breakpoints []*fakeBreak `json:"breakpoints"`
		Ref         int          `json:"variablesReference"`
		Expression  string       `json:"expression"`
		Levels      int          `json:"levels"`
	} `json:"arguments"`
}

var (
	fakeCode  = regexp.MustCompile(`^(set|print|enter|leave|panic|fork|pids|wait|crash|exit|until|throw|part|drop|refuse|answer|hold)\b`)
	fakeNamed = regexp.MustCompile(`\{(\w+)\}`)
)

// serveFake is the scripted adapter. It is reached the way its row says.
func serveFake(kind string, args []string) {
	var (
		in  io.Reader      = os.Stdin
		out io.WriteCloser = os.Stdout
	)
	switch kind {
	case "dials":
		dialed, err := (&net.Dialer{}).DialContext(context.Background(), "unix", args[0])
		if err != nil {
			os.Exit(3)
		}
		in, out = dialed, dialed
	case "listens":
		listener, err := (&net.ListenConfig{}).Listen(context.Background(), "tcp", "127.0.0.1:"+args[0])
		if err != nil {
			os.Exit(3)
		}
		accepted, err := listener.Accept()
		if err != nil {
			os.Exit(3)
		}
		in, out = accepted, accepted
	}
	all := &family{}
	if kind == "parts" || kind == "marks" {
		listener, err := (&net.ListenConfig{}).Listen(context.Background(), "unix", args[0])
		if err != nil {
			os.Exit(3)
		}
		for {
			accepted, err := listener.Accept()
			if err != nil {
				os.Exit(3)
			}
			go newFake(kind, accepted, all).serve(accepted)
		}
	}
	newFake(kind, out, all).serve(in)
}

func newFake(kind string, out io.WriteCloser, all *family) *fake {
	f := &fake{kind: kind, out: out, family: all, values: map[string]string{}, breaks: map[int]*fakeBreak{}, arranged: map[string]string{}, woken: make(chan struct{}, 1)}
	// A program is not known yet when an adapter is asked to initialize, so
	// what is to be done with that is in a file of that name.
	if how, err := os.ReadFile("initialize"); err == nil {
		f.arranged["initialize"] = string(how)
	}
	all.mu.Lock()
	defer all.mu.Unlock()
	if f.child = all.first != nil; !f.child {
		all.first = f
	}
	return f
}

func (f *fake) serve(in io.Reader) {
	reader := bufio.NewReader(in)
	for {
		length := 0
		for {
			header, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			if header == "\r\n" {
				break
			}
			if value, ok := strings.CutPrefix(header, "Content-Length: "); ok {
				length, _ = strconv.Atoi(strings.TrimSpace(value))
			}
		}
		body := make([]byte, length)
		if _, err := io.ReadFull(reader, body); err != nil {
			return
		}
		var r fakeRequest
		if json.Unmarshal(body, &r) != nil || r.Command == "" || r.Type == "response" {
			continue
		}
		if !f.handle(r) {
			return
		}
	}
}

func (f *fake) write(m map[string]any) {
	f.writing.Lock()
	defer f.writing.Unlock()
	f.seq++
	m["seq"] = f.seq
	body, _ := json.Marshal(m)
	_, _ = fmt.Fprintf(f.out, "Content-Length: %d\r\n\r\n%s", len(body), body)
}

func (f *fake) event(name string, body any) {
	f.write(map[string]any{"type": "event", "event": name, "body": body})
}

func (f *fake) answer(r fakeRequest, body any) {
	f.write(map[string]any{"type": "response", "request_seq": r.Seq, "command": r.Command, "success": true, "body": body})
}

func (f *fake) refuse(r fakeRequest, said string) {
	f.write(map[string]any{"type": "response", "request_seq": r.Seq, "command": r.Command, "success": false, "message": "refused", "body": map[string]any{
		"error": map[string]any{"id": 1, "format": "{what}", "variables": map[string]string{"what": said}},
	}})
}

func (f *fake) set(name, value string) {
	if _, ok := f.values[name]; !ok {
		f.vars = append(f.vars, name)
	}
	f.values[name] = value
}

// handle answers one request, and says whether to go on.
func (f *fake) handle(r fakeRequest) bool {
	a := r.Arguments
	f.mu.Lock()
	word, rest, _ := strings.Cut(f.arranged[r.Command], " ")
	f.mu.Unlock()
	switch word {
	case "drop":
		_ = f.out.Close()
		return false
	case "refuse":
		f.refuse(r, "not now")
		return true
	case "answer":
		f.answer(r, jsontext.Value(rest))
		return true
	case "hold":
		file := filepath.Join(filepath.Dir(f.file), rest)
		_ = os.WriteFile(file+".asked", nil, 0o600)
		awaits(file)
	}
	switch r.Command {
	case "initialize":
		offers := f.kind != "plain"
		f.answer(r, map[string]any{
			"supportsConfigurationDoneRequest": true, "supportsConditionalBreakpoints": offers, "supportsHitConditionalBreakpoints": offers,
			"supportsLogPoints": offers, "supportsExceptionInfoRequest": true, "supportsSetVariable": offers,
			"exceptionBreakpointFilters": []map[string]any{{"filter": "uncaught", "default": true}, {"filter": "all"}},
		})
	case "launch":
		text, err := os.ReadFile(a.Program)
		if err != nil {
			f.refuse(r, "can't read the program: "+err.Error())
			return true
		}
		if file, slow := strings.CutPrefix(strings.SplitN(string(text), "\n", 2)[0], "# slow: "); slow {
			awaits(filepath.Join(filepath.Dir(a.Program), file))
		}
		f.tmp = a.Tmp
		f.file, f.lines = a.Program, strings.Split(strings.TrimRight(string(text), "\n"), "\n")
		f.stack = []string{"main"}
		if said, broken := strings.CutPrefix(f.lines[0], "# broken: "); broken {
			f.event("output", map[string]any{"category": "stderr", "output": said + "\n"})
			f.refuse(r, "the program does not build")
			return true
		}
		if f.kind == "asks" {
			f.write(map[string]any{"type": "request", "command": "startDebugging", "arguments": map[string]any{"request": "launch"}})
		}
		f.event("output", map[string]any{"category": "console", "output": "the fake's own talk\n"})
		f.set("adapter", strconv.Itoa(os.Getpid()))
		if len(a.Args) > 0 {
			f.set("args", strings.Join(a.Args, " "))
		}
		f.event("initialized", struct{}{})
		f.answer(r, nil)
	case "setBreakpoints":
		f.mu.Lock()
		answers := make([]map[string]any, len(a.Breakpoints))
		if a.Source.Path != f.file {
			f.mu.Unlock()
			for i := range answers {
				answers[i] = map[string]any{"verified": false, "message": "no such file in the program"}
			}
			f.answer(r, map[string]any{"breakpoints": answers})
			return true
		}
		clear(f.breaks)
		for i, asked := range a.Breakpoints {
			// A line with no code under it moves down to the next that has
			// some, and a comment takes none.
			at := asked.Line
			for at <= len(f.lines) && strings.TrimSpace(f.lines[at-1]) == "" {
				at++
			}
			switch {
			case f.kind == "lazy" && !f.running:
				answers[i] = map[string]any{"id": asked.Line, "verified": false, "message": "not loaded yet"}
				f.breaks[at] = asked
			case at > len(f.lines) || !fakeCode.MatchString(f.lines[at-1]):
				answers[i] = map[string]any{"verified": false, "message": fmt.Sprintf("no code at line %d", asked.Line)}
			case strings.HasSuffix(asked.Condition, "=="):
				answers[i] = map[string]any{"verified": false, "message": "the condition can't be read"}
			default:
				answers[i] = map[string]any{"id": asked.Line, "verified": true, "line": at}
				f.breaks[at] = asked
			}
		}
		f.mu.Unlock()
		f.answer(r, map[string]any{"breakpoints": answers})
	case "setExceptionBreakpoints":
		f.mu.Lock()
		f.catches = slices.Contains(a.Filters, "all")
		f.mu.Unlock()
		f.answer(r, nil)
	case "setVariable":
		f.mu.Lock()
		f.set(a.Name, a.Value)
		f.mu.Unlock()
		f.answer(r, map[string]any{"value": a.Value, "type": "string"})
	case "configurationDone":
		f.answer(r, nil)
		f.mu.Lock()
		if f.kind == "lazy" {
			for at, asked := range f.breaks {
				f.event("breakpoint", map[string]any{"reason": "changed", "breakpoint": map[string]any{"id": asked.Line, "verified": true, "line": at}})
			}
		}
		f.mu.Unlock()
		go f.run("")
	case "threads":
		f.answer(r, map[string]any{"threads": []map[string]any{{"id": 7, "name": "main"}}})
	case "stackTrace":
		f.mu.Lock()
		var frames []map[string]any
		if strings.HasPrefix(f.lines[min(f.pc, len(f.lines)-1)], "panic") {
			frames = append(frames, map[string]any{"id": 900, "name": "runtime.raise", "source": map[string]any{"path": "/fake/runtime/raise.fake"}, "line": 12, "presentationHint": "subtle"})
		}
		for i, name := range slices.Backward(f.stack) {
			frames = append(frames, map[string]any{"id": 100 + i, "name": name, "source": map[string]any{"path": f.file}, "line": f.pc + 1})
		}
		for i := range 30 {
			frames = append(frames, map[string]any{"id": 1000 + i, "name": fmt.Sprintf("runtime.start%d", i), "source": map[string]any{"path": "/fake/runtime/start.fake"}, "line": i + 1})
		}
		f.mu.Unlock()
		total := len(frames)
		f.answer(r, map[string]any{"stackFrames": frames[:min(max(a.Levels, 1), total)], "totalFrames": total})
	case "scopes":
		f.answer(r, map[string]any{"scopes": []map[string]any{
			{"name": "Globals", "variablesReference": 2, "expensive": true},
			{"name": "Locals", "presentationHint": "locals", "variablesReference": 1},
		}})
	case "variables":
		f.mu.Lock()
		listed := []map[string]any{}
		switch {
		case a.Ref == 1:
			listed = append(listed, map[string]any{"name": "~result", "value": "0", "type": "int"})
			for i, name := range f.vars {
				kind, ref := "string", 0
				if _, err := strconv.Atoi(f.values[name]); err == nil {
					kind = "int"
				}
				if strings.Contains(f.values[name], ",") {
					kind, ref = "list", 10+i
				}
				listed = append(listed, map[string]any{"name": name, "value": f.values[name], "type": kind, "variablesReference": ref})
			}
		case a.Ref >= 10 && a.Ref-10 < len(f.vars):
			for i, item := range strings.Split(f.values[f.vars[a.Ref-10]], ",") {
				listed = append(listed, map[string]any{"name": strconv.Itoa(i), "value": item, "type": "string"})
			}
		default:
			f.mu.Unlock()
			f.refuse(r, fmt.Sprintf("nothing has the reference %d", a.Ref))
			return true
		}
		f.mu.Unlock()
		f.answer(r, map[string]any{"variables": listed})
	case "evaluate":
		f.mu.Lock()
		name, value, assigns := strings.Cut(a.Expression, "=")
		if assigns {
			f.set(name, value)
		}
		value, ok := f.values[name]
		if variable, env := strings.CutPrefix(name, "$"); env {
			value, ok = os.LookupEnv(variable)
		}
		f.mu.Unlock()
		if !ok {
			f.refuse(r, "no variable "+name)
			return true
		}
		f.answer(r, map[string]any{"result": value, "type": "string", "variablesReference": 0})
	case "exceptionInfo":
		f.mu.Lock()
		_, said, _ := strings.Cut(f.lines[f.pc], " ")
		f.mu.Unlock()
		f.answer(r, map[string]any{"exceptionId": "panic", "description": said})
	case "continue", "next", "stepIn", "stepOut":
		f.answer(r, nil)
		go f.run(r.Command)
	case "pause":
		f.answer(r, nil)
		f.mu.Lock()
		f.pausing = true
		f.mu.Unlock()
		select {
		case f.woken <- struct{}{}:
		default:
		}
	case "disconnect":
		f.answer(r, nil)
		return false
	default:
		f.refuse(r, "the fake does not do "+r.Command)
	}
	return true
}

// awaits waits for a file, which is how a test says when.
func awaits(file string) {
	for {
		if _, err := os.Stat(file); err == nil {
			return
		}
		time.Sleep(time.Millisecond)
	}
}

// run runs the program from where it is until it stops or ends. The line a
// program is stopped at has not run yet.
func (f *fake) run(step string) {
	f.mu.Lock()
	f.running = true
	depth := len(f.stack)
	first := step != ""
	stop := func(reason string) {
		f.running = false
		f.mu.Unlock()
		f.event("stopped", map[string]any{"reason": reason, "threadId": 7, "allThreadsStopped": true})
	}
	for ; f.pc < len(f.lines); f.pc, first = f.pc+1, false {
		line := f.lines[f.pc]
		if at := f.breaks[f.pc+1]; at != nil && !first {
			name, want, compared := strings.Cut(at.Condition, " == ")
			holds := at.Condition == "" || compared && f.values[name] == want
			if holds {
				at.seen++
			}
			hits, _ := strconv.Atoi(at.Hits)
			switch {
			case !holds || hits > 0 && at.seen != hits:
			case at.Log != "":
				said := fakeNamed.ReplaceAllStringFunc(at.Log, func(name string) string { return f.values[name[1:len(name)-1]] })
				if f.kind == "marks" {
					// It comes in pieces, as what a program prints does.
					for _, piece := range []string{"before " + said[:3], said[3:20], said[20 : len(said)-4], said[len(said)-4:] + "\n"} {
						f.event("output", map[string]any{"category": "stdout", "output": piece})
					}
					f.event("output", map[string]any{"category": "stderr", "output": "being debugged\n"})
					break
				}
				f.event("output", map[string]any{"category": "stdout", "output": "LOG: " + said + "\n", "source": map[string]any{"path": f.file}, "line": f.pc + 1})
			default:
				stop("breakpoint")
				return
			}
		}
		if !first && fakeCode.MatchString(line) && (step == "next" && len(f.stack) <= depth || step == "stepIn" || step == "stepOut" && len(f.stack) < depth) {
			stop("step")
			return
		}
		word, rest, _ := strings.Cut(line, " ")
		if command, how, _ := strings.Cut(rest, " "); command != "" && slices.Contains([]string{"drop", "refuse", "answer", "hold"}, word) {
			f.arranged[command] = word + " " + how
			continue
		}
		switch word {
		case "set":
			name, value, _ := strings.Cut(rest, " ")
			f.set(name, value)
		case "tell":
			name, body, _ := strings.Cut(rest, " ")
			f.event(name, jsontext.Value(body))
		case "print":
			f.mu.Unlock()
			f.event("output", map[string]any{"category": "stdout", "output": rest + "\n"})
			f.mu.Lock()
		case "enter":
			f.stack = append(f.stack, rest)
		case "leave":
			f.stack = f.stack[:len(f.stack)-1]
		case "panic":
			if first {
				f.mu.Unlock()
				f.event("output", map[string]any{"category": "stderr", "output": "panic: " + rest + "\n"})
				f.exit(2)
				return
			}
			f.running = false
			f.mu.Unlock()
			f.event("stopped", map[string]any{"reason": "exception", "description": "panic", "text": rest, "threadId": 7})
			return
		case "throw":
			if f.catches && !first {
				stop("exception")
				return
			}
		case "until":
			f.mu.Unlock()
			awaits(filepath.Join(filepath.Dir(f.file), rest))
			f.mu.Lock()
		case "part":
			f.family.alive.Add(1)
			f.write(map[string]any{"type": "request", "command": "startDebugging", "arguments": map[string]any{
				"request": "launch", "configuration": map[string]any{"name": rest, "program": filepath.Join(filepath.Dir(f.file), rest)},
			}})
		case "drop":
			_ = f.out.Close()
			f.mu.Unlock()
			f.family.alive.Done()
			return
		case "fork":
			// The child is this binary, since the system hides the
			// environment of its own programs, such as sleep, and one of
			// those in a session of its own is found by nothing.
			child := exec.CommandContext(context.Background(), os.Args[0])
			child.Env = append(os.Environ(), fakeVar+"=sleeps")
			child.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
			if err := child.Start(); err == nil {
				f.set("child", strconv.Itoa(child.Process.Pid))
			}
		case "pids":
			said := fmt.Sprintf("adapter=%d child=%s\n", os.Getpid(), f.values["child"])
			f.mu.Unlock()
			f.event("output", map[string]any{"category": "stdout", "output": said})
			f.mu.Lock()
		case "crash":
			_, _ = os.Stderr.WriteString("the fake fell over\n")
			os.Exit(7)
		case "wait":
			for !f.pausing {
				f.mu.Unlock()
				<-f.woken
				f.mu.Lock()
			}
			f.pausing = false
			f.pc++
			stop("pause")
			return
		case "exit":
			code, _ := strconv.Atoi(rest)
			f.mu.Unlock()
			f.exit(code)
			return
		}
	}
	f.mu.Unlock()
	f.exit(0)
}

func (f *fake) exit(code int) {
	if f.child {
		f.event("terminated", jsontext.Value(`{}`))
		f.family.alive.Done()
		return
	}
	f.family.alive.Wait()
	if f.kind == "marks" {
		_ = os.WriteFile(filepath.Join(f.tmp, "exit"), fmt.Appendf(nil, "%d\n", code), 0o600)
	} else {
		f.event("exited", map[string]any{"exitCode": code})
	}
	f.event("terminated", jsontext.Value(`{}`))
}

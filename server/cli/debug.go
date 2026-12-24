package cli

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
)

const (
	// debugWithin is how long test and run wait for a stop when --timeout is
	// not given, which for a Go program includes building it, and moveWithin
	// how long the commands that move a kept program do.
	debugWithin = 2 * time.Minute
	moveWithin  = 30 * time.Second
	// fetchWithin is a little more than the server gives a download.
	fetchWithin = 6 * time.Minute

	debugHelp = `The Nyte server runs the program under the debug adapter for its language,
dlv for Go and js-debug for the JavaScript and TypeScript node runs, runs it
to a stop, and prints what the program holds there. One command is one
answer: where it stopped, how it got there, its local variables, each
expression asked for with --eval, and what it printed.
Only a program the command starts is debugged; nothing attaches to one that
is already running. Paths you give and paths in rows are relative to the
working directory, and the last line names places by paths relative to the
folder: --folder, else the nearest folder at or above the working directory
that holds .git. The adapter runs in the target's folder, with what the
folder's .nyte/code.json declares for it once the folder is trusted.

Each row has a word that says what it is:
  at <PATH>:<LINE> in <FUNCTION>: <TEXT>   where the program stopped
  from <PATH>:<LINE> in <FUNCTION>         a frame that called it
  local <NAME> <TYPE> = <VALUE>            a variable of that function
  eval <EXPRESSION> <TYPE> = <VALUE>       what --eval asked for
  log <PATH>:<LINE> <MESSAGE>              a hit of a --log
  out <TEXT>                               a line the program printed
Frames outside the folder or in a library are counted, not listed. A value is
cut at 120 bytes, or 400 for an --eval, and says how many bytes it lost.

Then one last line says how the command ended:
  complete: stopped at ...       at a breakpoint, a step or a panic
  complete: the program exited   it ran to its end and nothing stopped it
  partial: ...                   all but what the line names, with why: a
                                 breakpoint that did not bind, an expression
                                 not evaluated, a program still running
  unavailable: ...               nothing was debugged, with why: no adapter
                                 for the file, what to install, a program
                                 that does not build, no breakpoint bound

Without --keep the program is ended before the command prints, with the
adapter and everything the program started. With --keep it stays as it is,
the last line names its ID, and continue, next, step, out, pause, eval,
stack, threads, vars, set and break take that ID. A kept program ends with
nyte debug stop, when its chat's run ends, or after 10 minutes with no
command for it. A chat may keep 4.

The owner can open a chat's kept program in Nyte Code, look, step and end
it. When the owner moved it, the chat's next command for it does nothing and
says where it is; the one after goes on from there. One the owner has open
when the chat's run ends is the owner's from then on.

A program with worker threads or child processes, as tests under vitest have,
is one program: a --break is set in each. The stop is of the first thread to
stop, and the last line counts those that stopped after it, which wait:
continue goes on to the next. threads lists them all.

js-debug is fetched once, by nyte debug adapters --install js-debug, and
never by another command.

An --eval, a --when and the expressions of a --log run code in the program,
and can change what it does next.

Exit codes: 0 stopped, or with no --break ran to its end; 3 the program
ended where a stop was asked for; 4 partial; 5 unavailable; 2 a command
that can't run as given (mistyped, no server running); 1 any other failure,
such as an ID no program has.`
)

var (
	debugPlace  = regexp.MustCompile(`^(.+):(\d+)$`)
	debugLogged = regexp.MustCompile(`^(.+?):(\d+)=(.+)$`)
	// debugFolders are the folders a type's packages are in.
	debugFolders = regexp.MustCompile(`[\w.~-]+/`)
)

type (
	debugFrame struct {
		Index    int    `json:"index"`
		Function string `json:"function"`
		Path     string `json:"path"`
		Line     int    `json:"line"`
		Library  bool   `json:"library"`
	}
	debugVariable struct {
		Name       string `json:"name"`
		Expression string `json:"expression"`
		Type       string `json:"type"`
		Value      string `json:"value"`
		Cut        int    `json:"cut"`
		Error      string `json:"error"`
	}
	debugProgram struct {
		ID      string `json:"id"`
		Status  string `json:"status"`
		Adapter string `json:"adapter"`
		Kind    string `json:"kind"`
		Target  string `json:"target"`
		Folder  string `json:"folder"`
		Stop    *struct {
			debugFrame
			Reason    string          `json:"reason"`
			Message   string          `json:"message"`
			Text      string          `json:"text"`
			Frames    []debugFrame    `json:"frames"`
			More      int             `json:"more"`
			Thread    int             `json:"thread"`
			Child     string          `json:"child"`
			Waiting   int             `json:"waiting"`
			Unwound   bool            `json:"unwound"`
			Locals    []debugVariable `json:"locals"`
			LocalsCut int             `json:"locals_cut"`
		} `json:"stop"`
		End *struct {
			Why  string `json:"why"`
			Code *int   `json:"code"`
		} `json:"end"`
		Breakpoints []struct {
			Path      string `json:"path"`
			Line      int    `json:"line"`
			Condition string `json:"condition"`
			Hits      int    `json:"hits"`
			Log       string `json:"log"`
			Bound     bool   `json:"bound"`
			Moved     int    `json:"moved"`
			Message   string `json:"message"`
		} `json:"breakpoints"`
		Output string `json:"output"`
		Logged []struct {
			Path string `json:"path"`
			Line int    `json:"line"`
			Text string `json:"text"`
			Cut  int    `json:"cut"`
		} `json:"logged"`
		LoggedCut int `json:"logged_cut"`
	}
	// debugResult is what any method of the debugger answers.
	debugResult struct {
		Program   *debugProgram   `json:"session"`
		Values    []debugVariable `json:"values"`
		Folder    string          `json:"folder"`
		Frames    []debugFrame    `json:"frames"`
		More      int             `json:"more"`
		Variables []debugVariable `json:"variables"`
		Cut       int             `json:"cut"`
		Programs  []debugProgram  `json:"sessions"`
		Adapters  []struct {
			Name     string   `json:"name"`
			Files    []string `json:"files"`
			State    string   `json:"state"`
			Message  string   `json:"message"`
			Launches []string `json:"launches"`
			Program  string   `json:"program"`
			Build    *struct {
				Version string `json:"version"`
			} `json:"build"`
		} `json:"adapters"`
		Fetched bool `json:"fetched"`
		Threads []struct {
			ID      int          `json:"id"`
			Name    string       `json:"name"`
			Status  string       `json:"status"`
			Current bool         `json:"current"`
			Reason  string       `json:"reason"`
			Frames  []debugFrame `json:"frames"`
		} `json:"threads"`
		Answer codeAnswer `json:"answer"`
	}
	// debugAsked is one call of the debugger and how its answer reads.
	debugAsked struct {
		method string
		params map[string]any
		within time.Duration
		// seeks says the command asks for a stop, so that a program that
		// ended instead is not taken for one that stopped.
		seeks bool
		// prints is what of the answer the rows are: the stop, with what
		// goes with it, or one list.
		prints string
		// id is the program the command is about, and frame the frame.
		id    string
		frame int
		limit int
	}
)

func debugCommand(e *env) *cobra.Command {
	id := func(what ...string) cobra.PositionalArgs {
		return func(cmd *cobra.Command, args []string) error {
			if len(args) != 1+len(what) || args[0] == "" {
				return usageFor(cmd, cmd.CommandPath()+" takes "+strings.Join(append([]string{"the ID of a kept program"}, what...), " and "))
			}
			return nil
		}
	}
	var (
		to       string
		count    int
		evals    []string
		frame    int
		length   int
		when     string
		hits     int
		logs     string
		remove   bool
		moveWait time.Duration
		thread   int
		// install and uninstall name an adapter to fetch and one to remove.
		install, uninstall string
	)
	// on adds the thread a command asks about or moves.
	on := func(cmd *cobra.Command, does string) *cobra.Command {
		cmd.Flags().IntVar(&thread, "thread", 0, does+" the thread with this `<ID>` (default the one at the stop)")
		return cmd
	}
	of := func(cmd *cobra.Command, params map[string]any) map[string]any {
		if cmd.Flags().Changed("thread") {
			params["thread"] = thread
		}
		return params
	}
	// moves is a command that sends a kept program on its way and prints
	// where it stops.
	moves := func(use, short, long, example, method string) *cobra.Command {
		cmd := e.debugAction(use, short, long, example, id(), func(cmd *cobra.Command, args []string) (debugAsked, error) {
			if moveWait < time.Second {
				return debugAsked{}, usageFor(cmd, "--timeout is "+moveWait.String()+"; give at least 1s")
			}
			if count < 1 {
				return debugAsked{}, usageFor(cmd, "--count is "+strconv.Itoa(count)+"; give a number from 1")
			}
			params := of(cmd, map[string]any{"session": args[0], "wait": int(math.Ceil(moveWait.Seconds()))})
			if len(evals) > 0 {
				params["evaluate"] = evals
			}
			if count > 1 {
				params["count"] = count
			}
			if to != "" {
				at, err := debugBreak(cmd, to)
				if err != nil {
					return debugAsked{}, err
				}
				params["to"] = at
			}
			return debugAsked{method: method, params: params, within: moveWait + answerAfter, seeks: true, prints: "stop", id: args[0]}, nil
		})
		cmd.Flags().StringArrayVar(&evals, "eval", nil, "evaluate `<EXPRESSION>` at the stop; may be given again")
		cmd.Flags().DurationVar(&moveWait, "timeout", moveWithin, "wait `<DURATION>` for the stop; the program runs on after it")
		return on(cmd, "move")
	}
	next := moves("next <ID>", "Run a kept program to the next line",
		"Runs to the next line of the function the program is in, stepping over\ncalls, and prints the stop. --count repeats it, and prints the last stop.",
		"  Run three lines on and print a value there:\n    nyte debug next k3f9x2 --count 3 --eval sum", "debug.next")
	step := moves("step <ID>", "Run a kept program into the call on its line",
		"Runs to the next line, into the function a call there enters, and prints\nthe stop.",
		"  Step into the function the line calls:\n    nyte debug step k3f9x2", "debug.step_in")
	out := moves("out <ID>", "Run a kept program until its function returns",
		"Runs until the function the program is in returns to its caller, and\nprints the stop.",
		"  Run back to the caller:\n    nyte debug out k3f9x2", "debug.step_out")
	for _, cmd := range []*cobra.Command{next, step, out} {
		cmd.Flags().IntVar(&count, "count", 1, "do it `<N>` times, ending early at a stop that is not a step's")
	}
	resume := moves("continue <ID>", "Run a kept program to its next stop",
		"Runs the program on to its next breakpoint, a panic or its end, and prints\nthe stop. With --to it runs to that line, wherever else it has breakpoints.\nOn a program that is still running it waits for the stop.",
		"  Run to a line and print a value there:\n    nyte debug continue k3f9x2 --to price.go:25 --eval sum", "debug.continue")
	resume.Flags().StringVar(&to, "to", "", "run to `<PATH>:<LINE>`")

	debug := group("debug", "Run a program under a debugger and print what it holds",
		e.debugLaunch("test [<PATH>]", "Run tests to a breakpoint and print what they hold there",
			"<PATH> is a folder or a file of the package whose tests run; the working\ndirectory when absent. For Go the whole package runs, and for vitest and\nnode --test what is at the path. bun's tests can't be debugged. --run\nselects tests by name. The tests stop at the first --break they get to, or\nat a panic, and the command prints the stop. With only --log they run to\ntheir end, and every hit is printed.",
			"  See what a function holds when a test calls it:\n    nyte debug test shop --run TestTotal --break shop/price.go:23 --eval sum\n\n  The same for a test of vitest or node:\n    nyte debug test cart.test.ts --run 'adds up' --break src/cart.ts:12\n\n  See a value every time a line runs, over the whole test:\n    nyte debug test shop --run TestTotal --log 'shop/price.go:23=sum={sum}'\n\n  Stop the third time a condition holds there, and keep the program:\n    nyte debug test --break price.go:23 --when 'i > 0' --hits 3 --keep", "test"),
		e.debugLaunch("run <PROGRAM> [-- <ARGUMENT>...]", "Run a program to a breakpoint and print what it holds there",
			"<PROGRAM> is a folder or a file of the main package to build and run, a\nJavaScript or TypeScript file that node runs, or with --exec a file already\nbuilt. What follows -- is the program's arguments.",
			"  Run a command to a line and print a value there:\n    nyte debug run cmd/shop --break cmd/shop/main.go:10 --eval os.Args -- a b", "program"),
		resume, next, step, out,
		moves("pause <ID>", "Stop a kept program that is running, where it is",
			"Stops the program and prints the stop. One that is stopped already stays\nwhere it is.",
			"  Stop a program that ran past its timeout:\n    nyte debug pause k3f9x2", "debug.pause"),
		func() *cobra.Command {
			cmd := e.debugAction("eval <ID> <EXPRESSION>...", "Evaluate expressions in a kept program",
				"Each <EXPRESSION> is written in the program's language as its adapter\nreads it, and is evaluated where the program is stopped, or with --frame\nin a frame nyte debug stack lists. Evaluating runs code in the program:\nan expression that assigns or calls a function can change what it does.",
				"  Print two values of the caller's frame:\n    nyte debug eval k3f9x2 'len(items)' 'items[0].Name' --frame 1",
				func(cmd *cobra.Command, args []string) error {
					if len(args) < 2 || args[0] == "" {
						return usageFor(cmd, cmd.CommandPath()+" takes the ID of a kept program and the expressions")
					}
					return nil
				},
				func(cmd *cobra.Command, args []string) (debugAsked, error) {
					if length < 0 {
						return debugAsked{}, usageFor(cmd, "--bytes is "+strconv.Itoa(length)+"; give a number from 1")
					}
					params := of(cmd, map[string]any{"session": args[0], "expressions": args[1:]})
					if cmd.Flags().Changed("frame") {
						params["frame"] = frame
					}
					if length > 0 {
						params["length"] = length
					}
					return debugAsked{method: "debug.evaluate", params: params, within: answerWithin, prints: "values", id: args[0]}, nil
				})
			cmd.Flags().IntVar(&frame, "frame", 0, "evaluate in the frame with this `<INDEX>` (default where it stopped)")
			cmd.Flags().IntVar(&length, "bytes", 0, "cut a value at `<N>` bytes, up to 16384 (default 400)")
			return on(cmd, "evaluate in")
		}(),
		on(e.debugAction("stack <ID>", "List the frames of a kept program",
			"Each row is a frame: its index, <PATH>:<LINE> and its function, from the\ntop, up to 50. The index is what --frame and nyte debug vars take.",
			"  See how the program got where it is:\n    nyte debug stack k3f9x2",
			id(), func(cmd *cobra.Command, args []string) (debugAsked, error) {
				return debugAsked{method: "debug.stack", params: of(cmd, map[string]any{"session": args[0]}), within: answerWithin, prints: "frames", id: args[0]}, nil
			}), "list the frames of"),
		e.debugAction("threads <ID>", "List the threads of a kept program",
			"Each row is a thread: its ID, whether it is stopped or running, where it\nis, and its name: goroutines for Go, and for JavaScript each Node process\nand worker thread. The first is the one at the stop. The ID is what\n--thread takes.",
			"  See what every goroutine waits for:\n    nyte debug threads k3f9x2 --all",
			id(), func(_ *cobra.Command, args []string) (debugAsked, error) {
				return debugAsked{method: "debug.threads", params: map[string]any{"session": args[0]}, within: answerWithin, prints: "threads", id: args[0]}, nil
			}),
		func() *cobra.Command {
			cmd := e.debugAction("vars <ID> [<FRAME>]", "List the variables of a frame of a kept program",
				"Each row is an argument or a local variable of the frame with the index\n<FRAME>, the one the program stopped in when absent: up to 100, each value\ncut at 400 bytes unless --bytes says more.",
				"  List the caller's variables:\n    nyte debug vars k3f9x2 1",
				func(cmd *cobra.Command, args []string) error {
					if len(args) == 0 || len(args) > 2 || args[0] == "" {
						return usageFor(cmd, cmd.CommandPath()+" takes the ID of a kept program, and a frame's index")
					}
					return nil
				},
				func(cmd *cobra.Command, args []string) (debugAsked, error) {
					if length < 0 {
						return debugAsked{}, usageFor(cmd, "--bytes is "+strconv.Itoa(length)+"; give a number from 1")
					}
					q := debugAsked{method: "debug.variables", params: of(cmd, map[string]any{"session": args[0]}), within: answerWithin, prints: "variables", id: args[0], frame: -1}
					if len(args) == 2 {
						index, err := strconv.Atoi(args[1])
						if err != nil || index < 0 {
							return q, usageFor(cmd, printable(args[1])+" is not a frame's index; nyte debug stack lists them")
						}
						q.params["frame"], q.frame = index, index
					}
					if length > 0 {
						q.params["length"] = length
					}
					return q, nil
				})
			cmd.Flags().IntVar(&length, "bytes", 0, "cut a value at `<N>` bytes, up to 16384 (default 400)")
			return on(cmd, "list the variables of")
		}(),
		func() *cobra.Command {
			cmd := e.debugAction("set <ID> <NAME> <VALUE>", "Give a variable of a kept program another value",
				"<NAME> is an argument or a local variable where the program is stopped, or\nin the frame --frame names, and <VALUE> an expression in the program's\nlanguage. The program goes on with the new value.",
				"  Run on as if the discount were 50:\n    nyte debug set k3f9x2 discount 50",
				id("a variable's name", "a value"), func(cmd *cobra.Command, args []string) (debugAsked, error) {
					params := of(cmd, map[string]any{"session": args[0], "name": args[1], "value": args[2]})
					if cmd.Flags().Changed("frame") {
						params["frame"] = frame
					}
					return debugAsked{method: "debug.set", params: params, within: answerWithin, prints: "values", id: args[0]}, nil
				})
			cmd.Flags().IntVar(&frame, "frame", 0, "a variable of the frame with this `<INDEX>` (default where it stopped)")
			return on(cmd, "a variable of")
		}(),
		func() *cobra.Command {
			cmd := e.debugAction("break <ID> <PATH>:<LINE>", "Set or remove a breakpoint in a kept program",
				"Sets a breakpoint at the line, in place of one already there, and prints\nevery breakpoint the program has: bound, moved to the line the adapter\nput it on, or not bound with why. --log makes it a logpoint, which prints\na hit each time the line runs and does not stop the program.",
				"  Stop at a line only when a condition holds:\n    nyte debug break k3f9x2 price.go:23 --when 'i == 2'\n\n  Remove it:\n    nyte debug break k3f9x2 price.go:23 --remove",
				id("a place"), func(cmd *cobra.Command, args []string) (debugAsked, error) {
					if hits < 0 {
						return debugAsked{}, usageFor(cmd, "--hits is "+strconv.Itoa(hits)+"; give a number from 1")
					}
					at, err := debugBreak(cmd, args[1])
					if err != nil {
						return debugAsked{}, err
					}
					at["session"] = args[0]
					for name, value := range map[string]any{"condition": when, "log": logs} {
						if value != "" {
							at[name] = value
						}
					}
					if hits > 0 {
						at["hits"] = hits
					}
					if remove {
						at["remove"] = true
					}
					return debugAsked{method: "debug.breakpoint", params: at, within: answerWithin, prints: "breakpoints", id: args[0]}, nil
				})
			cmd.Flags().StringVar(&when, "when", "", "stop there only when `<EXPRESSION>` is true")
			cmd.Flags().IntVar(&hits, "hits", 0, "stop there the `<N>`th time the line is reached")
			cmd.Flags().StringVar(&logs, "log", "", "print `<MESSAGE>` there and run on; {expression} in it is evaluated")
			cmd.Flags().BoolVar(&remove, "remove", false, "remove the breakpoint at the line")
			return cmd
		}(),
		e.debugAction("stop <ID>", "End a kept program",
			"Ends the program, its adapter and everything the program started, and\nprints where it was.",
			"  End a program you kept:\n    nyte debug stop k3f9x2",
			id(), func(_ *cobra.Command, args []string) (debugAsked, error) {
				return debugAsked{method: "debug.stop", params: map[string]any{"session": args[0]}, within: answerWithin, prints: "ended", id: args[0]}, nil
			}),
		e.debugAction("list", "List the kept programs",
			"Each row is a program: its ID, whether it is stopped and where, its\nadapter and what was launched. In a chat's shell the chat's own are listed.",
			"  See what is still being debugged:\n    nyte debug list",
			noArgs, func(*cobra.Command, []string) (debugAsked, error) {
				return debugAsked{method: "debug.list", params: map[string]any{}, within: answerWithin, prints: "programs"}, nil
			}),
		func() *cobra.Command {
			cmd := e.debugAction("adapters [<PATH>]", "List the debug adapters, or the one for a file",
				"Each row is an adapter: whether it is ready, the files it debugs and the\nkinds of target it launches. One that is missing says what to install.\n--install fetches the one build of an adapter Nyte has the address and the\nhash of, and keeps it in the Nyte home. One that is on the PATH is used\nfirst. --remove deletes what --install fetched.",
				"  See what debugs a file:\n    nyte debug adapters server/cli/cli.go\n\n  Debug JavaScript and TypeScript from now on:\n    nyte debug adapters --install js-debug",
				func(cmd *cobra.Command, args []string) error {
					switch {
					case len(args) > 1:
						return usageFor(cmd, cmd.CommandPath()+" takes at most one path")
					case install != "" && uninstall != "" || install+uninstall != "" && len(args) > 0:
						return usageFor(cmd, cmd.CommandPath()+" takes one of a path, --install and --remove")
					}
					return nil
				},
				func(cmd *cobra.Command, args []string) (debugAsked, error) {
					switch {
					case install != "":
						return debugAsked{method: "debug.install", params: map[string]any{"adapter": install}, within: fetchWithin, prints: "installed"}, nil
					case uninstall != "":
						return debugAsked{method: "debug.uninstall", params: map[string]any{"adapter": uninstall}, within: answerWithin, prints: "removed"}, nil
					}
					s, err := newCodeScope("")
					if err != nil {
						return debugAsked{}, err
					}
					q := debugAsked{method: "debug.adapters", params: map[string]any{"folder": s.folder}, within: answerWithin, prints: "adapters"}
					if len(args) == 1 {
						file, err := filepath.Abs(args[0])
						if err != nil {
							return q, err
						}
						q.params["folder"], q.params["path"] = filepath.Dir(file), filepath.Base(file)
					}
					return q, nil
				})
			cmd.Flags().StringVar(&install, "install", "", "fetch the build of `<ADAPTER>`, such as js-debug")
			cmd.Flags().StringVar(&uninstall, "remove", "", "remove the build of `<ADAPTER>` that was fetched")
			return cmd
		}(),
	)
	debug.Long = debugHelp
	return debug
}

// debugBreak reads <PATH>:<LINE> as the command line gives it, relative to
// the working directory, and writes it as the server takes it.
func debugBreak(cmd *cobra.Command, arg string) (map[string]any, error) {
	at := debugPlace.FindStringSubmatch(arg)
	if at == nil {
		return nil, usageFor(cmd, printable(arg)+" is not a place; give <PATH>:<LINE>")
	}
	file, err := filepath.Abs(at[1])
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(file); err != nil {
		return nil, usageFor(cmd, printable(at[1])+" is not there")
	}
	line, err := strconv.Atoi(at[2])
	if err != nil || line < 1 {
		return nil, usageFor(cmd, printable(arg)+" has a line that isn't a number from 1")
	}
	return map[string]any{"path": file, "line": line}, nil
}

// debugLaunch is a command that starts a program under the debugger.
func (e *env) debugLaunch(use, short, long, example, kind string) *cobra.Command {
	var (
		folder, run, when, adapter string
		breaks, logs, evals        []string
		hits                       int
		keep, all                  bool
		timeout                    time.Duration
	)
	cmd := &cobra.Command{
		Use:     use,
		Short:   short,
		Long:    long,
		Example: example,
		Args: func(cmd *cobra.Command, args []string) error {
			switch {
			case kind == "test" && len(args) > 1:
				return usageFor(cmd, cmd.CommandPath()+" takes one path: the tests of one package are debugged")
			case kind == "program" && (len(args) == 0 || cmd.ArgsLenAtDash() == 0 || cmd.ArgsLenAtDash() > 1 || cmd.ArgsLenAtDash() < 0 && len(args) > 1):
				return usageFor(cmd, cmd.CommandPath()+" takes a program, and its arguments after --")
			case timeout < time.Second:
				return usageFor(cmd, "--timeout is "+timeout.String()+"; give at least 1s")
			case hits < 0:
				return usageFor(cmd, "--hits is "+strconv.Itoa(hits)+"; give a number from 1")
			case (when != "" || hits > 0) && len(breaks) == 0:
				return usageFor(cmd, "--when and --hits are for the places --break names, and there is none")
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			s, err := newCodeScope(folder)
			if failed, ok := errors.AsType[*failure](err); ok {
				return usageFor(cmd, failed.headline)
			}
			if err != nil {
				return err
			}
			given := "."
			if len(args) > 0 {
				given, args = args[0], args[1:]
			}
			inside, err := s.inside(given)
			if failed, ok := errors.AsType[*failure](err); ok {
				return usageFor(cmd, failed.headline)
			}
			if _, statErr := os.Stat(given); statErr != nil {
				return usageFor(cmd, printable(given)+" is not there")
			}
			params := map[string]any{"folder": s.folder, "kind": kind, "path": inside, "wait": int(math.Ceil(timeout.Seconds()))}
			if adapter != "" {
				params["kind"], params["adapter"] = "binary", adapter
			}
			if len(args) > 0 {
				params["args"] = args
			}
			var places []map[string]any
			for _, arg := range breaks {
				at, err := debugBreak(cmd, arg)
				if err != nil {
					return err
				}
				if when != "" {
					at["condition"] = when
				}
				if hits > 0 {
					at["hits"] = hits
				}
				places = append(places, at)
			}
			for _, arg := range logs {
				said := debugLogged.FindStringSubmatch(arg)
				if said == nil {
					return usageFor(cmd, "--log is "+printable(arg)+"; give <PATH>:<LINE>=<MESSAGE>")
				}
				at, err := debugBreak(cmd, said[1]+":"+said[2])
				if err != nil {
					return err
				}
				at["log"] = said[3]
				places = append(places, at)
			}
			if len(places) > 0 {
				params["breakpoints"] = places
			}
			if len(evals) > 0 {
				params["evaluate"] = evals
			}
			if run != "" {
				params["run"] = run
			}
			if keep {
				params["keep"] = true
			}
			q := debugAsked{method: "debug.launch", params: params, within: timeout + answerAfter, seeks: len(breaks) > 0, prints: "stop", limit: rowLimit}
			if all {
				q.limit = math.MaxInt
			}
			return e.debugAsk(q)
		},
	}
	if kind == "test" {
		cmd.Flags().StringVar(&run, "run", "", "run the tests whose name matches `<PATTERN>`, as their runner takes it")
	} else {
		cmd.Flags().StringVar(&adapter, "exec", "", "<PROGRAM> is built already: run it under `<ADAPTER>`, such as dlv")
	}
	cmd.Flags().StringArrayVar(&breaks, "break", nil, "stop at `<PATH>:<LINE>`; may be given again")
	cmd.Flags().StringVar(&when, "when", "", "stop at a --break only when `<EXPRESSION>` is true there")
	cmd.Flags().IntVar(&hits, "hits", 0, "stop at a --break the `<N>`th time it is reached")
	cmd.Flags().StringArrayVar(&logs, "log", nil, "at `<PATH>:<LINE>=<MESSAGE>` print the message each time the line runs, with {expression} evaluated, and run on")
	cmd.Flags().StringArrayVar(&evals, "eval", nil, "evaluate `<EXPRESSION>` at the stop; may be given again")
	cmd.Flags().BoolVar(&keep, "keep", false, "leave the program as it is, and print its ID for the other commands")
	cmd.Flags().DurationVar(&timeout, "timeout", debugWithin, "wait `<DURATION>` for the stop, building included")
	cmd.Flags().StringVar(&folder, "folder", "", "the `<DIR>` whose .nyte/code.json is used (default the nearest with .git)")
	cmd.Flags().BoolVar(&all, "all", false, "print every row, however many")
	cmd.Flags().BoolVar(&e.json, "json", false, "print the server's result as JSON")
	return cmd
}

// debugAction is a command about a kept program, or about none.
func (e *env) debugAction(use, short, long, example string, takes cobra.PositionalArgs, ask func(*cobra.Command, []string) (debugAsked, error)) *cobra.Command {
	var all bool
	cmd := &cobra.Command{
		Use:     use,
		Short:   short,
		Long:    long,
		Example: example,
		Args:    takes,
		RunE: func(cmd *cobra.Command, args []string) error {
			q, err := ask(cmd, args)
			if err != nil {
				return err
			}
			q.limit = rowLimit
			if all {
				q.limit = math.MaxInt
			}
			return e.debugAsk(q)
		},
	}
	cmd.Flags().BoolVar(&all, "all", false, "print every row, however many")
	cmd.Flags().BoolVar(&e.json, "json", false, "print the server's result as JSON")
	return cmd
}

// debugAsk calls the debugger for the chat the command runs in, prints its
// answer, and ends the command by how the answer says the call ended.
func (e *env) debugAsk(q debugAsked) error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	switch q.method {
	case "debug.adapters", "debug.install", "debug.uninstall":
		// The adapters are the machine's, whoever asks.
	default:
		if chat := os.Getenv(agentenv.Chat); chat != "" {
			q.params["chat"] = chat
		}
	}
	ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
	defer release()
	raw, err := call(ctx, p, q.method, q.params, q.within, nil)
	failed, _ := errors.AsType[*failure](err)
	switch {
	case ctx.Err() != nil && q.method == "debug.launch":
		return stopped("Stopped waiting. The program was ended.")
	case ctx.Err() != nil:
		return stopped("Stopped waiting. The program is as it was: nyte debug list says how.")
	case failed != nil && failed.refused != nil && q.id != "" && (failed.refused.Code == api.CodeNotFound || failed.refused.Code == api.CodeEnded || failed.refused.Code == api.CodeConflict):
		// The server calls a kept program a debug session.
		headline := "Can't find a kept program with the ID " + printable(q.id)
		next := step{label: "See the programs there are", argv: []string{"nyte", "debug", "list"}}
		switch failed.refused.Code {
		case api.CodeEnded:
			headline = "The kept program " + printable(q.id) + " has ended"
		case api.CodeConflict:
			headline = "Can't do that with the kept program " + printable(q.id) + " as it is now"
			if strings.Contains(failed.refused.Message, "debug.pause") {
				next = step{label: "Stop it where it is", argv: []string{"nyte", "debug", "pause", q.id}}
			}
		}
		return &failure{
			reason:   failed.reason,
			headline: headline,
			rows:     []row{{"Server reported", printable(failed.refused.Message)}},
			next:     []step{next},
		}
	case err != nil:
		return err
	}
	var r debugResult
	if err := json.Unmarshal(raw, &r); err != nil {
		return fmt.Errorf("read the result of %s: %w", q.method, err)
	}
	if e.json {
		err = e.printJSON(raw)
	} else {
		_, err = fmt.Fprint(e.stdout, r.text(cwd, q))
	}
	switch {
	case err != nil:
		return err
	case r.Answer.State == "unavailable":
		return unfinished(exitUnavailable)
	// A program that ended where a stop was asked for is not one that
	// stopped, however complete the answer.
	case q.seeks && r.Program != nil && r.Program.Stop == nil && r.Program.End != nil && r.Program.End.Why == "exited":
		return unfinished(exitFound)
	case r.Answer.State != "complete":
		return unfinished(exitPartial)
	}
	return nil
}

// valued writes a variable or a value as a row has it. The type is left out
// where the value begins with it, as a Go struct's does, written in full or
// without the folders of its packages.
func (v debugVariable) valued() string {
	said := printable(v.Name + v.Expression)
	if v.Type != "" && !strings.HasPrefix(v.Value, v.Type) && !strings.HasPrefix(v.Value, debugFolders.ReplaceAllString(v.Type, "")) {
		said += " " + printable(v.Type)
	}
	said += " = " + printable(v.Value)
	if v.Cut > 0 {
		said += fmt.Sprintf("… +%d bytes", v.Cut)
	}
	return said
}

// place is where a frame is, whose path is printed as shown. An adapter may
// have no line for one.
func (f debugFrame) place(shown string) string {
	if f.Line == 0 {
		return shown + " (no line)"
	}
	return fmt.Sprintf("%s:%d", shown, f.Line)
}

// text is an answer as a command prints it: its rows, up to the limit, then
// the one line that says how the call ended.
func (r debugResult) text(cwd string, q debugAsked) string {
	if r.Answer.Declared != "" {
		r.Answer.Declared = "; " + printable(r.Answer.Declared)
	}
	// A path is relative to the folder of the program it is of, and is
	// printed relative to the working directory.
	in := func(folder string) codeScope { return codeScope{folder: folder, cwd: cwd} }
	s := in(r.Folder)
	if r.Program != nil {
		s = in(r.Program.Folder)
	}
	at := func(s codeScope, f debugFrame) string {
		if f.Path == "" {
			return printable(f.Function)
		}
		return f.place(s.shown(f.Path)) + " in " + printable(f.Function)
	}

	var rows []string
	program := r.Program
	if program != nil && (q.prints == "stop" || q.prints == "ended" || q.prints == "breakpoints") {
		if stop := program.Stop; stop != nil && q.prints == "stop" {
			row := "at " + at(s, stop.debugFrame)
			if stop.Text != "" {
				row += ": " + printable(strings.ReplaceAll(stop.Text, "\t", " "))
			}
			rows = append(rows, row)
			outside, library := 0, 0
			for _, frame := range stop.Frames[min(1, len(stop.Frames)):] {
				if frame.Library {
					library++
					continue
				}
				if frame.Path == "" || filepath.IsAbs(frame.Path) {
					outside++
					continue
				}
				rows = append(rows, "from "+at(s, frame))
			}
			if stop.Unwound {
				rows = append(rows, "from frames that were gone when it stopped, with their variables")
			}
			if library > 0 {
				rows = append(rows, "from "+counted(library, "frame")+" in libraries")
			}
			if outside > 0 {
				rows = append(rows, "from "+counted(outside, "frame")+" outside the folder")
			}
			if stop.More > 0 && !stop.Unwound {
				rows = append(rows, "from "+counted(stop.More, "more frame"))
			}
			for _, v := range stop.Locals {
				rows = append(rows, "local "+v.valued())
			}
			if stop.LocalsCut > 0 {
				rows = append(rows, "local "+counted(stop.LocalsCut, "more variable")+", not listed")
			}
		}
		for _, b := range program.Breakpoints {
			place := fmt.Sprintf("%s:%d", s.shown(b.Path), b.Line)
			switch {
			case q.prints == "breakpoints":
				row := []string{"break", place}
				if b.Condition != "" {
					row = append(row, "when", printable(b.Condition))
				}
				if b.Hits > 0 {
					row = append(row, "hits", strconv.Itoa(b.Hits))
				}
				if b.Log != "" {
					row = append(row, "log", printable(b.Log))
				}
				bound := ": bound"
				switch {
				case !b.Bound:
					bound = ": not bound"
				case b.Moved > 0:
					bound = fmt.Sprintf(": bound at line %d", b.Moved)
				}
				rows = append(rows, strings.Join(row, " ")+bound)
			case b.Moved > 0:
				rows = append(rows, fmt.Sprintf("break %s: bound at line %d", place, b.Moved))
			}
		}
		for _, v := range r.Values {
			if v.Error == "" {
				rows = append(rows, "eval "+v.valued())
			}
		}
	}
	if program != nil && (q.prints == "stop" || q.prints == "ended") {
		for _, hit := range program.Logged {
			row := fmt.Sprintf("log %s:%d %s", s.shown(hit.Path), hit.Line, printable(hit.Text))
			if hit.Cut > 0 {
				row += fmt.Sprintf("… +%d bytes", hit.Cut)
			}
			rows = append(rows, row)
		}
		if program.Output != "" {
			for line := range strings.SplitSeq(strings.TrimSuffix(program.Output, "\n"), "\n") {
				rows = append(rows, "out "+printable(strings.ReplaceAll(strings.TrimSuffix(line, "\r"), "\t", " ")))
			}
		}
	}
	var said string
	switch q.prints {
	case "values":
		for _, v := range r.Values {
			if v.Error == "" {
				rows = append(rows, "eval "+v.valued())
			}
		}
		said = counted(len(rows), "value")
	case "frames":
		for _, frame := range r.Frames {
			rows = append(rows, strconv.Itoa(frame.Index)+" "+at(s, frame))
		}
		said = counted(len(rows), "frame")
		if r.More > 0 {
			said += fmt.Sprintf(", and %d below them", r.More)
		}
	case "variables":
		for _, v := range r.Variables {
			rows = append(rows, "local "+v.valued())
		}
		said = counted(len(rows), "variable")
		if q.frame >= 0 {
			said += " of frame " + strconv.Itoa(q.frame)
		}
		if r.Cut > 0 {
			said += fmt.Sprintf(", and %d more not listed", r.Cut)
		}
	case "programs":
		for _, p := range r.Programs {
			row := p.ID + " " + p.Status
			if p.Stop != nil {
				row += " at " + at(in(p.Folder), p.Stop.debugFrame)
			}
			rows = append(rows, row+": "+printable(p.Adapter+" "+p.Kind)+" "+in(p.Folder).shown(p.Target))
		}
		said = counted(len(rows), "kept program")
	case "threads":
		for _, t := range r.Threads {
			row := fmt.Sprintf("%d %s", t.ID, t.Status)
			if t.Current {
				row += " here"
			}
			if len(t.Frames) > 0 {
				row += " at " + at(s, t.Frames[0])
			}
			if t.Reason != "" {
				row += " on " + printable(t.Reason)
			}
			rows = append(rows, row+": "+printable(t.Name))
		}
		said = counted(len(rows), "thread")
		if r.More > 0 {
			said += fmt.Sprintf(", and %d more not listed", r.More)
		}
	case "installed", "removed":
		for _, a := range r.Adapters {
			switch {
			case q.prints == "removed":
				said = "removed the build of " + printable(a.Name)
			case r.Fetched:
				said = fmt.Sprintf("fetched %s %s, in %s", printable(a.Name), printable(a.Build.Version), printable(a.Program))
			default:
				said = fmt.Sprintf("fetched nothing, since %s is there: %s", printable(a.Name), printable(a.Program))
			}
		}
	case "adapters":
		for _, a := range r.Adapters {
			row := printable(a.Name) + ": " + a.State + ", debugs " + printable(strings.Join(a.Files, " ")) + ", launches " + printable(strings.Join(a.Launches, " "))
			if a.Message != "" {
				row += ": " + printable(a.Message)
			}
			rows = append(rows, row)
		}
		said = counted(len(rows), "debug adapter")
	}

	var out strings.Builder
	for _, row := range rows[:min(len(rows), q.limit)] {
		out.WriteString(row + "\n")
	}
	if r.Answer.State == "unavailable" {
		out.WriteString("unavailable: " + printable(r.Answer.Reason) + r.Answer.Declared + "\n")
		return out.String()
	}

	// How the program is now, and what became of it.
	if program != nil {
		kept := "; kept as " + program.ID
		if q.id != "" {
			kept = ""
		}
		switch stop, end := program.Stop, program.End; {
		case q.prints != "stop" && q.prints != "ended":
			if said += " of " + program.ID; q.prints == "breakpoints" {
				said = counted(len(program.Breakpoints), "breakpoint") + " in " + program.ID
			}
		case end != nil && end.Why == "exited":
			said = "the program ended"
			if end.Code != nil {
				said = fmt.Sprintf("the program exited with %d", *end.Code)
			}
			if q.seeks {
				said += " and stopped nowhere"
				var passed []string
				for _, b := range program.Breakpoints {
					if b.Bound && b.Log == "" && q.method == "debug.launch" {
						passed = append(passed, fmt.Sprintf("%s:%d", printable(b.Path), b.Line))
					}
				}
				switch len(passed) {
				case 0:
				case 1:
					said += ": " + passed[0] + " was never reached"
				default:
					said += ": " + strings.Join(passed, ", ") + " were never reached"
				}
			}
		case stop != nil:
			said = "stopped at " + stop.place(printable(stop.Path)) + " on " + printable(stop.Reason)
			if stop.Path == "" {
				said = "stopped in " + printable(stop.Function) + " on " + printable(stop.Reason)
			}
			if stop.Message != "" {
				said += ", " + printable(stop.Message)
			}
			if end == nil {
				said += kept
			} else {
				said += "; the program was ended"
			}
			if stop.Waiting > 0 {
				said += fmt.Sprintf("; it is in %s, and %s stopped too", printable(stop.Child), counted(stop.Waiting, "other thread"))
			}
		case end != nil:
			said = "stopped nowhere"
		default:
			said = "stopped nowhere; the program is " + program.Status + kept
		}
		if q.prints == "ended" {
			said = "ended " + program.ID
			if program.Stop != nil {
				said += ", which was at " + program.Stop.place(printable(program.Stop.Path))
			}
		}
		if hits := len(program.Logged); hits > 0 || program.LoggedCut > 0 {
			said += "; " + counted(hits, "hit")
			if program.LoggedCut > 0 {
				said += fmt.Sprintf(", and %d more not kept", program.LoggedCut)
			}
		}
	} else if q.id != "" {
		said += " of " + q.id
	}
	out.WriteString(r.Answer.State + ": " + said)
	if len(rows) > q.limit {
		fmt.Fprintf(&out, "; printed the first %d of %d rows, --all prints every row", q.limit, len(rows))
	}
	for i, gap := range r.Answer.Unchecked {
		lead := "; "
		if i == 0 {
			lead = "; not checked: "
		}
		out.WriteString(lead + printable(gap.What) + " (" + printable(gap.Why) + ")")
	}
	out.WriteString(r.Answer.Declared + "\n")
	return out.String()
}

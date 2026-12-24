package debug

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/declared"
)

// Adapter is a row of data that says how one debug adapter is started,
// reached and asked to launch a program. The engine has no code for any one
// of them: it finds the row that serves a target, starts the row's command,
// speaks the Debug Adapter Protocol to it the way the row says, and sends the
// launch request the row writes for the kind of target. What a language gets
// is what its adapter offers, and the engine reports what it lacks.
type Adapter struct {
	Name  string   `json:"name" jsonschema:"how answers name the adapter"`
	Files []string `json:"files,omitzero" jsonschema:"the names of the files it debugs, as globs; a folder is served by the first row one of whose files it holds"`

	Needs   string `json:"needs,omitzero" jsonschema:"the program the command starts, looked for on the PATH the command gets"`
	Install string `json:"install,omitzero" jsonschema:"what to install when it is not there, in a few words"`
	Fetch   *Fetch `json:"fetch,omitzero" jsonschema:"the one build of the adapter that debug.install fetches, for a machine without needs on its PATH"`

	// Command is run in the folder of the target. {socket} is the path of a
	// Unix socket the engine listens on, and {port} a TCP port of this
	// machine that was free when the engine looked.
	Command []string          `json:"command" jsonschema:"the adapter's command and its arguments, with the placeholders {socket} and {port}"`
	Reach   Reach             `json:"reach" jsonschema:"how the protocol reaches it. stdio: on its standard input and output. dials: it connects to the Unix socket {socket}, which the engine listens on in a folder only the owner can read, so that nothing else can connect and no port is opened. listens: it listens on 127.0.0.1 at {port}, and the engine connects. serves: it listens on {socket}, in that folder, for as many connections as the engine makes, and runs on after a session, so the engine ends it. An adapter that starts the program in child sessions, asking for each with startDebugging, is reached by listens or serves, since each is a connection of its own"`
	Env     map[string]string `json:"env,omitzero" jsonschema:"variables added to the adapter's environment, and so to the program it starts"`

	Launch map[string]Launch `json:"launch" jsonschema:"the launch request for each kind of target the adapter takes: test, program, binary"`

	// Runners are the test runners whose tests the adapter debugs, for a row
	// whose test launch runs a runner's command. Which of them runs a
	// package, and how a path and a name are written for it, is in the row
	// of the same name in modules/tests.
	Runners []Runner `json:"runners,omitzero" jsonschema:"the test runners whose command its test launch runs, by the names of their rows; a test launch without any takes the target itself"`

	// Places says the output event the adapter sends for a logpoint's
	// message has the logpoint's file and line, which is how a hit is told
	// from what the program printed. Marks says the message arrives among
	// what the program prints, so the engine puts marks around it. A row
	// with neither has no logpoints: a hit that can't be told apart would be
	// left out and nothing would say.
	Places  bool   `json:"places,omitzero" jsonschema:"its output event for a logpoint's message carries the logpoint's file and line; logpoints are unavailable without this or marks"`
	Marks   bool   `json:"marks,omitzero" jsonschema:"it has the program print a logpoint's message, so the engine puts marks around the message and finds the hit between them"`
	Logged  string `json:"logged,omitzero" jsonschema:"a regular expression for what the adapter writes before a logpoint's message; it is cut from each hit"`
	Context string `json:"context,omitzero" jsonschema:"the context expressions are evaluated in, as the protocol names them: repl when absent, or watch for an adapter whose repl takes commands"`
	Unnamed string `json:"unnamed,omitzero" jsonschema:"a regular expression for the names of variables that are not the program's own, such as a result with no name; they are left out of a stop"`
	Own     string `json:"own,omitzero" jsonschema:"a regular expression for the name of the last scope that is a frame's own, for an adapter that marks the scopes around the function as local too"`
	Trace   string `json:"trace,omitzero" jsonschema:"a regular expression for a frame in the trace an exception carries, with the groups function, path and line: where it was thrown is read from there when the frames themselves are gone by the time the program stops"`
	Chatter string `json:"chatter,omitzero" jsonschema:"a regular expression for what the language's runtime prints because it is debugged; it is cut from the output"`
	Exit    string `json:"exit,omitzero" jsonschema:"a file the launch has the program's exit code written to, with {tmp}, for an adapter that never says it"`
	Leaves  string `json:"leaves,omitzero" jsonschema:"a glob for what the adapter leaves in the system's folder for temporary files when it is ended, with {pid} for its process; it is removed with the session"`
	// Stops are the exceptions the program stops at when the call names none.
	Stops []string `json:"stops,omitzero" jsonschema:"the adapter's filters for the exceptions the program stops at when the launch names none; those the adapter has on by default when absent"`
	// Lazy says the adapter binds a breakpoint when the file it is in loads,
	// so one not bound when it is set may bind later. Without it a breakpoint
	// that is not bound when it is set never will be.
	Lazy bool `json:"lazy,omitzero" jsonschema:"a breakpoint it has not bound may still bind once its file loads"`
}

// Launch is the launch request for one kind of target.
type Launch struct {
	Takes Takes `json:"takes" jsonschema:"what the target is. folder: a folder, and a file stands for the folder it is in, as a Go file does for its package. file: a file. tests: a file or a folder of a package, run by the package's own test runner, in the package's folder"`
	// Arguments has placeholders in its strings: {target} is the target's
	// absolute path, {dir} the folder the adapter runs in, {tmp} a folder
	// made for the session and removed with it, and {folder} the folder the
	// call is about. An array element that is {args} alone becomes the
	// program's arguments, and one that is {run} alone the words of Run. For
	// a runner's tests {command} is the runner's, {files} the files its
	// package names when all of it runs, and {paths} the path otherwise.
	Arguments api.JSONObject `json:"arguments" jsonschema:"the arguments of the DAP launch request, with the placeholders {target}, {dir}, {tmp}, {folder}, {args} and {run}, and for a test runner's tests {command}, {files} and {paths}"`
	Run       []string       `json:"run,omitzero" jsonschema:"the words {run} becomes when tests are selected by name, with {pattern}; the kind can't select by name when absent"`
}

// Runner is how the tests of one test runner are run under the adapter.
type Runner struct {
	Name    string `json:"name" jsonschema:"the name of the runner's row"`
	Command string `json:"command,omitzero" jsonschema:"what {command} in the launch's arguments becomes: shell text that is followed by the words of {run} and {paths}, and has what makes a test wait for as long as it is stopped"`
	Without string `json:"without,omitzero" jsonschema:"why the runner's tests can't be debugged by the adapter; it has no command then"`
}

// Fetch is one build of an adapter, which the engine fetches when it is told
// to and never by itself.
type Fetch struct {
	Version string   `json:"version"`
	URL     string   `json:"url" jsonschema:"a gzipped tar"`
	SHA256  string   `json:"sha256"`
	Size    int64    `json:"size" jsonschema:"bytes"`
	Needs   string   `json:"needs,omitzero" jsonschema:"the program that runs it, looked for on the PATH the command gets"`
	Command []string `json:"command" jsonschema:"the command that starts it, in place of the row's, with {fetched} for the folder it was unpacked in"`
}

type Reach string

const (
	Stdio   Reach = "stdio"
	Dials   Reach = "dials"
	Listens Reach = "listens"
	Serves  Reach = "serves"
)

func (Reach) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Stdio, Dials, Listens, Serves}}
}

type Takes string

const (
	Folder Takes = "folder"
	File   Takes = "file"
	// Tests is a file or a folder of a package, whose runner's row says what
	// it selects.
	Tests Takes = "tests"
)

func (Takes) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Folder, File, Tests}}
}

// Adapters are the built-in rows, in the order they are tried.
//
// dlv is started so that it dials the engine: dlv dap would otherwise listen
// on a port and print it, which any local process could connect to before
// the engine does. It builds the program without optimizations into {tmp},
// and sends what the program prints as output events.
//
// js-debug is the DAP server of vscode-js-debug. It starts the program in a
// child session it asks its client to open, and each worker thread and Node
// process the program starts in one more. A shell runs the program, since
// js-debug says nothing of its exit code. It waits for the source map of a
// file before the file runs: without that a breakpoint in the source binds
// after the lines it is on have run. node prints a logpoint's message like
// any other, and what the program writes to its standard output would be
// missing from the capture that gives a message its place.
var Adapters = []Adapter{
	{
		Name: "dlv", Files: []string{"*.go"},
		Needs: "dlv", Install: "go install github.com/go-delve/delve/cmd/dlv@latest",
		Command: []string{"dlv", "dap", "--client-addr=unix:{socket}"}, Reach: Dials,
		Launch: map[string]Launch{
			"test": {
				Takes:     Folder,
				Arguments: api.JSONObject(`{"mode": "test", "program": ".", "args": ["{run}", "{args}"], "output": "{tmp}/debuggee", "outputMode": "remote"}`),
				Run:       []string{"-test.run", "{pattern}"},
			},
			"program": {
				Takes:     Folder,
				Arguments: api.JSONObject(`{"mode": "debug", "program": ".", "args": ["{args}"], "output": "{tmp}/debuggee", "outputMode": "remote"}`),
			},
			"binary": {
				Takes:     File,
				Arguments: api.JSONObject(`{"mode": "exec", "program": "{target}", "args": ["{args}"], "outputMode": "remote"}`),
			},
		},
		Places:  true,
		Logged:  `^> \[Go \d+\]: `,
		Unnamed: `^~r\d+$`,
	},
	{
		Name:  "js-debug",
		Files: []string{"*.ts", "*.tsx", "*.mts", "*.cts", "*.js", "*.jsx", "*.mjs", "*.cjs"},
		Needs: "js-debug-adapter", Install: "the DAP server of vscode-js-debug, as js-debug-adapter",
		Fetch: &Fetch{
			Version: "1.151.0",
			URL:     "https://github.com/microsoft/vscode-js-debug/releases/download/v1.151.0/js-debug-dap-v1.151.0.tar.gz",
			SHA256:  "e106f4b93e28240a6d02587709c9b243b866f0fa4a2db3fc44d6e7f69bef27d4",
			Size:    1265567,
			Needs:   "node", Command: []string{"node", "{fetched}/js-debug/src/dapDebugServer.js", "{socket}"},
		},
		Command: []string{"js-debug-adapter", "{socket}"}, Reach: Serves,
		Env: map[string]string{"NO_COLOR": "1"},
		Launch: map[string]Launch{
			"program": {Takes: File, Arguments: node(`\"$@\"`, `"node", "{target}", "{args}"`)},
			"test":    {Takes: Tests, Arguments: node(`{command} \"$@\" {files}`, `"{run}", "{args}", "{paths}"`)},
		},
		Runners: []Runner{
			{Name: "vitest", Command: "vitest --run --no-file-parallelism --test-timeout=0 --hook-timeout=0"},
			// In a process of its own for each file, node opens no debugger
			// in the first, and says so.
			{Name: "node", Command: "node --test --test-isolation=none"},
			{Name: "bun", Without: "bun runs JavaScriptCore, whose debugging protocol js-debug does not speak: the tests would run to their end with no breakpoint bound"},
		},
		Marks:   true,
		Context: "watch",
		Own:     `^Local\b`,
		Trace:   `at (?:(?P<function>[^\n(]+) \()?(?P<path>(?:file://)?/[^\n:]+):(?P<line>\d+):\d+`,
		Chatter: `(?m)^(?:Debugger (?:listening|ending) on ws://.*|For help, see: https://nodejs\.org/.*|Debugger attached\.|Waiting for the debugger to disconnect\.\.\.)\n`,
		Exit:    "{tmp}/exit",
		Leaves:  "node-cdp.{pid}-*",
		Stops:   []string{"uncaught"},
		Lazy:    true,
	},
}

// node is js-debug's launch request for the shell text run, given words, as
// they are written in a JSON array. node listens for its debugger on a port
// of this machine, and tells whatever asks there the secret it takes to
// connect, unless it is told not to.
func node(run, words string) api.JSONObject {
	return api.JSONObject(`{"type": "pwa-node", "request": "launch", "name": "nyte", "cwd": "{dir}", "console": "internalConsole", "outputCapture": "std",
		"runtimeExecutable": "/bin/sh", "runtimeArgs": ["-c", "export NODE_OPTIONS=\"$NODE_OPTIONS --inspect-publish-uid=stderr\"; ` + run + `; echo $? >\"$0\"", "{tmp}/exit", ` + words + `],
		"skipFiles": ["<node_internals>/**", "**/node_modules/**"],
		"pauseForSourceMap": true, "outFiles": ["{dir}/**/*.(m|c|)js", "!**/node_modules/**"]}`)
}

// serving is the first row that debugs the target: a file by its name, a
// folder by the files it holds.
func serving(target string) *Adapter {
	names := []string{filepath.Base(target)}
	if entries, err := os.ReadDir(target); err == nil {
		names = names[:0]
		for _, entry := range entries {
			if !entry.IsDir() {
				names = append(names, entry.Name())
			}
		}
	}
	for i := range Adapters {
		for _, glob := range Adapters[i].Files {
			if slices.ContainsFunc(names, func(name string) bool {
				matched, _ := path.Match(glob, name)
				return matched
			}) {
				return &Adapters[i]
			}
		}
	}
	return nil
}

// started is the row as a folder has it started: the row, or a copy with
// what the folder declares for it. Words are put before its command, and
// variables after its own.
func (a Adapter) started(over declared.Adapter, folder string) Adapter {
	in := strings.NewReplacer("{folder}", folder)
	wrap := make([]string, len(over.Wrap))
	for i, word := range over.Wrap {
		wrap[i] = in.Replace(word)
	}
	a.Command = slices.Concat(wrap, a.Command)
	env := maps.Clone(a.Env)
	if env == nil {
		env = map[string]string{}
	}
	for name, value := range over.Env {
		env[name] = in.Replace(value)
	}
	a.Env = env
	if len(over.Launch) > 0 {
		launch := map[string]Launch{}
		for kind, how := range a.Launch {
			how.Arguments = merged(how.Arguments, over.Launch)
			launch[kind] = how
		}
		a.Launch = launch
	}
	return a
}

// merged is over put on base, object by object: a member of over replaces
// base's, unless both are objects, which are merged the same way.
func merged(base, over api.JSONObject) api.JSONObject {
	var under, above map[string]jsontext.Value
	if json.Unmarshal(base, &under) != nil || json.Unmarshal(over, &above) != nil {
		return over
	}
	for name, value := range above {
		if was, ok := under[name]; ok && was.Kind() == '{' && value.Kind() == '{' {
			value = jsontext.Value(merged(api.JSONObject(was), api.JSONObject(value)))
		}
		under[name] = value
	}
	out, _ := json.Marshal(under, json.Deterministic(true))
	return out
}

// target is what a call asks to debug, as its row takes it.
type target struct {
	// path is the file or the folder, dir the folder the adapter runs in,
	// folder the folder the call is about and tmp the session's own.
	path, dir, folder, tmp string
	args, run              []string
	// ran is how the target's test runner runs it.
	ran ran
}

// arguments writes the launch request's arguments for the target.
func (l Launch) arguments(t target) (jsontext.Value, error) {
	text := strings.NewReplacer("{target}", t.path, "{dir}", t.dir, "{tmp}", t.tmp, "{folder}", t.folder, "{command}", t.ran.command, "{files}", t.ran.files)
	words := map[string][]string{"{args}": t.args, "{run}": t.run, "{paths}": t.ran.paths}
	var fill func(value any) any
	fill = func(value any) any {
		switch value := value.(type) {
		case string:
			return text.Replace(value)
		case map[string]any:
			for name, inner := range value {
				value[name] = fill(inner)
			}
		case []any:
			filled := []any{}
			for _, inner := range value {
				alone, ok := inner.(string)
				if become, stands := words[alone]; ok && stands {
					for _, word := range become {
						filled = append(filled, word)
					}
					continue
				}
				filled = append(filled, fill(inner))
			}
			return filled
		}
		return value
	}
	var template map[string]any
	if err := json.Unmarshal(l.Arguments, &template); err != nil {
		return nil, fmt.Errorf("the row's launch arguments are not a JSON object: %w", err)
	}
	return json.Marshal(fill(template), json.Deterministic(true))
}

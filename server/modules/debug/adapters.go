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

	// Command is run in the folder of the target. {socket} is the path of a
	// Unix socket the engine listens on, and {port} a TCP port of this
	// machine that was free when the engine looked.
	Command []string          `json:"command" jsonschema:"the adapter's command and its arguments, with the placeholders {socket} and {port}"`
	Reach   Reach             `json:"reach" jsonschema:"how the protocol reaches it. stdio: on its standard input and output. dials: it connects to the Unix socket {socket}, which the engine listens on in a folder only the owner can read, so that nothing else can connect and no port is opened. listens: it listens on 127.0.0.1 at {port}, and the engine connects"`
	Env     map[string]string `json:"env,omitzero" jsonschema:"variables added to the adapter's environment, and so to the program it starts"`

	Launch map[string]Launch `json:"launch" jsonschema:"the launch request for each kind of target the adapter takes: test, program, binary"`

	// Asks names the requests the adapter sends its client and can't work
	// without, such as startDebugging. The engine answers none of them yet,
	// so a row that asks one is unavailable, and says so.
	Asks []string `json:"asks,omitzero" jsonschema:"the requests it sends the client and depends on"`

	// Places says the output event the adapter sends for a logpoint's
	// message has the logpoint's file and line, which is how a hit is told
	// from what the program printed. A row without it has no logpoints: a
	// hit that can't be told apart would be left out and nothing would say.
	Places  bool   `json:"places,omitzero" jsonschema:"its output event for a logpoint's message carries the logpoint's file and line; logpoints are unavailable without it"`
	Logged  string `json:"logged,omitzero" jsonschema:"a regular expression for what the adapter writes before a logpoint's message; it is cut from each hit"`
	Context string `json:"context,omitzero" jsonschema:"the context expressions are evaluated in, as the protocol names them: repl when absent, or watch for an adapter whose repl takes commands"`
	Unnamed string `json:"unnamed,omitzero" jsonschema:"a regular expression for the names of variables that are not the program's own, such as a result with no name; they are left out of a stop"`
	// Lazy says the adapter binds a breakpoint when the file it is in loads,
	// so one not bound when it is set may bind later. Without it a breakpoint
	// that is not bound when it is set never will be.
	Lazy bool `json:"lazy,omitzero" jsonschema:"a breakpoint it has not bound may still bind once its file loads"`
}

// Launch is the launch request for one kind of target.
type Launch struct {
	Takes Takes `json:"takes" jsonschema:"what the target is. folder: a folder, and a file stands for the folder it is in, as a Go file does for its package. file: a file"`
	// Arguments has placeholders in its strings: {target} is the target's
	// absolute path, {dir} the folder the adapter runs in, {tmp} a folder
	// made for the session and removed with it, and {folder} the folder the
	// call is about. An array element that is {args} alone becomes the
	// program's arguments, and one that is {run} alone the words of Run.
	Arguments api.JSONObject `json:"arguments" jsonschema:"the arguments of the DAP launch request, with the placeholders {target}, {dir}, {tmp}, {folder}, {args} and {run}"`
	Run       []string       `json:"run,omitzero" jsonschema:"the words {run} becomes when tests are selected by name, with {pattern}; the kind can't select by name when absent"`
}

type Reach string

const (
	Stdio   Reach = "stdio"
	Dials   Reach = "dials"
	Listens Reach = "listens"
)

func (Reach) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Stdio, Dials, Listens}}
}

type Takes string

const (
	Folder Takes = "folder"
	File   Takes = "file"
)

func (Takes) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Folder, File}}
}

// Adapters are the built-in rows, in the order they are tried.
//
// dlv is started so that it dials the engine: dlv dap would otherwise listen
// on a port and print it, which any local process could connect to before
// the engine does. It builds the program without optimizations into {tmp},
// and sends what the program prints as output events.
//
// js-debug is the DAP server of vscode-js-debug. It starts the program in a
// child session it asks its client to open, which the engine does not do.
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
		Command: []string{"js-debug-adapter", "{port}", "127.0.0.1"}, Reach: Listens,
		Launch: map[string]Launch{
			"program": {
				Takes:     File,
				Arguments: api.JSONObject(`{"type": "pwa-node", "program": "{target}", "args": ["{args}"], "cwd": "{dir}", "console": "internalConsole"}`),
			},
		},
		Asks:   []string{"startDebugging"},
		Places: true,
		Lazy:   true,
	},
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
	args                   []string
	run                    string
}

// arguments writes the launch request's arguments for the target.
func (l Launch) arguments(t target) (jsontext.Value, error) {
	text := strings.NewReplacer("{target}", t.path, "{dir}", t.dir, "{tmp}", t.tmp, "{folder}", t.folder)
	var run []string
	if t.run != "" {
		for _, word := range l.Run {
			run = append(run, strings.ReplaceAll(word, "{pattern}", t.run))
		}
	}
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
				switch inner {
				case "{args}":
					for _, arg := range t.args {
						filled = append(filled, arg)
					}
				case "{run}":
					for _, word := range run {
						filled = append(filled, word)
					}
				default:
					filled = append(filled, fill(inner))
				}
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

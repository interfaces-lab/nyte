package language

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"iter"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// passEvery is the least time between two looks at the diagnostics of a
	// file an editor has open, so that changes at once are looked at once and
	// a single one is not waited on. A file only the disk holds is left to
	// settle, since it can be empty while it is written.
	passEvery = 10 * time.Millisecond
	settleFor = 40 * time.Millisecond
	// quietFor is how long nothing has to change elsewhere before a file is
	// asked about again for it.
	quietFor = 200 * time.Millisecond
	// mostDeaths is how many times servers die of one text before it is left.
	mostDeaths = 3
	// troubledFor is how long servers have to die less often than that.
	troubledFor = time.Minute
	stopWithin  = 2 * time.Second
	idleFor     = 5 * time.Minute
)

type server struct {
	name              string
	commands          [][]string
	languages         map[string]string
	markers           []string
	scope             scope
	loads             loads
	options, settings jsontext.Value
	announce          bool
	// starts is what the folder the server runs for declares for it.
	starts starts
	// without is what of a folder that isn't trusted it runs without, as an
	// answer says it. It is empty when it runs with all there is.
	without string
	// misses is what the server's answer to a request leaves out though its
	// language counts it, by the request's method. An answer made from it
	// says so, and is never complete.
	misses map[string]string
	// diagnoses is the languages whose files the server answers
	// textDocument/diagnostic for though it names no diagnosticProvider. Its
	// answer for a file is then all it has to say about the file.
	diagnoses []string
	// tells says the server publishes all it has to say about a file once
	// each time the file is opened in it, with the version it was opened
	// at. A server that publishes in stages, or without the version, is not
	// one: nothing says which of its sets is the last.
	tells bool
	// places is how the server says which of the projects it loaded a file is
	// in. It answers a file it loaded by itself, in none of them, as if the
	// file were all there is, and finds errors there that the file doesn't
	// have where it is built.
	places placing
	// guesses is what an answer says of a file with none of the server's
	// markers above it that the server finds errors in. Without a marker
	// the server builds a file by guess, and the errors may be the guess's.
	guesses string
	// views is how the server lists the views it has of the code.
	views viewing
	// capabilities is what the client is said to handle for this server
	// beside what it handles for every server, as LSP writes capabilities.
	capabilities jsontext.Value
	// operations is how the server carries out each operation that changes
	// code, by the operation's name. One that is not here is one the server
	// does not offer.
	operations map[string]Operation
	// formatting is the options textDocument/formatting is asked with for a
	// text that has no line indented to read them from.
	formatting jsontext.Value
	// manifest is the name of the file that says what a project depends on.
	manifest string
	// withholds is the kinds of code action the server declares that it is
	// not asked for, each with why, which the answer to a caller that names
	// the kind says.
	withholds map[string]string
	// aliased is what stands between a thing's two names where a file imports
	// or exports it under another one. A server with it answers a rename with
	// such an alias where the name crosses files, and goes no further.
	aliased string
	// uncoded is what the server writes as the code of a finding it has no
	// code for, which says nothing of the finding. An answer leaves it out.
	uncoded string
	// unparsed is the source of the error the server finds in a file it
	// can't parse. It offers nothing to do to all of such a file, and
	// answers as it does for one with nothing to change.
	unparsed string
	// runs is what of a folder's the server runs, or loads, and can't be told
	// not to. It is then started only where the folder, and all below its
	// root, is trusted. guard has another server do without what is the
	// folder's, where the folder isn't trusted, or says why it can't be had to.
	runs  string
	guard func(g *guard, program string, row *server) (why string)
	// trusted tells a server to run what of the folder's it runs only when
	// told to, where the folder is trusted. What the folder declares for the
	// server goes over it.
	trusted func(program string, row *server)
	// loadsFrom is what a server loads from a folder that is trusted, beside
	// its own command, by its path in the folder. upward says it looks for
	// that in each folder above its root too, up to the first that has it, or
	// in all of them. loadedBy is the one of its commands that does, or empty
	// when each does.
	loadsFrom []string
	upward    reach
	loadedBy  string
	// harmless is the workspace/executeCommand commands that run nothing of
	// the folder's. No other is run where the folder isn't trusted.
	harmless []string
	// configures says the server asks for its configuration once it has
	// started, and answers as if it had none until it is answered: Oxfmt
	// leaves a file unformatted.
	configures bool
	// formatsOnSave says the server formats a file before it is saved, as an
	// editor of its language does by default.
	formatsOnSave bool
	// configs is the names of the config files the server reads, nearest first.
	configs []string
	// formats says the helper formats files, which is all it is started for
	// when a file is saved.
	formats bool
	// helper says the server runs beside the one for a file, such as a linter
	// or a formatter, and only where the project installs it in its own
	// node_modules/.bin. Its findings and fixes are added to the server's, and
	// it formats the file when it says it can.
	helper bool
}

// reach is how far above its root a server looks for what it loads.
type reach uint8

const (
	reachRoot reach = iota
	reachFirst
	reachAll
)

// An Operation is how a server carries out an operation that changes code,
// as its row says. The server is asked for the code actions of Kinds where
// the operation is addressed, or is run Command.
type Operation struct {
	// Kinds are the code action kinds asked for. Every action offered of
	// one of them is one the operation could be.
	Kinds []string
	// Command is a workspace/executeCommand command run in place of a code
	// action, and Arguments its arguments, as JSON. A string in them that
	// is ${name} stands for a value the caller has under that name, and
	// what holds it is left out when the caller has none.
	Command, Arguments string
	// Answers names, for a question the server asks before it runs a
	// command, by the question's id, the input of the caller that answers
	// it. A question that is not here is answered by the input named as
	// its id is.
	Answers map[string]string
	// Placeholder matches the name the server gives to what the operation
	// makes, such as an extracted function. With it the caller can have
	// that renamed.
	Placeholder string
	// Then is what is done to the text the edit leaves, in order, before
	// the edit is planned: rename, which renames what Placeholder matches
	// to the caller's name, and format, which formats each file changed.
	Then []string
	// Leaves is what the server is known to leave undone, which every
	// answer says.
	Leaves string
	// Parameter matches a parameter's name in the label the server's
	// signature help gives the parameter.
	Parameter string
	// Finding is the code of the finding the action is a fix for. The
	// action is then asked for at such a finding where the operation is
	// addressed, with the finding told.
	Finding string
	// Shows names files beside the manifest that the server must be shown
	// while Command runs. A server may write a file it is not shown itself,
	// as gopls writes go.sum, in place of sending the edit.
	Shows []string
	// Source is the source of the findings Command leaves on the manifest,
	// which are its answer, and Reads names how they, or the result of
	// Command, are read into rows.
	Source, Reads string
	// Already says that no edit from Command means the code is already as
	// it would make it: it refuses in words what it can't do. Without it, no
	// edit may be a server that passed over what was asked.
	Already bool
	// Reaches is what Command reaches over the network.
	Reaches string
	// Silent is what an answer with no row may also mean, where the server
	// says nothing when it could not find out.
	Silent string
}

// placing is a command that answers which projects files are in.
type placing struct {
	// command is the workspace/executeCommand command, files the name its
	// one argument lists the files' URIs under, and found the name its
	// answer lists the projects under: none, for a file in none.
	command, files, found string
	// outside is what an answer says of a file in none.
	outside string
	// loaded is a cheap command that fails for a file the server hasn't loaded,
	// such as one of another build.
	loaded string
}

// scope says how much one process of a server is run for: the package a
// file is in, which is the nearest folder holding one of the server's markers,
// or the workspace, which is the outermost such folder below the caller's.
type scope uint8

const (
	perPackage scope = iota
	perWorkspace
)

// loads says what a server answers from. One that loads what it is shown
// answers for the projects of the files it has open, and reads a file's text
// from the client. One that loads its root loads every project under it when
// it starts, reads the files it isn't shown from the disk, and keeps up with
// them through the changes it asks the client to watch for. It answers about
// a file without being shown it, loading the file then if it had not and can,
// and refuses one it can't load that way.
type loads uint8

const (
	loadsShown loads = iota
	loadsRoot
)

// indents is what the TypeScript servers are known to do to the lines a fix
// adds.
const indents = "the TypeScript server indents the lines it adds by 4 spaces, whatever the file is indented by"

var servers = []server{
	{
		name:      "gopls",
		commands:  [][]string{{"gopls"}},
		languages: map[string]string{".go": "go", "go.mod": "go.mod", "go.sum": "go.sum", "go.work": "go.work"},
		markers:   []string{"go.work", "go.mod"},
		scope:     perWorkspace,
		loads:     loadsRoot,
		diagnoses: []string{"go"},
		// gopls names the analyzer that found a thing as the finding's
		// source, and the analyzer's category for it as its code: default
		// where the analyzer has none.
		uncoded:  "default",
		unparsed: "syntax",
		guard:    guardGo,
		harmless: []string{
			"gopls.add_dependency", "gopls.add_import", "gopls.add_test", "gopls.apply_fix", "gopls.change_signature",
			"gopls.check_upgrades", "gopls.diagnose_files", "gopls.edit_go_directive", "gopls.extract_to_new_file",
			"gopls.implement_interface", "gopls.list_imports", "gopls.list_known_packages", "gopls.modify_tags",
			"gopls.modules", "gopls.move_declaration", "gopls.move_type", "gopls.package_symbols", "gopls.packages",
			"gopls.remove_dependency", "gopls.reset_go_mod_diagnostics", "gopls.split_package", "gopls.tidy",
			"gopls.update_go_sum", "gopls.upgrade_dependency", "gopls.vendor", "gopls.views", "gopls.vulncheck",
		},
		places:   placing{command: "gopls.packages", files: "Files", found: "Packages", outside: "in no package gopls builds here", loaded: "gopls.list_imports"},
		views:    viewing{command: "gopls.views", id: "ID"},
		options:  jsontext.Value(goplsSettings),
		settings: jsontext.Value(`{"gopls": ` + goplsSettings + `}`),
		// gopls offers an action that asks a question only to a client that
		// reads every kind of answer the action may ask for. It asks for a
		// file to move a declaration to, and for an interface to implement.
		// It is not told the client reads a string: it would then ask which
		// tags Add struct tags adds, which an editor that shows no question
		// could no longer run.
		capabilities:  jsontext.Value(`{"experimental": {"interactiveResolve": {"inputTypes": ["file", "lazyEnum"]}}}`),
		formatting:    jsontext.Value(`{"tabSize": 8, "insertSpaces": false}`),
		formatsOnSave: true,
		operations: map[string]Operation{
			"extract.function": {Kinds: []string{"refactor.extract.function"}, Placeholder: `^newFunction\d*$`, Then: []string{"rename"}},
			"extract.method":   {Kinds: []string{"refactor.extract.method"}, Placeholder: `^newMethod\d*$`, Then: []string{"rename"}},
			"extract.variable": {Kinds: []string{"refactor.extract.variable", "refactor.extract.variable-all"}, Placeholder: `^newVar\d*$`, Then: []string{"rename"}},
			"extract.constant": {Kinds: []string{"refactor.extract.constant", "refactor.extract.constant-all"}, Placeholder: `^newConst\d*$`, Then: []string{"rename"}},
			"extract.file":     {Kinds: []string{"refactor.extract.toNewFile"}, Then: []string{"format"}},
			"inline":           {Kinds: []string{"refactor.inline.call", "refactor.inline.variable"}, Then: []string{"format"}},
			"move": {
				Kinds: []string{"refactor.move.moveDeclaration"}, Answers: map[string]string{"file": "to"}, Then: []string{"format"},
				Leaves: "gopls moves a declaration without its doc comment, which stays in the file it leaves",
			},
			"signature": {
				Command:   "gopls.change_signature",
				Arguments: `[{"Location": "${location}", "NewParams": "${parameters}", "NewResults": "${results}", "ResolveEdits": true}]`,
				Parameter: `^[\pL_][\pL\pN_]*`,
			},
			"signature.unused": {Kinds: []string{"refactor.rewrite.removeUnusedParam"}},
			// gopls has a fix for what an analyzer finds only once it has
			// checked the file's package in full, which this has it do.
			"settle":  {Command: "gopls.diagnose_files", Arguments: `[{"Files": "${uris}"}]`},
			"fix":     {Kinds: []string{"quickfix"}},
			"fix.all": {Kinds: []string{"source.fixAll"}},
			"imports": {Kinds: []string{"source.organizeImports"}},
			"implement": {
				Kinds: []string{"refactor.rewrite.implementInterface"}, Answers: map[string]string{"interface": "interface", "typeParam": "type_arguments"},
			},
			"generate.test": {
				Kinds: []string{"source.addTest"}, Then: []string{"format"},
				Leaves: "gopls writes the test whether or not one of its name is there, and two of one name do not build",
			},
			"generate.fill": {Kinds: []string{"refactor.rewrite.fillStruct"}},
			"deps.upgrades": {
				Command: "gopls.check_upgrades", Arguments: `[{"URI": "${manifest}", "Modules": ["all"]}]`,
				Source: "upgrade available", Reads: "gopls upgrade", Reaches: "the Go module proxy (GOPROXY)",
				Silent: "gopls found none, and finds none and says nothing when it cannot reach the module proxy",
			},
			"deps.vulnerabilities": {
				Command: "gopls.vulncheck", Arguments: `[{"URI": "${manifest}", "Pattern": "./..."}]`,
				Reads: "govulncheck", Reaches: "the Go vulnerability database (GOVULNDB)",
			},
			"upgrade": {
				Command: "gopls.upgrade_dependency", Arguments: `[{"URI": "${manifest}", "GoCmdArgs": ["${spec}"], "AddRequire": false}]`,
				Already: true, Shows: []string{"go.sum"}, Reaches: "the Go module proxy (GOPROXY)",
			},
			"tidy": {
				Command: "gopls.tidy", Arguments: `[{"URIs": ["${manifest}"]}]`,
				Already: true, Shows: []string{"go.sum"}, Reaches: "the Go module proxy (GOPROXY)",
			},
		},
		manifest: "go.mod",
		withholds: map[string]string{
			"refactor.move.moveType": "gopls moves a type on its own only to otherpkg/destfile.go beside the type's file, whatever destination it is given, so it is not asked to; code.move moves a type as a declaration, with its methods",
		},
	},
	{
		name:      "typescript",
		configs:   []string{"tsconfig.json", "jsconfig.json"},
		commands:  [][]string{{"typescript-language-server", "--stdio"}, {"tsgo", "--lsp", "--stdio"}, {"tsc", "--lsp", "--stdio"}},
		languages: scripts,
		markers:   []string{"tsconfig.json", "jsconfig.json", "package.json"},
		scope:     perWorkspace,
		misses:    map[string]string{"textDocument/implementation": "what fits the type without naming it"},
		options:   jsontext.Value(typescriptOptions),
		settings:  jsontext.Value(typescriptSettings),
		announce:  true,
		aliased:   " as ",
		guard:     guardTypeScript,
		trusted:   trustedTypeScript,
		loadsFrom: []string{"node_modules/typescript/lib", ".vscode/pnpify/typescript/lib", ".yarn/sdks/typescript/lib", ".pnpm/sdks/typescript/lib"},
		upward:    reachFirst,
		loadedBy:  "typescript-language-server",
		harmless: []string{
			"_typescript.applyCompletionCodeAction", "_typescript.applyFixAllCodeAction", "_typescript.applyRefactoring",
			"_typescript.applyRenameFile", "_typescript.applyWorkspaceEdit", "_typescript.goToSourceDefinition",
			"_typescript.organizeImports", "_typescript.selectRefactoring",
		},
		// The TypeScript servers format with 4 spaces unless told otherwise.
		formatting: jsontext.Value(`{"tabSize": 4, "insertSpaces": true}`),
		operations: map[string]Operation{
			"fix":     {Kinds: []string{"quickfix"}, Leaves: indents},
			"fix.all": {Kinds: []string{"source.fixAll.ts"}, Leaves: indents},
			"imports": {Kinds: []string{"source.organizeImports.ts"}},
			// A class that says it implements an interface and lacks a
			// member of it has finding 2420, and the fix for that adds them.
			"implement": {Kinds: []string{"quickfix"}, Finding: "2420", Leaves: indents},
		},
	},
	{
		name:      "rust-analyzer",
		commands:  [][]string{{"rust-analyzer"}},
		languages: map[string]string{".rs": "rust"},
		markers:   []string{"Cargo.toml"},
		// rust-analyzer.toml and .cargo/config.toml name programs whatever
		// the client says, and rustup starts what rust-toolchain.toml names.
		runs: "runs its build scripts and macros, and the programs its Rust settings name",
		// Cargo.toml above may be that of the workspace the package is in.
		loadsFrom: []string{"rust-toolchain", "rust-toolchain.toml", ".cargo", "Cargo.toml"},
		upward:    reachAll,
	},
	{
		name:     "clangd",
		commands: [][]string{{"clangd"}},
		harmless: []string{"clangd.applyFix", "clangd.applyTweak"},
		languages: map[string]string{
			".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hpp": "cpp",
			".m": "objective-c", ".mm": "objective-cpp",
		},
		markers: []string{"compile_commands.json", "compile_flags.txt"},
		tells:   true,
		guesses: "clangd finds errors building by guess, with no compile_commands.json or compile_flags.txt",
	},
	{
		name:      "sourcekit-lsp",
		commands:  [][]string{{"sourcekit-lsp"}},
		languages: map[string]string{".swift": "swift"},
		markers:   []string{"Package.swift"},
		runs:      "runs its Package.swift, and the program its buildServer.json names",
	},
	{
		name:      "pyright",
		commands:  [][]string{{"basedpyright-langserver", "--stdio"}, {"pyright-langserver", "--stdio"}},
		languages: map[string]string{".py": "python"},
		markers:   []string{"pyproject.toml", "setup.py", "requirements.txt"},
		guard:     guardPython,
		loadsFrom: []string{".venv/bin/python"},
		harmless:  []string{"basedpyright.organizeimports", "pyright.organizeimports", "pyright.addoptionalforparam"},
	},
	{
		name:       "oxlint",
		helper:     true,
		configs:    []string{".oxlintrc.json", "oxlint.config.ts"},
		commands:   [][]string{{"oxlint", "--lsp"}},
		languages:  scripts,
		markers:    []string{"package.json"},
		scope:      perWorkspace,
		runs:       "loads its config, which can be code",
		configures: true,
	},
	{
		name:       "oxfmt",
		helper:     true,
		configs:    []string{".oxfmtrc.json", ".oxfmtrc.jsonc", "oxfmt.config.ts"},
		commands:   [][]string{{"oxfmt", "--lsp"}},
		languages:  scripts,
		markers:    []string{"package.json"},
		scope:      perWorkspace,
		runs:       "loads its config, which can be code",
		configures: true,
		formats:    true,
	},
}

// scripts is the files of TypeScript and JavaScript, with their language IDs.
var scripts = map[string]string{
	".ts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".jsx": "javascriptreact",
	".mts": "typescript", ".cts": "typescript", ".mjs": "javascript", ".cjs": "javascript",
}

type Language struct {
	files *workspace.Workspace
	trees *tree.Ledger
	// declares answers with what a folder declares for its servers.
	declares func(ctx context.Context, folder string) (Declared, error)
	trusts   Trusts
	ctx      context.Context
	stop     context.CancelFunc

	mu      sync.Mutex
	closed  bool
	running map[key]*instance
	texts   *texts
	// decided counts the owner's decisions about folders, restarts and the
	// languages assigned to files, and moved is closed at each.
	decided uint64
	moved   chan struct{}

	asking sync.Mutex
	asked  map[string]said

	// assigned is the language a client assigned each file, by its absolute path.
	assigning sync.Mutex
	assigned  map[string]string
}

type (
	// A server started with what a folder declares is one of its own.
	key struct{ server, root, command, declared string }

	fileParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path"`
	}
	requestParams struct {
		api.Object
		Folder abs.Path       `json:"folder"`
		Path   string         `json:"path"`
		Method string         `json:"method"`
		Params api.JSONObject `json:"params"`
	}
	answered struct {
		api.Object
		Result value `json:"result"`
	}
	tokened struct {
		api.Object
		Types     []string `json:"types"`
		Modifiers []string `json:"modifiers"`
		Data      []uint32 `json:"data"`
	}
	diagnosed struct {
		api.Object
		Diagnostics []api.JSONObject `json:"diagnostics"`
		Off         Off              `json:"off,omitzero" jsonschema:"why no server is started for the file, when that is for want of trust. diagnostics is empty then and says nothing of the file. The call stays open, and an event without it comes once the folder is trusted and the server answers"`
	}
	// Off is a server that isn't started because a folder isn't trusted.
	Off struct {
		api.Object
		Why    string `json:"why" jsonschema:"what isn't trusted, and what the server would run there, as a clause"`
		Folder string `json:"folder,omitzero" jsonschema:"the folder to trust, with workspace.trust; absent when it is one below the server's root"`
	}
	statuses struct {
		api.Object
		Servers []Status `json:"servers"`
	}
)

type State string

const (
	StateStarting State = "starting"
	StateReady    State = "ready"
	StateFailed   State = "failed"
	StateMissing  State = "missing"
	// StateUntrusted is a server that isn't started because it would run, or
	// load, what is in a folder that isn't trusted.
	StateUntrusted State = "untrusted"
)

func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateStarting, StateReady, StateFailed, StateMissing, StateUntrusted}}
}

// Kind is what a server is for a file.
type Kind string

const (
	KindServer    Kind = "server"
	KindLinter    Kind = "linter"
	KindFormatter Kind = "formatter"
)

func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{KindServer, KindLinter, KindFormatter}}
}

func (s *server) kind() Kind {
	switch {
	case s.helper && s.formats:
		return KindFormatter
	case s.helper:
		return KindLinter
	}
	return KindServer
}

type Status struct {
	Name      string    `json:"name"`
	Kind      Kind      `json:"kind" jsonschema:"what the server is for the file: its language server, or a helper beside it that lints or formats"`
	Root      string    `json:"root"`
	State     State     `json:"state"`
	Message   string    `json:"message,omitzero"`
	Untrusted string    `json:"untrusted,omitzero" jsonschema:"the folder that isn't trusted, for which the server is not started, or runs without what message says; workspace.trust of it changes that. Absent when trusting a folder changes nothing, or when the one that isn't trusted is below the root"`
	Progress  *Progress `json:"progress,omitzero"`
	Declared  string    `json:"declared,omitzero" jsonschema:"what the folder's .nyte/code.json declares for the server that it runs without, and why; absent when it declares nothing for it, or it is used"`
	Config    string    `json:"config,omitzero" jsonschema:"the config file the server reads for the file: the nearest of its names in the file's folder or one above it, up to the root, as an absolute path; absent when there is none"`
}

type value jsontext.Value

func (v value) MarshalJSONTo(enc *jsontext.Encoder) error { return enc.WriteValue(jsontext.Value(v)) }
func (value) JSONSchema() *jsonschema.Schema              { return &jsonschema.Schema{} }

type target struct{ folder, path string }

type launchPolicy uint8

const (
	keepFailed launchPolicy = iota
	restartFailed
)

// New makes the module. declares answers with what a folder declares for its
// servers, as its owner lets it, and trusts with whether they trust a folder.
func New(files *workspace.Workspace, trees *tree.Ledger, declares func(ctx context.Context, folder string) (Declared, error), trusts Trusts) *Language {
	ctx, stop := context.WithCancel(context.Background())
	return &Language{files: files, trees: trees, declares: declares, trusts: trusts, ctx: ctx, stop: stop, running: map[key]*instance{}, moved: make(chan struct{}), asked: map[string]said{}, assigned: map[string]string{}, texts: &texts{of: map[int]text{}}}
}

func (l *Language) Close() error {
	l.mu.Lock()
	l.closed = true
	running := slices.Collect(maps.Values(l.running))
	l.running = map[key]*instance{}
	l.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), stopWithin)
	defer cancel()

	var stopping sync.WaitGroup
	for _, in := range running {
		stopping.Go(func() { in.shutdown(ctx) })
	}
	stopping.Wait()
	l.stop()

	for _, in := range running {
		<-in.done
	}
	return nil
}

func (l *Language) Methods() []api.Method {
	const within = " folder is an absolute path and path is relative to it. The server for the file is the first one installed among those that serve it: gopls for Go; typescript-language-server, tsgo or tsc --lsp for TypeScript and JavaScript; rust-analyzer; clangd for C, C++ and Objective-C; sourcekit-lsp for Swift; basedpyright or pyright for Python. It runs for the project the file is in, whose root is a folder holding a file that marks one, or folder when there is none between the file and folder. gopls and the TypeScript servers run once for a workspace: the root is the outermost such folder, the one nearest folder, holding go.work or go.mod for Go, and tsconfig.json, jsconfig.json or package.json for TypeScript and JavaScript, so one process answers for every package below it. The others run once for a package: the root is the nearest such folder, holding Cargo.toml, compile_commands.json or compile_flags.txt, Package.swift, or pyproject.toml, setup.py or requirements.txt. A server is looked for in the node_modules/.bin of the root and of each folder above it up to folder, then in those from the file's folder up to the root, then on the PATH, so what the workspace installs wins over what one package carries. Files under one root that find different commands get a process each. A file no server serves, or whose server isn't installed, is not_found with what to install. In a folder the owner trusts, as workspace.trust says, a server is started as the folder's .nyte/code.json declares for it under providers, by the server's name: with the words of wrap before its command, the variables of env added to its environment, and options and settings put, object by object, over what it is initialized with and what it is answered when it asks for its configuration. tsc --lsp and tsgo are initialized there with runExternalCode, so they run the content mappers its tsconfig.json names, unless the folder declares the option false. A server started so is a process of its own, which a folder that declares nothing for it, or something else, does not get. In a folder that is not trusted, which the file's own folder and the root have to be, nothing of the folder is started: the file starts nothing, a server is looked for on the PATH alone, outside of the folder, and runs with no code of the folder's. typescript-language-server is told of a TypeScript outside of it, basedpyright and pyright of a Python outside of it, and tsc --lsp and tsgo run no content mapper. rust-analyzer and sourcekit-lsp can't be told, and are not started. The same goes for a file in a trusted folder when a folder below the server's root is denied, or one around it that the server would load something from is not trusted. Such a file is a conflict that says why."
	return []api.Method{
		api.Define("language.request", "Send one Language Server Protocol request to the server for a file and answer with its result, as the server sent it, but that an edit in it that names no version of a text it changes is given the one the server was shown. Completions asked for by a character the server doesn't complete after are asked for as if by hand. method is the LSP method, such as textDocument/definition, and params are its LSP params, passed on untouched: name the file in them as a file:// URI of its absolute path, and expect file:// URIs in the answer. Before the request goes, the server is shown the file's text as its editors share it, unsaved changes included. A server that is starting is waited for. An error the server answers with is a bad_request carrying its message. Cancel the call to cancel the request. The server was told the client handles what VS Code's does: snippets in completions, signature help with parameter label offsets, code actions resolved for their edit, inlay hints, folding and selection ranges, linked editing, call hierarchy, workspace symbols, and formatting of a file, a range or as you type. A workspace edit the server answers with, as for textDocument/rename or a code action's edit, is applied with language.apply. A workspace edit that the server sends while it works on a request, such as workspace/applyEdit after workspace/executeCommand runs a code action's command, is applied as language.apply applies one, before the call answers. The server is told whether it was applied, and why not. Helpers run beside the server for a file where the project installs them in its own node_modules/.bin and the folder is trusted: oxlint and oxfmt for TypeScript and JavaScript. One that formats answers textDocument/formatting and textDocument/rangeFormatting in place of the server. textDocument/codeAction lists the helpers' actions after the server's, each with nyteServer naming the helper, and waits at most 300 ms for them. codeAction/resolve goes to the helper an action names, and workspace/executeCommand to the helper whose commands include the command."+within, l.request),
		api.Define("language.apply", "Apply a workspace edit, as LSP writes one, that the server for a file answered with, such as for textDocument/rename, a code action's edit or workspace/willRenameFiles. Its changes are applied in order. An edit to a file that a document holds changes the text its editors share and leaves it unsaved, and documents.open sends the change with the origin language. An edit to any other file, and making, moving and deleting files, change the disk, and a deleted file goes to the Trash. An edit made for a version of a file's text, as the server numbered the versions it was shown, applies only while the text is that version. An edit for an older version is a conflict, found before anything is changed, so nothing changes. When a change fails, the ones before it are undone and the call is a conflict that says why, and names the files that could not be put back: one changed again since, one moved over another, or a deleted one, which is in the Trash. An edit that moves, deletes or overwrites a file with unsaved changes is a conflict. The server is then shown the files it was shown, as they are now."+within, l.edit),
		api.Stream("language.diagnostics", "Follow the diagnostics for a file. The call stays open and sends an event whenever the list changes. diagnostics holds every LSP diagnostic the server has for the file. The first event comes once the server is ready. The server is shown the file's text as its editors share it, and again whenever it changes, so unsaved changes are diagnosed too. A server that pulls diagnostics is asked again when it says they changed and, where it says they can depend on other files, once no file has changed for a moment. When the server dies, another is started and asked. When the same text kills that one too, the list is empty until the text changes. The diagnostics of the helpers that run beside the server, as language.request says, follow the server's, once the server has sent its first. A helper that fails leaves out only its own. One that reported an error, as oxlint and oxfmt report a config they can't read, and that reads a config file for the file, as language.status names it, leaves in their place a warning at the file's start, with source its name, that says it is not running, names the config file relative to folder and gives its message, until it runs again. Where the server isn't installed and a helper can run, the helpers' diagnostics come alone in place of not_found, and the server is looked for again at the next language.restart, workspace.trust or language.assign. Cancel the call to stop."+within, l.diagnostics, api.Repeatable),
		api.Stream("language.refreshes", "Follow when to ask the server for a file again for its inlay hints, with language.request and textDocument/inlayHint. Each event, which is empty, says to ask now. The first comes once the server is ready, and another each time the server asks with workspace/inlayHint/refresh, as once its project has loaded, and when the owner decides on a folder, a restart or the file's language. After the server ends, the next comes with the next of those decisions. The server is started when it isn't running. A file no server serves, or whose server can't start, ends the call as language.request would fail. An edit to the file asks for nothing: a client asks again after one itself. Cancel the call to stop."+within, l.refreshes, api.Repeatable),
		api.Define("language.tokens", "Say what each name in a file is, as the server for it sees it, so an editor can colour names by meaning: a package apart from a type, a parameter apart from a field. types and modifiers are the server's legend, and data its semantic tokens for the whole file in the LSP encoding, five numbers to a token: the line after the last token's, the UTF-16 column after the last token's start on the same line or from the line's start, the length, the index of its type in types, and a bit for each of its modifiers. The tokens are for the file's text as its editors share it when the call is answered. All three are empty when the server colours no names."+within, l.tokens, api.Repeatable),
		api.Define("language.status", "Say how the servers that serve a file are doing, starting them when they aren't running. Each has its name, the root of the project it runs for, and state: starting, ready, failed with message saying what went wrong, missing with message naming the commands looked for, or untrusted with message saying why it is not started in a folder that is not trusted. A ready server says in message what it runs without there. progress is the work the server last reported on, such as loading a project. It has a title, a message and a percentage when the server gave them, and done once the work has ended and no other work goes on. It is absent until the server reports work. declared says what the folder's .nyte/code.json declares for the server that it runs without, as in a folder that is not trusted. A server that failed is started again by the next language.request or language.diagnostics. A helper is listed when it serves the file and may be started there."+within, l.status, api.Repeatable),
		api.Define("language.assign", "Serve a file as the language a client assigns it, as an editor's language mode does, in place of the language its name says. language is an LSP language ID, such as typescript, typescriptreact, javascript, go or python: the file is then served by the servers of that language, helpers among them, which every other language method goes by, and opened in them with that ID. One that no server has, such as json or plaintext, has no server serve the file: language.status lists none, and language.request is not_found. Absent, the file is served by its name again. Servers that have the file open close it, and those of its language open it again as that language. A language.diagnostics call that follows the file goes with it: it sends what the servers of the new language find, or an empty list while none serves it. The assignment is kept in the server's memory only, by the file, and is gone after the server restarts: a client sends it again when it opens the file. folder is an absolute path and path is relative to it.", l.assign),
		api.Define("language.restart", "End the servers that serve a file, its helpers among them, so that the next call for it starts them again: after a config file changed, or when one is stuck. A failed one is started again at once.", l.restart),
		api.Define("language.uses", "List every use of the name written at a place, its declaration among them, as the server for the file answers textDocument/references. A server that answers only for the projects of the files it is shown, as the TypeScript servers do, is first shown every file under its root that has the name in its text, as a whole word in the same case, among the files files.search reads. A server that loads its root, as gopls does, is asked as it is. others lists the files that have the name and no use in the answer: there it names something else, or is in a comment or a string. unchecked lists those of them where it may be the name asked about though the server does not say so. A server that is shown the files is asked where the name leads in each other file it serves, at each place it is written at, and the file is unchecked when one leads to the file the asked name is declared in, a file of that file's package that the search does not read, as a built copy of it is, or a place in the file itself that the server has nothing to say of, as an import it can't follow. A file is unchecked too when the server fails to answer for it, and every such file when the server does not say where the asked name is declared. A server that loads its root is asked which files it loaded instead, and any other that has the name is unchecked, such as one of another build of the code. state is complete when every file that has the name was put to the server and none is unchecked; partial, with why, when some are, when more than 1000 files have the name, of which the first 1000 in path order are looked at, or when it has more than 1000 uses, of which the first 1000 are listed; and unavailable, with why, when no server answers for the file, no name is written at the place or the server refused. The same code gives the same answer."+within, Again(l.uses), api.Repeatable),
		api.Define("language.move", "Move or rename a file or a folder as files.move does, and update what refers to it, such as the imports of other files. Before the move, the servers running for the projects it is in, and the server for the file, which is started when it isn't running, are asked with workspace/willRenameFiles when they say they handle such a move. After the move, the edits they answered are applied as language.apply applies them, with an edit to a moved file applied at its new path, and the servers are told with workspace/didRenameFiles. When a server can't answer, nothing moves and the call fails. When a file to be moved has a document with unsaved changes, nothing moves and the call is a conflict: save or drop the changes first. When some edits couldn't be applied, the move stays done and the call is a conflict that says which. from and to are paths relative to folder, which is an absolute path. A path that leads out of the folder is refused.", l.move),
	}
}

func (l *Language) open(ctx context.Context, folder, path string) (t target, in *instance, release func(), err error) {
	if t, err = locate(folder, path); err != nil {
		return target{}, nil, nil, err
	}
	if in, release, err = l.serving(ctx, t); err != nil {
		return target{}, nil, nil, err
	}
	if _, err := in.sync(t); err != nil {
		release()
		return target{}, nil, nil, err
	}
	return t, in, release, nil
}

func (l *Language) request(ctx context.Context, _ api.Owner, p requestParams) (answered, error) {
	result, err := l.Request(ctx, string(p.Folder), p.Path, p.Method, p.Params)
	if _, died := errors.AsType[*DiedError](err); died && p.Method != "workspace/executeCommand" {
		result, err = l.Request(ctx, string(p.Folder), p.Path, p.Method, p.Params)
	}
	if err != nil {
		return answered{}, err
	}
	return answered{Result: value(result)}, nil
}

// edits is the requests a server answers with an edit.
var edits = []string{"textDocument/rename", "textDocument/codeAction", "codeAction/resolve", "workspace/willRenameFiles"}

func (l *Language) Request(ctx context.Context, folder, path, method string, params any) (jsontext.Value, error) {
	t, err := locate(folder, path)
	if err != nil {
		return nil, err
	}
	main := func() (jsontext.Value, error) {
		_, in, release, err := l.open(ctx, folder, path)
		if err != nil {
			return nil, err
		}
		defer release()
		return l.ask(ctx, in, folder, method, params)
	}
	if !slices.Contains(helped, method) {
		return main()
	}
	raw, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	switch method {
	case "codeAction/resolve":
		var action map[string]jsontext.Value
		if err := json.Unmarshal(raw, &action); err != nil {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: err.Error()}
		}
		var name string
		if json.Unmarshal(action["nyteServer"], &name) != nil || name == "" {
			return main()
		}
		delete(action, "nyteServer")
		for s := range l.servers(t) {
			if s.helper && s.name == name {
				answer, err := l.helped(ctx, t, s, folder, method, action)
				return tagged(answer, name, err)
			}
		}
		return nil, &api.Error{Code: api.CodeNotFound, Message: name + ", which offered the action, doesn't serve " + path}
	case "workspace/executeCommand":
		var asked struct {
			Command string `json:"command"`
		}
		_ = json.Unmarshal(raw, &asked)
		if in, release := l.commanding(t, asked.Command); in != nil {
			defer release()
			return l.ask(ctx, in, folder, method, params)
		}
	case "textDocument/codeAction":
		var helpers []*server
		for s := range l.servers(t) {
			if s.helper {
				helpers = append(helpers, s)
			}
		}
		answers := make([]jsontext.Value, len(helpers))
		var asking sync.WaitGroup
		for i, s := range helpers {
			asking.Go(func() {
				within, cancel := context.WithTimeout(ctx, helpWithin)
				defer cancel()
				answer, err := l.helped(within, t, s, folder, method, params)
				answers[i], _ = tagged(answer, s.name, err)
			})
		}
		answer, err := main()
		asking.Wait()
		if err != nil {
			return nil, err
		}
		return joined(append([]jsontext.Value{answer}, answers...))
	default:
		for s := range l.servers(t) {
			if s.helper && s.formats {
				if answer, err := l.helped(ctx, t, s, folder, method, params); !errors.Is(err, errNotOffered) {
					return answer, err
				}
			}
		}
	}
	return main()
}

// errNotOffered is that a helper doesn't answer a request, or isn't started.
var errNotOffered = errors.New("the helper doesn't answer that here")

// helped asks a helper for a file a request, starting it when it isn't
// running. It is errNotOffered when the helper can't be started or doesn't
// answer the request, and when the helper reported its config broken.
func (l *Language) helped(ctx context.Context, t target, s *server, folder, method string, params any) (jsontext.Value, error) {
	in, release, err := l.helping(ctx, t, s)
	if err != nil {
		return nil, errNotOffered
	}
	defer release()
	if provider, named := providers[method]; named && !in.offers(method, provider) {
		return nil, errNotOffered
	}
	if _, err := in.sync(t); err != nil {
		return nil, err
	}
	answer, err := l.ask(ctx, in, folder, method, params)
	if in.broken() {
		return nil, errNotOffered
	}
	return answer, err
}

// commanding is the helper running for a file whose commands include one, held.
func (l *Language) commanding(t target, command string) (*instance, func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for k, in := range l.running {
		var commands []string
		if !in.server.helper || in.root != t.root(in.server) || json.Unmarshal(in.capability("executeCommandProvider.commands"), &commands) != nil || !slices.Contains(commands, command) {
			continue
		}
		rel, _ := filepath.Rel(in.root, t.file())
		return in, l.keep(k, in, rel)
	}
	return nil, nil
}

// Format formats a file's document before it is saved: with a helper that
// formats it, as the project's own formatter, or else with its server where
// the server formats on save, as gopls does. It waits at most formatWithin, and
// formats nothing when the text changed since it was called, when the
// formatter fails or reports its config broken, or after that.
func (l *Language) Format(ctx context.Context, folder, path string) {
	t, err := locate(folder, path)
	if err != nil {
		return
	}
	before, err := l.files.Text(folder, path, "")
	if err != nil {
		return
	}
	var late sync.Mutex
	gaveUp := false
	done := make(chan struct{})
	go func() {
		defer close(done)
		ctx, cancel := context.WithTimeout(ctx, formatWithin)
		defer cancel()
		in, release := l.formatter(ctx, t)
		if in == nil {
			return
		}
		defer release()
		if _, err := in.sync(t); err != nil {
			return
		}
		asked := l.server(in, folder, time.Now(), nil)
		if rel, _ := in.within(t.file()); asked.seen[rel] != hashed(before.Text) {
			return
		}
		options := in.server.formatting
		if options == nil {
			options = jsontext.Value(`{"tabSize": 2, "insertSpaces": true}`)
		}
		answer, err := in.call(ctx, "textDocument/formatting", map[string]any{"textDocument": map[string]string{"uri": t.uri()}, "options": options})
		if err != nil || in.broken() {
			return
		}
		edit, err := json.Marshal(map[string]any{"changes": map[string]jsontext.Value{t.uri(): answer}})
		if err == nil {
			edit, err = asked.versioned(edit)
		}
		late.Lock()
		defer late.Unlock()
		if err == nil && !gaveUp {
			_ = in.edit(ctx, edit)
		}
	}()
	select {
	case <-done:
	case <-time.After(formatWithin):
		late.Lock()
		gaveUp = true
		late.Unlock()
	}
}

// formatter is what formats a file on save, held: the first helper that
// formats it, or its server where the server formats on save. A server that
// doesn't is not started for it.
func (l *Language) formatter(ctx context.Context, t target) (*instance, func()) {
	for s := range l.servers(t) {
		if !s.helper || !s.formats {
			continue
		}
		if in, release, err := l.helping(ctx, t, s); err == nil {
			if in.offers("textDocument/formatting", providers["textDocument/formatting"]) {
				return in, release
			}
			release()
		}
	}
	if c, _, err := l.resolve(ctx, t); err != nil || c.server == nil || !c.server.formatsOnSave {
		return nil, nil
	}
	in, release, err := l.serving(ctx, t)
	if err != nil {
		return nil, nil
	}
	return in, release
}

// retryHelperAfter is how long a helper that failed is left before it is
// started again.
const retryHelperAfter = 3 * time.Second

// formatWithin is how long a save waits for the file to be formatted.
const formatWithin = 2 * time.Second

// helped is the requests the helpers for a file answer too: they format it
// when they say they can, add their code actions to the server's, and resolve
// and run what is theirs.
var helped = []string{"textDocument/formatting", "textDocument/rangeFormatting", "textDocument/codeAction", "codeAction/resolve", "workspace/executeCommand"}

// providers is the capability a server names for each request a helper
// answers by itself.
var providers = map[string]string{
	"textDocument/formatting":      "documentFormattingProvider",
	"textDocument/rangeFormatting": "documentRangeFormattingProvider",
	"textDocument/codeAction":      "codeActionProvider",
}

// helpWithin is how long the server's code actions wait for a helper's.
const helpWithin = 300 * time.Millisecond

// tagged names the helper that answered with code actions in each of them, as
// nyteServer, so that codeAction/resolve goes back to it.
func tagged(answer jsontext.Value, name string, err error) (jsontext.Value, error) {
	if err != nil || len(answer) == 0 || answer[0] == 'n' {
		return answer, err
	}
	var actions []map[string]any
	list := answer[0] == '['
	if !list {
		var action map[string]any
		if err := json.Unmarshal(answer, &action); err != nil {
			return nil, err
		}
		actions = []map[string]any{action}
	} else if err := json.Unmarshal(answer, &actions); err != nil {
		return nil, err
	}
	for _, action := range actions {
		action["nyteServer"] = name
	}
	if !list {
		return json.Marshal(actions[0])
	}
	return json.Marshal(actions)
}

// joined is the code actions of several answers in one list.
func joined(answers []jsontext.Value) (jsontext.Value, error) {
	var all []jsontext.Value
	for _, answer := range answers {
		var some []jsontext.Value
		if len(answer) > 0 {
			if err := json.Unmarshal(answer, &some); err != nil {
				return nil, err
			}
		}
		all = append(all, some...)
	}
	if all == nil {
		return jsontext.Value("null"), nil
	}
	return json.Marshal(all)
}

// ask asks one server a request for the file it was shown.
func (l *Language) ask(ctx context.Context, in *instance, folder, method string, params any) (jsontext.Value, error) {
	if slices.Contains(edits, method) {
		in.flush()
	}
	// An edit the server sends while it runs a command is applied, unless
	// it is the edit of a command whose edits are collected: the two never
	// run at once.
	asked := l.server(in, folder, time.Now(), nil)
	if method == "workspace/executeCommand" {
		in.commands.RLock()
		defer in.commands.RUnlock()
		defer in.commanded(asked)()
	}
	if completes := asked.Capability("completionProvider"); method == "textDocument/completion" && completes != nil {
		var err error
		if params, err = triggered(params, completes); err != nil {
			return nil, err
		}
	}
	answer, err := in.call(ctx, method, params)
	if err != nil || !slices.Contains(edits, method) {
		return answer, err
	}
	return asked.versioned(answer)
}

// triggered is a request for completions without the character that asked for
// them, where that isn't one the server says it completes after. TypeScript's own
// server fails such a request.
func triggered(params any, completes jsontext.Value) (any, error) {
	var offered struct {
		After []string `json:"triggerCharacters"`
	}
	var asked struct {
		TextDocument jsontext.Value `json:"textDocument"`
		Position     jsontext.Value `json:"position"`
		Context      struct {
			Character string `json:"triggerCharacter"`
		} `json:"context"`
	}
	raw, err := json.Marshal(params)
	if err := cmp.Or(err, json.Unmarshal(raw, &asked), json.Unmarshal(completes, &offered)); err != nil {
		return nil, err
	}
	if asked.Context.Character == "" || slices.Contains(offered.After, asked.Context.Character) {
		return params, nil
	}
	return map[string]any{"textDocument": asked.TextDocument, "position": asked.Position, "context": map[string]any{"triggerKind": 1}}, nil
}

// versioned names the versions of the texts that the edits in an answer were
// made for, where the server left them out, so that language.apply can tell that
// a text has changed since.
func (s *Server) versioned(answer jsontext.Value) (jsontext.Value, error) {
	var whole any
	if err := json.Unmarshal(answer, &whole); err != nil {
		return nil, err
	}
	name := func(edit any) {
		edits, _ := edit.(map[string]any)
		all, _ := edits["documentChanges"].([]any)
		made := map[string]bool{}
		if changes, ok := edits["changes"].(map[string]any); ok && all == nil {
			for _, uri := range slices.Sorted(maps.Keys(changes)) {
				all = append(all, map[string]any{"textDocument": map[string]any{"uri": uri}, "edits": changes[uri]})
			}
			delete(edits, "changes")
			edits["documentChanges"] = all
		}
		for _, each := range all {
			change, _ := each.(map[string]any)
			// What a step before makes, or moves there, has no text yet.
			for _, field := range []string{"uri", "newUri"} {
				uri, _ := change[field].(string)
				made[uri] = true
			}
			document, ok := change["textDocument"].(map[string]any)
			uri, _ := document["uri"].(string)
			file, _ := uriPath(uri)
			rel, _ := s.in.within(file)
			sum, shown := s.seen[rel]
			// A server can name a file it was never shown as version 0.
			if !ok || made[uri] || document["version"] != nil && (shown || document["version"] != 0.0) {
				continue
			}
			// The text of one that has changed since is known only where it was
			// shown. The edit of any other then fits none.
			if shared, err := s.in.text(file); err == nil && s.fits(file, shared) {
				sum = hashed(shared.Text)
			}
			document["version"] = s.in.line.texts.number(file, sum)
		}
	}
	name(whole)
	actions, _ := whole.([]any)
	for _, action := range append(actions, whole) {
		if action, ok := action.(map[string]any); ok {
			name(action["edit"])
		}
	}
	return json.Marshal(whole)
}

func (l *Language) diagnostics(ctx context.Context, _ api.Owner, p fileParams, emit func(diagnosed) error) (api.None, error) {
	var sent []api.JSONObject
	var was Off
	first := true
	tell := func(found []api.JSONObject, _ bool, off Off) error {
		if !first && off == was && sameDiagnostics(found, sent) {
			return nil
		}
		first, sent, was = false, found, off
		return emit(diagnosed{Diagnostics: found, Off: off})
	}
	for {
		err := l.follow(ctx, string(p.Folder), p.Path, tell)
		died, ok := errors.AsType[*DiedError](err)
		if !ok {
			return api.None{}, err
		}
		if err := cmp.Or(tell(nil, false, Off{}), l.Rewritten(ctx, string(p.Folder), p.Path, died.Text)); err != nil {
			return api.None{}, err
		}
	}
}

// Rewritten waits until a file has another text. A server that died of a text is
// not asked about it again: that would take it from every other file.
func (l *Language) Rewritten(ctx context.Context, folder, path, text string) error {
	for {
		shared, err := l.files.Text(folder, path, "")
		if err != nil || shared.Text != text {
			return err
		}
		select {
		case <-shared.Changed:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

func sameDiagnostics(a, b []api.JSONObject) bool {
	return slices.EqualFunc(a, b, func(a, b api.JSONObject) bool { return bytes.Equal(a, b) })
}

func (l *Language) tokens(ctx context.Context, _ api.Owner, p fileParams) (tokened, error) {
	t, in, release, err := l.open(ctx, string(p.Folder), p.Path)
	if err != nil {
		return tokened{}, err
	}
	defer release()
	if len(in.legend.Types) == 0 {
		return tokened{Types: in.legend.Types, Modifiers: in.legend.Modifiers}, nil
	}
	var params textDocParams
	params.TextDocument.URI = t.uri()
	result, err := in.call(ctx, "textDocument/semanticTokens/full", params)
	if err != nil {
		return tokened{}, err
	}
	var answer struct {
		Data []uint32 `json:"data"`
	}
	if err := json.Unmarshal(result, &answer); err != nil {
		return tokened{}, err
	}
	return tokened{Types: in.legend.Types, Modifiers: in.legend.Modifiers, Data: answer.Data}, nil
}

// Diagnostics is language.diagnostics for the server's own callers. checked is
// false while a server that publishes what it finds has said nothing of the
// file yet, so that it has no diagnostics says nothing of the file either. It
// is false too while no server is started for want of trust, and while none
// serves the file since the language assigned to it changed. While the server
// is missing and helpers follow the file alone, it is true once one of them
// has said what it finds. It ends with a
// DiedError when the file's text is what its server dies of.
func (l *Language) Diagnostics(ctx context.Context, folder, path string, emit func(found []api.JSONObject, checked bool) error) error {
	return l.follow(ctx, folder, path, func(found []api.JSONObject, checked bool, _ Off) error { return emit(found, checked) })
}

// follow follows what the server for a file finds in it, and what each of its
// helpers does, added after. Nothing is said until the server has said
// something, and the helpers start once it has said what it finds, or a while
// after, so that they never delay it. One that fails or dies only leaves its own
// findings out until the text changes. While the server is missing, the
// helpers that can start follow the file alone.
func (l *Language) follow(ctx context.Context, folder, path string, emit func(found []api.JSONObject, checked bool, off Off) error) error {
	t, err := locate(folder, path)
	if err != nil {
		return err
	}
	var helping sync.WaitGroup
	defer helping.Wait()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		mu      sync.Mutex
		said    bool
		own     []api.JSONObject
		checked bool
		off     Off
		helped  = map[string][]api.JSONObject{}
		spoke   = make(chan struct{})
		heard   bool
		// alone says the server is missing, and the helpers follow the file
		// without it.
		alone bool
	)
	tell := func() error {
		if !said {
			return nil
		}
		all := slices.Clone(own)
		for _, name := range slices.Sorted(maps.Keys(helped)) {
			all = append(all, helped[name]...)
		}
		return emit(all, checked, off)
	}
	helping.Go(func() {
		select {
		case <-spoke:
		case <-time.After(stopWithin):
		case <-ctx.Done():
			return
		}
		started := map[string]bool{}
		for {
			moved := l.Decisions()
			for s := range l.servers(t) {
				if !s.helper || started[s.name] {
					continue
				}
				if c, err := l.choose(ctx, t, s); err != nil || c.state != "" {
					continue
				}
				started[s.name] = true
				helping.Go(func() {
					set := func(found []api.JSONObject, spoken bool) error {
						mu.Lock()
						defer mu.Unlock()
						if helped[s.name] = found; found == nil {
							delete(helped, s.name)
						}
						checked = checked || alone && spoken
						return tell()
					}
					// One that dies of the text is followed again once the text
					// changes, and one that fails then too, or a while later. One
					// that failed reporting an error, where it reads a config, leaves
					// a warning in its findings' place until another runs. That one
					// is first given a while to report the error again, so that the
					// warning doesn't go and come back.
					var warning []api.JSONObject
					for {
						moved := l.Decisions()
						shared, err := l.files.Text(t.folder, t.path, "")
						if err != nil {
							return
						}
						err = l.followOne(ctx, t, func(ctx context.Context) (*instance, func(), error) {
							in, release, err := l.helping(ctx, t, s)
							if err != nil || warning == nil {
								return in, release, err
							}
							select {
							case <-in.dead:
							case <-time.After(stopWithin / 2):
							case <-ctx.Done():
							}
							if !in.broken() {
								return in, release, nil
							}
							release()
							return l.helping(ctx, t, s)
						}, func(found []api.JSONObject, spoken bool, _ Off) error {
							warning = nil
							return set(found, spoken)
						})
						warning = nil
						if unserved, ok := errors.AsType[*UnservedError](err); ok && unserved.reported {
							if config := t.config(s, t.root(s)); config != "" {
								rel, _ := filepath.Rel(t.folder, config)
								warned, _ := json.Marshal(map[string]any{
									"range": jsontext.Value(`{"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 0}}`), "severity": 2, "source": s.name,
									"message": fmt.Sprintf("%s is not running, for an error with its config %s: %s", s.name, rel, unserved.Why),
								}, json.Deterministic(true))
								warning = []api.JSONObject{warned}
							}
						}
						if ctx.Err() != nil || set(warning, false) != nil {
							return
						}
						if _, died := errors.AsType[*DiedError](err); died {
							if l.Rewritten(ctx, t.folder, t.path, shared.Text) != nil {
								return
							}
							continue
						}
						select {
						case <-shared.Changed:
						case <-moved:
						case <-time.After(retryHelperAfter):
						case <-ctx.Done():
							return
						}
					}
				})
			}
			select {
			case <-moved:
			case <-ctx.Done():
				return
			}
		}
	})
	for {
		moved := l.Decisions()
		err := l.followOne(ctx, t, func(ctx context.Context) (*instance, func(), error) { return l.serving(ctx, t) }, func(found []api.JSONObject, spoken bool, now Off) error {
			mu.Lock()
			defer mu.Unlock()
			if spoken && !heard {
				heard = true
				close(spoke)
			}
			alone, said, own, checked, off = false, true, found, spoken, now
			return tell()
		})
		// With the server missing, the helpers that can start follow the file
		// alone until the next decision, when the server is looked for again.
		helps := false
		if unserved, ok := errors.AsType[*UnservedError](err); ok && unserved.State == StateMissing && unserved.Server != "" {
			for s := range l.servers(t) {
				if !s.helper {
					continue
				}
				if c, err := l.choose(ctx, t, s); err == nil && c.state == "" {
					helps = true
				}
			}
		}
		if !helps {
			return err
		}
		mu.Lock()
		if !heard {
			heard = true
			close(spoke)
		}
		alone, said, own, checked, off = true, true, nil, alone && checked, Off{}
		err = tell()
		mu.Unlock()
		if err != nil {
			return err
		}
		select {
		case <-moved:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// followOne follows what one server finds in a file, which serve starts. It
// says nothing is found while none may be started, or while none serves the file
// that one served before, and asks again at the next decision.
func (l *Language) followOne(ctx context.Context, t target, serve func(context.Context) (*instance, func(), error), emit func(found []api.JSONObject, checked bool, off Off) error) error {
	var (
		f    = follower{l: l, t: t, serve: serve, release: func() {}}
		sent []api.JSONObject
		told bool
		off  bool
	)
	defer func() {
		f.release()
		if f.free != nil {
			f.free()
		}
	}()

	for first := true; ; first = false {
		began, moved := time.Now(), l.Decisions()
		found, err := f.ask(ctx)
		if unserved, ok := errors.AsType[*UnservedError](err); ok && (unserved.State == StateUntrusted || !first && unserved.Server == "") {
			if err := emit(nil, false, Off{Why: unserved.Why, Folder: unserved.Distrusted}); err != nil {
				return err
			}
			sent, told, off = nil, false, true
			select {
			case <-moved:
				continue
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		if _, died := errors.AsType[*DiedError](err); died {
			if err := f.died(); err != nil {
				return err
			}
			continue
		}
		if err != nil {
			return err
		}

		if first || off || found.heard != told || !sameDiagnostics(found.diagnostics, sent) {
			if err := emit(found.diagnostics, found.heard, Off{}); err != nil {
				return err
			}
			sent, told, off = found.diagnostics, found.heard, false
		}
		// Alone, it is watched a while longer: a server can answer first and die
		// of the text after.
		if f.free != nil {
			select {
			case <-f.in.dead:
				found.heard = false
			case <-time.After(stopWithin / 2):
			case <-ctx.Done():
			}
			f.free()
			f.free = nil
		}
		if f.behind = false; found.heard {
			f.in.settle()
			f.deaths = 0
		}

		select {
		case <-found.changed:
		case <-found.published:
		case <-found.refreshed:
		case <-moved:
		case <-found.elsewhere:
			f.behind = f.in.quiet(ctx, found.changed)
		case <-f.in.dead:
			if f.alone = true; !found.heard {
				if err := f.died(); err != nil {
					return err
				}
			}
		case <-ctx.Done():
			return ctx.Err()
		}
		pause := settleFor
		if slices.Contains(l.files.Open(t.folder), filepath.Clean(t.path)) {
			pause = time.Until(began.Add(passEvery))
		}
		select {
		case <-time.After(pause):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

type (
	// A follower asks a file's server what it finds in the file, time after time.
	// Questions at once die together, whichever the server died of. Each is then
	// asked again alone, and a text a server dies of again is left.
	follower struct {
		l       *Language
		t       target
		serve   func(context.Context) (*instance, func(), error)
		in      *instance
		release func()
		text    string
		deaths  int
		// alone says it is asked with no other, and free ends that.
		alone bool
		free  func()
		// behind says it asks for a change to another file, and waits for the
		// others that do.
		behind bool
	}
	found struct {
		diagnostics []api.JSONObject
		// heard says the server has said what it finds, if only that it is
		// nothing.
		heard bool

		changed, published, refreshed, elsewhere <-chan struct{}
	}
)

func (f *follower) ask(ctx context.Context) (found, error) {
	if f.alone {
		only := f.in.line.alone
		select {
		case only <- struct{}{}:
			f.free = func() { <-only }
		case <-ctx.Done():
			return found{}, ctx.Err()
		}
	}
	in, release, err := f.serve(ctx)
	f.release()
	if f.release = release; err != nil {
		f.release = func() {}
		return found{}, err
	}
	f.in = in
	shared, err := f.l.files.Text(f.t.folder, f.t.path, "")
	if err != nil {
		return found{}, err
	}
	if shared.Text != f.text {
		f.text, f.deaths = shared.Text, 0
	}
	if f.behind {
		select {
		case in.turn <- struct{}{}:
			defer func() { <-in.turn }()
		case <-shared.Changed:
		case <-in.dead:
		case <-ctx.Done():
			return found{}, ctx.Err()
		}
	}

	var now found
	if now.changed, err = in.syncAlone(f.t); errors.Is(err, errSpared) {
		f.deaths = mostDeaths
		return found{}, &DiedError{message: err.Error()}
	}
	uri := f.t.uri()
	now.diagnostics, _, now.heard, now.published = in.published(uri)
	in.mu.Lock()
	now.refreshed = in.refreshed
	if in.pulling && in.linked {
		now.elsewhere = in.told
	}
	in.mu.Unlock()
	switch {
	case err != nil:
	case in.pulling:
		var params textDocParams
		params.TextDocument.URI = uri
		var report struct {
			Items []api.JSONObject `json:"items"`
		}
		var answer jsontext.Value
		if answer, err = in.call(ctx, "textDocument/diagnostic", params); err == nil {
			err = json.Unmarshal(answer, &report)
		}
		now.diagnostics, now.heard = append(report.Items, now.diagnostics...), true
	case f.alone:
		select {
		case <-now.published:
			now.diagnostics, _, now.heard, now.published = in.published(uri)
		case <-in.dead:
			return now, in.died()
		case <-time.After(stopWithin):
		case <-ctx.Done():
			return now, ctx.Err()
		}
	}
	if err != nil && in.gone(ctx) {
		return now, in.died()
	}
	if err == nil {
		f.alone = false
	}
	return now, err
}

// died has the file asked about alone, and says when its text is to be left.
func (f *follower) died() error {
	if f.free != nil {
		f.free()
		f.free = nil
	}
	f.alone = true
	if f.deaths++; f.deaths < mostDeaths {
		return nil
	}
	rel, _ := f.in.within(f.t.file())
	f.in.line.spare(rel, hashed(f.text))
	return &DiedError{f.in.died().Error(), f.text}
}

// errDecided is that the owner decided on a folder since a choice was made.
var errDecided = errors.New("the owner decided on a folder")

func (l *Language) hold(c choice, t target, policy launchPolicy) (in *instance, release func(), err error) {
	s, argv, root := c.server, c.argv, c.root
	path, _ := filepath.Rel(root, t.file())
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.closed {
		return nil, nil, context.Canceled
	}
	if c.decided != l.decided {
		return nil, nil, errDecided
	}
	k := key{s.name, root, argv[0], s.starts.id}
	in = l.running[k]
	was := in
	if in != nil && policy == restartFailed {
		// A helper that reported its config broken is started again only a
		// while later, so that each request doesn't start one.
		if state, _ := in.status(); state == StateFailed && time.Since(in.complained()) >= retryHelperAfter {
			in = nil
		}
	}
	if in == nil {
		line := newLineage(l.texts)
		if was != nil {
			line = was.line
			line.died()
		}
		in = launch(l.ctx, l, s, slices.Concat(s.starts.wrap, argv), root, t.folder, l.files, l.trees, line)
		if was == nil {
			close(in.calm)
		}
		in.key, l.running[k] = k, in
		in.served = map[string]struct{}{}
	}
	for _, dir := range c.served {
		in.served[dir] = struct{}{}
	}
	return in, l.keep(k, in, path), nil
}

func (l *Language) keep(k key, in *instance, path string) (release func()) {
	in.mu.Lock()
	in.holds[path]++
	if in.idle != nil {
		in.idle.Stop()
		in.idle = nil
	}
	in.mu.Unlock()
	return sync.OnceFunc(func() { l.release(k, in, path) })
}

func (l *Language) release(k key, in *instance, path string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.holds[path]--; in.holds[path] > 0 {
		return
	}
	delete(in.holds, path)
	if len(in.holds) > 0 {
		return
	}
	var timer *time.Timer
	timer = time.AfterFunc(idleFor, func() {
		l.mu.Lock()
		in.mu.Lock()
		idle := in.idle == timer && !l.closed
		if idle {
			in.idle = nil
			if l.running[k] == in {
				delete(l.running, k)
			}
		}
		in.mu.Unlock()
		l.mu.Unlock()
		if idle {
			ctx, cancel := context.WithTimeout(l.ctx, stopWithin)
			defer cancel()
			in.shutdown(ctx)
		}
	})
	in.idle = timer
}

func (l *Language) status(ctx context.Context, _ api.Owner, p fileParams) (statuses, error) {
	t, err := locate(string(p.Folder), p.Path)
	if err != nil {
		return statuses{}, err
	}
	var answer statuses
	for s := range l.servers(t) {
		for {
			said, err := l.statusOf(ctx, t, s)
			if errors.Is(err, errDecided) {
				continue
			}
			if err != nil {
				return statuses{}, err
			}
			if !s.helper || said.State != StateMissing && said.State != StateUntrusted {
				answer.Servers = append(answer.Servers, said)
			}
			break
		}
	}
	return answer, nil
}

func (l *Language) statusOf(ctx context.Context, t target, s *server) (Status, error) {
	c, err := l.choose(ctx, t, s)
	if err != nil {
		return Status{}, err
	}
	said := Status{Name: s.name, Kind: s.kind(), Root: c.root, State: c.state, Message: c.why, Untrusted: c.distrusted, Declared: c.unused, Config: t.config(s, c.root)}
	if c.state != "" {
		return said, nil
	}
	in, release, err := l.hold(c, t, keepFailed)
	if err != nil {
		return Status{}, err
	}
	release()
	said.State, said.Message = in.status()
	said.Message, said.Progress = cmp.Or(said.Message, c.server.without), in.progress()
	return said, nil
}

// resolve is the server for a file: the first that can be started, or else the
// first that serves it, with every command that was looked for. It has no
// server when none serves the file.
func (l *Language) resolve(ctx context.Context, t target) (c choice, wanted []string, err error) {
	for each := range l.servers(t) {
		if each.helper {
			continue
		}
		found, err := l.choose(ctx, t, each)
		if err != nil {
			return choice{}, nil, err
		}
		if found.state != StateMissing {
			return found, nil, nil
		}
		if c.server == nil {
			c = found
		}
		wanted = append(wanted, each.wanted())
	}
	return c, wanted, nil
}

func (l *Language) serving(ctx context.Context, t target) (in *instance, release func(), err error) {
	for {
		if in, release, err = l.serve(ctx, t); !errors.Is(err, errDecided) {
			return in, release, err
		}
	}
}

func (l *Language) serve(ctx context.Context, t target) (in *instance, release func(), err error) {
	c, wanted, err := l.resolve(ctx, t)
	switch {
	case err != nil:
		return nil, nil, err
	case c.server == nil:
		return nil, nil, &UnservedError{State: StateMissing, err: &api.Error{Code: api.CodeNotFound, Message: "no language server serves " + t.path}}
	case c.state == StateMissing:
		return nil, nil, &UnservedError{Server: c.server.name, State: StateMissing, Why: strings.Join(wanted, ", or "), err: &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s needs a language server that isn't installed: install %s", t.path, strings.Join(wanted, ", or "))}}
	case c.state == StateUntrusted:
		return nil, nil, &UnservedError{Server: c.server.name, State: StateUntrusted, Why: c.why, Distrusted: c.distrusted, err: &api.Error{Code: api.CodeConflict, Message: c.server.name + " is not started: " + c.why}}
	}
	return l.start(ctx, c, t)
}

// start holds the server of a choice, started for the file, once it is ready.
func (l *Language) start(ctx context.Context, c choice, t target) (in *instance, release func(), err error) {
	if in, release, err = l.hold(c, t, restartFailed); err != nil {
		return nil, nil, err
	}
	select {
	case <-in.ready:
	case <-ctx.Done():
		release()
		return nil, nil, ctx.Err()
	}
	if state, message := in.status(); state == StateFailed {
		release()
		return nil, nil, &UnservedError{Server: c.server.name, State: StateFailed, Why: message, reported: !in.complained().IsZero(), err: fmt.Errorf("%s failed: %s", c.server.name, message)}
	}
	return in, release, nil
}

// helping is a helper for a file, started once it is ready. It is an
// UnservedError where it doesn't serve the file, the project doesn't install
// it, or it may not start.
func (l *Language) helping(ctx context.Context, t target, s *server) (*instance, func(), error) {
	if l.language(s, t.file()) == "" {
		return nil, nil, &UnservedError{Server: s.name, State: StateMissing, err: &api.Error{Code: api.CodeNotFound, Message: s.name + " doesn't serve " + t.path}}
	}
	for {
		c, err := l.choose(ctx, t, s)
		if err != nil {
			return nil, nil, err
		}
		if c.state != "" {
			return nil, nil, &UnservedError{Server: s.name, State: c.state, Why: c.why, err: &api.Error{Code: api.CodeNotFound, Message: s.name + " is not started: " + c.why}}
		}
		in, release, err := l.start(ctx, c, t)
		if !errors.Is(err, errDecided) {
			return in, release, err
		}
	}
}

func locate(folder, path string) (target, error) {
	if !filepath.IsAbs(folder) || !filepath.IsLocal(path) {
		return target{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q and path %q; give an absolute folder and a path inside it", folder, path)}
	}
	return target{folder: filepath.Clean(folder), path: filepath.Clean(path)}, nil
}

func (t target) file() string    { return filepath.Join(t.folder, t.path) }
func (t target) uri() string     { return fileURI(t.file()) }
func fileURI(path string) string { return (&url.URL{Scheme: "file", Path: path}).String() }

func (t target) folders() iter.Seq[string] {
	return func(yield func(string) bool) {
		for rel := filepath.Dir(t.path); ; rel = filepath.Dir(rel) {
			if !yield(filepath.Join(t.folder, rel)) || rel == "." {
				return
			}
		}
	}
}

// config is the nearest config file a server reads for the file, up to its root.
func (t target) config(s *server, root string) string {
	for dir := range t.folders() {
		for _, name := range s.configs {
			if info, err := os.Stat(filepath.Join(dir, name)); err == nil && !info.IsDir() {
				return filepath.Join(dir, name)
			}
		}
		if dir == root {
			break
		}
	}
	return ""
}

// servers is the rows that serve a file, as the language assigned to it or its
// name says, in the table's order.
func (l *Language) servers(t target) iter.Seq[*server] {
	file := t.file()
	return func(yield func(*server) bool) {
		for i := range servers {
			if l.language(&servers[i], file) != "" && !yield(&servers[i]) {
				return
			}
		}
	}
}

func (t target) root(s *server) string {
	root := t.folder
	for dir := range t.folders() {
		if !s.marks(dir) {
			continue
		}
		if s.scope == perPackage {
			return dir
		}
		root = dir
	}
	return root
}

func (s *server) marks(dir string) bool {
	for _, marker := range s.markers {
		if _, err := os.Stat(filepath.Join(dir, marker)); err == nil {
			return true
		}
	}
	return false
}

func (s *server) language(path string) string {
	if id, ok := s.languages[filepath.Base(path)]; ok {
		return id
	}
	return s.languages[filepath.Ext(path)]
}

// around is the folders from the file's up to the caller's: those at and above
// root, and those below it, each from the file up.
func (t target) around(root string) (above, below []string) {
	for dir := range t.folders() {
		if rel, err := filepath.Rel(root, dir); err == nil && rel != "." && filepath.IsLocal(rel) {
			below = append(below, dir)
		} else {
			above = append(above, dir)
		}
	}
	return above, below
}

// find looks for each of the server's commands in turn: in the
// node_modules/.bin of root and of each folder above it up to the caller's,
// then in those from the file's folder up to root, then on the PATH. What is
// installed for the whole project so wins over what one package carries, and
// the same file always finds the same command. One in a folder is found only
// where may says so.
func (s *server) find(t target, root string, may func(dir, found string) bool) ([]string, bool) {
	above, below := t.around(root)
	for _, cmd := range s.commands {
		for _, dir := range slices.Concat(above, below) {
			if found, err := exec.LookPath(filepath.Join(dir, "node_modules", ".bin", cmd[0])); err == nil && may(dir, found) {
				return append([]string{found}, cmd[1:]...), true
			}
		}
		if found, err := exec.LookPath(cmd[0]); err == nil && !s.helper {
			return append([]string{found}, cmd[1:]...), true
		}
	}
	return nil, false
}

func (s *server) wanted() string {
	names := make([]string, len(s.commands))
	for i, cmd := range s.commands {
		names[i] = cmd[0]
	}
	return strings.Join(names, " or ")
}

func (l *Language) restart(ctx context.Context, _ api.Owner, p fileParams) (api.None, error) {
	t, err := locate(string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	l.mu.Lock()
	var ending []*instance
	for s := range l.servers(t) {
		for k, in := range l.running {
			if k.server == s.name && in.root == t.root(s) {
				delete(l.running, k)
				ending = append(ending, in)
			}
		}
	}
	l.decide()
	l.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, stopWithin)
	defer cancel()
	for _, in := range ending {
		in.shutdown(ctx)
	}
	return api.None{}, nil
}

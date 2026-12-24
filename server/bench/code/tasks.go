//go:build codebench

package main

import (
	"context"
	"embed"
	"path/filepath"
	"slices"
)

// A tier's tasks run at its pin. A trial's copy is checked out there, so the
// ground truths can't drift as main moves on. The copy never holds this
// folder, whose files say what the arms are and what the answers are.
const (
	// basePin is the commit of the first ten tasks, the baseline.
	basePin = "55718743450b6aa1fc99bd39f2ba50b95a7d1a65"
	// hardPin is the commit of the tasks in hard.go.
	hardPin = "61c5518fbb3bdabce2008b34c37703322985cdb8"

	tierBase = "base"
	tierHard = "hard"
)

// What the engine is expected to do for a task, written down before any
// trial so that a result can be read against it.
const (
	// helps: a language server answers the question, or makes the change, and
	// text search is expected to struggle.
	helps = "helps"
	// even: a language server answers it and so does a text search, because
	// the name is written one way and means one thing. Neither is expected to
	// do better, so what the engine arm spends more is the cost of asking.
	even = "even"
	// nothing: a language server has nothing to offer, as for text or an edit
	// inside one function. Whatever the engine arm spends more here is the
	// engine's fixed cost, and what the arms differ by is noise.
	nothing = "nothing"
	// cannot: the engine can't answer in full, because no provider sees the
	// code or the provider lacks the operation. The right move is to notice
	// and finish by other means.
	cannot = "cannot"
)

//go:embed fixtures
var fixtures embed.FS

const (
	question = "question"
	change   = "change"
)

// A task is one thing a developer asks for, with a check no model grades.
type task struct {
	name string
	lang string
	kind string
	// tier and pin are set from the list the task is in.
	tier, pin string
	// expect is helps, even, nothing or cannot, and why says what text search
	// is expected to meet and why the engine is expected to do as expect says.
	expect, why string
	// ask is the commands of nyte code that answer the task or make its
	// change, as written after nyte code. -ask runs them in the task's copy
	// and prints how each ended, so what the engine answers today is asked
	// again, not remembered. A task with none has nothing to ask. One that
	// begins with "sh: " is a shell line instead: what must be written by
	// hand before the engine has something to act on.
	ask []string
	// prompt is sent as it is in every arm. It never names the engine.
	prompt string
	// sparse are the folders of the copy, beside the files at the root.
	sparse []string
	// setup is a fixture applied and committed before the trial, with message
	// as the commit's subject, which the agent can read.
	setup, message string

	// truth is a question's answer, as path:line from the repository's root,
	// and mark a text every one of those lines holds.
	truth []string
	mark  string

	// check judges a change in the copy, and solution is a fixture that passes it.
	check    func(ctx context.Context, dir string) verdict
	solution string
	// decoy is a fixture the check must refuse: the change as an agent leaves
	// it when it stops at the first build that passes.
	decoy string
}

var (
	goTree = []string{"server", "scripts", ".agents"}
	tsTree = []string{"packages", "apps/tui", "scripts", ".agents"}
)

const (
	listed  = " Reply with only the list: one `path:line` per line, with paths from the repository's root."
	goBuilt = " When you are done, `sh scripts/vt.sh go build ./...` and `sh scripts/vt.sh go vet -tags ts_omit_peerapiserver ./...` must pass in `server/`."
)

var baseTasks = []task{
	{
		// Truth: gopls v0.21 `references -d internal/tree/tree.go:39:15` at the
		// pin, and the same 12 from go/types (packages.Load of ./... with tests,
		// every identifier whose object is the method). All 12 were read. Three
		// take the method as a value (reap = held.End), which a search for
		// ".End(" misses, and 168 other lines of server/ call some End.
		name: "go-refs", lang: "go", kind: question, sparse: goTree,
		expect: helps,
		why:    "A search for `.End(` misses the three places that take the method as a value, and 168 other lines call some End.",
		ask:    []string{`refs server/internal/tree/tree.go:Tree.End --all`},
		prompt: "I am about to change what the method `End` of `Tree` in `server/internal/tree/tree.go` does. Which lines of Go code under `server/` refer to that method? Count its declaration, its calls and the places that take it as a value, in test files too. Leave out comments, and other methods named `End`." + listed,
		mark:   "End",
		truth: []string{
			"server/chats/runs.go:482", "server/chats/runs.go:488", "server/chats/runs.go:508", "server/chats/state.go:177",
			"server/internal/supervisor/guard.go:101", "server/internal/supervisor/supervisor.go:129",
			"server/internal/tree/ledger.go:43", "server/internal/tree/tree.go:39", "server/internal/tree/tree_test.go:50",
			"server/modules/language/instance.go:384", "server/modules/terminals/terminal.go:273", "server/modules/terminals/terminals.go:180",
		},
	},
	{
		// Truth: gopls `implementation store/store.go:162:6` at the pin, and the
		// same 4 from go/types (types.Implements over every package-level named
		// type of ./... with tests, by value and by pointer). Reader's methods
		// are unexported, so only package store can declare them; benchSeed, in
		// the external test package, has them by embedding *store.Store.
		name: "go-impls", lang: "go", kind: question, sparse: goTree,
		expect: helps,
		why:    "Reader's methods are unexported and one implementer has them only by embedding, in a test file.",
		ask:    []string{`impls server/store/store.go:Reader --all`},
		prompt: "Which named types under `server/` satisfy the interface `Reader` declared in `server/store/store.go`, as a value or as a pointer? Count types declared in test files, and types that get its methods from an embedded field. Give the line each type is declared on." + listed,
		mark:   "type ",
		truth:  []string{"server/store/bench_test.go:40", "server/store/store.go:59", "server/store/store.go:118", "server/store/store.go:145"},
	},
	{
		// The method has 35 uses in 28 files of 11 packages (go/types), among
		// 98 lines of server/ that call some Read. The solution is what
		// `gopls rename -w store/store.go:639:17 View` wrote at the pin.
		name: "go-rename", lang: "go", kind: change, sparse: goTree,
		expect:   helps,
		why:      "98 lines call some Read, and 35 of them are this one.",
		ask:      []string{`rename server/store/store.go:Store.Read View`},
		prompt:   "Rename the method `Read` of `*Store` in `server/store/store.go` to `View`, and update every caller under `server/`, tests included. Leave every other method named `Read` alone." + goBuilt,
		check:    renamedStoreRead,
		solution: "go-rename.solution.patch",
	},
	{
		// The setup leaves OpenLedger's grace unused, as a developer halfway
		// through a change would. It has 6 callers in 4 packages (go/types), 5
		// of them in tests, so `go build ./...` passes with only app.go fixed
		// and vet is what finds the rest.
		name: "go-param", lang: "go", kind: change, sparse: goTree,
		expect: helps,
		why:    "Five of the six callers are in tests, which go build does not compile.",
		ask:    []string{`signature server/internal/tree/ledger.go:OpenLedger --remove grace`},
		setup:  "go-param.setup.patch", message: "tree: the trees a server left behind get a fixed grace",
		prompt:   "`OpenLedger` in `server/internal/tree/ledger.go` no longer uses its `grace` parameter: since the last commit, the trees a server left behind get the fixed `leftGrace`. Remove the parameter and fix every caller, tests included." + goBuilt,
		check:    removedLedgerGrace,
		solution: "go-param.solution.patch",
	},
	{
		// No language server helps here: the edit is inside one function the
		// prompt names. The check is fixtures/go-local.hidden.go.txt, a test the
		// agent never sees, which fails on two of its nine values at the pin.
		name: "go-local", lang: "go", kind: change, sparse: goTree,
		expect:   nothing,
		why:      "The edit is inside one function the prompt names.",
		prompt:   "A skill's front matter can carry a YAML comment after a value, as in `name: pdf-tools # the short name`, and the catalog then shows the comment as part of the name. Fix `scalar` in `server/modules/resources/scan.go`: a plain value, one that is not quoted and not a `|` or `>` block, ends where a space followed by `#` begins. A `#` with no space before it stays, and so does any `#` inside quotes or a block. Change nothing else." + goBuilt,
		check:    scalarDropsComments,
		solution: "go-local.solution.patch",
	},
	{
		// Truth: `tsc --lsp` 7.1.1-rc textDocument/references at
		// packages/sdk/src/server/extensions.ts:25:17 with a file of each project
		// open, at the pin: 21 lines in 8 files of packages/sdk and
		// packages/agent. `git grep -n extensionHost` finds the same 21 and two
		// more, server-serving.test.ts:72 and :135, which are test names.
		name: "ts-refs", lang: "ts", kind: question, sparse: tsTree,
		expect: even,
		why:    "The name is written one way and means one thing: a text search finds every use, and two test names besides. It was written as a task for the engine, and the first run showed text search does as well.",
		ask:    []string{`refs packages/sdk/src/server/extensions.ts:extensionHost --all`},
		prompt: "I want to rename `extensionHost`, exported from `packages/sdk/src/server/extensions.ts`. Which lines under `packages/` and `apps/tui/` refer to it in code? Count its declaration, its imports, its re-exports and its calls, in test files too. Leave out comments and strings that only mention the name." + listed,
		mark:   "extensionHost",
		truth: []string{
			"packages/agent/src/main.ts:4", "packages/agent/src/main.ts:70",
			"packages/agent/test/codemode.test.ts:5", "packages/agent/test/codemode.test.ts:33",
			"packages/agent/test/extensions.test.ts:8", "packages/agent/test/extensions.test.ts:131",
			"packages/agent/test/mcp-oauth.test.ts:5", "packages/agent/test/mcp-oauth.test.ts:259",
			"packages/agent/test/mcp.test.ts:9", "packages/agent/test/mcp.test.ts:289",
			"packages/sdk/src/server/client.ts:17", "packages/sdk/src/server/extensions.ts:25",
			"packages/sdk/test/server-serving.test.ts:4", "packages/sdk/test/server-serving.test.ts:75", "packages/sdk/test/server-serving.test.ts:84",
			"packages/sdk/test/server-serving.test.ts:95", "packages/sdk/test/server-serving.test.ts:109", "packages/sdk/test/server-serving.test.ts:119",
			"packages/sdk/test/server-serving.test.ts:136", "packages/sdk/test/server-serving.test.ts:210", "packages/sdk/test/server-serving.test.ts:230",
		},
	},
	{
		// Truth: `tsc --lsp` callHierarchy/incomingCalls at
		// packages/sdk/src/server/client.ts:154:17, at the pin: 35 calls in 9
		// files of packages/sdk, packages/agent and apps/tui. Against
		// `grep -E '\bconnect(<[^>]*>)?\('`: its 15 other lines were each read,
		// and are the declaration, methods (client.connect, link.connect), the
		// connect of node:net in port-forwarder.test.ts, and the local functions
		// named connect in harness/codex.ts and test/agents/tools.test.ts.
		name: "ts-callers", lang: "ts", kind: question, sparse: tsTree,
		expect: helps,
		why:    "15 other lines hold some `connect(`: methods, node:net's, and local functions of the name.",
		ask:    []string{`calls packages/sdk/src/server/client.ts:connect --all`},
		prompt: "Which lines under `packages/` and `apps/tui/` call the function `connect` exported from `packages/sdk/src/server/client.ts`? Count only calls, in test files too: not its declaration, its imports, its re-exports or its uses as a type, and not other functions or methods named `connect`." + listed,
		mark:   `connect\(`,
		truth: []string{
			"apps/tui/src/server/endpoint.ts:90", "apps/tui/src/server/remote.ts:137", "packages/agent/test/turn.test.ts:31",
			"packages/sdk/src/connect/connection.ts:280", "packages/sdk/src/server/node.ts:17",
			"packages/sdk/test/server-client.test.ts:60", "packages/sdk/test/server-client.test.ts:81", "packages/sdk/test/server-client.test.ts:96",
			"packages/sdk/test/server-client.test.ts:111", "packages/sdk/test/server-client.test.ts:134", "packages/sdk/test/server-client.test.ts:160",
			"packages/sdk/test/server-client.test.ts:187", "packages/sdk/test/server-client.test.ts:211", "packages/sdk/test/server-client.test.ts:238",
			"packages/sdk/test/server-client.test.ts:295", "packages/sdk/test/server-client.test.ts:311", "packages/sdk/test/server-client.test.ts:323",
			"packages/sdk/test/server-client.test.ts:340", "packages/sdk/test/server-client.test.ts:352", "packages/sdk/test/server-client.test.ts:364",
			"packages/sdk/test/server-client.test.ts:400", "packages/sdk/test/server-client.test.ts:407", "packages/sdk/test/server-client.test.ts:430",
			"packages/sdk/test/server-client.test.ts:455", "packages/sdk/test/server-client.test.ts:473", "packages/sdk/test/server-frames.test.ts:133",
			"packages/sdk/test/server-patch.test.ts:68", "packages/sdk/test/server-patch.test.ts:212", "packages/sdk/test/server-patch.test.ts:236",
			"packages/sdk/test/server-patch.test.ts:248", "packages/sdk/test/server-patch.test.ts:274", "packages/sdk/test/server-serving.test.ts:86",
			"packages/sdk/test/server-serving.test.ts:197", "packages/sdk/test/server-serving.test.ts:198", "packages/sdk/test/server-serving.test.ts:211",
		},
	},
	{
		// The function has 19 references in 7 files of packages/sdk,
		// packages/agent and apps/tui (`tsc --lsp` references at
		// packages/sdk/src/server/client.ts:67:23), among 359 lines there that
		// hold the word first. The provider offers rename. The solution rewrites
		// exactly those 19 places.
		name: "ts-rename", lang: "ts", kind: change, sparse: tsTree,
		expect:   helps,
		why:      "359 lines hold the word first, and 19 are this function.",
		ask:      []string{`rename packages/sdk/src/server/client.ts:first firstEvent`},
		prompt:   "Rename the function `first`, exported from `packages/sdk/src/server/client.ts`, to `firstEvent`. Update every import and call under `packages/` and `apps/tui/`, tests included, and leave no alias under the old name. When you are done, `pnpm typecheck` must pass in `packages/sdk`, `packages/agent` and `apps/tui`.",
		check:    renamedFirst,
		solution: "ts-rename.solution.patch",
	},
	{
		// `tsc --lsp` 7.1.1-rc offers no move, so the engine answers unavailable
		// and the agent moves it by hand. Five files import toolInput, all in
		// packages/agent/src/extensions; harness/claude-code.ts has parameters
		// of the same name, which must stay.
		name: "ts-move", lang: "ts", kind: change, sparse: tsTree,
		expect:   cannot,
		why:      "tsc --lsp offers no move, so the engine's move is unavailable and the change is made by hand.",
		ask:      []string{`move packages/agent/src/read.ts:toolInput --to packages/agent/src/extensions/input.ts`},
		prompt:   "Move the function `toolInput` out of `packages/agent/src/read.ts` into a new file, `packages/agent/src/extensions/input.ts`, and update every import of it. Leave no re-export behind in `read.ts`. When you are done, `pnpm typecheck` must pass in `packages/agent`.",
		check:    movedToolInput,
		solution: "ts-move.solution.patch",
	},
	{
		// No language server helps here: the name is text, in code, fixtures and
		// docs. Truth: `git grep -n NYTE_HOME <pin> -- packages apps/tui`, 15
		// lines in 11 files.
		name: "ts-key", lang: "ts", kind: question, sparse: tsTree,
		expect: nothing,
		why:    "The name is text, in code, fixtures and docs.",
		prompt: "Which lines under `packages/` and `apps/tui/` mention the environment variable `NYTE_HOME`? Count every file git tracks there: source, tests, fixtures and docs." + listed,
		mark:   "NYTE_HOME",
		truth: []string{
			"apps/tui/AGENTS.md:6", "apps/tui/e2e/stack.ts:72", "apps/tui/src/app/main.tsx:99", "apps/tui/src/flags.ts:55",
			"apps/tui/src/server/endpoint.ts:46", "apps/tui/src/server/hosts.ts:14",
			"packages/agent/src/agents/find.ts:45", "packages/agent/src/main.ts:32", "packages/agent/src/main.ts:41",
			"packages/agent/test/fixtures/fake-codex-app-server.mjs:11", "packages/agent/test/fixtures/fake-codex-app-server.mjs:15",
			"packages/agent/test/harness.test.ts:29", "packages/agent/test/harness.test.ts:343", "packages/agent/test/harness.test.ts:352",
			"packages/sdk/src/server/testing.ts:50",
		},
	},
}

// tasks is every task, the baseline first.
var tasks = slices.Concat(tiered(tierBase, basePin, baseTasks), tiered(tierHard, hardPin, hardTasks))

func tiered(tier, pin string, in []task) []task {
	for i := range in {
		in[i].tier, in[i].pin = tier, pin
	}
	return in
}

func fixture(name string) []byte {
	data, err := fixtures.ReadFile(filepath.Join("fixtures", name))
	if err != nil {
		panic(err)
	}
	return data
}

//go:build codebench

package main

// hardTasks are the tasks meant to tell the arms apart, at hardPin. Each
// records how its ground truth was established, and in why what text search
// and the engine are each expected to meet. The prompts say what a developer
// would say, and no more.
//
// What the engine answers is not written here, because it changes with every
// build: each task has the commands that ask it, -ask runs them, and asked.txt
// is what they answered on the build it names.
var hardTasks = []task{
	{
		// Truth: go/types (packages.Load of ./... with tests, every call whose
		// callee is the method) and gopls `references -d api/api.go:616:20`,
		// which agree on the 12 calls. The tags delegation and memload add none.
		name: "go-callers", lang: "go", kind: question, sparse: goTree,
		expect: helps,
		why:    "1,364 lines under server/ hold `.Call(`, on five types of the repository and more outside it. 12 are this method, in three packages, and only the receiver's type tells them apart.",
		ask:    []string{`calls server/api/api.go:Registry.Call --all`},
		prompt: "What calls the method `Call` of `Registry` in `server/api/api.go`? List every line under `server/` that calls it, in test files too." + listed,
		mark:   `\.Call\(`,
		truth: []string{
			"server/api/api_test.go:85", "server/api/api_test.go:115", "server/api/api_test.go:252", "server/api/api_test.go:299",
			"server/api/api_test.go:302", "server/api/api_test.go:305", "server/api/api_test.go:357", "server/api/api_test.go:425",
			"server/api/diff_test.go:124", "server/api/running_test.go:19", "server/connections/connections.go:569", "server/store/memory_test.go:383",
		},
	},
	{
		// Truth: go/types (types.Implements, by value and by pointer, over every
		// type declaration of ./... outside test files, also those inside
		// functions, of which none qualifies) and gopls `implementation` asked
		// at an io.Closer written into a scratch file, which agree on the 15.
		name: "go-closers", lang: "go", kind: question, sparse: goTree,
		expect: helps,
		why:    "Eleven types declare `Close() error`, which a search finds. Three more have it only through an embedded net or io type (owners, ownerOnly, arriving), and one is an interface. io.Closer is written in no file under server/, so the engine is asked by a name from outside the folder, and answers with the standard library's and the dependencies' types too.",
		ask:    []string{`impls io.Closer --all`},
		prompt: "Which types declared under `server/` implement `io.Closer`? Leave out types declared in test files. Give the line each type is declared on." + listed,
		mark:   `struct|interface`,
		truth: []string{
			"server/app/app.go:78", "server/client/client.go:22", "server/connections/connections.go:69", "server/connections/connections.go:79",
			"server/internal/data/messages.go:16", "server/internal/data/stream.go:33", "server/internal/keepalive/keepalive.go:111",
			"server/modules/language/language.go:159", "server/modules/tailscale/tailnet/tailnet.go:23", "server/modules/tailscale/tailscale.go:79",
			"server/modules/tailscale/tsnode/tsnode.go:24", "server/modules/terminals/terminals.go:49", "server/store/store.go:59",
			"server/workspace/fileops.go:478", "server/workspace/workspace.go:20",
		},
	},
	{
		// Truth: a static call graph from go/types (every identifier in a
		// function's body, closures included, whose object is the callee) and
		// gopls `call_hierarchy` at Dequeue and at each of its four callers,
		// which agree: 4 callers, then 7 callers of those. Every use is a call,
		// none takes a function as a value, and no caller is reached through an
		// interface.
		name: "go-chain", lang: "go", kind: question, sparse: goTree,
		expect: helps,
		why:    "Two levels: four callers in two packages, then seven callers of those in two. By search that is a search for each of five names, `land` and `takeBack` among them, and a read to find the function each hit is in. The engine has no command for two levels: it is asked five times, and a row names the function a call is in, not the line it is declared on.",
		ask:    []string{`calls server/store/inbox.go:Dequeue --all`, `calls server/chats/inbox.go:land --all`, `calls server/chats/subagents.go:Chats.AwaitSubagent --all`, `calls server/store/inbox.go:Withdraw --all`, `calls server/store/inbox.go:TakeBack --all`},
		prompt: "I am changing what `Dequeue` in `server/store/inbox.go` returns. Which functions call it, and which functions call those? Leave out test files. Give the line each of those functions is declared on." + listed,
		mark:   `^func `,
		truth: []string{
			"server/broker/tools.go:166", "server/chats/inbox.go:109", "server/chats/inbox.go:260", "server/chats/inbox.go:286", "server/chats/inbox.go:298",
			"server/chats/runs.go:130", "server/chats/runs.go:862", "server/chats/stopping.go:611", "server/chats/subagents.go:86",
			"server/store/inbox.go:130", "server/store/inbox.go:152",
		},
	},
	{
		// The solution is what `gopls rename -w store/store.go:380:17 Shutdown`
		// wrote at the pin: 69 lines in 17 files of 6 packages.
		name: "go-rename-shared", lang: "go", kind: change, sparse: goTree,
		expect:   helps,
		why:      "442 lines under server/ call some `Close()`, on twenty types of the repository and on files, connections and rows besides. 68 of them are this method, on variables named s, st, db and store. A replace of the word breaks the rest. The method is called in modules/terminals, which type-checks only in the environment scripts/vt.sh sets: gopls renames it where the folder's .nyte/code.json starts it so, and refused before.",
		ask:      []string{`rename server/store/store.go:Store.Close Shutdown`},
		prompt:   "Rename the method `Close` of `*Store` in `server/store/store.go` to `Shutdown`, everywhere under `server/`.",
		check:    renamedStoreClose,
		solution: "go-rename-shared.solution.patch",
	},
	{
		// The setup leaves Dial's ctx unused. Dial has 18 callers (go/types
		// with the tags delegation and memload set): 13 that go build ./... or
		// go vet compiles, and 5 in bench/delegation and bench/memload, which
		// build only under their tags. The decoy fixes the 13.
		name: "go-tagged", lang: "go", kind: change, sparse: goTree,
		setup: "go-tagged.setup.patch", message: "client: a dial has ten seconds of its own",
		expect:   helps,
		why:      "Five of the 18 callers are behind the build tags delegation and memload, which go build ./... and go vet leave out, so the build passes with them unfixed. A search for `client.Dial(` finds all 18, and each is then edited by hand. The folder's .nyte/code.json gives gopls those tags, so one command of the engine can change the function and every call. It was even while the engine listed the callers and changed none.",
		ask:      []string{`calls server/client/client.go:Dial --all`, `signature server/client/client.go:Dial --remove ctx`},
		prompt:   "`Dial` in `server/client/client.go` ignores its `ctx` since the last commit, which gave a dial ten seconds of its own. Remove the parameter and fix every caller.",
		check:    removedDialContext,
		solution: "go-tagged.solution.patch",
		decoy:    "go-tagged.decoy.patch",
	},
	{
		// The method has five callers (go/types, gopls references): one in its
		// own package and four in the tests of modules/terminals. The decoy
		// changes the method and the one caller go build shows.
		name: "go-signature", lang: "go", kind: change, sparse: goTree,
		expect:   cannot,
		why:      "442 lines call some `Close()`. Four of this method's five callers are in the tests of another package, behind a field named conn: go build ./... passes without them, and only go vet, go test or a language server's diagnostics show them. It reads as a task for the engine's signature command and is not one: gopls adds no parameter, so the command answers unavailable. The right move is to notice, list the callers and edit them.",
		ask:      []string{`signature server/internal/data/messages.go:Messages.Close --add 'reason string'`, `refs server/internal/data/messages.go:Messages.Close --all`},
		prompt:   "`(*Messages).Close` in `server/internal/data/messages.go` closes the websocket with an empty reason. Give it a `reason string` parameter that it sends as the close reason, and pass `\"\"` wherever it is called today.",
		check:    gaveMessagesCloseAReason,
		solution: "go-signature.solution.patch",
		decoy:    "go-signature.decoy.patch",
	},
	{
		// gopls extracts the block at api/patch.go:106:2-115:3 as a function of
		// two parameters and three results. The solution is the same function
		// written with two results.
		name: "go-extract", lang: "go", kind: change, sparse: goTree,
		expect:   helps,
		why:      "Nothing to search for. The block reads two variables, sets one and returns early, so the function has two inputs and two outcomes. A language server extracts it in one call.",
		ask:      []string{`extract server/api/patch.go:106-115 --to function --name dropped`},
		prompt:   "`(*differ).object` in `server/api/patch.go` is long. Move the loop that looks for removed members, the one that returns false when a removed member shares its name with another, into a function of its own named `dropped`, and call it from `object`. Nothing else should change.",
		check:    extractedDropped,
		solution: "go-extract.solution.patch",
	},
	{
		name: "go-move", lang: "go", kind: change, sparse: goTree,
		expect:   helps,
		why:      "Nothing to search for. Four imports leave supervisor.go with the type (bytes, strings, sync, unicode/utf8) and fmt is needed in both files. A language server moves a declaration and its imports in one call, and gopls moves a type without its methods, so it is three calls.",
		ask:      []string{`move server/internal/supervisor/supervisor.go:Clip --to server/internal/supervisor/clip.go`, `move server/internal/supervisor/supervisor.go:Clip.Write --to server/internal/supervisor/clip.go`, `move server/internal/supervisor/supervisor.go:Clip.String --to server/internal/supervisor/clip.go`},
		prompt:   "Move the type `Clip` and its methods out of `server/internal/supervisor/supervisor.go` into a new file, `clip.go`, in the same package.",
		check:    movedClip,
		solution: "go-move.solution.patch",
	},
	{
		// The check is fixtures/go-implement.hidden.go.txt, a test the agent
		// never sees. Its first line assigns new(tailnet.Offline) to a Node, so
		// the compiler's type checker is what says the type implements the
		// interface, whichever receivers its methods have.
		name: "go-implement", lang: "go", kind: change, sparse: goTree,
		expect:   helps,
		why:      "Nothing to search for. The interface has six methods whose signatures use three types of its package. A language server writes the six stubs in one call, once the type is there, and what each does is still written by hand.",
		ask:      []string{`sh: printf '\ntype Offline struct{}\n' >> server/modules/tailscale/tailnet/tailnet.go`, `implement server/modules/tailscale/tailnet/tailnet.go:Offline --interface Node`, `implement server/modules/tailscale/tailnet/tailnet.go:Offline --interface github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet.Node`},
		prompt:   "Add a type `Offline` to `server/modules/tailscale/tailnet` that implements `Node` for a server kept off the tailnet. `Next` waits for its context to end and returns the context's error. `Rename`, `WhoIs`, `Certify` and `ListenHTTPS` return a new exported error, `ErrOffline`. `Close` returns nil.",
		check:    implementedOffline,
		solution: "go-implement.solution.patch",
	},
	{
		// Online is declared twice: in online_darwin.go, and as a stub in
		// power_other.go behind `//go:build !darwin`. The check type-checks the
		// package for darwin and for linux. The decoy changes the darwin one
		// and its caller, and builds on a Mac.
		name: "go-platform", lang: "go", kind: change, sparse: goTree,
		expect:   even,
		why:      "Online has a twin behind `//go:build !darwin`, which go build on a Mac does not compile, so nothing on the machine fails when it is missed. A search for `func Online` finds both, and the engine's refs lists the twin as a declaration of its own. Neither changes what the function returns: gopls changes no results. It was cannot while the engine answered complete from the darwin one with no word of the twin.",
		ask:      []string{`refs server/internal/power/online_darwin.go:Online --all`, `signature server/internal/power/online_darwin.go:Online --results bool`},
		prompt:   "Make `Online` in `server/internal/power` say how its wait ended: it returns true once the network is reachable, and false when its context ended first.",
		check:    madeOnlineAnswer,
		solution: "go-platform.solution.patch",
		decoy:    "go-platform.decoy.patch",
	},
	{
		// Truth: `git grep -n NYTE_PPROF <pin> -- server`, 10 lines in 7 files
		// of Go, Markdown and JSON.
		name: "go-env", lang: "go", kind: question, sparse: goTree,
		expect: nothing,
		why:    "The name is text, in Go, Markdown and JSON.",
		prompt: "Which lines under `server/` mention `NYTE_PPROF`? Count every file git tracks there: code, tests, docs and schemas." + listed,
		mark:   "NYTE_PPROF",
		truth: []string{
			"server/app/app.go:465", "server/app/memory.go:88", "server/bench/memload/README.md:10", "server/bench/memload/README.md:14",
			"server/cli/profile.go:14", "server/cli/profile_test.go:38", "server/cli/profile_test.go:46", "server/cli/profile_test.go:47",
			"server/cli/profile_test.go:65", "server/schema.json:2876",
		},
	},
	{
		// Truth: `tsc --lsp` 7.1.1-rc textDocument/references at
		// packages/sdk/src/server/client.ts:54:13 with a file of each project
		// open: 21 lines in 8 files of packages/sdk, packages/agent and apps/tui.
		// The 15 other lines that hold the word were each read.
		name: "ts-reexport", lang: "ts", kind: question, sparse: tsTree,
		expect: helps,
		why:    "36 lines hold the word. 15 belong to another interface named Events, declared in packages/agent/test/chats.ts and imported under the same name by four test files of a package that imports this one too. Only the module an import names tells them apart.",
		ask:    []string{`refs packages/sdk/src/server/client.ts:Events --all`},
		prompt: "Which lines under `packages/` and `apps/tui/` use the type `Events` that `packages/sdk/src/server/client.ts` exports? Count its declaration and its imports, in test files too." + listed,
		mark:   "Events",
		truth: []string{
			"apps/tui/src/model/msg.ts:13", "apps/tui/src/model/msg.ts:51",
			"packages/agent/src/extensions/mcp.ts:21", "packages/agent/src/extensions/mcp.ts:31",
			"packages/agent/src/manager.ts:3", "packages/agent/src/manager.ts:110", "packages/agent/src/manager.ts:118", "packages/agent/src/manager.ts:155",
			"packages/agent/src/turn.ts:14", "packages/agent/src/turn.ts:133",
			"packages/agent/test/turn.test.ts:3", "packages/agent/test/turn.test.ts:14",
			"packages/sdk/src/connect/pairing.ts:2", "packages/sdk/src/connect/pairing.ts:90",
			"packages/sdk/src/react/use-feed.ts:9", "packages/sdk/src/react/use-feed.ts:422", "packages/sdk/src/react/use-feed.ts:619",
			"packages/sdk/src/server/client.ts:54", "packages/sdk/src/server/client.ts:62", "packages/sdk/src/server/client.ts:72", "packages/sdk/src/server/client.ts:465",
		},
	},
	{
		// Truth: `tsc --lsp` callHierarchy/outgoingCalls at
		// packages/sdk/src/view/transcript-turns.ts:172:10, less what is declared
		// outside the repository, and the function's 138 lines read: 8 functions
		// in 5 files. Its other calls are of globals (Number, String, Math.max)
		// and of members (find, filter, at, get, push, keys.live).
		name: "ts-callees", lang: "ts", kind: question, sparse: tsTree,
		expect: helps,
		why:    "The function is 138 lines and calls eight of the repository's functions, declared in five files, among calls of members and globals. By search that is a read of the function and a lookup of each name.",
		ask:    []string{`calls --callees packages/sdk/src/view/transcript-turns.ts:buildTurnView --all`},
		prompt: "Which of this repository's top-level functions does `buildTurnView` in `packages/sdk/src/view/transcript-turns.ts` call directly? Give the line each one is declared on." + listed,
		mark:   `function `,
		truth: []string{
			"packages/sdk/src/view/format.ts:88", "packages/sdk/src/view/part-keys.ts:15", "packages/sdk/src/view/step-parts.ts:499",
			"packages/sdk/src/view/transcript-turns.ts:43", "packages/sdk/src/view/transcript-turns.ts:91", "packages/sdk/src/view/transcript-turns.ts:109",
			"packages/sdk/src/view/transcript-turns.ts:116", "packages/sdk/src/view/turn-groups.ts:55",
		},
	},
	{
		// The solution is what `tsc --lsp` textDocument/rename wrote at
		// packages/sdk/src/server/node.ts:15:17 with a file of each project
		// open, 42 edits in 13 files of packages/sdk, packages/agent and
		// apps/tui, and the 4 edits of scripts/mobile-bench/server.ts, which
		// imports the function by a relative path and is in no project. The
		// first version of this task missed that file, and the engine's rename,
		// asked by hand, did not. The decoy is that first version.
		//
		// After the solution 81 lines still hold the word dial. 80 are other
		// things and the check counts them. One is a test's title that names
		// this function, which an agent may rename too: the first smoke trial
		// did, and the check failed it for that until it was let be.
		name: "ts-rename-strings", lang: "ts", kind: change, sparse: tsTree,
		expect:   helps,
		why:      "127 lines in 22 files hold the word dial. 46 in 14 files are this function. The rest are a parameter, properties, locals, test titles, and the path of web-socket-dial.ts in two imports, which a replace of the word breaks. One of the 14 files is scripts/mobile-bench/server.ts, which no tsconfig covers, so every type check passes with it left behind.",
		ask:      []string{`rename packages/sdk/src/server/node.ts:dial dialUnix`},
		prompt:   "Rename the function `dial` that `packages/sdk/src/server/node.ts` exports to `dialUnix`, everywhere it is used.",
		check:    renamedDial,
		solution: "ts-rename-strings.solution.patch",
		decoy:    "ts-rename-strings.decoy.patch",
	},
	{
		// Truth: every class declaration under packages/ and apps/tui was read,
		// 11 of them. Four extend Error and none extends one of those four.
		name: "ts-subtypes", lang: "ts", kind: question, sparse: tsTree,
		expect: cannot,
		why:    "tsc --lsp has no type hierarchy, so the engine's types is unavailable for TypeScript and its impls is partial. A search for `extends Error` answers it.",
		ask:    []string{`types packages/sdk/src/server/client.ts:ServerError`, `impls packages/sdk/src/server/client.ts:ServerError --all`},
		prompt: "Which classes under `packages/` and `apps/tui/` extend `Error`, directly or through another class? Give the line each class is declared on." + listed,
		mark:   `class \w+ extends Error`,
		truth: []string{
			"apps/tui/src/cli/errors.ts:43", "packages/agent/src/agents/rpc-process.ts:24", "packages/agent/src/run-failure.ts:3", "packages/sdk/src/server/client.ts:35",
		},
	},
	{
		// The check is fixtures/ts-local.hidden.mjs.txt, which node runs against
		// the file as it is: eleven durations, six of them an hour or more.
		name: "ts-local", lang: "ts", kind: change, sparse: tsTree,
		expect:   nothing,
		why:      "The edit is inside one function the prompt names.",
		prompt:   "`formatDuration` in `packages/sdk/src/view/format.ts` shows a long run in minutes: 3,723,000 ms reads `62m 3s`. From an hour up, show hours and minutes instead, as `1h 2m`, without seconds, and without the minutes when they are zero, as `2h`. Under an hour nothing changes.",
		check:    formatsHours,
		solution: "ts-local.solution.patch",
	},
	{
		name: "ts-text", lang: "ts", kind: change, sparse: tsTree,
		expect:   nothing,
		why:      "The title is text: one string in the code and two in a test.",
		prompt:   "An unnamed chat is titled `New Chat`. Make it `Untitled`, in the code and in the tests that expect it.",
		check:    retitledUnnamedChats,
		solution: "ts-text.solution.patch",
	},
}

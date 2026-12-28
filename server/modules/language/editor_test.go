package language_test

import (
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

func scriptedProject(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := workspaceDir(t, files)
	scriptedServer(t, dir, "tsc", []string{"js/ts", "typescript", "javascript", "editor", "nothing.here"}, "**/*.ts")
	return dir
}

func writeFile(t *testing.T, dir, name, text string) {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readFile(t *testing.T, dir, name string) string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return string(text)
}

func fileURL(dir, name string) string {
	return (&url.URL{Scheme: "file", Path: filepath.Join(dir, name)}).String()
}

func command(owner *nytetest.Client, dir, path, name string, arguments ...any) *nytetest.JSON {
	return owner.Call("language.request", params{"folder": dir, "path": path, "method": "workspace/executeCommand", "params": params{"command": name, "arguments": arguments}}).JSON()
}

func span(fromLine, fromCharacter, toLine, toCharacter int) params {
	return params{"start": params{"line": fromLine, "character": fromCharacter}, "end": params{"line": toLine, "character": toCharacter}}
}

func TestAServerIsToldWhatTheEditorHandlesAndAnsweredTheSettingsItAsksFor(t *testing.T) {
	t.Parallel()
	ts := scriptedProject(t, map[string]string{"a.ts": "export const a = 1;\n"})
	golang := workspaceDir(t, map[string]string{"go.mod": "module example.com/m\n", "main.go": "package main\n"})
	scriptedServer(t, golang, "gopls", []string{"gopls"}, "")
	owner := nytetest.Trusting(t)

	started := command(owner, ts, "a.ts", "started")
	started.Scope("result.initialize.capabilities", func(c *nytetest.JSON) {
		c.Equals("textDocument.completion.completionItem.snippetSupport", true).
			Equals("textDocument.signatureHelp.signatureInformation.parameterInformation.labelOffsetSupport", true).
			Equals("textDocument.signatureHelp.signatureInformation.activeParameterSupport", true).
			Equals("textDocument.codeAction.resolveSupport.properties", []string{"edit"}).
			Equals("textDocument.codeAction.dataSupport", true).
			Equals("workspace.applyEdit", true).
			Equals("workspace.workspaceEdit.documentChanges", true).
			Equals("workspace.workspaceEdit.resourceOperations", []string{"create", "rename", "delete"}).
			Equals("workspace.didChangeWatchedFiles.dynamicRegistration", true).
			Equals("workspace.fileOperations", params{"willRename": true, "didRename": true}).
			Equals("workspace.inlayHint.refreshSupport", true).
			Equals("window.workDoneProgress", true).
			Has("workspace.symbol")
		for _, feature := range []string{"declaration", "typeDefinition", "implementation", "documentHighlight", "callHierarchy", "inlayHint", "foldingRange", "selectionRange", "linkedEditingRange", "rangeFormatting", "onTypeFormatting"} {
			c.Has("textDocument." + feature)
		}
	})
	started.Scope("result.initialize.initializationOptions.preferences", func(preferences *nytetest.JSON) {
		preferences.Equals("includeCompletionsForModuleExports", true).
			Equals("includeCompletionsWithSnippetText", true).
			Equals("includeInlayParameterNameHints", "all").
			Equals("includeInlayFunctionLikeReturnTypeHints", true).
			// A rename at a use of an import renames the symbol, and not only the import.
			Equals("providePrefixAndSuffixTextForRename", true)
	})
	started.Scope("result.asked", func(asked *nytetest.JSON) {
		asked.Count("", 5).
			Equals("0.suggest.autoImports", true).
			Equals("0.preferences.jsxAttributeCompletionStyle", "auto").
			Equals("0.inlayHints.parameterNames.enabled", "all").
			Equals("0.inlayHints.parameterTypes.enabled", true).
			Equals("0.inlayHints.variableTypes.enabled", true).
			Equals("0.inlayHints.propertyDeclarationTypes.enabled", true).
			Equals("0.inlayHints.functionLikeReturnTypes.enabled", true).
			Equals("0.inlayHints.enumMemberValues.enabled", true).
			Equals("3", nil).
			Equals("4", nil)
	})
	started.Equals("result.pushed.completions.completeFunctionCalls", true)
	// Neither TypeScript server fetches types by itself: one is started
	// with that off, the other reads it from the settings it asks for.
	started.Equals("result.initialize.initializationOptions.disableAutomaticTypingAcquisition", true).
		Equals("result.asked.0.tsserver.automaticTypeAcquisition.enabled", false).
		Equals("result.pushed.js/ts.tsserver.automaticTypeAcquisition.enabled", false)

	gopls := command(owner, golang, "main.go", "started")
	gopls.Equals("result.asked.0.semanticTokens", true).
		Equals("result.asked.0.hints.parameterNames", true).
		Equals("result.asked.0.hints.assignVariableTypes", true).
		Equals("result.initialize.initializationOptions.hints.compositeLiteralFields", true).
		Equals("result.pushed", nil)

	// A server is told what its row adds beside what every server is told:
	// gopls that the client answers a question that takes a file or a name
	// it looks up, and no other kind, and to offer to move a declaration.
	gopls.Equals("result.initialize.capabilities.experimental.interactiveResolve.inputTypes", []string{"file", "lazyEnum"}).
		Equals("result.initialize.capabilities.textDocument.codeAction.dataSupport", true).
		Equals("result.initialize.initializationOptions.moveDeclaration", true).
		Equals("result.asked.0.moveDeclaration", true)
	started.Missing("result.initialize.capabilities.experimental")
}

func TestAnEditAServerSendsLandsInTheTextEditorsShareAndOnDisk(t *testing.T) {
	bin, trashed := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\nexec mv \"$@\" '"+trashed+"'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	dir := scriptedProject(t, map[string]string{
		"a.ts":    "const total = add(1, 2) * 3;\n",
		"b.ts":    "import { add } from \"./a\";\n",
		"old.ts":  "export const old = 1;\n",
		"gone.ts": "export {};\n",
	})
	owner := nytetest.Trusting(t)
	at := params{"folder": dir, "path": "a.ts"}
	opened := owner.Watch("documents.open", at)
	owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": opened.Next().Decode[int]("version"), "changes": []params{{"range": span(1, 0, 1, 0), "text": "console.log(total);\n"}}}).AssertOK()
	opened.Next()
	shown := command(owner, dir, "a.ts", "text", fileURL(dir, "a.ts")).Decode[heldText]("result")

	applied := command(owner, dir, "a.ts", "apply", params{"documentChanges": []params{
		{"textDocument": params{"uri": fileURL(dir, "a.ts"), "version": shown.Version}, "edits": []params{
			{"range": span(0, 0, 0, 0), "newText": "const sum = add(1, 2);\n"},
			{"range": span(0, 14, 0, 23), "newText": "sum"},
		}},
		{"textDocument": params{"uri": fileURL(dir, "b.ts"), "version": nil}, "edits": []params{{"range": span(0, 0, 0, 0), "newText": "// checked\n"}}},
		{"kind": "create", "uri": fileURL(dir, "made/c.ts")},
		{"kind": "rename", "oldUri": fileURL(dir, "old.ts"), "newUri": fileURL(dir, "moved/new.ts")},
		{"kind": "delete", "uri": fileURL(dir, "gone.ts")},
	}})
	const edited = "const sum = add(1, 2);\nconst total = sum * 3;\nconsole.log(total);\n"
	applied.Equals("result.answer", params{"applied": true})
	if held := applied.Decode[map[string]heldText]("result.held")["a.ts"]; held.Text != edited {
		t.Errorf("the server held %q for a.ts when its edit was answered, want the edited text", held.Text)
	}
	opened.Next().Equals("origin", "language").Equals("dirty", true)
	owner.Call("documents.read", at).JSON().Equals("text", edited)
	if onDisk := readFile(t, dir, "a.ts"); onDisk != "const total = add(1, 2) * 3;\n" {
		t.Errorf("a.ts, held by a document, is %q on disk; want it as it was", onDisk)
	}
	if onDisk := readFile(t, dir, "b.ts"); onDisk != "// checked\nimport { add } from \"./a\";\n" {
		t.Errorf("b.ts, held by no document, is %q on disk; want the edit there", onDisk)
	}
	if made := readFile(t, dir, "made/c.ts"); made != "" {
		t.Errorf("made/c.ts holds %q, want it made empty", made)
	}
	if moved := readFile(t, dir, "moved/new.ts"); moved != "export const old = 1;\n" {
		t.Errorf("moved/new.ts holds %q, want old.ts's text", moved)
	}
	for _, name := range []string{"old.ts", "gone.ts"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
			t.Errorf("%s is still there (%v)", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(trashed, "gone.ts")); err != nil {
		t.Errorf("gone.ts isn't in the Trash: %v", err)
	}
}

func TestAnEditWritesTheLineBreaksOfTheLinesItLandsIn(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"go.mod": "module example.com/m\r\n", "a.go": "def one\r\ndef two\r\n"})
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_ACTS=1", "NYTE_TEST_GOFMT=1")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.go"}
	owner.Watch("documents.open", at).Next()
	owner.Call("documents.save", params{"folder": dir, "path": "a.go", "format": true}).AssertOK()
	if saved := readFile(t, dir, "a.go"); saved != "def one\r\n\r\ndef two\r\n" {
		t.Errorf("the save wrote %q, want the empty line gopls adds to end in \\r\\n as the others do", saved)
	}
}

func TestAnEditMadeForTextThatHasChangedSinceChangesNothing(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{"a.ts": "let a = 1;\n", "b.ts": "let b = 1;\n"})
	owner := nytetest.Trusting(t)
	opened := owner.Watch("documents.open", params{"folder": dir, "path": "a.ts"})
	version := opened.Next().Decode[int]("version")
	shown := command(owner, dir, "a.ts", "text", fileURL(dir, "a.ts")).Decode[heldText]("result")
	owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": version, "changes": []params{{"text": "let a = 2;\n"}}}).AssertOK()

	command(owner, dir, "a.ts", "apply", params{"documentChanges": []params{
		{"textDocument": params{"uri": fileURL(dir, "b.ts"), "version": nil}, "edits": []params{{"range": span(0, 4, 0, 5), "newText": "c"}}},
		{"textDocument": params{"uri": fileURL(dir, "a.ts"), "version": shown.Version}, "edits": []params{{"range": span(0, 4, 0, 5), "newText": "z"}}},
	}}).Equals("result.answer.applied", false).Where("result.answer.failureReason", func(reason string) bool { return strings.Contains(reason, "a.ts changed") })

	owner.Call("documents.read", params{"folder": dir, "path": "a.ts"}).JSON().Equals("text", "let a = 2;\n")
	if onDisk := readFile(t, dir, "b.ts"); onDisk != "let b = 1;\n" {
		t.Errorf("b.ts is %q, want it unchanged when another change of the edit fails", onDisk)
	}

	renamed := func(version int) params {
		return params{"documentChanges": []params{
			{"textDocument": params{"uri": fileURL(dir, "b.ts"), "version": nil}, "edits": []params{{"range": span(0, 4, 0, 5), "newText": "c"}}},
			{"textDocument": params{"uri": fileURL(dir, "a.ts"), "version": version}, "edits": []params{{"range": span(0, 4, 0, 5), "newText": "z"}}},
		}}
	}
	owner.Call("language.apply", params{"folder": dir, "path": "a.ts", "edit": renamed(shown.Version)}).AssertCode(api.CodeConflict)
	owner.Call("documents.read", params{"folder": dir, "path": "a.ts"}).JSON().Equals("text", "let a = 2;\n")

	now := command(owner, dir, "a.ts", "text", fileURL(dir, "a.ts")).Decode[heldText]("result")
	owner.Call("language.apply", params{"folder": dir, "path": "a.ts", "edit": renamed(now.Version)}).AssertOK()
	owner.Call("documents.read", params{"folder": dir, "path": "a.ts"}).JSON().Equals("text", "let z = 2;\n").Equals("origin", "language")
	if onDisk := readFile(t, dir, "b.ts"); onDisk != "let c = 1;\n" {
		t.Errorf("b.ts is %q, want the edit on disk", onDisk)
	}
}

func TestAServerIsToldOfTheFilesItWatchesChangingOnDisk(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{
		"app/tsconfig.json": "{}\n",
		"app/a.ts":          "export {};\n",
		"app/lib/edited.ts": "export const x = 1;\n",
		"app/gone.ts":       "export {};\n",
		"shared/util.ts":    "export const util = 1;\n",
	})
	owner := nytetest.Trusting(t)
	command(owner, dir, "app/a.ts", "watch", params{"watchers": []params{
		{"globPattern": filepath.Join(dir, "app") + "/**/*.ts"},
		{"globPattern": params{"baseUri": fileURL(dir, "shared"), "pattern": "**/*.ts"}, "kind": 2},
		{"globPattern": "**/*.json", "kind": 1},
	}})
	watched := func(name string, kind int) []fileEvent {
		t.Helper()
		return command(owner, dir, "app/a.ts", "watched", fileEvent{URI: fileURL(dir, name), Type: kind}).Decode[[]fileEvent]("result")
	}

	writeFile(t, dir, "app/notes.txt", "not watched\n")
	writeFile(t, dir, "app/made.ts", "export const made = 1;\n")
	if changes := watched("app/made.ts", 1); slices.ContainsFunc(changes, func(e fileEvent) bool { return strings.HasSuffix(e.URI, "notes.txt") }) {
		t.Errorf("the server was told of notes.txt, which it doesn't watch: %+v", changes)
	}
	writeFile(t, dir, "app/lib/edited.ts", "export const x = 2;\n")
	watched("app/lib/edited.ts", 2)
	if err := os.Remove(filepath.Join(dir, "app", "gone.ts")); err != nil {
		t.Fatal(err)
	}
	watched("app/gone.ts", 3)
	writeFile(t, dir, "shared/util.ts", "export const util = 2;\n")
	watched("shared/util.ts", 2)
	writeFile(t, dir, "app/settings.json", "{}\n")
	if changes := watched("app/settings.json", 1); slices.Contains(changes, fileEvent{URI: fileURL(dir, "app/settings.json"), Type: 2}) {
		t.Errorf("the server was told app/settings.json changed, though it watches it only being made: %+v", changes)
	}
}

func TestStatusShowsTheWorkAServerReportsOn(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{"a.ts": "export {};\n"})
	owner := nytetest.Trusting(t)
	progress := func() *nytetest.JSON {
		return owner.Call("language.status", params{"folder": dir, "path": "a.ts"}).JSON()
	}
	command(owner, dir, "a.ts", "started")
	progress().Equals("servers.0.state", "ready").Missing("servers.0.progress")

	command(owner, dir, "a.ts", "progress", params{"token": "load", "value": params{"kind": "begin", "title": "Loading", "message": "Project 'tsconfig.json'", "percentage": 10}})
	progress().Equals("servers.0.progress", params{"title": "Loading", "message": "Project 'tsconfig.json'", "percentage": 10})

	command(owner, dir, "a.ts", "progress", params{"token": "load", "value": params{"kind": "report", "percentage": 60}}, params{"token": 7, "value": params{"kind": "begin", "title": "Checking"}})
	progress().Equals("servers.0.progress", params{"title": "Checking"})

	command(owner, dir, "a.ts", "progress", params{"token": 7, "value": params{"kind": "end"}})
	progress().Equals("servers.0.progress", params{"title": "Loading", "message": "Project 'tsconfig.json'", "percentage": 60})

	command(owner, dir, "a.ts", "progress", params{"token": "load", "value": params{"kind": "end", "message": "Loaded"}})
	progress().Equals("servers.0.progress", params{"title": "Loading", "message": "Loaded", "percentage": 60, "done": true})
}

func TestMovingAFileUpdatesWhatRefersToIt(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{"a.ts": "export const a = 1;\n", "b.ts": "import { a } from \"./a\";\n", "notes.txt": "a.ts\n"})
	owner := nytetest.Trusting(t)
	command(owner, dir, "b.ts", "moving", params{"documentChanges": []params{
		{"textDocument": params{"uri": fileURL(dir, "b.ts"), "version": nil}, "edits": []params{{"range": span(0, 19, 0, 22), "newText": "./lib/sum"}}},
		{"textDocument": params{"uri": fileURL(dir, "a.ts"), "version": nil}, "edits": []params{{"range": span(0, 0, 0, 0), "newText": "// moved\n"}}},
	}})

	at := params{"folder": dir, "path": "a.ts"}
	opened := owner.Watch("documents.open", at)
	owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": opened.Next().Decode[int]("version"), "changes": []params{{"text": "export const a = 2;\n"}}}).AssertOK()
	owner.Call("language.move", params{"folder": dir, "from": "a.ts", "to": "lib/sum.ts"}).AssertCode(api.CodeConflict)
	if a := readFile(t, dir, "a.ts"); a != "export const a = 1;\n" {
		t.Errorf("a.ts is %q, want it left where it was while it has unsaved changes", a)
	}
	owner.Call("documents.reload", at).AssertOK()

	owner.Call("language.move", params{"folder": dir, "from": "a.ts", "to": "lib/sum.ts"}).AssertOK()
	if b := readFile(t, dir, "b.ts"); b != "import { a } from \"./lib/sum\";\n" {
		t.Errorf("b.ts is %q, want its import of a.ts to follow it", b)
	}
	if moved := readFile(t, dir, "lib/sum.ts"); moved != "// moved\nexport const a = 1;\n" {
		t.Errorf("lib/sum.ts is %q, want a.ts's text with the edit the server made for it", moved)
	}
	if _, err := os.Stat(filepath.Join(dir, "a.ts")); !os.IsNotExist(err) {
		t.Errorf("a.ts is still there (%v)", err)
	}
	command(owner, dir, "b.ts", "moved").Count("result", 1).
		Equals("result.0.files", []params{{"oldUri": fileURL(dir, "a.ts"), "newUri": fileURL(dir, "lib/sum.ts")}})

	owner.Call("language.move", params{"folder": dir, "from": "notes.txt", "to": "docs/notes.txt"}).AssertOK()
	if notes := readFile(t, dir, "docs/notes.txt"); notes != "a.ts\n" {
		t.Errorf("docs/notes.txt is %q, want notes.txt moved there", notes)
	}
	command(owner, dir, "b.ts", "moved").Count("result", 1)
}

func TestAServerThatFailsToSayWhatAMoveChangesFailsTheMove(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{"a.ts": "export const a = 1;\n"})
	owner := nytetest.Trusting(t)
	command(owner, dir, "a.ts", "refuse", "the project is still loading")

	refused := owner.Call("language.move", params{"folder": dir, "from": "a.ts", "to": "lib/sum.ts"}).AssertCode(api.CodeInternal).Err()
	if refused == nil || !strings.Contains(refused.Message, "nothing was moved") || !strings.Contains(refused.Message, "the project is still loading") {
		t.Errorf("language.move was refused with %v, want it to say nothing was moved and why", refused)
	}
	if a := readFile(t, dir, "a.ts"); a != "export const a = 1;\n" {
		t.Errorf("a.ts is %q, want it left where it was", a)
	}
}

func TestAFileIsNotMovedWhileItsServerFailsToStart(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"a.ts": "export const a = 1;\n", "node_modules/.bin/typescript-language-server": "#!/bin/sh\necho no runtime here >&2\nexit 3\n"})
	if err := os.Chmod(filepath.Join(dir, "node_modules", ".bin", "typescript-language-server"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.Trusting(t)
	refused := owner.Call("language.move", params{"folder": dir, "from": "a.ts", "to": "lib/a.ts"}).AssertCode(api.CodeInternal).Err()
	if refused == nil || !strings.Contains(refused.Message, "nothing was moved") || !strings.Contains(refused.Message, "no runtime here") {
		t.Errorf("language.move was refused with %v, want it to say nothing was moved and why", refused)
	}
	if a := readFile(t, dir, "a.ts"); a != "export const a = 1;\n" {
		t.Errorf("a.ts is %q, want it left where it was", a)
	}
	// A window finds out with these before it asks whether to move it as files.move does.
	owner.Call("language.tokens", params{"folder": dir, "path": "a.ts"}).AssertCode(api.CodeInternal)
	status := owner.Call("language.status", params{"folder": dir, "path": "a.ts"}).Decode[[]language.Status]("servers")
	if len(status) == 0 || status[0].State != language.StateFailed || !strings.Contains(status[0].Message, "no runtime here") {
		t.Errorf("language.status says %+v, want the server failed and why", status)
	}
}

func TestAnEditAnsweredForAnOlderTextIsRefused(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "def a\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.ts"}
	version := owner.Watch("documents.open", at).Next().Decode[int]("version")
	edit := owner.Call("language.request", params{
		"folder": dir, "path": "a.ts", "method": "textDocument/rename",
		"params": params{"textDocument": params{"uri": fileURL(dir, "a.ts")}, "position": params{"line": 0, "character": 4}, "newName": "b"},
	}).Decode[any]("result")
	owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": version, "changes": []params{{"text": "use a\ndef a\n"}}}).AssertOK()
	owner.Call("language.apply", params{"folder": dir, "path": "a.ts", "edit": edit}).AssertCode(api.CodeConflict)
	owner.Call("documents.read", at).JSON().Equals("text", "use a\ndef a\n")
}

func TestUnsavedTextInOneFileIsFoundWrongInAnother(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "def a\n", "b.ts": "import ./a.ts\nuse a\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
	version := owner.Watch("documents.open", params{"folder": dir, "path": "a.ts"}).Next().Decode[int]("version")
	found := owner.Watch("language.diagnostics", params{"folder": dir, "path": "b.ts"})
	found.Next().Count("diagnostics", 0)

	// Nobody asks what is wrong in a.ts.
	change := func(text string) {
		version = owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": version, "changes": []params{{"text": text}}}).Decode[int]("version")
	}
	change("def b\n")
	found.Next().Count("diagnostics", 1)
	change("def a\n")
	found.Next().Count("diagnostics", 0)
}

func TestAServerThatDiesWhileAskedWhatIsWrongIsStartedAgain(t *testing.T) {
	t.Parallel()
	dir, once := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "def a\n"}), filepath.Join(t.TempDir(), "once")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_DIES=textDocument/diagnostic", "NYTE_TEST_ONCE="+once)
	owner := nytetest.Trusting(t)
	version := owner.Watch("documents.open", params{"folder": dir, "path": "a.ts"}).Next().Decode[int]("version")
	found := owner.Watch("language.diagnostics", params{"folder": dir, "path": "a.ts"})
	found.Next().Count("diagnostics", 0)

	if err := os.WriteFile(once, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": version, "changes": []params{{"text": "use missing\n"}}}).AssertOK()
	found.Next().Equals("diagnostics.0.message", "undefined: missing")
	if _, err := os.Stat(once); err == nil {
		t.Error("the server never died")
	}
}

func TestAFileAServerDiesOfLeavesTheOthersTheirs(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "use missing\n", "b.ts": "use missing\n", "bad.ts": "def bad\n"})
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_DIES=textDocument/diagnostic:bad.ts")
	owner := nytetest.Trusting(t)
	follow := func(path string) *nytetest.Stream {
		return owner.Watch("language.diagnostics", params{"folder": dir, "path": path})
	}
	a, bad, b := follow("a.ts"), follow("bad.ts"), follow("b.ts")
	a.Next().Count("diagnostics", 1)
	bad.Next().Count("diagnostics", 0)
	b.Next().Count("diagnostics", 1)
}

func TestDiagnosticsAreAskedForAgainWhenTheServerSaysTheyChanged(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{"a.ts": "export {};\n"})
	owner := nytetest.Trusting(t)
	diagnostics := owner.Watch("language.diagnostics", params{"folder": dir, "path": "a.ts"})
	diagnostics.Next().Count("diagnostics", 0)

	command(owner, dir, "a.ts", "diagnose", "b.ts no longer exports what a.ts imports")
	diagnostics.Next().Equals("diagnostics.0.message", "b.ts no longer exports what a.ts imports")
}

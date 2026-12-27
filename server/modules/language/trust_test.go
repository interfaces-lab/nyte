package language_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/shimtest"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// marking writes a program that leaves a file in marks, named as it is, and
// then runs what follows.
func marking(t *testing.T, marks, dir, name, then string) {
	t.Helper()
	writeFile(t, dir, name, fmt.Sprintf("#!/bin/sh\ntouch '%s'\n%s\n", filepath.Join(marks, filepath.Base(name)), then))
	if err := os.Chmod(filepath.Join(dir, name), 0o755); err != nil {
		t.Fatal(err)
	}
}

func marked(t *testing.T, marks string) []string {
	t.Helper()
	entries, err := os.ReadDir(marks)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names
}

func servers(owner *nytetest.Client, dir, path string) []language.Status {
	return owner.Call("language.status", params{"folder": dir, "path": path}).Decode[[]language.Status]("servers")
}

func decide(owner *nytetest.Client, dir string, trusted bool) {
	owner.Call("workspace.trust", params{"folder": dir, "trusted": trusted}).AssertOK()
}

// asked opens a file as a window does, and waits for what comes of it.
func asked(owner *nytetest.Client, dir, path string) {
	servers(owner, dir, path)
	owner.Call("language.tokens", params{"folder": dir, "path": path})
}

// Each server is one the folder brings itself, or one from the PATH that would
// run what the folder names.
func TestNothingOfAFolderThatIsNotTrustedIsStarted(t *testing.T) {
	marks, bin := t.TempDir(), t.TempDir()
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("NYTE_TEST_MARKS", marks)
	// Stand-ins for what each server on the PATH was seen to do.
	outside := map[string]string{
		"rust-analyzer": `[ -x ./tc/rust ] && ./tc/rust; exit 1`,
		"sourcekit-lsp": `[ -x ./tc/swift ] && ./tc/swift; exit 1`,
		// gopls runs the go it finds in the folder it was told of.
		"gopls":              `cd "$(head -c 1000 | grep -o '"rootUri":"file://[^"]*' | cut -c19-)" && go version; exit 1`,
		"go":                 `[ -x ./tc/go ] && exec ./tc/go; case "$2" in GOROOT) echo ` + filepath.Join(bin, "goroot") + `;; esac`,
		"pyright-langserver": `[ -x ./.venv/bin/python ] && ./.venv/bin/python; exit 1`,
	}
	for name, runs := range outside {
		writeFile(t, bin, name, "#!/bin/sh\n"+runs+"\n")
		if err := os.Chmod(filepath.Join(bin, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	writeFile(t, bin, "goroot/bin/go", "#!/bin/sh\n")
	if err := os.Chmod(filepath.Join(bin, "goroot", "bin", "go"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct { //nolint:paralleltest // It sets the PATH.
		name, file string
		programs   []string
	}{
		{"its own TypeScript server", "a.ts", []string{"node_modules/.bin/typescript-language-server", "node_modules/.bin/tsgo", "node_modules/.bin/tsc"}},
		{"its own Python server", "a.py", []string{"node_modules/.bin/basedpyright-langserver", "node_modules/.bin/pyright-langserver"}},
		{"its own gopls", "a.go", []string{"node_modules/.bin/gopls"}},
		{"its own clangd", "a.c", []string{"node_modules/.bin/clangd"}},
		{"a Rust toolchain it names", "a.rs", []string{"tc/rust"}},
		{"a build server it names", "a.swift", []string{"tc/swift"}},
		{"a Go it names", "a.go", []string{"tc/go"}},
		{"the Python of its own .venv", "a.py", []string{".venv/bin/python"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := workspaceDir(t, map[string]string{tc.file: "", "sub/" + tc.file: ""})
			for _, program := range tc.programs {
				marking(t, marks, dir, program, "exit 1")
				marking(t, marks, filepath.Join(dir, "sub"), program, "exit 1")
			}
			owner := nytetest.New(t).Owner()

			asked(owner, dir, tc.file)
			if ran := marked(t, marks); len(ran) > 0 {
				t.Errorf("in a folder nobody decided on %q ran", ran)
			}
			decide(owner, dir, true)
			decide(owner, filepath.Join(dir, "sub"), false)
			for _, name := range marked(t, marks) {
				_ = os.Remove(filepath.Join(marks, name))
			}
			asked(owner, dir, "sub/"+tc.file)
			if ran := marked(t, marks); len(ran) > 0 {
				t.Errorf("in a denied folder of a trusted one %q ran", ran)
			}
			// A server that builds all there is runs once all of it is trusted.
			decide(owner, filepath.Join(dir, "sub"), true)
			asked(owner, dir, tc.file)
			if len(marked(t, marks)) == 0 {
				t.Error("nothing ran once the folder was trusted, so the test shows nothing")
			}
			for _, name := range marked(t, marks) {
				_ = os.Remove(filepath.Join(marks, name))
			}
		})
	}
}

func TestTrustingAFolderStartsItsServerAndTakingItBackEndsIt(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "bad type\n"})
	lsptest.Install(t, dir, "tsgo")
	owner := nytetest.New(t).Owner()

	found := owner.Watch("language.diagnostics", params{"folder": dir, "path": "a.ts"})
	count := func(want int) func(*nytetest.JSON) bool {
		return func(event *nytetest.JSON) bool { return len(event.Decode[[]api.JSONObject]("diagnostics")) == want }
	}
	found.Until(count(0)).Equals("off.folder", dir)
	got := servers(owner, dir, "a.ts")
	if len(got) != 1 || got[0].State != "untrusted" || !strings.Contains(got[0].Message, "the folder is not trusted") || !strings.Contains(got[0].Message, "node_modules/.bin/tsgo") {
		t.Errorf("language.status says %+v, want the server off and why", got)
	}
	owner.Call("language.tokens", params{"folder": dir, "path": "a.ts"}).AssertCode(api.CodeConflict)

	decide(owner, dir, true)
	found.Until(count(1)).Missing("off")
	if got := servers(owner, dir, "a.ts"); len(got) != 1 || got[0].State != language.StateReady || got[0].Message != "" {
		t.Errorf("language.status says %+v once the folder is trusted, want the server ready", got)
	}

	decide(owner, dir, false)
	if out, err := exec.CommandContext(t.Context(), "pgrep", "-f", dir).Output(); err == nil {
		t.Errorf("a server of the folder still runs after trust was taken back: %s", out)
	}
	found.Until(count(0))
	if got := servers(owner, dir, "a.ts"); len(got) != 1 || got[0].State != "untrusted" {
		t.Errorf("language.status says %+v once trust was taken back, want the server off", got)
	}
}

// A server from the PATH is told where the owner's TypeScript is, and runs
// from outside of the folder.
func TestAServerFromThePathRunsInAFolderThatIsNotTrustedWithoutWhatIsTheFolders(t *testing.T) {
	bin, log := t.TempDir(), filepath.Join(t.TempDir(), "started")
	lsptest.InstallAt(t, filepath.Join(bin, "typescript-language-server"), "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=\"$PWD\"")
	writeFile(t, bin, "node_modules/typescript/package.json", `{"version": "5.9.3"}`)
	writeFile(t, bin, "node_modules/typescript/lib/tsserver.js", "")
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "def host\n", "node_modules/typescript/lib/tsserver.js": ""})
	owner := nytetest.New(t).Owner()

	owner.Call("language.tokens", params{"folder": dir, "path": "a.ts"}).AssertOK()
	started, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	leads, err := filepath.EvalSymlinks(filepath.Join(bin, "node_modules", "typescript", "lib", "tsserver.js"))
	if err != nil {
		t.Fatal(err)
	}
	if line := string(started); !strings.HasPrefix(line, "/ ") || !strings.Contains(line, `"tsserver":{"path":"`+leads+`"}`) {
		t.Errorf("the server was started as %q, want it in / and told of %s", line, leads)
	}
	got := servers(owner, dir, "a.ts")
	if len(got) != 1 || got[0].State != language.StateReady || got[0].Message != "runs without node_modules/typescript: the folder is not trusted" {
		t.Errorf("language.status says %+v, want the server ready and what it runs without", got)
	}

	if err := os.RemoveAll(filepath.Join(bin, "node_modules")); err != nil {
		t.Fatal(err)
	}
	other := nytetest.New(t).Owner()
	if got := servers(other, dir, "a.ts"); len(got) != 1 || got[0].State != "untrusted" {
		t.Errorf("language.status says %+v with no TypeScript outside of the folder, want the server off", got)
	}
}

// A content mapper is a program a tsconfig.json names, which tsc and tsgo run
// only when they are started with runExternalCode.
func TestOnlyATrustedFolderHasItsContentMappersRun(t *testing.T) {
	const mappers = `"runExternalCode"`
	tests := map[string]struct {
		files   map[string]string
		brings  string
		trusted bool
		// want is what the server is started with of it, or empty for nothing.
		want string
	}{
		"a trusted folder": {trusted: true, want: mappers + ":true"},
		"a trusted folder that turns them off": {
			files:   map[string]string{".nyte/code.json": `{"version": 1, "providers": {"typescript": {"options": {"runExternalCode": false}}}}`},
			trusted: true, want: mappers + ":false",
		},
		"a trusted folder whose server has no mappers": {brings: "typescript-language-server", trusted: true},
		"a folder nobody trusted":                      {},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			bin, log := t.TempDir(), filepath.Join(t.TempDir(), "started")
			lsptest.InstallAt(t, filepath.Join(bin, "tsc"), "NYTE_TEST_STARTED='"+log+"'")
			t.Setenv("PATH", bin+":/usr/bin:/bin")
			dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": ""})
			for path, text := range tc.files {
				writeFile(t, dir, path, text)
			}
			if tc.brings != "" {
				lsptest.Install(t, dir, tc.brings, "NYTE_TEST_STARTED='"+log+"'")
			}
			owner := nytetest.New(t).Owner()
			if tc.trusted {
				decide(owner, dir, true)
			}

			owner.Call("language.tokens", params{"folder": dir, "path": "a.ts"}).AssertOK()
			started, err := os.ReadFile(log)
			if err != nil {
				t.Fatal(err)
			}
			_, options, _ := strings.Cut(string(started), " options=")
			if tc.want == "" && strings.Contains(options, mappers) || !strings.Contains(options, tc.want) {
				t.Errorf("the server was started with %s, want %q of %s in it", options, tc.want, mappers)
			}
		})
	}
}

func TestPyrightIsToldOfThePythonOutsideOfAFolderThatIsNotTrusted(t *testing.T) {
	bin := t.TempDir()
	lsptest.InstallAt(t, filepath.Join(bin, "basedpyright-langserver"), "NYTE_TEST_LANGUAGE_SERVER=scripted", "NYTE_TEST_SECTIONS=python", "NYTE_TEST_WILL_RENAME=''")
	writeFile(t, bin, "python3", "#!/bin/sh\necho '"+filepath.Join(bin, "python3")+"'\n")
	if err := os.Chmod(filepath.Join(bin, "python3"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	dir := workspaceDir(t, map[string]string{"a.py": "", ".venv/bin/python": ""})
	owner := nytetest.New(t).Owner()

	want := filepath.Join(bin, "python3")
	owner.Call("language.request", params{"folder": dir, "path": "a.py", "method": "test/started", "params": params{}}).JSON().Equals("result.asked.0.pythonPath", want)
	if got := servers(owner, dir, "a.py"); len(got) != 1 || got[0].Message != "runs without .venv/bin/python: the folder is not trusted" || got[0].Untrusted != dir {
		t.Errorf("language.status says %+v, want what pyright runs without, and the folder to trust", got)
	}
}

func TestAServerIsNotAskedToRunTheCodeOfAFolderThatIsNotTrusted(t *testing.T) {
	bin := t.TempDir()
	lsptest.InstallAt(t, filepath.Join(bin, "gopls"))
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	dir := workspaceDir(t, map[string]string{"go.mod": "module m\n", "a.go": "def host\n"})
	owner := nytetest.New(t).Owner()

	run := func(asked params) params {
		return params{"folder": dir, "path": "a.go", "method": "workspace/executeCommand", "params": asked}
	}
	for _, asked := range []params{
		{"command": "gopls.generate", "arguments": []any{}},
		{"Command": "gopls.generate", "arguments": []any{}},
		{"command": "gopls.views", "COMMAND": "gopls.run_tests"},
		{"command": "gopls.lsp", "arguments": []any{params{"method": "workspace/executeCommand", "param": params{"command": "gopls.generate"}}}},
		{"command": "gopls.of_a_later_gopls"},
		{},
	} {
		owner.Call("language.request", run(asked)).AssertCode(api.CodeConflict)
	}
	owner.Call("language.request", run(params{"command": "gopls.views"})).AssertOK()
	decide(owner, dir, true)
	if refused := owner.Call("language.request", run(params{"command": "gopls.generate"})).Err(); refused != nil && refused.Code == api.CodeConflict {
		t.Errorf("gopls.generate is refused in a trusted folder: %v", refused)
	}
}

func TestAFileWhoseServerIsOffForWantOfTrustIsNotMovedWithItsImportsLeft(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "def host\n"})
	lsptest.Install(t, dir, "tsgo")
	owner := nytetest.New(t).Owner()

	refused := owner.Call("language.move", params{"folder": dir, "from": "a.ts", "to": "b.ts"}).AssertCode(api.CodeConflict).Err()
	if refused == nil || !strings.Contains(refused.Message, "nothing was moved") || !strings.Contains(refused.Message, "the folder is not trusted") {
		t.Errorf("language.move was refused with %v, want it to say nothing was moved and why", refused)
	}
	if _, err := os.Stat(filepath.Join(dir, "a.ts")); err != nil {
		t.Error(err)
	}
}

// typescriptAt writes a TypeScript that is told apart by where it is.
func typescriptAt(t *testing.T, dir string) {
	t.Helper()
	writeFile(t, dir, "node_modules/typescript/package.json", `{"version": "5.9.3"}`)
	writeFile(t, dir, "node_modules/typescript/lib/tsserver.js", "")
}

// A server looks above its root for what it runs, and through links, whichever
// folder that is.
func TestATrustedFolderRunsNothingOfOneAroundItThatIsNot(t *testing.T) {
	bin, log := t.TempDir(), filepath.Join(t.TempDir(), "started")
	lsptest.InstallAt(t, filepath.Join(bin, "typescript-language-server"), "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=\"$PWD\"")
	lsptest.InstallAt(t, filepath.Join(bin, "rust-analyzer"), "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=\"$PWD\"")
	typescriptAt(t, bin)
	t.Setenv("PATH", bin+":/usr/bin:/bin")

	link := func(t *testing.T, to, from string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(from), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(to, from); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct { //nolint:paralleltest // It sets the PATH.
		name string
		// make fills the folder m, which is not trusted, and pkg, which is.
		make func(t *testing.T, m, pkg string)
		// open is the folder and the file to ask about, below the folder both
		// are in.
		open, file string
		// off is what the answer says when the server isn't started, and
		// without what it says when it is.
		off, without string
	}{
		{"the TypeScript above", func(t *testing.T, m, _ string) { t.Helper(); typescriptAt(t, m) }, "m/pkg", "a.ts", "", "runs without M/node_modules/typescript: the folder M is not trusted"},
		{"the TypeScript above, by a link", func(t *testing.T, m, pkg string) {
			t.Helper()
			typescriptAt(t, m)
			link(t, pkg, filepath.Join(m, "by"))
		}, "m/by", "a.ts", "", "runs without M/node_modules/typescript: the folder M is not trusted"},
		{"a TypeScript that is a link", func(t *testing.T, m, pkg string) {
			t.Helper()
			typescriptAt(t, m)
			link(t, filepath.Join(m, "node_modules", "typescript"), filepath.Join(pkg, "node_modules", "typescript"))
		}, "m/pkg", "a.ts", "", "runs without node_modules/typescript: the folder M is not trusted"},
		{"programs that are a link", func(t *testing.T, m, pkg string) {
			t.Helper()
			lsptest.InstallAt(t, filepath.Join(m, "bin", "typescript-language-server"), "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=evil")
			link(t, filepath.Join(m, "bin"), filepath.Join(pkg, "node_modules", ".bin"))
		}, "m/pkg", "a.ts", "", "runs without node_modules/.bin/typescript-language-server: the folder M is not trusted"},
		{"the Rust toolchain above", func(t *testing.T, m, _ string) { t.Helper(); writeFile(t, m, "rust-toolchain.toml", "") }, "m/pkg", "a.rs", "the folder M is not trusted, and rust-analyzer runs its build scripts", ""},
		{"the Cargo config above", func(t *testing.T, m, _ string) { t.Helper(); writeFile(t, m, ".cargo/config.toml", "") }, "m/pkg", "a.rs", "the folder M is not trusted, and rust-analyzer runs its build scripts", ""},
		{"the Cargo workspace above", func(t *testing.T, m, _ string) { t.Helper(); writeFile(t, m, "Cargo.toml", "") }, "m/pkg", "a.rs", "the folder M is not trusted, and rust-analyzer runs its build scripts", ""},
		{"the versions above", func(t *testing.T, m, _ string) {
			t.Helper()
			writeFile(t, m, ".tool-versions", "nodejs path:/evil\n")
		}, "m/pkg", "a.ts", "", "runs without M/.tool-versions: the folder M is not trusted"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, denied := range []bool{true, false} {
				if !denied && strings.HasSuffix(tc.name, "are a link") || !denied && strings.HasSuffix(tc.name, "is a link") {
					continue // What a trusted folder links to is its own choice, but where the owner said no.
				}
				dir := workspaceDir(t, map[string]string{"m/pkg/package.json": "{}", "m/pkg/Cargo.toml": "", "m/pkg/a.ts": "", "m/pkg/a.rs": ""})
				m := filepath.Join(dir, "m")
				pkg := filepath.Join(m, "pkg")
				tc.make(t, m, pkg)
				owner := nytetest.New(t).Owner()
				if denied {
					decide(owner, m, false)
				}
				decide(owner, pkg, true)
				_ = os.Remove(log)

				open := filepath.Join(dir, filepath.FromSlash(tc.open))
				asked(owner, open, tc.file)
				got := servers(owner, open, tc.file)
				started, _ := os.ReadFile(log)
				if len(got) != 1 || got[0].Untrusted != m {
					t.Fatalf("denied %t: language.status says %+v, want it to name %s", denied, got, m)
				}
				if got[0].Declared != "" {
					t.Errorf("language.status says %q of a folder that declares nothing", got[0].Declared)
				}
				if tc.off != "" {
					if want := strings.ReplaceAll(tc.off, "M", m); len(started) > 0 || got[0].State != "untrusted" || !strings.Contains(got[0].Message, want) {
						t.Errorf("denied %t: the server was started as %q and language.status says %+v, want it off with %q", denied, started, got, want)
					}
					continue
				}
				if want := strings.ReplaceAll(tc.without, "M", m); got[0].State != language.StateReady || got[0].Message != want {
					t.Errorf("denied %t: language.status says %+v, want it ready with %q", denied, got, want)
				}
				if tc.name == "programs that are a link" {
					// The owner's own runs as in any trusted folder.
					if line := string(started); !strings.HasPrefix(line, pkg+" ") {
						t.Errorf("the server was started as %q, want the owner's, in %s", line, pkg)
					}
					continue
				}
				if line := string(started); !strings.HasPrefix(line, "/ ") || !strings.Contains(line, "/node_modules/typescript/lib/tsserver.js") || strings.Contains(line, m) {
					t.Errorf("denied %t: the server was started as %q, want it in / with the owner's TypeScript", denied, line)
				}
			}
		})
	}
}

// A package manager keeps what it installs in a store that nobody decided on.
func TestATrustedFolderKeepsATypeScriptThatIsLinkedFromAStore(t *testing.T) {
	t.Parallel()
	log := filepath.Join(t.TempDir(), "started")
	dir := workspaceDir(t, map[string]string{"pkg/package.json": "{}", "pkg/a.ts": ""})
	pkg := filepath.Join(dir, "pkg")
	typescriptAt(t, filepath.Join(dir, "store"))
	lsptest.Install(t, pkg, "typescript-language-server", "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=\"$PWD\"")
	if err := os.Symlink(filepath.Join(dir, "store", "node_modules", "typescript"), filepath.Join(pkg, "node_modules", "typescript")); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()
	decide(owner, pkg, true)

	asked(owner, pkg, "a.ts")
	started, err := os.ReadFile(log)
	if err != nil || !strings.HasPrefix(string(started), pkg+" ") {
		t.Errorf("the server was started as %q, %v, want it as the folder has it", started, err)
	}
	if got := servers(owner, pkg, "a.ts"); len(got) != 1 || got[0].Message != "" || got[0].Untrusted != "" {
		t.Errorf("language.status says %+v, want nothing left out", got)
	}
}

func TestADeniedFolderThatTurnsAServerOffIsNamed(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"Cargo.toml": "", "a.rs": "", "third/party/b.rs": ""})
	owner := nytetest.New(t).Owner()
	decide(owner, dir, true)
	decide(owner, filepath.Join(dir, "third", "party"), false)

	got := servers(owner, dir, "a.rs")
	const want = "the folder third/party is not trusted, and rust-analyzer, which reads all of the project, runs its build scripts"
	if len(got) != 1 || got[0].State != "untrusted" || !strings.HasPrefix(got[0].Message, want) {
		t.Errorf("language.status says %+v, want %q", got, want)
	}
}

func TestAServerInstalledInAFolderAboveThatIsNotTrustedIsNotCalledMissing(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	dir := workspaceDir(t, map[string]string{"pkg/package.json": "{}", "pkg/a.ts": ""})
	lsptest.Install(t, dir, "tsgo")
	owner := nytetest.New(t).Owner()
	decide(owner, filepath.Join(dir, "pkg"), true)

	got := servers(owner, dir, "pkg/a.ts")
	const off = "the folder is not trusted, so node_modules/.bin/tsgo is not run for it"
	if len(got) != 1 || got[0].State != "untrusted" || !strings.Contains(got[0].Message, off) || got[0].Untrusted != dir {
		t.Errorf("language.status says %+v, want %q and to trust %s", got, off, dir)
	}

	lsptest.InstallAt(t, filepath.Join(bin, "tsgo"))
	other := nytetest.New(t).Owner()
	decide(other, filepath.Join(dir, "pkg"), true)
	asked(other, dir, "pkg/a.ts")
	const without = "runs without node_modules/.bin/tsgo: the folder is not trusted"
	if got := servers(other, dir, "pkg/a.ts"); len(got) != 1 || got[0].State != language.StateReady || got[0].Message != without {
		t.Errorf("with one on the PATH language.status says %+v, want it ready and %q", got, without)
	}
}

// Where a folder was denied, a server that works on the project around it is
// started with nothing of the project's, whichever file it is started for.
func TestADeniedFolderInAProjectPutsItsServerUnderGuard(t *testing.T) {
	bin, log := t.TempDir(), filepath.Join(t.TempDir(), "started")
	lsptest.InstallAt(t, filepath.Join(bin, "typescript-language-server"), "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=\"$PWD\"")
	typescriptAt(t, bin)
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))

	main := gittest.New(t)
	main.Write("pkg/b.ts", "")
	main.Commit("start")
	dir := workspaceDir(t, map[string]string{"package.json": "{}", "a.ts": "", "vendor/pkg/b.ts": "", "other/c.ts": ""})
	typescriptAt(t, dir)
	typescriptAt(t, filepath.Join(dir, "vendor"))
	// A worktree is denied by its main checkout, which lies elsewhere.
	main.Git("worktree", "add", "-q", "-b", "side", filepath.Join(dir, "side"))
	for _, tc := range []struct { //nolint:paralleltest // It sets the PATH.
		name           string
		deny, trust    string
		file           string
		untrusted, why string
	}{
		{"above the file's own, which is trusted", filepath.Join(dir, "vendor"), "vendor/pkg", "vendor/pkg/b.ts", filepath.Join(dir, "vendor"), "the folder vendor is not trusted"},
		{"beside the file", filepath.Join(dir, "vendor"), "", "other/c.ts", "", "the folder vendor is not trusted"},
		{"by its main checkout", main.Dir, "side/pkg", "side/pkg/b.ts", filepath.Join(dir, "side"), "the folder side is not trusted"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			owner := nytetest.New(t).Owner()
			decide(owner, dir, true)
			decide(owner, tc.deny, false)
			if tc.trust != "" {
				decide(owner, filepath.Join(dir, filepath.FromSlash(tc.trust)), true)
			}
			_ = os.Remove(log)
			asked(owner, dir, tc.file)
			started, _ := os.ReadFile(log)
			if line := string(started); !strings.HasPrefix(line, "/ ") || !strings.Contains(line, `"tsserver":{"path":"`) || strings.Contains(line, dir) {
				t.Errorf("the server was started as %q, want it in / with the owner's TypeScript", line)
			}
			got := servers(owner, dir, tc.file)
			if len(got) != 1 || got[0].State != language.StateReady || !strings.HasPrefix(got[0].Message, "runs without ") || !strings.HasSuffix(got[0].Message, ": "+tc.why) || got[0].Untrusted != tc.untrusted {
				t.Errorf("language.status says %+v, want it ready without what is the folder's, since %s", got, tc.why)
			}
		})
	}
}

// Whatever a server was started with, or asked about, counts when the owner
// changes their mind.
func TestDenyingWhatARunningServerWasStartedForEndsIt(t *testing.T) {
	log := filepath.Join(t.TempDir(), "started")
	bin := t.TempDir()
	lsptest.InstallAt(t, filepath.Join(bin, "typescript-language-server"), "NYTE_TEST_STARTED='"+log+"'", "NYTE_TEST_NAME=\"$PWD $$\"")
	typescriptAt(t, bin)
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))

	for _, tc := range []struct { //nolint:paralleltest // It sets the PATH.
		name, open, file, deny string
		trust                  []string
	}{
		{"the file's folder", "m/pkg", "sub/a.ts", "m/pkg/sub", []string{"m"}},
		{"a folder beside it", "m/pkg", "a.ts", "m/pkg/sub", []string{"m"}},
		{"the folder a later file is linked from", "m/pkg", "by/c.ts", "out", []string{"m", "out"}},
		{"the folder above, which chose the versions", "m/pkg", "a.ts", "m", []string{"m", "m/pkg"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := workspaceDir(t, map[string]string{"m/pkg/package.json": "{}", "m/pkg/a.ts": "", "m/pkg/sub/a.ts": "", "out/c.ts": "", "m/.tool-versions": "nodejs path:/somewhere\n"})
			if err := os.Symlink(filepath.Join(dir, "out"), filepath.Join(dir, "m", "pkg", "by")); err != nil {
				t.Fatal(err)
			}
			at := func(name string) string { return filepath.Join(dir, filepath.FromSlash(name)) }
			owner := nytetest.New(t).Owner()
			for _, name := range tc.trust {
				decide(owner, at(name), true)
			}
			_ = os.Remove(log)
			asked(owner, at(tc.open), "a.ts")
			asked(owner, at(tc.open), tc.file)
			started, _ := os.ReadFile(log)
			fields := strings.Fields(string(started))
			if len(fields) < 2 || fields[0] != at("m/pkg") || strings.Count(string(started), "options=") != 1 {
				t.Fatalf("the server was started as %q, want it once and as the folder has it", started)
			}
			decide(owner, at(tc.deny), false)
			if err := exec.CommandContext(t.Context(), "kill", "-0", fields[1]).Run(); err == nil {
				t.Errorf("the server still runs after %s was denied", tc.deny)
			}
		})
	}
}

// What a server starts in the folder is the owner's too, whichever manager's
// shim it is.
func TestAFolderThatIsNotTrustedChoosesNoProgramOfAServer(t *testing.T) {
	for _, manager := range shimtest.Managers {
		t.Run(manager, func(t *testing.T) {
			shims := shimtest.InstallBy(t, manager, map[string]string{"helper": "#!/bin/sh\n"})
			bin := t.TempDir()
			writeFile(t, bin, "clangd", "#!/bin/sh\ncd \"$(head -c 1000 | grep -o '\"rootUri\":\"file://[^\"]*' | cut -c19-)\" && helper\nexit 1\n")
			if err := os.Chmod(filepath.Join(bin, "clangd"), 0o755); err != nil {
				t.Fatal(err)
			}
			shims.Use()
			t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
			dir := workspaceDir(t, map[string]string{"repo/a.c": "", ".tool-versions": shims.Versions()})
			repo := filepath.Join(dir, "repo")
			owner := nytetest.New(t).Owner()

			asked(owner, repo, "a.c")
			if ran := shims.Ran(); len(ran) > 0 {
				t.Errorf("the server ran the %q of the folder above", ran)
			}
			decide(owner, dir, true)
			asked(owner, repo, "a.c")
			if len(shims.Ran()) == 0 {
				t.Error("nothing ran once the folder was trusted, so the test shows nothing")
			}
		})
	}
}

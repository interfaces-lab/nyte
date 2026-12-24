package language_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

func served(t *testing.T, owner *nytetest.Client, dir, path string) language.Status {
	t.Helper()
	owner.Call("language.request", params{"folder": dir, "path": path, "method": "textDocument/hover", "params": params{}}).AssertOK()
	status := owner.Call("language.status", params{"folder": dir, "path": path}).Decode[struct {
		Servers []language.Status `json:"servers"`
	}]("")
	if len(status.Servers) != 1 {
		t.Fatalf("language.status of %s answered %+v, want one server", path, status.Servers)
	}
	return status.Servers[0]
}

func TestAServerRunsForAWorkspaceOrForAPackageAsItsRowSays(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, nil)
	for name, text := range map[string]string{
		"package.json":          "{}\n",
		"pkg/a/package.json":    "{}\n",
		"pkg/a/src/a.ts":        "export const a = 1;\n",
		"pkg/b/tsconfig.json":   "{}\n",
		"pkg/b/b.ts":            "export const b = 2;\n",
		"py/one/pyproject.toml": "",
		"py/one/deep/x.py":      "x = 1\n",
		"py/two/setup.py":       "",
		"py/two/y.py":           "y = 2\n",
		"loose/z.py":            "z = 3\n",
	} {
		writeFile(t, dir, name, text)
	}
	scriptedServer(t, dir, "node_modules/.bin/typescript-language-server", nil, "")
	scriptedServer(t, dir, "node_modules/.bin/basedpyright-langserver", nil, "")
	// A package's own command loses to the workspace's. This one can't start.
	broken := filepath.Join(dir, "pkg", "a", "node_modules", ".bin", "typescript-language-server")
	if err := os.MkdirAll(filepath.Dir(broken), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(broken, []byte("#!/bin/sh\nexit 3\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()

	for path, root := range map[string]string{
		"pkg/a/src/a.ts":   dir,
		"pkg/b/b.ts":       dir,
		"py/one/deep/x.py": filepath.Join(dir, "py", "one"),
		"py/two/y.py":      filepath.Join(dir, "py", "two"),
		"loose/z.py":       dir,
	} {
		if got := served(t, owner, dir, path); got.Root != root || got.State != language.StateReady {
			t.Errorf("the server for %s is %+v, want it ready at %s", path, got, root)
		}
	}
	// The folder a caller gives bounds the workspace, and where a command is
	// looked for.
	bounded := owner.Call("language.status", params{"folder": filepath.Join(dir, "pkg"), "path": "b/b.ts"}).Decode[struct {
		Servers []language.Status `json:"servers"`
	}]("")
	if len(bounded.Servers) != 1 || bounded.Servers[0].Root != filepath.Join(dir, "pkg", "b") {
		t.Errorf("asked from pkg, the server for b/b.ts is %+v, want its root at pkg/b", bounded.Servers)
	}
}

func TestACommandOnlyAPackageCarriesServesItsFiles(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, nil)
	for name, text := range map[string]string{
		"package.json":       "{}\n",
		"pkg/a/package.json": "{}\n",
		"pkg/a/src/a.ts":     "export const a = 1;\n",
	} {
		writeFile(t, dir, name, text)
	}
	scriptedServer(t, dir, "pkg/a/node_modules/.bin/typescript-language-server", nil, "")
	owner := nytetest.New(t).Owner()

	if got := served(t, owner, dir, "pkg/a/src/a.ts"); got.Root != dir || got.State != language.StateReady {
		t.Errorf("the server for pkg/a/src/a.ts is %+v, want the package's command, ready at the workspace's root", got)
	}
}

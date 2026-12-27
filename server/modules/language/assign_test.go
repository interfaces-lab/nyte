package language_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestAFileIsServedByTheServersOfTheLanguageAssignedToIt(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "notes.txt": "use missing\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	lsptest.Install(t, dir, "oxlint")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "notes.txt"}
	owner.Call("language.status", at).JSON().Count("servers", 0)

	owner.Call("language.assign", params{"folder": dir, "path": "notes.txt", "language": "typescript"}).AssertOK()
	owner.Call("language.status", at).JSON().Count("servers", 2).Equals("servers.0.name", "typescript").Equals("servers.1.name", "oxlint")

	owner.Call("language.assign", params{"folder": dir, "path": "notes.txt", "language": "plaintext"}).AssertOK()
	owner.Call("language.status", at).JSON().Count("servers", 0)
}

func TestAFileIsOpenedAsTheLanguageAssignedToIt(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "notes.txt": "use missing\n"})
	asked := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_ASKED="+asked)
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "notes.txt"}
	owner.Call("language.assign", params{"folder": dir, "path": "notes.txt", "language": "typescript"}).AssertOK()
	owner.Watch("language.diagnostics", at).Next().Count("diagnostics", 1)
	if log := readFile(t, filepath.Dir(asked), "asked"); !strings.Contains(log, "textDocument/didOpen "+filepath.Join(dir, "notes.txt")+" typescript\n") {
		t.Errorf("the server was asked\n%swant notes.txt opened as typescript", log)
	}
}

func TestAFileWhoseLanguageChangesMovesToTheServersOfTheNewOne(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "use missing\n"})
	typescript, gopls := filepath.Join(t.TempDir(), "asked"), filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_NAME=typescript", "NYTE_TEST_ASKED="+typescript)
	lsptest.Install(t, dir, "oxlint", "NYTE_TEST_NAME=oxlint")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_NAME=gopls", "NYTE_TEST_ASKED="+gopls)
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.ts"}
	owner.Watch("documents.open", at).Next()
	diagnostics := owner.Watch("language.diagnostics", at)
	foundBy := func(servers ...string) {
		t.Helper()
		diagnostics.Until(func(event *nytetest.JSON) bool {
			var sources []string
			for _, found := range event.Decode[[]struct {
				Source string `json:"source"`
			}]("diagnostics") {
				sources = append(sources, found.Source)
			}
			return slices.Equal(sources, servers)
		})
	}
	assign := func(language string, servers ...string) {
		t.Helper()
		assigned := params{"folder": dir, "path": "a.ts"}
		if language != "" {
			assigned["language"] = language
		}
		owner.Call("language.assign", assigned).AssertOK()
		foundBy(servers...)
	}
	foundBy("typescript", "oxlint")
	assign("go", "gopls")
	assign("plaintext")
	assign("go", "gopls")
	assign("", "typescript", "oxlint")

	file := filepath.Join(dir, "a.ts")
	for log, want := range map[string]string{
		typescript: "textDocument/didOpen " + file + " typescript\ntextDocument/didClose " + file + "\ntextDocument/didOpen " + file + " typescript\n",
		gopls:      "textDocument/didOpen " + file + " go\ntextDocument/didClose " + file + "\ntextDocument/didOpen " + file + " go\n",
	} {
		var opened strings.Builder
		for line := range strings.Lines(readFile(t, filepath.Dir(log), "asked")) {
			if strings.HasPrefix(line, "textDocument/didOpen "+file) || strings.HasPrefix(line, "textDocument/didClose "+file) {
				opened.WriteString(line)
			}
		}
		if !strings.HasPrefix(opened.String(), want) {
			t.Errorf("a server was shown a.ts as\n%swant\n%s", opened.String(), want)
		}
	}
}

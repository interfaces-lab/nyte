package code_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// TestAnOutlineHasWhereEachSymbolEndsAndWhatGoplsSaysOfIt runs the gopls on
// this machine, when it has one: an editor nests an outline by where each
// symbol ends, and shows what the provider says of a symbol beside its name.
func TestAnOutlineHasWhereEachSymbolEndsAndWhatGoplsSaysOfIt(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	dir := tree(t, map[string]string{
		"go.mod": "module example.com/lib\n\ngo 1.24\n",
		"lib.go": "package lib\n\ntype File struct {\n\tName string\n}\n\nfunc (f *File) Read() string {\n\treturn f.Name\n}\n\nfunc Sum(a, b int) int { return a + b }\n",
	})
	owner := nytetest.New(t).Owner()

	outline := owner.Call("code.symbols", params{"folder": dir, "path": "lib.go"}).Decode[listed]("")
	if outline.Answer.State != code.Complete || outline.Answer.Provider != "gopls" {
		t.Fatalf("the outline of lib.go ends %+v, want it complete from gopls", outline.Answer)
	}
	type row struct {
		name, container    string
		line, column       int
		endLine, endColumn int
		detailStartsWith   string
	}
	want := []row{
		{name: "File", line: 3, column: 6, endLine: 5, endColumn: 2, detailStartsWith: "struct"},
		{name: "Name", container: "File", line: 4, column: 2, endLine: 4, endColumn: 13, detailStartsWith: "string"},
		{name: "Read", container: "File", line: 7, column: 16, endLine: 9, endColumn: 2, detailStartsWith: "func()"},
		{name: "Sum", line: 11, column: 6, endLine: 11, endColumn: 40, detailStartsWith: "func("},
	}
	if len(outline.Symbols) != len(want) {
		t.Fatalf("the outline of lib.go is %+v, want %d symbols", outline.Symbols, len(want))
	}
	for i, s := range outline.Symbols {
		w := want[i]
		if s.Name != w.name || s.Container != w.container || s.Line != w.line || s.Column != w.column || s.EndLine != w.endLine || s.EndColumn != w.endColumn || !strings.HasPrefix(s.Detail, w.detailStartsWith) {
			t.Errorf("symbol %d of lib.go is %+v, want %+v", i, s, w)
		}
	}

	// A symbol found by name has the same row as in its file's outline.
	search := owner.Call("code.symbols", params{"folder": dir, "query": "file.read"}).Decode[listed]("")
	if len(search.Symbols) != 1 || search.Symbols[0] != outline.Symbols[2] {
		t.Errorf("the symbols with file.read in their name are %+v, want %+v alone", search.Symbols, outline.Symbols[2])
	}
}

func TestScanBatchesShownFiles(t *testing.T) {
	t.Parallel()
	files := map[string]string{"tsconfig.json": "{}\n"}
	for i := range 105 {
		files[fmt.Sprintf("f%03d.ts", i)] = fmt.Sprintf("def Target%03d\n", i)
	}
	dir := tree(t, files)
	asked := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "tsc", "NYTE_TEST_ASKED="+asked)
	owner := nytetest.New(t).Owner()

	got := owner.Call("code.symbols", params{"folder": dir, "query": "Target"}).Decode[listed]("")
	if got.Answer.State != code.Complete || len(got.Symbols) != 105 {
		t.Fatalf("symbols Target answered %+v with %d rows, want complete with 105", got.Answer, len(got.Symbols))
	}
	log, err := os.ReadFile(asked)
	if err != nil {
		t.Fatal(err)
	}
	open := map[string]bool{}
	peak := 0
	for line := range strings.Lines(string(log)) {
		method, file, ok := strings.Cut(strings.TrimSpace(line), " ")
		if !ok {
			continue
		}
		switch method {
		case "textDocument/didOpen":
			open[file] = true
			peak = max(peak, len(open))
		case "textDocument/didClose":
			delete(open, file)
		}
	}
	if peak == 0 || peak > 100 {
		t.Fatalf("peak simultaneously open files during scan = %d, want 1..100", peak)
	}
}

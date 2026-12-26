package code_test

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type shown struct {
	Declarations []code.Declaration `json:"declarations"`
	Users        []code.Declaration `json:"users"`
	Answer       code.Answer        `json:"answer"`
}

// blocks writes declarations as their name path, the lines they are on, the
// lines they use the symbol on, and their code.
func blocks(declarations []code.Declaration) []string {
	written := make([]string, len(declarations))
	for i, d := range declarations {
		written[i] = fmt.Sprintf("%s:%d-%d %s %v %q", d.Path, d.Begins, d.EndLine, strings.TrimPrefix(d.Container+"."+d.Name, "."), d.Uses, d.Code)
	}
	return written
}

func TestShowIsTheWholeDeclarationAndEachThatUsesItOnce(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":     "{}\n",
		"lib/package.json": "{}\n",
		"lib/host.ts":      "words\n\nabout host\nit answers\ndef host\n  call relay\ndef relay\ndef boot\n  call host\n  call host\nclass Box\n  def open\n  call host\n",
		"app/package.json": "{}\n",
		"app/main.ts":      "import ../lib/host.ts\nuse host\n",
	})
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)

	first := owner.Call("code.show", params{"folder": dir, "symbol": "host", "uses": true})
	got := first.Decode[shown]("")
	if want := []string{`lib/host.ts:3-6 host [] "about host\nit answers\ndef host\n  call relay"`}; !slices.Equal(blocks(got.Declarations), want) {
		t.Errorf("the declaration of host is\n%s\nwant it with the lines right above it and its body\n%s", strings.Join(blocks(got.Declarations), "\n"), strings.Join(want, "\n"))
	}
	want := []string{
		`app/main.ts:2-2  [{2 5 [0]}] "use host"`,
		`lib/host.ts:8-10 boot [{9 8 [0]} {10 8 [0]}] "def boot\n  call host\n  call host"`,
		`lib/host.ts:12-13 Box.open [{13 8 [0]}] "  def open\n  call host"`,
	}
	if users := blocks(got.Users); !slices.Equal(users, want) || got.Answer.State != code.Complete {
		t.Errorf("what uses host is\n%s\n%+v\nwant it complete, a use in no declaration without a name, and one in a method with the method alone\n%s", strings.Join(users, "\n"), got.Answer, strings.Join(want, "\n"))
	}
	again := owner.Call("code.show", params{"folder": dir, "symbol": "host", "uses": true})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}
}

func TestShowFindsAMethodByItsOwnNameAsCodeWritesIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)

	open := []string{`lib/host.ts:3-3 Box.open [] "  def open"`}
	for _, name := range []string{"open", "Box.open", "(*Box).open", "open()", "lib/host.ts:open"} {
		if got := owner.Call("code.show", params{"folder": dir, "symbol": name}).Decode[shown](""); !slices.Equal(blocks(got.Declarations), open) {
			t.Errorf("code.show of %s answers\n%s\nwant\n%s", name, strings.Join(blocks(got.Declarations), "\n"), strings.Join(open, "\n"))
		}
	}
	both := owner.Call("code.show", params{"folder": dir, "symbol": "host", "uses": true}).Decode[shown]("")
	if want := []string{`app/other.ts:1-1 host [] "def host"`, `lib/host.ts:1-1 host [] "def host"`}; !slices.Equal(blocks(both.Declarations), want) {
		t.Errorf("code.show of a name two functions have answers\n%s\nwant both\n%s", strings.Join(blocks(both.Declarations), "\n"), strings.Join(want, "\n"))
	}
	users := []string{
		`app/main.ts:3-3  [{3 7 [1]}] "  use host"`,
		`app/other.ts:2-2  [{2 5 [0]}] "use host"`,
		`lib/host.ts:5-5  [{5 5 [1]}] "use host"`,
		`lib/index.ts:2-2 host [{2 7 [1]}] "alias host"`,
	}
	if !slices.Equal(blocks(both.Users), users) {
		t.Errorf("what uses the two is\n%s\nwant app/other.ts to use the first host and the others the second\n%s", strings.Join(blocks(both.Users), "\n"), strings.Join(users, "\n"))
	}
	owner.Call("code.show", params{"folder": dir, "symbol": "nowhere"}).AssertCode("not_found")
}

func TestWhatIsNotCheckedOfOneSymbolIsNotSaidOfAnother(t *testing.T) {
	t.Parallel()
	// Python's server runs for the package two, and can't be shown the use in
	// three. Nothing is left unchecked of the host of TypeScript's.
	dir := tree(t, map[string]string{
		"lib/package.json":   "{}\n",
		"lib/host.ts":        "def host\nuse host\n",
		"two/pyproject.toml": "",
		"two/host.py":        "def host\n",
		"three/uses.py":      "use host\n",
	})
	lsptest.Install(t, dir, "typescript-language-server")
	lsptest.Install(t, dir, "basedpyright-langserver")
	owner := nytetest.Trusting(t)

	got := owner.Call("code.show", params{"folder": dir, "symbol": "host", "uses": true}).Decode[shown]("")
	left := []code.Unchecked{{What: "1 file in .", Why: "outside two, the root of pyright", Files: []string{"three/uses.py"}}}
	if len(got.Declarations) != 2 || got.Declarations[0].Unchecked != nil || !slices.EqualFunc(got.Declarations[1].Unchecked, left, code.Unchecked.Same) || !slices.EqualFunc(got.Answer.Unchecked, left, code.Unchecked.Same) {
		t.Errorf("two symbols named host are answered %+v, want what is left unchecked of the one in two, and none of the one in lib:\n%+v", got, left)
	}
}

func TestCodeThatCannotBeReadIsNotChecked(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]func(file string) error{
		"gone":    os.Remove,
		"shorter": func(file string) error { return os.Truncate(file, 0) },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir, pipes := tree(t, map[string]string{"go.mod": "module m\n", "host.go": "words\ndef host\n"}), t.TempDir()
			hung, wait := filepath.Join(pipes, "hung"), filepath.Join(pipes, "wait")
			for _, pipe := range []string{hung, wait} {
				if err := syscall.Mkfifo(pipe, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_HOLD=textDocument/documentSymbol", "NYTE_TEST_HUNG="+hung, "NYTE_TEST_WAIT="+wait)
			owner := nytetest.Trusting(t)

			// The first outline finds host. Its file is changed before the second,
			// and the pipes are gone, which hold no request after that.
			asked := owner.Watch("code.show", params{"folder": dir, "symbol": "host"})
			_, _ = os.ReadFile(hung)
			_ = os.WriteFile(wait, nil, 0o600)
			_, _ = os.ReadFile(hung)
			held, err := os.OpenFile(wait, os.O_WRONLY, 0)
			if err := errors.Join(err, os.Remove(hung), os.Remove(wait), change(filepath.Join(dir, "host.go")), held.Close()); err != nil {
				t.Fatal(err)
			}

			got := asked.End().Decode[shown]("")
			if len(got.Declarations) != 1 || got.Declarations[0].Code != "" || got.Answer.State != code.Partial || len(got.Answer.Unchecked) != 1 || got.Answer.Unchecked[0].What != "the code of host in host.go" {
				t.Errorf("a declaration whose file is %s is answered %+v, want it without code, partial, and its code not checked", name, got)
			}
		})
	}
}

func TestAnOutlineTheServerRefusesIsNotChecked(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json": "{}\n",
		"host.ts":      "def host\n",
		"closed.ts":    "import host.ts\ndef boot\n  call host\n",
		"main.ts":      "import closed.ts\nuse boot\n",
	})
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_CLOSED=closed")
	owner := nytetest.Trusting(t)
	left := []code.Unchecked{{What: "the outline of closed.ts", Why: "typescript: no outline for closed.ts"}}

	// Without its outline, a call in boot reads as one outside any declaration.
	used := owner.Call("code.show", params{"folder": dir, "symbol": "host.ts:host", "uses": true}).Decode[shown]("")
	if len(used.Users) != 1 || !slices.EqualFunc(used.Users[0].Unchecked, left, code.Unchecked.Same) || used.Declarations[0].Unchecked != nil || !slices.EqualFunc(used.Answer.Unchecked, left, code.Unchecked.Same) {
		t.Errorf("a use in a file without an outline is answered %+v, want what is left unchecked of it, and of it alone:\n%+v", used, left)
	}
	// And the line of boot's name as all of boot.
	declared := owner.Call("code.show", params{"folder": dir, "path": "main.ts", "line": 2, "column": 5}).Decode[shown]("")
	if len(declared.Declarations) != 1 || !slices.EqualFunc(declared.Declarations[0].Unchecked, left, code.Unchecked.Same) || declared.Answer.State != code.Partial {
		t.Errorf("a declaration in a file without an outline is answered %+v, want it partial, without\n%+v", declared, left)
	}
}

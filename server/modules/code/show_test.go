package code_test

import (
	"fmt"
	"slices"
	"strings"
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
	owner := nytetest.New(t).Owner()

	first := owner.Call("code.show", params{"folder": dir, "symbol": "host", "uses": true})
	got := first.Decode[shown]("")
	if want := []string{`lib/host.ts:3-6 host [] "about host\nit answers\ndef host\n  call relay"`}; !slices.Equal(blocks(got.Declarations), want) {
		t.Errorf("the declaration of host is\n%s\nwant it with the lines right above it and its body\n%s", strings.Join(blocks(got.Declarations), "\n"), strings.Join(want, "\n"))
	}
	want := []string{
		`app/main.ts:2-2  [{2 [0]}] "use host"`,
		`lib/host.ts:8-10 boot [{9 [0]} {10 [0]}] "def boot\n  call host\n  call host"`,
		`lib/host.ts:12-13 Box.open [{13 [0]}] "  def open\n  call host"`,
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
	owner := nytetest.New(t).Owner()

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
	for _, user := range both.Users {
		if user.Path == "app/other.ts" != slices.Equal(user.Uses[0].Of, []int{0}) {
			t.Errorf("the use at %s:%d is of %v, want app/other.ts to use the first host and the others the second", user.Path, user.Uses[0].Line, user.Uses[0].Of)
		}
	}
	owner.Call("code.show", params{"folder": dir, "symbol": "nowhere"}).AssertCode("not_found")
}

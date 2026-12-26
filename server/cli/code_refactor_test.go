package cli_test

import (
	"encoding/json/v2"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

// goods is a Go module with something for gopls to extract, inline, move,
// fill in and change the parameters of, used from a second package.
var goods = map[string]string{
	"go.mod": "module example.com/goods\n\ngo 1.24\n",
	"price.go": `package goods

import "fmt"

func Use() string { return Total(10000, 1000, "unused") }

// Total returns the price in cents after a discount.
func Total(price, discount int, label string) string {
	total := price
	if discount > 0 {
		total = total - discount
	}
	if total < 0 {
		total = 0
	}
	return fmt.Sprintf("%d", total)
}
`,
	"shapes.go": `package goods

import "fmt"

type Shape interface{ Area() float64 }

type Rect struct{ W, H float64 }

func (r Rect) Area() float64 {
	w := r.W
	h := r.H
	return w * h
}

type Config struct {
	Name    string
	Retries int
}

func NewConfig() Config {
	return Config{}
}

// Describe says how large a shape is.
func Describe(s Shape) string {
	return fmt.Sprintf("%.1f", s.Area())
}
`,
	"cmd/app/main.go": `package main

import (
	"fmt"

	"example.com/goods"
)

func main() {
	fmt.Println(goods.Total(500, 50, "app"))
	fmt.Println(goods.Describe(goods.Rect{W: 2, H: 3}))
}
`,
}

func TestGoplsRefactorsFromASubdirectoryAsPlannedOrSaysWhyNot(t *testing.T) {
	t.Parallel()
	for _, needed := range []string{"gopls", "go"} {
		if _, err := exec.LookPath(needed); err != nil {
			t.Skipf("this machine has no %s", needed)
		}
	}

	planned, changed := gittest.New(t).Dir, gittest.New(t).Dir
	for _, repo := range []string{planned, changed} {
		writeTree(t, repo, goods)
	}
	home := serve(t)
	in := func(repo string) string { return filepath.Join(repo, "cmd") }

	// What can't be done changes nothing, and its one last line says what
	// would change that.
	for _, tc := range []struct {
		args []string
		want string
	}{
		// Statements in a method are a function or a method: both are rows, and neither is taken.
		{[]string{"code", "extract", "../shapes.go:10-11"}, `^refactor\.extract\.function: Extract function\nrefactor\.extract\.method: Extract method\nunavailable: gopls offers 2 actions that match at shapes\.go:10:1-11:10; --kind <KIND> takes one of the rows above; nothing changed\n$`},
		{[]string{"code", "move", "../shapes.go:Describe"}, `^unavailable: gopls needs --to <FILE>; nothing changed\n$`},
		{[]string{"code", "move", "../shapes.go:Describe", "--to", "../notes.txt"}, `^unavailable: gopls refuses --to: [^\n]+; nothing changed\n$`},
		{[]string{"code", "act", "../shapes.go:21:9", "--kind", "refactor"}, `^refactor\.move\.moveDeclaration: Move declaration NewConfig; needs --input to=<FILE>\nrefactor\.rewrite\.fillStruct: Fill Config\nunavailable: gopls offers 2 actions that match at shapes\.go:21:9; --kind <KIND> takes one of the rows above; nothing changed\n$`},
		// gopls adds no parameter, and inlines no call at a declaration: its words, or the engine's, are the line.
		{[]string{"code", "signature", "../price.go:Total", "--add", "v bool"}, `^unavailable: gopls: [^\n]+; nothing changed\n$`},
		{[]string{"code", "inline", "../price.go:Total"}, `^unavailable: gopls offers no action of kind [^\n]+ at price\.go:8:6; nothing changed\n$`},
		// A range that cuts a statement.
		{[]string{"code", "extract", "../price.go:13:3-15:3", "--to", "function"}, `^unavailable: gopls: [^\n]+; nothing changed\n$`},
	} {
		if stdout, stderr, code := runIn(t, in(planned), home, tc.args...); !regexp.MustCompile(tc.want).MatchString(stdout) || stderr != "" || code != 5 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 5 and a match of\n%s", tc.args, code, stderr, stdout, tc.want)
		}
	}
	if got := read(t, planned, goods); !maps.Equal(got, goods) {
		t.Fatalf("after edits that were unavailable the files are %q, want them as they were", got)
	}

	want := `(?s)^gopls\.doc\.features: [^\n]+\n.*refactor\.rewrite\.fillStruct: Fill Config\n.*complete: \d+ actions at \.\./shapes\.go:21:9\n$`
	if stdout, stderr, code := runIn(t, in(planned), home, "code", "actions", "../shapes.go:21:9"); !regexp.MustCompile(want).MatchString(stdout) || stderr != "" || code != 0 {
		t.Errorf("nyte code actions = exit %d, stderr %q, stdout\n%s\nwant exit 0 and a match of\n%s", code, stderr, stdout, want)
	}

	// A plan is a diff git applies, and the same edit made gives the same
	// tree. Whole lines and the two places that hold them are one range.
	extract := []string{"code", "extract", "../price.go:13-15", "--to", "function", "--name", "clamp"}
	stdout, stderr, code := runIn(t, in(planned), home, append(extract, "--plan")...)
	if last := regexp.MustCompile(`\ncomplete: 2 edits in 1 file planned as [0-9a-f]{16}; nothing changed; git -C \.\. apply takes the diff\n$`); code != 0 || stderr != "" || !strings.HasPrefix(stdout, "diff --git a/price.go b/price.go\n") || !strings.Contains(stdout, "\n+func clamp(total int) int {\n") || !last.MatchString(stdout) {
		t.Fatalf("nyte %v --plan = exit %d, stderr %q, stdout\n%s\nwant exit 0, a diff of price.go, then the plan's ID and that nothing changed", extract, code, stderr, stdout)
	}
	apply := exec.CommandContext(t.Context(), "git", "-C", "..", "apply")
	apply.Dir, apply.Stdin = in(planned), strings.NewReader(stdout)
	if out, err := apply.CombinedOutput(); err != nil {
		t.Fatalf("git -C .. apply of the plan: %v\n%s", err, out)
	}
	extract[2] = "../price.go:13:2-15:3"
	if stdout, stderr, code := runIn(t, in(changed), home, extract...); stdout != "../price.go: 2 edits\ncomplete: 2 edits in 1 file made\n" || stderr != "" || code != 0 {
		t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 0 and the file's row", extract, code, stderr, stdout)
	}
	if a, b := read(t, planned, goods), read(t, changed, goods); !maps.Equal(a, b) || !strings.Contains(b["price.go"], "\ttotal = clamp(total)\n") {
		t.Fatalf("the plan git applied gives %q and the extract %q, want the same, with the call of clamp", a, b)
	}

	// How many edits a file takes is the language server's to say.
	leaves := `; gopls moves a declaration without its doc comment, which stays in the file it leaves\n$`
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"code", "inline", "../price.go:5:28"}, `^\.\./price\.go: 1 edit\ncomplete: 1 edit in 1 file made\n$`},
		{[]string{"code", "signature", "../price.go:Total", "--remove", "label"}, `^app/main\.go: 1 edit\n\.\./price\.go: \d edits?\ncomplete: \d edits in 2 files made\n$`},
		{[]string{"code", "signature", "../price.go:Total", "--order", "2,1"}, `^app/main\.go: \d edits?\n\.\./price\.go: \d edits?\ncomplete: \d edits in 2 files made\n$`},
		{[]string{"code", "act", "../shapes.go:21:9", "--kind", "refactor.rewrite.fillStruct"}, `^\.\./shapes\.go: 1 edit\ncomplete: 1 edit in 1 file made\n$`},
		// A file an action asks for is a path from the working directory, as --to is.
		{[]string{"code", "act", "../shapes.go:20:6", "--kind", "refactor.move", "--input", "to=../config.go"}, `^\.\./config\.go: created\n\.\./shapes\.go: \d edits?\ncomplete: \d edits in 2 files made` + leaves},
		{[]string{"code", "move", "../shapes.go:Describe", "--to", "../describe.go"}, `^\.\./describe\.go: created\n\.\./shapes\.go: \d edits?\ncomplete: \d edits in 2 files made` + leaves},
		{[]string{"code", "move", "../shapes.go:Rect", "--to", "../describe.go"}, `^\.\./describe\.go: \d edits?\n\.\./shapes\.go: \d edits?\ncomplete: \d edits in 2 files made` + leaves},
	} {
		if stdout, stderr, code := runIn(t, in(changed), home, tc.args...); !regexp.MustCompile(tc.want).MatchString(stdout) || stderr != "" || code != 0 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 0 and a match of\n%s", tc.args, code, stderr, stdout, tc.want)
		}
	}
	after := map[string]string{
		"price.go":        "func Total(discount, price int) string {",
		"cmd/app/main.go": "goods.Total(50, 500)",
		"shapes.go":       "// Describe says how large a shape is.\n",
		"config.go":       "\treturn Config{\n\t\tName:    \"\",\n\t\tRetries: 0,\n\t}\n",
		"describe.go":     "func Describe(s Shape) string {",
	}
	for name, text := range read(t, changed, after) {
		if !strings.Contains(text, after[name]) {
			t.Errorf("after the edits %s is\n%s\nwant it to have %q", name, text, after[name])
		}
	}

	// An action that answers with something that is not an edit prints it.
	// This one could run the folder's code, so the owner trusts the folder first.
	trusted, err := json.Marshal(map[string]any{"folder": planned, "trusted": true})
	if err != nil {
		t.Fatal(err)
	}
	if stdout, stderr, code := runIn(t, planned, home, "api", "call", "workspace.trust", string(trusted)); code != 0 {
		t.Fatalf("nyte api call workspace.trust = exit %d, stdout %q, stderr %q", code, stdout, stderr)
	}
	stdout, stderr, code = runIn(t, in(planned), home, "code", "act", "../shapes.go:21:9", "--kind", "source.doc")
	if answered := regexp.MustCompile(`^http://\S+\ncomplete: nothing changed; the line above is what gopls answered\n$`); !answered.MatchString(stdout) || stderr != "" || code != 0 {
		t.Errorf("nyte code act --kind source.doc = exit %d, stderr %q, stdout\n%s\nwant exit 0, the address gopls answers, and that nothing changed", code, stderr, stdout)
	}
}

// wares is a folder in the language lsptest's server speaks, with something
// for it to extract, inline and move.
var wares = map[string]string{
	"go.mod":       "module example.com/fake\n",
	"lib/price.go": "def total\nuse total\nuse total\ncall total\ncall stubborn\ndef stubborn\ndef disabled\nclass Rect\n",
	"lib/notes.go": "def note\n",
	"app/main.go":  "import ../lib/price.go\ncall total\n",
}

// The refactorings run end to end without gopls too: against lsptest's
// server, started as gopls, which hands an edit over in each of the ways
// gopls does.
func TestRefactoringsAreMadeFromASubdirectoryAsPlannedOrSayWhyNot(t *testing.T) {
	t.Parallel()

	planned, changed := gittest.New(t).Dir, gittest.New(t).Dir
	for _, repo := range []string{planned, changed} {
		writeTree(t, repo, wares)
		lsptest.Install(t, repo, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	}
	home := serveTrusting(t)
	in := func(repo string) string { return filepath.Join(repo, "app") }

	// What can't be done changes nothing, and its one last line says what
	// would change that.
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"code", "extract", "../lib/price.go:2:5", "--to", "variable"}, "refactor.extract.variable: Extract variable\nrefactor.extract.variable-all: Extract 2 occurrences of total\nunavailable: gopls offers 2 actions that match at lib/price.go:2:5; --kind <KIND> takes one of the rows above; nothing changed\n"},
		{[]string{"code", "extract", "../lib/price.go:2:5", "--to", "function"}, "refactor.extract.variable: Extract variable\nrefactor.extract.variable-all: Extract 2 occurrences of total\nunavailable: gopls offers no action of kind refactor.extract.function at lib/price.go:2:5; --kind <KIND> takes one of the rows above; nothing changed\n"},
		{[]string{"code", "move", "../lib/notes.go:note"}, "unavailable: gopls needs --to <FILE>; nothing changed\n"},
		{[]string{"code", "move", "../lib/notes.go:note", "--to", "../lib/notes.txt"}, "unavailable: gopls refuses --to: destination file must be a go file; nothing changed\n"},
		{[]string{"code", "act", "../lib/price.go:1:5", "--kind", "refactor"}, "unavailable: gopls needs --input to=<FILE>; nothing changed\n"},
		{[]string{"code", "inline", "../lib/price.go:5:6"}, "unavailable: gopls: cannot inline call to stubborn because its body is not at hand; nothing changed\n"},
		{[]string{"code", "inline", "../lib/notes.go:note"}, "unavailable: gopls offers no action of kind refactor.inline.call or refactor.inline.variable at lib/notes.go:1:5; nothing changed\n"},
	} {
		if stdout, stderr, code := runIn(t, in(planned), home, tc.args...); stdout != tc.want || stderr != "" || code != 5 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 5 and\n%s", tc.args, code, stderr, stdout, tc.want)
		}
	}
	if got := read(t, planned, wares); !maps.Equal(got, wares) {
		t.Fatalf("after edits that were unavailable the files are %q, want them as they were", got)
	}

	want := "refactor.move.moveDeclaration: Move declaration total; needs --input to=<FILE>\nsource.addTest: Add test for total\ncomplete: 2 actions at ../lib/price.go:1:5\n"
	if stdout, stderr, code := runIn(t, in(planned), home, "code", "actions", "../lib/price.go:1:5"); stdout != want || stderr != "" || code != 0 {
		t.Errorf("nyte code actions = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", code, stderr, stdout, want)
	}

	// A plan is a diff git applies, and the same edit made gives the same
	// tree.
	extract := []string{"code", "extract", "../lib/price.go:2:1-4:1", "--to", "function", "--name", "sum"}
	stdout, stderr, code := runIn(t, in(planned), home, append(extract, "--plan")...)
	if last := regexp.MustCompile(`\ncomplete: 2 edits in 1 file planned as [0-9a-f]{16}; nothing changed; git -C \.\. apply takes the diff\n$`); code != 0 || stderr != "" || !strings.HasPrefix(stdout, "diff --git a/lib/price.go b/lib/price.go\n") || !strings.Contains(stdout, "\n-use total\n-use total\n+call sum\n") || !last.MatchString(stdout) {
		t.Fatalf("nyte %v --plan = exit %d, stderr %q, stdout\n%s\nwant exit 0, a diff of lib/price.go, then the plan's ID and that nothing changed", extract, code, stderr, stdout)
	}
	apply := exec.CommandContext(t.Context(), "git", "-C", "..", "apply")
	apply.Dir, apply.Stdin = in(planned), strings.NewReader(stdout)
	if out, err := apply.CombinedOutput(); err != nil {
		t.Fatalf("git -C .. apply of the plan: %v\n%s", err, out)
	}
	if stdout, stderr, code := runIn(t, in(changed), home, extract...); stdout != "../lib/price.go: 2 edits\ncomplete: 2 edits in 1 file made\n" || stderr != "" || code != 0 {
		t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 0 and the file's row", extract, code, stderr, stdout)
	}
	if a, b := read(t, planned, wares), read(t, changed, wares); !maps.Equal(a, b) || !strings.HasSuffix(b["lib/price.go"], "class Rect\ndef sum\nuse total\nuse total\n") {
		t.Fatalf("the plan git applied gives %q and the extract %q, want the same, with sum declared at the end", a, b)
	}

	// An edit the provider resolves, one its command sends while it runs,
	// and a file an action asks for, which is a path from the working
	// directory as --to is.
	leaves := "; gopls moves a declaration without its doc comment, which stays in the file it leaves\n"
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"code", "inline", "../lib/price.go:3:6"}, "../lib/price.go: 1 edit\ncomplete: 1 edit in 1 file made\n"},
		{[]string{"code", "act", "../lib/price.go:5:5", "--kind", "refactor.move", "--input", "to=../lib/made.go"}, "../lib/made.go: created\n../lib/price.go: 1 edit\ncomplete: 2 edits in 2 files made" + leaves},
		{[]string{"code", "move", "../lib/notes.go:note", "--to", "../lib/made.go"}, "../lib/made.go: 1 edit\n../lib/notes.go: 1 edit\ncomplete: 2 edits in 2 files made" + leaves},
	} {
		if stdout, stderr, code := runIn(t, in(changed), home, tc.args...); stdout != tc.want || stderr != "" || code != 0 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", tc.args, code, stderr, stdout, tc.want)
		}
	}
	after := map[string]string{"lib/price.go": "def total\ncall sum\nuse total\ncall stubborn\ndef disabled\nclass Rect\ndef sum\nuse total\nuse total\n", "lib/made.go": "def stubborn\ndef note\n", "lib/notes.go": ""}
	if got := read(t, changed, after); !maps.Equal(got, after) {
		t.Errorf("after the edits the files are %q, want %q", got, after)
	}
}

func TestARefactoringALanguageServerLacksIsUnavailableAndArgumentsAreCheckedFirst(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, hosts)
	lsptest.Install(t, repo, "typescript-language-server")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	for _, args := range [][]string{
		{"code", "extract", "main.ts:2-3", "--to", "function"},
		{"code", "inline", "main.ts:2:5"},
		{"code", "move", "../lib/host.ts:host", "--to", "moved.ts"},
		{"code", "signature", "../lib/host.ts:host", "--remove", "1"},
		{"code", "act", "main.ts:2:5", "--kind", "refactor"},
		{"code", "actions", "main.ts:2:5"},
	} {
		stdout, stderr, code := runIn(t, app, home, args...)
		last := "; nothing changed\n"
		if args[1] == "actions" {
			last = "\n"
		}
		if code != 5 || stderr != "" || !strings.HasPrefix(stdout, "unavailable: typescript ") || !strings.HasSuffix(stdout, last) || strings.Count(stdout, "\n") != 1 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout %q; want exit 5 and one line, unavailable: typescript ...%s", args, code, stderr, stdout, last)
		}
	}
	if got := read(t, repo, hosts); !maps.Equal(got, hosts) {
		t.Errorf("after refactorings that were unavailable the files are %q, want them as they were", got)
	}

	for _, tc := range []struct {
		args []string
		told string
	}{
		{[]string{"code", "extract", "main.ts:2"}, "main.ts:2 is no range, as price.go:8-14, price.go:8:2-14:3 or price.go:8:2 is"},
		{[]string{"code", "extract", "main.ts:2-9"}, "main.ts has 3 lines, and the range ends at line 9"},
		{[]string{"code", "extract"}, "nyte code extract takes a range"},
		{[]string{"code", "signature", "host"}, "nyte code signature takes --remove, --order, --add, --results or --unused"},
		{[]string{"code", "signature", "host", "--unused"}, "--unused takes the parameter's place, <PATH>:<LINE>:<COLUMN>, and got host"},
		{[]string{"code", "act", "main.ts:2:5", "--kind", "refactor", "--input", "to"}, "--input takes <NAME>=<VALUE>, and got to"},
		{[]string{"code", "move", "host", "--to", "/etc/hosts"}, "/etc/hosts is outside the folder"},
	} {
		stdout, stderr, code := runIn(t, app, home, tc.args...)
		if code != 2 || stdout != "" || !strings.Contains(stderr, tc.told) {
			t.Errorf("nyte %v = exit %d, stdout %q, stderr\n%s\nwant exit 2 and %q", tc.args, code, stdout, stderr, tc.told)
		}
	}
	if _, err := os.Stat(filepath.Join(app, "moved.ts")); err == nil {
		t.Errorf("a move that was unavailable made its file")
	}
}

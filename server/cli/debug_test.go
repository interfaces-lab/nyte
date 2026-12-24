package cli_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
)

// priced is a repository with a Go module in go: a test of its package
// calls Total, one panics in Must, and a TypeScript file lies beside them.
var priced = map[string]string{
	"go/go.mod": "module example.com/shop\n\ngo 1.24\n",
	"go/price.go": `package shop

import "fmt"

// Total is the sum of the prices, with a discount on all but the first.
func Total(prices []int, discount int) int {
	sum := 0
	for i, price := range prices {
		if i > 0 {
			price -= price * discount / 100
		}
		sum += price
	}
	fmt.Println("total", sum)
	return sum
}

func Must(n int) int {
	if n < 0 {
		panic(fmt.Sprintf("negative total %d", n))
	}
	return n
}
`,
	"go/price_test.go": `package shop

import "testing"

func TestTotal(t *testing.T) {
	if got := Total([]int{450, 1200, 300}, 10); got != 1800 {
		t.Errorf("Total = %d, want 1800", got)
	}
}

func TestMust(t *testing.T) {
	Must(-5)
}
`,
	"go/cart.ts": "export const total = 1;\n",
}

func debugged(t *testing.T) (repo, home string) {
	t.Helper()
	for _, program := range []string{"dlv", "go"} {
		if _, err := exec.LookPath(program); err != nil {
			t.Skip("this machine has no " + program)
		}
	}
	repo = gittest.New(t).Dir
	writeTree(t, repo, priced)
	return repo, serve(t)
}

func TestDebugPrintsTheStopAsRowsThenOneLineAndExitsByHowItEnded(t *testing.T) {
	t.Parallel()
	repo, home := debugged(t)
	module := filepath.Join(repo, "go")

	stop := `from price_test.go:6 in shop.TestTotal
from 3 frames outside the folder
local prices = []int len: 3, cap: 3, [450,1200,300]
local discount int = 10
`
	for _, tc := range []struct {
		dir  string
		args []string
		want string
		code int
	}{
		{
			module,
			[]string{"debug", "test", "--run", "^TestTotal$", "--break", "price.go:12", "--eval", "price * 2", "--eval", "nothing"},
			"at price.go:12 in shop.Total: sum += price\n" + stop + "local sum int = 0\nlocal i int = 0\nlocal price int = 450\neval price * 2 int = 900\n" +
				"partial: stopped at go/price.go:12 on breakpoint; the program was ended; not checked: nothing (not evaluated: Unable to evaluate expression: could not find symbol value for nothing)\n", 4,
		},
		// Paths are given and printed from the working directory, and the
		// last line names the place from the folder.
		{
			repo,
			[]string{"debug", "test", "go/price_test.go", "--run", "^TestTotal$", "--break", "go/price.go:12", "--when", "i == 2", "--eval", "sum"},
			"at go/price.go:12 in shop.Total: sum += price\n" + strings.ReplaceAll(stop, "from price_test.go", "from go/price_test.go") + "local sum int = 1530\nlocal i int = 2\nlocal price int = 270\neval sum int = 1530\n" +
				"complete: stopped at go/price.go:12 on breakpoint; the program was ended\n", 0,
		},
		{
			module,
			[]string{"debug", "test", "--run", "^TestTotal$", "--break", "price.go:12", "--hits", "2"},
			"at price.go:12 in shop.Total: sum += price\n" + stop + "local sum int = 450\nlocal i int = 1\nlocal price int = 1080\n" +
				"complete: stopped at go/price.go:12 on breakpoint; the program was ended\n", 0,
		},
		// A test that ends before its breakpoint is an answer, and not a stop.
		{
			module,
			[]string{"debug", "test", "--run", "^TestTotal$", "--break", "price.go:22"},
			"out total 1800\nout PASS\ncomplete: the program exited with 0 and stopped nowhere: go/price.go:22 was never reached\n", 3,
		},
		{
			module,
			[]string{"debug", "test", "--run", "^TestTotal$", "--break", "price.go:5"},
			"unavailable: go/price.go:5 did not bind (could not find statement at " + filepath.Join(module, "price.go") + ":5, please use a line with a statement); the program was not run\n", 5,
		},
		{
			module,
			[]string{"debug", "test", "--run", "^TestMust$"},
			"at price.go:20 in shop.Must: panic(fmt.Sprintf(\"negative total %d\", n))\nfrom price_test.go:12 in shop.TestMust\nfrom 3 frames outside the folder\nlocal n int = -5\nout --- FAIL: TestMust (0.00s)\n" +
				"complete: stopped at go/price.go:20 on exception, panic: \"negative total -5\"; the program was ended\n", 0,
		},
		// Logpoints print each hit over the whole run.
		{
			module,
			[]string{"debug", "test", "--run", "^TestTotal$", "--log", "price.go:12=i={i} price={price}"},
			"log price.go:12 i=0 price=450\nlog price.go:12 i=1 price=1080\nlog price.go:12 i=2 price=270\nout total 1800\nout PASS\ncomplete: the program exited with 0; 3 hits\n", 0,
		},
		{module, []string{"debug", "adapters", "price.go"}, "dlv: ready, debugs *.go, launches binary program test\ncomplete: 1 debug adapter\n", 0},
		{module, []string{"debug", "list"}, "complete: no kept programs\n", 0},
	} {
		stdout, stderr, code := runIn(t, tc.dir, home, tc.args...)
		if code != tc.code || stderr != "" || stdout != tc.want {
			t.Errorf("nyte %v in %s = exit %d, stderr %q, stdout\n%s\nwant exit %d and\n%s", tc.args, tc.dir, code, stderr, stdout, tc.code, tc.want)
		}
	}

	stdout, stderr, code := runIn(t, module, home, "debug", "run", "cart.ts", "--break", "cart.ts:1")
	if _, err := exec.LookPath("js-debug-adapter"); err != nil && (code != 5 || stderr != "" || stdout != "unavailable: js-debug is not installed: js-debug-adapter is not on the PATH of the Nyte server; nyte debug adapters --install js-debug fetches version 1.151.0, 1.3 MB\n") {
		t.Errorf("nyte debug run cart.ts = exit %d, stderr %q, stdout %q; want exit 5 and the command that fetches js-debug", code, stderr, stdout)
	}
	stdout, stderr, code = runIn(t, module, home, "debug", "adapters", "--install", "dlv")
	if code != 0 || stderr != "" || !strings.HasPrefix(stdout, "complete: fetched nothing, since dlv is there: /") {
		t.Errorf("nyte debug adapters --install dlv = exit %d, stderr %q, stdout %q; want where dlv is", code, stderr, stdout)
	}
	if stdout, stderr, code = runIn(t, module, home, "debug", "adapters", "--remove", "js-debug"); code != 1 || stdout != "" || !strings.Contains(stderr, "Nyte has fetched no build of js-debug") {
		t.Errorf("nyte debug adapters --remove js-debug = exit %d, stdout %q, stderr %q; want exit 1, since none was fetched", code, stdout, stderr)
	}
	stdout, stderr, code = runIn(t, module, home, "debug", "test", "--run", "^TestTotal$", "--break", "price.go:12", "--json")
	if code != 0 || stderr != "" || !regexp.MustCompile(`^\{"session":\{"id":"[a-z0-9]{6}","status":"ended","adapter":"dlv","kind":"test","target":"go","folder":"[^"]+","stop":\{"number":1,"reason":"breakpoint","path":"go/price.go","line":12,"function":"shop.Total","text":"sum \+= price",`).MatchString(stdout) {
		t.Errorf("nyte debug test --json = exit %d, stderr %q, stdout %s; want the server's result, with paths relative to the folder", code, stderr, stdout)
	}

	for _, args := range [][]string{
		{"debug", "test", "--when", "i == 2"},
		{"debug", "test", "--break", "price.go"},
		{"debug", "test", "--break", "absent.go:3"},
		{"debug", "test", "--log", "price.go:12"},
		{"debug", "test", "one", "two"},
		{"debug", "run"},
		{"debug", "eval", "abcdef"},
		{"debug", "vars", "abcdef", "top"},
		{"debug", "next"},
		{"debug", "set", "abcdef", "sum"},
		{"debug", "adapters", "price.go", "--install", "js-debug"},
		{"debug", "next", "abcdef", "--count", "-1"},
		{"debug", "break", "abcdef", "price.go:12", "--hits", "-1"},
		{"debug", "eval", "abcdef", "sum", "--bytes", "-1"},
		{"debug", "vars", "abcdef", "--bytes", "-1"},
	} {
		if stdout, stderr, code := runIn(t, module, home, args...); code != 2 || stdout != "" || !strings.HasPrefix(stderr, "Error: ") {
			t.Errorf("nyte %v = exit %d, stdout %q, stderr %q; want exit 2 and why on stderr", args, code, stdout, stderr)
		}
	}
}

func TestDebugKeepsAProgramForTheCommandsThatTakeItsIDAndForItsChat(t *testing.T) {
	t.Parallel()
	repo, home := debugged(t)
	module := filepath.Join(repo, "go")
	// as runs a command as a shell of that chat does.
	as := func(chat string, args ...string) (stdout, stderr string, code int) {
		t.Helper()
		cmd := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, append(args, "--home", home)...)
		cmd.Dir = module
		cmd.Env = append(os.Environ(), "NYTE_CHAT="+chat)
		var out, told strings.Builder
		cmd.Stdout, cmd.Stderr = &out, &told
		err := cmd.Run()
		if exited, ok := errors.AsType[*exec.ExitError](err); ok {
			return out.String(), told.String(), exited.ExitCode()
		}
		if err != nil {
			t.Fatal(err)
		}
		return out.String(), told.String(), 0
	}
	mine, other := "chat_0198c7a1-2f3e-7000-8000-000000000001", "chat_0198c7a1-2f3e-7000-8000-000000000002"

	// The adapters are the machine's, and no chat's.
	for _, tc := range []struct {
		args   []string
		stdout string
		stderr string
		code   int
	}{
		{[]string{"debug", "adapters", "price.go"}, "dlv: ready, ", "", 0},
		{[]string{"debug", "adapters", "--install", "dlv"}, "complete: fetched nothing, since dlv is there: /", "", 0},
		{[]string{"debug", "adapters", "--remove", "js-debug"}, "", "Nyte has fetched no build of js-debug", 1},
	} {
		if stdout, stderr, code := as(mine, tc.args...); code != tc.code || !strings.HasPrefix(stdout, tc.stdout) || !strings.Contains(stderr, tc.stderr) {
			t.Errorf("nyte %v in a chat's shell = exit %d, stdout %q, stderr %q; want exit %d, %q and %q", tc.args, code, stdout, stderr, tc.code, tc.stdout, tc.stderr)
		}
	}

	stdout, stderr, code := as(mine, "debug", "test", "--run", "^TestTotal$", "--break", "price_test.go:6", "--keep")
	kept := regexp.MustCompile(`(?m)^complete: stopped at go/price_test\.go:6 on breakpoint; kept as ([a-z0-9]{6})$`).FindStringSubmatch(stdout)
	if code != 0 || stderr != "" || kept == nil {
		t.Fatalf("nyte debug test --keep = exit %d, stderr %q, stdout\n%s\nwant a stop and the ID it is kept as", code, stderr, stdout)
	}
	id := kept[1]

	for _, tc := range []struct {
		chat string
		args []string
		want string
		code int
	}{
		{mine, []string{"debug", "list"}, id + " stopped at price_test.go:6 in shop.TestTotal: dlv test .\ncomplete: 1 kept program\n", 0},
		{other, []string{"debug", "list"}, "complete: no kept programs\n", 0},
		{mine, []string{"debug", "step", id}, "at price.go:6 in shop.Total: func Total(prices []int, discount int) int {\nfrom price_test.go:6 in shop.TestTotal\nfrom 3 frames outside the folder\nlocal prices = []int len: 3, cap: 3, [450,1200,300]\nlocal discount int = 10\ncomplete: stopped at go/price.go:6 on step\n", 0},
		{mine, []string{"debug", "next", id, "--count", "2", "--eval", "discount"}, "at price.go:8 in shop.Total: for i, price := range prices {\nfrom price_test.go:6 in shop.TestTotal\nfrom 3 frames outside the folder\nlocal prices = []int len: 3, cap: 3, [450,1200,300]\nlocal discount int = 10\nlocal sum int = 0\neval discount int = 10\ncomplete: stopped at go/price.go:8 on step\n", 0},
		{mine, []string{"debug", "eval", id, "len(prices)", "prices[1] + discount", "nothing", "--frame", "0"}, "eval len(prices) int = 3\neval prices[1] + discount int = 1210\npartial: 2 values of " + id + "; not checked: nothing (not evaluated: Unable to evaluate expression: could not find symbol value for nothing)\n", 4},
		{mine, []string{"debug", "vars", id}, "local prices = []int len: 3, cap: 3, [450,1200,300]\nlocal discount int = 10\nlocal sum int = 0\ncomplete: 3 variables of " + id + "\n", 0},
		{mine, []string{"debug", "set", id, "discount", "20"}, "eval discount int = 20\ncomplete: 1 value of " + id + "\n", 0},
		{mine, []string{"debug", "set", id, "discount", "10"}, "eval discount int = 10\ncomplete: 1 value of " + id + "\n", 0},
		{mine, []string{"debug", "break", id, "price.go:15", "--when", "sum > 1000"}, "break price_test.go:6: bound\nbreak price.go:15 when sum > 1000: bound\ncomplete: 2 breakpoints in " + id + "\n", 0},
		{mine, []string{"debug", "break", id, "price.go:5"}, "break price_test.go:6: bound\nbreak price.go:15 when sum > 1000: bound\nunavailable: go/price.go:5 did not bind (could not find statement at " + filepath.Join(module, "price.go") + ":5, please use a line with a statement); nothing was set\n", 5},
		{mine, []string{"debug", "continue", id, "--to", "price.go:14", "--eval", "sum"}, "at price.go:14 in shop.Total: fmt.Println(\"total\", sum)\nfrom price_test.go:6 in shop.TestTotal\nfrom 3 frames outside the folder\nlocal prices = []int len: 3, cap: 3, [450,1200,300]\nlocal discount int = 10\nlocal sum int = 1800\neval sum int = 1800\ncomplete: stopped at go/price.go:14 on breakpoint\n", 0},
		// It ends early at a stop that is not its own: the breakpoint's.
		{mine, []string{"debug", "out", id}, "at price.go:15 in shop.Total: return sum\nfrom price_test.go:6 in shop.TestTotal\nfrom 3 frames outside the folder\nlocal prices = []int len: 3, cap: 3, [450,1200,300]\nlocal discount int = 10\nlocal sum int = 1800\nout total 1800\ncomplete: stopped at go/price.go:15 on breakpoint\n", 0},
		{mine, []string{"debug", "break", id, "price_test.go:6", "--remove"}, "break price.go:15 when sum > 1000: bound\ncomplete: 1 breakpoint in " + id + "\n", 0},
		// A program that runs to its end is not one that stopped.
		{mine, []string{"debug", "continue", id}, "out PASS\ncomplete: the program exited with 0 and stopped nowhere\n", 3},
		{mine, []string{"debug", "list"}, "complete: no kept programs\n", 0},
	} {
		stdout, stderr, code := as(tc.chat, tc.args...)
		if code != tc.code || stderr != "" || stdout != tc.want {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit %d and\n%s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}

	stdout, stderr, code = as(mine, "debug", "stack", id)
	if code != 1 || stdout != "" || !strings.HasPrefix(stderr, "Error: The kept program "+id+" has ended\n") || !strings.Contains(stderr, "its program exited with 0") {
		t.Errorf("nyte debug stack for a program that ended = exit %d, stdout %q, stderr %q; want exit 1 and why it ended", code, stdout, stderr)
	}

	// A program one chat keeps is not another's to stop.
	stdout, _, _ = as(mine, "debug", "test", "--run", "^TestTotal$", "--break", "price.go:12", "--keep")
	if kept = regexp.MustCompile(`kept as ([a-z0-9]{6})`).FindStringSubmatch(stdout); kept == nil {
		t.Fatalf("nyte debug test --keep printed\n%s", stdout)
	}
	if _, stderr, code := as(other, "debug", "stop", kept[1]); code != 1 || !strings.HasPrefix(stderr, "Error: Can't find a kept program with the ID "+kept[1]) {
		t.Errorf("another chat's nyte debug stop = exit %d, stderr %q; want exit 1", code, stderr)
	}
	stdout, stderr, code = as(mine, "debug", "stack", kept[1])
	if code != 0 || stderr != "" || !strings.HasPrefix(stdout, "0 price.go:12 in shop.Total\n1 price_test.go:6 in shop.TestTotal\n2 /") || !strings.HasSuffix(stdout, "\ncomplete: 5 frames of "+kept[1]+"\n") {
		t.Errorf("nyte debug stack = exit %d, stderr %q, stdout\n%s", code, stderr, stdout)
	}
	stdout, stderr, code = as(mine, "debug", "threads", kept[1])
	if code != 0 || stderr != "" || !regexp.MustCompile(`^\d+ stopped here at price\.go:12 in shop\.Total on breakpoint: .*\n(\d+ stopped .*\n)+complete: \d+ threads of `+kept[1]+`\n$`).MatchString(stdout) {
		t.Errorf("nyte debug threads = exit %d, stderr %q, stdout\n%s\nwant the goroutine at the stop first", code, stderr, stdout)
	}
	if stdout, stderr, code := as(mine, "debug", "stop", kept[1]); code != 0 || stderr != "" || stdout != "complete: ended "+kept[1]+", which was at go/price.go:12\n" {
		t.Errorf("nyte debug stop = exit %d, stderr %q, stdout %q", code, stderr, stdout)
	}
}

func TestDebugNeverStartsTheServer(t *testing.T) {
	t.Parallel()
	home := shortHome(t, "nd-")

	stdout, stderr, code := runIn(t, t.TempDir(), home, "debug", "list")
	if code != 2 || stdout != "" || !strings.Contains(stderr, "Can't reach the Nyte server: it isn't running") || !strings.Contains(stderr, "nyte server start") {
		t.Errorf("nyte debug list with no server = exit %d, stdout %q, stderr %q; want exit 2 and how to start it", code, stdout, stderr)
	}
	if _, err := os.Stat(filepath.Join(home, "server", "nyte.sock")); err == nil {
		t.Error("nyte debug list started a server")
	}
}

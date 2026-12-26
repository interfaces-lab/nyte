package cli_test

import (
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

// mended is a Go module with things for gopls to fix, format, put in order,
// implement and write, a function declared once for each of two systems, and
// an interface that types outside the module implement.
var mended = map[string]string{
	"go.mod": "module example.com/mended\n\ngo 1.24\n",
	"go.sum": "",
	"lint/lint.go": `package lint

import (
	"sort"
	"fmt"
)

func Conv(i int) string {
	return string(i)
}

func Hello() string { return fmt.Sprint("hello") }

func Odd(xs []int)   int {
	sort.Ints(xs)
	return xs[0]
}
`,
	"broken/broken.go": `package broken

import (
	"os"
)

func Hello() string {
	return fmt.Sprint("hello")
}
`,
	"shape.go": `package mended

type Shape interface {
	Area() float64
}

type Circle struct{ R float64 }

func area(c Circle) float64 { return c.R * c.R }

type Namer interface{ String() string }

type Tag struct{ name string }

func (t Tag) String() string { return t.name }

func Joined(a, b string) string { return a + Sep() + b }
`,
	"sep_darwin.go": "package mended\n\nfunc Sep() string { return \"/\" }\n",
	"sep_linux.go":  "package mended\n\nfunc Sep() string { return \"/\" }\n",
}

func TestGoplsFixesFormatsImplementsAndWritesFromASubdirectory(t *testing.T) {
	t.Parallel()
	for _, needed := range []string{"gopls", "go"} {
		if _, err := exec.LookPath(needed); err != nil {
			t.Skipf("this machine has no %s", needed)
		}
	}

	repo := gittest.New(t).Dir
	writeTree(t, repo, mended)
	// Nothing here needs the network, and none is reached for.
	home, lint := serve(t, "GOPROXY=off", "GOFLAGS=-mod=mod"), filepath.Join(repo, "lint")
	matched := func(args []string, want string, exit int) string {
		t.Helper()
		stdout, stderr, code := runIn(t, lint, home, args...)
		// A question about the whole module is partial on a system that
		// builds one of the twins and not the other: any is -1.
		if !regexp.MustCompile(want).MatchString(stdout) || stderr != "" || code != exit && (exit != -1 || code != 0 && code != 4) {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit %d and a match of\n%s", args, code, stderr, stdout, exit, want)
		}
		return stdout
	}

	// A symbol declared again for another system is marked, whichever of
	// the two this system builds.
	matched([]string{"code", "refs", "../shape.go:17:46"}, `^\.\./sep_(darwin|linux)\.go:3:6 (twin )?declaration: func Sep\(\) string \{ return "/" \}\n\.\./sep_(darwin|linux)\.go:3:6 (twin )?declaration: [^\n]+\n\.\./shape\.go:17:\d+ func Joined[^\n]+\n(complete|partial): 3 references in 3 files under \.\.`, -1)

	// What rests on a symbol in files that are not the folder's own, as the
	// types of the standard library that implement an interface, is counted,
	// and listed when asked for. What a symbol rests on is listed wherever
	// it is.
	matched([]string{"code", "impls", "../shape.go:Namer"}, `^\.\./shape\.go:13:6 struct Tag\n(complete|partial): 1 implementation under \.\.; \d+ more outside it, which --outside lists`, -1)
	matched([]string{"code", "impls", "../shape.go:Namer", "--outside"}, `(?s)^\.\./shape\.go:13:6 struct Tag\n/.*\n(complete|partial): \d+ implementations in \d+ files, \d+ of them outside \.\.`, -1)
	matched([]string{"code", "types", "../shape.go:Namer"}, `(?s)^/.* supertype interface [^\n]+\n\.\./shape\.go:13:6 subtype struct Tag\n(complete|partial): \d+ supertypes?, 1 subtype under \.\.; \d+ of the supertypes outside it; \d+ more subtypes outside it, which --outside lists`, -1)
	matched([]string{"code", "calls", "../shape.go:Tag.String", "--callees"}, `^complete: no callees\n$`, 0)

	// A finding gopls gives no code of its own is named by the analyzer
	// that found it, alone.
	matched([]string{"code", "check", "lint.go", "--severity", "hint"}, `(?m)^lint\.go:9:9 hint stringintconv: conversion from int to string`, 0)

	// Two fixes for one finding are listed, and a title takes one.
	listed := matched([]string{"code", "fix", "lint.go:9:9"}, `^quickfix: [^\n]+\nquickfix: [^\n]+\nunavailable: gopls offers 2 actions that match at lint/lint\.go:9:9 for stringintconv; --title <TITLE> takes one of the rows above; nothing changed\n$`, 5)
	title, _, _ := strings.Cut(strings.TrimPrefix(listed, "quickfix: "), "\n")
	matched([]string{"code", "fix", "lint.go:9:9", "--title", title}, `^lint\.go: \d edits?\ncomplete: \d edits? in 1 file made\n$`, 0)
	// One fix is taken, and what has none says so in the language server's words.
	matched([]string{"code", "fix", "../broken/broken.go:8:9", "--plan"}, `(?s)^diff --git a/broken/broken\.go b/broken/broken\.go\n.*\n\+\t"fmt"\n.*\ncomplete: \d edits? in 1 file planned as [0-9a-f]{16}; nothing changed; git -C \.\. apply takes the diff\n$`, 0)
	matched([]string{"code", "fix", "lint.go:1:1"}, `^unavailable: gopls finds nothing at lint/lint\.go:1:1; nyte code check lists what it finds; nothing changed\n$`, 5)
	matched([]string{"code", "fix", ".."}, `^(.+: \d+ edits?\n)*complete: (nothing to change in \d+ files|\d+ edits? in \d+ files? made(, \d+ files? left as they are)?)\n$`, 0)

	// The imports a file needs are added and the ones it does not are
	// dropped. Formatting sorts them and nothing more.
	matched([]string{"code", "imports", "../broken"}, `^\.\./broken/broken\.go: \d edits?\ncomplete: \d edits? in 1 file made\n$`, 0)
	matched([]string{"code", "format", ".."}, `^lint\.go: \d edits?\ncomplete: \d edits? in 1 file made, \d files left as they are\n$`, 0)
	matched([]string{"code", "format", ".."}, `^complete: nothing to change in \d files\n$`, 0)
	after := read(t, repo, mended)
	if !strings.Contains(after["broken/broken.go"], `"fmt"`) || strings.Contains(after["broken/broken.go"], `"os"`) || !strings.Contains(after["lint/lint.go"], "import (\n\t\"fmt\"\n\t\"sort\"\n)\n") || !strings.Contains(after["lint/lint.go"], "func Odd(xs []int) int {") {
		t.Errorf("after imports and format the files are %q, want fmt imported and os not in broken/broken.go, and lint/lint.go formatted", after)
	}

	// gopls asks which interface, and takes a short name only one has.
	matched([]string{"code", "implement", "../shape.go:Circle"}, `^unavailable: gopls needs --interface <INTERFACE>[^\n]*; nothing changed\n$`, 5)
	matched([]string{"code", "implement", "../shape.go:Circle", "--interface", "Reader"}, `^unavailable: gopls refuses --interface: Reader names \d+ things[^\n]*, one of: [^\n]*\bio\.Reader\b[^\n]*; nothing changed\n$`, 5)
	matched([]string{"code", "implement", "../shape.go:Circle", "--interface", "Shape"}, `^\.\./shape\.go: \d edits?\ncomplete: \d edits? in 1 file made\n$`, 0)

	matched([]string{"code", "generate", "test", "../shape.go:area"}, `^\.\./shape_test\.go: created\ncomplete: 1 edit in 1 file made; gopls writes the test whether or not one of its name is there[^\n]*\n$`, 0)
	matched([]string{"code", "generate", "docs", "../shape.go:area"}, `^unavailable: gopls generates [^\n]+, and not docs; nothing changed\n$`, 5)

	// The manifest needs nothing, which gopls answers with no edit.
	matched([]string{"code", "tidy"}, `^complete: nothing to change\n$`, 0)
	written := read(t, repo, map[string]string{"shape.go": "", "shape_test.go": ""})
	if !strings.Contains(written["shape.go"], ") Area() float64 {\n\tpanic(") || !strings.Contains(written["shape_test.go"], "func Test_area(t *testing.T) {") {
		t.Errorf("after implement and generate the files are %q, want Circle with Area, and a test of area", written)
	}
}

func TestFixAndTheCommandsForFilesCheckTheirArgumentsAndSayWhatALanguageServerLacks(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, hosts)
	lsptest.Install(t, repo, "typescript-language-server")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	// A language server that lacks an operation is not asked: for one
	// symbol or place the answer is unavailable, and for files it names
	// the ones left out. No language server reads a manifest here.
	for _, tc := range []struct {
		args []string
		want string
		code int
	}{
		{[]string{"code", "fix", "main.ts:2:5"}, `^unavailable: typescript [^\n]+; nothing changed\n$`, 5},
		{[]string{"code", "implement", "../lib/host.ts:Box"}, `^unavailable: typescript [^\n]+; nothing changed\n$`, 5},
		{[]string{"code", "generate", "test", "../lib/host.ts:host"}, `^unavailable: typescript [^\n]+; nothing changed\n$`, 5},
		{[]string{"code", "format"}, `^unavailable: typescript [^\n]+; nothing changed\n$`, 5},
		{[]string{"code", "fix", "main.ts"}, `^partial: nothing to change; not checked: app/main\.ts \(typescript [^\n]+\)\n$`, 4},
		{[]string{"code", "imports", "main.ts", "../lib"}, `^partial: nothing to change; not checked: app/main\.ts and 1 more \(typescript [^\n]+\)\n$`, 4},
		{[]string{"code", "upgrade", "a/module", "v1.2.3"}, `^unavailable: [^\n]+; nothing changed\n$`, 5},
		{[]string{"code", "tidy", "main.ts"}, `^unavailable: [^\n]+; nothing changed\n$`, 5},
		{[]string{"code", "deps", "--upgrades"}, `^unavailable: [^\n]+\n$`, 5},
	} {
		if stdout, stderr, code := runIn(t, app, home, tc.args...); !regexp.MustCompile(tc.want).MatchString(stdout) || stderr != "" || code != tc.code {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout %q; want exit %d and a match of %s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}

	for _, tc := range []struct {
		args []string
		told string
	}{
		{[]string{"code", "fix", "main.ts:2"}, "main.ts:2 has a line and no column; a place is <PATH>:<LINE>:<COLUMN>"},
		{[]string{"code", "fix", "main.ts", "--title", "Add it"}, "--code, --kind and --title choose a fix for one finding; give its place"},
		{[]string{"code", "fix", "main.ts", "other.ts"}, "nyte code fix takes at most one place or path"},
		{[]string{"code", "fix", ""}, "nyte code fix takes at most one place or path, which isn't empty"},
		{[]string{"code", "format", "/etc/hosts"}, "/etc/hosts is outside the folder"},
		{[]string{"code", "format", ""}, "nyte code format takes paths, and one of those given is empty"},
		{[]string{"code", "imports", "main.ts", ""}, "nyte code imports takes paths, and one of those given is empty"},
		{[]string{"code", "tidy", ""}, "nyte code tidy takes at most one path, which isn't empty"},
		{[]string{"code", "generate", "test"}, "nyte code generate takes what to generate, such as test or fill, and a symbol"},
		{[]string{"code", "deps", "--upgrades", "--vulnerabilities"}, "--upgrades and --vulnerabilities each list one kind alone"},
		{[]string{"code", "deps", "a", "b"}, "nyte code deps takes at most one path"},
		{[]string{"code", "upgrade", "a/module"}, "nyte code upgrade takes a module and a version"},
		{[]string{"code", "tidy", "a", "b"}, "nyte code tidy takes at most one path"},
		{[]string{"code", "calls", "host", "--callees", "--outside"}, "--callees lists every callee, wherever it is declared; leave --outside out"},
	} {
		stdout, stderr, code := runIn(t, app, home, tc.args...)
		if code != 2 || stdout != "" || !strings.Contains(stderr, tc.told) {
			t.Errorf("nyte %v = exit %d, stdout %q, stderr\n%s\nwant exit 2 and %q", tc.args, code, stdout, stderr, tc.told)
		}
	}
}

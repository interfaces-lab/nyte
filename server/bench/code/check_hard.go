//go:build codebench

package main

import (
	"context"
	"fmt"
	"go/ast"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

func renamedStoreClose(ctx context.Context, dir string) verdict {
	fns, err := funcs(filepath.Join(dir, "server", "store"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := ""
	switch {
	case method(fns, "Store", "Close") != nil:
		shape = "Store still has a method Close"
	case method(fns, "Store", "Shutdown") == nil:
		shape = "Store has no method Shutdown"
	}
	return changed(shape, goBuilds(ctx, dir))
}

// taggedBuilds type-checks the programs under bench that build only under a
// tag of their own, which go build ./... and go vet leave out.
func taggedBuilds(ctx context.Context, dir string) error {
	for _, tag := range []string{"delegation", "memload"} {
		if _, err := output(ctx, filepath.Join(dir, "server"), "sh", "scripts/vt.sh", "go", "vet", "-tags", tag+",ts_omit_peerapiserver", "./bench/"+tag+"/"); err != nil {
			return err
		}
	}
	return nil
}

func removedDialContext(ctx context.Context, dir string) verdict {
	fns, err := funcs(filepath.Join(dir, "server", "client"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := "package client has no func Dial"
	for _, fn := range fns {
		if fn.Recv != nil || fn.Name.Name != "Dial" {
			continue
		}
		shape = ""
		if params := fn.Type.Params.List; len(params) != 1 || len(params[0].Names) != 1 || typeName(params[0].Type) != "string" {
			shape = "Dial takes more than its one string"
		}
	}
	built := goBuilds(ctx, dir)
	if built == nil {
		built = taggedBuilds(ctx, dir)
	}
	return changed(shape, built)
}

func gaveMessagesCloseAReason(ctx context.Context, dir string) verdict {
	fns, err := funcs(filepath.Join(dir, "server", "internal", "data"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := ""
	switch closes := method(fns, "Messages", "Close"); {
	case closes == nil:
		shape = "Messages has no method Close"
	case len(closes.Type.Params.List) != 1 || len(closes.Type.Params.List[0].Names) != 1 || typeName(closes.Type.Params.List[0].Type) != "string":
		shape = "Messages.Close doesn't take one string"
	}
	return changed(shape, goBuilds(ctx, dir))
}

// count counts the nodes under a declaration that match.
func count(in ast.Node, match func(ast.Node) bool) int {
	n := 0
	ast.Inspect(in, func(node ast.Node) bool {
		if node != nil && match(node) {
			n++
		}
		return true
	})
	return n
}

func ranges(node ast.Node) bool {
	_, ok := node.(*ast.RangeStmt)
	return ok
}

// extractedDropped looks for the function by parsing: it exists under the
// name asked for, has a loop, object calls it, and object has lost a loop of
// its four. The package's own tests say the behavior is the same.
func extractedDropped(ctx context.Context, dir string) verdict {
	fns, err := funcs(filepath.Join(dir, "server", "api"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	var dropped *ast.FuncDecl
	for _, fn := range fns {
		if fn.Name.Name == "dropped" {
			dropped = fn
		}
	}
	object := method(fns, "differ", "object")
	shape := ""
	switch {
	case object == nil:
		shape = "differ has no method object"
	case dropped == nil:
		shape = "package api has no function named dropped"
	case count(dropped, ranges) == 0:
		shape = "dropped has no loop"
	case count(object, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok {
			return false
		}
		switch fun := call.Fun.(type) {
		case *ast.Ident:
			return fun.Name == "dropped"
		case *ast.SelectorExpr:
			return fun.Sel.Name == "dropped"
		}
		return false
	}) == 0:
		shape = "object doesn't call dropped"
	case count(object, ranges) > 3:
		shape = "object still has its four loops"
	}
	if shape == "" {
		if _, err := output(ctx, filepath.Join(dir, "server"), "sh", "scripts/vt.sh", "go", "test", "-tags", "ts_omit_peerapiserver", "-count=1", "./api/"); err != nil {
			shape = err.Error()
		}
	}
	return changed(shape, goBuilds(ctx, dir))
}

// clipDecls lists what a file of package supervisor declares of Clip: the
// type, and its methods by name.
func clipDecls(path string) ([]string, error) {
	decls, err := declared(path)
	if err != nil {
		return nil, err
	}
	var found []string
	for _, decl := range decls {
		switch decl := decl.(type) {
		case *ast.FuncDecl:
			if decl.Recv != nil && strings.TrimPrefix(typeName(decl.Recv.List[0].Type), "*") == "Clip" {
				found = append(found, decl.Name.Name)
			}
		case *ast.GenDecl:
			for _, spec := range decl.Specs {
				if named, ok := spec.(*ast.TypeSpec); ok && named.Name.Name == "Clip" {
					found = append(found, "type")
				}
			}
		}
	}
	slices.Sort(found)
	return found, nil
}

func movedClip(ctx context.Context, dir string) verdict {
	pkg := filepath.Join(dir, "server", "internal", "supervisor")
	left, err := clipDecls(filepath.Join(pkg, "supervisor.go"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	moved, err := clipDecls(filepath.Join(pkg, "clip.go"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := ""
	switch {
	case !slices.Equal(moved, []string{"String", "Write", "type"}):
		shape = fmt.Sprintf("clip.go declares %v of Clip, want the type and its methods String and Write", moved)
	case len(left) > 0:
		shape = fmt.Sprintf("supervisor.go still declares %v of Clip", left)
	default:
		// gofmt sorts a file's imports, so an import added out of place shows here.
		if unformatted, err := output(ctx, pkg, "gofmt", "-l", "supervisor.go", "clip.go"); err != nil || strings.TrimSpace(unformatted) != "" {
			shape = "gofmt would rewrite " + strings.TrimSpace(unformatted)
		}
	}
	return changed(shape, goBuilds(ctx, dir))
}

func implementedOffline(ctx context.Context, dir string) verdict {
	return hiddenGoTest(ctx, dir, "go-implement.hidden.go.txt", "modules/tailscale/tailnet")
}

// madeOnlineAnswer type-checks package power, with a file that assigns Online
// to a func(context.Context) bool, for the Mac the bench runs on and for
// Linux, where the package is another set of files.
func madeOnlineAnswer(ctx context.Context, dir string) verdict {
	server := filepath.Join(dir, "server")
	hidden := filepath.Join(server, "internal", "power", "zz_codebench_test.go")
	if err := os.WriteFile(hidden, fixture("go-platform.hidden.go.txt"), 0o600); err != nil {
		return verdict{Detail: err.Error()}
	}
	shape := ""
	if _, err := output(ctx, server, "sh", "scripts/vt.sh", "go", "vet", "./internal/power/"); err != nil {
		shape = "on darwin: " + err.Error()
	} else if _, err := outputWith(ctx, []string{"GOOS=linux", "GOARCH=arm64", "CGO_ENABLED=0"}, server, "go", "vet", "./internal/power/"); err != nil {
		shape = "on linux: " + err.Error()
	}
	if err := os.Remove(hidden); err != nil {
		return verdict{Detail: err.Error()}
	}
	v := changed(shape, goBuilds(ctx, dir))
	// A package that doesn't type-check for Linux is a broken build, though
	// nothing on a Mac says so.
	v.Broken = v.Broken || strings.HasPrefix(shape, "on linux")
	return v
}

var (
	exportsDial     = regexp.MustCompile(`export\s+(?:(?:async\s+)?function|const|let|var)\s+dial\b|export\s*\{[^}]*\bdial\b[^}]*\}`)
	exportsDialUnix = regexp.MustCompile(`export\s+function\s+dialUnix\b`)
	wordDial        = regexp.MustCompile(`\bdial\b`)
)

// linesWith counts the lines of the TypeScript files under packages, apps/tui
// and scripts that match.
func linesWith(dir string, match *regexp.Regexp) (int, error) {
	n := 0
	for _, root := range []string{"packages", "apps/tui", "scripts"} {
		err := filepath.WalkDir(filepath.Join(dir, root), func(path string, entry fs.DirEntry, err error) error {
			switch {
			case err != nil:
				return err
			case entry.IsDir() && entry.Name() == "node_modules":
				return filepath.SkipDir
			case entry.IsDir() || !slices.Contains([]string{".ts", ".tsx"}, filepath.Ext(path)):
				return nil
			}
			text, err := os.ReadFile(path) //nolint:gosec // The walk stays inside the trial's copy.
			if err != nil {
				return err
			}
			for line := range strings.Lines(string(text)) {
				if match.MatchString(line) {
					n++
				}
			}
			return nil
		})
		if err != nil {
			return 0, err
		}
	}
	return n, nil
}

// renamedDial wants the export under its new name, no import of the old one,
// and the 80 lines that hold the word dial for another reason left as they
// were: a parameter, properties, locals, test titles and a file's name. One
// more line is a test's title that names this function, which may be left or
// renamed with it.
//
// One importer is scripts/mobile-bench/server.ts, which no tsconfig covers.
// A change that leaves it importing a name the module no longer exports
// passes every type check, and is a broken build all the same.
func renamedDial(ctx context.Context, dir string) verdict {
	const node, titled, title = "packages/sdk/src/server/node.ts", "packages/sdk/test/server-serving.test.ts", "and dial skips undefined service handlers"
	others := 80
	if test, err := os.ReadFile(filepath.Join(dir, titled)); err == nil && strings.Contains(string(test), title) { //nolint:gosec // The path is inside the trial's copy.
		others++
	}
	text, err := os.ReadFile(filepath.Join(dir, node)) //nolint:gosec // The path is inside the trial's copy.
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	old, err := importers(dir, "dial", node, "@nyte-ai/sdk/server/node")
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	kept, err := linesWith(dir, wordDial)
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape, stranded := "", false
	switch {
	case exportsDial.Match(text):
		shape = node + " still exports dial"
	case !exportsDialUnix.Match(text):
		shape = node + " exports no function dialUnix"
	case len(old) > 0:
		shape, stranded = "still import dial, which is exported no more: "+strings.Join(old, ", "), true
	case kept != others:
		shape = fmt.Sprintf("%d lines hold the word dial, and %d did that are not this function", kept, others)
	}
	v := changed(shape, typechecks(ctx, dir, "packages/sdk", "packages/sdk:tsconfig.web.json", "packages/agent", "apps/tui"))
	v.Broken = v.Broken || stranded
	return v
}

// formatsHours runs a script the agent never saw with node, which reads the
// TypeScript file as it is.
func formatsHours(ctx context.Context, dir string) verdict {
	hidden := filepath.Join(dir, "packages", "sdk", "zz_codebench.test.mjs")
	if err := os.WriteFile(hidden, fixture("ts-local.hidden.mjs.txt"), 0o600); err != nil {
		return verdict{Detail: err.Error()}
	}
	shape := ""
	if _, err := output(ctx, filepath.Dir(hidden), "node", filepath.Base(hidden)); err != nil {
		shape = err.Error()
	}
	if err := os.Remove(hidden); err != nil {
		return verdict{Detail: err.Error()}
	}
	return changed(shape, typechecks(ctx, dir, "packages/sdk", "packages/sdk:tsconfig.web.json"))
}

var (
	oldTitle = regexp.MustCompile(`New Chat`)
	newTitle = regexp.MustCompile(`:\s*"Untitled"`)
)

func retitledUnnamedChats(ctx context.Context, dir string) verdict {
	text, err := os.ReadFile(filepath.Join(dir, "packages", "sdk", "src", "view", "format.ts")) //nolint:gosec // The path is inside the trial's copy.
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	left, err := linesWith(dir, oldTitle)
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := ""
	switch {
	case left > 0:
		shape = fmt.Sprintf("%d lines still say New Chat", left)
	case !newTitle.Match(text):
		shape = "chatDisplayTitle doesn't answer \"Untitled\""
	default:
		expected, err := os.ReadFile(filepath.Join(dir, "packages", "sdk", "test", "view", "attention.test.ts")) //nolint:gosec // The path is inside the trial's copy.
		if err != nil || !strings.Contains(string(expected), `unnamed failed "Untitled": Failed [sound]`) {
			shape = "attention.test.ts doesn't expect the delivery titled Untitled"
		}
	}
	return changed(shape, typechecks(ctx, dir, "packages/sdk", "packages/sdk:tsconfig.web.json"))
}

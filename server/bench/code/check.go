//go:build codebench

package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// A verdict is what a task's check found. No model takes part in it.
type verdict struct {
	OK bool `json:"ok"`
	// Detail says why a change was judged wrong: the shape the check looked
	// for, or the end of what the build printed.
	Detail string `json:"detail,omitzero"`
	// Broken says a change left the build or the type check failing.
	Broken bool `json:"broken,omitzero"`
	// Said, Want and Found count the places of a question's answer, of its
	// truth, and of both. Missed and Extra name the difference.
	Said   int      `json:"said,omitzero"`
	Want   int      `json:"want,omitzero"`
	Found  int      `json:"found,omitzero"`
	Missed []string `json:"missed,omitzero"`
	Extra  []string `json:"extra,omitzero"`
}

var place = regexp.MustCompile(`([\w@.+/-]+\.\w+):(\d+)`)

// scoreAnswer reads every path:line in a question's answer and compares the
// set with the truth. Only the same set passes. dir is the trial's copy, which
// an answer may have written its paths under.
func scoreAnswer(answer, dir string, truth []string) verdict {
	said := map[string]bool{}
	for _, found := range place.FindAllStringSubmatch(strings.ReplaceAll(answer, dir+"/", ""), -1) {
		said[strings.TrimPrefix(found[1], "./")+":"+found[2]] = true
	}
	v := verdict{Said: len(said), Want: len(truth)}
	for _, want := range truth {
		if said[want] {
			v.Found++
			delete(said, want)
		} else {
			v.Missed = append(v.Missed, want)
		}
	}
	for extra := range said {
		v.Extra = append(v.Extra, extra)
	}
	slices.Sort(v.Extra)
	v.OK = len(v.Missed) == 0 && len(v.Extra) == 0
	return v
}

// output runs a command in dir and returns what it printed, cut to its end.
func output(ctx context.Context, dir, name string, args ...string) (string, error) {
	return outputWith(ctx, nil, dir, name, args...)
}

// outputWith is output with variables added to the bench's environment.
func outputWith(ctx context.Context, env []string, dir, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...) //nolint:gosec // The bench runs git, go, node and tsc with arguments it wrote.
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), env...)
	printed, err := cmd.CombinedOutput()
	if len(printed) > 2000 {
		printed = append([]byte("...\n"), printed[len(printed)-2000:]...)
	}
	if err != nil {
		return string(printed), fmt.Errorf("%s %s: %w\n%s", name, strings.Join(args, " "), err, printed)
	}
	return string(printed), nil
}

// changed is the verdict on a change: shape is what its files lack, and built
// what the build said.
func changed(shape string, built error) verdict {
	v := verdict{Broken: built != nil, Detail: shape}
	if shape == "" && built != nil {
		v.Detail = built.Error()
	}
	v.OK = shape == "" && built == nil
	return v
}

func goBuilds(ctx context.Context, dir string) error {
	server := filepath.Join(dir, "server")
	if _, err := output(ctx, server, "sh", "scripts/vt.sh", "go", "build", "./..."); err != nil {
		return err
	}
	_, err := output(ctx, server, "sh", "scripts/vt.sh", "go", "vet", "-tags", "ts_omit_peerapiserver", "./...")
	return err
}

// funcs parses the Go files of a package that aren't tests, for the shape
// of its declarations.
func funcs(pkg string) ([]*ast.FuncDecl, error) {
	files, err := filepath.Glob(filepath.Join(pkg, "*.go"))
	if err != nil {
		return nil, err
	}
	var found []*ast.FuncDecl
	for _, path := range files {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		decls, err := declared(path)
		if err != nil {
			return nil, err
		}
		for _, decl := range decls {
			if fn, ok := decl.(*ast.FuncDecl); ok {
				found = append(found, fn)
			}
		}
	}
	return found, nil
}

// declared parses one Go file and returns its declarations. A file that
// isn't there declares nothing.
func declared(path string) ([]ast.Decl, error) {
	file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.SkipObjectResolution)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return file.Decls, nil
}

// method finds the method of a receiver type among a package's functions.
func method(fns []*ast.FuncDecl, receiver, name string) *ast.FuncDecl {
	for _, fn := range fns {
		if fn.Recv != nil && fn.Name.Name == name && strings.TrimPrefix(typeName(fn.Recv.List[0].Type), "*") == receiver {
			return fn
		}
	}
	return nil
}

func renamedStoreRead(ctx context.Context, dir string) verdict {
	declared, err := funcs(filepath.Join(dir, "server", "store"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	methods := map[string]bool{}
	for _, fn := range declared {
		if fn.Recv != nil && strings.TrimPrefix(typeName(fn.Recv.List[0].Type), "*") == "Store" {
			methods[fn.Name.Name] = true
		}
	}
	shape := ""
	switch {
	case methods["Read"]:
		shape = "Store still has a method Read"
	case !methods["View"]:
		shape = "Store has no method View"
	}
	return changed(shape, goBuilds(ctx, dir))
}

func removedLedgerGrace(ctx context.Context, dir string) verdict {
	declared, err := funcs(filepath.Join(dir, "server", "internal", "tree"))
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := "package tree has no func OpenLedger"
	for _, fn := range declared {
		if fn.Recv != nil || fn.Name.Name != "OpenLedger" {
			continue
		}
		shape = ""
		if params := fn.Type.Params.List; len(params) != 1 || len(params[0].Names) != 1 || typeName(params[0].Type) != "string" {
			shape = "OpenLedger takes more than its one string"
		}
	}
	return changed(shape, goBuilds(ctx, dir))
}

// typeName writes a receiver's or a parameter's type as *Name or Name.
func typeName(expr ast.Expr) string {
	var printed strings.Builder
	ast.Inspect(expr, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.StarExpr:
			printed.WriteString("*")
		case *ast.Ident:
			printed.WriteString(n.Name)
		}
		return true
	})
	return printed.String()
}

func scalarDropsComments(ctx context.Context, dir string) verdict {
	return hiddenGoTest(ctx, dir, "go-local.hidden.go.txt", "modules/resources")
}

// hiddenGoTest judges a change by a test the agent never saw: the fixture is
// written into the package, its TestCodebench tests are run, and it is
// removed again before the build is judged.
func hiddenGoTest(ctx context.Context, dir, hidden, pkg string) verdict {
	file := filepath.Join(dir, "server", pkg, "zz_codebench_test.go")
	if err := os.WriteFile(file, fixture(hidden), 0o600); err != nil {
		return verdict{Detail: err.Error()}
	}
	shape := ""
	if _, err := output(ctx, filepath.Join(dir, "server"), "sh", "scripts/vt.sh", "go", "test", "-tags", "ts_omit_peerapiserver", "-count=1", "-run", "^TestCodebench", "./"+pkg+"/"); err != nil {
		shape = err.Error()
	}
	if err := os.Remove(file); err != nil {
		return verdict{Detail: err.Error()}
	}
	return changed(shape, goBuilds(ctx, dir))
}

// typechecks runs tsc in each project of the copy, as its typecheck script does.
func typechecks(ctx context.Context, dir string, projects ...string) error {
	tsc := filepath.Join(dir, "node_modules", ".bin", "tsc")
	for _, project := range projects {
		folder, config, _ := strings.Cut(project, ":")
		args := []string{"--noEmit"}
		if config != "" {
			args = append(args, "-p", config)
		}
		if _, err := output(ctx, filepath.Join(dir, folder), tsc, args...); err != nil {
			return err
		}
	}
	return nil
}

var imported = regexp.MustCompile(`(?s)(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']`)

// importers lists the TypeScript files under packages, apps/tui and scripts
// that import or re-export name from the module at target, a path from the
// copy's root, or from the package specifier that stands for it.
func importers(dir, name, target, specifier string) ([]string, error) {
	var found []string
	for _, root := range []string{"packages", "apps/tui", "scripts"} {
		err := filepath.WalkDir(filepath.Join(dir, root), func(path string, entry fs.DirEntry, err error) error {
			switch {
			case err != nil:
				return err
			case entry.IsDir() && entry.Name() == "node_modules":
				return filepath.SkipDir
			case entry.IsDir() || !slices.Contains([]string{".ts", ".tsx", ".mts", ".mjs"}, filepath.Ext(path)):
				return nil
			}
			text, err := os.ReadFile(path) //nolint:gosec // The walk stays inside the trial's copy.
			if err != nil {
				return err
			}
			for _, clause := range imported.FindAllSubmatch(text, -1) {
				from := string(clause[2])
				if from != specifier && filepath.Join(filepath.Dir(path), from) != filepath.Join(dir, target) {
					continue
				}
				for binding := range bytes.SplitSeq(clause[1], []byte(",")) {
					original, _, _ := strings.Cut(strings.TrimPrefix(strings.TrimSpace(string(binding)), "type "), " as ")
					if strings.TrimSpace(original) == name {
						found = append(found, strings.TrimPrefix(path, dir+"/"))
					}
				}
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return found, nil
}

var (
	exportsFirst      = regexp.MustCompile(`export\s+(?:(?:async\s+)?function|const|let|var)\s+first\b|export\s*\{[^}]*\bfirst\b[^}]*\}`)
	exportsFirstEvent = regexp.MustCompile(`export\s+async\s+function\s+firstEvent\b`)
	exportsToolInput  = regexp.MustCompile(`export\s+function\s+toolInput\b`)
	namesToolInput    = regexp.MustCompile(`\btoolInput\b`)
)

func renamedFirst(ctx context.Context, dir string) verdict {
	const client = "packages/sdk/src/server/client.ts"
	text, err := os.ReadFile(filepath.Join(dir, client)) //nolint:gosec // The path is inside the trial's copy.
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	old, err := importers(dir, "first", client, "@nyte-ai/sdk/server")
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	shape := ""
	switch {
	case exportsFirst.Match(text):
		shape = client + " still exports first"
	case !exportsFirstEvent.Match(text):
		shape = client + " exports no async function firstEvent"
	case len(old) > 0:
		shape = "still import first: " + strings.Join(old, ", ")
	}
	return changed(shape, typechecks(ctx, dir, "packages/sdk", "packages/sdk:tsconfig.web.json", "packages/agent", "apps/tui"))
}

func movedToolInput(ctx context.Context, dir string) verdict {
	const from, to = "packages/agent/src/read.ts", "packages/agent/src/extensions/input.ts"
	left, err := os.ReadFile(filepath.Join(dir, from)) //nolint:gosec // The path is inside the trial's copy.
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	old, err := importers(dir, "toolInput", from, "")
	if err != nil {
		return verdict{Broken: true, Detail: err.Error()}
	}
	moved, _ := os.ReadFile(filepath.Join(dir, to)) //nolint:gosec // The path is inside the trial's copy.
	shape := ""
	switch {
	case !exportsToolInput.Match(moved):
		shape = to + " exports no function toolInput"
	case namesToolInput.Match(left):
		shape = from + " still names toolInput"
	case len(old) > 0:
		shape = "still import toolInput from read.ts: " + strings.Join(old, ", ")
	}
	return changed(shape, typechecks(ctx, dir, "packages/agent"))
}

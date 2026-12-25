//go:build codebench

package main

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// proofRuns is how often a proof runs the tests of a tree. A test counts when
// every run agrees on it.
const proofRuns = 3

// inFolder says whether a test go names by its package's import path is the one
// named by its package's folder: an import path ends in the folder, or, for a
// module inside a repository, the folder in the import path.
func inFolder(test, byFolder string) bool {
	pkg, name := cutTest(test)
	folder, named := cutTest(byFolder)
	return name == named && (pkg == folder || strings.HasSuffix(pkg, "/"+folder) || strings.HasSuffix(folder, "/"+pkg))
}

func cutTest(test string) (pkg, name string) {
	at := strings.LastIndex(test, ".")
	return test[:at], test[at+1:]
}

// turned counts the tests a graded tree turned to passing and lists those it
// had to keep and broke.
func (p proof) turned(g graded) (must, turned int, broke []string) {
	for _, test := range p.Must {
		if g.passing[test] {
			turned++
		}
	}
	for _, test := range p.Keep {
		if !g.passing[test] {
			broke = append(broke, test)
		}
	}
	return len(p.Must), turned, broke
}

// lists divides the tests by what the runs saw: own is the base with its own
// tests, before the base with the hidden ones and after the official change
// with them. rewrote are the tests the pull request adds or changes.
//
// A test must turn when it passes after in every run, never passes before, and
// is new, rewritten, or already failing on the base. Where the hidden tests
// don't even build on the base, that leaves a package's untouched tests to
// those that must stay passing, which is what they are.
func lists(own map[string]bool, before, after []map[string]bool, rewrote []string) (must, keep, unstable []string) {
	all := map[string]bool{}
	for _, run := range after {
		maps.Copy(all, run)
	}
	for _, test := range slices.Sorted(maps.Keys(all)) {
		always, ever := true, false
		for _, run := range after {
			always = always && run[test]
		}
		never := true
		for _, run := range before {
			never = never && !run[test]
			ever = ever || run[test]
		}
		theirs := slices.ContainsFunc(rewrote, func(name string) bool { return inFolder(test, name) })
		switch {
		case !always, ever && !allPass(before, test):
			unstable = append(unstable, test)
		case never && (theirs || !own[test]):
			must = append(must, test)
		case own[test] || ever:
			keep = append(keep, test)
		}
	}
	return must, keep, unstable
}

func allPass(runs []map[string]bool, test string) bool {
	return !slices.ContainsFunc(runs, func(run map[string]bool) bool { return !run[test] })
}

// proveMerged finds a task's tests and shows without a model that they tell the
// official change from the untouched base, three times each.
func (b bench) proveMerged(ctx context.Context, in instance) (proof, error) {
	p := proof{ID: in.id, When: time.Now().UTC().Format(time.RFC3339)}
	began := time.Now()
	if err := errors.Join(b.clear(), removeAll(b.cacheDir())); err != nil {
		return p, err
	}
	defer func() { _ = errors.Join(b.clear(), removeAll(b.cacheDir())) }()
	version, err := output(ctx, b.scratch, "go", "env", "GOVERSION")
	if err != nil {
		return p, err
	}
	p.Go = strings.TrimSpace(version)
	base, err := b.sweCopy(ctx, in)
	if err != nil {
		return p, err
	}
	bytes, files := size(b.copyDir())
	p.CopyMB, p.Files = float64(bytes)/1e6, files

	if p.BaseBuild, p.BaseVet, err = b.failing(ctx, in); err != nil {
		return p, err
	}
	own, _, err := b.runTests(ctx, in)
	if err != nil {
		return p, err
	}
	thrice := func() (runs []map[string]bool, last graded, err error) {
		for range proofRuns {
			began := time.Now()
			if last, err = b.grade(ctx, in, base, false); err != nil {
				return nil, last, err
			}
			p.GradeSecs = max(p.GradeSecs, time.Since(began).Seconds())
			if !last.Applied {
				return nil, last, errors.New(last.Detail)
			}
			runs = append(runs, last.passing)
		}
		return runs, last, nil
	}
	before, untouched, err := thrice()
	if err != nil {
		return p, err
	}
	p.Untouched = untouched
	if p.Lacks, err = b.lacks(ctx, in, base); err != nil {
		return p, err
	}
	if err := applyPatch(ctx, b.copyDir(), []byte(in.Patch)); err != nil {
		return p, err
	}
	build, vet, err := b.failing(ctx, in)
	if err != nil {
		return p, err
	}
	p.PatchBuild, p.PatchVet = beyond(build, p.BaseBuild), beyond(vet, p.BaseVet)
	after, official, err := thrice()
	if err != nil {
		return p, err
	}
	p.Official = official
	p.Must, p.Keep, p.Unstable = lists(own.passing, before, after, in.rewrote)
	if p.Seen, p.SeenOf, err = b.seen(ctx, in, base, p.Must); err != nil {
		return p, err
	}
	if p.Lint, err = b.lint(ctx, in, base); err != nil {
		return p, err
	}

	verdict := func(run map[string]bool) bool {
		must, turned, broke := p.turned(graded0(run))
		return must > 0 && turned == must && len(broke) == 0
	}
	switch {
	case len(p.Must) == 0:
		p.Problem = "no test fails on the base and passes with the official change: " + official.Detail
	case !allRuns(after, verdict):
		p.Problem = "the official change doesn't pass in every run"
	case slices.ContainsFunc(before, verdict):
		p.Problem = "the untouched tree passes"
	}
	bytes, _ = size(b.cacheDir())
	p.CacheMB, p.OK, p.Seconds = float64(bytes)/1e6, p.Problem == "", time.Since(began).Seconds()
	return p, ctx.Err()
}

// addedLines are the lines a patch writes, by file, as the new file counts them.
func addedLines(patch string) map[string]map[int]bool {
	added := map[string]map[int]bool{}
	file, at := "", 0
	for line := range strings.Lines(patch) {
		if head := diffHead.FindStringSubmatch(line); head != nil {
			file = strings.TrimSpace(head[2])
			added[file], at = map[int]bool{}, 0
			continue
		}
		if hunk := hunkHead.FindStringSubmatch(line); hunk != nil {
			at, _ = strconv.Atoi(hunk[1])
			continue
		}
		if at == 0 {
			continue
		}
		switch line[0] {
		case '+':
			added[file][at] = true
			at++
		case ' ', '\n':
			at++
		}
	}
	return added
}

var (
	hunkHead   = regexp.MustCompile(`^@@ -\S+ \+(\d+)`)
	coverBlock = regexp.MustCompile(`^(\S+):(\d+)\.\d+,(\d+)\.\d+ \d+ (\d+)$`)
)

// seen runs the tests that must turn on the copy with the official change and
// counts the lines it wrote that they run.
func (b bench) seen(ctx context.Context, in instance, base string, must []string) (ran, of int, err error) {
	added := addedLines(in.Patch)
	var folders, names []string
	for file := range added {
		if folder := "./" + filepath.Dir(file); strings.HasSuffix(file, ".go") && !slices.Contains(folders, folder) {
			folders = append(folders, folder)
		}
	}
	for _, test := range must {
		if _, name := cutTest(test); !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	profile := filepath.Join(b.tmpDir(), "cover.out")
	lines := map[string]bool{}
	env := slices.Concat(b.goEnv(b.cacheDir()), []string{"TMPDIR=" + b.tmpDir()}, in.env)
	err = b.withHidden(ctx, in, base, false, func(error) error {
		if in.binary != "" {
			if err := b.buildBinary(ctx, in, env); err != nil {
				return err
			}
		}
		for _, args := range in.goTests() {
			packages := slices.DeleteFunc(slices.Clone(args), func(arg string) bool { return !strings.HasPrefix(arg, "./") })
			run := slices.Concat([]string{"test", "-count=1", "-tags=" + in.tags, "-run", "^(" + strings.Join(names, "|") + ")$", "-coverpkg=" + strings.Join(folders, ","), "-coverprofile=" + profile}, packages)
			// A test that shares a name and fails says nothing here.
			_, _ = offline(ctx, filepath.Join(b.copyDir(), in.module), env, "go", run...)
			told, err := os.ReadFile(profile) //nolint:gosec // The bench names the file.
			if err != nil {
				return fmt.Errorf("no coverage: %w", err)
			}
			for line := range strings.Lines(string(told)) {
				block := coverBlock.FindStringSubmatch(strings.TrimSpace(line))
				if block == nil {
					continue
				}
				from, _ := strconv.Atoi(block[2])
				to, _ := strconv.Atoi(block[3])
				for file, wrote := range added {
					// A block names its file by the import path of its package.
					if !inFolder(filepath.Dir(block[1])+".x", filepath.Dir(file)+".x") || filepath.Base(file) != filepath.Base(block[1]) {
						continue
					}
					for at := from; at <= to; at++ {
						if key := file + ":" + strconv.Itoa(at); wrote[at] {
							lines[key] = lines[key] || block[4] != "0"
						}
					}
				}
			}
		}
		return ctx.Err()
	})
	for _, was := range lines {
		of++
		if was {
			ran++
		}
	}
	return ran, of, err
}

func graded0(run map[string]bool) graded { return graded{passing: run} }

func allRuns(runs []map[string]bool, holds func(map[string]bool) bool) bool {
	return !slices.ContainsFunc(runs, func(run map[string]bool) bool { return !holds(run) })
}

// lines is a proof as the selfcheck prints it.
func (p proof) lines() string {
	said := "ok"
	if !p.OK {
		said = "NOT FIT: " + p.Problem
	}
	lint := "no linter"
	if p.Lint != nil {
		lint = p.Lint.String()
	}
	return fmt.Sprintf("%-28s %s\n  %d files %.0f MB, caches %.0f MB; graded in up to %.0f s, proven in %.0f s with %s\n  %d tests must turn from failing to passing, %d must stay passing, %d unstable left out %v\n  those that must turn run %d of the %d lines of the official change that can be run\n  the base fails to build %d and to vet %d, the official change adds %d and %d %v; %s",
		p.ID, said, p.Files, p.CopyMB, p.CacheMB, p.GradeSecs, p.Seconds, p.Go, len(p.Must), len(p.Keep), len(p.Unstable), p.Unstable, p.Seen, p.SeenOf, len(p.BaseBuild), len(p.BaseVet), len(p.PatchBuild), len(p.PatchVet), slices.Concat(p.PatchBuild, p.PatchVet), lint)
}

// A linted is what a repository's own linter newly finds in a change: on the
// lines the change wrote, with the repository's configuration, at the version
// the repository pins.
type linted struct {
	New int            `json:"new"`
	By  map[string]int `json:"by,omitzero"`
	// Found are the first of them.
	Found []string `json:"found,omitzero"`
	// Problem says why there is no count, as when the change doesn't build.
	Problem string `json:"problem,omitzero"`
}

func (l linted) String() string {
	if l.Problem != "" {
		return "lint has no count: " + l.Problem
	}
	return fmt.Sprintf("lint finds %d new %v", l.New, l.By)
}

func (b bench) linter(in instance) string {
	return filepath.Join(b.scratch, "lint", filepath.Base(in.Repo))
}

// lint runs the linter of the repository in the packages the copy's change is
// in. The linter itself leaves out what is not on a changed line. It reads no
// tests: those of the base may not build with a change that renames, and the
// hidden ones that would replace them are not the agent's.
func (b bench) lint(ctx context.Context, in instance, base string) (*linted, error) {
	program := filepath.Join(b.linter(in), "golangci-lint")
	if !exists(program) {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	change, err := patchOf(ctx, b.copyDir(), base)
	if err != nil {
		return nil, err
	}
	var folders []string
	for _, f := range filesOf(change) {
		folder := "./" + filepath.Dir(f.To)
		if strings.HasSuffix(f.To, ".go") && !f.Gone && !slices.Contains(folders, folder) {
			folders = append(folders, folder)
		}
	}
	if len(folders) == 0 {
		return &linted{}, nil
	}
	config := lintConfig(b.copyDir())
	args := []string{"run", "--config", config, "--new-from-rev", base, "--output.json.path", "stdout", "--output.text.path", "stderr", "--show-stats=false", "--max-issues-per-linter=0", "--max-same-issues=0", "--allow-parallel-runners", "--tests=false", "--build-tags", in.tags}
	cmd := exec.CommandContext(ctx, "sandbox-exec", slices.Concat([]string{"-p", profile(), program}, args, folders)...) //nolint:gosec // The bench wrote the command.
	cmd.Dir = b.copyDir()
	cmd.Env = append(os.Environ(), b.goEnv(b.cacheDir())...)
	var said strings.Builder
	cmd.Stderr = &said
	printed, ran := cmd.Output()
	var told struct {
		Issues []struct {
			Linter string `json:"FromLinter"`
			Text   string `json:"Text"`
			Pos    struct {
				File string `json:"Filename"`
				Line int    `json:"Line"`
			} `json:"Pos"`
		} `json:"Issues"`
	}
	first, _, _ := strings.Cut(string(printed), "\n")
	if err := json.Unmarshal([]byte(first), &told); err != nil {
		return &linted{Problem: strings.ReplaceAll(ending(fmt.Sprint(ran, " ", said.String())), b.copyDir()+"/", "")}, nil
	}
	l := &linted{By: map[string]int{}}
	for _, issue := range told.Issues {
		if issue.Linter == "typecheck" {
			return &linted{Problem: "it does not type check: " + issue.Text}, nil
		}
		l.New++
		l.By[issue.Linter]++
		if len(l.Found) < 20 {
			l.Found = append(l.Found, fmt.Sprintf("%s:%d %s: %s", issue.Pos.File, issue.Pos.Line, issue.Linter, issue.Text))
		}
	}
	return l, nil
}

var lintConfigs = []string{"hack/golangci.yaml", ".golangci.yml", ".golangci.yaml"}

func lintConfig(dir string) string {
	at := slices.IndexFunc(lintConfigs, func(name string) bool { return exists(filepath.Join(dir, name)) })
	if at < 0 {
		return ""
	}
	return lintConfigs[at]
}

// lintVersion is where a repository that runs golangci-lint from its module
// says which.
var lintVersion = regexp.MustCompile(`GOLANGCI_LINT_PACKAGE\s*\?=\s*(\S+)`)

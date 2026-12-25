//go:build codebench

package main

import (
	"cmp"
	"context"
	"embed"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// mergedTasks are the tasks of the suite merged, a file each. They hold what is
// ours to say: which pull request, the statement and how it is graded. The
// change and its tests are read from the repository by -prepare.
//
//go:embed merged
var mergedTasks embed.FS

// A mergedTask is one task made from a merged pull request. Nothing in it is
// Go's alone but the runner "go": see merged/FORMAT.md.
type mergedTask struct {
	ID       string `json:"id"`
	Repo     string `json:"repo"`
	Pull     int    `json:"pull"`
	Kind     string `json:"kind"`
	Language string `json:"language"`
	// Merged is the day the pull request was merged. A model trained past it
	// doesn't get the task.
	Merged string `json:"merged"`
	// Base is the commit the agent starts from, the first parent of Merge, the
	// commit that brought the change in.
	Base  string `json:"base"`
	Merge string `json:"merge"`
	// Statement is what the agent is asked, sentence by sentence or paragraph
	// by paragraph, each with where it is from.
	Statement []passage `json:"statement"`
	// Hidden and Solution put a path on a side against the rule of isTest:
	// a helper outside the folders of tests, or a file in one that isn't.
	Hidden   []string `json:"hidden,omitzero"`
	Solution []string `json:"solution,omitzero"`
	// Known is each name or string -admit asks about that the statement
	// deliberately leaves out, with why an agent doesn't need to be told.
	Known  map[string]string `json:"known,omitzero"`
	Runner runner            `json:"runner"`
	// Second changes a hidden test that was found to refuse correct work, for a
	// second grade beside the first, which stays the verdict.
	Second *amendment `json:"second,omitzero"`
}

// An amendment is what the second grade changes in the hidden tests, and why.
type amendment struct {
	Why     string    `json:"why"`
	Replace []replace `json:"replace"`
}

// A replace puts New in the place of Old, which the file has once.
type replace struct {
	File string `json:"file"`
	Old  string `json:"old"`
	New  string `json:"new"`
}

// A passage is a part of a statement: From says it is the issue's or the
// description's own, in its words or shortened, and Added why we wrote it.
type passage struct {
	Text  string `json:"text"`
	From  string `json:"from,omitzero"`
	Added string `json:"added,omitzero"`
}

// A runner says how a task's repository is built, tested and linted.
type runner struct {
	// Kind is go. command is the form for other languages: it is read and
	// checked, and refused at a run until something here runs it.
	Kind string `json:"kind"`
	// Module is the folder go runs in. Packages are graded, and Checks are
	// built and vetted: the packages graded or changed and those that import them.
	Module   string   `json:"module,omitzero"`
	Packages []string `json:"packages,omitzero"`
	// Some are packages too large to grade whole, as those of integration
	// tests, each graded by the tests named.
	Some   []some `json:"some,omitzero"`
	Checks string `json:"checks,omitzero"`
	// Binary is the program integration tests start, built before them from the
	// module's main package into its folder, under a name git ignores.
	Binary string   `json:"binary,omitzero"`
	Env    []string `json:"env,omitzero"`
	Tags   string   `json:"tags,omitzero"`
	// Install, Test, Types and Lint are commands of a runner command, each as
	// its words. {files} in Test stands for the hidden test files.
	Install []string `json:"install,omitzero"`
	Test    []string `json:"test,omitzero"`
	Types   []string `json:"types,omitzero"`
	Lint    []string `json:"lint,omitzero"`
}

// some is a package graded by some of its tests.
type some struct {
	Package string   `json:"package"`
	Tests   []string `json:"tests"`
}

// goRuns are the arguments of the go test commands that grade the task.
func (r runner) goRuns() [][]string {
	// On a busy machine an integration test takes several times as long.
	tags := []string{"-timeout=30m"}
	if r.Tags != "" {
		tags = append(tags, "-tags="+r.Tags)
	}
	runs := [][]string{slices.Concat(tags, r.Packages)}
	for _, s := range r.Some {
		runs = append(runs, slices.Concat(tags, []string{"-run", "^(" + strings.Join(s.Tests, "|") + ")$", s.Package}))
	}
	return runs
}

func (t mergedTask) statement() string {
	var parts []string
	for _, p := range t.Statement {
		parts = append(parts, strings.TrimSpace(p.Text))
	}
	return strings.Join(parts, "\n\n")
}

// marked is the statement as a reader checks it, with what we added marked.
func (t mergedTask) marked() string {
	var parts []string
	for _, p := range t.Statement {
		if p.Added != "" {
			parts = append(parts, "[+] "+strings.TrimSpace(p.Text)+"\n    (added: "+p.Added+")")
			continue
		}
		parts = append(parts, strings.TrimSpace(p.Text)+"\n    (from: "+p.From+")")
	}
	return strings.Join(parts, "\n\n")
}

// wrong says what a task's file lacks.
func (t mergedTask) wrong() error {
	var found []error
	need := func(ok bool, what string) {
		if !ok {
			found = append(found, errors.New(what))
		}
	}
	_, err := time.Parse(time.DateOnly, t.Merged)
	need(err == nil, "merged is no day")
	need(len(t.Base) == 40 && len(t.Merge) == 40, "base and merge are whole commit IDs")
	need(strings.Count(t.Repo, "/") == 1, "repo is owner/name")
	need(slices.Contains([]string{"fix", "feature", "wide"}, t.Kind), "kind is fix, feature or wide")
	for i, p := range t.Statement {
		need((p.From == "") != (p.Added == ""), fmt.Sprintf("passage %d of the statement says either from or added", i+1))
	}
	switch t.Runner.Kind {
	case "go":
		need(len(t.Runner.Packages) > 0 && t.Runner.Checks != "", "the runner go names packages and checks")
	case "command":
		need(len(t.Runner.Test) > 0 && len(t.Runner.Types) > 0, "the runner command names test and types")
	default:
		need(false, "the runner is go or command")
	}
	if found == nil {
		return nil
	}
	return fmt.Errorf("%s: %w", t.ID, errors.Join(found...))
}

func readTask(data []byte) (mergedTask, error) {
	var t mergedTask
	if err := json.Unmarshal(data, &t, json.RejectUnknownMembers(true)); err != nil {
		return t, err
	}
	return t, t.wrong()
}

// loadTasks reads the suite's tasks, in the order of their files, or one file
// that isn't in the suite, for a candidate.
func loadTasks(draft string) ([]mergedTask, error) {
	if draft != "" {
		data, err := os.ReadFile(filepath.Clean(draft))
		if err != nil {
			return nil, err
		}
		t, err := readTask(data)
		return []mergedTask{t}, err
	}
	files, err := mergedTasks.ReadDir("merged")
	if err != nil {
		return nil, err
	}
	var all []mergedTask
	for _, file := range files {
		if path.Ext(file.Name()) != ".json" {
			continue
		}
		data, err := mergedTasks.ReadFile("merged/" + file.Name())
		if err != nil {
			return nil, err
		}
		t, err := readTask(data)
		if err != nil {
			return nil, err
		}
		if t.ID+".json" != file.Name() {
			return nil, fmt.Errorf("%s holds the task %s", file.Name(), t.ID)
		}
		all = append(all, t)
	}
	return all, nil
}

var (
	testPath      = regexp.MustCompile(`_test\.go$|\.test\.tsx?$|(^|/)(test|tests|testing|testdata|fixtures|e2e|integration|testutil|testutils)/`)
	generatedPath = regexp.MustCompile(`(^|/)(zz_generated[^/]*|generated\.[^/]+|[^/]*\.pb\.go|[^/]*_generated\.go|bindata[^/]*\.go)$|(^|/)vendor/|(^|/)node_modules/|(^|/)go\.(mod|sum|work|work\.sum)$|(^|/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$`)
)

func (t mergedTask) isTest(file string) bool {
	return slices.Contains(t.Hidden, file) || testPath.MatchString(file) && !slices.Contains(t.Solution, file)
}

// divide splits a change into the solution and the hidden tests. A file that
// is moved goes where its new name is.
func (t mergedTask) divide(change string) (solution, hidden string) {
	var sides [2]strings.Builder
	heads := diffHead.FindAllStringSubmatchIndex(change, -1)
	for i, at := range heads {
		end := len(change)
		if i+1 < len(heads) {
			end = heads[i+1][0]
		}
		side := 0
		if t.isTest(change[at[4]:at[5]]) {
			side = 1
		}
		sides[side].WriteString(change[at[0]:end])
	}
	return sides[0].String(), sides[1].String()
}

// A pulled is what -prepare read of a task's repository and keeps in the
// private folder.
type pulled struct {
	Solution string `json:"solution"`
	Hidden   string `json:"hidden"`
	// Rewrote are the test functions the pull request adds or changes, as the
	// folder of their package and their name.
	Rewrote []string `json:"rewrote"`
}

func (b bench) pulledFile(t mergedTask) string {
	return filepath.Join(b.privateDir(), "pulls", t.ID+".json")
}

func (b bench) upstream(repo string) string {
	return filepath.Join(b.privateDir(), "upstream", path.Base(repo)+".git")
}

// pull fetches the base and the merge of a task into the private mirror of its
// repository, checks that one is the other's first parent, and divides what
// lies between.
func (b bench) pull(ctx context.Context, t mergedTask) error {
	dir := b.upstream(t.Repo)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if _, err := sweGit(ctx, dir, "rev-parse", "--git-dir"); err != nil || !exists(filepath.Join(dir, "HEAD")) {
		if _, err := sweGit(ctx, dir, "init", "--quiet", "--bare"); err != nil {
			return err
		}
	}
	// A task's own mirror fetches its base from here, by its name.
	if _, err := sweGit(ctx, dir, "config", "uploadpack.allowAnySHA1InWant", "true"); err != nil {
		return err
	}
	for _, commit := range []string{t.Merge, t.Base} {
		if _, err := sweGit(ctx, dir, "cat-file", "-e", commit+"^{tree}"); err == nil {
			continue
		}
		if _, err := sweGit(ctx, dir, "fetch", "--quiet", "--depth", "1", "https://github.com/"+t.Repo, commit); err != nil {
			return err
		}
	}
	said, err := sweGit(ctx, dir, "cat-file", "commit", t.Merge)
	if err != nil {
		return err
	}
	if parent := regexp.MustCompile(`(?m)^parent (\w+)$`).FindStringSubmatch(said); len(parent) < 2 || parent[1] != t.Base {
		return fmt.Errorf("%s: %.12s is not the first parent of %.12s", t.ID, t.Base, t.Merge)
	}
	change, err := sweGit(ctx, dir, "diff", "--binary", "--find-renames", t.Base, t.Merge)
	if err != nil {
		return err
	}
	var p pulled
	p.Solution, p.Hidden = t.divide(change)
	if p.Solution == "" || p.Hidden == "" {
		return fmt.Errorf("%s: the change has no solution or no tests", t.ID)
	}
	if p.Rewrote, err = b.rewrote(ctx, t, p.Hidden); err != nil {
		return err
	}
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(b.pulledFile(t)), 0o700); err != nil {
		return err
	}
	return os.WriteFile(b.pulledFile(t), data, 0o600)
}

func exists(file string) bool {
	_, err := os.Stat(file)
	return err == nil
}

// loadMerged gives the tasks as the shared parts of the bench know one.
func (b bench) loadMerged(tasks []mergedTask) ([]instance, error) {
	var all []instance
	for _, t := range tasks {
		if t.Runner.Kind != "go" {
			return nil, fmt.Errorf("%s: nothing here runs a task of the runner %s yet", t.ID, t.Runner.Kind)
		}
		data, err := os.ReadFile(b.pulledFile(t))
		if err != nil {
			return nil, fmt.Errorf("%s is not prepared, run -prepare: %w", t.ID, err)
		}
		var p pulled
		if err := json.Unmarshal(data, &p); err != nil {
			return nil, err
		}
		all = append(all, instance{
			id: t.ID, version: t.Kind, module: cmp.Or(t.Runner.Module, "."), env: t.Runner.Env, runs: t.Runner.goRuns(), checks: t.Runner.Checks, tags: t.Runner.Tags, binary: t.Runner.Binary,
			ID: t.ID, Repo: t.Repo, Base: t.Base, Statement: t.statement(), Patch: p.Solution, TestPatch: p.Hidden, Created: t.Merged,
			graded: p.Hidden, merged: &t, rewrote: p.Rewrote,
		})
	}
	return all, nil
}

// trainedTo is the last day of each model's training data, as Anthropic's
// overview of the models and OpenAI's page of each model have it.
var trainedTo = map[string]string{
	"claude-opus-5-6":   "2026-10-31",
	"claude-sonnet-5-6": "2026-10-31",
	"claude-opus-5-5":   "2026-06-30",
	"claude-haiku-5-5":  "2026-06-30",
	"claude-fable-5-2":  "2026-06-30",
	"gpt-6.3-astra":     "2026-05-18",
	"gpt-6-luna":        "2026-05-18",
}

// unseen says why a model may know a task's change, and nil when it can't.
func (t mergedTask) unseen(model string) error {
	last, known := trainedTo[model]
	switch {
	case !known:
		return fmt.Errorf("trainedTo doesn't say where the training data of %s ends", model)
	case t.Merged <= last:
		return fmt.Errorf("%s was merged on %s, and %s is trained to %s", t.ID, t.Merged, model, last)
	}
	return nil
}

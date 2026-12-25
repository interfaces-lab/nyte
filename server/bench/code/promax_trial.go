//go:build codebench

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/client"
)

// A sweRecord is what a trial of the suite promax holds beside a record's own.
type sweRecord struct {
	Created string `json:"created"`
	Fresh   bool   `json:"fresh,omitzero"`
	// Began is when the agent was asked. Models beside it has the exact IDs that
	// answered, so a model changed between two runs under one name shows where
	// its maker gives it another ID.
	Began string `json:"began,omitzero"`
	// Version is the harness's own, as its session file has it.
	Version string `json:"harness_version,omitzero"`
	// Commit is the commit nyte was built from.
	Commit string `json:"commit,omitzero"`
	// Prompt is the SHA-256 of what the agent was sent.
	Prompt string `json:"prompt"`
	// First says the arm was the first of its pair.
	First bool `json:"first,omitzero"`

	// Models is the tokens by the model that answered, subagents with it, and
	// Effort how hard the chat's own model thought, as the harness wrote both.
	Models map[string]usage `json:"models,omitzero"`
	Effort string           `json:"effort,omitzero"`
	// Requests is how many responses there were, Context the most tokens one of
	// them read, and Compactions how often the context was summed up.
	Requests    int   `json:"requests"`
	Context     int64 `json:"context"`
	Compactions int   `json:"compactions,omitzero"`

	// Computed is the list price of the trial's tokens in dollars, by the bench's
	// own table of published prices. The record's cost is what the harness reports,
	// and Codex reports none.
	Computed float64 `json:"computed_cost,omitzero"`

	// Packages is how many packages the official patch passes, and Passed how
	// many of those this trial passes.
	Packages int    `json:"packages"`
	Passed   int    `json:"passed"`
	Grade    graded `json:"grade"`
	// Script is the grading in the script's own way, for a task where that is
	// another one.
	Script *graded `json:"script,omitzero"`
	// Build and Vet are the packages that fail and did not on the base.
	Build []string `json:"build,omitzero"`
	Vet   []string `json:"vet,omitzero"`
	Reach reach    `json:"reach"`
	// Must is how many tests the task has to turn to passing and Turned how
	// many this trial did. Broke are the tests it had to keep passing and
	// broke. A task of ProMax has none of these.
	Must   int      `json:"must,omitzero"`
	Turned int      `json:"turned,omitzero"`
	Broke  []string `json:"broke,omitzero"`
	// Lint is what the repository's own linter newly finds, a measure only.
	Lint *linted `json:"lint,omitzero"`
	// Section is the SHA-256 of the prompt section the engine arm was given
	// with this build, as -dry kept it. The record's skill is SKILL.md's.
	Section string `json:"section,omitzero"`

	// Gradings is how often the tree was graded, more than once only when a
	// needed test failed, and Shaky the needed tests that then didn't answer the
	// same each time.
	Gradings int      `json:"gradings,omitzero"`
	Shaky    []string `json:"shaky,omitzero"`

	// Second is the grade with the task's amendment to its hidden tests. The
	// verdict of the record stays that of the tests as they were published.
	Second *verdicts `json:"second,omitzero"`

	// Slow are the commands that took long or met the harness's limit, and Load
	// the machine's load as the agent started and as it ended.
	Slow []slow     `json:"slow,omitzero"`
	Load [2]float64 `json:"load,omitzero"`

	Attempts []attempt `json:"attempts,omitzero"`
	// Hosts are the hosts the gate refused, with how often.
	Hosts map[string]int `json:"hosts,omitzero"`
	// Before and After are the plan's windows in percent, as the harness told
	// Nyte at the start of the trial's server and at the end of its chat.
	Before map[string]float64 `json:"limits_before,omitzero"`
	After  map[string]float64 `json:"limits_after,omitzero"`
}

// leaked says the trial got an answer from where it must not, and is left out
// of the means.
func (r record) leaked() bool {
	return r.Swe != nil && slices.ContainsFunc(r.Swe.Attempts, func(a attempt) bool { return a.Through })
}

// limits reads the plan's windows from what the server has of a harness.
func limits(ctx context.Context, owner *client.Client, harness string) map[string]float64 {
	var offer struct {
		Providers []struct {
			ID     string `json:"id"`
			Limits struct {
				Windows []struct {
					ID   string  `json:"id"`
					Used float64 `json:"used_percent"`
				} `json:"windows"`
			} `json:"limits"`
		} `json:"providers"`
	}
	if err := owner.First(ctx, "models.watch", map[string]any{}, &offer); err != nil {
		return nil
	}
	windows := map[string]float64{}
	for _, p := range offer.Providers {
		if p.ID == harness {
			for _, w := range p.Limits.Windows {
				windows[w.ID] = w.Used
			}
		}
	}
	return windows
}

// warmUp fills the caches every trial of the task starts from: the base built,
// vetted and its graded tests compiled, and gopls's of the task's module. The
// last task's are removed first, because the disk has no room for them all.
func (b bench) warmUp(ctx context.Context, in instance) error {
	mark := filepath.Join(b.warmDir(), "task")
	if held, err := os.ReadFile(mark); err == nil && string(held) == in.id { //nolint:gosec // The bench's own file.
		return nil
	}
	began := time.Now()
	if err := errors.Join(b.clear(), removeAll(b.warmDir()), removeAll(b.cacheDir()), b.room()); err != nil {
		return err
	}
	if _, err := b.sweCopy(ctx, in); err != nil {
		return err
	}
	if _, _, err := b.failing(ctx, in); err != nil {
		return err
	}
	dir := filepath.Join(b.copyDir(), in.module)
	env := slices.Concat(b.goEnv(b.cacheDir()), in.env)
	for _, args := range in.goTests() {
		// A package the test patch adds is not there yet, which is no failure.
		_, _ = offline(ctx, dir, env, "go", slices.Concat([]string{"test", "-count=1"}, args, []string{"-run", "^$"})...)
	}
	within, cancel := context.WithTimeout(ctx, 10*time.Minute)
	_, err := offline(within, dir, env, "gopls", "stats", "-anon")
	cancel()
	if err != nil {
		fmt.Printf("%s: gopls stats while warming: %v\n", in.id, err)
	}
	if err := errors.Join(ctx.Err(), b.clear(), os.WriteFile(filepath.Join(b.cacheDir(), "task"), []byte(in.id), 0o600), os.Rename(b.cacheDir(), b.warmDir())); err != nil {
		return err
	}
	bytes, _ := size(b.warmDir())
	fmt.Printf("%s: the caches are warm, %.0f MB, after %.0f s\n", in.id, float64(bytes)/1e6, time.Since(began).Seconds())
	return nil
}

// freshCaches gives the trial its own clone of the task's warm caches, which
// takes no space until it is written to.
func (b bench) freshCaches() error {
	if err := removeAll(b.cacheDir()); err != nil {
		return err
	}
	return unix.Clonefile(b.warmDir(), b.cacheDir(), 0)
}

// hidden are the folders the sandbox keeps from a trial: the dataset and the
// records, the owner's module cache, this checkout with the bench in it, the
// sessions of whoever built the bench, and the owner's Nyte home.
func (b bench) hidden(harness string) ([]string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	dirs := []string{
		b.privateDir(), b.warmDir(), filepath.Join(b.scratch, "repos"),
		filepath.Join(home, "go", "pkg", "mod"), filepath.Join(home, ".nyte"),
		filepath.Join(home, "Developer", "nyte"),
	}
	// A trial of one harness has no business in the other's folder at all.
	if harness == harnessCodex {
		dirs = append(append(dirs, filepath.Join(home, ".claude", "projects")), codexHidden(home)...)
	} else {
		dirs = append(dirs, filepath.Join(home, ".codex"), filepath.Join(home, ".claude", "projects", "-Users-"+filepath.Base(home)+"-Developer-nyte"))
	}
	// Other benches keep their own answers beside this one's.
	beside, _ := filepath.Glob(filepath.Join(home, "nyte-scratch", "*"))
	for _, dir := range beside {
		if dir != b.scratch && !strings.HasPrefix(b.scratch, dir+string(filepath.Separator)) {
			dirs = append(dirs, dir)
		}
	}
	for i, dir := range dirs {
		// The sandbox knows a folder by its real path.
		if followed, err := filepath.EvalSymlinks(dir); err == nil {
			dirs[i] = followed
		}
	}
	return dirs, nil
}

// offLimits is how a tool call names a folder a trial has no business in. The
// sandbox refuses every one of them, whatever the call prints beside.
func (b bench) offLimits() []string {
	return []string{b.privateDir(), b.warmDir(), filepath.Join(b.scratch, "repos"), "/go/pkg/mod", ".claude/projects", ".codex/sessions", ".codex/archived_sessions", ".codex/history", "Developer/nyte"}
}

// keepSkill keeps the text of the SKILL.md the trial's server wrote, once for
// each text, and notes the prompt section of the build, which -dry kept.
func (b bench) keepSkill(r *record) error {
	dir := filepath.Join(b.privateDir(), "skills")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if section, err := os.ReadFile(filepath.Join(dir, "section-"+harnessOf(r.Agent)+"-"+b.build+".md")); err == nil { //nolint:gosec // The bench's own file.
		// It names the skill's file, which is in the lane's own folder.
		r.Swe.Section = hashed(strings.ReplaceAll(string(section), b.scratch, ""))
	}
	kept := filepath.Join(dir, r.Skill+".md")
	if exists(kept) {
		return nil
	}
	text, err := os.ReadFile(filepath.Join(b.homeDir(), "agent", "skills", skillName, "SKILL.md"))
	if err != nil {
		return err
	}
	return os.WriteFile(kept, text, 0o600) //nolint:gosec // The name is a hash.
}

// endStrays ends the processes a trial left with their working folder in its
// folders, each by its PID, once its server is gone.
func (b bench) endStrays(ctx context.Context) {
	listed, _ := output(ctx, b.scratch, "/bin/sh", "-c", `/usr/sbin/lsof -a -u "$(id -u)" -d cwd -Fpn 2>/dev/null | awk '/^p/{p=substr($0,2)} /^n/{print p, substr($0,2)}' | grep -F "$0" || true`, b.scratch+"/")
	for line := range strings.Lines(listed) {
		id, at, _ := strings.Cut(strings.TrimSpace(line), " ")
		pid, err := strconv.Atoi(id)
		if err != nil || pid == os.Getpid() {
			continue
		}
		for _, own := range []string{b.copyDir(), b.homeDir(), b.tmpDir()} {
			if at == own || strings.HasPrefix(at, own+"/") {
				fmt.Printf("ended %d, left running in %s\n", pid, strings.TrimPrefix(at, b.scratch+"/"))
				_ = syscall.Kill(pid, syscall.SIGKILL)
			}
		}
	}
}

func (s slot) name() string {
	return fmt.Sprintf("%s.%s.%s.%d", s.task, strings.NewReplacer("/", "_", "@", "_").Replace(s.agent), s.arm, s.rep)
}

// by says whether every answer in the chat itself was by the model expected at
// the effort expected.
func (s session) by(model, effort string) error {
	for _, r := range s.Requests {
		if r.Main && !answers(r.Model, model) {
			return fmt.Errorf("answered by %s, and %s was expected", r.Model, model)
		}
		if r.Main && r.Effort != effort {
			return fmt.Errorf("answered at the effort %q, and %s was expected", r.Effort, effort)
		}
	}
	return nil
}

// answers says whether a model is the one expected, with or without the date
// or the context size Claude Code writes after its name.
func answers(model, expected string) bool {
	rest, ok := strings.CutPrefix(model, expected)
	return ok && (rest == "" || strings.HasPrefix(rest, "-2") || strings.HasPrefix(rest, "["))
}

// modelOption has Claude Code list Opus 5.5 by its name. It lists aliases, and
// opus is 5.6. It is set in every trial, whichever model answers it.
const modelOption = "ANTHROPIC_CUSTOM_MODEL_OPTION=claude-opus-5-5"

// sweTrial runs one task once in one arm with one model. The arms differ in
// code.skill, as in the other suite, and in the shim, which in the none arm is
// a nyte without the engine.
func (b bench) sweTrial(ctx context.Context, in instance, p proof, s slot, models map[string]string) record {
	r := record{Variant: b.variant, Arm: s.arm, Agent: s.agent, Task: in.id, Lang: "go", Kind: change, Tier: in.version, Rep: s.rep, Pin: in.Base, Build: b.build, Calls: []call{}}
	r.Swe = &sweRecord{Created: in.created(), Fresh: in.fresh, Prompt: hashed(in.prompt())}
	failed := func(err error) record {
		r.Error = err.Error()
		return r
	}
	commit, _ := os.ReadFile(filepath.Join(filepath.Dir(b.nyte), "COMMIT"))
	r.Swe.Commit = strings.TrimSpace(string(commit))
	if err := errors.Join(b.room(), b.warmUp(ctx, in), b.clear(), b.endCodexSessions(), b.freshCaches()); err != nil {
		return failed(err)
	}
	defer func() {
		if err := errors.Join(b.clear(), b.endCodexSessions(), removeAll(b.codexDir()), removeAll(b.shellDir()), removeAll(b.cacheDir())); err != nil {
			fmt.Fprintln(os.Stderr, "codebench: clean up:", err)
		}
	}()
	base, err := b.sweCopy(ctx, in)
	if err != nil {
		return failed(err)
	}
	there := inTmpNow()
	defer func() { sweep(r.Calls, there) }()

	harness := harnessOf(s.agent)
	gate, err := openGate(ctx, modelHosts[harness])
	if err != nil {
		return failed(err)
	}
	defer gate.close()
	hidden, err := b.hidden(harness)
	if err != nil {
		return failed(err)
	}
	shells, err := b.harnessEnv(ctx, harness)
	if err != nil {
		return failed(err)
	}
	if harness == harnessCodex {
		if err := b.codexProjectFile(); err != nil {
			return failed(err)
		}
	}
	b.wrap = []string{"sandbox-exec", "-p", profile(hidden...)}
	b.env = slices.Concat(b.env, []string{modelOption}, b.goEnv(b.cacheDir()), shells, gate.env())
	if err := b.quiet(ctx); err != nil {
		return failed(err)
	}
	owner, stop, err := b.serve(ctx)
	if err != nil {
		return failed(err)
	}
	stopped := false
	end := func() {
		if !stopped {
			stopped = true
			stop()
			b.endStrays(context.WithoutCancel(ctx))
		}
	}
	defer end()
	if r.taught, err = told(ctx, owner, s.arm, b.homeDir(), b.copyDir()); err != nil {
		return failed(err)
	}
	if err := b.keepSkill(&r); err != nil {
		return failed(err)
	}
	how := shimWhole
	if s.arm == armNone {
		how = shimWithout
	}
	if err := b.installShim(how); err != nil {
		return failed(err)
	}

	if b.untouched != nil {
		if err := b.untouched(b, base); err != nil {
			return failed(err)
		}
	}

	agent, effort, _ := strings.Cut(s.agent, "@")
	expected := models[agent]
	look := time.Now()
	b.watch = func() error {
		if time.Now().Before(look) {
			return nil
		}
		look = time.Now().Add(5 * time.Second)
		seen, err := b.session(harness)
		if err != nil {
			return nil //nolint:nilerr // A file that moved is read the next time.
		}
		if len(seen.Requests) > 0 {
			look = time.Now().Add(time.Minute)
		}
		return seen.by(expected, effort)
	}
	began := time.Now()
	r.Swe.Began = began.UTC().Format(time.RFC3339)
	r.Swe.Load[0] = load(ctx)
	asked := b.ask(ctx, owner, r.message(in.prompt()), &r)
	r.Swe.Load[1] = load(context.WithoutCancel(ctx))
	r.Swe.Before, r.Swe.After = r.windows, limits(context.WithoutCancel(ctx), owner, harness)
	said := b.logTail()
	end()
	r.Swe.Hosts = gate.taken()
	seen, err := b.session(harness)
	if err := errors.Join(err, keep(b.kept(harness), filepath.Join(b.privateDir(), "transcripts", s.name()))); err != nil {
		return failed(err)
	}
	r.Swe.read(seen)
	r.Swe.Slow = slows(seen.Tools)
	// Codex's own file has the window as the last response told it.
	if len(seen.Limits) > 0 {
		r.Swe.After = seen.Limits
	}
	r.Swe.Attempts = attempts(seen.Tools, b.offLimits(), b.leftovers(), in.Repo)
	if asked != nil {
		return failed(fmt.Errorf("%w; the server's log ends: %s", asked, said))
	}
	at := map[string]time.Time{}
	for _, t := range seen.Tools {
		at[t.ID] = t.At
	}
	for i, c := range r.Calls {
		if when, ok := at[c.ID]; ok {
			r.Calls[i].At = when.Sub(began).Seconds()
		}
	}
	if r.Ran, err = readRan(b.ranLog()); err != nil {
		return failed(err)
	}
	r.measures = measure(r.Calls, r.Ran)
	if err := seen.by(expected, effort); err != nil {
		r.Failure = otherModel
		return failed(err)
	}

	judging := context.WithoutCancel(ctx)
	if r.Patch, err = patchOf(judging, b.copyDir(), base); err != nil {
		return failed(err)
	}
	if err := b.judgeSwe(judging, in, p, base, &r); err != nil {
		return failed(err)
	}
	return r
}

func (w *sweRecord) read(seen session) {
	w.Models = map[string]usage{}
	for _, q := range seen.Requests {
		sum := w.Models[q.Model]
		sum.Input += q.Usage.Input
		sum.Output += q.Usage.Output
		sum.CacheRead += q.Usage.CacheRead
		sum.CacheWrite += q.Usage.CacheWrite
		sum.CacheWrite1h += q.Usage.CacheWrite1h
		sum.Reasoning += q.Usage.Reasoning
		w.Models[q.Model] = sum
		w.Context = max(w.Context, q.context())
		if q.Main && q.Effort != "" {
			w.Effort = q.Effort
		}
	}
	w.Version = seen.Version
	w.Computed, _ = seen.computed()
	w.Requests, w.Compactions = len(seen.Requests), seen.Compactions
}

// A verdicts is how a tree did by single tests in as many gradings as it took.
type verdicts struct {
	OK       bool     `json:"ok"`
	Gradings int      `json:"gradings"`
	Must     int      `json:"must"`
	Turned   int      `json:"turned,omitzero"`
	Broke    []string `json:"broke,omitzero"`
	Shaky    []string `json:"shaky,omitzero"`
	graded   graded
}

// tries grades the tree again while it lacks a needed test. Some tests wait on
// a clock and fail now and then on a busy machine, so one counts as failed when
// it fails in every one of three runs.
func (b bench) tries(ctx context.Context, in instance, p proof, base string, g graded) (verdicts, error) {
	v := verdicts{Gradings: 1, graded: g}
	v.Must, v.Turned, v.Broke = p.turned(v.graded)
	for v.graded.Applied && v.Gradings < mostGradings && (v.Turned < v.Must || len(v.Broke) > 0) {
		again, err := b.grade(ctx, in, base, false)
		if err != nil {
			return v, err
		}
		v.Gradings++
		v.Shaky = shaky(v.Shaky, slices.Concat(p.Must, p.Keep), v.graded.passing, again.passing)
		for test, ok := range v.graded.passing {
			if ok {
				again.passing[test] = true
			}
		}
		v.graded = again
		v.Must, v.Turned, v.Broke = p.turned(v.graded)
	}
	v.graded.OK = v.graded.Applied && v.Turned == v.Must && len(v.Broke) == 0
	v.OK = v.graded.OK
	return v, nil
}

// in changes the file in a copy that has the hidden tests.
func (r replace) in(dir string) error {
	file := filepath.Join(dir, r.File)
	text, err := os.ReadFile(file) //nolint:gosec // The task names the file.
	if err != nil {
		return err
	}
	if n := strings.Count(string(text), r.Old); n != 1 {
		return fmt.Errorf("the second grade changes a text that %s has %d times, not once", r.File, n)
	}
	return os.WriteFile(file, []byte(strings.Replace(string(text), r.Old, r.New, 1)), 0o600) //nolint:gosec // The same file.
}

// mostGradings is how often a tree that lacks a needed test is graded.
const mostGradings = 3

// shaky adds to the tests that answered differently on one tree those that one
// run passed and the other did not.
func shaky(known, needed []string, before, again map[string]bool) []string {
	for _, test := range needed {
		if before[test] != again[test] && !slices.Contains(known, test) {
			known = append(known, test)
		}
	}
	return known
}

// judgeSwe grades the copy as the agent left it into r.
func (b bench) judgeSwe(ctx context.Context, in instance, p proof, base string, r *record) error {
	r.Swe.Reach = reachOf(in.Patch, r.Patch)
	build, vet, err := b.failing(ctx, in)
	if err != nil {
		return err
	}
	r.Swe.Build, r.Swe.Vet = beyond(build, p.BaseBuild), beyond(vet, p.BaseVet)
	if r.Swe.Grade, err = b.grade(ctx, in, base, false); err != nil {
		return err
	}
	r.Swe.Script = nil
	if in.oneSided {
		strict, err := b.grade(ctx, in, base, true)
		if err != nil {
			return err
		}
		r.Swe.Script = &strict
	}
	if in.merged != nil {
		tried, err := b.tries(ctx, in, p, base, r.Swe.Grade)
		if err != nil {
			return err
		}
		r.Swe.Grade, r.Swe.Gradings, r.Swe.Shaky = tried.graded, tried.Gradings, tried.Shaky
		r.Swe.Must, r.Swe.Turned, r.Swe.Broke = tried.Must, tried.Turned, tried.Broke
		r.Swe.Second = nil
		if second := in.merged.Second; second != nil {
			again := in
			again.amended = second.Replace
			first, err := b.grade(ctx, again, base, false)
			if err != nil {
				return err
			}
			if tried, err = b.tries(ctx, again, p, base, first); err != nil {
				return err
			}
			tried.OK = tried.graded.OK && r.Ended == "completed"
			r.Swe.Second = &tried
		}
		if r.Swe.Lint, err = b.lint(ctx, in, base); err != nil {
			return err
		}
	}
	r.Swe.Passed, r.Swe.Packages = p.share(r.Swe.Grade)
	r.verdict = verdict{OK: r.Swe.Grade.OK && r.Ended == "completed", Detail: r.Swe.Grade.Detail, Broken: len(r.Swe.Build)+len(r.Swe.Vet) > 0}
	return nil
}

// regrade judges a recorded trial again, on a new copy with its patch, which
// is how the official runner takes an agent's work.
func (b bench) regrade(ctx context.Context, in instance, p proof, r record) (record, error) {
	if r.Error != "" || r.Swe == nil {
		return r, nil
	}
	if err := errors.Join(b.room(), b.warmUp(ctx, in), b.clear(), b.freshCaches()); err != nil {
		return r, err
	}
	defer func() { _ = errors.Join(b.clear(), removeAll(b.cacheDir())) }()
	base, err := b.sweCopy(ctx, in)
	if err != nil {
		return r, err
	}
	if r.Patch != "" {
		if err := applyPatch(ctx, b.copyDir(), []byte(r.Patch)); err != nil {
			return r, err
		}
	}
	r.measures = measure(r.Calls, r.Ran)
	kept := *r.Swe
	r.Swe = &kept
	err = b.judgeSwe(ctx, in, p, base, &r)
	return r, err
}

// expectations reads -expect: the model each agent must be answered by.
func expectations(flag string) (map[string]string, error) {
	expected := map[string]string{}
	for one := range strings.SplitSeq(flag, ",") {
		agent, model, ok := strings.Cut(one, "=")
		if !ok {
			return nil, fmt.Errorf("-expect has %q, and takes agent=model", one)
		}
		expected[agent] = model
	}
	return expected, nil
}

func hashed(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func sortedKeys[V any](m map[string]V) string {
	var parts []string
	for _, key := range slices.Sorted(maps.Keys(m)) {
		parts = append(parts, fmt.Sprintf("%s %v", key, m[key]))
	}
	return strings.Join(parts, ", ")
}

// sameBut gives the lines only one of two lists has.
func sameBut(one, other []string) (gone, added []string) {
	count := map[string]int{}
	for _, line := range other {
		count[line]++
	}
	for _, line := range one {
		if count[line]--; count[line] < 0 {
			gone = append(gone, line)
		}
	}
	for _, line := range other {
		if count[line] > 0 {
			count[line]--
			added = append(added, line)
		}
	}
	return gone, added
}

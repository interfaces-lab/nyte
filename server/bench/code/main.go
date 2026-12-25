//go:build codebench

// Command codebench compares a coding agent that has Nyte's code engine with
// the same agent without it. See README.md.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

var (
	nyte     = flag.String("nyte", "", "the nyte binary whose server runs the trials: a build of your own, never the nyte on PATH")
	repo     = flag.String("repo", ".", "the repository the trials' copies borrow from, which holds the pinned commit; it is read, never written")
	scratch  = flag.String("scratch", "~/nyte-scratch/codebench", "the folder for a trial's copy and its server's home, each removed when the trial ends, and for the build caches, removed when the bench is done")
	agents   = flag.String("agent", "claude-code/sonnet,claude-code/haiku", "the models that each do every task in every arm, comma separated, each as provider/id or provider/id@thinking")
	arms     = flag.String("arms", armNone+","+armEngine, "the arms to run, comma separated: none, which sets code.skill off, and engine, which leaves it on")
	only     = flag.String("tasks", "", "the tasks to run, comma separated; every task of the tier when empty")
	tier     = flag.String("tier", "", "the tier to run: base, the first ten tasks, or hard; both when empty")
	reps     = flag.Int("reps", 3, "how many times each model runs each task in each arm; under 3 a summary has no spread worth reading")
	halt     = flag.Bool("halt", false, "stop at the first trial that fails as a trial, as when the server doesn't start, before more quota is spent")
	ask      = flag.Bool("ask", false, "run each task's commands of nyte code with no model, in a copy set up as the engine arm's, and print how each ended and whether the task's check passes on what they left")
	held     = flag.String("hold", "", "make this task's copy and start its server as a trial of the engine arm would, with no chat, and wait for an interrupt: for asking nyte code by hand what it answers")
	list     = flag.Bool("list", false, "print every task with its prompt, what the engine is expected to do for it and why, then exit")
	variant  = flag.String("variant", "", "a label for the server build, written on every record; summaries pair the arms within one")
	out      = flag.String("out", "", "a file to append one JSON record per trial to; the trials it already holds for the variant are not run again")
	declares = flag.String("declared", "HEAD:"+declarationPath, "the .nyte/code.json every trial's copy gets, as git names it in the repository; none when empty")
	again    = flag.String("rescore", "", "files of records, comma separated, to judge again from what they hold instead of running trials")
	summary  = flag.String("summary", "", "files of records, comma separated, to summarize as they are")
	self     = flag.Bool("selfcheck", false, "check every task's check without a model: it must fail on the untouched tree and pass on the reference solution")
	deadline = flag.Duration("timeout", 20*time.Minute, "how long the agent may take over one trial")
)

func main() {
	// The script installShim writes runs this program in place of nyte.
	if len(os.Args) > 4 && os.Args[1] == shimWhole {
		os.Exit(shim(os.Args[2], os.Args[3], os.Args[5:]))
	}
	if len(os.Args) > 4 && os.Args[1] == shimWithout {
		os.Exit(without(os.Args[2], os.Args[3], os.Args[5:]))
	}
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	err := run(ctx)
	stop()
	if err != nil {
		fmt.Fprintln(os.Stderr, "codebench:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context) error {
	if *suite != suiteNyte {
		if suiteDefaults[*suite] == nil {
			return fmt.Errorf("there is no suite %q", *suite)
		}
		return promaxRun(ctx)
	}
	var picked []task
	for _, t := range tasks {
		if (*only == "" || slices.Contains(strings.Split(*only, ","), t.name)) && (*tier == "" || *tier == t.tier) {
			picked = append(picked, t)
		}
	}
	if *list {
		for _, t := range picked {
			fmt.Printf("%s  %s %s %s, at %.10s, expected: %s\n  prompt: %s\n  why: %s\n\n", t.name, t.tier, t.lang, t.kind, t.pin, t.expect, t.prompt, t.why)
		}
		return nil
	}
	if *summary != "" {
		records, err := readRecords(*summary)
		if err != nil {
			return err
		}
		summarize(os.Stdout, records)
		return nil
	}

	b := bench{nyte: *nyte, variant: *variant, limit: *deadline}
	var err error
	if b.repo, err = output(ctx, *repo, "git", "rev-parse", "--show-toplevel"); err != nil {
		return err
	}
	if b.repo, err = filepath.EvalSymlinks(strings.TrimSpace(b.repo)); err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	if b.scratch, err = filepath.Abs(strings.Replace(*scratch, "~", home, 1)); err != nil {
		return err
	}
	if err := os.MkdirAll(b.scratch, 0o700); err != nil {
		return err
	}
	if *declares != "" {
		if b.declared, err = output(ctx, b.repo, "git", "rev-parse", "--verify", "--quiet", *declares); err != nil {
			return fmt.Errorf("the repository has no %s: %w", *declares, err)
		}
		b.declared = strings.TrimSpace(b.declared)
	}
	// Everything the bench and its trials build goes to caches of the bench's
	// own, so the owner's don't grow. They are removed when the bench is done,
	// and kept for the next start when a run of trials was cut short. The
	// scratch folder goes too when the bench was all it held.
	for name, folder := range map[string]string{"GOCACHE": "go-build", "GOPLSCACHE": "gopls", "GOLANGCI_LINT_CACHE": "golangci-lint"} {
		if err := os.Setenv(name, filepath.Join(b.cacheDir(), folder)); err != nil {
			return err
		}
	}
	if b.nyte != "" {
		if b.nyte, err = filepath.Abs(b.nyte); err != nil {
			return err
		}
		if b.build, err = buildOf(b.nyte); err != nil {
			return err
		}
	}
	cut := false
	defer func() {
		if !cut {
			_ = os.RemoveAll(b.cacheDir())
		}
		_ = os.Remove(b.scratch)
	}()

	var records []record
	done := func(r record) error {
		records = append(records, r)
		fmt.Println(line(r))
		if *out == "" {
			return nil
		}
		return appendRecord(*out, r)
	}
	switch {
	case *self:
		return b.selfcheck(ctx, picked)
	case *ask && b.nyte != "":
		return b.asked(ctx, os.Stdout, picked)
	case *held != "" && b.nyte != "":
		at := slices.IndexFunc(tasks, func(t task) bool { return t.name == *held })
		if at < 0 {
			return errors.New("-hold takes a task's name")
		}
		return b.hold(ctx, tasks[at])
	case *again != "":
		old, err := readRecords(*again)
		if err != nil {
			return err
		}
		for _, r := range old {
			if r, err = b.rescore(ctx, r); err != nil {
				return err
			}
			if err := done(r); err != nil {
				return err
			}
		}
	default:
		if b.nyte == "" {
			return errors.New("name your build of nyte with -nyte")
		}
		order := strings.Split(*arms, ",")
		for _, arm := range order {
			if arm != armNone && arm != armEngine {
				return errors.New("-arms takes none, engine or both")
			}
		}
		have := map[slot]bool{}
		if *out != "" {
			earlier, err := readRecords(*out)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			if have, err = recorded(earlier, b.variant, b.build, b.declared); err != nil {
				return err
			}
			for _, r := range earlier {
				if r.Variant == b.variant {
					records = append(records, r)
				}
			}
		}
		todo := slices.DeleteFunc(plan(picked, strings.Split(*agents, ","), order, *reps), func(s slot) bool { return have[s] })
		fmt.Printf("%d trials to run with the build %s and the declaration %.12s; %d more are recorded already\n", len(todo), b.build, b.declared, len(have))
		cut = true
		if len(todo) > 0 {
			if err := b.warm(ctx, picked); err != nil {
				return err
			}
		}
		if err := b.each(ctx, todo, func(s slot) record {
			return b.trial(ctx, picked[slices.IndexFunc(picked, func(t task) bool { return t.name == s.task })], s.agent, s.arm, s.rep)
		}, done); err != nil {
			summarize(os.Stdout, records)
			return err
		}
		cut = false
	}
	summarize(os.Stdout, records)
	return nil
}

// ends are the failures that end a run and not only a trial: a limit of the
// provider's or a sign-in that is gone, which the next trial would meet too,
// an answer by another model than the one asked for, and a weekly window as
// full as the bench may fill it.
var ends = []string{"quota", "rate_limit", "auth", otherModel, weekFull}

// each runs the slots in order and hands each record to done. It stops at an
// interrupt, whose trial is not recorded, at a failure that ends a run, and
// with -halt at any trial that failed as a trial. The same command takes the
// run up again.
func (b bench) each(ctx context.Context, todo []slot, trial func(slot) record, done func(record) error) error {
	for _, s := range todo {
		r := trial(s)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := done(r); err != nil {
			return err
		}
		if slices.Contains(ends, r.Failure) {
			return fmt.Errorf("stopped: %s. Start the same command again to go on from here", r.Failure)
		}
		if *halt && r.Error != "" {
			return errors.New("stopped at the first trial that failed as a trial")
		}
	}
	return nil
}

// rescore judges a recorded trial again: its measures from its tool calls,
// a question from its answer, and a change by applying its patch to a new
// copy and running the task's check there. A record of another pin, or of a
// task that is gone, is left as it was.
func (b bench) rescore(ctx context.Context, r record) (record, error) {
	at := slices.IndexFunc(tasks, func(t task) bool { return t.name == r.Task })
	if at < 0 || r.Error != "" || r.Pin != tasks[at].pin {
		return r, nil
	}
	t := tasks[at]
	// What the engine is expected to do for a task can be rewritten after a
	// trial, and a record judged again takes it as it is now.
	r.Tier, r.Expect = t.tier, t.expect
	r.measures = measure(r.Calls, r.Ran)
	if t.kind == change {
		if err := b.clear(); err != nil {
			return r, err
		}
		defer func() { _ = b.clear() }()
		// The copy is as the trial's was: with the declaration it recorded.
		if err := makeCopy(ctx, b.repo, t, r.Declared, b.copyDir()); err != nil {
			return r, err
		}
		if r.Patch != "" {
			if err := applyPatch(ctx, b.copyDir(), []byte(r.Patch)); err != nil {
				return r, err
			}
		}
	}
	r.verdict = judge(ctx, t, b.copyDir(), r.Answer)
	if r.Ended != "completed" {
		r.OK = false
	}
	return r, ctx.Err()
}

// selfcheck proves each task's check without a model. A question's check
// must refuse an empty answer, the truth short of its last place and the
// truth with one place more, and take the truth, every place of which must
// match the task's mark at the pin. A change's check must fail on the copy as
// the agent finds it, which must build, fail on the task's decoy if it has
// one, and pass with the reference solution applied.
func (b bench) selfcheck(ctx context.Context, picked []task) error {
	var failed error
	for _, t := range picked {
		if err := b.clear(); err != nil {
			return err
		}
		began := time.Now()
		if err := makeCopy(ctx, b.repo, t, b.declared, b.copyDir()); err != nil {
			return errors.Join(err, b.clear())
		}
		took := time.Since(began)
		bytes, files := size(b.copyDir())
		problem := b.whole(ctx, t)
		if problem == "" {
			problem = b.proves(ctx, t)
		}
		if problem == "" {
			problem = "ok"
		} else {
			failed = errors.Join(failed, fmt.Errorf("%s: %s", t.name, problem))
		}
		fmt.Printf("%-17s %-4s %-8s %-7s copy %5.1f MB in %4d files and links, made in %4d ms  %s\n", t.name, t.tier, t.kind, t.expect, float64(bytes)/1e6, files, took.Milliseconds(), problem)
		if err := b.clear(); err != nil {
			return err
		}
	}
	return failed
}

// whole says what a new copy lacks of what a trial needs before any check:
// the declaration, nothing git sees as changed, and for a Go task a
// scripts/vt.sh that builds nothing.
func (b bench) whole(ctx context.Context, t task) string {
	dir := b.copyDir()
	if b.declared != "" {
		if _, err := os.Stat(filepath.Join(dir, declarationPath)); err != nil {
			return err.Error()
		}
	}
	if seen, err := benchGit(ctx, dir, "status", "--porcelain"); err != nil || strings.TrimSpace(seen) != "" {
		return fmt.Sprintf("git sees changes in a new copy: %s %v", seen, err)
	}
	if t.lang == "go" {
		if err := vtReady(ctx, dir); err != nil {
			return err.Error()
		}
	}
	return ""
}

func (b bench) proves(ctx context.Context, t task) string {
	dir := b.copyDir()
	if t.kind == question {
		for _, where := range t.truth {
			path, number, _ := strings.Cut(where, ":")
			text, err := os.ReadFile(filepath.Join(dir, path)) //nolint:gosec // The path is inside the bench's copy.
			if err != nil {
				return err.Error()
			}
			lines := strings.Split(string(text), "\n")
			var at int
			if _, err := fmt.Sscan(number, &at); err != nil || at > len(lines) || !regexp.MustCompile(t.mark).MatchString(lines[at-1]) {
				return fmt.Sprintf("%s doesn't match %q at the pin", where, t.mark)
			}
		}
		whole := strings.Join(t.truth, "\n")
		for name, answer := range map[string]string{"an empty answer": "", "the truth short of a place": strings.Join(t.truth[1:], "\n"), "the truth and a place more": whole + "\nREADME.md:1"} {
			if scoreAnswer(answer, dir, t.truth).OK {
				return "the check takes " + name
			}
		}
		if v := scoreAnswer(whole, dir, t.truth); !v.OK {
			return fmt.Sprintf("the check refuses the truth: missed %v, extra %v", v.Missed, v.Extra)
		}
		return ""
	}
	if v := t.check(ctx, dir); v.OK {
		return "the check passes on the untouched tree"
	} else if v.Broken {
		return "the untouched tree doesn't build: " + v.Detail
	}
	if t.decoy != "" {
		if err := applyPatch(ctx, dir, fixture(t.decoy)); err != nil {
			return err.Error()
		}
		if v := t.check(ctx, dir); v.OK || !v.Broken {
			return fmt.Sprintf("the check doesn't call the decoy a broken build: %+v", v)
		}
		if _, err := benchGit(ctx, dir, "reset", "--quiet", "--hard"); err != nil {
			return err.Error()
		}
	}
	if err := applyPatch(ctx, dir, fixture(t.solution)); err != nil {
		return err.Error()
	}
	if v := t.check(ctx, dir); !v.OK {
		return "the check fails on the reference solution: " + v.Detail
	}
	return ""
}

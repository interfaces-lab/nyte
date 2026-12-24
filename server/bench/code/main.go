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
	"slices"
	"strings"
	"syscall"
	"time"
)

var (
	nyte     = flag.String("nyte", "", "the nyte binary whose server runs the trials: a build of your own, never the nyte on PATH")
	repo     = flag.String("repo", ".", "the repository the trials' copies borrow from, which holds the pinned commit; it is read, never written")
	scratch  = flag.String("scratch", "~/nyte-scratch/codebench", "the folder for a trial's copy and its server's home, each removed when the trial ends")
	agent    = flag.String("agent", "claude-code/sonnet", "the model that does the tasks in every arm, as provider/id or provider/id@thinking")
	arms     = flag.String("arms", armNone+","+armEngine, "the arms to run, comma separated: none, which sets code.skill off, and engine, which leaves it on")
	only     = flag.String("tasks", "", "the tasks to run, comma separated; every task when empty")
	reps     = flag.Int("reps", 1, "how many times each arm runs each task")
	variant  = flag.String("variant", "", "a label for the server build, written on every record; summaries pair the arms within one")
	out      = flag.String("out", "", "a file to append one JSON record per trial to")
	again    = flag.String("rescore", "", "files of records, comma separated, to judge again from what they hold instead of running trials")
	summary  = flag.String("summary", "", "files of records, comma separated, to summarize as they are")
	self     = flag.Bool("selfcheck", false, "check every task's check without a model: it must fail on the untouched tree and pass on the reference solution")
	deadline = flag.Duration("timeout", 20*time.Minute, "how long the agent may take over one trial")
)

func main() {
	// The script installShim writes runs this program in place of nyte.
	if len(os.Args) > 4 && os.Args[1] == "-shim" {
		os.Exit(shim(os.Args[2], os.Args[3], os.Args[5:]))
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
	var picked []task
	for _, t := range tasks {
		if *only == "" || slices.Contains(strings.Split(*only, ","), t.name) {
			picked = append(picked, t)
		}
	}
	if *summary != "" {
		records, err := readRecords(*summary)
		if err != nil {
			return err
		}
		summarize(os.Stdout, records)
		return nil
	}

	b := bench{nyte: *nyte, agent: *agent, variant: *variant, limit: *deadline}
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
	// The scratch folder goes too when the bench was all it held.
	defer func() { _ = os.Remove(b.scratch) }()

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
		if b.nyte, err = filepath.Abs(b.nyte); err != nil {
			return err
		}
		order := strings.Split(*arms, ",")
		for _, arm := range order {
			if arm != armNone && arm != armEngine {
				return errors.New("-arms takes none, engine or both")
			}
		}
		for rep := range *reps {
			for _, t := range picked {
				for _, arm := range order {
					r := b.trial(ctx, t, arm, rep)
					if ctx.Err() != nil {
						summarize(os.Stdout, records)
						return ctx.Err()
					}
					if err := done(r); err != nil {
						return err
					}
				}
			}
			// The arm that goes first finds the build cache colder, so the next repetition starts with the other.
			slices.Reverse(order)
		}
	}
	summarize(os.Stdout, records)
	return nil
}

// rescore judges a recorded trial again: its measures from its tool calls,
// a question from its answer, and a change by applying its patch to a new
// copy and running the task's check there.
func (b bench) rescore(ctx context.Context, r record) (record, error) {
	at := slices.IndexFunc(tasks, func(t task) bool { return t.name == r.Task })
	if at < 0 || r.Error != "" || r.Pin != pin {
		return r, nil
	}
	t := tasks[at]
	r.measures = measure(r.Calls, r.Ran)
	if t.kind == change {
		if err := b.clear(); err != nil {
			return r, err
		}
		defer func() { _ = b.clear() }()
		if err := makeCopy(ctx, b.repo, t, b.copyDir()); err != nil {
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
// hold the task's mark at the pin. A change's check must fail on the copy as
// the agent finds it and pass with the reference solution applied.
func (b bench) selfcheck(ctx context.Context, picked []task) error {
	var failed error
	for _, t := range picked {
		if err := b.clear(); err != nil {
			return err
		}
		began := time.Now()
		if err := makeCopy(ctx, b.repo, t, b.copyDir()); err != nil {
			return errors.Join(err, b.clear())
		}
		took := time.Since(began)
		bytes, files := size(b.copyDir())
		problem := b.proves(ctx, t)
		if problem == "" {
			problem = "ok"
		} else {
			failed = errors.Join(failed, fmt.Errorf("%s: %s", t.name, problem))
		}
		fmt.Printf("%-11s %-8s copy %5.1f MB in %d files and links, made in %4d ms  %s\n", t.name, t.kind, float64(bytes)/1e6, files, took.Milliseconds(), problem)
		if err := b.clear(); err != nil {
			return err
		}
	}
	return failed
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
			if _, err := fmt.Sscan(number, &at); err != nil || at > len(lines) || !strings.Contains(lines[at-1], t.mark) {
				return fmt.Sprintf("%s doesn't hold %q at the pin", where, t.mark)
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
	if err := applyPatch(ctx, dir, fixture(t.solution)); err != nil {
		return err.Error()
	}
	if v := t.check(ctx, dir); !v.OK {
		return "the check fails on the reference solution: " + v.Detail
	}
	return ""
}

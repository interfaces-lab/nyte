//go:build codebench

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// A slot is one trial of a run: one model doing one task once in one arm.
type slot struct {
	rep              int
	task, agent, arm string
}

// plan lists a run's trials in the order they run. A repetition is whole
// before the next begins, with every task done by every model in every arm, so
// a run cut short pairs all it finished and has every task as often as any
// other. Which arm goes first turns with the repetition, the task and the
// model, so neither arm is always the one that finds the build cache or the
// provider's cache as the other left it.
func plan(picked []task, agents, arms []string, reps int) []slot {
	var slots []slot
	for rep := range reps {
		for at, t := range picked {
			for nth, agent := range agents {
				first := (rep + at + nth) % len(arms)
				for _, arm := range slices.Concat(arms[first:], arms[:first]) {
					slots = append(slots, slot{rep, t.name, agent, arm})
				}
			}
		}
	}
	return slots
}

// recorded is the trials of a variant that a file of records already holds,
// so a run takes up where another stopped. A trial that failed as a trial is
// not among them, and is run again. It is an error when the variant's records
// are of another build of nyte or another declaration, because the arms of a
// variant are compared and must have met the same engine.
func recorded(records []record, variant, build, declared string) (map[slot]bool, error) {
	have := map[slot]bool{}
	for _, r := range records {
		switch {
		case r.Variant != variant || r.Error != "":
		case r.Build != build || r.Declared != declared:
			return nil, fmt.Errorf("the variant %q is recorded with the build %s and the declaration %.12s, and this run has the build %s and the declaration %.12s: give it another -variant", variant, r.Build, r.Declared, build, declared)
		default:
			have[slot{r.Rep, r.Task, r.Agent, r.Arm}] = true
		}
	}
	return have, nil
}

// buildOf names a build of nyte by its bytes and those of the agent beside
// it, which the server runs.
func buildOf(nyte string) (string, error) {
	sum := sha256.New()
	for _, file := range []string{nyte, filepath.Join(filepath.Dir(nyte), "nyte-agent.cjs")} {
		data, err := os.ReadFile(file) //nolint:gosec // The owner names the binary.
		if err != nil && (file == nyte || !errors.Is(err, os.ErrNotExist)) {
			return "", err
		}
		sum.Write(data)
	}
	return hex.EncodeToString(sum.Sum(nil))[:12], nil
}

// vtReady says whether server/scripts/vt.sh in a copy runs a command with the
// terminal library it already has. Every Go command of a trial goes through
// the script, and so does gopls where the copy declares it. The script builds
// the library when it is missing, from sources it downloads. Here it runs
// with neither zig nor mise on its PATH, where it stops before it fetches or
// removes anything, so an error is a library the trials would have built.
func vtReady(ctx context.Context, dir string) error {
	goroot, err := output(ctx, dir, "go", "env", "GOROOT")
	if err != nil {
		return err
	}
	env := []string{"ZIG=", "PATH=" + filepath.Join(strings.TrimSpace(goroot), "bin") + ":/usr/bin:/bin"}
	if _, err := outputWith(ctx, env, filepath.Join(dir, "server"), "sh", "scripts/vt.sh", "true"); err != nil {
		return fmt.Errorf("server/scripts/vt.sh would build or download libghostty-vt, which a trial must not: run `sh scripts/vt.sh true` in server/ once and start again: %w", err)
	}
	return nil
}

// warm builds and vets the server at each pin the Go tasks have, into the
// bench's own build cache. That cache starts empty, and without this the
// first trial to build would pay minutes the trial after it does not.
func (b bench) warm(ctx context.Context, picked []task) error {
	warmed := map[string]bool{}
	for _, t := range picked {
		if t.lang != "go" || warmed[t.pin] {
			continue
		}
		warmed[t.pin] = true
		began := time.Now()
		if err := b.clear(); err != nil {
			return err
		}
		t.setup = ""
		err := makeCopy(ctx, b.repo, t, b.declared, b.copyDir())
		if err == nil {
			err = vtReady(ctx, b.copyDir())
		}
		if err == nil {
			err = goBuilds(ctx, b.copyDir())
		}
		if err == nil && t.tier == tierHard {
			err = taggedBuilds(ctx, b.copyDir())
		}
		if err := errors.Join(err, b.clear()); err != nil {
			return fmt.Errorf("warming the build cache at %.10s: %w", t.pin, err)
		}
		fmt.Printf("the build cache is warm at %.10s, after %.0f s\n", t.pin, time.Since(began).Seconds())
	}
	return nil
}

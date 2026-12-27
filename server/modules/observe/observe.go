// Package observe checks the folders a run changed after it ends. It is saved
// beside the run, in no entry, so no agent reads it.
package observe

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/text"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// Setting disables observing when set to false.
	Setting = "agents.observe"

	// within is how long one observation's check may take; past it the observation is saved unfinished.
	within = time.Minute
	// scopeFiles is the served files above which a package is too big to check after every run.
	scopeFiles    = 600
	scopesChecked = 8
	findingsKept  = 50
	messageKept   = 400
	// Above baselineKept, the next check cannot prove a finding is new.
	baselineKept = 500

	noCommands = "the run was not allowed to run commands"
	notRun     = "declared in .nyte/code.json, not run: "
)

// Folders is what the observer needs from the workspace.
type Folders interface {
	Snapshot(ctx context.Context, folder string) string
	Changed(ctx context.Context, folder, before, after string) ([]string, error)
	Listed(ctx context.Context, folder string) (files []string, truncated bool, err error)
	Unsaved() []string
}

type Options struct {
	Store   *store.Store
	Folders Folders
	Check   api.Method
	// Language says which server serves a changed file, and the package it is in.
	Language *language.Language
	Enabled  func(ctx context.Context) bool
	Save     func(ctx context.Context, run id.Run, observed chats.Observation) error
	// After supplies the check timeout; time.After is used when nil.
	After func(time.Duration) <-chan time.Time
	Log   *slog.Logger
}

type Observer struct {
	opts   Options
	ctx    context.Context
	cancel context.CancelFunc
	going  sync.WaitGroup

	mu sync.Mutex
	// lanes maps a folder while a check runs for it, with the job that waits.
	lanes   map[string]*lane
	waiting int
	changed chan struct{}
	closed  bool
}

type lane struct{ next *job }

type job struct {
	ended chats.Ended
	// absorbed are runs that ended in the folder while this one waited; their changes are checked with it.
	absorbed []chats.Ended
}

type observedRun struct {
	run   store.Run
	ended chats.Ended
}

type absorbedSave struct {
	run      id.Run
	observed chats.Observation
}

type scopeCheck struct {
	path   string
	before *baseline
	kept   baseline
	gone   []known
}

func New(opts Options) *Observer {
	if opts.After == nil {
		opts.After = time.After
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Observer{opts: opts, ctx: ctx, cancel: cancel, lanes: map[string]*lane{}, changed: make(chan struct{})}
}

// Close cancels running checks and waits for them to exit without saving.
func (o *Observer) Close() {
	o.mu.Lock()
	o.closed = true
	o.mu.Unlock()
	o.cancel()
	o.going.Wait()
}

// Busy returns the waiting or active run count and a channel closed on change.
func (o *Observer) Busy() (int, <-chan struct{}) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.waiting, o.changed
}

func (o *Observer) settled(n int) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.waiting -= n
	close(o.changed)
	o.changed = make(chan struct{})
}

// Ended queues a run after any running check for its folder. A waiting run is
// absorbed by the newer one so one check covers both.
func (o *Observer) Ended(ended chats.Ended) {
	if ended.Folder == "" {
		return
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed {
		return
	}
	o.waiting++
	close(o.changed)
	o.changed = make(chan struct{})
	next := &job{ended: ended}
	if held, ok := o.lanes[ended.Folder]; ok {
		if held.next != nil {
			next.absorbed = append(slices.Clip(held.next.absorbed), held.next.ended)
		}
		held.next = next
		return
	}
	o.lanes[ended.Folder] = &lane{}
	o.going.Go(func() {
		for work := next; work != nil; {
			if err := o.observe(work); err != nil && o.ctx.Err() == nil && o.opts.Log != nil {
				o.opts.Log.Error("couldn't observe a run's folder", "run", work.ended.Run, "folder", work.ended.Folder, "error", err)
			}
			o.settled(1 + len(work.absorbed))
			o.mu.Lock()
			held := o.lanes[ended.Folder]
			work = held.next
			held.next = nil
			if work == nil {
				delete(o.lanes, ended.Folder)
			}
			o.mu.Unlock()
		}
	})
}

type gated struct{}

// Declares ignores declared checkers and providers when a run could not run
// commands, because they execute repository code.
func Declares(declares func(ctx context.Context, folder string) (code.Declared, error)) func(ctx context.Context, folder string) (code.Declared, error) {
	return func(ctx context.Context, folder string) (code.Declared, error) {
		declared, err := declares(ctx, folder)
		if why, ok := ctx.Value(gated{}).(string); ok && err == nil && declared.Unused == "" && len(declared.Checkers)+len(declared.Providers) > 0 {
			declared.Unused = why
		}
		return declared, err
	}
}

// Starts ignores declared providers when a run could not run commands.
func Starts(declares func(ctx context.Context, folder string) (language.Declared, error)) func(ctx context.Context, folder string) (language.Declared, error) {
	return func(ctx context.Context, folder string) (language.Declared, error) {
		declared, err := declares(ctx, folder)
		if why, ok := ctx.Value(gated{}).(string); ok && err == nil && declared.Unused == "" && len(declared.Providers) > 0 {
			declared.Unused = why
		}
		return declared, err
	}
}

type checked struct {
	Diagnostics []code.Diagnostic `json:"diagnostics"`
	Checkers    []code.Checker    `json:"checkers"`
	Answer      code.Answer       `json:"answer"`
}

// known identifies a finding across edits above it, so line numbers are omitted.
type known struct {
	Path     string   `json:"path"`
	Source   string   `json:"source,omitzero"`
	Code     string   `json:"code,omitzero"`
	Message  string   `json:"message"`
	Checkers []string `json:"checkers,omitzero"`
}

func knownFrom(d code.Diagnostic) known {
	return known{Path: d.Path, Source: d.Source, Code: d.Code, Message: d.Message, Checkers: d.Checkers}
}

func (k known) key() string { return k.Path + "\x00" + k.Source + "\x00" + k.Code + "\x00" + k.Message }

// State is the folder's snapshot during the check, empty unless it stood still.
// Over says findings past baselineKept were dropped.
type baseline struct {
	At       time.Time `json:"at"`
	State    string    `json:"state,omitzero"`
	Findings []known   `json:"findings"`
	Over     bool      `json:"over,omitzero"`
}

func baselineName(folder, scope string) string { return "observed " + folder + "\x00" + scope }

func inScope(scope, rel string) bool {
	return scope == "." || rel == scope || strings.HasPrefix(rel, scope+"/")
}

// earlier is the last baseline that covered scope: the newest among the
// scope's own and those of the folders above it, cut to the scope.
func earlier(ctx context.Context, from store.Reader, folder, scope string) (*baseline, error) {
	var newest *baseline
	for at := scope; ; at = path.Dir(at) {
		kept, err := store.Setting[*baseline](ctx, from, baselineName(folder, at))
		if err != nil {
			return nil, err
		}
		if kept != nil && (newest == nil || kept.At.After(newest.At)) {
			kept.Findings = slices.DeleteFunc(kept.Findings, func(k known) bool { return !inScope(scope, k.Path) })
			newest = kept
		}
		if at == "." {
			return newest, nil
		}
	}
}

// observable skips foreground subagents (their parent's check covers their
// edits), side chats, and compactions.
func (o *Observer) observable(ended chats.Ended) (run store.Run, observable bool, err error) {
	var chat store.Chat
	err = o.opts.Store.Read(o.ctx, func(from *store.Snapshot) (err error) {
		if run, observable, err = store.GetRun(o.ctx, from, ended.Run); err != nil || !observable {
			return err
		}
		chat, _, err = store.GetChat(o.ctx, from, ended.Chat)
		return err
	})
	return run, observable && run.Compact == nil && chat.Side == nil && (chat.Parent == nil || chat.Parent.Background), err
}

func (o *Observer) changedFiles(last observedRun, absorbed []observedRun, listed []string) ([]string, []absorbedSave, error) {
	changed, err := o.changes(o.ctx, last.run, last.ended, listed)
	if err != nil {
		return nil, nil, err
	}
	var notes []absorbedSave
	for _, before := range absorbed {
		its, err := o.changes(o.ctx, before.run, before.ended, listed)
		if err != nil || len(its) == 0 {
			continue
		}
		changed = append(changed, its...)
		notes = append(notes, absorbedSave{
			run: before.run.ID,
			observed: chats.Observation{
				State: chats.ObservedUnfinished, Reason: "a later run ended in this folder before the check started, and its check covers these changes too",
				At: time.Now().UTC(), Changed: len(its), Scopes: []chats.ObservedScope{}, Findings: []chats.ObservedFinding{},
			},
		})
	}
	slices.Sort(changed)
	return slices.Compact(changed), notes, nil
}

// askCheck asks code.check about paths. A non-empty state means the observation
// ends there with reason: out of time, or refused. at is when the check answered.
func (o *Observer) askCheck(checking context.Context, lapsed <-chan struct{}, folder string, paths []string) (found checked, at time.Time, state chats.ObservationState, reason string, err error) {
	answer, err := o.opts.Check.Ask(checking, api.Owner{}, map[string]any{"folder": folder, "paths": paths, "severity": "error"})
	at = time.Now().UTC()
	select {
	case <-lapsed:
		return found, at, chats.ObservedUnfinished, fmt.Sprintf("the check did not end within %d s", int(within.Seconds())), nil
	default:
	}
	if o.ctx.Err() != nil {
		return found, at, "", "", o.ctx.Err()
	}
	if failure, ok := errors.AsType[*api.Error](err); ok {
		return found, at, chats.ObservedUnavailable, failure.Message, nil
	}
	if err != nil {
		return found, at, "", "", err
	}
	err = json.Unmarshal(answer, &found)
	return found, at, "", "", err
}

// compareScopes holds the check's findings against each scope's baseline and
// returns each scope's updated check (with kept holding the findings found now
// and gone holding baseline findings not found again), the findings to show,
// and their counts. A finding lands in exactly one scope: no scope is inside
// another (scopesOf removes nested ones).
func compareScopes(scopes []string, befores []*baseline, at time.Time, diagnostics []code.Diagnostic) (checks []scopeCheck, shown []chats.ObservedFinding, counts chats.ObservedCounts) {
	checks = make([]scopeCheck, len(scopes))
	for i, scope := range scopes {
		before := befores[i]
		checks[i] = scopeCheck{path: scope, before: before, kept: baseline{At: at, Findings: []known{}}}
		had := map[string][]known{}
		if before != nil {
			for _, k := range before.Findings {
				had[k.key()] = append(had[k.key()], k)
			}
		}
		for _, d := range diagnostics {
			if !inScope(scope, d.Path) {
				continue
			}
			k := knownFrom(d)
			checks[i].kept.Findings = append(checks[i].kept.Findings, k)
			status := chats.FindingPresent
			switch {
			case before == nil:
				counts.Present++
			case len(had[k.key()]) > 0:
				had[k.key()] = had[k.key()][1:]
				counts.Unchanged++
				continue
			case before.Over:
				// The baseline was cut at baselineKept; this may be one of the findings not kept.
				counts.Unchanged++
				continue
			default:
				status = chats.FindingNew
				counts.New++
			}
			shown = append(shown, chats.ObservedFinding{
				Path: d.Path, Line: d.Line, Column: d.Column, Text: d.Text, Code: d.Code, Source: d.Source,
				Message: text.Truncate(d.Message, messageKept), Checkers: d.Checkers, Scope: scope, Status: status,
			})
		}
		for _, key := range slices.Sorted(maps.Keys(had)) {
			checks[i].gone = append(checks[i].gone, had[key]...)
		}
	}
	return checks, shown, counts
}

func tallyFindings(diagnostics []code.Diagnostic) map[string]int {
	counts := map[string]int{}
	for _, d := range diagnostics {
		counts[knownFrom(d).key()]++
	}
	return counts
}

func fileExists(folder, rel string) bool {
	_, err := os.Stat(filepath.Join(folder, filepath.FromSlash(rel)))
	return err == nil
}

// settleGone decides what became of each finding the baseline had and this
// check did not. It counts as fixed when its file is gone, or when every
// checker that found it covered that file again. The check of the folder
// doesn't say which files a checker covered, so each is asked by name about
// its files, and its count must equal theirs; a declared checker left out
// whole says nothing of the others. A finding the by-name check reports
// again is unchanged. settleGone adds Fixed or Unchanged to counts for each,
// keeps in kept the ones not known to be fixed, and returns when the last
// check answered, or the state and reason when the observation ends early.
func (o *Observer) settleGone(checking context.Context, lapsed <-chan struct{}, folder string, found checked, checks []scopeCheck, counts *chats.ObservedCounts) (at time.Time, state chats.ObservationState, reason string, err error) {
	again := map[string][]string{}
	for _, s := range checks {
		for _, k := range s.gone {
			if !fileExists(folder, k.Path) {
				continue
			}
			for _, checker := range k.Checkers {
				again[checker] = append(again[checker], k.Path)
			}
		}
	}
	// missed: findings the by-name check had beyond what the folder check had, per key.
	covered, missed, had := map[string]bool{}, map[string]int{}, tallyFindings(found.Diagnostics)
	for _, checker := range slices.Sorted(maps.Keys(again)) {
		files := slices.Compact(slices.Sorted(slices.Values(again[checker])))
		named, endAt, endState, endReason, err := o.askCheck(checking, lapsed, folder, files)
		if err != nil || endState != "" {
			return endAt, endState, endReason, err
		}
		at = endAt
		covered[checker] = slices.Contains(named.Checkers, code.Checker{Name: checker, Files: len(files)}) &&
			!slices.ContainsFunc(named.Answer.Unchecked, func(left code.Unchecked) bool { return !strings.HasPrefix(left.Why, notRun) })
		for key, n := range tallyFindings(named.Diagnostics) {
			missed[key] = max(missed[key], n-had[key])
		}
	}
	for i := range checks {
		for _, k := range checks[i].gone {
			if missed[k.key()] > 0 {
				missed[k.key()]--
				counts.Unchanged++
			} else if !fileExists(folder, k.Path) || !slices.ContainsFunc(k.Checkers, func(checker string) bool { return !covered[checker] }) {
				counts.Fixed++
				continue
			}
			checks[i].kept.Findings = append(checks[i].kept.Findings, k)
		}
	}
	return at, "", "", nil
}

func observedAnswer(a code.Answer, more int) *chats.ObservedAnswer {
	out := &chats.ObservedAnswer{State: string(a.State), Provider: a.Provider, Checked: a.Checked, Reason: a.Reason, Declared: a.Declared}
	for _, left := range a.Unchecked {
		out.Unchecked = append(out.Unchecked, chats.ObservedUnchecked{What: left.What, Why: left.Why})
	}
	if more > 0 {
		out.State = string(code.Partial)
		out.Unchecked = append(out.Unchecked, chats.ObservedUnchecked{What: fmt.Sprintf("%d more folders with changed files", more), Why: fmt.Sprintf("over the %d an observation checks", scopesChecked)})
	}
	return out
}

func (o *Observer) observe(work *job) error {
	ctx := o.ctx
	if !o.opts.Enabled(ctx) {
		return nil
	}
	var runs []observedRun
	for _, ended := range append(slices.Clip(work.absorbed), work.ended) {
		run, ok, err := o.observable(ended)
		if err != nil {
			return err
		}
		if ok {
			runs = append(runs, observedRun{run: run, ended: ended})
		}
	}
	if len(runs) == 0 {
		return nil
	}
	absorbed, last := runs[:len(runs)-1], runs[len(runs)-1]
	run, ended := last.run, last.ended
	folder := ended.Folder

	listed, _, err := o.opts.Folders.Listed(ctx, folder)
	if err != nil {
		return err
	}
	changed, notes, err := o.changedFiles(last, absorbed, listed)
	if err != nil {
		return err
	}
	for _, note := range notes {
		if err := o.opts.Save(ctx, note.run, note.observed); err != nil {
			return err
		}
	}
	if len(changed) == 0 {
		return nil
	}
	scopes, more := o.scopesOf(folder, listed, changed)
	if len(scopes) == 0 {
		return nil
	}
	edited := 0
	for _, file := range changed {
		if slices.Contains(ended.Edited, filepath.Join(folder, filepath.FromSlash(file))) {
			edited++
		}
	}
	observed := chats.Observation{Changed: len(changed), Edited: edited, Scopes: make([]chats.ObservedScope, len(scopes)), Findings: []chats.ObservedFinding{}}
	for i, scope := range scopes {
		observed.Scopes[i] = chats.ObservedScope{Path: scope, Compared: chats.ComparedNone}
	}

	// Equal snapshots before and after prove the findings belong to that state.
	stood := o.opts.Folders.Snapshot(ctx, folder)
	checking, stop := context.WithCancel(ctx)
	defer stop()
	if slices.ContainsFunc(runs, func(r observedRun) bool { return !r.ended.Shell }) {
		checking = context.WithValue(checking, gated{}, noCommands)
	}
	late, lapsed := o.opts.After(within), make(chan struct{})
	go func() {
		select {
		case <-late:
			close(lapsed)
			stop()
		case <-checking.Done():
		}
	}()

	found, at, state, reason, err := o.askCheck(checking, lapsed, folder, scopes)
	if err != nil {
		return err
	}
	observed.At = at
	if state != "" {
		observed.State, observed.Reason = state, reason
		return o.opts.Save(ctx, ended.Run, observed)
	}
	observed.Answer = observedAnswer(found.Answer, more)
	if found.Answer.State == code.Unavailable {
		observed.State, observed.Reason = chats.ObservedUnavailable, found.Answer.Reason
		return o.opts.Save(ctx, ended.Run, observed)
	}

	befores := make([]*baseline, len(scopes))
	err = o.opts.Store.Read(ctx, func(from *store.Snapshot) (err error) {
		for i, scope := range scopes {
			if befores[i], err = earlier(ctx, from, folder, scope); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	checks, shown, counts := compareScopes(scopes, befores, observed.At, found.Diagnostics)
	observed.Counts = counts

	retryAt, state, reason, err := o.settleGone(checking, lapsed, folder, found, checks, &observed.Counts)
	if err != nil {
		return err
	}
	// At is when the last check answered, the by-name ones included.
	if !retryAt.IsZero() {
		observed.At = retryAt
	}
	if state != "" {
		observed.State, observed.Reason = state, reason
		return o.opts.Save(ctx, ended.Run, observed)
	}

	still := o.opts.Folders.Snapshot(ctx, folder)
	if stood != still || slices.ContainsFunc(o.opts.Folders.Unsaved(), func(file string) bool { return strings.HasPrefix(file, folder+string(filepath.Separator)) }) {
		stood = ""
	}
	for i := range checks {
		checks[i].kept.State = stood
		switch before := checks[i].before; {
		case before == nil:
		case len(absorbed) == 0 && stood != "" && before.State == run.Before && stood == run.After:
			observed.Scopes[i].Compared = chats.ComparedStart
		default:
			observed.Scopes[i].Compared = chats.ComparedEarlier
		}
	}

	slices.SortStableFunc(shown, func(a, b chats.ObservedFinding) int {
		return cmp.Or(cmp.Compare(a.Status, b.Status), cmp.Compare(a.Path, b.Path), cmp.Compare(a.Line, b.Line), cmp.Compare(a.Column, b.Column))
	})
	if len(shown) > findingsKept {
		observed.More, shown = len(shown)-findingsKept, shown[:findingsKept]
	}
	observed.Findings = append(observed.Findings, shown...)
	observed.State = chats.ObservedClean
	if observed.Counts.New+observed.Counts.Present+observed.Counts.Unchanged > 0 {
		observed.State = chats.ObservedFindings
	}

	err = o.opts.Store.Write(ctx, func(tx *store.Tx) error {
		for i := range checks {
			if len(checks[i].kept.Findings) > baselineKept {
				checks[i].kept.Findings, checks[i].kept.Over = checks[i].kept.Findings[:baselineKept], true
			}
			if err := store.PutSetting(ctx, tx, baselineName(folder, checks[i].path), checks[i].kept); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	return o.opts.Save(ctx, ended.Run, observed)
}

// changes lists the files under the folder that a run changed, relative to
// it, with slashes: the files the edit tool wrote, plus, in a repository with
// both snapshots, the files that differ between them, and elsewhere the files
// modified since the run was made, plus one served file of each folder whose
// own time moved (a file was made, removed or renamed in it).
func (o *Observer) changes(ctx context.Context, run store.Run, ended chats.Ended, listed []string) ([]string, error) {
	var changed []string
	add := func(file string) {
		if rel, err := filepath.Rel(ended.Folder, file); err == nil && filepath.IsLocal(rel) {
			changed = append(changed, filepath.ToSlash(rel))
		}
	}
	for _, file := range ended.Edited {
		add(file)
	}
	if run.Before != "" && run.After != "" {
		if run.Before == run.After {
			return changed, nil
		}
		differ, err := o.opts.Folders.Changed(ctx, ended.Folder, run.Before, run.After)
		for _, file := range differ {
			add(file)
		}
		return changed, err
	}
	var folders []string
	for _, rel := range listed {
		info, err := os.Lstat(filepath.Join(ended.Folder, filepath.FromSlash(rel)))
		switch {
		case err != nil || info.ModTime().Before(run.CreatedAt):
		case info.IsDir():
			folders = append(folders, strings.TrimSuffix(rel, "/"))
		default:
			changed = append(changed, rel)
		}
	}
	// A deleted file is absent from listed, so a remaining served file in the
	// same directory stands in for it.
	for _, rel := range listed {
		if slices.Contains(folders, path.Dir(rel)) && !strings.HasSuffix(rel, "/") && o.opts.Language.Named(filepath.Join(ended.Folder, filepath.FromSlash(rel))) != "" {
			changed = append(changed, rel)
			folders = slices.DeleteFunc(folders, func(folder string) bool { return folder == path.Dir(rel) })
		}
	}
	return changed, nil
}

// scopesOf is what is checked for the changed files: each file's package,
// the nearest folder with its server's marker, so files that use what
// changed are checked too. A package serving more than scopeFiles files is
// too much after every run: the file's folder is checked instead, then the
// file. A scope inside another is checked with it. more counts the scopes
// past scopesChecked, which are left out.
func (o *Observer) scopesOf(folder string, listed, changed []string) (scopes []string, more int) {
	tooBig := map[string]bool{}
	overLimit := func(scope string) bool {
		if big, ok := tooBig[scope]; ok {
			return big
		}
		n := 0
		for _, rel := range listed {
			if !strings.HasSuffix(rel, "/") && inScope(scope, rel) && o.opts.Language.Named(filepath.Join(folder, filepath.FromSlash(rel))) != "" {
				if n++; n > scopeFiles {
					tooBig[scope] = true
					return true
				}
			}
		}
		tooBig[scope] = false
		return false
	}
	for _, rel := range changed {
		file := filepath.Join(folder, filepath.FromSlash(rel))
		marked := o.opts.Language.Marked(folder, file)
		if marked == "" {
			continue
		}
		within, _ := filepath.Rel(folder, marked)
		scope := filepath.ToSlash(within)
		if overLimit(scope) {
			// The file may be gone, and its folder with it.
			scope = path.Dir(rel)
			for scope != "." {
				if _, err := os.Stat(filepath.Join(folder, filepath.FromSlash(scope))); err == nil {
					break
				}
				scope = path.Dir(scope)
			}
			if overLimit(scope) {
				if _, err := os.Stat(file); err != nil {
					continue
				}
				scope = rel
			}
		}
		scopes = append(scopes, scope)
	}
	slices.Sort(scopes)
	scopes = slices.Compact(scopes)
	all := slices.Clone(scopes)
	scopes = slices.DeleteFunc(scopes, func(scope string) bool {
		return slices.ContainsFunc(all, func(other string) bool { return other != scope && inScope(other, scope) })
	})
	if len(scopes) > scopesChecked {
		more, scopes = len(scopes)-scopesChecked, scopes[:scopesChecked]
	}
	return scopes, more
}

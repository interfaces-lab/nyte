// Package observe checks the folders a run changed once the run has ended,
// and keeps what it finds with the run, for the owner. It asks code.check,
// which asks the language servers and the checkers a folder declares, and
// holds the errors against the last check of the same folders, so that it
// says which are new.
//
// Nothing here reaches an agent. An observation is saved beside the run, in
// no entry, and the owner sends it on or doesn't. A run never waits for it:
// the check starts after the run is saved as ended, one at a time for a
// folder, and gives up after a while.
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
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// Setting is the switch that turns observing off.
	Setting = "agents.observe"

	// within is how long one observation's check may take. One that has not
	// answered by then is ended, and the observation says so.
	within = time.Minute
	// scopeFiles is how many files a language server serves in the widest
	// folder that is checked for one changed file. A package with more is
	// checked by the changed file's own folder, and that by the file.
	scopeFiles = 600
	// scopesChecked is how many scopes one observation checks.
	scopesChecked = 8
	// findingsKept is how many findings an observation lists, and
	// messageKept how many bytes of each one's message.
	findingsKept = 50
	messageKept  = 400
	// baselineKept is how many findings are kept of one scope to compare
	// the next check with. Of a scope with more, the next check calls
	// nothing new: it can't show that what it finds was not among them.
	baselineKept = 500

	noCommands = "the run was not allowed to run commands"
	// notRun is how code.check starts why a checker a folder declares was
	// left out whole, before the reason.
	notRun = "declared in .nyte/code.json, not run: "
)

// Folders is what the observer needs of the workspace.
type Folders interface {
	Snapshot(ctx context.Context, folder string) string
	Changed(ctx context.Context, folder, before, after string) ([]string, error)
	Listed(ctx context.Context, folder string) (files []string, truncated bool, err error)
	Unsaved() []string
}

type Options struct {
	Store   *store.Store
	Folders Folders
	// Check is code.check.
	Check api.Method
	// Enabled says whether the owner has observing on.
	Enabled func(ctx context.Context) bool
	// Save keeps an observation with its run.
	Save func(ctx context.Context, run id.Run, observed chats.Observation) error
	// After is how the bound is waited for; time.After when nil.
	After func(time.Duration) <-chan time.Time
	Log   *slog.Logger
}

type Observer struct {
	opts   Options
	ctx    context.Context
	cancel context.CancelFunc
	going  sync.WaitGroup

	mu sync.Mutex
	// lanes has a folder while a check runs for it, with the one that waits.
	lanes   map[string]*lane
	waiting int
	changed chan struct{}
	closed  bool
}

type lane struct{ next *job }

// job is the check after one run. absorbed are the runs that ended in the
// folder while it waited, whose changes it checks with its own.
type job struct {
	ended    chats.Ended
	absorbed []chats.Ended
}

func New(opts Options) *Observer {
	if opts.After == nil {
		opts.After = time.After
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Observer{opts: opts, ctx: ctx, cancel: cancel, lanes: map[string]*lane{}, changed: make(chan struct{})}
}

// Close ends the checks that are going and waits for them. A run they were
// for keeps no observation.
func (o *Observer) Close() {
	o.mu.Lock()
	o.closed = true
	o.mu.Unlock()
	o.cancel()
	o.going.Wait()
}

// Busy counts the runs that wait to be observed or are being, and answers
// with what closes when the count changes.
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

// Ended takes a run that ended. It answers at once: the check runs after any
// that is going for the folder. A run that ends while another waits there
// takes its place and its changes, so one check covers both.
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
			if work, held.next = held.next, nil; work == nil {
				delete(o.lanes, ended.Folder)
			}
			o.mu.Unlock()
		}
	})
}

type gated struct{}

// Declares is what answers with a folder's declarations for code.check,
// which uses none of them when the observer asks on behalf of a run that was
// not allowed to run commands: a declared checker runs the repository's
// code, the scripts the run just edited among it, and so does the script a
// declared provider is started under. Such a check names each checker as
// not run, and says of a provider that it was started without what the
// folder declares for it.
func Declares(declares func(ctx context.Context, folder string) (code.Declared, error)) func(ctx context.Context, folder string) (code.Declared, error) {
	return func(ctx context.Context, folder string) (code.Declared, error) {
		declared, err := declares(ctx, folder)
		if why, ok := ctx.Value(gated{}).(string); ok && err == nil && declared.Unused == "" && len(declared.Checkers)+len(declared.Providers) > 0 {
			declared.Unused = why
		}
		return declared, err
	}
}

// Starts is what answers with how a folder has its language servers
// started, for the language servers, which start each as its row has it,
// without what the folder declares, when the observer asks on behalf of a
// run that was not allowed to run commands.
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

// known is a finding as it is held against a later check: by what survives
// an edit above it, so not by its line.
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

// baseline is the errors a check found in one scope of a folder, kept for
// the next check of it. State names the folder as it stood during the check,
// by its snapshot, when it stood still.
type baseline struct {
	At       time.Time `json:"at"`
	Run      id.Run    `json:"run"`
	State    string    `json:"state,omitzero"`
	Findings []known   `json:"findings"`
	// Over says the scope had more findings than are kept.
	Over bool `json:"over,omitzero"`
}

func baselineName(folder, scope string) string { return "observed " + folder + "\x00" + scope }

// inScope says whether a path is the scope or under it.
func inScope(scope, rel string) bool {
	return scope == "." || rel == scope || strings.HasPrefix(rel, scope+"/")
}

// earlier reads what the last check that covered a scope found in it: the
// newest among the scope's own and those of the folders it is in.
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

// observable reads a run that ended, and says whether it is one to observe.
// A subagent a call of its parent's run waits on is not: what it changed, it
// changed while that run was going, and that run's check covers it. A side
// chat only reads, and a compaction changes no file.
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

func (o *Observer) observe(work *job) error {
	ctx := o.ctx
	if !o.opts.Enabled(ctx) {
		return nil
	}
	// The check is the last run's that is observed, and covers the others.
	type observedRun struct {
		run   store.Run
		ended chats.Ended
	}
	var runs []observedRun
	for _, ended := range append(slices.Clip(work.absorbed), work.ended) {
		run, observable, err := o.observable(ended)
		if err != nil {
			return err
		}
		if observable {
			runs = append(runs, observedRun{run, ended})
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
	changed, err := o.changes(ctx, run, ended, listed)
	if err != nil {
		return err
	}
	for _, before := range absorbed {
		// A run that waited is checked with this one. It says so, when it
		// changed a file itself.
		its, err := o.changes(ctx, before.run, before.ended, listed)
		if err != nil || len(its) == 0 {
			continue
		}
		changed = append(changed, its...)
		err = o.opts.Save(ctx, before.run.ID, chats.Observation{
			State: chats.ObservedUnfinished, Reason: "a later run ended in this folder before the check started, and its check covers these changes too",
			At: time.Now().UTC(), Changed: len(its), Scopes: []chats.ObservedScope{}, Findings: []chats.ObservedFinding{},
		})
		if err != nil {
			return err
		}
	}
	slices.Sort(changed)
	changed = slices.Compact(changed)
	if len(changed) == 0 {
		return nil
	}
	scopes, more := scopesOf(folder, listed, changed)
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

	// The folder is named before the check and after it. Where the two
	// names are one, what was found is of that folder and no other.
	stood := o.opts.Folders.Snapshot(ctx, folder)
	checking, stop := context.WithCancel(ctx)
	defer stop()
	if slices.ContainsFunc(runs, func(observed observedRun) bool { return !observed.ended.Shell }) {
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
	// ask checks paths. over says the observation ended there, and was
	// saved as it ended: the check ran out of time, or could not be made.
	ask := func(paths []string) (found checked, over bool, err error) {
		answer, err := o.opts.Check.Ask(checking, api.Owner{}, map[string]any{"folder": folder, "paths": paths, "severity": "error"})
		observed.At = time.Now().UTC()
		select {
		case <-lapsed:
			observed.State, observed.Reason = chats.ObservedUnfinished, fmt.Sprintf("the check did not end within %d s", int(within.Seconds()))
			return found, true, o.opts.Save(ctx, ended.Run, observed)
		default:
		}
		if ctx.Err() != nil {
			return found, true, ctx.Err()
		}
		if failure, ok := errors.AsType[*api.Error](err); ok {
			observed.State, observed.Reason = chats.ObservedUnavailable, failure.Message
			return found, true, o.opts.Save(ctx, ended.Run, observed)
		}
		if err != nil {
			return found, true, err
		}
		err = json.Unmarshal(answer, &found)
		return found, false, err
	}
	found, over, err := ask(scopes)
	if over || err != nil {
		return err
	}
	observed.Answer = &chats.ObservedAnswer{State: string(found.Answer.State), Provider: found.Answer.Provider, Checked: found.Answer.Checked, Reason: found.Answer.Reason, Declared: found.Answer.Declared}
	for _, left := range found.Answer.Unchecked {
		observed.Answer.Unchecked = append(observed.Answer.Unchecked, chats.ObservedUnchecked{What: left.What, Why: left.Why})
	}
	if more > 0 {
		observed.Answer.State = string(code.Partial)
		observed.Answer.Unchecked = append(observed.Answer.Unchecked, chats.ObservedUnchecked{What: fmt.Sprintf("%d more folders with changed files", more), Why: fmt.Sprintf("over the %d an observation checks", scopesChecked)})
	}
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
	var (
		shown []chats.ObservedFinding
		kept  = make([]baseline, len(scopes))
		gone  = make([][]known, len(scopes))
	)
	for i, scope := range scopes {
		before := befores[i]
		kept[i] = baseline{At: observed.At, Run: ended.Run, Findings: []known{}}
		had := map[string][]known{}
		if before != nil {
			for _, k := range before.Findings {
				had[k.key()] = append(had[k.key()], k)
			}
		}
		for _, d := range found.Diagnostics {
			// A finding is in the one scope that holds its file: no scope
			// is inside another.
			if !inScope(scope, d.Path) {
				continue
			}
			k := knownFrom(d)
			kept[i].Findings = append(kept[i].Findings, k)
			status := chats.FindingPresent
			switch {
			case before == nil:
				observed.Counts.Present++
			case len(had[k.key()]) > 0:
				had[k.key()] = had[k.key()][1:]
				observed.Counts.Unchanged++
				continue
			case before.Over:
				// It may be one of those that were not kept.
				observed.Counts.Unchanged++
				continue
			default:
				status = chats.FindingNew
				observed.Counts.New++
			}
			message := d.Message
			for len(message) > messageKept {
				message = message[:len(message)-1]
			}
			shown = append(shown, chats.ObservedFinding{
				Path: d.Path, Line: d.Line, Column: d.Column, Text: d.Text, Code: d.Code, Source: d.Source,
				Message: strings.ToValidUTF8(message, ""), Checkers: d.Checkers, Scope: scope, Status: status,
			})
		}
		for _, key := range slices.Sorted(maps.Keys(had)) {
			gone[i] = append(gone[i], had[key]...)
		}
	}

	// A finding the check before had that is gone was fixed only if each
	// checker that found it ran again over its file. The answer for a folder
	// does not say which files a checker covered, so each is asked by name
	// about the files of what it found, and its count says whether it covered
	// them all. A checker the folder declares that was left out whole says
	// nothing of what the others found.
	there := func(k known) bool {
		_, err := os.Stat(filepath.Join(folder, filepath.FromSlash(k.Path)))
		return err == nil
	}
	again := map[string][]string{}
	for _, k := range slices.Concat(gone...) {
		if !there(k) {
			continue
		}
		for _, checker := range k.Checkers {
			again[checker] = append(again[checker], k.Path)
		}
	}
	tally := func(diagnostics []code.Diagnostic) map[string]int {
		counts := map[string]int{}
		for _, d := range diagnostics {
			counts[knownFrom(d).key()]++
		}
		return counts
	}
	// missed counts the findings the check of the folder did not have and the
	// one by name did.
	covered, missed, had := map[string]bool{}, map[string]int{}, tally(found.Diagnostics)
	for _, checker := range slices.Sorted(maps.Keys(again)) {
		files := slices.Compact(slices.Sorted(slices.Values(again[checker])))
		named, over, err := ask(files)
		if over || err != nil {
			return err
		}
		covered[checker] = slices.Contains(named.Checkers, code.Checker{Name: checker, Files: len(files)}) &&
			!slices.ContainsFunc(named.Answer.Unchecked, func(left code.Unchecked) bool { return !strings.HasPrefix(left.Why, notRun) })
		for key, n := range tally(named.Diagnostics) {
			missed[key] = max(missed[key], n-had[key])
		}
	}
	for i, lost := range gone {
		for _, k := range lost {
			if missed[k.key()] > 0 {
				missed[k.key()]--
				observed.Counts.Unchanged++
			} else if !there(k) || !slices.ContainsFunc(k.Checkers, func(checker string) bool { return !covered[checker] }) {
				observed.Counts.Fixed++
				continue
			}
			// It is not known to be gone, so it is kept to compare with.
			kept[i].Findings = append(kept[i].Findings, k)
		}
	}

	still := o.opts.Folders.Snapshot(ctx, folder)
	if stood != still || slices.ContainsFunc(o.opts.Folders.Unsaved(), func(file string) bool { return strings.HasPrefix(file, folder+string(filepath.Separator)) }) {
		stood = ""
	}
	for i := range scopes {
		kept[i].State = stood
		switch before := befores[i]; {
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
		for i, scope := range scopes {
			if len(kept[i].Findings) > baselineKept {
				kept[i].Findings, kept[i].Over = kept[i].Findings[:baselineKept], true
			}
			if err := store.PutSetting(ctx, tx, baselineName(folder, scope), kept[i]); err != nil {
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

// changes lists the files under the folder that changed while a run was
// going, relative to the folder, with slashes. In a repository they are the
// files that differ between the snapshots taken as the run started and as
// it ended. Elsewhere, and for a run without both, they are the files
// written since the run was made, and a file of each folder that gained or
// lost one since, by their modification times. The files the run's edit
// tool wrote are among them either way.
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
	// A folder's own time moves when a file in it is made, removed or
	// renamed. A file removed is in no listing, so one a server serves that
	// is still in the folder stands for it.
	for _, rel := range listed {
		if slices.Contains(folders, path.Dir(rel)) && !strings.HasSuffix(rel, "/") && language.Named(rel) != "" {
			changed = append(changed, rel)
			folders = slices.DeleteFunc(folders, func(folder string) bool { return folder == path.Dir(rel) })
		}
	}
	return changed, nil
}

// scopesOf is what is checked for the files that changed: for each one a
// language server serves, the package it is in, which is the nearest folder
// with one of that server's markers, so that a file of the package that uses
// what changed is checked too. A package with more than scopeFiles files is
// too much to check after every run: the changed file's own folder is
// checked then, and where that has too many, the file. more counts the
// scopes past scopesChecked, which are left out.
func scopesOf(folder string, listed, changed []string) (scopes []string, more int) {
	serves := func(scope string) int {
		n := 0
		for _, rel := range listed {
			if !strings.HasSuffix(rel, "/") && inScope(scope, rel) && language.Named(rel) != "" {
				n++
			}
		}
		return n
	}
	for _, rel := range changed {
		file := filepath.Join(folder, filepath.FromSlash(rel))
		marked := language.Marked(folder, file)
		if marked == "" {
			continue
		}
		within, _ := filepath.Rel(folder, marked)
		scope := filepath.ToSlash(within)
		if serves(scope) > scopeFiles {
			// The file may be gone, and its folder with it.
			scope = path.Dir(rel)
			for scope != "." {
				if _, err := os.Stat(filepath.Join(folder, filepath.FromSlash(scope))); err == nil {
					break
				}
				scope = path.Dir(scope)
			}
			if serves(scope) > scopeFiles {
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
	// A scope inside another is checked with it.
	all := slices.Clone(scopes)
	scopes = slices.DeleteFunc(scopes, func(scope string) bool {
		return slices.ContainsFunc(all, func(other string) bool { return other != scope && inScope(other, scope) })
	})
	if len(scopes) > scopesChecked {
		more, scopes = len(scopes)-scopesChecked, scopes[:scopesChecked]
	}
	return scopes, more
}

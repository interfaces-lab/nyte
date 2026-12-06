package workspace

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

// Outcome is how a push ended. A push whose record has none was cut short,
// and nothing here knows whether the remote took it.
type Outcome string

const (
	OutcomePushed   Outcome = "pushed"
	OutcomeUpToDate Outcome = "up_to_date"
	OutcomeRejected Outcome = "rejected"
	OutcomeFailed   Outcome = "failed"
	OutcomeUnknown  Outcome = "unknown"
)

func (Outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OutcomePushed, OutcomeUpToDate, OutcomeRejected, OutcomeFailed, OutcomeUnknown}}
}

type pushParams struct {
	api.Object

	Folder string  `json:"folder"`
	ID     id.Push `json:"id"`
}

// Push is one push as the journal records it: first what it meant to do,
// then how it ended. Old is what the remote was believed to hold, and New
// the commit sent.
type Push struct {
	api.Object

	ID      id.Push `json:"id"`
	Root    string  `json:"root"`
	Branch  string  `json:"branch"`
	Remote  string  `json:"remote"`
	Ref     string  `json:"ref"`
	Old     string  `json:"old,omitzero"`
	New     string  `json:"new"`
	Outcome Outcome `json:"outcome,omitzero"`
	Detail  string  `json:"detail,omitzero"`
}

// journal is the file of pushes: one JSON line when a push is about to
// start and one when it has ended, each on disk before the next step. It is
// what lets a push be answered after a crash without being sent again.
type journal struct {
	mu      sync.Mutex
	file    *os.File
	records map[id.Push]Push

	// running has the pushes git is working on now, so a second call with
	// the same ID can't reach the remote too.
	running map[id.Push]struct{}
}

func (w *Workspace) push(ctx context.Context, _ api.Owner, p pushParams) (Push, error) {
	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return Push{}, err
	}

	pushes, err := w.journal()
	if err != nil {
		return Push{}, err
	}

	record, sent, err := pushes.begin(p.ID)
	if err != nil {
		return Push{}, err
	}

	defer pushes.end(p.ID)

	if sent && record.Root != repo.root {
		return Push{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a push from %s; make a new ID for each push", p.ID, record.Root)}
	}

	if sent && record.Outcome != "" {
		return record, nil
	}

	if sent {
		return reconcile(ctx, pushes, record)
	}

	held, _, err := repo.current(ctx)
	if err != nil {
		return Push{}, err
	}

	if record, err = intend(ctx, repo, held, p); err != nil {
		return Push{}, err
	}

	if saveErr := pushes.append(record); saveErr != nil {
		return Push{}, saveErr
	}

	exit, err := startGit(ctx, record.Root, "push", "--porcelain", record.Remote, record.New+":"+record.Ref)
	if err != nil {
		return Push{}, err
	}

	// A push that was cut off keeps its record open: the remote may or may
	// not have it, and the same ID asks the remote next time.
	if exit.Killed {
		return Push{}, ctx.Err()
	}

	record.Outcome, record.Detail = readPush(exit.Output, record.Ref)

	if saveErr := pushes.append(record); saveErr != nil {
		return Push{}, saveErr
	}

	// A branch that followed nothing follows the ref it was pushed to. A
	// failure leaves it without an upstream, which the next status shows.
	if (record.Outcome == OutcomePushed || record.Outcome == OutcomeUpToDate) && held.repository.Upstream == nil {
		_, _ = runGit(ctx, repo, "branch", "-q", "--set-upstream-to="+record.Remote+"/"+strings.TrimPrefix(record.Ref, "refs/heads/"), record.Branch)
	}

	_, err = repo.settle(ctx)

	return record, err
}

// intend works out what a push would do: which branch, to which ref of
// which remote, sending which commit over which.
func intend(ctx context.Context, repo *repository, held *status, p pushParams) (Push, error) {
	head := held.repository

	if head.Branch == "" || head.Head == "" {
		return Push{}, &api.Error{Code: api.CodeConflict, Message: "HEAD is on no branch with a commit, so there is nothing to push"}
	}

	record := Push{ID: p.ID, Root: repo.root, Branch: head.Branch, New: head.Head}

	out, err := ask(ctx, repo.root, repo.env, nil, "for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)", "refs/heads/"+head.Branch)
	if err != nil {
		return Push{}, err
	}

	upstream := strings.SplitN(strings.TrimSuffix(string(out), "\n"), "\x00", 3)

	// A branch that follows a branch of a remote pushes there. One that
	// follows nothing, or a local branch, goes to a remote under its own name.
	if len(upstream) == 3 && upstream[0] != "" && upstream[0] != "." {
		record.Remote, record.Ref = upstream[0], upstream[1]

		// The remote-tracking ref says what the remote had when last asked.
		if old, unknown := ask(ctx, repo.root, repo.env, nil, "rev-parse", "--verify", "--quiet", "--end-of-options", upstream[2]); unknown == nil {
			record.Old = strings.TrimSpace(string(old))
		}

		return record, nil
	}

	remotes, err := repo.remotes(ctx)
	if err != nil {
		return Push{}, err
	}

	record.Remote, record.Ref = "origin", "refs/heads/"+head.Branch

	if len(remotes) == 1 {
		record.Remote = remotes[0]
	}

	return record, nil
}

// readPush reads what git push --porcelain printed for the one ref pushed:
// a line of flag, from:to and summary, separated by tabs.
func readPush(output, ref string) (Outcome, string) {
	for line := range strings.Lines(output) {
		flag, rest, found := strings.Cut(strings.TrimRight(line, "\n"), "\t")
		if !found || len(flag) != 1 {
			continue
		}

		refs, summary, _ := strings.Cut(rest, "\t")

		if _, to, _ := strings.Cut(refs, ":"); to != ref {
			continue
		}

		switch flag {
		case "=":
			return OutcomeUpToDate, ""
		case "!":
			return OutcomeRejected, summary
		case " ", "*", "+":
			return OutcomePushed, summary
		}
	}

	return OutcomeFailed, strings.TrimSpace(output)
}

// reconcile settles a push whose record has no outcome, by asking the
// remote what it holds. It never pushes.
func reconcile(ctx context.Context, pushes *journal, record Push) (Push, error) {
	exit, err := startGit(ctx, record.Root, "ls-remote", record.Remote, record.Ref)
	if err != nil {
		return Push{}, err
	}

	if exit.Killed {
		return Push{}, ctx.Err()
	}

	unknown := record
	unknown.Outcome = OutcomeUnknown

	if exit.Code != 0 {
		unknown.Detail = "the remote couldn't be asked: " + strings.TrimSpace(exit.Output)

		return unknown, nil
	}

	holds := ""

	for line := range strings.Lines(exit.Output) {
		if hash, ref, found := strings.Cut(strings.TrimSpace(line), "\t"); found && ref == record.Ref {
			holds = hash
		}
	}

	switch holds {
	case record.New:
		record.Outcome, record.Detail = OutcomePushed, "the server stopped during the push; the remote has the commit"
	case record.Old:
		record.Outcome, record.Detail = OutcomeFailed, "the server stopped during the push, and it never reached the remote"
	default:
		unknown.Detail = "the server stopped during the push, and the remote now has " + cmp.Or(holds, "no such branch")

		return unknown, nil
	}

	return record, pushes.append(record)
}

// journal opens the journal the first time a push needs it.
func (w *Workspace) journal() (*journal, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.pushes != nil {
		return w.pushes, nil
	}

	if err := os.MkdirAll(w.dir, 0o700); err != nil {
		return nil, err
	}

	file, err := os.OpenFile(filepath.Join(w.dir, "pushes.jsonl"), os.O_CREATE|os.O_RDWR|os.O_APPEND, 0o600)
	if err != nil {
		return nil, err
	}

	opened := &journal{file: file, records: map[id.Push]Push{}, running: map[id.Push]struct{}{}}

	lines := bufio.NewScanner(file)

	for lines.Scan() {
		var record Push

		// A line cut short by a crash is the last one, and the push it began
		// never started: its intent wasn't on disk.
		if err := json.Unmarshal(bytes.TrimSpace(lines.Bytes()), &record); err != nil {
			continue
		}

		opened.records[record.ID] = record
	}

	if err := lines.Err(); err != nil {
		return nil, errors.Join(err, file.Close())
	}

	w.pushes = opened

	return opened, nil
}

// begin takes a push's ID for one call and returns what the journal has for
// it. While git is working on a push, a second call with its ID is refused.
func (j *journal) begin(push id.Push) (Push, bool, error) {
	j.mu.Lock()
	defer j.mu.Unlock()

	if _, running := j.running[push]; running {
		return Push{}, false, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("push %s is still running; wait for it to answer", push)}
	}

	j.running[push] = struct{}{}

	record, sent := j.records[push]

	return record, sent, nil
}

func (j *journal) end(push id.Push) {
	j.mu.Lock()
	defer j.mu.Unlock()

	delete(j.running, push)
}

// append records a push and returns once the record is on the disk.
func (j *journal) append(record Push) error {
	line, err := json.Marshal(record)
	if err != nil {
		return err
	}

	j.mu.Lock()
	defer j.mu.Unlock()

	if _, err := j.file.Write(append(line, '\n')); err != nil {
		return err
	}

	if err := j.file.Sync(); err != nil {
		return err
	}

	j.records[record.ID] = record

	return nil
}

func (j *journal) close() error {
	return j.file.Close()
}

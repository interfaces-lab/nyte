package workspace

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

// Outcome says how a push ended.
type Outcome string

// The outcomes of a push. A push cut short, as by a restart, has no outcome
// until the same call asks the remote. It is unknown when the remote can't be
// asked, or holds neither the old commit nor the new one.
const (
	OutcomePushed   Outcome = "pushed"
	OutcomeUpToDate Outcome = "up_to_date"
	OutcomeRejected Outcome = "rejected"
	OutcomeFailed   Outcome = "failed"
	OutcomeUnknown  Outcome = "unknown"
)

// JSONSchema returns the JSON Schema the API checks an Outcome against.
func (Outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OutcomePushed, OutcomeUpToDate, OutcomeRejected, OutcomeFailed, OutcomeUnknown}}
}

// Push is a push of a branch, as git.push answers. It is recorded before it
// starts, so a push is made once even when the call is sent again.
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

type (
	pushParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		ID     id.Push  `json:"id"`
	}
	journal struct {
		mu      sync.Mutex
		file    *os.File
		records map[id.Push]Push
		running map[id.Push]struct{}
	}
)

func (w *Workspace) push(ctx context.Context, _ api.Owner, p pushParams) (Push, error) {
	return withRepo(ctx, w, string(p.Folder), func(repo *repository) (Push, error) {
		pushes, err := w.journal()
		if err != nil {
			return Push{}, err
		}
		pushes.mu.Lock()
		if _, running := pushes.running[p.ID]; running {
			pushes.mu.Unlock()
			return Push{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("push %s is still running; wait for it to answer", p.ID)}
		}
		pushes.running[p.ID] = struct{}{}
		record, sent := pushes.records[p.ID]
		pushes.mu.Unlock()
		defer func() {
			pushes.mu.Lock()
			delete(pushes.running, p.ID)
			pushes.mu.Unlock()
		}()
		if sent {
			if record.Root != repo.root {
				return Push{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a push from %s; make a new ID for each push", p.ID, record.Root)}
			}
			if record.Outcome != "" {
				return record, nil
			}
			exit, err := startGit(ctx, record.Root, "ls-remote", record.Remote, record.Ref)
			if err != nil {
				return Push{}, err
			}
			if exit.Code != 0 {
				record.Outcome, record.Detail = OutcomeUnknown, "the remote couldn't be asked: "+strings.TrimSpace(exit.Output)
				return record, nil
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
				record.Outcome, record.Detail = OutcomeUnknown, "the server stopped during the push, and the remote now has "+cmp.Or(holds, "no such branch")
				return record, nil
			}
			return record, pushes.append(record)
		}
		st, _, err := repo.current(ctx)
		if err != nil {
			return Push{}, err
		}
		head := st.repository
		if head.Branch == "" || head.Head == "" {
			return Push{}, &api.Error{Code: api.CodeConflict, Message: "HEAD is on no branch with a commit, so there is nothing to push"}
		}
		record = Push{ID: p.ID, Root: repo.root, Branch: head.Branch, New: head.Head, Remote: "origin", Ref: "refs/heads/" + head.Branch}
		out, err := repo.git(ctx, "for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)", record.Ref)
		if err != nil {
			return Push{}, err
		}
		upstream := strings.SplitN(strings.TrimSuffix(string(out), "\n"), "\x00", 3)
		if len(upstream) == 3 && upstream[0] != "" && upstream[0] != "." {
			record.Remote, record.Ref = upstream[0], upstream[1]
			if old, unknown := repo.git(ctx, "rev-parse", "--verify", "--quiet", "--end-of-options", upstream[2]); unknown == nil {
				record.Old = strings.TrimSpace(string(old))
			}
		} else if remotes, err := repo.remotes(ctx); err != nil {
			return Push{}, err
		} else if len(remotes) == 1 {
			record.Remote = remotes[0]
		}
		if err := pushes.append(record); err != nil {
			return Push{}, err
		}
		exit, err := startGit(ctx, record.Root, "push", "--porcelain", record.Remote, record.New+":"+record.Ref)
		if err != nil {
			return Push{}, err
		}
		record.Outcome, record.Detail = OutcomeFailed, strings.TrimSpace(exit.Output)
		for line := range strings.Lines(exit.Output) {
			flag, rest, found := strings.Cut(strings.TrimRight(line, "\n"), "\t")
			refs, summary, _ := strings.Cut(rest, "\t")
			if _, to, _ := strings.Cut(refs, ":"); !found || len(flag) != 1 || to != record.Ref {
				continue
			}
			switch flag {
			case "=":
				record.Outcome, record.Detail = OutcomeUpToDate, ""
			case "!":
				record.Outcome, record.Detail = OutcomeRejected, summary
			case " ", "*", "+":
				record.Outcome, record.Detail = OutcomePushed, summary
			default:
				continue
			}
			break
		}
		if err := pushes.append(record); err != nil {
			return Push{}, err
		}
		if (record.Outcome == OutcomePushed || record.Outcome == OutcomeUpToDate) && head.Upstream == nil {
			_, _ = runGit(ctx, repo.root, "branch", "-q", "--set-upstream-to="+record.Remote+"/"+strings.TrimPrefix(record.Ref, "refs/heads/"), record.Branch)
		}
		_, err = repo.settle(ctx)
		return record, err
	})
}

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
	for lines := bufio.NewReader(file); ; {
		line, err := lines.ReadBytes('\n')
		var record Push
		if json.Unmarshal(bytes.TrimSpace(line), &record) == nil {
			opened.records[record.ID] = record
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return nil, errors.Join(err, file.Close())
		}
	}
	w.pushes = opened
	return opened, nil
}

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

func (j *journal) close() error { return j.file.Close() }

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

	"github.com/interfaces-lab/nyte/server/abs"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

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
		record, sent, done, err := pushes.begin(p.ID)
		if err != nil {
			return Push{}, err
		}
		defer done()
		if sent {
			if record.Root != repo.root {
				return Push{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a push from %s; make a new ID for each push", p.ID, record.Root)}
			}
			if record.Outcome != "" {
				return record, nil
			}
			exit, runErr := startGit(ctx, record.Root, "ls-remote", record.Remote, record.Ref)
			if runErr != nil {
				return Push{}, runErr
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
		held, _, err := repo.current(ctx)
		if err != nil {
			return Push{}, err
		}
		head := held.repository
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
		} else if remotes, remErr := repo.remotes(ctx); remErr != nil {
			return Push{}, remErr
		} else if len(remotes) == 1 {
			record.Remote = remotes[0]
		}
		if saveErr := pushes.append(record); saveErr != nil {
			return Push{}, saveErr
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
		if saveErr := pushes.append(record); saveErr != nil {
			return Push{}, saveErr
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
		line, readErr := lines.ReadBytes('\n')
		var record Push
		if json.Unmarshal(bytes.TrimSpace(line), &record) == nil {
			opened.records[record.ID] = record
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			return nil, errors.Join(readErr, file.Close())
		}
	}
	w.pushes = opened
	return opened, nil
}

func (j *journal) begin(push id.Push) (Push, bool, func(), error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if _, running := j.running[push]; running {
		return Push{}, false, nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("push %s is still running; wait for it to answer", push)}
	}
	j.running[push] = struct{}{}
	record, sent := j.records[push]
	return record, sent, func() {
		j.mu.Lock()
		delete(j.running, push)
		j.mu.Unlock()
	}, nil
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

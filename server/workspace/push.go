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
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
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
		Folder      abs.Path `json:"folder"`
		ID          id.Push  `json:"id"`
		PullRequest string   `json:"pull_request,omitzero"`
	}
	checkPushParams struct {
		api.Object
		Folder      abs.Path `json:"folder"`
		PullRequest string   `json:"pull_request"`
	}
	checkedPush struct {
		api.Object
		Remote string `json:"remote"`
		Ref    string `json:"ref"`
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
			if err := repo.settlePush(ctx, &record); err != nil || record.Outcome == OutcomeUnknown {
				return record, err
			}
			return record, pushes.append(record)
		}
		record, tracked, err := repo.target(ctx, p.PullRequest)
		if err != nil {
			return Push{}, err
		}
		if record.Branch == "" || record.New == "" {
			return Push{}, &api.Error{Code: api.CodeConflict, Message: "HEAD is on no branch with a commit, so there is nothing to push"}
		}
		record.ID = p.ID
		if err := pushes.append(record); err != nil {
			return Push{}, err
		}
		exit, err := repo.start(ctx, "push", "--porcelain", record.Remote, record.New+":"+record.Ref)
		if err != nil {
			return Push{}, err
		}
		addresses, err := repo.addresses(ctx, record.Remote)
		if err != nil {
			return Push{}, err
		}
		record.Outcome, record.Detail = pushed(exit, record.Ref, addresses)
		if err := pushes.append(record); err != nil {
			return Push{}, err
		}
		if (record.Outcome == OutcomePushed || record.Outcome == OutcomeUpToDate) && !tracked {
			_, _ = repo.run(ctx, "branch", "-q", "--set-upstream-to="+record.Remote+"/"+strings.TrimPrefix(record.Ref, "refs/heads/"), record.Branch)
		}
		_, err = repo.settle(ctx)
		return record, err
	})
}

func (w *Workspace) checkPush(ctx context.Context, _ api.Owner, p checkPushParams) (checkedPush, error) {
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (checkedPush, error) {
		push, _, err := r.target(ctx, p.PullRequest)
		return checkedPush{Remote: push.Remote, Ref: push.Ref}, err
	})
}

// target answers what a push would send and where, and whether the branch has
// an upstream. For a pull request it refuses any branch but the one asked for.
func (r *repository) target(ctx context.Context, pullRequest string) (Push, bool, error) {
	r.stream.Flush()
	st, _, err := r.current(ctx)
	if err != nil {
		return Push{}, false, err
	}
	head := st.repository
	if pullRequest != "" && head.Branch != pullRequest {
		return Push{}, false, &api.Error{Code: api.CodeConflict, Message: pullRequest + " is no longer checked out."}
	}
	push, tracks, err := r.destination(ctx, head)
	if err != nil {
		return Push{}, false, err
	}
	if err := r.reaches(ctx, push.Remote); err != nil {
		return Push{}, false, err
	}
	if pullRequest != "" {
		if err := r.ownBranch(ctx, push); err != nil {
			return Push{}, false, err
		}
	}
	return push, tracks, nil
}

// destination is where a branch is pushed to, and whether it has an upstream.
func (r *repository) destination(ctx context.Context, head Repository) (Push, bool, error) {
	push := Push{Root: r.root, Branch: head.Branch, New: head.Head, Remote: "origin", Ref: "refs/heads/" + head.Branch}
	out, err := r.git(ctx, "for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)", push.Ref)
	if err != nil {
		return Push{}, false, err
	}
	tracks := head.Upstream != nil
	upstream := strings.SplitN(strings.TrimSuffix(string(out), "\n"), "\x00", 3)
	if len(upstream) == 3 && upstream[0] != "" && upstream[0] != "." {
		push.Remote, push.Ref = upstream[0], upstream[1]
		if old, unknown := r.git(ctx, "rev-parse", "--verify", "--quiet", "--end-of-options", upstream[2]); unknown == nil {
			push.Old = strings.TrimSpace(string(old))
		}
	} else if remote, ref := r.setting(ctx, "branch."+head.Branch+".remote"), r.setting(ctx, "branch."+head.Branch+".merge"); remote != "" && remote != "." && ref != "" {
		// Git names no upstream for an address, or for a branch that isn't fetched.
		push.Remote, push.Ref, tracks = remote, ref, true
	} else if remotes, err := r.remotes(ctx); err != nil {
		return Push{}, false, err
	} else if len(remotes) == 1 {
		push.Remote = remotes[0]
	}
	return push, tracks, nil
}

// setting is a setting's last value, or nothing.
func (r *repository) setting(ctx context.Context, name string) string {
	out, _ := r.git(ctx, "config", "--get", name)
	return strings.TrimSuffix(string(out), "\n")
}

// reaches refuses a push that would start a program of the folder's: a hook, the
// repository's own way to connect, or, in a repository on this machine, its hooks.
func (r *repository) reaches(ctx context.Context, remote string) error {
	if err := r.allowed(ctx, "push"); err != nil {
		return err
	}
	g, err := guardFor(r.w.guarded(ctx), r.root, nil, []string{"push"})
	if err != nil || g.from == nil {
		return err
	}
	near, err := r.near(ctx, remote)
	if err != nil {
		return err
	}
	if near != "" {
		return waitsForTrust("the hooks of " + near)
	}
	return nil
}

// near is the first address on this machine that a push to a remote goes to, or
// nothing.
func (r *repository) near(ctx context.Context, remote string) (string, error) {
	addresses, err := r.addresses(ctx, remote)
	if err != nil {
		return "", err
	}
	for _, address := range addresses {
		if onThisMachine(address.shown) {
			return address.shown, nil
		}
	}
	return "", nil
}

// onThisMachine tells a path from host:path as git does.
func onThisMachine(address string) bool {
	host, _, remote := strings.Cut(address, ":")
	return strings.HasPrefix(address, "file://") || !remote || strings.Contains(host, "/")
}

// ownBranch refuses a push for a pull request to any branch but its own. It
// asks the remote for its default branch, since the one a clone recorded can
// be missing or old, and asks each address the push goes to.
func (r *repository) ownBranch(ctx context.Context, push Push) error {
	refused := func(format string, args ...any) error {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf(format, args...)}
	}
	if push.Ref != "refs/heads/"+push.Branch {
		return refused("%s tracks %s/%s, so a pull request would push to that branch. Run git branch --unset-upstream to give %[1]s a branch of its own.", push.Branch, withoutUser(push.Remote), strings.TrimPrefix(push.Ref, "refs/heads/"))
	}
	addresses, err := r.addresses(ctx, push.Remote)
	if err != nil {
		return err
	}
	for _, address := range addresses {
		if address.ask == "" {
			return refused("Git's insteadOf settings lead from %s to another repository, so Nyte can't ask it for its default branch. Push the branch in a terminal.", address.shown)
		}
		out, err := r.run(ctx, "ls-remote", "--symref", "--", address.ask, "HEAD")
		if err != nil {
			return err
		}
		base := ""
		for line := range strings.Lines(out) {
			if ref, named := strings.CutPrefix(line, "ref: "); named {
				base, _, _ = strings.Cut(ref, "\t")
			}
		}
		switch base {
		case "":
			return refused("%s doesn't say which branch is its default.", withoutUser(push.Remote))
		case push.Ref:
			return refused("%s is the default branch of %s. Create a branch to open a pull request.", push.Branch, withoutUser(push.Remote))
		}
	}
	return nil
}

// address is one place a remote's pushes go, as git prints it and as git is
// asked about it. ask is empty when git would ask another repository.
type address struct{ shown, ask string }

func (r *repository) addresses(ctx context.Context, remote string) ([]address, error) {
	named, err := r.rewritten(ctx, remote)
	if err != nil {
		return nil, err
	}
	pushed, err := r.start(ctx, "remote", "get-url", "--push", "--all", remote)
	if err != nil {
		return nil, err
	}
	to := strings.Split(strings.TrimSuffix(pushed.Output, "\n"), "\n")
	if pushed.Code != 0 {
		// A branch can track an address in place of a remote.
		unnamed, err := r.pushedInstead(ctx, remote)
		if err != nil {
			return nil, err
		}
		to = []string{cmp.Or(unnamed, named)}
	}
	var found []address
	for _, to := range to {
		at := address{shown: withoutUser(to)}
		if to == named {
			// The remote's own settings, such as its uploadpack, go with its name.
			at.ask = remote
		} else if again, err := r.rewritten(ctx, to); err != nil {
			return nil, err
		} else if again == to {
			at.ask = to
		}
		found = append(found, at)
	}
	return found, nil
}

// rewritten is the address git would ask for a remote or an address, after the
// owner's insteadOf settings. Git applies them again to an address it printed.
func (r *repository) rewritten(ctx context.Context, address string) (string, error) {
	out, err := r.git(ctx, "ls-remote", "--get-url", "--", address)
	return strings.TrimSuffix(string(out), "\n"), said("ls-remote", err)
}

// pushedInstead is where a push to an address goes by pushInsteadOf, which only
// a push follows, or nothing.
func (r *repository) pushedInstead(ctx context.Context, address string) (string, error) {
	out, err := r.git(ctx, "config", "-z", "--get-regexp", `^url\..*\.pushinsteadof$`)
	if exit, ok := errors.AsType[*gitError](err); ok && exit.code == 1 {
		return "", nil
	}
	if err != nil {
		return "", said("config", err)
	}
	longest, instead := "", ""
	for entry := range strings.SplitSeq(string(out), "\x00") {
		name, prefix, _ := strings.Cut(entry, "\n")
		if len(prefix) > len(longest) && strings.HasPrefix(address, prefix) {
			longest, instead = prefix, strings.TrimSuffix(strings.TrimPrefix(name, "url."), ".pushinsteadof")+address[len(prefix):]
		}
	}
	return instead, nil
}

// withoutUser takes the user and the password out of an address as git does
// where it prints one.
func withoutUser(address string) string {
	user, rest, found := strings.Cut(address, "@")
	if !found {
		return address
	}
	scheme, name, isURL := strings.Cut(user, "://")
	switch {
	case isURL && !strings.Contains(name, "/"):
		return scheme + "://" + rest
	case !isURL && !strings.Contains(user, "/") && strings.Contains(rest, ":"):
		return rest
	}
	return address
}

// pushed reads what git push --porcelain printed for ref. git prints a line for
// each address, but none for one it can't reach, and then it stops.
func pushed(exit supervisor.Exit, ref string, addresses []address) (Outcome, string) {
	outcome, detail, to := Outcome(""), "", ""
	took, refused := map[string]bool{}, map[string]string{}
	for line := range strings.Lines(exit.Output) {
		line = strings.TrimRight(line, "\n")
		if shown, found := strings.CutPrefix(line, "To "); found {
			to = shown
			continue
		}
		flag, rest, found := strings.Cut(line, "\t")
		refs, summary, _ := strings.Cut(rest, "\t")
		if _, target, _ := strings.Cut(refs, ":"); !found || len(flag) != 1 || target != ref {
			continue
		}
		switch flag {
		case "=":
			took[to] = true
			if outcome == "" {
				outcome = OutcomeUpToDate
			}
		case " ", "*", "+":
			took[to] = true
			if outcome == "" || outcome == OutcomeUpToDate {
				outcome, detail = OutcomePushed, summary
			}
		case "!":
			refused[to] = summary
			if outcome != OutcomeRejected {
				outcome, detail = OutcomeRejected, summary
			}
		}
	}
	if outcome == "" || (exit.Code != 0 && outcome != OutcomeRejected) {
		outcome, detail = OutcomeFailed, strings.TrimSpace(exit.Output)
	}
	if len(addresses) < 2 || (outcome != OutcomeRejected && outcome != OutcomeFailed) {
		return outcome, detail
	}
	var said []string
	silent := false
	for _, address := range addresses {
		switch why, no := refused[address.shown]; {
		case no:
			said = append(said, address.shown+" didn't: "+why)
		case took[address.shown]:
			said = append(said, address.shown+" took it")
		default:
			said, silent = append(said, "git reported nothing for "+address.shown), true
		}
	}
	if silent {
		said = append(said, strings.TrimSpace(exit.Output))
	}
	return outcome, strings.Join(said, "\n")
}

// settlePush finds out what became of a push the server stopped during. It is
// known only when every address the push went to holds the same.
func (r *repository) settlePush(ctx context.Context, push *Push) error {
	addresses, err := r.addresses(ctx, push.Remote)
	if err != nil {
		return err
	}
	has, hasNot := 0, 0
	var said []string
	for _, address := range addresses {
		name := "the remote"
		if len(addresses) > 1 {
			name = address.shown
		}
		if address.ask == "" {
			said = append(said, name+" couldn't be asked: Git's insteadOf settings lead from it to another repository")
			continue
		}
		exit, err := r.start(ctx, "ls-remote", "--", address.ask, push.Ref)
		if err != nil {
			return err
		}
		if exit.Code != 0 {
			said = append(said, name+" couldn't be asked: "+strings.TrimSpace(exit.Output))
			continue
		}
		holds := ""
		for line := range strings.Lines(exit.Output) {
			if hash, ref, found := strings.Cut(strings.TrimSpace(line), "\t"); found && ref == push.Ref {
				holds = hash
			}
		}
		switch holds {
		case push.New:
			has++
			said = append(said, name+" has the commit")
			continue
		case push.Old:
			hasNot++
		}
		said = append(said, name+" has "+cmp.Or(holds, "no such branch"))
	}
	switch len(addresses) {
	case has:
		push.Outcome, push.Detail = OutcomePushed, "the server stopped during the push; the remote has the commit"
	case hasNot:
		push.Outcome, push.Detail = OutcomeFailed, "the server stopped during the push, and it never reached the remote"
	default:
		push.Outcome, push.Detail = OutcomeUnknown, "the server stopped during the push\n"+strings.Join(said, "\n")
	}
	return nil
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

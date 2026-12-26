package workspace

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/programs"
)

const (
	ghReadWithin   = 10 * time.Second
	ghCreateWithin = 60 * time.Second
)

type GHState string

const (
	GHReady     GHState = "ready"
	GHMissing   GHState = "missing"
	GHSignedOut GHState = "signed_out"
	GHFailed    GHState = "failed"
)

func (GHState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{GHReady, GHMissing, GHSignedOut, GHFailed}}
}

type CheckState string

const (
	CheckPending CheckState = "pending"
	CheckPassed  CheckState = "passed"
	CheckFailed  CheckState = "failed"
	CheckSkipped CheckState = "skipped"
)

func (CheckState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{CheckPending, CheckPassed, CheckFailed, CheckSkipped}}
}

type PullRequestState string

const (
	PullRequestOpen   PullRequestState = "open"
	PullRequestClosed PullRequestState = "closed"
	PullRequestMerged PullRequestState = "merged"
)

func (PullRequestState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{PullRequestOpen, PullRequestClosed, PullRequestMerged}}
}

type OpenedOutcome string

const (
	OpenedCreated OpenedOutcome = "created"
	OpenedExists  OpenedOutcome = "exists"
)

func (OpenedOutcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OpenedCreated, OpenedExists}}
}

type GitHubRepository struct {
	api.Object
	Owner  string `json:"owner"`
	Name   string `json:"name"`
	Remote string `json:"remote"`
	URL    string `json:"url"`
}

type Check struct {
	api.Object
	Name  string     `json:"name"`
	State CheckState `json:"state"`
	URL   string     `json:"url,omitzero"`
}

type PullRequest struct {
	api.Object
	Number int              `json:"number"`
	Title  string           `json:"title"`
	URL    string           `json:"url"`
	State  PullRequestState `json:"state"`
	Draft  bool             `json:"draft,omitzero"`
	Head   string           `json:"head"`
	Base   string           `json:"base"`
	Checks []Check          `json:"checks"`
}

type GitHub struct {
	api.Object
	GH          GHState           `json:"gh"`
	Login       string            `json:"login,omitzero"`
	Problem     string            `json:"problem,omitzero"`
	Repository  *GitHubRepository `json:"repository,omitzero"`
	PullRequest *PullRequest      `json:"pull_request,omitzero"`
}

type PullRequestOpened struct {
	api.Object
	Outcome OpenedOutcome `json:"outcome"`
	Number  int           `json:"number"`
	URL     string        `json:"url"`
	Title   string        `json:"title,omitzero"`
}

type openParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Branch string   `json:"branch,omitzero"`
	Title  string   `json:"title,omitzero"`
	Body   string   `json:"body,omitzero"`
	Draft  bool     `json:"draft,omitzero"`
}

const (
	ghUpdate      = "Update the GitHub CLI (gh), then try again."
	ghRejected    = "GitHub rejected the GitHub CLI's login. Run gh auth login in a terminal, then try again."
	ghUnreachable = "Couldn't reach GitHub. Try again."
	ghUnread      = "Couldn't read this branch's pull request. Try again."
)

var errUnread = errors.New("gh answered something unreadable")

var (
	scpRemote      = regexp.MustCompile(`(?i)^(?:[^@\s]+@)?github\.com:([^/\s]+)/([^/\s]+?)/?$`)
	repositoryPart = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$`)
	noPullRequest  = regexp.MustCompile(`(?i)no (?:open )?pull requests? found`)
	// pullNumber is what gh pr view reads as a number and not as a branch.
	pullNumber = regexp.MustCompile(`^#?\d+$`)
	oldGH      = regexp.MustCompile(`unknown flag: --(?:json|jq)\b`)
	remoteRank = []string{"upstream", "github", "origin"}
)

type ghExit struct {
	missing bool
	code    int
	stdout  []byte
	stderr  string
}

func gh(ctx context.Context, dir string, within time.Duration, input []byte, args ...string) (ghExit, error) {
	path, err := programs.Find(ctx, "gh", dir)
	if ctx.Err() != nil {
		return ghExit{}, ctx.Err()
	}
	if err != nil {
		return ghExit{missing: true}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, within)
	defer cancel()
	g, err := guardFor(ctx, dir, nil, []string{"remote"})
	if err != nil {
		return ghExit{}, err
	}
	if !g.whole {
		// gh runs git status, only to warn of changes. An empty work tree has no
		// submodule whose status git would ask for.
		none, err := os.MkdirTemp("", "nyte-gh-")
		if err != nil {
			return ghExit{}, err
		}
		defer os.RemoveAll(none)
		g.env = append(g.env, "GIT_WORK_TREE="+none)
	}
	cmd := exec.CommandContext(ctx, path, args...) //nolint:gosec // G204: gh is the one on PATH, and each value the caller gives goes in joined to its flag, so none is read as an option.
	cmd.Dir = dir
	configured, _ := strconv.Atoi(os.Getenv("GIT_CONFIG_COUNT"))
	cmd.Env = append(os.Environ(), fmt.Sprintf("GIT_CONFIG_COUNT=%d", configured+1), fmt.Sprintf("GIT_CONFIG_KEY_%d=core.fsmonitor", configured), fmt.Sprintf("GIT_CONFIG_VALUE_%d=false", configured),
		"GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "GH_SPINNER_DISABLED=1", "GIT_OPTIONAL_LOCKS=0", "GIT_NO_LAZY_FETCH=1", "GIT_TERMINAL_PROMPT=0", "NO_COLOR=1", "LC_ALL=C")
	cmd.Env = append(cmd.Env, g.env...)
	cmd.Stdin = bytes.NewReader(input)
	cmd.WaitDelay = time.Second
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err = cmd.Run()
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && ctx.Err() == nil {
		return ghExit{code: exit.ExitCode(), stdout: stdout.Bytes(), stderr: stderr.String()}, nil
	}
	if err != nil {
		return ghExit{}, err
	}
	return ghExit{stdout: stdout.Bytes(), stderr: stderr.String()}, nil
}

func safeURL(raw string, hosts ...string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || u.Host == "" || (len(hosts) > 0 && !slices.Contains(hosts, u.Hostname())) {
		return ""
	}
	return u.String()
}

func account(ctx context.Context, dir string) (GitHub, error) {
	out, err := gh(ctx, dir, ghReadWithin, nil, "auth", "status", "--hostname", "github.com", "--json", "hosts", "--jq", `[(.hosts["github.com"] // [])[] | {active, state, login}]`)
	switch {
	case err != nil:
		if ctx.Err() != nil {
			return GitHub{}, err
		}
		return GitHub{GH: GHFailed, Problem: ghUnreachable}, nil
	case out.missing:
		return GitHub{GH: GHMissing}, nil
	case out.code != 0 && oldGH.MatchString(out.stderr):
		return GitHub{GH: GHFailed, Problem: ghUpdate}, nil
	case out.code != 0:
		return GitHub{GH: GHFailed, Problem: ghUnreachable}, nil
	}
	type signedIn struct {
		Active bool   `json:"active"`
		State  string `json:"state"`
		Login  string `json:"login"`
	}
	var hosts []signedIn
	if json.Unmarshal(out.stdout, &hosts) != nil {
		return GitHub{GH: GHFailed, Problem: ghUpdate}, nil
	}
	at := slices.IndexFunc(hosts, func(h signedIn) bool { return h.Active })
	switch {
	case at < 0:
		return GitHub{GH: GHSignedOut}, nil
	case hosts[at].State == "error":
		return GitHub{GH: GHFailed, Problem: ghRejected}, nil
	case hosts[at].State != "success":
		return GitHub{GH: GHFailed, Problem: ghUnreachable}, nil
	}
	return GitHub{GH: GHReady, Login: hosts[at].Login}, nil
}

// gitHubRemotes are the repositories the remotes point at, and the owner of the
// one each remote is pushed to, which can be another.
func (r *repository) gitHubRemotes(ctx context.Context) ([]GitHubRepository, map[string]string, error) {
	out, err := r.git(ctx, "remote", "-v")
	if err != nil {
		return nil, nil, err
	}
	var found []GitHubRepository
	pushed := map[string]string{}
	for line := range strings.Lines(string(out)) {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		at, ok := gitHubAt(fields[1])
		if !ok {
			continue
		}
		at.Remote = fields[0]
		if fields[len(fields)-1] == "(push)" {
			if _, first := pushed[at.Remote]; !first {
				pushed[at.Remote] = at.Owner
			}
		} else if !slices.ContainsFunc(found, func(g GitHubRepository) bool { return g.Remote == at.Remote }) {
			found = append(found, at)
		}
	}
	rank := func(g GitHubRepository) int {
		if at := slices.Index(remoteRank, g.Remote); at >= 0 {
			return at
		}
		return len(remoteRank)
	}
	slices.SortStableFunc(found, func(a, b GitHubRepository) int { return rank(a) - rank(b) })
	return found, pushed, nil
}

func gitHubAt(address string) (GitHubRepository, bool) {
	var parts []string
	if scp := scpRemote.FindStringSubmatch(address); scp != nil {
		parts = scp[1:]
	} else if u, err := url.Parse(address); err == nil && strings.EqualFold(u.Hostname(), "github.com") {
		parts = strings.FieldsFunc(u.Path, func(c rune) bool { return c == '/' })
	}
	if len(parts) != 2 {
		return GitHubRepository{}, false
	}
	owner, name := parts[0], parts[1]
	if strings.HasSuffix(strings.ToLower(name), ".git") {
		name = name[:len(name)-len(".git")]
	}
	if !repositoryPart.MatchString(owner) || !repositoryPart.MatchString(name) {
		return GitHubRepository{}, false
	}
	return GitHubRepository{Owner: owner, Name: name, URL: "https://github.com/" + owner + "/" + name}, true
}

func (r *repository) pullHead(ctx context.Context, into GitHubRepository, pushed map[string]string) (string, error) {
	out, err := r.git(ctx, "symbolic-ref", "--quiet", "--short", "HEAD")
	branch := strings.TrimSpace(string(out))
	if _, detached := errors.AsType[*gitError](err); detached || branch == "" {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	tracked := r.setting(ctx, "branch."+branch+".remote")
	owner := pushed[tracked]
	if at, ok := gitHubAt(tracked); ok {
		owner = at.Owner
	}
	if owner == "" || owner == into.Owner {
		return branch, nil
	}
	return owner + ":" + branch, nil
}

func checkState(typename, status, conclusion, state string) CheckState {
	if typename == "StatusContext" {
		switch state {
		case "SUCCESS":
			return CheckPassed
		case "ERROR", "FAILURE":
			return CheckFailed
		}
		return CheckPending
	}
	if status != "COMPLETED" {
		return CheckPending
	}
	switch conclusion {
	case "SUCCESS", "NEUTRAL":
		return CheckPassed
	case "SKIPPED", "STALE":
		return CheckSkipped
	}
	return CheckFailed
}

type readPull struct {
	Number  int    `json:"number"`
	Title   string `json:"title"`
	URL     string `json:"url"`
	State   string `json:"state"`
	IsDraft bool   `json:"isDraft"`
	Head    string `json:"headRefName"`
	Base    string `json:"baseRefName"`
	Rollup  []struct {
		Typename   string `json:"__typename"`
		Name       string `json:"name"`
		Context    string `json:"context"`
		Status     string `json:"status"`
		Conclusion string `json:"conclusion"`
		State      string `json:"state"`
		DetailsURL string `json:"detailsUrl"`
		TargetURL  string `json:"targetUrl"`
	} `json:"statusCheckRollup"`
	Fork bool `json:"isCrossRepository"`
}

const pullFields = "number,title,url,state,isDraft,headRefName,baseRefName,statusCheckRollup"

func pullRequest(ctx context.Context, dir string, into GitHubRepository, head string) (*PullRequest, error) {
	repo := into.Owner + "/" + into.Name
	args := []string{"pr", "view", head, "--repo", repo, "--json", pullFields}
	numbered := pullNumber.MatchString(head)
	if numbered {
		args = []string{"pr", "list", "--head=" + head, "--repo", repo, "--state=all", "--json", pullFields + ",isCrossRepository"}
	}
	out, err := gh(ctx, dir, ghReadWithin, nil, args...)
	if err != nil {
		return nil, err
	}
	if out.code != 0 && noPullRequest.MatchString(out.stderr) {
		return nil, nil
	}
	if out.missing || out.code != 0 {
		return nil, errUnread
	}
	var read readPull
	if numbered {
		var listed []readPull
		if json.Unmarshal(out.stdout, &listed) != nil {
			return nil, errUnread
		}
		// A fork's branch of the same name is another branch.
		listed = slices.DeleteFunc(listed, func(p readPull) bool { return p.Fork })
		if len(listed) == 0 {
			return nil, nil
		}
		// gh lists the newest first, and its own view takes an open one before it.
		read = listed[max(0, slices.IndexFunc(listed, func(p readPull) bool { return p.State == "OPEN" }))]
	} else if json.Unmarshal(out.stdout, &read) != nil {
		return nil, errUnread
	}
	pull := &PullRequest{Number: read.Number, Title: read.Title, URL: safeURL(read.URL, "github.com"), State: PullRequestState(strings.ToLower(read.State)), Draft: read.IsDraft, Head: read.Head, Base: read.Base, Checks: []Check{}}
	if pull.Number < 1 || pull.URL == "" || pull.Head == "" || pull.Base == "" || !slices.Contains([]PullRequestState{PullRequestOpen, PullRequestClosed, PullRequestMerged}, pull.State) {
		return nil, errUnread
	}
	for _, entry := range read.Rollup {
		pull.Checks = append(pull.Checks, Check{
			Name:  cmp.Or(entry.Name, entry.Context, "Check"),
			State: checkState(entry.Typename, entry.Status, entry.Conclusion, entry.State),
			URL:   safeURL(cmp.Or(entry.DetailsURL, entry.TargetURL)),
		})
	}
	return pull, nil
}

func (r *repository) gitHub(ctx context.Context) (GitHub, []GitHubRepository, string, error) {
	found, pushed, err := r.gitHubRemotes(ctx)
	if err != nil {
		return GitHub{}, nil, "", err
	}
	read, err := account(ctx, r.root)
	if err != nil {
		return GitHub{}, nil, "", err
	}
	if len(found) > 0 {
		read.Repository = &found[0]
	}
	if read.GH != GHReady || read.Repository == nil {
		return read, found, "", nil
	}
	head, err := r.pullHead(ctx, found[0], pushed)
	if err != nil || head == "" {
		return read, found, head, err
	}
	read.PullRequest, err = pullRequest(ctx, r.root, found[0], head)
	if err != nil && ctx.Err() == nil {
		read.Problem, err = ghUnread, nil
	}
	return read, found, head, err
}

func (w *Workspace) gitHubStatus(ctx context.Context, _ api.Owner, p folderParams) (GitHub, error) {
	ctx = w.guarded(ctx)
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (GitHub, error) {
		read, _, _, err := r.gitHub(ctx)
		return read, err
	})
}

func (w *Workspace) openPullRequest(ctx context.Context, _ api.Owner, p openParams) (PullRequestOpened, error) {
	ctx = w.guarded(ctx)
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (PullRequestOpened, error) {
		read, _, head, err := r.gitHub(ctx)
		refused := func(message string) (PullRequestOpened, error) {
			return PullRequestOpened{}, &api.Error{Code: api.CodeConflict, Message: message}
		}
		switch {
		case err != nil:
			return PullRequestOpened{}, err
		case read.GH == GHMissing:
			return refused("Pull requests need the GitHub CLI (gh) on the server's machine. Install gh, then try again.")
		case read.GH == GHSignedOut:
			return refused("The GitHub CLI (gh) is signed out. Run gh auth login, then try again.")
		case read.GH == GHFailed:
			return refused(read.Problem)
		case read.Repository == nil:
			return refused("This repository has no GitHub remote to open a pull request against.")
		case p.Branch != "" && head[strings.LastIndexByte(head, ':')+1:] != p.Branch:
			return refused(p.Branch + " is no longer checked out.")
		case head == "":
			return refused("HEAD is detached, so there is no branch to open a pull request from.")
		case read.PullRequest != nil && read.PullRequest.State == PullRequestOpen:
			return PullRequestOpened{Outcome: OpenedExists, Number: read.PullRequest.Number, URL: read.PullRequest.URL, Title: read.PullRequest.Title}, nil
		}
		into := *read.Repository
		args := []string{"pr", "create", "--repo", into.Owner + "/" + into.Name, "--head=" + head}
		title := strings.TrimSpace(p.Title)
		if title != "" {
			args = append(args, "--title="+title)
		}
		if p.Body != "" {
			args = append(args, "--body-file", "-")
		}
		if title == "" || p.Body == "" {
			args = append(args, "--fill")
		}
		if p.Draft {
			args = append(args, "--draft")
		}
		out, err := gh(ctx, r.root, ghCreateWithin, []byte(p.Body), args...)
		if err != nil {
			return PullRequestOpened{}, err
		}
		if out.code == 0 {
			for line := range strings.Lines(string(out.stdout)) {
				link := safeURL(strings.TrimSpace(line), "github.com")
				_, last, _ := strings.Cut(link, "/pull/")
				if number, err := strconv.Atoi(last); err == nil {
					return PullRequestOpened{Outcome: OpenedCreated, Number: number, URL: link, Title: title}, nil
				}
			}
		}
		if strings.Contains(strings.ToLower(out.stderr), "already exists") {
			if open, err := pullRequest(ctx, r.root, into, head); err == nil && open != nil {
				return PullRequestOpened{Outcome: OpenedExists, Number: open.Number, URL: open.URL, Title: open.Title}, nil
			}
		}
		return refused(cmp.Or(strings.TrimSpace(out.stderr), "gh pr create opened no pull request. Run it in a terminal to see why."))
	})
}

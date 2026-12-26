package workspace_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const fakeGH = `#!/bin/sh
state=STATE
printf '%s\n' "$*" >>"$state/calls"
value() {
	flag=$1
	shift
	while [ $# -gt 0 ]; do
		case $1 in
		"$flag") printf '%s' "$2"; return ;;
		"$flag="*) printf '%s' "${1#"$flag="}"; return ;;
		esac
		shift
	done
}
has() {
	flag=$1
	shift
	for arg in "$@"; do [ "$arg" = "$flag" ] && return 0; done
	return 1
}
key() { printf '%s' "$1" | tr '/:' '__'; }
[ -f "$state/on-$2" ] && . "$state/on-$2"
case "$1 $2" in
"auth status")
	case $(cat "$state/auth") in
	old) echo 'unknown flag: --json' >&2; exit 1 ;;
	signed_out) echo '[]' ;;
	invalid) echo '[{"active":true,"state":"error","login":"ada"}]' ;;
	*) echo '[{"active":false,"state":"success","login":"old"},{"active":true,"state":"success","login":"ada"}]' ;;
	esac
	;;
"pr view")
	file="$state/pulls/$(key "$3").json"
	[ -f "$file" ] || { echo "no pull requests found for branch \"$3\"" >&2; exit 1; }
	cat "$file"
	;;
"pr list")
	file="$state/pulls/$(key "$(value --head "$@")").list.json"
	if [ -f "$file" ]; then cat "$file"; else echo '[]'; fi
	;;
"pr create")
	[ -f "$state/refuse" ] && { cat "$state/refuse" >&2; exit 1; }
	head=$(value --head "$@")
	repo=$(value --repo "$@")
	has --body-file "$@" && printf 'body: %s\n' "$(cat)" >>"$state/calls"
	draft=false
	has --draft "$@" && draft=true
	url="https://github.com/$repo/pull/7"
	printf '{"number":7,"title":"%s","url":"%s","state":"OPEN","isDraft":%s,"headRefName":"%s","baseRefName":"main","statusCheckRollup":[]}' \
		"$(value --title "$@")" "$url" "$draft" "$head" >"$state/pulls/$(key "$head").json"
	printf 'Creating pull request for %s into main in %s\n\n%s\n' "$head" "$repo" "$url"
	;;
*) echo "unknown command: $*" >&2; exit 1 ;;
esac
`

type ghState string

func installGH(t *testing.T) (ghState, string) {
	t.Helper()

	state := ghState(t.TempDir())
	bin := t.TempDir()

	state.write(t, "auth", "ready")

	if err := os.Mkdir(filepath.Join(string(state), "pulls"), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(bin, "gh"), []byte(strings.Replace(fakeGH, "STATE", "'"+string(state)+"'", 1)), 0o755); err != nil {
		t.Fatal(err)
	}

	return state, bin + string(os.PathListSeparator) + os.Getenv("PATH")
}

func (s ghState) write(t *testing.T, name, content string) {
	t.Helper()

	if err := os.WriteFile(filepath.Join(string(s), name), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func (s ghState) calls(t *testing.T) []string {
	t.Helper()

	data, err := os.ReadFile(filepath.Join(string(s), "calls"))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}

	return strings.Split(strings.TrimSpace(string(data)), "\n")
}

func (s ghState) created(t *testing.T) int {
	t.Helper()

	count := 0

	for _, call := range s.calls(t) {
		if strings.HasPrefix(call, "pr create") {
			count++
		}
	}

	return count
}

func gitHubRepo(t *testing.T) *gittest.Repo {
	t.Helper()

	r := gittest.New(t)
	r.Write("a.txt", "first\n")
	r.Commit("first")
	r.Git("remote", "add", "origin", "git@github.com:ada/widgets.git")
	r.Git("remote", "add", "upstream", "https://github.com/acme/widgets")
	r.Git("remote", "add", "mirror", "https://gitlab.com/acme/widgets.git")

	return r
}

func TestGitHubStatusReadsTheBranchsPullRequestFromGH(t *testing.T) {
	state, path := installGH(t)
	t.Setenv("PATH", path)
	r := gitHubRepo(t)
	r.Git("switch", "-q", "-c", "topic")
	r.Git("config", "branch.topic.remote", "origin")
	owner := nytetest.New(t).Owner()

	state.write(t, "pulls/ada_topic.json", `{"number":12,"title":"Tabs close","url":"https://github.com/acme/widgets/pull/12","state":"OPEN","isDraft":true,"headRefName":"topic","baseRefName":"main","statusCheckRollup":[
		{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"https://github.com/acme/widgets/actions/runs/1"},
		{"__typename":"CheckRun","name":"lint","status":"IN_PROGRESS","conclusion":null,"detailsUrl":"http://example.com/insecure"},
		{"__typename":"CheckRun","name":"docs","status":"COMPLETED","conclusion":"SKIPPED"},
		{"__typename":"CheckRun","name":"e2e","status":"COMPLETED","conclusion":"TIMED_OUT"},
		{"__typename":"StatusContext","context":"ci/legacy","state":"FAILURE","targetUrl":"https://ci.example.com/1"}
	]}`)

	got := owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub]("")

	want := workspace.GitHub{
		GH:         workspace.GHReady,
		Login:      "ada",
		Repository: &workspace.GitHubRepository{Owner: "acme", Name: "widgets", Remote: "upstream", URL: "https://github.com/acme/widgets"},
		PullRequest: &workspace.PullRequest{
			Number: 12, Title: "Tabs close", URL: "https://github.com/acme/widgets/pull/12", State: workspace.PullRequestOpen, Draft: true, Head: "topic", Base: "main",
			Checks: []workspace.Check{
				{Name: "build", State: workspace.CheckPassed, URL: "https://github.com/acme/widgets/actions/runs/1"},
				{Name: "lint", State: workspace.CheckPending},
				{Name: "docs", State: workspace.CheckSkipped},
				{Name: "e2e", State: workspace.CheckFailed},
				{Name: "ci/legacy", State: workspace.CheckFailed, URL: "https://ci.example.com/1"},
			},
		},
	}

	if !reflect.DeepEqual(got, want) {
		t.Errorf("github.status answered\n%+v\nwant the upstream repository and the fork's pull request\n%+v", got, want)
	}

	if calls := state.calls(t); !strings.Contains(strings.Join(calls, "\n"), "pr view ada:topic --repo acme/widgets") {
		t.Errorf("gh was called with %q, want pr view asking for ada:topic in acme/widgets", calls)
	}

	r.Git("switch", "-q", "main")

	if none := owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub](""); none.PullRequest != nil || none.Problem != "" || none.GH != workspace.GHReady {
		t.Errorf("on a branch with no pull request github.status answered %+v, want gh ready with none and no problem", none)
	}

	state.write(t, "pulls/main.json", "not json")

	if unread := owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub](""); unread.PullRequest != nil || unread.Problem == "" {
		t.Errorf("when gh answers something unreadable github.status answered %+v, want a problem and no pull request", unread)
	}
}

func TestABranchNamedANumberIsNoPullRequestsNumber(t *testing.T) {
	state, path := installGH(t)
	t.Setenv("PATH", path)
	r := gitHubRepo(t)
	r.Git("switch", "-q", "-c", "123")
	owner := nytetest.New(t).Owner()
	pull := func(number, state, fork string) string {
		return `{"number":` + number + `,"title":"T","url":"https://github.com/acme/widgets/pull/` + number + `","state":"` + state + `","isCrossRepository":` + fork + `,"headRefName":"123","baseRefName":"main","statusCheckRollup":[]}`
	}
	status := func() workspace.GitHub {
		return owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub]("")
	}

	state.write(t, "pulls/123.json", pull("123", "OPEN", "false"))
	if got := status(); got.PullRequest != nil || got.Problem != "" {
		t.Errorf("a branch 123 with no pull request answered %+v (%s), want none: #123 is another branch's", got.PullRequest, got.Problem)
	}

	state.write(t, "pulls/123.list.json", "["+pull("9", "OPEN", "true")+","+pull("8", "CLOSED", "false")+","+pull("7", "OPEN", "false")+"]")
	if got := status(); got.PullRequest == nil || got.PullRequest.Number != 7 {
		t.Errorf("a branch 123 answered %+v, want its own open pull request #7", got.PullRequest)
	}
}

func TestGitHubStatusSaysWhyGHCannotAnswer(t *testing.T) {
	git, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}

	state, path := installGH(t)
	t.Setenv("PATH", path)
	r := gitHubRepo(t)
	owner := nytetest.New(t).Owner()

	for _, step := range []struct {
		auth string
		want workspace.GHState
	}{
		{"signed_out", workspace.GHSignedOut},
		{"invalid", workspace.GHFailed},
		{"old", workspace.GHFailed},
	} {
		state.write(t, "auth", step.auth)

		got := owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub]("")

		if got.GH != step.want || (step.want == workspace.GHFailed) != (got.Problem != "") || got.PullRequest != nil || got.Repository == nil {
			t.Errorf("with gh %s github.status answered %+v, want %s with the repository, no pull request, and a problem only when failed", step.auth, got, step.want)
		}

		owner.Call("github.create_pull_request", params{"folder": r.Dir, "title": "Fix"}).AssertCode(api.CodeConflict)
	}

	if state.created(t) != 0 {
		t.Errorf("gh pr create ran %d times while gh couldn't answer, want never", state.created(t))
	}

	bin := t.TempDir()
	if err := os.Symlink(git, filepath.Join(bin, "git")); err != nil {
		t.Fatal(err)
	}

	t.Setenv("PATH", bin)

	if got := owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub](""); got.GH != workspace.GHMissing || got.Repository == nil {
		t.Errorf("without gh on PATH github.status answered %+v, want missing with the repository", got)
	}

	if refused := owner.Call("github.create_pull_request", params{"folder": r.Dir}).AssertCode(api.CodeConflict).Err(); !strings.Contains(refused.Message, "gh") {
		t.Errorf("without gh on PATH github.create_pull_request said %q, want it to name gh", refused.Message)
	}
}

func TestGHNeverRunsARepositorysFSMonitor(t *testing.T) {
	r := gitHubRepo(t)
	bin, ran := t.TempDir(), filepath.Join(t.TempDir(), "ran")
	hook(t, filepath.Join(bin, "gh"), "git status --porcelain >/dev/null\necho asked >> '"+ran+".gh'\n")
	monitor := filepath.Join(r.Dir, ".git", "monitor")
	hook(t, monitor, "echo ran >> '"+ran+"'\n")
	r.Git("config", "core.fsmonitor", monitor)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	nytetest.New(t).Owner().Call("github.status", params{"folder": r.Dir}).AssertOK()
	if asked, got := lines(t, ran+".gh"), lines(t, ran); asked == 0 || got != 0 {
		t.Errorf("gh ran %d times and core.fsmonitor from the repository's config %d times, want at least once and never", asked, got)
	}
}

func TestAPullRequestOpensForTheBranchItWasAskedFor(t *testing.T) {
	state, path := installGH(t)
	t.Setenv("PATH", path)
	r := gitHubRepo(t)
	r.Git("branch", "topic")
	r.Git("branch", "other")
	owner := nytetest.New(t).Owner()
	open := params{"folder": r.Dir, "branch": "topic", "title": "Close tabs"}

	r.Git("switch", "-q", "other")
	refused := owner.Call("github.create_pull_request", open).AssertCode(api.CodeConflict).Err()
	if refused == nil || !strings.Contains(refused.Message, "topic is no longer checked out") {
		t.Errorf("with other checked out, a pull request for topic answered %v", refused)
	}
	r.Git("switch", "-q", "--detach")
	owner.Call("github.create_pull_request", open).AssertCode(api.CodeConflict)

	if n := state.created(t); n != 0 {
		t.Fatalf("gh pr create ran %d times while topic wasn't checked out", n)
	}

	r.Git("switch", "-q", "topic")
	state.write(t, "on-view", "git switch -q other")
	state.write(t, "on-list", "git switch -q other")
	owner.Call("github.create_pull_request", open).AssertOK()

	if on := strings.TrimSpace(string(r.Git("branch", "--show-current"))); on != "other" {
		t.Fatalf("%s is checked out, so nothing was switched in between", on)
	}
	if last := state.calls(t); !strings.Contains(last[len(last)-1], "pr create --repo acme/widgets --head=topic ") {
		t.Errorf("gh was last called with %q, want pr create for topic", last[len(last)-1])
	}
}

func TestAPullRequestIsFromTheRepositoryItsBranchIsPushedTo(t *testing.T) {
	for name, c := range map[string]struct {
		config []string
		head   string
	}{
		"a remote with another push address": {[]string{"remote.upstream.pushurl", "git@github.com:ada/widgets.git", "branch.topic.remote", "upstream"}, "ada:topic"},
		"an address in place of a remote":    {[]string{"branch.topic.remote", "https://github.com/grace/widgets.git"}, "grace:topic"},
		"the repository it goes into":        {[]string{"branch.topic.remote", "upstream"}, "topic"},
	} {
		t.Run(name, func(t *testing.T) {
			state, path := installGH(t)
			t.Setenv("PATH", path)
			r := gitHubRepo(t)
			r.Git("switch", "-q", "-c", "topic")
			r.Git("config", "branch.topic.merge", "refs/heads/topic")
			for i := 0; i < len(c.config); i += 2 {
				r.Git("config", c.config[i], c.config[i+1])
			}
			nytetest.New(t).Owner().Call("github.create_pull_request", params{"folder": r.Dir, "branch": "topic", "title": "Close tabs"}).AssertOK()
			if last := state.calls(t); !strings.Contains(last[len(last)-1], "pr create --repo acme/widgets --head="+c.head+" ") {
				t.Errorf("gh was last called with %q, want the head %s", last[len(last)-1], c.head)
			}
		})
	}
}

func TestAPullRequestOpensOnceForABranch(t *testing.T) {
	state, path := installGH(t)
	t.Setenv("PATH", path)
	r := gitHubRepo(t)
	owner := nytetest.New(t).Owner()

	r.Git("switch", "-q", "--detach")

	if refused := owner.Call("github.create_pull_request", params{"folder": r.Dir}).AssertCode(api.CodeConflict).Err(); !strings.Contains(refused.Message, "detached") {
		t.Errorf("with HEAD detached github.create_pull_request said %q, want it to say HEAD is detached", refused.Message)
	}

	r.Git("switch", "-q", "-c", "topic")

	opened := owner.Call("github.create_pull_request", params{"folder": r.Dir, "title": "Close tabs", "body": "Closes #3.\nWith tests.", "draft": true}).Decode[workspace.PullRequestOpened]("")

	if want := (workspace.PullRequestOpened{Outcome: workspace.OpenedCreated, Number: 7, URL: "https://github.com/acme/widgets/pull/7", Title: "Close tabs"}); opened != want {
		t.Errorf("github.create_pull_request answered %+v, want %+v", opened, want)
	}

	calls := strings.Join(state.calls(t), "\n")
	if !strings.Contains(calls, "pr create --repo acme/widgets --head=topic --title=Close tabs --body-file - --draft") || !strings.Contains(calls, "body: Closes #3.\nWith tests.") {
		t.Errorf("gh was called with\n%s\nwant pr create for topic in acme/widgets with the title, the body on stdin, and --draft", calls)
	}

	again := owner.Call("github.create_pull_request", params{"folder": r.Dir, "title": "Close tabs"}).Decode[workspace.PullRequestOpened]("")

	if again.Outcome != workspace.OpenedExists || again.Number != 7 || state.created(t) != 1 {
		t.Errorf("sending the call again answered %+v after %d gh pr create, want exists with #7 after one", again, state.created(t))
	}

	if got := owner.Call("github.status", params{"folder": r.Dir}).Decode[workspace.GitHub](""); got.PullRequest == nil || got.PullRequest.Number != 7 || !got.PullRequest.Draft {
		t.Errorf("after opening it github.status answered %+v, want the draft #7", got)
	}

	r.Git("switch", "-q", "-c", "other")
	state.write(t, "refuse", "pull request create failed: GraphQL: No commits between main and other (createPullRequest)")

	if refused := owner.Call("github.create_pull_request", params{"folder": r.Dir}).AssertCode(api.CodeConflict).Err(); !strings.Contains(refused.Message, "No commits between main and other") {
		t.Errorf("when gh refuses github.create_pull_request said %q, want what gh said", refused.Message)
	}

	if fill := state.calls(t); !strings.HasSuffix(strings.Join(fill, "\n"), "pr create --repo acme/widgets --head=other --fill") {
		t.Errorf("without a title or a body gh was last called with %q, want --fill", fill[len(fill)-1])
	}

	plain := gittest.New(t)
	plain.Write("a.txt", "a\n")
	plain.Commit("first")

	if got := owner.Call("github.status", params{"folder": plain.Dir}).Decode[workspace.GitHub](""); got.Repository != nil || got.GH != workspace.GHReady {
		t.Errorf("in a repository with no GitHub remote github.status answered %+v, want gh ready and no repository", got)
	}

	owner.Call("github.create_pull_request", params{"folder": plain.Dir}).AssertCode(api.CodeConflict)
}

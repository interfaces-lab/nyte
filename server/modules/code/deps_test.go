package code_test

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type depended struct {
	Manifest        string               `json:"manifest"`
	Upgrades        []code.Upgrade       `json:"upgrades"`
	Vulnerabilities []code.Vulnerability `json:"vulnerabilities"`
	Answer          code.Answer          `json:"answer"`
}

func TestAManifestsDependenciesAreListedAndChangedAsOneEditOfItAndWhatGoesWithIt(t *testing.T) {
	t.Parallel()
	dir := repository(t, stock)
	captured, err := filepath.Abs(filepath.Join("testdata", "gopls-vulncheck.json"))
	if err != nil {
		t.Fatal(err)
	}
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1", "NYTE_TEST_VULNS="+captured)
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)

	// What can be upgraded is what the provider publishes for the manifest
	// once it was brought to, and what is weak is its command's result.
	first := owner.Call("code.deps", params{"folder": dir})
	listed := first.Decode[depended]("")
	upgrades := []code.Upgrade{
		{Path: "go.mod", Line: 2, Column: 9, Text: "require text v1", Module: "text", Version: "v1", Latest: "v9"},
		{Path: "go.mod", Line: 3, Column: 9, Text: "require unused v1", Module: "unused", Version: "v1", Latest: "v9"},
	}
	if listed.Manifest != "go.mod" || !slices.Equal(listed.Upgrades, upgrades) || len(listed.Vulnerabilities) != 2 || !same(listed.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "2 upgrades, 2 vulnerabilities"}) {
		t.Errorf("the dependencies are %+v, want %+v, two vulnerabilities, complete", listed, upgrades)
	}
	if weak := listed.Vulnerabilities[0]; weak.ID != "GO-2021-0113" || weak.Reach != "called" || weak.Fixed != "v0.3.7" || weak.At == nil || weak.At.Path != "main.go" || weak.At.Line != 11 {
		t.Errorf("the first vulnerability is %+v, want the call that reaches it", weak)
	}
	if again := owner.Call("code.deps", params{"folder": dir, "path": "lib/list.go"}); string(first.JSON().Raw("")) != string(again.JSON().Raw("")) {
		t.Errorf("the same list, asked from a file of the module, answered\n%s\nand then\n%s", first.JSON().Raw(""), again.JSON().Raw(""))
	}
	if only := owner.Call("code.deps", params{"folder": dir, "what": []string{"upgrades"}}).Decode[depended](""); len(only.Upgrades) != 2 || len(only.Vulnerabilities) != 0 || only.Answer.Checked != "2 upgrades" {
		t.Errorf("the upgrades alone are %+v", only)
	}
	owner.Call("code.deps", params{"folder": dir, "what": []string{"licenses"}}).AssertCode(api.CodeBadRequest)
	sameFiles(t, "after the dependencies were listed", files(t, dir), before)

	// An upgrade is one edit of the manifest and of what goes with it, and
	// the provider writes neither itself: it is shown both.
	plan := call("code.upgrade", params{"module": "text", "version": "v2", "plan": true})
	want := "diff --git a/go.mod b/go.mod\n--- a/go.mod\n+++ b/go.mod\n@@ -1,3 +1,3 @@\n module example.com/fake\n-require text v1\n+require text v2\n require unused v1\ndiff --git a/go.sum b/go.sum\n--- a/go.sum\n+++ b/go.sum\n@@ -1,2 +1,3 @@\n text v1 h1:fake\n unused v1 h1:fake\n+text v2 h1:fake\n"
	if diffs(plan) != want || plan.Applied || plan.Answer.State != code.Complete {
		t.Errorf("the plan to upgrade is %+v, want\n%s", plan, want)
	}
	sameFiles(t, "after an upgrade was planned", files(t, dir), before)
	if refused := call("code.upgrade", params{"module": "text", "version": "v0"}); !unavailable(refused, "gopls: err: exit status 1: stderr: go: text@v0: unknown revision v0") {
		t.Errorf("a version the provider cannot get answers %+v, want it unavailable in its words", refused)
	}
	owner.Call("code.upgrade", params{"folder": dir, "module": "text"}).AssertCode(api.CodeBadRequest)
	done := call("code.upgrade", params{"path": "go.mod", "module": "text", "version": "v2", "expect": plan.ID})
	after := files(t, dir)
	if !done.Applied || after["go.mod"] != "module example.com/fake\nrequire text v2\nrequire unused v1\n" || after["go.sum"] != before["go.sum"]+"text v2 h1:fake\n" {
		t.Errorf("the upgrade answers %+v and leaves %q", done, after)
	}
	sameFiles(t, "the plan's diff, applied by git", planned(t, stock, renamed{Changes: plan.Changes}), after)

	tidy := call("code.tidy", params{})
	if after := files(t, dir); !tidy.Applied || len(tidy.Changes) != 2 || strings.Contains(after["go.mod"]+after["go.sum"], "unused") {
		t.Errorf("tidying answers %+v and leaves %q", tidy, after)
	}
	// Nothing is to change where the manifest is as asked: that is a
	// complete answer, and still not the edit planned before.
	for method, with := range map[string]params{"code.tidy": {}, "code.upgrade": {"module": "text", "version": "v2"}} {
		if again := call(method, with); again.Applied || len(again.Changes) != 0 || !same(again.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "nothing is to change"}) {
			t.Errorf("%s where nothing is to change answers %+v, want it complete with no change", method, again)
		}
		with["expect"] = plan.ID
		owner.Call(method, with).AssertCode(api.CodeConflict)
	}
	sameFiles(t, "after nothing was to change", files(t, dir), map[string]string{".gitignore": before[".gitignore"], "README.md": before["README.md"], "go.mod": "module example.com/fake\nrequire text v2\n", "go.sum": "text v1 h1:fake\ntext v2 h1:fake\n", "lib/list.go": before["lib/list.go"], "lib/other.go": before["lib/other.go"], "lib/clean.go": before["lib/clean.go"], "lib/types.go": before["lib/types.go"]})
}

func TestTheManifestOfAFolderIsTheOneThereAndSeveralUnderItAreListed(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"one/app.config.ts": "def config\n",
		"one/go.mod":        "module example.com/one\nrequire text v1\n",
		"two/deep/go.mod":   "module example.com/two\n",
		"web/main.ts":       "def main\n",
		"index.ts":          "def index\n",
		"both/go.work":      "use one\n",
		"both/one/go.mod":   "module example.com/both\n",
	})
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	list := func(path string) depended {
		t.Helper()
		return owner.Call("code.deps", params{"folder": dir, "path": path, "what": []string{"upgrades"}}).Decode[depended]("")
	}

	// A file of another language beside the manifest does not hide it.
	if got := list("one"); got.Manifest != "one/go.mod" || len(got.Upgrades) != 1 || got.Answer.State != code.Complete {
		t.Errorf("the dependencies of a folder with a manifest and a TypeScript file are %+v, want the manifest's one upgrade", got)
	}
	for path, under := range map[string]string{"": "both/one/go.mod, one/go.mod, two/deep/go.mod", "both": "both/one/go.mod", "two": "two/deep/go.mod"} {
		want := code.Answer{State: code.Unavailable, Reason: "no manifest is in " + cmp.Or(path, ".") + " or above it, and under it are " + under + ": give the path of one"}
		if got := list(path); !same(got.Answer, want) || got.Manifest != "" {
			t.Errorf("the dependencies of %q, a folder with manifests under it, are %+v, want them named and none taken", path, got)
		}
	}
	if got := list("web"); got.Answer.State != code.Unavailable || got.Answer.Provider != "typescript" {
		t.Errorf("the dependencies of a folder of a language with no manifest are %+v, want it said of its provider", got)
	}
}

func TestAManifestIsNotChangedBehindAPlanOrAfterTheCallGaveUp(t *testing.T) {
	t.Parallel()
	tree := map[string]string{"go.mod": "module example.com/fake\nrequire text v1\nrequire hang v1\n", "lib/list.go": "def list\n"}
	dir := repository(t, tree)
	hung := filepath.Join(t.TempDir(), "hung")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1", "NYTE_TEST_NET=offline", "NYTE_TEST_HUNG="+hung)
	app := nytetest.New(t)
	owner := app.Owner()
	before := files(t, dir)

	// A provider writes a file it is not shown itself, so with go.sum not
	// there nothing is run.
	missing := owner.Call("code.upgrade", params{"folder": dir, "module": "text", "version": "v2", "plan": true}).Decode[acted]("")
	if !unavailable(missing, "go.sum is not there, and gopls writes it itself when it is not shown it, so gopls.upgrade_dependency was not run; make the file, which may be empty") {
		t.Errorf("an upgrade with no go.sum answers %+v, want nothing run", missing)
	}
	sameFiles(t, "after an upgrade that was not run", files(t, dir), before)

	// With the network out of reach, what could not be listed is said in
	// the provider's words, and the rest is listed.
	offline := owner.Call("code.deps", params{"folder": dir}).Decode[depended]("")
	out := []code.Unchecked{
		{What: "upgrades", Why: "gopls: err: exit status 1: stderr: go: module lookup disabled by GOPROXY=off"},
		{What: "vulnerabilities", Why: "gopls: failed to run govulncheck: creating client: no database"},
	}
	if len(offline.Upgrades) != 0 || len(offline.Vulnerabilities) != 0 || !same(offline.Answer, code.Answer{State: code.Partial, Provider: "gopls", Unchecked: out}) {
		t.Errorf("the dependencies with no network are %+v, want both named with what the provider said", offline)
	}

	if err := os.WriteFile(filepath.Join(dir, "go.sum"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	before = files(t, dir)
	held := func() {
		t.Helper()
		for range 2000 {
			if _, err := os.Stat(hung); err == nil {
				_ = os.Remove(hung)
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
		t.Fatal("the provider was never asked")
	}

	// A command that has not answered in time is told to stop. What the
	// provider sends after that is not applied either.
	late := owner.Watch("code.upgrade", params{"folder": dir, "module": "hang", "version": "v2"})
	held()
	app.Clock().Pass(2 * time.Minute)
	if got := late.End().Decode[acted](""); !unavailable(got, "gopls did not finish gopls.upgrade_dependency within 120 s and was told to stop; it reaches the Go module proxy (GOPROXY)") {
		t.Errorf("an upgrade the provider never finishes answers %+v", got)
	}
	// So it is when the caller gives up first.
	gone := owner.Watch("code.upgrade", params{"folder": dir, "module": "hang", "version": "v2"})
	held()
	gone.Cancel()
	gone.End().AssertCode(api.CodeCanceled)
	// The next command waits for the one before it to have ended.
	if tidy := owner.Call("code.tidy", params{"folder": dir}).Decode[acted](""); tidy.Answer.State != code.Complete || len(tidy.Changes) != 0 {
		t.Errorf("after two commands that were told to stop, tidying answers %+v", tidy)
	}
	sameFiles(t, "after commands that were told to stop", files(t, dir), before)
}

func TestPlannedCommandCollectsEditSentWithResponse(t *testing.T) {
	t.Parallel()
	dir := repository(t, stock)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1", "NYTE_TEST_RUSH_EDIT=1")
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	for range 5 {
		plan := owner.Call("code.upgrade", params{"folder": dir, "module": "text", "version": "v2", "plan": true}).Decode[acted]("")
		if plan.Applied || plan.Answer.State != code.Complete || len(plan.Changes) != 2 {
			t.Fatalf("planned upgrade answered %+v, want complete plan with 2 changes and applied=false", plan)
		}
		sameFiles(t, "after planned upgrade with rushed edit", files(t, dir), before)
	}
}

func TestDuplicateDepsSelectorsRunOnce(t *testing.T) {
	t.Parallel()
	dir := repository(t, stock)
	captured, err := filepath.Abs(filepath.Join("testdata", "gopls-vulncheck.json"))
	if err != nil {
		t.Fatal(err)
	}
	log := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1", "NYTE_TEST_VULNS="+captured, "NYTE_TEST_ASKED="+log)
	owner := nytetest.New(t).Owner()

	upgrades := owner.Call("code.deps", params{"folder": dir, "what": []string{"upgrades", "upgrades"}}).Decode[depended]("")
	if len(upgrades.Upgrades) != 2 || upgrades.Answer.Checked != "2 upgrades" {
		t.Fatalf("duplicate upgrades answered %+v, want 2 upgrades once", upgrades)
	}
	asked, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(string(asked), "workspace/executeCommand"); n != 2 {
		t.Fatalf("duplicate upgrades ran %d executeCommand requests (check_upgrades + settle), want 2\n%s", n, asked)
	}

	vulns := owner.Call("code.deps", params{"folder": dir, "what": []string{"vulnerabilities", "vulnerabilities"}}).Decode[depended]("")
	if len(vulns.Vulnerabilities) != 2 || vulns.Answer.Checked != "2 vulnerabilities" {
		t.Fatalf("duplicate vulnerabilities answered %+v, want 2 vulnerabilities once", vulns)
	}
}

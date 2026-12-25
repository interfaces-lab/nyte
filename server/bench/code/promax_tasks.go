//go:build codebench

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// SWE-Bench ProMax at the revision the suite was built from. The dataset
// states no licence, so none of its text is in this repository: the tasks here
// are IDs, hashes and how each is graded, and -prepare downloads the rest.
const (
	promaxDataset  = "https://huggingface.co/datasets/swe-bench-promax/SWE-Bench-ProMax/resolve/"
	promaxRevision = "bf22b84f14a26e8cb78c077b74ed42b666b149b4"
)

// promaxFiles are the dataset's files and their SHA-256 at that revision.
var promaxFiles = map[string]string{
	"swe-bench-promax.json":    "f1f084836da779f58fe4150fb786d22c54d0f848d232dd3106aeff4b2dfcc7e9",
	"eval.json":                "084855fc3200d1ff15051f64e4e32292d9c61619539dc33d83634a734b85789a",
	"v2/swe-bench-promax.json": "4d6506f8589950f8ab70d2f56ac22c3a8ddcd5074e67785e5d18e93248d77152",
	"v2/eval.json":             "d858351e3a6ec584b739e5fce44b2224273035edc9a15b0f00a5349ffb6002b9",
}

// promaxLine is the one line every prompt adds to the published statement. It
// is the same in both arms and names no tool.
const promaxLine = "Make this change in the repository in the current directory. Hidden tests will check it."

// A sweTask is one task of the dataset: what is ours to say about it.
type sweTask struct {
	id string
	// version is v1 or v2, the split it is from.
	version string
	// script is the start of the SHA-256 of the official eval script this
	// task's grading was written from. A dataset with another refuses to run.
	script string
	// fresh says the task was created after June 2026, the end of Opus 5.5's
	// training data. Every task is older than October 2026, the end of 5.6's.
	fresh bool
	// module is the folder go test runs in, from the repository's root.
	module string
	// env is what the script exports beside the offline settings.
	env []string
	// runs are the arguments of each go test the script runs. None stands for
	// one run of the packages of the test patch's files, with -p 1.
	runs [][]string
	// binary is a program the tests start, built from the tree they test.
	binary string
	// oneSided says the script puts back the test patch's files only under
	// their new names. See grade.
	oneSided bool
	// checks is what builds and vets the tree, in module. Empty is ./...
	checks string
	// tags are the build tags of go build, vet and the linter. runs name their own.
	tags string
	// differs is where the grading here is not what the script does, beyond
	// what is true of every task. The README has those.
	differs string
}

const giteaTags = "-tags=sqlite sqlite_unlock_notify"

// sweTasks are the Go tasks of V2 in the order of their IDs, then the eight Go
// tasks of V1 whose official patch touches ten or more files, in the order of
// theirs. The rule was fixed before any result, and so was what replaces a
// task this machine can't grade: the next largest Go task of V1.
//
// One is replaced. RakuenSoftware__aimee-c_b59e070 of V2 is written for Linux:
// its package bus uses unix.SOCK_CLOEXEC and unix.MSG_CMSG_CLOEXEC, which macOS
// lacks, and two of its graded packages import it, so its official patch does
// not build here. Three tasks of V1 are next with nine files each, and
// samber__lo-739 changes the most lines of them, 245.
var sweTasks = []sweTask{
	{id: "GizClaw__flowcraft-84", version: "v2", script: "fa1056fce4c260e7", module: ".", checks: "./sdk/... ./sdkx/... ./vessel/... ./voice/... ./cmd/vesseld/..."},
	{id: "TheYahya__enola-50", version: "v2", script: "4232d6a99b58d326", fresh: true, module: "."},
	{id: "aldinokemal__go-whatsapp-web-multidevice-710", version: "v2", script: "641e7706d71d8237", fresh: true, module: "src"},
	{id: "apache__devlake-8877", version: "v2", script: "82b6d51e46e7aa12", module: "backend", runs: [][]string{{"-p", "1", "./plugins/rootly/tasks"}}, differs: "the script skips the end-to-end packages without a database and ./plugins always; here they are left out"},
	{id: "babarot__afx-69", version: "v2", script: "7882b2d7f99d8e73", module: ".", oneSided: true, differs: "the script does not put back the old names of the tests the patch renames, so its patch fails to apply for an agent that moved them, and it goes on without it; here both names are put back, and the script's own way is run too and recorded"},
	{id: "cli__cli-c_0c2eea6", version: "v2", script: "2629ae37d949b4d2", fresh: true, module: "."},
	{id: "dexidp__dex-4929", version: "v2", script: "c6982f6e7500775f", fresh: true, module: "."},
	{id: "janosmiko__lfk-578", version: "v2", script: "8fe673fd23a28090", fresh: true, module: "."},
	{id: "microsoft__agent-framework-go-110", version: "v2", script: "3a686a72b15734de", module: "."},
	{id: "OpenListTeam__OpenList-1001", version: "v1", script: "fafcce97dce6da3c", module: ".", env: []string{"CGO_ENABLED=1"}, runs: [][]string{{"./internal/stream", "./pkg/buffer"}}},
	{id: "TecharoHQ__anubis-1308", version: "v1", script: "f742c0c5fdfde05b", module: ".", env: []string{"CGO_ENABLED=1"}, runs: [][]string{{"./internal/dns/...", "./lib/config/...", "./lib/localization/...", "./lib/policy/expressions/..."}}},
	{id: "gitleaks__gitleaks-1831", version: "v1", script: "5ab6300dd914d749", module: ".", runs: [][]string{{"./detect/codec/"}, {"./detect/", "-run", "^(TestDetect|TestWindowsFileSeparator_RulePath|TestWindowsFileSeparator_RuleAllowlistPaths)$"}}},
	{id: "go-gitea__gitea-33861", version: "v1", script: "a3c5e29180af5981", module: ".", runs: [][]string{{"./modules/httplib/"}}},
	{id: "go-gitea__gitea-34154", version: "v1", script: "7b286a801b34fbc9", module: ".", runs: [][]string{{giteaTags, "./modules/git/attribute/...", "./modules/git/languagestats/..."}}},
	{id: "go-gitea__gitea-35775", version: "v1", script: "de41446482ef782c", module: ".", env: []string{"CGO_ENABLED=1", "GO111MODULE=on"}, runs: [][]string{
		{giteaTags, "-timeout=20m", "./modules/git", "-run", "Test(Blob_Data|CatFileBatch|Entries_GetCommitsInfo|RepoCatFileBatch)$"},
		{giteaTags, "-timeout=20m", "./modules/git/gitcmd", "-run", "Test(RunWithContextStd|GitArgument|CommandString)$"},
		{giteaTags, "-timeout=20m", "./modules/git/languagestats"},
		{giteaTags, "-timeout=20m", "./modules/git/pipeline", "-run", "TestFindLFSFile$"},
		{giteaTags, "-timeout=20m", "./modules/testlogger", "./services/contexttest"},
	}},
	{id: "kubernetes__kubernetes-133982", version: "v1", script: "26f2aec670a7327c", module: "staging/src/k8s.io/code-generator", runs: [][]string{{"./cmd/validation-gen/output_tests/..."}, {"./cmd/validation-gen/output_tests/ratcheting/..."}}},
	{id: "restic__restic-5251", version: "v1", script: "b370841af7899ee7", module: ".", env: []string{"GO111MODULE=on", "CGO_ENABLED=0"}, runs: [][]string{{"-timeout", "30m", "-p", "1", "./internal/backend/retry", "./internal/backend/sema"}}},
	{id: "samber__lo-739", version: "v1", script: "0140d32dc14c2688", module: ".", runs: [][]string{{"-race", "-run", "^(TestIntersectBy|ExampleIntersect|ExampleIntersectBy)$", "."}, {"-race", "-run", "^(TestIntersectBy)$", "./it"}}},
}

// A published is what the dataset says of a task.
type published struct {
	ID        string `json:"instance_id"`
	Repo      string `json:"repo"`
	Base      string `json:"base_commit"`
	Statement string `json:"problem_statement"`
	Patch     string `json:"patch"`
	TestPatch string `json:"test_patch"`
	Created   any    `json:"created_at"`
}

// An instance is a task with the dataset's part of it.
type instance struct {
	sweTask
	published

	// graded is the test patch the eval script carries, which is what the
	// official runner applies. Three tasks have another test_patch.
	graded string
	// merged is the task of a merged pull request, which is graded by its
	// tests one by one, and rewrote the tests it adds or changes.
	merged *mergedTask
	// amended is what a second grade changes in the hidden tests.
	amended []replace
	rewrote []string
}

func (in instance) prompt() string { return strings.TrimSpace(in.Statement) + "\n\n" + promaxLine }

func (in instance) created() string {
	switch at := in.Created.(type) {
	case float64:
		return time.Unix(int64(at), 0).UTC().Format(time.DateOnly)
	case string:
		return at[:min(10, len(at))]
	}
	return "?"
}

// task is the instance as the shared parts of the bench know one.
func (in instance) task() task {
	return task{name: in.id, lang: "go", kind: change, tier: in.version, pin: in.Base, prompt: in.prompt()}
}

var embedded = regexp.MustCompile(`(?s)<<\s*'(EOF_\d+|OMNIGRIL_EMBEDDED_TEST_PATCH_EOF)'\n(.*?\n)(?:EOF_\d+|OMNIGRIL_EMBEDDED_TEST_PATCH_EOF)\n`)

// loadInstances reads the dataset in dir, whose files must be the ones the
// suite was built from, and gives the tasks in the order they run.
func loadInstances(dir string) ([]instance, error) {
	rows, scripts := map[string]published{}, map[string]string{}
	for _, name := range []string{"swe-bench-promax.json", "eval.json", "v2/swe-bench-promax.json", "v2/eval.json"} {
		data, err := os.ReadFile(filepath.Join(dir, name)) //nolint:gosec // The bench names the file.
		if err != nil {
			return nil, fmt.Errorf("the dataset is not here, run -prepare: %w", err)
		}
		if sum := sha256.Sum256(data); hex.EncodeToString(sum[:]) != promaxFiles[name] {
			return nil, fmt.Errorf("%s is not the file of revision %.10s", name, promaxRevision)
		}
		if path.Base(name) == "eval.json" {
			var evals map[string]struct {
				Script string `json:"eval_script"`
			}
			if err := json.Unmarshal(data, &evals); err != nil {
				return nil, err
			}
			for id, eval := range evals {
				scripts[id] = eval.Script
			}
			continue
		}
		var listed []published
		if err := json.Unmarshal(data, &listed); err != nil {
			return nil, err
		}
		for _, row := range listed {
			rows[row.ID] = row
		}
	}
	var all []instance
	for _, t := range sweTasks {
		row, ok := rows[t.id]
		if !ok {
			return nil, fmt.Errorf("the dataset has no %s", t.id)
		}
		in := instance{sweTask: t, published: row}
		sum := sha256.Sum256([]byte(scripts[t.id]))
		if got := hex.EncodeToString(sum[:])[:16]; got != t.script {
			return nil, fmt.Errorf("%s's eval script is %s, and its grading was written from %s", t.id, got, t.script)
		}
		carried := embedded.FindStringSubmatch(scripts[t.id])
		if carried == nil {
			return nil, fmt.Errorf("%s's eval script carries no test patch", t.id)
		}
		in.graded = carried[2]
		if strings.Contains(scripts[t.id], `printf '\n' >> "$TEST_PATCH_FILE"`) {
			in.graded += "\n"
		}
		all = append(all, in)
	}
	return all, nil
}

// download fetches the dataset at its revision into dir, less what is there.
func download(ctx context.Context, dir string) error {
	for name, sum := range promaxFiles {
		if err := fetchFile(ctx, promaxDataset+promaxRevision+"/"+name, filepath.Join(dir, name), sum); err != nil {
			return err
		}
	}
	return nil
}

// fetchFile downloads one file whose SHA-256 is known, unless it is there.
func fetchFile(ctx context.Context, address, file, want string) error {
	if _, err := os.Stat(file); err == nil {
		return nil
	}
	ask, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	answer, err := http.DefaultClient.Do(ask)
	if err != nil {
		return err
	}
	data, err := io.ReadAll(answer.Body)
	_ = answer.Body.Close()
	if err != nil {
		return err
	}
	if sum := sha256.Sum256(data); hex.EncodeToString(sum[:]) != want {
		return fmt.Errorf("%s is not the file the suite was built from", address)
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	return os.WriteFile(file, data, 0o600)
}

// A fileChange is one file of a patch, under its name before and after. The two are the
// same but for a rename. Gone says the patch deletes it, and New that it adds it.
type fileChange struct {
	From, To  string
	New, Gone bool
}

var diffHead = regexp.MustCompile(`(?m)^diff --git a/(.*?) b/(.*)$`)

// filesOf lists the files a patch changes.
func filesOf(patch string) []fileChange {
	var files []fileChange
	heads := diffHead.FindAllStringSubmatchIndex(patch, -1)
	for i, at := range heads {
		end := len(patch)
		if i+1 < len(heads) {
			end = heads[i+1][0]
		}
		// Only the lines before the first hunk say what became of the file.
		about, _, _ := strings.Cut(patch[at[1]:end], "\n@@")
		files = append(files, fileChange{
			From: patch[at[2]:at[3]], To: patch[at[4]:at[5]],
			New:  strings.Contains(about, "\nnew file mode"),
			Gone: strings.Contains(about, "\ndeleted file mode"),
		})
	}
	return files
}

// goTests are the go test runs that grade a task, each as its arguments.
func (in instance) goTests() [][]string {
	if in.runs != nil {
		return in.runs
	}
	args := []string{"-p", "1"}
	for _, f := range filesOf(in.graded) {
		inside, err := filepath.Rel(in.module, path.Dir(f.To))
		if err != nil || f.Gone {
			continue
		}
		if pkg := "./" + inside; !slices.Contains(args, pkg) {
			args = append(args, pkg)
		}
	}
	return [][]string{args}
}

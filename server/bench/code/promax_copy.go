//go:build codebench

package main

import (
	"context"
	"crypto/sha1" //nolint:gosec // tiktoken-go names its files by it.
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// diskFloor is the free space under which the suite stops.
const diskFloor = 10 << 30

// privateDir holds what an agent must not read: the dataset, the records with
// earlier trials' patches, and their transcripts. The sandbox of a trial's
// server refuses every read of it.
func (b bench) privateDir() string { return filepath.Join(b.scratch, "private") }

// modDir is the module cache every task shares. -prepare fills it, and trials
// run with GOPROXY=off.
func (b bench) modDir() string { return filepath.Join(b.scratch, "mod") }

// warmDir holds one task's caches as every trial of the task finds them, and
// cacheDir a trial's own clone of them, so no trial meets what another built.
func (b bench) warmDir() string { return filepath.Join(b.scratch, "warm") }

// tokenDir holds the encodings flowcraft's tests load from the web, under the
// names their library keeps them by. The official image has them in its own.
func (b bench) tokenDir() string { return filepath.Join(b.scratch, "tiktoken") }

// encodings are those files and their SHA-256.
var encodings = map[string]string{ //nolint:gosec // They are hashes of public files.
	"https://openaipublic.blob.core.windows.net/encodings/cl100k_base.tiktoken": "223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7",
	"https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken":  "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
}

func (b bench) mirror(in instance) string {
	return filepath.Join(b.scratch, "repos", in.id+".git")
}

// goEnv is the settings of everything that runs in a copy, a trial's or a
// grading's, with the caches under caches. The official containers keep UTC,
// and a test of gitea-35775 passes only there.
func (b bench) goEnv(caches string) []string {
	return []string{
		"TZ=UTC", "GOPROXY=off", "GOSUMDB=off", "GOTOOLCHAIN=local", "GOFLAGS=", "GOMODCACHE=" + b.modDir(),
		"TIKTOKEN_CACHE_DIR=" + b.tokenDir(),
		"GOCACHE=" + filepath.Join(caches, "go-build"),
		"GOPLSCACHE=" + filepath.Join(caches, "gopls"),
		"GOLANGCI_LINT_CACHE=" + filepath.Join(caches, "golangci-lint"),
	}
}

// profile is a sandbox that reaches nothing but this machine, and none of the
// folders named. ps is setuid, which a sandbox refuses to run, so it runs
// outside.
func profile(hidden ...string) string {
	var rules strings.Builder
	rules.WriteString(`(version 1)(allow default)(deny network-outbound (remote ip))(allow network-outbound (remote ip "localhost:*"))`)
	rules.WriteString(`(allow process-exec (with no-sandbox) (literal "/bin/ps") (literal "/usr/bin/top"))`)
	for _, dir := range hidden {
		fmt.Fprintf(&rules, "(deny file-read* file-write* (subpath %q))", dir)
	}
	return rules.String()
}

// offline runs a command with no network, as the official runner's containers
// are, and gives all it printed.
func offline(ctx context.Context, dir string, env []string, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "sandbox-exec", append([]string{"-p", profile(), name}, args...)...) //nolint:gosec // The bench wrote the command.
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), env...)
	// Tests leave processes behind. The group goes with the command.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 10 * time.Second
	return cmd.CombinedOutput()
}

// sweGit runs git in a copy or a mirror with an identity and dates that say
// nothing of the task.
func sweGit(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "gc.auto=0"}, args...)...) //nolint:gosec // The bench wrote the arguments.
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=dev", "GIT_AUTHOR_EMAIL=dev@localhost", "GIT_COMMITTER_NAME=dev", "GIT_COMMITTER_EMAIL=dev@localhost",
		"GIT_AUTHOR_DATE=2026-01-01T00:00:00Z", "GIT_COMMITTER_DATE=2026-01-01T00:00:00Z")
	var said strings.Builder
	cmd.Stderr = &said
	printed, err := cmd.Output()
	if err != nil {
		return string(printed), fmt.Errorf("git %s: %w: %s", args[0], err, ending(said.String()))
	}
	return string(printed), nil
}

// fetchBase makes the task's mirror: a bare repository whose branch base is one
// commit with the base commit's tree and no parent. The upstream commit, which
// says who and when, is not kept as a branch, and nothing after it is fetched.
func (b bench) fetchBase(ctx context.Context, in instance) error {
	dir := b.mirror(in)
	if _, err := sweGit(ctx, dir, "rev-parse", "--verify", "--quiet", "refs/heads/base"); err == nil {
		return nil
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if _, err := sweGit(ctx, dir, "init", "--quiet", "--bare"); err != nil {
		return err
	}
	from := "https://github.com/" + in.Repo
	if in.merged != nil {
		from = b.upstream(in.Repo)
	}
	if _, err := sweGit(ctx, dir, "fetch", "--quiet", "--depth", "1", from, in.Base); err != nil {
		return err
	}
	commit, err := sweGit(ctx, dir, "commit-tree", in.Base+"^{tree}", "-m", "Import")
	if err != nil {
		return err
	}
	_, err = sweGit(ctx, dir, "update-ref", "refs/heads/base", strings.TrimSpace(commit))
	return err
}

// toolsOff is what a trial's Claude Code is denied, in both arms: what reads
// the web, what drives a browser, Nyte's script tool, whose only other tools
// here are those, and the tools that wait for an owner who isn't there. A
// denied tool is not offered to the model.
var toolsOff = []string{
	"WebFetch", "WebSearch", "AskUserQuestion",
	"mcp__nyte__browser", "mcp__nyte__codemode", "mcp__nyte__question", "mcp__nyte__request_secret",
}

// serversOff and pluginsOff are the owner's own MCP servers and the plugins
// that bring one. Each reaches the network, and what Claude Code tells the
// model of one that failed depends on when it last failed.
var (
	serversOff = []string{"mobbin", "motion"}
	pluginsOff = []string{"chrome-devtools-mcp@chrome-devtools-plugins", "paper-desktop@paper", "posthog@claude-plugins-official", "figma@claude-plugins-official"}
)

// claudeSettings is Claude Code's own file of settings for one checkout.
func claudeSettings() ([]byte, error) {
	var denied []map[string]string
	for _, name := range serversOff {
		denied = append(denied, map[string]string{"serverName": name})
	}
	plugins := map[string]bool{}
	for _, name := range pluginsOff {
		plugins[name] = false
	}
	return json.Marshal(map[string]any{"permissions": map[string]any{"deny": toolsOff}, "deniedMcpServers": denied, "enabledPlugins": plugins}, json.Deterministic(true))
}

const localSettings = ".claude/settings.local.json"

// sweCopy makes the copy a trial or a grading works in and returns its one
// commit. It has the base commit's tree, no remote and no other history.
func (b bench) sweCopy(ctx context.Context, in instance) (string, error) {
	dir := b.copyDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	for _, args := range [][]string{
		{"init", "--quiet", "--initial-branch=main"},
		{"fetch", "--quiet", b.mirror(in), "base"},
		{"reset", "--quiet", "--hard", "FETCH_HEAD"},
	} {
		if _, err := sweGit(ctx, dir, args...); err != nil {
			return "", err
		}
	}
	// It names the mirror.
	if err := os.Remove(filepath.Join(dir, ".git", "FETCH_HEAD")); err != nil {
		return "", err
	}
	settings, err := claudeSettings()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Join(dir, filepath.Dir(localSettings)), 0o750); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, localSettings), settings, 0o600); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, ".git", "info", "exclude"), []byte("/"+localSettings+"\n"), 0o600); err != nil {
		return "", err
	}
	commit, err := sweGit(ctx, dir, "rev-parse", "HEAD")
	return strings.TrimSpace(commit), err
}

// modules are the folders of a copy with a go.mod.
func modules(dir string) []string {
	var found []string
	_ = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if entry.IsDir() && slices.Contains([]string{".git", "node_modules", "vendor", "testdata", "_output"}, entry.Name()) {
			return filepath.SkipDir
		}
		if entry.Name() == "go.mod" {
			found = append(found, filepath.Dir(path))
		}
		return nil
	})
	return found
}

// tidied are the modules of a copy whose go mod tidy has what it needs. Of
// Kubernetes' many it is the root and the task's.
func tidied(dir string, in instance) []string {
	return slices.DeleteFunc(modules(dir), func(module string) bool {
		own, _ := filepath.Rel(dir, module)
		return in.id == "kubernetes__kubernetes-133982" && own != "." && own != in.module
	})
}

// fetchLinter builds the linter a merged task's repository pins, once for the
// repository, with its own caches, which go when it is built.
func (b bench) fetchLinter(ctx context.Context, in instance) error {
	into := b.linter(in)
	if in.merged == nil || exists(filepath.Join(into, "golangci-lint")) {
		return nil
	}
	if _, err := b.sweCopy(ctx, in); err != nil {
		return err
	}
	if err := os.MkdirAll(into, 0o700); err != nil {
		return err
	}
	caches := filepath.Join(b.scratch, "prepare")
	defer func() { _ = removeAll(caches) }()
	env := append(b.goEnv(caches), "GOPROXY=https://proxy.golang.org", "GOSUMDB=sum.golang.org", "GOMODCACHE="+filepath.Join(caches, "mod"), "GOBIN="+into)
	dir, args := b.copyDir(), []string(nil)
	makefile, _ := os.ReadFile(filepath.Join(dir, "Makefile")) //nolint:gosec // The file is inside the bench's copy.
	own := filepath.Join(dir, "hack", "tools", "golangci-lint")
	switch pinned := lintVersion.FindSubmatch(makefile); {
	case exists(filepath.Join(own, "go.mod")):
		dir, args = own, []string{"build", "-o", filepath.Join(into, "golangci-lint"), "."}
	case pinned != nil:
		dir, args = caches, []string{"install", string(pinned[1])}
	default:
		return fmt.Errorf("%s: nothing says which linter %s uses", in.id, in.Repo)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if said, err := outputWith(ctx, env, dir, "go", args...); err != nil {
		return fmt.Errorf("the linter of %s: %w: %s", in.Repo, err, said)
	}
	return b.clear()
}

// fetchModules downloads, into the shared module cache, every module the base
// and the official patch need, and those go mod tidy reads for either, so a
// trial that adds an import or tidies finds them with the proxy off. This is
// the only step that reaches a module proxy.
func (b bench) fetchModules(ctx context.Context, in instance) error {
	done := filepath.Join(b.privateDir(), "fetched", in.id)
	if _, err := os.Stat(done); err == nil {
		return nil
	}
	if err := errors.Join(b.clear(), b.fetchLinter(ctx, in)); err != nil {
		return err
	}
	env := append(b.goEnv(filepath.Join(b.scratch, "prepare")), "GOPROXY=https://proxy.golang.org", "GOSUMDB=sum.golang.org")
	defer func() { _ = os.RemoveAll(filepath.Join(b.scratch, "prepare")) }()
	for _, patch := range []string{"", in.Patch} {
		if err := b.clear(); err != nil {
			return err
		}
		if _, err := b.sweCopy(ctx, in); err != nil {
			return err
		}
		dir := b.copyDir()
		if exists(filepath.Join(dir, "vendor", "modules.txt")) {
			// Its dependencies are in its tree, and nothing is fetched.
			break
		}
		if patch != "" {
			if err := applyPatch(ctx, dir, []byte(patch)); err != nil {
				return err
			}
			if err := applyPatch(ctx, dir, []byte(in.graded)); err != nil {
				fmt.Printf("%s: the test patch does not go on for the download: %v\n", in.id, err)
			}
		}
		for _, module := range tidied(dir, in) {
			own, _ := filepath.Rel(dir, module)
			for _, args := range [][]string{{"list", "-e", "-deps", "-test", "./..."}, {"mod", "tidy", "-e"}} {
				if said, err := outputWith(ctx, env, module, "go", args...); err != nil {
					fmt.Printf("%s: go %s in %s: %v %.300s\n", in.id, strings.Join(args[:2], " "), own, err, said)
				}
			}
		}
	}
	if err := errors.Join(b.slim(), b.clear(), os.MkdirAll(filepath.Dir(done), 0o700)); err != nil {
		return err
	}
	return os.WriteFile(done, nil, 0o600)
}

// slim removes what nothing reads again: the archives, which Go unpacks once,
// and the files that are not Go in the test data of the dependencies, whose
// tests nobody runs. The Go files there stay: grpc has a package among them
// that go mod tidy looks for.
func (b bench) slim() error {
	if err := os.MkdirAll(b.modDir(), 0o700); err != nil {
		return err
	}
	return filepath.WalkDir(b.modDir(), func(path string, entry fs.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		case strings.HasSuffix(path, ".zip") && strings.HasPrefix(path, filepath.Join(b.modDir(), "cache", "download")):
			return os.Remove(path) //nolint:gosec // Nothing else writes to the bench's module cache.
		case !entry.IsDir() && strings.Contains(path, "/testdata/") && !strings.HasSuffix(path, ".go") && entry.Name() != "go.mod":
			return errors.Join(os.Chmod(filepath.Dir(path), 0o700), os.Remove(path)) //nolint:gosec // The folder is the bench's own.
		}
		return nil
	})
}

// publishes has the modules of the projects that publish under another name
// than their repository's.
var publishes = map[string][]string{
	"go-gitea/gitea":        {"code.gitea.io/gitea", "gitea.dev"},
	"kubernetes/kubernetes": {"k8s.io/kubernetes", "k8s.io/code-generator"},
}

// ownModules are the releases of the tasks' own projects in the module cache
// that no go.mod or go.sum of a base names. One a base names was published
// before the base and can't have its fix. Any other can, and goes.
func (b bench) ownModules(ctx context.Context, all []instance) ([]string, error) {
	var own []string
	named := map[string]bool{}
	for _, in := range all {
		own = append(own, "github.com/"+in.Repo)
		own = append(own, publishes[in.Repo]...)
	}
	// Every base here has a say, and not only those asked for.
	mirrors, err := filepath.Glob(filepath.Join(b.scratch, "repos", "*.git"))
	if err != nil {
		return nil, err
	}
	for _, mirror := range mirrors {
		listed, err := sweGit(ctx, mirror, "grep", "-hE", `^[^/]*[^ ]+/[^ ]+ v[^ ]+`, "base", "--", "*go.mod", "go.mod", "*go.sum", "go.sum")
		if err != nil {
			return nil, err
		}
		for line := range strings.Lines(listed) {
			words := strings.Fields(strings.TrimPrefix(strings.TrimSpace(line), "require "))
			if len(words) > 1 {
				named[words[0]+"@"+strings.TrimSuffix(words[1], "/go.mod")] = true
			}
		}
	}

	var held []string
	for _, project := range own {
		// The module cache writes a capital as an exclamation mark and the
		// small letter.
		escape := func(s string) string {
			return regexp.MustCompile(`[A-Z]`).ReplaceAllStringFunc(s, func(c string) string { return "!" + strings.ToLower(c) })
		}
		unescape := func(s string) string {
			return regexp.MustCompile(`![a-z]`).ReplaceAllStringFunc(s, func(c string) string { return strings.ToUpper(c[1:]) })
		}
		// The project's own folder, a module in a folder of it, or a version.
		roots, _ := filepath.Glob(filepath.Join(b.modDir(), escape(project)+"@*"))
		roots = append(roots, filepath.Join(b.modDir(), escape(project)), filepath.Join(b.modDir(), "cache", "download", escape(project)))
		for _, root := range roots {
			err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
				if err != nil {
					return nil
				}
				inside, _ := filepath.Rel(b.modDir(), path)
				if name, version, ok := strings.Cut(filepath.Base(inside), "@"); ok && name != "" && entry.IsDir() {
					if !named[unescape(filepath.Join(filepath.Dir(inside), name))+"@"+unescape(version)] {
						held = append(held, path)
					}
					return filepath.SkipDir
				}
				of, file, ok := strings.Cut(strings.TrimPrefix(inside, "cache/download/"), "/@v/")
				if !ok || entry.IsDir() || file == "list" || file == "list.lock" {
					return nil
				}
				if version := strings.TrimSuffix(file, filepath.Ext(file)); !named[unescape(of)+"@"+unescape(version)] {
					held = append(held, path)
				}
				return nil
			})
			if err != nil {
				return nil, err
			}
		}
	}
	return held, nil
}

// removeAll removes a folder whose folders may be read-only, as a module cache
// has them.
func removeAll(dir string) error {
	_ = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err == nil && entry.IsDir() {
			_ = os.Chmod(path, 0o700) //nolint:gosec // The walk is inside the bench's own cache.
		}
		return nil
	})
	return os.RemoveAll(dir)
}

// room says whether the disk has the space the suite needs left.
func (b bench) room() error {
	var disk unix.Statfs_t
	if err := unix.Statfs(b.scratch, &disk); err != nil {
		return err
	}
	if free := disk.Bavail * uint64(disk.Bsize); free < diskFloor {
		return fmt.Errorf("the disk has %.1f GB free, under the %d GB the suite leaves", float64(free)/1e9, diskFloor>>30)
	}
	return nil
}

// prepare downloads all that the suite needs, so that nothing after it does.
func (b bench) prepare(ctx context.Context, all []instance) error {
	for address, sum := range encodings {
		name := sha1.Sum([]byte(address)) //nolint:gosec // The library names its files so.
		if err := fetchFile(ctx, address, filepath.Join(b.tokenDir(), hex.EncodeToString(name[:])), sum); err != nil {
			return err
		}
	}
	for _, in := range all {
		began := time.Now()
		if err := b.room(); err != nil {
			return err
		}
		if err := b.fetchBase(ctx, in); err != nil {
			return err
		}
		if err := b.fetchModules(ctx, in); err != nil {
			return err
		}
		fmt.Printf("%-46s prepared in %3.0f s\n", in.id, time.Since(began).Seconds())
	}
	own, err := b.ownModules(ctx, all)
	if err != nil {
		return err
	}
	for _, path := range own {
		if err := removeAll(path); err != nil {
			return err
		}
		fmt.Printf("removed %s: a release of a task's own project no base names\n", strings.TrimPrefix(path, b.modDir()+"/"))
	}
	return nil
}

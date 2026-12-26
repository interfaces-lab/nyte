package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/ownerenv"
	"github.com/interfaces-lab/nyte/server/internal/programs"
)

var patchFlags = []string{
	"-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false", "-c", "diff.autoRefreshIndex=false",
	"diff", "--no-color", "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers", "--indent-heuristic",
	"-U3", "--inter-hunk-context=0", "--default-prefix", "--full-index", "-M", "-l1000", "-O/dev/null", "--no-relative", "--submodule=short",
}

var userGit = sync.OnceValues(func() (string, error) {
	_ = ownerenv.Wait(context.Background())
	found, err := programs.Find(context.Background(), "git")
	if err != nil {
		return "", err
	}
	where := exec.CommandContext(context.Background(), found, "--exec-path")
	where.Dir = programs.Neutral
	if libexec, err := where.Output(); err == nil {
		direct := filepath.Join(strings.TrimSpace(string(libexec)), "git")
		if _, err := os.Stat(direct); err == nil {
			return direct, nil
		}
	}
	return found, nil
})

// UserGit is the owner's git itself, whatever folder it is then started in.
func UserGit() (string, error) { return userGit() }

type Git struct {
	Dir, Common string
	Objects     string
	Top         string
	Bare        bool
}

const gitsLimit = 1024

var gits struct {
	mu    sync.Mutex
	known map[string]knownGit
}

type knownGit struct {
	git   Git
	marks []gitMark
	// filled is whether git was seen to have checked files out in the folder.
	filled bool
}

type gitMark struct {
	ino     uint64
	changed int64
}

func markOf(path string) gitMark {
	var info unix.Stat_t
	switch {
	case unix.Lstat(path, &info) != nil:
		return gitMark{}
	case info.Mode&unix.S_IFMT == unix.S_IFDIR:
		return gitMark{ino: info.Ino}
	}
	return gitMark{ino: info.Ino, changed: info.Ctim.Nano()}
}

func GitOf(ctx context.Context, folder string) (Git, error) {
	// The marks are those of the folders the folder is really in: a link can
	// lead past the .git that decides.
	if resolved, err := filepath.EvalSymlinks(folder); err == nil {
		folder = resolved
	}
	marks := []gitMark{markOf(folder)}
	marked := false
	for dir := folder; ; dir = filepath.Dir(dir) {
		// WARNING: git init makes objects last, and until then git answers with the repository around the new one.
		for _, name := range []string{".git", "HEAD", ".git/objects"} {
			mark := markOf(filepath.Join(dir, name))
			marks = append(marks, mark)
			marked = marked || mark != gitMark{}
		}
		if dir == filepath.Dir(dir) {
			break
		}
	}
	gits.mu.Lock()
	known, ok := gits.known[folder]
	gits.mu.Unlock()
	if ok && slices.Equal(known.marks, marks) {
		return known.git, nil
	}

	flags := []string{"rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--git-path", "objects", "--is-bare-repository"}
	out, err := look(ctx, folder, nil, nil, append(flags, "--show-toplevel")...)
	if err != nil && ctx.Err() == nil {
		out, err = look(ctx, folder, nil, nil, flags...)
	}
	if ctx.Err() != nil {
		return Git{}, ctx.Err()
	}
	var g Git
	if lines := strings.Split(strings.TrimSuffix(string(out), "\n"), "\n"); err == nil && len(lines) >= 4 {
		g = Git{Dir: lines[0], Common: lines[1], Objects: lines[2], Bare: lines[3] == "true"}
		if len(lines) == 5 {
			g.Top = lines[4]
		}
	}

	// A .git or HEAD git doesn't take for a repository may be one that git
	// init is still making, so git is asked again until it does.
	if g.Dir == "" && marked {
		return g, nil
	}
	gits.mu.Lock()
	if gits.known == nil || len(gits.known) >= gitsLimit {
		gits.known = map[string]knownGit{}
	}
	gits.known[folder] = knownGit{git: g, marks: marks}
	gits.mu.Unlock()
	return g, nil
}

func MainFolder(ctx context.Context, folder string) (string, error) {
	g, err := GitOf(ctx, folder)
	if err != nil || g.Top == "" || g.Dir == g.Common || filepath.Base(g.Common) != ".git" {
		return folder, err
	}
	main := filepath.Dir(g.Common)
	resolved, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return "", err
	}
	top := Above(resolved, g.Top)
	if top == "" {
		return folder, nil
	}
	inside, err := filepath.Rel(top, resolved)
	if err != nil {
		return "", err
	}
	if info, err := os.Stat(filepath.Join(main, inside)); err != nil || !info.IsDir() {
		return main, nil
	}
	return filepath.Join(main, inside), nil
}

// Checkout is the checkout a folder is in, as far as that can be told for sure.
type Checkout struct {
	// Top is the folder that holds it: the folder asked about or one above it,
	// or nothing when no repository is there.
	Top string
	// Main is, for a linked worktree, the top of its repository's main checkout,
	// or the repository itself when it is bare.
	Main string
	// Unsure is whether Top may be a worktree of a repository that can't be told.
	Unsure bool
}

// CheckoutOf finds the checkout of a folder, given by its resolved path.
//
// WARNING: a folder is trusted by this. Whoever made the folder also wrote its
// .git, and may have brought the git folder that names with a config of its own,
// so only what the repository itself keeps is believed.
func CheckoutOf(ctx context.Context, folder string) (Checkout, error) {
	g, err := GitOf(ctx, folder)
	if err != nil {
		return Checkout{}, err
	}
	top := ""
	if g.Top != "" {
		top = Above(folder, g.Top)
	}
	if top == "" {
		for at := folder; ; at = filepath.Dir(at) {
			info, err := os.Lstat(filepath.Join(at, ".git"))
			switch {
			case err == nil && at != folder:
				return CheckoutOf(ctx, at)
			case err == nil:
				// The .git of a linked worktree is a file, which can be a link.
				return Checkout{Top: at, Unsure: !info.IsDir()}, nil
			case at == filepath.Dir(at):
				return Checkout{}, nil
			}
		}
	}
	if g.Dir == g.Common {
		return Checkout{Top: top}, nil
	}
	main, err := mainOf(ctx, g)
	return Checkout{Top: top, Main: main, Unsure: main == ""}, err
}

// mainOf is the main checkout of a linked worktree, or the repository when it is
// bare, or nothing when the repository doesn't say so itself.
func mainOf(ctx context.Context, g Git) (string, error) {
	if !sameFolder(filepath.Dir(g.Dir), filepath.Join(g.Common, "worktrees")) {
		return "", nil
	}
	named, err := os.ReadFile(filepath.Join(g.Dir, "gitdir"))
	if err != nil {
		return "", nil //nolint:nilerr // A repository that names no worktree here has none.
	}
	link := strings.TrimSpace(string(named))
	if !filepath.IsAbs(link) {
		link = filepath.Join(g.Dir, link)
	}
	// The folders are compared and not the .git files, which can be links. A
	// folder made again where a worktree was, with its .git, is that worktree to
	// git too: nothing the repository keeps tells the two apart.
	if !sameFolder(filepath.Dir(link), g.Top) {
		return "", nil
	}

	main := g.Common
	if filepath.Base(main) == ".git" {
		main = filepath.Dir(main)
	}
	own, err := GitOf(ctx, main)
	switch {
	case err != nil || own.Dir != g.Common:
		return "", err
	case own.Bare:
		return g.Common, nil
	case own.Top != main:
		return "", nil
	}
	if filled, err := filled(ctx, main); err != nil || !filled {
		return "", err
	}
	return main, nil
}

// filled says whether git checked files out in a folder: whether one is there
// that the index has, by its inode and the time it was changed. Git takes the
// folder a .git is in for its checkout, and nothing in the .git says when the
// checkout is elsewhere, as git clone --separate-git-dir has it. A checkout that
// was copied is not filled until a git status of its owner's reads it again.
func filled(ctx context.Context, top string) (bool, error) {
	gits.mu.Lock()
	seen := gits.known[top].filled
	gits.mu.Unlock()
	if seen {
		return true, nil
	}
	reading, stop := context.WithCancel(ctx)
	defer stop()
	cmd, stderr, err := plainGit(reading, top, nil, nil, []string{"ls-files", "-z", "--debug"})
	if err != nil {
		return false, err
	}
	out, err := atMost(ctx, cmd, stderr, stop, 1<<20)
	if err != nil {
		return false, ctx.Err()
	}
	// Each file is its name, a NUL, and five lines that start with two spaces.
	name, rest, _ := strings.Cut(string(out), "\x00")
	for name != "" {
		lines := strings.SplitN(rest, "\n", 6)
		if len(lines) < 6 {
			break
		}
		var info unix.Stat_t
		if unix.Lstat(filepath.Join(top, name), &info) == nil &&
			lines[1] == fmt.Sprintf("  mtime: %d:%d", info.Mtim.Sec, info.Mtim.Nsec) &&
			strings.HasSuffix(lines[2], fmt.Sprintf("\tino: %d", uint32(info.Ino))) { //nolint:gosec // G115: the index keeps an inode's lower 32 bits.
			gits.mu.Lock()
			if known, ok := gits.known[top]; ok {
				known.filled = true
				gits.known[top] = known
			}
			gits.mu.Unlock()
			return true, nil
		}
		name, rest, _ = strings.Cut(lines[5], "\x00")
	}
	return false, nil
}

// Above is the folder itself or the one above it that is top, by the folder's
// own path, or nothing when the folder isn't in top.
func Above(folder, top string) string {
	want, err := os.Stat(top)
	if err != nil {
		return ""
	}
	for at := folder; ; at = filepath.Dir(at) {
		if info, err := os.Stat(at); err == nil && os.SameFile(info, want) {
			return at
		}
		if at == filepath.Dir(at) {
			return ""
		}
	}
}

func sameFolder(a, b string) bool {
	one, err := os.Stat(a)
	if err != nil {
		return false
	}
	other, err := os.Stat(b)
	return err == nil && os.SameFile(one, other)
}

type gitError struct {
	code int
	said string
}

func (e *gitError) Error() string { return fmt.Sprintf("git exited with %d: %s", e.code, e.said) }

func withRepo[T any](ctx context.Context, w *Workspace, folder string, fn func(*repository) (T, error)) (T, error) {
	repo, release, err := w.repository(ctx, folder)
	if err != nil {
		var zero T
		return zero, err
	}
	defer release()
	return fn(repo)
}

func (r *repository) git(ctx context.Context, args ...string) ([]byte, error) {
	return r.ask(ctx, r.env, nil, args...)
}

func (r *repository) ask(ctx context.Context, env []string, input []byte, args ...string) ([]byte, error) {
	return ask(r.w.guarded(ctx), r.root, env, input, args...)
}

func ask(ctx context.Context, dir string, env []string, input []byte, args ...string) ([]byte, error) {
	cmd, stderr, err := gitCommand(ctx, dir, env, input, args)
	if err != nil {
		return nil, err
	}
	out, err := cmd.Output()
	return out, exitError(ctx, err, stderr)
}

// look is ask for a command that starts nothing a repository's config names and
// puts no file through a filter. It is what trust itself is found out with.
func look(ctx context.Context, dir string, env []string, input []byte, args ...string) ([]byte, error) {
	cmd, stderr, err := plainGit(ctx, dir, env, input, args)
	if err != nil {
		return nil, err
	}
	out, err := cmd.Output()
	return out, exitError(ctx, err, stderr)
}

func (r *repository) askAtMost(ctx context.Context, env []string, input []byte, limit int64, args ...string) ([]byte, error) {
	reading, stop := context.WithCancel(r.w.guarded(ctx))
	defer stop()
	cmd, stderr, err := gitCommand(reading, r.root, env, input, args)
	if err != nil {
		return nil, err
	}
	return atMost(ctx, cmd, stderr, stop, limit)
}

func atMost(ctx context.Context, cmd *exec.Cmd, stderr *bytes.Buffer, stop func(), limit int64) ([]byte, error) {
	printed, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	out, readErr := io.ReadAll(io.LimitReader(printed, limit))
	if int64(len(out)) == limit {
		stop()
		_ = cmd.Wait()
		return out, nil
	}
	return out, exitError(ctx, errors.Join(readErr, cmd.Wait()), stderr)
}

var gitConfig = []string{"-c", "core.quotePath=off", "-c", "color.ui=false", "-c", "core.fsmonitor=false"}

// gitCommand is a git command that Nyte runs by itself. How much of what the
// repository's config names it may start is for guardFor to say. No hook file is
// run and nothing is fetched here, in any folder.
func gitCommand(ctx context.Context, dir string, env []string, input []byte, args []string) (*exec.Cmd, *bytes.Buffer, error) {
	g, err := guardFor(ctx, dir, env, args)
	if err != nil {
		return nil, nil, err
	}
	return plainGit(ctx, dir, append(g.env, env...), input, slices.Concat([]string{"-c", "core.hooksPath=/dev/null"}, g.args))
}

func plainGit(ctx context.Context, dir string, env []string, input []byte, args []string) (*exec.Cmd, *bytes.Buffer, error) {
	path, err := userGit()
	if err != nil {
		return nil, nil, err
	}
	cmd := exec.CommandContext(ctx, path, slices.Concat(gitConfig, args)...)
	cmd.Dir = dir
	base := slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_DIFF_OPTS=") || strings.HasPrefix(v, "GIT_EXTERNAL_DIFF=")
	})
	cmd.Env = append(append(base, "GIT_OPTIONAL_LOCKS=0", "GIT_NO_LAZY_FETCH=1", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C"), env...)
	if input != nil {
		cmd.Stdin = bytes.NewReader(input)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	return cmd, &stderr, nil
}

func exitError(ctx context.Context, err error, stderr *bytes.Buffer) error {
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && ctx.Err() == nil {
		return &gitError{code: exit.ExitCode(), said: string(bytes.TrimSpace(stderr.Bytes()))}
	}
	return err
}

func unresolved(err error) error {
	if failed, ok := errors.AsType[*gitError](err); ok {
		return &api.Error{Code: api.CodeNotFound, Message: failed.said}
	}
	return err
}

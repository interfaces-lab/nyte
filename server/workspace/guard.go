package workspace

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/programs"
)

// Trust says whether the owner trusts a folder, and whether they trust the whole
// of it: they denied nothing below it.
type Trust func(ctx context.Context, folder string) (trusted, whole bool, err error)

// A repository's own config names programs that git starts: filters, hooks and
// more. In a folder that isn't trusted git doesn't read that config. It reads one
// Nyte writes, which has the settings below and no other, so what a setting of
// some later git starts isn't started either, and a config that changes while
// git runs changes nothing. GIT_COMMON_DIR names the folder that config is in,
// and everything else in there is a link to what the repository has.
var (
	copied = map[string][]string{
		"core":      {"repositoryformatversion", "filemode", "ignorecase", "precomposeunicode", "symlinks", "autocrlf", "eol", "safecrlf", "trustctime", "checkstat", "bare", "sparsecheckout", "sparsecheckoutcone", "excludesfile", "attributesfile", "abbrev", "bigfilethreshold", "logallrefupdates", "sharedrepository"},
		"user":      {"name", "email", "signingkey", "useconfigonly"},
		"author":    {"name", "email"},
		"committer": {"name", "email"},
		"commit":    {"gpgsign", "cleanup"},
		"gpg":       {"format"},
		"i18n":      {"commitencoding", "logoutputencoding"},
		"branch":    {"remote", "merge", "pushremote", "autosetupmerge", "autosetuprebase"},
		"checkout":  {"defaultremote", "guess"},
		"remote":    {"url", "pushurl", "fetch", "push", "pushdefault", "promisor", "partialclonefilter", "tagopt", "gh-resolved"},
		"url":       {"insteadof", "pushinsteadof"},
		"diff":      {"renames", "renamelimit", "binary"},
		"status":    {"renames", "renamelimit"},
		"log":       {"mailmap"},
		"mailmap":   {"file", "blob"},
		"blame":     {"ignorerevsfile"},
		"index":     {"version", "sparse"},
		"lfs":       {"url", "pushurl", "storage", "repositoryformatversion"},
	}
	// extensions change how a repository is read, so one that isn't known here
	// can't be left out.
	extensions = []string{"noop", "noop-v1", "objectformat", "compatobjectformat", "refstorage", "partialclone", "preciousobjects", "relativeworktrees", "submodulepathconfig"}
	linked     = []string{"info", "logs", "refs", "reftable", "packed-refs", "shallow", "worktrees", "modules", "rr-cache"}
	// filtered are the commands that put files through filters.
	filtered = []string{"add", "update-index", "restore", "switch", "read-tree", "apply", "worktree"}
	reaching = []string{"push", "fetch", "ls-remote"}
	// hooked are the hooks of each command an owner's call runs.
	hooked = map[string][]string{
		"add":      {"post-index-change"},
		"apply":    {"post-index-change"},
		"reset":    {"post-index-change"},
		"restore":  {"post-index-change"},
		"branch":   {"reference-transaction"},
		"push":     {"pre-push", "reference-transaction"},
		"switch":   {"post-checkout", "reference-transaction", "post-index-change"},
		"worktree": {"post-checkout", "reference-transaction", "post-index-change"},
		"commit":   {"pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "reference-transaction", "post-index-change", "pre-auto-gc"},
	}
)

const (
	settingsLast   = 5 * time.Second
	settingsWithin = 10 * time.Second
)

// settings is what Nyte took from the config of a repository nobody trusts, and
// what it left out. named are the hooks the config names, and files those that
// are files. signs are the settings that name a program commits are signed with,
// when they are signed. near are the remotes on this machine.
type settings struct {
	mu                          sync.Mutex
	dir, text                   string
	read                        time.Time
	marks                       [2]gitMark
	filters, named, files, near []string
	signs                       []string
	connects                    bool
}

type guardKey struct{}

// guarded lets the git commands of a context run, each as far as the owner trusts
// the folder it is for. Without it gitCommand refuses.
func (w *Workspace) guarded(ctx context.Context) context.Context {
	return context.WithValue(ctx, guardKey{}, w)
}

// guard is how a git command is run in a repository: its environment, and its
// arguments.
type guard struct {
	env, args []string
	// whole is whether git may look into the submodules.
	whole bool
	// from is what was taken from the config, unless git may read it itself.
	from *settings
}

// commandAt is where the command is among git's arguments, after its options.
func commandAt(args []string) int {
	at := 0
	for args[at] == "-c" {
		at += 2
	}
	return at
}

func commandOf(args []string) string { return args[commandAt(args)] }

func guardFor(ctx context.Context, dir string, env, args []string) (guard, error) {
	w, _ := ctx.Value(guardKey{}).(*Workspace)
	if w == nil {
		return guard{}, fmt.Errorf("git %s was asked for without saying whose trust counts", commandOf(args))
	}
	if commandOf(args) == "init" || slices.ContainsFunc(env, func(v string) bool { return strings.HasPrefix(v, "GIT_DIR=") }) {
		return guard{args: args, whole: true}, nil // A repository Nyte makes for itself.
	}
	g, err := GitOf(ctx, dir)
	if err != nil {
		return guard{}, err
	}
	if g.Dir == "" {
		return guard{}, &gitError{code: 128, said: "fatal: not a git repository: " + dir}
	}
	top := cmp.Or(g.Top, dir)
	// The folder's config can name a checkout that is another repository's.
	own, err := GitOf(ctx, top)
	if err != nil {
		return guard{}, err
	}
	trusted, whole := false, false
	if w.Trusts != nil && own.Dir == g.Dir {
		if trusted, whole, err = w.Trusts(ctx, top); err != nil {
			return guard{}, err
		}
	}
	if ctx.Value(untrustedKey{}) != nil {
		trusted = false
	}
	args = sparing(args)
	made := guard{args: args, whole: trusted && whole}
	if !made.whole {
		made.args = outsideSubmodules(args)
	}
	if trusted {
		return made, nil
	}
	if made.from, err = w.settings(ctx, g, commandOf(args)); err != nil {
		if ctx.Err() != nil {
			return guard{}, ctx.Err()
		}
		return guard{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("Trust this folder to use Git in it. It isn't trusted, and Nyte can't tell what its Git configuration would start: %v", err)}
	}
	if err := made.refuseFilters(env); err != nil {
		return guard{}, err
	}
	made.env = append(programs.Env(dir, g.Top), "GIT_DIR="+g.Dir, "GIT_COMMON_DIR="+made.from.dir)
	if g.Top != "" {
		made.env = append(made.env, "GIT_WORK_TREE="+g.Top)
	}
	if commandOf(args) == "worktree" {
		// Git makes the folder when it needs it, but not through a link.
		if err := os.MkdirAll(filepath.Join(g.Common, "worktrees"), 0o755); err != nil { //nolint:gosec // G301: as git makes it.
			return guard{}, err
		}
	}
	return made, nil
}

// outsideSubmodules keeps a command from asking for a submodule's status, which
// git does by running git there, with the submodule's own config.
func outsideSubmodules(args []string) []string {
	if !slices.Contains([]string{"status", "diff", "diff-index", "diff-files"}, commandOf(args)) || slices.Contains(args, "--ignore-submodules=all") {
		return args
	}
	args = slices.DeleteFunc(slices.Clone(args), func(arg string) bool { return strings.HasPrefix(arg, "--ignore-submodules") })
	return slices.Insert(args, commandAt(args)+1, "--ignore-submodules=dirty")
}

// refuseFilters refuses a command that would write files, or the owner's index,
// without a filter that is off.
func (g guard) refuseFilters(env []string) error {
	command := commandOf(g.args)
	switch {
	case len(g.from.filters) == 0 || !slices.Contains(filtered, command),
		command == "read-tree" && !slices.Contains(g.args, "-u"),
		command == "worktree" && (!slices.Contains(g.args, "add") || slices.Contains(g.args, "--no-checkout")),
		slices.ContainsFunc(env, func(v string) bool { return strings.HasPrefix(v, "GIT_INDEX_FILE=") }):
		return nil
	}
	return waitsForTrust("the filter " + strings.Join(g.from.filters, ", "))
}

// refuseOwners refuses what the owner asked for when it would go without a hook
// or a way to connect that is off.
func (g guard) refuseOwners() error {
	if g.from == nil {
		return nil
	}
	command := commandOf(g.args)
	var hooks []string
	if events, ok := hooked[command]; ok {
		hooks = slices.Clone(g.from.named)
		for _, file := range g.from.files {
			if slices.Contains(events, file) {
				hooks = append(hooks, file)
			}
		}
	}
	switch {
	case len(hooks) > 0:
		return waitsForTrust("the hook " + strings.Join(hooks, ", "))
	case g.from.connects && slices.Contains(reaching, command):
		return waitsForTrust("its own SSH, HTTP or credential settings")
	}
	return nil
}

func waitsForTrust(what string) error {
	return &api.Error{Code: api.CodeConflict, Message: "Trust this folder first. Git would use " + what + " here, which the repository sets up, and Nyte leaves that off until the folder is trusted."}
}

// whole says whether git may look into everything in the repository, and refuses
// where a file would be taken in without a filter that is off.
func (r *repository) whole(ctx context.Context) (guard, error) {
	return guardFor(r.w.guarded(ctx), r.root, nil, []string{"add"})
}

// allowed refuses a command of the owner's before anything is done for it.
func (r *repository) allowed(ctx context.Context, command string) error {
	g, err := guardFor(r.w.guarded(ctx), r.root, nil, []string{command})
	if err != nil {
		return err
	}
	return g.refuseOwners()
}

// withheld lists what is off in the repository because its folder isn't trusted.
func (r *repository) withheld(ctx context.Context) ([]string, error) {
	g, err := guardFor(r.w.guarded(ctx), r.root, nil, []string{"status"})
	if err != nil || g.from == nil {
		return nil, err
	}
	var off []string
	for _, name := range g.from.filters {
		off = append(off, "filter "+name)
	}
	for _, name := range slices.Concat(g.from.named, g.from.files) {
		off = append(off, "hook "+name)
	}
	for _, name := range g.from.signs {
		off = append(off, "program "+name)
	}
	if g.from.connects {
		off = append(off, "connection settings")
	}
	for _, name := range g.from.near {
		off = append(off, "remote "+name)
	}
	return off, nil
}

// settings answers from what was read a moment ago, but for a command that a
// filter or a hook could be missing from.
func (w *Workspace) settings(ctx context.Context, g Git, command string) (*settings, error) {
	lasts := settingsLast
	if _, ok := hooked[command]; ok || slices.Contains(filtered, command) || slices.Contains(reaching, command) {
		lasts = 0
	}
	w.mu.Lock()
	at := key(g.Dir + "\x00" + g.Common)
	s, ok := w.guards[at]
	if !ok {
		s = &settings{dir: filepath.Join(w.dir, "guards", at)}
		w.guards[at] = s
	}
	w.mu.Unlock()

	s.mu.Lock()
	defer s.mu.Unlock()
	marks := [2]gitMark{markOf(filepath.Join(g.Common, "config")), markOf(filepath.Join(g.Dir, "config.worktree"))}
	if marks != s.marks || time.Since(s.read) > lasts {
		within, cancel := context.WithTimeout(ctx, settingsWithin)
		defer cancel()
		began := time.Now()
		if err := s.take(within, g); err != nil {
			s.read = time.Time{}
			return nil, err
		}
		s.marks, s.read = marks, began
	}
	return &settings{dir: s.dir, text: s.text, filters: s.filters, named: s.named, files: s.files, signs: s.signs, near: s.near, connects: s.connects}, nil
}

// env has git take the repository as it was found.
func (g Git) env() []string {
	env := []string{"GIT_DIR=" + g.Dir}
	if g.Top != "" {
		env = append(env, "GIT_WORK_TREE="+g.Top)
	}
	return env
}

// take reads the repository's config and writes the one git gets instead.
func (s *settings) take(ctx context.Context, g Git) error {
	at := cmp.Or(g.Top, g.Dir)
	env := g.env()
	out, err := look(ctx, at, env, nil, "config", "--list", "--show-scope", "-z")
	if err != nil {
		return err
	}
	var text strings.Builder
	filters, owners := map[string]string{}, map[string]string{}
	var tracked []string
	s.named, s.signs, s.connects = nil, nil, false
	signed := false
	read, ownHooks, ownersHooks := false, false, false
	storage := filepath.Join(g.Common, "lfs")
	fields := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	for i := 0; i+1 < len(fields); i += 2 {
		name, value, valued := strings.Cut(fields[i+1], "\n")
		section, rest, _ := strings.Cut(name, ".")
		within, variable := "", rest
		if before, after, found := strings.CutLast(rest, "."); found {
			within, variable = before, after
		}
		program := section == "filter" && slices.Contains([]string{"clean", "smudge", "process"}, variable)
		if name == "commit.gpgsign" {
			signed = !valued || !slices.Contains([]string{"", "0", "false", "no", "off"}, strings.ToLower(value))
		}
		if scope := fields[i]; scope != "local" && scope != "worktree" {
			ownersHooks = ownersHooks || name == "core.hookspath"
			if program {
				owners[rest] = value
			}
			continue
		}
		read = true
		if section == "branch" && variable == "remote" && value != "." {
			tracked = append(tracked, value)
		}
		switch {
		case program:
			filters[rest] = value
		case section == "gpg" && (variable == "program" || variable == "defaultkeycommand"):
			s.signs = append(s.signs, name)
		case section == "hook":
			s.named = append(s.named, within)
		case name == "core.hookspath":
			ownHooks = true
		case connecting(section, variable):
			s.connects = true
		case name == "extensions.worktreeconfig":
			// Both files were read, and git must not read the other by itself.
		case section == "extensions" && !slices.Contains(extensions, variable):
			return fmt.Errorf("it uses %s", name)
		case name == "lfs.storage" && value != "":
			storage = value
			if !filepath.IsAbs(storage) {
				storage = filepath.Join(g.Common, storage)
			}
		case section == "extensions" || slices.Contains(copied[section], variable):
			setting(&text, section, within, variable, value, valued)
		}
	}
	if !read {
		if err := empty(ctx, at, filepath.Join(g.Common, "config")); err != nil {
			return err
		}
	}
	setting(&text, "lfs", "", "storage", storage, true)
	// Git runs itself in a submodule, whose config is another, and cleans up in
	// the background, where the links would be in its way.
	setting(&text, "submodule", "", "recurse", "false", true)
	setting(&text, "gc", "", "auto", "0", true)
	setting(&text, "maintenance", "", "auto", "false", true)
	// A repository on this machine runs its own hooks when it is pushed to, and
	// the remote can be the repository itself.
	setting(&text, "protocol", "file", "allow", "never", true)
	setting(&text, "protocol", "ext", "allow", "never", true)

	s.named = slices.Compact(slices.Sorted(slices.Values(s.named)))
	s.signs = slices.Compact(slices.Sorted(slices.Values(s.signs)))
	if !signed {
		s.signs = nil
	}
	// A filter the owner has too, by the same command, isn't missing: theirs runs.
	s.filters, s.files = nil, nil
	for _, program := range slices.Sorted(maps.Keys(filters)) {
		name, _, _ := strings.CutLast(program, ".")
		if value, theirs := owners[program]; (!theirs || value != filters[program]) && !slices.Contains(s.filters, name) {
			s.filters = append(s.filters, name)
		}
	}
	if ownHooks || !ownersHooks {
		if s.files, err = hookFiles(ctx, at, env); err != nil {
			return err
		}
	}
	if s.near, err = nearRemotes(ctx, at, env, tracked); err != nil {
		return err
	}
	s.text = text.String()
	return s.write(g)
}

// connecting is whether a setting has a say in how git reaches a remote.
func connecting(section, variable string) bool {
	switch section {
	case "credential", "http":
		return true
	case "core":
		return slices.Contains([]string{"sshcommand", "askpass", "gitproxy"}, variable)
	case "remote":
		return slices.Contains([]string{"receivepack", "uploadpack", "vcs", "proxy"}, variable)
	}
	return false
}

// tracking are the commands that write to the config what a branch tracks.
var tracking = []string{"branch", "switch", "worktree"}

// tracked gives a command a config of its own to write to. kept puts what it
// wrote about branches into the repository's config, which git doesn't get.
func (r *repository) tracked(ctx context.Context, made guard) (_ guard, kept func(context.Context) error, err error) {
	g, err := GitOf(ctx, r.root)
	if err != nil {
		return guard{}, nil, err
	}
	dir, err := os.MkdirTemp(filepath.Dir(made.from.dir), "own-")
	if err != nil {
		return guard{}, nil, err
	}
	own := &settings{dir: dir, text: made.from.text}
	if err := own.write(g); err != nil {
		return guard{}, nil, errors.Join(err, os.RemoveAll(dir))
	}
	made.env = append(slices.DeleteFunc(slices.Clone(made.env), func(v string) bool { return strings.HasPrefix(v, "GIT_COMMON_DIR=") }), "GIT_COMMON_DIR="+dir)
	return made, func(ctx context.Context) error {
		defer os.RemoveAll(dir)
		if text, err := os.ReadFile(filepath.Join(dir, "config")); err != nil || string(text) == own.text { //nolint:gosec // G304: the folder this made.
			return err
		}
		had, err := branchSettings(ctx, r.root, filepath.Join(made.from.dir, "config"))
		if err != nil {
			return err
		}
		has, err := branchSettings(ctx, r.root, filepath.Join(dir, "config"))
		if err != nil {
			return err
		}
		for _, name := range slices.Sorted(maps.Keys(has)) {
			if slices.Equal(has[name], had[name]) {
				continue
			}
			for i, value := range has[name] {
				how := "--add"
				if i == 0 {
					how = "--replace-all"
				}
				if _, err := look(ctx, r.root, nil, nil, "config", "--file", filepath.Join(g.Common, "config"), how, name, value); err != nil {
					return said("config", err)
				}
			}
		}
		return nil
	}, nil
}

func branchSettings(ctx context.Context, at, config string) (map[string][]string, error) {
	out, err := look(ctx, at, nil, nil, "config", "--file", config, "--list", "-z")
	if err != nil {
		return nil, err
	}
	found := map[string][]string{}
	for entry := range strings.SplitSeq(string(out), "\x00") {
		if name, value, _ := strings.Cut(entry, "\n"); strings.HasPrefix(name, "branch.") {
			found[name] = append(found[name], value)
		}
	}
	return found, nil
}

// empty refuses a config that has settings, for when git listed none of them.
func empty(ctx context.Context, at, config string) error {
	if _, err := os.Stat(config); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	has, err := look(ctx, at, nil, nil, "config", "--file", config, "--list", "-z")
	if err != nil {
		return err
	}
	if len(has) > 0 {
		return errors.New("git reads nothing in it")
	}
	return nil
}

// nearRemotes are the remotes on this machine, with the paths that branches
// track in place of a remote.
func nearRemotes(ctx context.Context, at string, env, tracked []string) ([]string, error) {
	out, err := look(ctx, at, env, nil, "remote", "-v")
	if err != nil {
		return nil, err
	}
	var near, all []string
	for line := range strings.Lines(string(out)) {
		name, address, _ := strings.Cut(line, "\t")
		all = append(all, name)
		if onThisMachine(withoutUser(address)) {
			near = append(near, name)
		}
	}
	for _, name := range tracked {
		if !slices.Contains(all, name) && onThisMachine(withoutUser(name)) {
			near = append(near, name)
		}
	}
	slices.Sort(near)
	return slices.Compact(near), nil
}

func hooksDir(ctx context.Context, at string, env []string) (string, error) {
	out, err := look(ctx, at, env, nil, "rev-parse", "--path-format=absolute", "--git-path", "hooks")
	return strings.TrimSuffix(string(out), "\n"), err
}

func hookFiles(ctx context.Context, at string, env []string) ([]string, error) {
	dir, err := hooksDir(ctx, at, env)
	if err != nil {
		return nil, err
	}
	var files []string
	for _, events := range hooked {
		for _, event := range events {
			if info, err := os.Stat(filepath.Join(dir, event)); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
				files = append(files, event)
			}
		}
	}
	slices.Sort(files)
	return slices.Compact(files), nil
}

var quoted = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`, "\t", `\t`, "\b", `\b`)

func setting(text *strings.Builder, section, within, variable, value string, valued bool) {
	text.WriteString("[" + section)
	if within != "" {
		text.WriteString(` "` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(within) + `"`)
	}
	text.WriteString("]\n\t" + variable)
	if valued {
		text.WriteString(` = "` + quoted.Replace(value) + `"`)
	}
	text.WriteString("\n")
}

// write puts the config in its folder in one step, since git may be reading the
// one before it.
func (s *settings) write(g Git) error {
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	targets := map[string]string{"objects": g.Objects}
	for _, name := range linked {
		targets[name] = filepath.Join(g.Common, name)
	}
	for name, target := range targets {
		if err := os.Symlink(target, filepath.Join(s.dir, name)); err != nil && !errors.Is(err, fs.ErrExist) {
			return err
		}
	}
	at := filepath.Join(s.dir, "config")
	if had, err := os.ReadFile(at); err == nil && string(had) == s.text { //nolint:gosec // G304: the file this wrote.
		return nil
	}
	if err := os.WriteFile(at+".new", []byte(s.text), 0o600); err != nil {
		return err
	}
	return os.Rename(at+".new", at)
}

// Recheck has every repository looked at again, for trust that changed.
func (w *Workspace) Recheck() {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, repo := range w.repos {
		repo.mu.Lock()
		repo.stale = true
		repo.generation++
		wakeChan(&repo.woken)
		repo.mu.Unlock()
	}
}

// Describe names the commit a folder is at, as git describe --dirty does, which
// would ask a submodule for its status by itself.
func (w *Workspace) Describe(ctx context.Context, folder string) (string, error) {
	ctx = w.guarded(ctx)
	at, err := ask(ctx, folder, nil, nil, "describe", "--always", "--abbrev=10", "--exclude=*")
	if err != nil {
		return "", err
	}
	changed, err := ask(ctx, folder, nil, nil, "status", "--porcelain", "--untracked-files=no")
	if err != nil {
		return "", err
	}
	if len(changed) > 0 {
		return strings.TrimSpace(string(at)) + "-dirty", nil
	}
	return strings.TrimSpace(string(at)), nil
}

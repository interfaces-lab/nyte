// Package programs finds the programs that Nyte starts by itself. A program on
// the PATH can be the shim of a version manager, which runs what the folder it
// is started in names, and Nyte works in folders that nobody trusts. So it
// starts the program behind the shim, as the owner chose it outside of every
// folder.
package programs

import (
	"bytes"
	"cmp"
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Neutral is the folder that names no program, to start one in that isn't about
// a folder.
const Neutral = "/"

const (
	askWithin = 10 * time.Second
	// answered is how long the program behind a shim is taken for the same.
	answered = time.Minute
)

// runsManager is a shim that is a script, with the manager it runs.
var runsManager = regexp.MustCompile(`(?m)^\s*exec "?((?:\S*/)?(?:asdf|mise|nodenv|pyenv|rbenv))"? (?:exec|x) `)

// throughEnv is the first line of a script that has env find its interpreter.
var throughEnv = regexp.MustCompile(`^#![ \t]*/usr/bin/env[ \t]+(?:-S[ \t]+)?(\S.*)`)

type behind struct {
	program string
	at      time.Time
}

var asked struct {
	mu    sync.Mutex
	known map[string]behind
}

// Find is the program of a name that the PATH leads to, outside of the folders
// given and never a shim. A shim whose manager isn't known is passed over, as
// what it would run can't be told.
func Find(ctx context.Context, name string, folders ...string) (string, error) {
	return findIn(ctx, filepath.SplitList(os.Getenv("PATH")), name, folders)
}

// Command is how to start the program of a name in a folder that mustn't choose
// what runs: the one that Find has, looked for in dirs, with the interpreter of
// a script before it. env would find that one by a shim on the PATH.
func Command(ctx context.Context, dirs []string, name string, folders ...string) ([]string, error) {
	program, err := findIn(ctx, dirs, name, folders)
	if err != nil {
		return nil, err
	}
	leads, err := filepath.EvalSymlinks(program)
	if err != nil {
		return nil, err
	}
	start, err := head(leads)
	if err != nil {
		return nil, err
	}
	asks := throughEnv.FindStringSubmatch(string(start))
	if asks == nil {
		return []string{program}, nil
	}
	with := strings.Fields(asks[1])
	if strings.HasPrefix(with[0], "-") || strings.Contains(with[0], "=") {
		return nil, &exec.Error{Name: name, Err: exec.ErrNotFound}
	}
	// A package manager keeps the interpreter it installed a script for beside it.
	interpreter, err := findIn(ctx, append([]string{filepath.Dir(program), filepath.Dir(leads)}, dirs...), with[0], folders)
	if err != nil {
		return nil, err
	}
	return append(append([]string{interpreter}, with[1:]...), program), nil
}

func head(file string) ([]byte, error) {
	opened, err := os.Open(file) //nolint:gosec // G304: a program the owner has.
	if err != nil {
		return nil, err
	}
	defer func() { _ = opened.Close() }()
	return io.ReadAll(io.LimitReader(opened, 4096))
}

func findIn(ctx context.Context, dirs []string, name string, folders []string) (string, error) {
	folders = Foreign(folders)
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) {
			continue
		}
		found, err := exec.LookPath(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		if manager := managerOf(found); manager != "" {
			if found, err = which(ctx, manager, name); err != nil {
				return "", err
			}
		} else if filepath.Base(dir) == "shims" {
			continue
		}
		if found != "" && !Within(found, folders) {
			return found, nil
		}
	}
	return "", &exec.Error{Name: name, Err: exec.ErrNotFound}
}

// managerOf is the command of the version manager whose shim a program is, or
// nothing. A shim is a link to mise, or a script that runs its manager.
func managerOf(program string) string {
	leads, err := filepath.EvalSymlinks(program)
	if err != nil {
		return ""
	}
	if filepath.Base(leads) == "mise" && filepath.Base(program) != "mise" {
		return leads
	}
	script, _ := head(leads)
	if !bytes.HasPrefix(script, []byte("#!")) {
		return ""
	}
	if runs := runsManager.FindSubmatch(script); runs != nil {
		return string(runs[1])
	}
	return ""
}

// which is the program a manager runs for the owner outside of every folder, or
// nothing when it has none.
func which(ctx context.Context, manager, name string) (string, error) {
	key := strings.Join([]string{manager, name, os.Getenv("PATH")}, "\x00")
	asked.mu.Lock()
	defer asked.mu.Unlock()
	had, ok := asked.known[key]
	if ok && time.Since(had.at) < answered {
		if _, err := os.Stat(had.program); had.program == "" || err == nil {
			return had.program, nil
		}
	}
	within, cancel := context.WithTimeout(ctx, askWithin)
	defer cancel()
	cmd := exec.CommandContext(within, manager, "which", name) //nolint:gosec // G204: the command of a manager, from the owner's own shim.
	cmd.Dir, cmd.WaitDelay = Neutral, time.Second
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	program := strings.TrimSpace(string(out))
	if err != nil || !filepath.IsAbs(program) || managerOf(program) != "" {
		program = ""
	}
	if asked.known == nil {
		asked.known = map[string]behind{}
	}
	asked.known[key] = behind{program: program, at: time.Now()}
	return program, nil
}

// up leads from any folder to the root.
var up = strings.Repeat("../", 300)

// Env is what has the shims that a program runs in turn, such as git's filters
// and credential helpers, pass over what the folders name that it works in, and
// what those around them name. The owner's own files still count. A folder need
// not be there yet. asdf looks for its file by name in each folder from the one
// it runs in up, and this name is that of the owner's own in all of them. mise
// is told which folders to ignore, with all below them.
//
// WARNING: nodenv, pyenv and rbenv have no variable for it, so their shims still
// take a version that the folder names, of those that are installed.
func Env(folders ...string) []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	name := os.Getenv("ASDF_TOOL_VERSIONS_FILENAME")
	if name == "" {
		name = ".tool-versions"
	}
	owners := up + strings.TrimPrefix(filepath.Join(home, name), "/")
	env := []string{"ASDF_TOOL_VERSIONS_FILENAME=" + owners, "ASDF_DEFAULT_TOOL_VERSIONS_FILENAME=" + owners}

	const ignores = "MISE_IGNORED_CONFIG_PATHS"
	ignored := outermost(home, folders)
	if len(ignored) == 0 {
		return env
	}
	if had := os.Getenv(ignores); had != "" {
		ignored = append(ignored, had)
	}
	return append(env, ignores+"="+strings.Join(ignored, string(os.PathListSeparator)))
}

// outermost is, for each folder, the highest around it that holds none of the
// owner's own config for mise, by its name and by where it really is.
func outermost(home string, folders []string) []string {
	config := os.Getenv("MISE_CONFIG_DIR")
	if config == "" {
		at := os.Getenv("XDG_CONFIG_HOME")
		if at == "" {
			at = filepath.Join(home, ".config")
		}
		config = filepath.Join(at, "mise")
	}
	var holds []os.FileInfo
	for _, own := range []string{home, really(home), config, really("/etc/mise")} {
		for at := own; ; at = filepath.Dir(at) {
			info, err := os.Stat(at) //nolint:gosec // G703: only what it is gets compared.
			if err == nil {
				holds = append(holds, info)
			}
			if at == filepath.Dir(at) {
				break
			}
		}
	}
	var found []string
	for _, folder := range folders {
		for _, at := range []string{folder, really(folder)} {
			highest := ""
			for ; filepath.IsAbs(at); at = filepath.Dir(at) {
				info, err := os.Stat(at)
				if err == nil && slices.ContainsFunc(holds, func(own os.FileInfo) bool { return os.SameFile(own, info) }) {
					break
				}
				highest = at
				if at == filepath.Dir(at) {
					break
				}
			}
			if highest != "" && !slices.Contains(found, highest) {
				found = append(found, highest)
			}
		}
	}
	return found
}

// really is where a path leads, as far as it is there.
func really(path string) string {
	if leads, err := filepath.EvalSymlinks(path); err == nil || path == filepath.Dir(path) {
		return cmp.Or(leads, path)
	}
	return filepath.Join(really(filepath.Dir(path)), filepath.Base(path))
}

// Foreign is the folders without those that hold the owner's home, whose
// programs are the owner's own.
func Foreign(folders []string) []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return folders
	}
	var foreign []string
	for _, folder := range folders {
		if !Within(home, []string{folder}) {
			foreign = append(foreign, folder)
		}
	}
	return foreign
}

// Within says whether a path, or what it leads to, is in one of the folders, by
// whatever name. One that can't be followed counts as in them.
func Within(path string, folders []string) bool {
	if len(folders) == 0 {
		return false
	}
	leads, err := filepath.EvalSymlinks(path)
	if err != nil {
		return true
	}
	infos := make([]os.FileInfo, 0, len(folders))
	for _, folder := range folders {
		if info, err := os.Stat(folder); err == nil {
			infos = append(infos, info)
		}
	}
	for _, at := range []string{path, leads} {
		for ; ; at = filepath.Dir(at) {
			if info, err := os.Stat(at); err == nil { //nolint:gosec // G703: only what it is gets compared.
				for _, folder := range infos {
					if os.SameFile(info, folder) {
						return true
					}
				}
			}
			if at == filepath.Dir(at) {
				break
			}
		}
	}
	return false
}

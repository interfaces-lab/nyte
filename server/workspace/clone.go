package workspace

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/programs"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
)

var (
	gitProgress = regexp.MustCompile(`^(?:remote: )?([A-Z][a-z]+(?: [a-z]+)*): +(?:(\d+)% |\d+)`)
	gitNoise    = regexp.MustCompile(`^(?:Cloning into |remote: Total \d)`)
	userInfo    = regexp.MustCompile(`://[^/\s'"]*@`)
)

// Clone clones a repository into a folder that isn't there yet or is empty,
// with the user's git, and tells progress each phase git reports and how far it
// is, where git says. undo removes what the clone made and nothing else. A
// clone that fails has already removed it.
func Clone(ctx context.Context, url, path string, progress func(phase string, percent *int)) (undo func(), err error) {
	inside, err := os.ReadDir(path)
	_, taken := os.Lstat(path)
	fresh := errors.Is(err, fs.ErrNotExist)
	switch {
	case errors.Is(err, syscall.ENOTDIR), fresh && taken == nil:
		return nil, &api.Error{Code: api.CodeConflict, Message: path + " is there already and is no folder"}
	case err != nil && !fresh:
		return nil, &api.Error{Code: api.CodeConflict, Message: err.Error()}
	case len(inside) > 0:
		return nil, &api.Error{Code: api.CodeConflict, Message: path + " is there already and isn't empty"}
	}

	var parents []string
	for dir := filepath.Dir(path); ; dir = filepath.Dir(dir) {
		if _, err := os.Lstat(dir); !errors.Is(err, fs.ErrNotExist) {
			break
		}
		parents = append(parents, dir)
	}
	undo = func() {
		if fresh {
			_ = os.RemoveAll(path)
		} else if made, err := os.ReadDir(path); err == nil {
			for _, entry := range made {
				_ = os.RemoveAll(filepath.Join(path, entry.Name()))
			}
		}
		for _, dir := range parents {
			_ = os.Remove(dir)
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil { //nolint:gosec // G301: the owner's own folder, as mkdir makes one.
		undo()
		return nil, &api.Error{Code: api.CodeConflict, Message: err.Error()}
	}

	exit, err := remoteGit(ctx, filepath.Dir(path), &progressLines{told: progress}, "clone", "--progress", "--", url, path)
	if err != nil {
		undo()
		return nil, err
	}
	if exit.Code != 0 {
		undo()
		return nil, &api.Error{Code: api.CodeConflict, Message: "git clone: " + withoutCredentials(url, gitReason(exit.Output))}
	}
	return undo, nil
}

// remoteGit runs a git command that reaches a remote. It asks nobody for a
// password: git fails with its reason, and so does ssh.
func remoteGit(ctx context.Context, dir string, output io.Writer, args ...string) (supervisor.Exit, error) {
	// A clone has no repository yet, and must not go by one around it.
	g := guard{args: args}
	settings := func() ([]byte, error) { return look(ctx, "/", nil, nil, "config", "--get", "core.sshCommand") }
	if commandOf(args) != "clone" {
		var err error
		if g, err = guardFor(ctx, dir, nil, args); err != nil {
			return supervisor.Exit{}, err
		}
		if err := g.refuseOwners(); err != nil {
			return supervisor.Exit{}, err
		}
		settings = func() ([]byte, error) { return ask(ctx, dir, nil, nil, "config", "--get", "core.sshCommand") }
	}
	path, err := userGit()
	if err != nil {
		return supervisor.Exit{}, err
	}
	env := append(slices.Concat(g.env, gitEnv), "GIT_ASKPASS=", "SSH_ASKPASS_REQUIRE=never")
	if commandOf(args) == "clone" {
		env = append(env, programs.Env(args[len(args)-1])...)
	}
	configured, _ := settings()
	ssh := cmp.Or(os.Getenv("GIT_SSH_COMMAND"), strings.TrimSpace(string(configured)))
	if ssh == "" && os.Getenv("GIT_SSH") == "" {
		ssh = "ssh"
	}
	// plink and its kin take no -o.
	if ssh != "" && !strings.Contains(strings.ToLower(ssh), "plink") {
		env = append(env, "GIT_SSH_COMMAND="+ssh+" -o BatchMode=yes")
	}
	exit, err := supervisor.Run(ctx, supervisor.Command{Path: path, Args: slices.Concat(gitConfig, g.args), Dir: dir, Env: env, Output: output})
	if err == nil && exit.Killed {
		return supervisor.Exit{}, ctx.Err()
	}
	return exit, err
}

// gitReason is what git printed without its progress.
func gitReason(output string) string {
	var said []string
	for line := range strings.FieldsFuncSeq(output, func(r rune) bool { return r == '\n' || r == '\r' }) {
		line = strings.TrimSpace(line)
		if line != "" && !gitProgress.MatchString(line) && !gitNoise.MatchString(line) {
			said = append(said, line)
		}
	}
	return strings.Join(said, "\n")
}

// withoutCredentials takes the user and the password of an address out of
// what git said, wherever it repeats them.
func withoutCredentials(address, said string) string {
	if _, rest, isURL := strings.Cut(address, "://"); isURL {
		authority, _, _ := strings.Cut(rest, "/")
		if at := strings.LastIndex(authority, "@"); at > 0 {
			_, password, _ := strings.Cut(authority[:at], ":")
			said = strings.ReplaceAll(said, authority[:at]+"@", "")
			if password != "" {
				said = strings.ReplaceAll(said, password, "***")
			}
		}
	}
	return userInfo.ReplaceAllString(said, "://")
}

// progressLines reads the lines git prints as it goes, where a carriage return
// ends a line too.
type progressLines struct {
	told    func(phase string, percent *int)
	partial []byte
}

func (p *progressLines) Write(printed []byte) (int, error) {
	p.partial = append(p.partial, printed...)
	for {
		end := bytes.IndexAny(p.partial, "\r\n")
		if end < 0 {
			return len(printed), nil
		}
		if found := gitProgress.FindSubmatch(p.partial[:end]); found != nil {
			var percent *int
			if done, err := strconv.Atoi(string(found[2])); err == nil {
				percent = &done
			}
			p.told(string(found[1]), percent)
		}
		p.partial = p.partial[end+1:]
	}
}

// said gives what git refused as a conflict that carries git's own words.
func said(command string, err error) error {
	if failed, ok := errors.AsType[*gitError](err); ok {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("git %s: %s", command, failed.said)}
	}
	return err
}

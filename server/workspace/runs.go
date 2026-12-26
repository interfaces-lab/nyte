package workspace

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
)

// idle are the settings beside those in copied that start nothing in a commit or
// a push. A section without names is idle as a whole.
var idle = map[string][]string{
	"alias":       nil,
	"branch":      nil,
	"color":       nil,
	"commit":      {"template"},
	"core":        {"commentchar", "compression", "editor", "hookspath", "pager", "preloadindex", "quotepath", "untrackedcache", "whitespace", "worktree"},
	"extensions":  nil,
	"fetch":       nil,
	"gc":          {"auto"},
	"gui":         nil,
	"include":     nil,
	"includeif":   nil,
	"lfs":         {"access", "locksverify"},
	"maintenance": {"auto", "strategy"},
	"merge":       nil,
	"pull":        nil,
	"push":        {"autosetupremote", "default", "followtags"},
	"rebase":      nil,
	"remote":      {"prune"},
	"rerere":      nil,
	"submodule":   {"active", "branch", "url"},
	"tag":         nil,
}

func startsNothing(section, variable string) bool {
	names, known := idle[section]
	return known && (names == nil || slices.Contains(names, variable)) || slices.Contains(copied[section], variable)
}

// uncovered refuses to say what a commit is made of when git would start
// something that isn't in it. The folder is trusted by itself then, or not.
func uncovered(what string) error {
	return &api.Error{Code: api.CodeConflict, Message: "Git would use " + what + " here, and Nyte can't check what that starts, so nothing was committed. Trust the folder first to commit with it."}
}

// runs names what a commit would start once the folder is trusted by what is in
// it: the config as git reads it, with all it includes, the hook files, and the
// files that filters, named hooks and signing have as their command. It refuses
// when a setting would start anything else, or isn't known to start nothing.
// What a hook or a command calls in turn can't be told, and isn't in it.
func (r *repository) runs(ctx context.Context, from *settings) (string, error) {
	g, err := GitOf(ctx, r.root)
	if err != nil {
		return "", err
	}
	at, env := cmp.Or(g.Top, g.Dir), g.env()
	config, err := look(ctx, at, env, nil, "config", "--list", "--show-scope", "-z")
	if err != nil {
		return "", said("config", err)
	}
	sum := sha256.New()
	fmt.Fprintf(sum, "%q\n", config)
	add := func(what string, files []string, err error) error {
		for _, file := range files {
			if err == nil {
				err = addFile(sum, file)
			}
		}
		if err != nil {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("Nyte can't tell what the %s would start, so nothing was committed: %v", what, err)}
		}
		return nil
	}
	if len(from.files) > 0 {
		dir, err := hooksDir(ctx, at, env)
		if err != nil {
			return "", said("rev-parse", err)
		}
		for _, name := range from.files {
			if err := add("hook "+name, []string{filepath.Join(dir, name)}, nil); err != nil {
				return "", err
			}
		}
	}
	fields := strings.Split(strings.TrimSuffix(string(config), "\x00"), "\x00")
	for i := 0; i+1 < len(fields); i += 2 {
		name, value, _ := strings.Cut(fields[i+1], "\n")
		if scope := fields[i]; scope != "local" && scope != "worktree" {
			continue
		}
		section, rest, _ := strings.Cut(name, ".")
		within, variable, found := strings.CutLast(rest, ".")
		if !found {
			within, variable = "", rest
		}
		if section == "remote" && variable == "promisor" && (from.connects || len(from.near) > 0) {
			return "", uncovered("a remote to get missing files from")
		}
		if value == "" {
			continue
		}
		what := ""
		switch {
		case section == "filter" && slices.Contains(from.filters, within) && (variable == "clean" || variable == "process"):
			what = "filter " + within
		case section == "hook" && variable == "command":
			what = "hook " + within
		case slices.Contains(from.signs, name):
			what = "program " + name
			if name != "gpg.ssh.defaultkeycommand" {
				// Git starts it without a shell, so all of it is the path.
				file, err := programFile(at, value)
				if err := add(what, []string{file}, err); err != nil {
					return "", err
				}
				continue
			}
		case section == "filter", section == "hook", section == "gpg", connecting(section, variable), startsNothing(section, variable):
			// The filters and signing that a commit runs are above, and a push is checked for its own.
			continue
		default:
			return "", uncovered("the setting " + name)
		}
		files, err := commandFiles(at, value)
		if err := add(what, files, err); err != nil {
			return "", err
		}
	}
	return hex.EncodeToString(sum.Sum(nil)), nil
}

func addFile(sum io.Writer, path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a file", path)
	}
	file, err := os.Open(path) //nolint:gosec // G304: what git would start, and only read.
	if err != nil {
		return err
	}
	defer file.Close()
	contents := sha256.New()
	if _, err := io.Copy(contents, file); err != nil {
		return err
	}
	_, err = fmt.Fprintf(sum, "%q %v %x\n", path, info.Mode(), contents.Sum(nil))
	return err
}

// takesProgram is an option such as sh -c, after which comes a command.
var takesProgram = regexp.MustCompile(`^-[A-Za-z]*c$`)

// commandFiles are the programs a command starts and the files it names. It
// refuses a command that only a shell could read.
func commandFiles(at, command string) ([]string, error) {
	commands, err := shellWords(command)
	if err != nil {
		return nil, err
	}
	var files []string
	for _, words := range commands {
		// These change what the words after them mean.
		if strings.Contains(words[0], "=") || slices.Contains([]string{"cd", "alias", "unalias", "command", "hash", "read"}, words[0]) {
			return nil, fmt.Errorf("it uses %s", words[0])
		}
		program := true
		for _, word := range words {
			if program {
				file, err := programFile(at, word)
				if err != nil {
					return nil, err
				}
				files = append(files, file)
			} else {
				_, value, _ := strings.Cut(word, "=")
				for _, named := range []string{word, value} {
					if file := pathFrom(at, named); named != "" && isFile(file) {
						files = append(files, file)
					}
				}
			}
			program = takesProgram.MatchString(word)
		}
	}
	return files, nil
}

func pathFrom(at, path string) string {
	if filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(at, path)
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func programFile(at, name string) (string, error) {
	if strings.Contains(name, "/") {
		return pathFrom(at, name), nil
	}
	return exec.LookPath(name)
}

// shellWords splits a line into its commands and their words, and refuses what a
// shell would put something else in the place of.
func shellWords(line string) ([][]string, error) {
	var commands [][]string
	var words []string
	var word strings.Builder
	var quote rune
	inWord := false
	endWord := func() {
		if inWord {
			words = append(words, word.String())
		}
		word.Reset()
		inWord = false
	}
	endCommand := func() {
		endWord()
		if len(words) > 0 {
			commands = append(commands, words)
		}
		words = nil
	}
	for _, c := range line {
		switch {
		case quote != 0 && c == quote:
			quote = 0
		case quote == '\'':
			word.WriteRune(c)
		case strings.ContainsRune("$`\\", c), quote == 0 && strings.ContainsRune("()<>{}*?[#!~", c):
			return nil, fmt.Errorf("it uses %c", c)
		case quote != 0:
			word.WriteRune(c)
		case c == '\'' || c == '"':
			quote, inWord = c, true
		case c == ' ' || c == '\t':
			endWord()
		case strings.ContainsRune(";|&\n", c):
			endCommand()
		default:
			word.WriteRune(c)
			inWord = true
		}
	}
	if quote != 0 {
		return nil, errors.New("a quote isn't closed")
	}
	endCommand()
	return commands, nil
}

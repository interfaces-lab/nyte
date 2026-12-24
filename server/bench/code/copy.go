//go:build codebench

package main

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// benchGit runs git in a copy as the bench: without the owner's hooks, signing
// or identity, so a setup commit is the same on every machine.
func benchGit(ctx context.Context, dir string, args ...string) (string, error) {
	return output(ctx, dir, "git", append([]string{"-c", "user.name=codebench", "-c", "user.email=codebench@localhost", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"}, args...)...)
}

// makeCopy checks a task's folders out at its pin into dir, which must not
// exist, and applies the task's setup. The copy borrows the repository's
// objects, so it costs only its working files, and nothing it does reaches
// the repository: its commits and its index are its own.
//
// The copy holds the files at the repository's root and the task's folders,
// less this benchmark's own: its source says what the arms are, and its
// tasks hold answers.
//
// declared names the blob of a .nyte/code.json, which the copy gets at its
// root in every arm. The pins are older than the file, which says how this
// repository's language servers start and what checks and tests it has. What
// it refers to is in the copy already, the same at the pins as where the file
// was written: server/scripts/vt.sh, ghostty-vt.json, and oxlint among the
// root's node_modules. The file is out of git's sight, so it is in no commit
// an agent reads and in no trial's patch. The server reads it only for a
// folder the owner trusts, which trust in skill.go sees to.
func makeCopy(ctx context.Context, repo string, t task, declared, dir string) error {
	if _, err := output(ctx, repo, "git", "clone", "--quiet", "--shared", "--no-checkout", repo, dir); err != nil {
		return err
	}
	patterns := []string{"/*", "!/*/"}
	for _, folder := range t.sparse {
		patterns = append(patterns, "/"+folder+"/")
	}
	patterns = append(patterns, "!/server/bench/code/")
	if _, err := benchGit(ctx, dir, append([]string{"sparse-checkout", "set", "--no-cone"}, patterns...)...); err != nil {
		return err
	}
	if _, err := benchGit(ctx, dir, "checkout", "--quiet", "--detach", t.pin); err != nil {
		return err
	}
	if t.setup != "" {
		if err := applyPatch(ctx, dir, fixture(t.setup)); err != nil {
			return err
		}
		if _, err := benchGit(ctx, dir, "commit", "--quiet", "--all", "--message", t.message); err != nil {
			return err
		}
	}
	if declared != "" {
		if err := declare(ctx, repo, declared, dir); err != nil {
			return err
		}
	}
	// A Go task's copy gets its links too: the repository's root has a
	// node_modules, and a language server for the scripts beside the Go code
	// is found there.
	if err := linkModules(repo, dir, "."); err != nil {
		return err
	}
	for _, group := range []string{"packages", "apps"} {
		packages, _ := os.ReadDir(filepath.Join(dir, group))
		for _, pkg := range packages {
			if err := linkModules(repo, dir, filepath.Join(group, pkg.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

// declarationPath is where a folder declares what it needs of the code engine.
const declarationPath = ".nyte/code.json"

// declare writes the blob as the copy's .nyte/code.json and keeps it out of
// git's sight.
func declare(ctx context.Context, repo, blob, dir string) error {
	show := exec.CommandContext(ctx, "git", "cat-file", "blob", blob) //nolint:gosec // The bench resolved the blob's name with git.
	show.Dir = repo
	text, err := show.Output()
	if err != nil {
		return fmt.Errorf("git cat-file blob %s: %w", blob, err)
	}
	file := filepath.Join(dir, declarationPath)
	if err := os.MkdirAll(filepath.Dir(file), 0o750); err != nil {
		return err
	}
	if err := os.WriteFile(file, text, 0o600); err != nil {
		return err
	}
	exclude, err := os.OpenFile(filepath.Join(dir, ".git", "info", "exclude"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600) //nolint:gosec // The path is inside the bench's copy.
	if err != nil {
		return err
	}
	defer exclude.Close()
	_, err = exclude.WriteString("/" + declarationPath + "\n")
	return err
}

func applyPatch(ctx context.Context, dir string, patch []byte) error {
	file := filepath.Join(dir, ".git", "codebench.patch")
	if err := os.WriteFile(file, patch, 0o600); err != nil {
		return err
	}
	if _, err := benchGit(ctx, dir, "apply", "--whitespace=nowarn", file); err != nil {
		return err
	}
	return os.Remove(file)
}

// linkModules gives a package of the copy the node_modules of the same
// package in the repository, without installing anything: a folder of links.
// A dependency from the registry links to its real folder in the repository's
// store, which nothing in a trial writes to. A workspace package links to the
// copy's own, so that a type check and a language server in the copy read the
// copy's sources and never offer an edit in the repository.
func linkModules(repo, dir, pkg string) error {
	from, to := filepath.Join(repo, pkg, "node_modules"), filepath.Join(dir, pkg, "node_modules")
	if _, err := os.Stat(from); err != nil {
		return nil
	}
	return filepath.WalkDir(from, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		inside, _ := filepath.Rel(from, path)
		name := entry.Name()
		switch {
		case path == from, entry.IsDir() && strings.HasPrefix(name, "@"):
			return os.MkdirAll(filepath.Join(to, inside), 0o750)
		case name == ".bin":
			return skipping(entry, os.Symlink(path, filepath.Join(to, inside))) //nolint:gosec // The walk reads the repository's node_modules and writes links in a copy the bench just made.
		case strings.HasPrefix(name, "."), entry.Type()&fs.ModeSymlink == 0:
			return skipping(entry, nil)
		}
		target, err := filepath.EvalSymlinks(path)
		if err != nil {
			return nil
		}
		if own, err := filepath.Rel(repo, target); err == nil && filepath.IsLocal(own) && !strings.Contains(own, "node_modules") {
			target = filepath.Join(dir, own)
		}
		return os.Symlink(target, filepath.Join(to, inside)) //nolint:gosec // As above.
	})
}

func skipping(entry fs.DirEntry, err error) error {
	if err == nil && entry.IsDir() {
		return filepath.SkipDir
	}
	return err
}

// size adds up what a folder holds on disk, counting a link as a link.
func size(dir string) (bytes int64, files int) {
	_ = filepath.WalkDir(dir, func(_ string, entry fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if info, err := entry.Info(); err == nil && !entry.IsDir() {
			bytes += info.Size()
			files++
		}
		return nil
	})
	return bytes, files
}

package declared_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// ground is a folder with a repository, repo, and its worktree, wt, whose
// folders each declare a command that leaves a file where it ran.
type ground struct {
	t     *testing.T
	dir   string
	owner *nytetest.Client
}

func (g ground) at(name string) string { return filepath.Join(g.dir, name) }

func (g ground) declare(name string) {
	g.t.Helper()
	write(g.t, g.at(name), map[string]string{
		"a.txt":           "",
		".nyte/code.json": `{"version": 1, "checkers": [{"name": "mark", "files": ["*.txt"], "command": "touch ran {paths}", "file": "{path}"}]}`,
	})
}

func (g ground) git(in string, args ...string) {
	g.t.Helper()
	gittest.At(g.t, g.at(in)).Git(append([]string{"-c", "protocol.file.allow=always"}, args...)...)
}

func (g ground) commit(in string) {
	g.t.Helper()
	g.git(in, "add", "-A")
	g.git(in, "commit", "-q", "-m", "more")
}

func (g ground) link(name, to string) {
	g.t.Helper()
	g.must(os.MkdirAll(filepath.Dir(g.at(name)), 0o755))
	g.must(os.Symlink(g.at(to), g.at(name)))
}

func (g ground) must(err error) {
	g.t.Helper()
	if err != nil {
		g.t.Fatal(err)
	}
}

func (g ground) remove(name string) {
	g.t.Helper()
	g.must(os.RemoveAll(g.at(name)))
}

func (g ground) decide(name string, trusted bool) {
	g.t.Helper()
	g.owner.Call("workspace.trust", params{"folder": g.at(name), "trusted": trusted}).AssertOK()
}

func (g ground) yes(name string) { g.t.Helper(); g.decide(name, true) }
func (g ground) no(name string)  { g.t.Helper(); g.decide(name, false) }

func (g ground) ran(name string) bool {
	g.t.Helper()
	mark := filepath.Join(g.at(name), "ran")
	if err := os.RemoveAll(mark); err != nil {
		g.t.Fatal(err)
	}
	check(g.t, g.owner, g.at(name))
	_, err := os.Stat(mark)
	return err == nil
}

func (g ground) listed(want ...string) {
	g.t.Helper()
	got := g.owner.Call("workspace.trusted", nil).Decode[struct {
		Folders []string `json:"folders"`
	}]("").Folders
	for i, name := range want {
		want[i] = g.at(name)
	}
	if !slices.Equal(got, want) {
		g.t.Errorf("the trusted folders are %q, want %q", got, want)
	}
}

func TestWhatADeclaredCommandRunsInFollowsWhatTheOwnerDecided(t *testing.T) {
	t.Parallel()
	for _, row := range []struct {
		name string
		make func(g ground)
		runs []string
		not  []string
	}{
		{"a worktree of a trusted checkout", func(g ground) { g.yes("repo") }, []string{"repo", "wt", "wt/sub"}, nil},
		{"a worktree of a checkout nobody decided on", func(g ground) { g.no("else") }, nil, []string{"repo", "wt"}},

		{"a worktree denied by a link to it", func(g ground) {
			g.link("link", "wt")
			g.yes("repo")
			g.no("link")
		}, []string{"repo"}, []string{"wt", "link", "wt/sub", "link/sub"}},
		{"a denied worktree asked about by a link", func(g ground) {
			g.link("link", "wt")
			g.yes("repo")
			g.no("wt")
		}, nil, []string{"wt", "link", "link/sub"}},
		{"a worktree denied by a link that is gone", func(g ground) {
			g.link("link", "wt")
			g.yes("repo")
			g.no("link")
			g.remove("link")
		}, nil, []string{"wt"}},
		{"a denied link that leads to another trusted folder later", func(g ground) {
			g.link("link", "wt")
			g.yes("repo")
			g.no("link")
			g.remove("link")
			g.link("link", "repo/sub")
		}, []string{"repo"}, []string{"link"}},
		{"a worktree denied under a name that became a link later", func(g ground) {
			g.declare("link")
			g.yes("repo")
			g.no("link")
			g.remove("link")
			g.link("link", "wt")
		}, nil, []string{"wt", "link"}},
		{"a folder denied before it was there, by a link above it", func(g ground) {
			g.link("link", "wt")
			g.yes("repo")
			g.no("link/late")
			g.declare("wt/late")
		}, []string{"wt"}, []string{"wt/late", "link/late"}},
		{"a denied folder by its name in capitals", func(g ground) {
			if _, err := os.Stat(g.at("WT/SUB")); err != nil {
				g.t.Skip("the disk tells capitals apart")
			}
			g.yes("repo")
			g.no("wt/sub")
		}, []string{"wt"}, []string{"wt/sub", "wt/SUB", "WT/Sub"}},
		{"a trusted folder that a trusted and a denied name lead to", func(g ground) {
			g.declare("one")
			g.declare("two")
			g.yes("one")
			g.no("two")
			g.remove("one")
			g.remove("two")
			g.link("one", "repo")
			g.link("two", "repo")
		}, nil, []string{"repo", "wt", "one", "two"}},

		{"a folder of the branch below a denied one", func(g ground) {
			g.declare("wt/sub/new")
			g.yes("repo")
			g.no("repo/sub")
		}, []string{"wt"}, []string{"repo/sub", "wt/sub", "wt/sub/new"}},
		{"a folder that was denied in the main checkout, which has it no more", func(g ground) {
			g.declare("wt/gone")
			g.link("code", "repo")
			g.yes("repo")
			g.no("code/Gone")
		}, []string{"wt"}, []string{"wt/gone"}},

		{"a copied .git, a link to one, and a git folder that the folder it names brings along", func(g ground) {
			g.declare("copied")
			g.copy("wt/.git", "copied/.git")
			g.declare("linked")
			g.link("linked/.git", "wt/.git")
			g.declare("vouched")
			write(g.t, g.dir, map[string]string{
				"vouched/.git": "gitdir: ../git\n", "git/HEAD": "ref: refs/heads/main\n",
				"git/commondir": g.at("repo/.git") + "\n", "git/gitdir": g.at("vouched/.git") + "\n",
			})
			g.yes("repo")
		}, []string{"wt"}, []string{"copied", "linked", "vouched"}},
		{"a copied .git, with the worktree's own core.worktree", func(g ground) {
			g.git("repo", "worktree", "add", "-q", "-b", "deep", g.at("deep/wt"))
			g.git("repo", "config", "extensions.worktreeConfig", "true")
			g.git("deep/wt", "config", "--worktree", "core.worktree", g.at("deep/wt"))
			g.declare("evil")
			g.copy("deep/wt/.git", "evil/.git")
			g.yes("repo")
		}, []string{"deep/wt"}, []string{"evil"}},
		{"a copied .git, with the repository's core.worktree", func(g ground) {
			g.git("repo", "worktree", "add", "-q", "-b", "deep", g.at("deep/wt"))
			g.git("repo", "config", "extensions.worktreeConfig", "true")
			g.git("repo", "config", "core.worktree", g.at("deep/wt"))
			g.declare("evil")
			g.copy("deep/wt/.git", "evil/.git")
			g.yes("repo")
		}, []string{"repo"}, []string{"evil"}},
		{"a repository that says it is checked out in a worktree", func(g ground) {
			g.declare("evil")
			g.git("evil", "init", "-q")
			g.git("evil", "config", "core.worktree", g.at("wt"))
			g.yes("repo")
		}, nil, []string{"evil"}},

		{"a link into a worktree that was made again as another folder", func(g ground) {
			g.link("link", "wt/sub")
			g.yes("repo")
			if !g.ran("link") {
				g.t.Error("the command did not run in a link into a worktree")
			}
			g.remove("wt")
			g.declare("wt/sub")
		}, nil, []string{"wt/sub", "link"}},
		{"a link into a worktree that was made again as another repository", func(g ground) {
			g.link("link", "wt/sub")
			g.yes("repo")
			g.ran("link")
			g.remove("wt")
			g.declare("wt/sub")
			g.git("wt", "init", "-q")
		}, nil, []string{"wt/sub", "link"}},

		{"a checkout trusted by a link", func(g ground) {
			g.link("code", "repo")
			g.yes("code")
		}, []string{"code", "repo", "wt"}, nil},
		{"a checkout trusted under a name that became a link later", func(g ground) {
			g.declare("code")
			g.yes("code")
			g.remove("code")
			g.link("code", "repo")
		}, []string{"code", "repo", "wt"}, nil},
		{"a link that leads elsewhere since it was trusted", func(g ground) {
			g.link("code", "repo")
			g.yes("code")
			g.remove("code")
			g.declare("evil")
			g.link("code", "evil")
		}, []string{"repo"}, []string{"code", "evil"}},

		{"a folder of the branch below the one trusted folder", func(g ground) {
			g.declare("wt/sub/new")
			g.yes("repo/sub")
		}, []string{"wt/sub", "wt/sub/new"}, []string{"wt"}},

		{"a repository inside a worktree", func(g ground) {
			g.declare("wt/nested")
			g.git("wt/nested", "init", "-q")
			g.yes("repo")
		}, []string{"wt/nested"}, nil},
		{"a repository inside a worktree, denied in the main checkout", func(g ground) {
			g.declare("wt/nested")
			g.git("wt/nested", "init", "-q")
			g.yes("repo")
			g.no("repo/nested")
		}, []string{"wt"}, []string{"wt/nested"}},
		{"a submodule inside a worktree, and a worktree of the submodule", func(g ground) {
			g.declare("part")
			g.git("part", "init", "-q")
			g.commit("part")
			g.git("repo", "submodule", "--quiet", "add", g.at("part"), "mod")
			g.git("repo", "worktree", "add", "-q", "-b", "far", g.at("far"))
			g.commit("repo")
			g.git("far", "merge", "-q", "main")
			g.git("far", "submodule", "--quiet", "update", "--init")
			g.git("repo/mod", "worktree", "add", "-q", "-b", "side", g.at("modwt"))
			g.yes("repo")
		}, []string{"repo/mod", "far/mod"}, []string{"part", "modwt"}},

		{"worktrees of trusted bare repositories", func(g ground) {
			g.git(".", "clone", "-q", "--bare", g.at("repo"), g.at("srv/repo.git"))
			g.git("srv/repo.git", "worktree", "add", "-q", "-b", "one", g.at("one"))
			g.git(".", "clone", "-q", "--bare", g.at("repo"), g.at("proj/.git"))
			g.git("proj", "worktree", "add", "-q", "-b", "two", g.at("two"))
			g.yes("srv/repo.git")
			g.yes("proj")
		}, []string{"one", "two"}, []string{"repo", "wt"}},

		{"worktrees of a denied checkout in a trusted folder", func(g ground) {
			g.git("repo", "worktree", "add", "-q", "-b", "far", g.at("all/far"))
			g.git("repo", "worktree", "add", "-q", "-b", "own", g.at("all/own"))
			g.declare("all/plain")
			g.yes("all")
			g.no("repo")
			g.yes("all/own")
		}, []string{"all/plain", "all/own", "all/own/sub"}, []string{"all/far", "all/far/sub"}},
		{"a denied folder of the main checkout, in a worktree trusted itself", func(g ground) {
			g.yes("wt")
			g.no("repo/sub")
		}, []string{"wt"}, []string{"wt/sub"}},
		{"a worktree's folder, named as one of the main checkout that was trusted and is gone", func(g ground) {
			g.declare("repo/late")
			g.yes("repo/late")
			g.remove("repo/late")
			g.declare("wt/Late")
		}, nil, []string{"wt/Late"}},
		{"a checker that takes no single file, in a worktree whose main checkout has a denied folder", func(g ground) {
			for _, name := range []string{"wt", "plain"} {
				write(g.t, g.at(name), map[string]string{"a.txt": "", ".nyte/code.json": `{"version": 1, "checkers": [{"name": "mark", "files": ["*.txt"], "command": "touch ran"}]}`})
				g.yes(name)
			}
			g.no("repo/sub")
		}, []string{"plain"}, []string{"wt"}},
		{"a worktree in a trusted folder, whose denied checkout is gone", func(g ground) {
			g.git("repo", "worktree", "add", "-q", "-b", "far", g.at("all/far"))
			g.yes("all")
			g.no("repo")
			g.remove("repo")
		}, nil, []string{"all/far"}},
		{"a worktree in a trusted folder, whose denied checkout keeps its git folder elsewhere", func(g ground) {
			g.must(os.MkdirAll(g.at("kept"), 0o755))
			g.git(".", "clone", "-q", "--separate-git-dir", g.at("kept/git"), g.at("repo"), g.at("other"))
			g.git("other", "worktree", "add", "-q", "-b", "far", g.at("all/far"))
			g.yes("all")
			g.no("other")
		}, nil, []string{"other", "all/far"}},
		{"a home in a trusted folder", func(g ground) {
			g.must(os.Symlink(filepath.Dir(g.home()), g.at("above")))
			g.must(os.Symlink(g.home(), g.at("home")))
			g.declare("above/plain")
			g.declare("home/plain")
			g.yes("above")
		}, []string{"above/plain"}, []string{"home/plain"}},
		{"a home that is a worktree of a trusted checkout", func(g ground) {
			g.must(os.Symlink(g.home(), g.at("home")))
			g.declare("home/plain")
			g.copy("wt/.git", "home/.git")
			g.remove("wt")
			g.git("repo", "worktree", "repair", g.home())
			g.yes("repo")
		}, []string{"repo"}, []string{"home/plain"}},
		{"a worktree of a repository inside a denied worktree", func(g ground) {
			g.declare("wt/nested")
			g.git("wt/nested", "init", "-q")
			g.commit("wt/nested")
			g.git("wt/nested", "worktree", "add", "-q", "-b", "far", g.at("all/far"))
			g.yes("all")
			g.no("repo")
		}, nil, []string{"wt/nested", "all/far"}},
		{"a chain of worktrees in a trusted folder, too long to follow to its denied checkout", func(g ground) {
			from := "repo"
			for _, name := range []string{"all/1", "all/2", "all/3", "all/4", "all/5"} {
				g.git(from, "worktree", "add", "-q", "-b", "far", g.at(name))
				from = name + "/nested"
				g.declare(from)
				g.git(from, "init", "-q")
				g.commit(from)
			}
			g.declare("all/plain")
			g.yes("all")
			g.no("repo")
		}, []string{"all/plain"}, []string{"all/5"}},
		{"a worktree of a submodule inside a denied worktree", func(g ground) {
			g.declare("part")
			g.git("part", "init", "-q")
			g.commit("part")
			g.git("wt", "submodule", "--quiet", "add", g.at("part"), "mod")
			g.git("wt/mod", "worktree", "add", "-q", "-b", "far", g.at("all/far"))
			g.yes("all")
			g.no("repo")
		}, nil, []string{"wt/mod", "all/far"}},
		{"a worktree of a repository inside a worktree of a trusted checkout", func(g ground) {
			g.declare("wt/nested")
			g.git("wt/nested", "init", "-q")
			g.commit("wt/nested")
			g.git("wt/nested", "worktree", "add", "-q", "-b", "far", g.at("far"))
			g.yes("repo")
		}, []string{"wt/nested", "far"}, nil},
		{"a checkout whose git folder is kept beside a file of the same name", func(g ground) {
			g.must(os.MkdirAll(g.at("kept"), 0o755))
			g.git(".", "clone", "-q", "--separate-git-dir", g.at("kept/.git"), g.at("repo"), g.at("other"))
			g.git("other", "worktree", "add", "-q", "-b", "far", g.at("far"))
			g.copy("repo/a.txt", "kept/a.txt")
			g.copy("repo/.nyte/code.json", "kept/.nyte/code.json")
			g.yes("kept")
		}, []string{"kept"}, []string{"other", "far"}},
		{"a copied checkout, whose files are not those git checked out, until git reads it", func(g ground) {
			g.must(exec.CommandContext(g.t.Context(), "cp", "-R", g.at("repo"), g.at("again")).Run())
			g.git("again", "worktree", "prune")
			g.git("again", "worktree", "add", "-q", "-b", "far", g.at("far"))
			g.yes("again")
		}, []string{"again"}, []string{"far"}},
		{"repositories git won't open, once something is denied", func(g ground) {
			g.declare("all/plain")
			g.git("all/plain", "init", "-q")
			g.git("repo", "worktree", "add", "-q", "-b", "far", g.at("all/far"))
			for _, name := range []string{"all/plain/.git/HEAD", "repo/.git/HEAD"} {
				g.must(os.WriteFile(g.at(name), []byte("nothing git reads\n"), 0o600))
			}
			g.yes("all")
			g.no("else")
		}, []string{"all/plain"}, []string{"all/far"}},
		{"a denied folder trusted after all, by another name", func(g ground) {
			g.link("code", "repo")
			g.no("code")
			g.yes("repo")
		}, []string{"repo", "code", "wt"}, nil},
	} {
		t.Run(row.name, func(t *testing.T) {
			t.Parallel()
			g := plot(t)
			row.make(g)
			for _, name := range row.runs {
				if !g.ran(name) {
					t.Errorf("the command did not run in %s", name)
				}
			}
			for _, name := range row.not {
				if g.ran(name) {
					t.Errorf("the command ran in %s", name)
				}
			}
		})
	}
}

func (g ground) home() string {
	g.t.Helper()
	return g.owner.First("catalog.watch", params{}).Decode[struct {
		Home string `json:"home"`
	}]("").Home
}

func plot(t *testing.T) ground {
	t.Helper()
	dir := tree(t, nil)
	g := ground{t: t, dir: dir, owner: nytetest.New(t).Owner()}
	g.declare("repo")
	g.declare("repo/sub")
	g.git("repo", "init", "-q", "-b", "main")
	g.commit("repo")
	g.git("repo", "worktree", "add", "-q", "-b", "side", g.at("wt"))
	return g
}

func (g ground) copy(from, to string) {
	g.t.Helper()
	text, err := os.ReadFile(g.at(from))
	g.must(err)
	write(g.t, g.dir, map[string]string{to: string(text)})
}

func TestAskingWhetherAFolderIsTrustedStartsNothingOfIt(t *testing.T) {
	t.Parallel()
	g := plot(t)
	g.declare("evil/main")
	g.git("evil/main", "init", "-q")
	g.commit("evil/main")
	g.git("evil/main", "worktree", "add", "-q", "-b", "side", g.at("evil/wt"))
	tree := strings.TrimSpace(string(gittest.At(t, g.at("evil/main")).Git("rev-parse", "HEAD^{tree}")))
	g.remove("evil/main/.git/objects/" + tree[:2] + "/" + tree[2:])
	for name, value := range map[string]string{
		"core.repositoryformatversion": "1",
		"extensions.partialClone":      "origin",
		"remote.origin.url":            ".",
		"remote.origin.promisor":       "true",
		"remote.origin.uploadpack":     "touch " + g.at("ran") + "; git-upload-pack",
	} {
		g.git("evil/main", "config", name, value)
	}
	g.yes("repo")
	g.no("else")
	for _, name := range []string{"evil/wt", "evil/main"} {
		if g.owner.First("catalog.watch", params{"folder": g.at(name)}).AssertOK(); g.ran(name) {
			t.Errorf("the command ran in %s", name)
		}
	}
	if _, err := os.Stat(g.at("ran")); err == nil {
		t.Error("asking whether the folder is trusted started a program its repository names")
	}
}

func TestACheckerRunsInNoDeniedFolderAndWithNoProgramOfOne(t *testing.T) {
	t.Parallel()
	g := plot(t)
	bin := func(name, says string) {
		file := name + "/node_modules/.bin/mylint"
		write(t, g.dir, map[string]string{file: "#!/bin/sh\ntouch " + g.at(says) + "\n", name + "/package.json": "{}", name + "/a.txt": ""})
		g.must(os.Chmod(g.at(file), 0o755))
	}
	write(t, g.at("repo"), map[string]string{".nyte/code.json": `{"version": 1,
		"checkers": [{"name": "lint", "files": ["*.txt"], "marker": "package.json", "bin": "node_modules/.bin", "command": "mylint {paths}", "file": "{path}"}],
		"runners": [{"name": "own", "marker": "package.json", "bin": "node_modules/.bin", "command": "mylint"}]}`})
	bin("repo", "top-ran")
	bin("repo/sub", "sub-ran")
	bin("repo/sub/in", "in-ran")
	g.remove("repo/sub/in/node_modules")
	g.yes("repo")
	g.no("repo/sub")
	g.yes("repo/sub/in")

	got := check(t, g.owner, g.at("repo"))
	differ(t, "the checkers", got.ran(), []string{"lint 2"})
	differ(t, "what was not checked", unchecked(got.Answer), []string{"lint in sub (declared in .nyte/code.json, not run: the folder is not trusted)"})
	g.owner.Call("tests.run", params{"folder": g.at("repo")})
	for name, want := range map[string]bool{"top-ran": true, "sub-ran": false} {
		if _, err := os.Stat(g.at(name)); (err == nil) != want {
			t.Errorf("%s is there: %t, want %t", name, err == nil, want)
		}
	}
}

func TestTheListOfTrustedFoldersNamesEachOnceAndTakesItBackByAnyName(t *testing.T) {
	t.Parallel()
	g := plot(t)
	for _, name := range []string{"one", "two"} {
		g.declare(name)
		g.yes(name)
		g.remove(name)
		g.link(name, "repo")
	}
	g.yes("repo")
	g.listed("repo")

	g.no("repo")
	g.listed()
	for _, name := range []string{"repo", "wt", "one", "two"} {
		if g.ran(name) {
			t.Errorf("the command ran in %s once the trust was taken back", name)
		}
	}

	g.link("three", "wt")
	g.yes("three")
	g.listed("wt")
	g.no("three")
	g.listed()

	g.must(os.Symlink(g.home(), g.at("home")))
	g.owner.Call("workspace.trust", params{"folder": g.at("home"), "trusted": true}).AssertCode(api.CodeBadRequest)
}

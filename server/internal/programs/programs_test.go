package programs_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/programs"
	"github.com/interfaces-lab/nyte/server/internal/shimtest"
)

func program(t *testing.T, file, script string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func finds(t *testing.T, name, want string, folders ...string) {
	t.Helper()
	got, err := programs.Find(t.Context(), name, folders...)
	if got != want || (err == nil) != (want != "") {
		t.Errorf("Find(%s, %q) = %q, %v, want %q", name, folders, got, err, want)
	}
}

func TestTheProgramBehindAShimIsFound(t *testing.T) {
	shims := shimtest.Install(t, map[string]string{"tool": "#!/bin/sh\n"})
	shims.Use()
	finds(t, "tool", filepath.Join(shims.Real, "tool"))

	// mise's shims are links to mise.
	bin, tool := t.TempDir(), filepath.Join(t.TempDir(), "tool")
	program(t, tool, "")
	program(t, filepath.Join(bin, "mise"), `[ "$PWD $1 $2" = "/ which tool" ] && echo '`+tool+`'`)
	if err := os.Symlink(filepath.Join(bin, "mise"), filepath.Join(bin, "tool")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	finds(t, "tool", tool)
	finds(t, "mise", filepath.Join(bin, "mise"))
	finds(t, "nothing", "")
}

func TestAProgramInTheFolderOrBehindAnUnknownShimIsPassedOver(t *testing.T) {
	folder, bin := t.TempDir(), t.TempDir()
	program(t, filepath.Join(folder, "bin", "tool"), "")
	program(t, filepath.Join(bin, "shims", "tool"), "exec other-manager run tool")
	t.Setenv("PATH", filepath.Join(folder, "bin")+":"+filepath.Join(bin, "shims")+":bin:/usr/bin:/bin")
	finds(t, "tool", "", folder)
	program(t, filepath.Join(bin, "last", "tool"), "")
	t.Setenv("PATH", os.Getenv("PATH")+":"+filepath.Join(bin, "last"))
	finds(t, "tool", filepath.Join(bin, "last", "tool"), folder)
	finds(t, "tool", filepath.Join(folder, "bin", "tool"))

	t.Setenv("HOME", filepath.Join(folder, "home"))
	program(t, filepath.Join(folder, "home", "tool"), "")
	finds(t, "tool", filepath.Join(folder, "bin", "tool"), folder)
}

func TestWhatAProgramStartsInAFolderIsTheOwners(t *testing.T) { //nolint:paralleltest // It sets the PATH.
	shims := shimtest.Install(t, map[string]string{"tool": "#!/bin/sh\n"})
	folder := filepath.Join(t.TempDir(), "a", "b")
	program(t, filepath.Join(folder, "starts"), "tool")
	if err := os.WriteFile(filepath.Join(folder, ".tool-versions"), []byte(shims.Versions()), 0o600); err != nil {
		t.Fatal(err)
	}
	shims.Use()
	starts := func(env []string) bool {
		cmd := exec.CommandContext(t.Context(), filepath.Join(folder, "starts"))
		cmd.Dir, cmd.Env = folder, append(os.Environ(), env...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v: %s", err, out)
		}
		return len(shims.Ran()) > 0
	}
	if !starts(nil) {
		t.Fatal("the folder chose nothing without Env either, so the test shows nothing")
	}
	if starts(programs.Env(folder)) {
		t.Error("the folder chose what a program started")
	}
}

func TestAScriptIsStartedWithTheInterpreterBehindItsShim(t *testing.T) { //nolint:paralleltest // It sets the PATH.
	shims := shimtest.Install(t, map[string]string{"node": "#!/bin/sh\n", "tool": "#!/usr/bin/env node\n", "flags": "#!/usr/bin/env -S node --quiet\n", "odd": "#!/usr/bin/env -i node\n"})
	own := t.TempDir()
	program(t, filepath.Join(own, "native"), "")
	dirs := []string{"relative", shims.Bin, own, "/usr/bin", "/bin"}
	node := filepath.Join(shims.Real, "node")
	shims.Use()

	for _, c := range []struct {
		name string
		want []string
	}{
		{"tool", []string{node, filepath.Join(shims.Real, "tool")}},
		{"flags", []string{node, "--quiet", filepath.Join(shims.Real, "flags")}},
		{"native", []string{filepath.Join(own, "native")}},
		{"odd", nil},
		{"nothing", nil},
	} {
		got, err := programs.Command(t.Context(), dirs, c.name)
		if !slices.Equal(got, c.want) || (err == nil) != (c.want != nil) {
			t.Errorf("Command(%s) = %q, %v, want %q", c.name, got, err, c.want)
		}
	}

	// nodenv's shims are scripts that run it.
	manager, behind := t.TempDir(), filepath.Join(t.TempDir(), "agent")
	program(t, behind, "")
	program(t, filepath.Join(manager, "nodenv"), `[ "$PWD $1 $2" = "/ which agent" ] && echo '`+behind+`'`)
	program(t, filepath.Join(manager, "shims", "agent"), "program=\"${0##*/}\"\nexec \""+filepath.Join(manager, "nodenv")+"\" exec \"$program\" \"$@\"")
	if got, err := programs.Command(t.Context(), []string{filepath.Join(manager, "shims")}, "agent"); err != nil || !slices.Equal(got, []string{behind}) {
		t.Errorf("behind nodenv's shim is %q, %v, want %s", got, err, behind)
	}
}

// The real mise, offline and with two versions of node that are scripts. It
// installs nothing.
func TestMiseTakesNoVersionFromAFolderAndTheOwnersStillCounts(t *testing.T) { //nolint:paralleltest // It sets the environment.
	mise, err := programs.Find(t.Context(), "mise")
	if err != nil {
		t.Skip("mise is not installed")
	}
	for _, set := range os.Environ() {
		if name, _, _ := strings.Cut(set, "="); strings.HasPrefix(name, "MISE_") || strings.HasPrefix(name, "__MISE_") {
			t.Setenv(name, "")
			_ = os.Unsetenv(name)
		}
	}
	at, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	home, data := filepath.Join(at, "home"), filepath.Join(at, "data")
	for name, value := range map[string]string{
		"HOME": home, "XDG_CONFIG_HOME": "", "MISE_DATA_DIR": data, "MISE_CACHE_DIR": filepath.Join(at, "cache"), "MISE_STATE_DIR": filepath.Join(at, "state"),
		"MISE_OFFLINE": "1", "MISE_NOT_FOUND_AUTO_INSTALL": "0", "MISE_EXEC_AUTO_INSTALL": "0", "MISE_AUTO_INSTALL": "0",
		"MISE_IDIOMATIC_VERSION_FILE_ENABLE_TOOLS": "node", "MISE_NODE_MIRROR_URL": "http://127.0.0.1:1/",
	} {
		t.Setenv(name, value)
	}
	for _, version := range []string{"1.0.0", "2.0.0"} {
		program(t, filepath.Join(data, "installs", "node", version, "bin", "node"), "echo "+version)
	}
	shim := filepath.Join(at, "shims", "node")
	if err := os.MkdirAll(filepath.Dir(shim), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(mise, shim); err != nil {
		t.Fatal(err)
	}
	write := func(t *testing.T, name, text string) {
		t.Helper()
		file := filepath.Join(at, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Remove(file) })
	}
	const own = "home/.config/mise/config.toml"
	for _, tc := range []struct{ name, owners, file, folder, runs string }{
		{"in the folder", own, "home/work/repo/.node-version", "home/work/repo", "home/work/repo"},
		{"below it", own, "home/work/repo/sub/.node-version", "home/work/repo", "home/work/repo/sub"},
		{"above it", own, "home/work/.node-version", "home/work/repo", "home/work/repo"},
		{"outside of the home", own, "else/.node-version", "else/repo", "else/repo"},
		{"right in the home", own, "home/repo/.node-version", "home/repo", "home/repo"},
		{"beside the owner's config", own, "home/.config/repo/.node-version", "home/.config/repo", "home/.config/repo"},
		{"with the owner's in the home", "home/.tool-versions", "home/work/repo/.node-version", "home/work/repo", "home/work/repo"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			write(t, tc.owners, map[bool]string{true: "[tools]\nnode = \"1.0.0\"\n", false: "node 1.0.0\n"}[tc.owners == own])
			// Env is also asked before the folder is there, as for a clone.
			env := programs.Env(filepath.Join(at, tc.folder))
			write(t, tc.file, "2.0.0\n")
			runs := filepath.Join(at, tc.runs)
			if err := os.MkdirAll(runs, 0o755); err != nil {
				t.Fatal(err)
			}
			version := func(env []string) string {
				cmd := exec.CommandContext(t.Context(), shim)
				cmd.Dir, cmd.Env = runs, append(os.Environ(), env...)
				out, _ := cmd.CombinedOutput()
				return strings.TrimSpace(string(out))
			}
			if got := version(nil); got != "2.0.0" {
				t.Fatalf("without Env node is %q, so the test shows nothing", got)
			}
			if got := version(env); got != "1.0.0" {
				t.Errorf("node is %q with %q, want the owner's", got, env)
			}
		})
	}

	// A folder that holds the owner's own config is theirs.
	write(t, own, "[tools]\nnode = \"1.0.0\"\n")
	for _, folder := range []string{"home", "home/.config"} { //nolint:paralleltest // It sets the environment.
		cmd := exec.CommandContext(t.Context(), shim)
		cmd.Dir, cmd.Env = filepath.Join(at, folder), append(os.Environ(), programs.Env(filepath.Join(at, folder))...)
		if out, _ := cmd.CombinedOutput(); strings.TrimSpace(string(out)) != "1.0.0" {
			t.Errorf("in %s node is %q, want the owner's", folder, out)
		}
	}
}

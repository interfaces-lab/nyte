package cli_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/cli"
)

func runServerWithFakeShell(t *testing.T, shellScript string, extraEnv ...string) (home, tools string, engineEnv map[string]string) {
	t.Helper()

	tools, fakeHome := t.TempDir(), t.TempDir()
	fakeShell := filepath.Join(fakeHome, "fake-shell")
	files := []fakeFile{
		{filepath.Join(tools, "node"), []byte("#!/bin/sh\n/usr/bin/env > engine-env.part && /bin/mv engine-env.part engine-env\nexec /bin/sleep 600\n"), 0o755},
		{fakeShell, []byte(strings.ReplaceAll(shellScript, "__TOOLS__", tools)), 0o755},
	}
	env := append([]string{"HOME=" + fakeHome, "PATH=/usr/bin:/bin", "SHELL=" + fakeShell, "GORACE=" + os.Getenv("GORACE")}, extraEnv...)
	home, engineEnv, _ = runServerWithFakeEngine(t, files, env)

	return home, tools, engineEnv
}

func TestServerFindsNodeFromLoginShellOnMinimalPath(t *testing.T) {
	t.Parallel()

	home, tools, got := runServerWithFakeShell(t, `#!/bin/sh
echo "welcome banner noise before markers"
export PATH="__TOOLS__:$PATH"
export EXTRA_FROM_SHELL="from-shell"
export KEEP_ME="from-shell"
export NYTE_HOME="/wrong/home"
script=""
for arg in "$@"; do script="$arg"; done
eval "$script"
echo "trailing banner noise"
`, "KEEP_ME=from-caller")

	if got["NYTE_HOME"] != home {
		t.Errorf("NYTE_HOME = %q, want %q", got["NYTE_HOME"], home)
	}
	if got["EXTRA_FROM_SHELL"] != "from-shell" {
		t.Errorf("EXTRA_FROM_SHELL = %q, want from-shell", got["EXTRA_FROM_SHELL"])
	}
	if got["KEEP_ME"] != "from-caller" {
		t.Errorf("KEEP_ME = %q, want from-caller", got["KEEP_ME"])
	}
	if want := filepath.Join(home, "server", "bin") + ":" + tools + ":"; !strings.HasPrefix(got["PATH"], want) {
		t.Errorf("PATH = %q, want the server's link to itself, then %q", got["PATH"], tools)
	}
}

func TestServerFallsBackToNonInteractiveLoginShell(t *testing.T) {
	t.Parallel()

	home, tools, got := runServerWithFakeShell(t, `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "-i" ]; then exit 1; fi
done
export PATH="__TOOLS__:$PATH"
script=""
for arg in "$@"; do script="$arg"; done
eval "$script"
`)

	if want := filepath.Join(home, "server", "bin") + ":" + tools + ":"; !strings.HasPrefix(got["PATH"], want) {
		t.Errorf("PATH = %q, want the server's link to itself, then %q after non-interactive fallback", got["PATH"], tools)
	}
}

func TestBuildServerPathOrderingAndNVMFallback(t *testing.T) {
	t.Parallel()

	if got := cli.NewestNVMNodeBin("", ""); got != "" {
		t.Errorf("NewestNVMNodeBin(\"\", \"\") = %q, want empty", got)
	}

	fakeHome := t.TempDir()
	for _, v := range []struct {
		name string
		mode os.FileMode
	}{
		{"v9.11.2", 0o755},
		{"v26.4.0", 0o755},
		{"v26.14.0", 0o755},
		{"v99.0.0", 0o644},
	} {
		binDir := filepath.Join(fakeHome, ".nvm", "versions", "node", v.name, "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(binDir, "node"), []byte("#!/bin/sh\n"), v.mode); err != nil {
			t.Fatal(err)
		}
	}

	wantNVM := filepath.Join(fakeHome, ".nvm", "versions", "node", "v26.14.0", "bin")
	if got := cli.NewestNVMNodeBin(fakeHome, ""); got != wantNVM {
		t.Fatalf("NewestNVMNodeBin = %q, want %q", got, wantNVM)
	}

	for _, tc := range []struct {
		name, current string
		want          []string
	}{
		{"minimal", "/usr/bin:/bin", []string{"/custom/shell", "/usr/bin", "/bin"}},
		{"caller", "/caller/bin:/usr/bin", []string{"/caller/bin", "/usr/bin", "/custom/shell"}},
	} {
		dirs := strings.Split(cli.BuildServerPath(tc.current, "/custom/shell:/usr/bin", fakeHome, ""), string(os.PathListSeparator))
		if len(dirs) < 3 || dirs[0] != tc.want[0] || dirs[1] != tc.want[1] || dirs[2] != tc.want[2] {
			t.Errorf("%s PATH merge = %v, want prefix %v", tc.name, dirs, tc.want)
		}
	}
}

func TestALoginShellThatFailsLeavesTheUsualFolders(t *testing.T) {
	t.Parallel()

	fakeHome := t.TempDir()
	shell, tools := filepath.Join(fakeHome, "shell"), filepath.Join(fakeHome, ".local", "bin")
	_, got, _ := runServerWithFakeEngine(t, []fakeFile{
		{filepath.Join(tools, "node"), []byte("#!/bin/sh\n/usr/bin/env > engine-env.part && /bin/mv engine-env.part engine-env\nexec /bin/sleep 600\n"), 0o755},
		{shell, []byte("#!/bin/sh\nexit 1\n"), 0o755},
	}, []string{"HOME=" + fakeHome, "PATH=/usr/bin:/bin", "SHELL=" + shell})

	if !strings.Contains(got["PATH"], ":"+tools) {
		t.Errorf("PATH = %q, want %s in it when the login shell fails", got["PATH"], tools)
	}
}

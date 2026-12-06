package procinfo_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/procinfo"
)

func TestAProcessArgumentsAndFolderAreRead(t *testing.T) {
	t.Parallel()

	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	// sleep is a platform program on macOS, so its environment shows only
	// on Linux. The test binary's shows on both.
	cmd := exec.CommandContext(t.Context(), "sleep", "30")
	cmd.Dir = folder
	before := time.Now().Add(-time.Second)

	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	})

	// The child shows its own arguments once it has started sleep.
	argv, err := procinfo.Argv(cmd.Process.Pid)
	for deadline := time.Now().Add(5 * time.Second); !slices.Equal(argv, []string{"sleep", "30"}) && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)

		argv, err = procinfo.Argv(cmd.Process.Pid)
	}

	if err != nil || !slices.Equal(argv, []string{"sleep", "30"}) {
		t.Errorf("Argv is %q, %v; want [sleep 30]", argv, err)
	}

	dir, err := procinfo.Dir(cmd.Process.Pid)
	if err != nil || dir != folder {
		t.Errorf("Dir is %q, %v; want %q", dir, err, folder)
	}

	if started, err := procinfo.Started(cmd.Process.Pid); err != nil || started.Before(before) || started.After(time.Now()) {
		t.Errorf("Started is %v, %v; want after %v", started, err, before)
	}

	if env, err := procinfo.Environ(os.Getpid()); err != nil || !slices.Contains(env, "PATH="+os.Getenv("PATH")) {
		t.Errorf("Environ of this process is %q, %v; want its PATH in it", env, err)
	}

	if _, err := procinfo.Argv(1 << 30); err == nil {
		t.Errorf("a process that doesn't exist was read")
	}
}

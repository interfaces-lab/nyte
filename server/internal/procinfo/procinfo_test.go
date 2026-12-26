package procinfo_test

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

func TestAProcessArgumentsAndFolderAreRead(t *testing.T) {
	t.Parallel()

	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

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

	argv, err := procinfo.Argv(cmd.Process.Pid)
	for deadline := time.Now().Add(5 * time.Second); !slices.Equal(argv, []string{"sleep", "30"}) && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
		argv, err = procinfo.Argv(cmd.Process.Pid)
	}
	if err != nil || !slices.Equal(argv, []string{"sleep", "30"}) {
		t.Errorf("Argv = %q, %v; want [sleep 30]", argv, err)
	}

	if dir, err := procinfo.Dir(cmd.Process.Pid); err != nil || dir != folder {
		t.Errorf("Dir = %q, %v; want %q", dir, err, folder)
	}
	if started, err := procinfo.Started(cmd.Process.Pid); err != nil || started.Before(before) || started.After(time.Now()) {
		t.Errorf("Started = %v, %v; want after %v", started, err, before)
	}
	if own, err := procinfo.Own(); err != nil || !slices.Contains(own, cmd.Process.Pid) {
		t.Errorf("Own missing child pid %d: err=%v", cmd.Process.Pid, err)
	}
	var env procinfo.EnvReader
	path := []byte("PATH=" + os.Getenv("PATH"))
	if matched, readable := env.Any(os.Getpid(), func(entry []byte) bool { return bytes.Equal(entry, path) }); !matched || !readable {
		t.Errorf("Any said PATH matched %t and the environment is readable %t, want both", matched, readable)
	}
	if matched, _ := env.Any(cmd.Process.Pid, func(entry []byte) bool { return bytes.Equal(entry, []byte("sleep")) }); matched {
		t.Error("Any matched an argument, want only the environment")
	}
	if _, readable := env.Any(1<<30, func([]byte) bool { return true }); readable {
		t.Error("Any on nonexistent PID read an environment, want none")
	}
	if _, err := procinfo.Argv(1 << 30); err == nil {
		t.Error("Argv on nonexistent PID succeeded, want error")
	}
}

func TestTheServersOwnFootprintIsWhatItHolds(t *testing.T) {
	t.Parallel()

	before, err := procinfo.Footprint(os.Getpid())
	if err != nil || before <= 0 {
		t.Fatalf("Footprint = %d, %v; want the bytes this process holds", before, err)
	}

	held := make([]byte, 64<<20)
	for i := 0; i < len(held); i += 4096 {
		held[i] = 1
	}
	after, err := procinfo.Footprint(os.Getpid())
	if err != nil || after-before < 48<<20 {
		t.Errorf("after writing 64 MiB Footprint went from %d to %d, %v; want it at least 48 MiB higher", before, after, err)
	}
	runtime.KeepAlive(held)
}

func TestAProcessIsFoundWithAFileOpen(t *testing.T) {
	t.Parallel()

	folder := t.TempDir()
	var files [2]*os.File
	var infos [2]os.FileInfo
	for i := range files {
		file, err := os.Create(filepath.Join(folder, strconv.Itoa(i)))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = file.Close() })
		if infos[i], err = file.Stat(); err != nil {
			t.Fatal(err)
		}
		files[i] = file
	}

	cmd := exec.CommandContext(t.Context(), "sleep", "30")
	cmd.ExtraFiles = files[:1]
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	})

	for i, want := range []bool{true, false} {
		if has, err := procinfo.HasOpen(cmd.Process.Pid, infos[i]); err != nil || has != want {
			t.Errorf("HasOpen of file %d = %t, %v; want %t", i, has, err, want)
		}
	}
	if _, err := procinfo.HasOpen(1<<30, infos[0]); err == nil {
		t.Error("HasOpen on nonexistent PID succeeded, want error")
	}
}

package supervisor_test

import (
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/interfaces-lab/nyte/server/supervisor"
)

// playServer names the command this test binary runs when it is started to
// stand in for a server.
const playServer = "NYTE_TEST_SERVER_RUNS"

func TestMain(m *testing.M) {
	if code, ok := supervisor.Watcher(os.Args[1:]); ok {
		os.Exit(code)
	}

	if command := os.Getenv(playServer); command != "" {
		_, _ = supervisor.Run(context.Background(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", command}, Dir: os.TempDir()})

		os.Exit(0)
	}

	os.Exit(m.Run())
}

func TestACommandEndsWhenItsServerIsKilled(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		prepare string
	}{
		{name: "a command and the process it left in the background"},
		{name: "a command that ignores SIGTERM", prepare: "trap '' TERM; "},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			hold := filepath.Join(t.TempDir(), "hold")

			if err := syscall.Mkfifo(hold, 0o600); err != nil {
				t.Fatal(err)
			}

			server := exec.CommandContext(t.Context(), os.Args[0])
			server.Env = append(os.Environ(), playServer+"="+c.prepare+"sleep 600 > '"+hold+"' & wait")

			if err := server.Start(); err != nil {
				t.Fatal(err)
			}

			// Opening the pipe returns once the background process has opened
			// its end. It then holds the pipe open for as long as it lives, so
			// reading to the end is waiting for it to be gone.
			child, err := os.Open(hold)
			if err != nil {
				t.Fatal(err)
			}

			defer func() { _ = child.Close() }()

			if err := server.Process.Kill(); err != nil {
				t.Fatal(err)
			}

			_ = server.Wait()

			if left, err := io.ReadAll(child); err != nil || len(left) != 0 {
				t.Errorf("after its server was killed the background process wrote %q, %v; want it gone", left, err)
			}
		})
	}
}

package tree_test

import (
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const waits = "NYTE_TEST_WAITS"

func init() {
	if os.Getenv(waits) != "" {
		time.Sleep(time.Minute)
		os.Exit(0)
	}
}

func TestEndKillsTaggedAndSubtaggedChildren(t *testing.T) {
	t.Parallel()

	tag := uuid.NewV7().String()
	start := func(envTag string) (*exec.Cmd, <-chan struct{}) {
		cmd := exec.CommandContext(t.Context(), os.Args[0])
		cmd.Env = append(os.Environ(), waits+"=1", tree.Var+"="+envTag)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		done := make(chan struct{})
		go func() {
			_ = cmd.Wait()
			close(done)
		}()
		t.Cleanup(func() {
			_ = cmd.Process.Kill()
			<-done
		})
		return cmd, done
	}

	_, exactDone := start(tag)
	_, subDone := start(tag + "/child")
	other, _ := start(tag + "-other")

	if err := (tree.Tree{Tag: tag}).End(2 * time.Second); err != nil {
		t.Fatalf("End failed: %v", err)
	}
	<-exactDone
	<-subDone
	if err := syscall.Kill(other.Process.Pid, 0); err != nil {
		t.Errorf("unrelated process with prefix-only tag %q was killed: %v", tag+"-other", err)
	}
}

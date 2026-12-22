package tree_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

func leads(t *testing.T) (pid int, exited <-chan struct{}) {
	t.Helper()

	command := exec.CommandContext(t.Context(), "/bin/sleep", "60")
	command.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		_ = command.Wait()
		close(done)
	}()
	t.Cleanup(func() {
		_ = command.Process.Kill()
		<-done
	})
	return command.Process.Pid, done
}

func TestTheNextLedgerEndsARecordedSessionWhoseProcessesShowNoTag(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	ledger, err := tree.OpenLedger(dir, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	session, exited := leads(t)
	if err := ledger.Lead(uuid.NewV7().String(), session); err != nil {
		t.Fatal(err)
	}

	if _, err := tree.OpenLedger(dir, 5*time.Second); err != nil {
		t.Fatal(err)
	}

	select {
	case <-exited:
	case <-time.After(10 * time.Second):
		t.Errorf("process %d is still running", session)
	}
	if left, err := os.ReadDir(dir); err != nil || len(left) != 0 {
		t.Errorf("the ledger still records %v, %v", left, err)
	}
}

func TestTheNextLedgerLeavesASessionWhoseLeaderTookAUsedPID(t *testing.T) {
	t.Parallel()

	session, _ := leads(t)
	started, err := procinfo.Started(session)
	if err != nil {
		t.Fatal(err)
	}
	booted, err := procinfo.Booted()
	if err != nil {
		t.Fatal(err)
	}
	earlier := booted.Add(started.Sub(booted) / 2)

	dir := t.TempDir()
	record := fmt.Appendf(nil, "%s\x00%d %d", uuid.NewV7(), session, earlier.UnixMicro())
	if err := os.WriteFile(filepath.Join(dir, "used"), record, 0o600); err != nil {
		t.Fatal(err)
	}

	if _, err := tree.OpenLedger(dir, time.Second); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Kill(session, 0); err != nil {
		t.Errorf("the ledger ended process %d, which another program started: %v", session, err)
	}
}

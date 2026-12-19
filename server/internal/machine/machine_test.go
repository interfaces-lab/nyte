package machine_test

import (
	"os/exec"
	"runtime"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/machine"
)

func TestAMacIsCalledWhatItsSharingSettingsCallIt(t *testing.T) {
	t.Parallel()

	if runtime.GOOS != "darwin" {
		t.Skip("only a Mac keeps a computer name apart from its host name")
	}

	out, err := exec.CommandContext(t.Context(), "scutil", "--get", "ComputerName").Output()
	if err != nil {
		t.Skipf("this Mac has no computer name: %v", err)
	}
	if got, want := machine.Name(), strings.TrimSpace(string(out)); got != want {
		t.Errorf("the machine is called %q, want %q as scutil reports it", got, want)
	}
}

package ownerenv_test

import (
	"context"
	"errors"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/ownerenv"
)

func TestWaitLastsUntilTheEnvironmentIsRead(t *testing.T) {
	t.Parallel()

	if err := ownerenv.Wait(t.Context()); err != nil {
		t.Errorf("Wait in a process that reads no environment = %v, want nil at once", err)
	}

	release := make(chan struct{})
	loaded := false
	ownerenv.Read(func() {
		<-release
		loaded = true
	})

	gone, leave := context.WithCancel(t.Context())
	leave()
	if err := ownerenv.Wait(gone); !errors.Is(err, context.Canceled) {
		t.Errorf("Wait for a caller that went away = %v, want %v", err, context.Canceled)
	}

	close(release)
	if err := ownerenv.Wait(t.Context()); err != nil || !loaded {
		t.Errorf("Wait = %v with the environment loaded = %v, want nil once it is", err, loaded)
	}
}

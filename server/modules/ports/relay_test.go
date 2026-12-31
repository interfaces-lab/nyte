package ports_test

import (
	"errors"
	"io"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestAForwardResetAfterHalfCloseReleasesTheIdleBackend(t *testing.T) {
	t.Parallel()

	target, port := listenTCP(t)
	app := nytetest.New(t)
	stream := open(t, app.Owner(), port)
	backend, err := target.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = backend.Close() }()

	if err := stream.CloseWrite(); err != nil {
		t.Fatal(err)
	}
	if err := backend.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, err := backend.Read(make([]byte, 1)); !errors.Is(err, io.EOF) {
		t.Fatalf("after the half-close the target read %v, want EOF", err)
	}

	stream.Reset("client left")
	done := make(chan struct{})
	go func() {
		app.Close()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		_ = backend.Close()
		<-done
		t.Fatal("server shutdown waited for the idle backend after the data stream reset")
	}
}

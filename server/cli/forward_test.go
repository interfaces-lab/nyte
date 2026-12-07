package cli_test

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
)

// nyte is this checkout's nyte, built once for the tests.
var nyte string

func TestMain(m *testing.M) {
	if os.Getenv(stopping) != "" {
		stopForever()

		return
	}

	dir, err := os.MkdirTemp("", "nyte-cli-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	nyte = filepath.Join(dir, "nyte")

	if built, err := exec.CommandContext(context.Background(), "go", "build", "-o", nyte, "../cmd/nyte").CombinedOutput(); err != nil {
		fmt.Fprintf(os.Stderr, "building nyte: %v\n%s", err, built)
		os.Exit(1)
	}

	code := m.Run()

	_ = os.RemoveAll(dir)
	os.Exit(code)
}

// serve runs a server with a home of its own, without an engine, and returns
// the home once the server answers.
func serve(t *testing.T) string {
	t.Helper()

	home, err := os.MkdirTemp("/tmp", "nf-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(home) })

	var log bytes.Buffer

	server := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, "server", "run", "--home", home, "--engine=false")
	server.Stdout, server.Stderr = &log, &log

	if err := server.Start(); err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		_ = server.Process.Signal(syscall.SIGTERM)

		if err := server.Wait(); err != nil {
			t.Errorf("the server exited with %v:\n%s", err, log.String())
		}
	})

	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		owner, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
		if err == nil {
			_ = owner.Close()

			return home
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never answered: %v\n%s", err, log.String())
		}
	}
}

// forwarding is a running nyte forward: what it is told, and the address it
// printed.
type forwarding struct {
	cmd     *exec.Cmd
	stdout  io.Reader
	told    *bytes.Buffer
	address string
}

func forward(t *testing.T, home, port string) forwarding {
	t.Helper()

	f := forwarding{told: &bytes.Buffer{}, cmd: exec.CommandContext(t.Context(), nyte, "forward", port, "--home", home)}
	f.cmd.Stderr = f.told

	stdout, err := f.cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}

	if err := f.cmd.Start(); err != nil {
		t.Fatal(err)
	}

	lines := bufio.NewScanner(stdout)
	if !lines.Scan() {
		_ = f.cmd.Wait()
		t.Fatalf("nyte forward printed no address; it said:\n%s", f.told.String())
	}

	f.stdout, f.address = stdout, lines.Text()

	return f
}

func target(t *testing.T) string {
	t.Helper()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "reached "+r.URL.Path)
	}))
	t.Cleanup(server.Close)

	_, port, _ := strings.Cut(server.Listener.Addr().String(), ":")

	return port
}

// A built nyte forwards a port on its server's machine until it is
// interrupted, and the interrupt is how it ends: it stops and exits 0.
func TestForwardCarriesARequestUntilInterrupted(t *testing.T) {
	t.Parallel()

	home, port := serve(t), target(t)
	f := forward(t, home, port)

	if !strings.HasPrefix(f.address, "127.0.0.1:") {
		t.Errorf("nyte forward printed %q, want 127.0.0.1 and a port", f.address)
	}

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+f.address+"/through", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("a request to %s failed: %v", f.address, err)
	}

	body, err := io.ReadAll(response.Body)
	_ = response.Body.Close()

	if err != nil || string(body) != "reached /through" {
		t.Errorf("the request through %s answered %q, %v; want the target's answer", f.address, body, err)
	}

	if err := f.cmd.Process.Signal(os.Interrupt); err != nil {
		t.Fatal(err)
	}

	rest, _ := io.ReadAll(f.stdout)

	if err := f.cmd.Wait(); err != nil {
		t.Errorf("after SIGINT nyte forward exited with %v, want 0; it said:\n%s", err, f.told.String())
	}

	if told := f.told.String(); len(rest) != 0 || !strings.Contains(told, "Forwarding "+f.address+" to port "+port) || !strings.HasSuffix(told, "Stopped forwarding.\n") {
		t.Errorf("nyte forward printed %q on stdout after the address, and said:\n%s", rest, told)
	}
}

// A forward whose server stops can carry nothing more, so it ends, and says
// the connection to the server was lost.
func TestForwardEndsWhenItsServerStops(t *testing.T) {
	t.Parallel()

	home := serve(t)
	f := forward(t, home, target(t))

	if stopped, err := exec.CommandContext(t.Context(), nyte, "server", "stop", "--home", home).CombinedOutput(); err != nil {
		t.Fatalf("nyte server stop: %v\n%s", err, stopped)
	}

	_, _ = io.ReadAll(f.stdout)

	if err := f.cmd.Wait(); f.cmd.ProcessState.ExitCode() != 1 || !strings.Contains(f.told.String(), "Lost the connection to the Nyte server") {
		t.Errorf("after its server stopped nyte forward exited with %v, want 1, saying the connection was lost; it said:\n%s", err, f.told.String())
	}
}

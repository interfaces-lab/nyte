package cli_test

import (
	"bufio"
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
)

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
		t.Fatalf("nyte forward printed no address:\n%s", f.told.String())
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

func TestForwardCarriesARequestUntilInterrupted(t *testing.T) {
	t.Parallel()

	home, port := serve(t), target(t)
	f := forward(t, home, port)
	if !strings.HasPrefix(f.address, "127.0.0.1:") {
		t.Errorf("nyte forward printed %q, want 127.0.0.1:<port>", f.address)
	}

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+f.address+"/through", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request to %s failed: %v", f.address, err)
	}
	body, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if err != nil || string(body) != "reached /through" {
		t.Errorf("request through %s = %q, %v; want reached /through", f.address, body, err)
	}

	if err := f.cmd.Process.Signal(os.Interrupt); err != nil {
		t.Fatal(err)
	}
	rest, _ := io.ReadAll(f.stdout)
	if err := f.cmd.Wait(); err != nil {
		t.Errorf("after SIGINT nyte forward exited with %v, want 0:\n%s", err, f.told.String())
	}
	if stderr := f.told.String(); len(rest) != 0 || !strings.Contains(stderr, "Forwarding "+f.address+" to port "+port) || !strings.HasSuffix(stderr, "Stopped forwarding.\n") {
		t.Errorf("unexpected stdout %q or stderr:\n%s", rest, stderr)
	}
}

func TestForwardEndsWhenItsServerStops(t *testing.T) {
	t.Parallel()

	home := serve(t)
	f := forward(t, home, target(t))

	if _, stderr, code := runNyte(t, home, "server", "stop"); code != 0 {
		t.Fatalf("nyte server stop failed (exit %d):\n%s", code, stderr)
	}
	_, _ = io.ReadAll(f.stdout)
	if err := f.cmd.Wait(); f.cmd.ProcessState.ExitCode() != 1 || !strings.Contains(f.told.String(), "Lost the connection to the Nyte server") {
		t.Errorf("after server stopped nyte forward = %v, want exit 1:\n%s", err, f.told.String())
	}
}

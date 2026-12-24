//go:build codebench

package main

import (
	"context"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

// modelHosts are the only hosts a trial reaches: the model's and its sign-in's.
var modelHosts = []string{"anthropic.com", "claude.ai", "claude.com"}

// A gate is a trial's one way to a network. The sandbox around the trial's
// server lets nothing leave this machine, and the server and all it starts are
// told of this proxy, which runs outside the sandbox and connects to the
// model's hosts alone. It opens no connection: what goes through is encrypted
// end to end, and it sees only the names of hosts.
type gate struct {
	url string

	mu      sync.Mutex
	refused map[string]int
	server  *http.Server
}

func openGate(ctx context.Context) (*gate, error) {
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	g := &gate{url: "http://" + listener.Addr().String(), refused: map[string]int{}}
	g.server = &http.Server{Handler: http.HandlerFunc(g.serve), ReadHeaderTimeout: time.Minute}
	go func() { _ = g.server.Serve(listener) }()
	return g, nil
}

func (g *gate) close() { _ = g.server.Close() }

// env is what tells the server, the agent and its commands of the gate. ssh
// knows no proxy, and the sandbox refuses it.
func (g *gate) env() []string {
	return []string{
		"HTTPS_PROXY=" + g.url, "https_proxy=" + g.url, "HTTP_PROXY=" + g.url, "http_proxy=" + g.url,
		"NO_PROXY=localhost,127.0.0.1,::1", "no_proxy=localhost,127.0.0.1,::1",
		// The owner's claude.ai connectors run on the model's own hosts, past
		// the gate, and some of them read the web.
		"ENABLE_CLAUDEAI_MCP_SERVERS=false",
	}
}

func passes(host string) bool {
	return slices.ContainsFunc(modelHosts, func(own string) bool { return host == own || strings.HasSuffix(host, "."+own) })
}

func (g *gate) serve(w http.ResponseWriter, r *http.Request) {
	host, port, err := net.SplitHostPort(r.Host)
	if err != nil {
		host, port = r.Host, "80"
	}
	if r.Method != http.MethodConnect || port != "443" || !passes(host) {
		g.mu.Lock()
		// git, curl, Go and Claude Code itself each say who they are.
		who, _, _ := strings.Cut(r.UserAgent(), " ")
		g.refused[strings.TrimSpace(host+" "+who)]++
		g.mu.Unlock()
		http.Error(w, "no network", http.StatusForbidden)
		return
	}
	out, err := (&net.Dialer{Timeout: 30 * time.Second}).DialContext(r.Context(), "tcp", r.Host)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	in, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		_ = out.Close()
		return
	}
	_, _ = io.WriteString(in, "HTTP/1.1 200 Connection Established\r\n\r\n")
	go func() {
		_, _ = io.Copy(out, buffered)
		_ = out.Close()
	}()
	go func() {
		_, _ = io.Copy(in, out)
		_ = in.Close()
	}()
}

// taken gives the hosts refused since the last call, each with the program
// that asked, and how often.
func (g *gate) taken() map[string]int {
	g.mu.Lock()
	defer g.mu.Unlock()
	refused := g.refused
	g.refused = map[string]int{}
	return refused
}

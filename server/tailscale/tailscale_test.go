package tailscale_test

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"encoding/pem"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/tailscale"
)

// within is how long a test waits for a state it expects to see. Two nodes
// have to find the control server, each other and a path between them.
const within = 60 * time.Second

// control runs a tailnet of the test's own: Tailscale's coordination server
// and a relay, on this machine. Whether its devices all belong to one user
// is the control server's to say.
func control(t *testing.T, oneUser bool) string {
	t.Helper()

	// A test's sockets aren't bound to the machine's default route.
	netns.SetEnabled(false)
	t.Cleanup(func() { netns.SetEnabled(true) })

	server := &testcontrol.Server{
		DERPMap:          integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"),
		DNSConfig:        &tailcfg.DNSConfig{Proxied: true},
		MagicDNSDomain:   "tail-scale.ts.net",
		AllNodesSameUser: oneUser,
		Logf:             logger.Discard,
	}

	server.HTTPTestServer = httptest.NewUnstartedServer(server)
	server.HTTPTestServer.Start()
	t.Cleanup(server.HTTPTestServer.Close)

	return server.HTTPTestServer.URL
}

// name is the test server's on the test's tailnet.
const name = "nyte-test.tail-scale.ts.net"

// certificate puts a certificate for the server's name where its node
// keeps the ones it was issued, and answers a pool that trusts it. The node
// takes a cached certificate no known authority signed only when it is
// pointed away from Let's Encrypt, so the test points it at nothing.
func certificate(t *testing.T, dir string) *x509.CertPool {
	t.Helper()
	t.Setenv("TS_DEBUG_ACME_DIRECTORY_URL", "https://acme.invalid/directory")

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}

	template := &x509.Certificate{SerialNumber: big.NewInt(1), DNSNames: []string{name}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(1, 0, 0)}

	signed, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}

	encoded, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}

	certs := filepath.Join(dir, "node", "certs")

	err = os.MkdirAll(certs, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	for file, block := range map[string]*pem.Block{name + ".crt": {Type: "CERTIFICATE", Bytes: signed}, name + ".key": {Type: "PRIVATE KEY", Bytes: encoded}} {
		err = os.WriteFile(filepath.Join(certs, file), pem.EncodeToMemory(block), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	leaf, err := x509.ParseCertificate(signed)
	if err != nil {
		t.Fatal(err)
	}

	trusted := x509.NewCertPool()
	trusted.AddCert(leaf)

	return trusted
}

// serve runs the server's side: the tailnet methods on a local socket, as
// the owner's app reaches them, and the same API handed to the tailnet.
// It enables the tailnet and answers the status once the node has an
// address, with what a device needs to trust it.
func serve(t *testing.T, controlURL string) (*client.Client, tailscale.Status, *x509.CertPool) {
	t.Helper()

	dir := t.TempDir()
	trusted := certificate(t, dir)

	sockets, err := os.MkdirTemp("/tmp", "nt-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.DiscardHandler)
	remote := tailscale.New(tailscale.Options{Dir: dir, ControlURL: controlURL, Log: log})
	registry := api.NewRegistry(remote.Methods()...)
	owner := func(uint64) api.Caller { return api.Owner{} }

	serving, stop := context.WithCancel(context.Background())
	handler := connections.NewHandler(serving, registry, log, owner, nil)

	err = remote.Serve(serving, handler)
	if err != nil {
		t.Fatal(err)
	}

	socket := filepath.Join(sockets, "o")
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, registry, log, connections.Socket{Path: socket, Caller: owner})
	}()

	var local *client.Client

	t.Cleanup(func() {
		_ = local.Close()

		stop()

		if stopped := <-served; stopped != nil {
			t.Errorf("the server stopped with %v", stopped)
		}

		_ = remote.Close()

		handler.Wait()

		_ = os.RemoveAll(sockets)
	})

	for deadline := time.Now().Add(within); ; time.Sleep(time.Millisecond) {
		if local, err = client.Dial(t.Context(), socket); err == nil {
			break
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}
	}

	if err := local.Call(t.Context(), "server.tailscale.enable", map[string]any{"hostname": "nyte-test"}, nil); err != nil {
		t.Fatal(err)
	}

	return local, until(t, local, "an address", func(status tailscale.Status) bool { return status.Address != "" }), trusted
}

// until follows server.tailscale.watch up to the status wanted.
func until(t *testing.T, local *client.Client, what string, wanted func(tailscale.Status) bool) tailscale.Status {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()

	var found tailscale.Status

	err := local.Stream(ctx, "server.tailscale.watch", map[string]any{}, func(event jsontext.Value) error {
		// A field the event leaves out must not keep the last event's.
		found = tailscale.Status{}

		if err := json.Unmarshal(event, &found); err != nil {
			return err
		}

		if wanted(found) {
			cancel()
		}

		return nil
	}, nil)

	if !wanted(found) {
		t.Fatalf("no status within %v with %s; the last was %+v (%v)", within, what, found, err)
	}

	return found
}

// device joins the test's tailnet as another device, as a phone would, and
// answers an HTTP client that goes through it.
func device(t *testing.T, controlURL string, trusted *x509.CertPool) *http.Client {
	t.Helper()

	phone := &tsnet.Server{Dir: t.TempDir(), Hostname: "phone", ControlURL: controlURL, Ephemeral: true, Logf: logger.Discard, UserLogf: logger.Discard}
	t.Cleanup(func() { _ = phone.Close() })

	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()

	if _, err := phone.Up(ctx); err != nil {
		t.Fatal(err)
	}

	return &http.Client{Transport: &http.Transport{DialContext: phone.Dial, TLSClientConfig: &tls.Config{RootCAs: trusted, MinVersion: tls.VersionTLS12}}}
}

// TestTheOwnersDevicesReachTheServerThroughTheTailnet enables the tailnet
// against a real control server and calls the API from a second device
// signed in as the same user, over the WebSocket every client uses.
func TestTheOwnersDevicesReachTheServerThroughTheTailnet(t *testing.T) {
	controlURL := control(t, true)
	local, status, trusted := serve(t, controlURL)

	if status.Address != "https://"+name || status.LoginName == "" || status.HTTPS != "available" || status.Error != "" {
		t.Fatalf("the status with an address is %+v, want https://%s, an owner, https available and no error", status, name)
	}

	phone := device(t, controlURL, trusted)

	// The server is reached over HTTPS only: nothing answers plain HTTP.
	plain, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+name+"/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	if answer, refused := phone.Do(plain); refused == nil {
		_ = answer.Body.Close()

		t.Errorf("plain HTTP was answered %d, want nothing listening", answer.StatusCode)
	}

	conn, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(status.Address, "http")+"/api/control", &websocket.DialOptions{HTTPClient: phone}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatalf("the owner's other device couldn't connect to %s: %v", status.Address, err)
	}

	defer func() { _ = conn.CloseNow() }()

	err = conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"1","method":"server.tailscale.status","params":{}}`))
	if err != nil {
		t.Fatal(err)
	}

	_, answer, err := conn.Read(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	var frame struct {
		Result tailscale.Status `json:"result"`
	}

	err = json.Unmarshal(answer, &frame)
	if err != nil || frame.Result.Address != status.Address {
		t.Errorf("server.tailscale.status through the tailnet answered %s (%v), want the status the owner's socket gave", answer, err)
	}

	// Off the tailnet, the connection through it ends. The device is
	// reading, as a client always is, so it hears the server's goodbye.
	ended := make(chan error, 1)

	go func() {
		_, _, readErr := conn.Read(t.Context())
		ended <- readErr
	}()

	err = local.Call(t.Context(), "server.tailscale.disable", map[string]any{}, nil)
	if err != nil {
		t.Fatal(err)
	}

	if websocket.CloseStatus(<-ended) != websocket.StatusGoingAway {
		t.Error("a connection through the tailnet wasn't told the server was going away when server.tailscale.disable returned")
	}
}

// TestAnotherUsersDeviceIsRefused has a device of the same tailnet, signed
// in as someone else, ask for the API.
func TestAnotherUsersDeviceIsRefused(t *testing.T) {
	controlURL := control(t, false)
	_, status, trusted := serve(t, controlURL)

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, status.Address+"/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	answer, err := device(t, controlURL, trusted).Do(request)
	if err != nil {
		t.Fatal(err)
	}

	defer answer.Body.Close()

	said, _ := io.ReadAll(answer.Body)

	if answer.StatusCode != http.StatusForbidden || !strings.Contains(string(said), `"denied"`) {
		t.Errorf("another user's device was answered %d %s, want 403 denied", answer.StatusCode, said)
	}
}

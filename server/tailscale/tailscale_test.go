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
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/tailscale"
	"tailscale.com/client/tailscale/apitype"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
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
func serve(t *testing.T, controlURL string) (*client.Client, *tailscale.Node, tailscale.Status, *x509.CertPool) {
	t.Helper()

	dir := t.TempDir()
	trusted := certificate(t, dir)

	sockets, err := os.MkdirTemp("/tmp", "nt-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.DiscardHandler)
	remote := tailscale.New(tailscale.Options{Dir: dir, ControlURL: controlURL, ServerID: "server_test", Log: log})
	registry := api.NewRegistry(append(remote.Methods(), api.Define("test.who", "Say which device called.", who))...)

	serving, stop := context.WithCancel(context.Background())
	routes := map[string]http.Handler{"GET /api/test": http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "the owner's") })}
	handler := connections.NewHandler(serving, registry, log, tailscale.Admit, routes)

	err = remote.Serve(serving, handler)
	if err != nil {
		t.Fatal(err)
	}

	socket := filepath.Join(sockets, "o")
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, registry, log, connections.Socket{Path: socket, Admit: connections.Owner})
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

	return local, remote, until(t, local, "an address", func(status tailscale.Status) bool { return status.Address != "" }), trusted
}

type caller struct {
	api.Object

	Name  string `json:"name"`
	Login string `json:"login"`
}

func who(_ context.Context, owner api.Owner, _ api.None) (caller, error) {
	if owner.Device == nil {
		return caller{}, nil
	}

	return caller{Name: owner.Device.Name, Login: owner.Device.Login}, nil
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

// apiSession is a device's connection to the API through the tailnet.
type apiSession struct {
	t    *testing.T
	conn *websocket.Conn
	ids  int
}

type frame struct {
	Type   string         `json:"type"`
	Event  jsontext.Value `json:"event"`
	Result jsontext.Value `json:"result"`
	Error  *api.Error     `json:"error"`
}

func connect(t *testing.T, through *http.Client, status tailscale.Status) *apiSession {
	t.Helper()

	conn, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(status.Address, "http")+"/api/control", &websocket.DialOptions{HTTPClient: through}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatalf("the device couldn't connect to %s: %v", status.Address, err)
	}

	t.Cleanup(func() { _ = conn.CloseNow() })

	return &apiSession{t: t, conn: conn}
}

// send starts a call and answers its ID.
func (s *apiSession) send(method, params string) {
	s.t.Helper()
	s.ids++

	err := s.conn.Write(s.t.Context(), websocket.MessageText, []byte(fmt.Sprintf(`{"type":"request","id":"%d","method":%q,"params":%s}`, s.ids, method, params)))
	if err != nil {
		s.t.Fatal(err)
	}
}

// read answers the next frame, or the error that ended the connection.
func (s *apiSession) read() (frame, error) {
	ctx, cancel := context.WithTimeout(s.t.Context(), within)
	defer cancel()

	_, raw, err := s.conn.Read(ctx)
	if err != nil {
		return frame{}, err
	}

	var got frame

	err = json.Unmarshal(raw, &got)

	return got, err
}

func (s *apiSession) call(method, params string) (jsontext.Value, *api.Error) {
	s.t.Helper()
	s.send(method, params)

	got, err := s.read()
	if err != nil {
		s.t.Fatalf("%s through the tailnet wasn't answered: %v", method, err)
	}

	return got.Result, got.Error
}

// event reads the next event of the stream that is open.
func (s *apiSession) event(into any) {
	s.t.Helper()

	got, err := s.read()
	if err != nil || got.Type != "event" {
		s.t.Fatalf("wanted an event, got %+v (%v)", got, err)
	}

	if err := json.Unmarshal(got.Event, into); err != nil {
		s.t.Fatal(err)
	}
}

// ended reads the response that ends the stream that is open.
func (s *apiSession) ended() {
	s.t.Helper()

	got, err := s.read()
	if err != nil || got.Type != "response" || got.Error != nil {
		s.t.Fatalf("wanted the stream to end, got %+v (%v)", got, err)
	}
}

type requested struct {
	State string `json:"state"`
	Code  string `json:"code"`
}

// openLink opens a pairing window and answers the link's token.
func openLink(t *testing.T, local *client.Client) string {
	t.Helper()

	var link struct {
		Link string   `json:"link"`
		QR   []string `json:"qr"`
	}

	if err := local.Call(t.Context(), "server.pairing.open", map[string]any{"name": "Studio"}, &link); err != nil {
		t.Fatal(err)
	}

	parsed, err := url.Parse(link.Link)
	if err != nil || parsed.Scheme != "nyte" || parsed.Host != "pair" || parsed.Query().Get("server") != "server_test" || parsed.Query().Get("name") != "Studio" || !strings.HasPrefix(parsed.Query().Get("address"), "https://") {
		t.Fatalf("server.pairing.open gave the link %q (%v), want nyte://pair with the address, the server's ID and name and a token", link.Link, err)
	}

	if size := len(link.QR); size < 21 || size%4 != 1 || len(link.QR[0]) != size || strings.Trim(strings.Join(link.QR, ""), "01") != "" {
		t.Fatalf("server.pairing.open gave a QR code of %d rows, want a square of 0s and 1s the size of a QR version", len(link.QR))
	}

	return parsed.Query().Get("token")
}

// pairingAsOwner follows server.pairing.watch until wanted holds.
func pairingAsOwner(t *testing.T, local *client.Client, wanted func(tailscale.Pairing) bool) tailscale.Pairing {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()

	var seen tailscale.Pairing

	_ = local.Stream(ctx, "server.pairing.watch", map[string]any{}, func(event jsontext.Value) error {
		seen = tailscale.Pairing{}
		if err := json.Unmarshal(event, &seen); err != nil {
			return err
		}

		if wanted(seen) {
			cancel()
		}

		return nil
	}, nil)

	if !wanted(seen) {
		t.Fatalf("pairing never got where the test waited for; it was last %+v", seen)
	}

	return seen
}

// pair has a device ask to pair through a new link and the owner confirm
// it, as the person with both in hand would.
func pair(t *testing.T, local *client.Client, through *http.Client, status tailscale.Status) {
	t.Helper()

	token := openLink(t, local)
	device := connect(t, through, status)
	device.send("server.pairing.request", fmt.Sprintf(`{"token":%q,"name":"phone"}`, token))

	var waiting requested
	device.event(&waiting)

	request := pairingAsOwner(t, local, func(p tailscale.Pairing) bool { return p.Window != nil && len(p.Window.Requests) == 1 }).Window.Requests[0]
	if request.Code != waiting.Code {
		t.Fatalf("the owner sees the code %s, the device shows %s", request.Code, waiting.Code)
	}

	if err := local.Call(t.Context(), "server.pairing.confirm", map[string]any{"device": request.Device}, nil); err != nil {
		t.Fatal(err)
	}

	var paired requested
	if device.event(&paired); paired.State != "paired" {
		t.Fatalf("the device was told %+v after the owner confirmed it, want paired", paired)
	}

	device.ended()
}

// TestTheOwnersDevicesReachTheServerThroughTheTailnet enables the tailnet
// against a real control server and calls the API from a second device
// signed in as the same user, over the WebSocket every client uses.
func TestTheOwnersDevicesReachTheServerThroughTheTailnet(t *testing.T) {
	controlURL := control(t, true)
	local, _, status, trusted := serve(t, controlURL)

	if status.Address != "https://"+name || status.LoginName == "" || status.HTTPS != "available" || status.Error != "" {
		t.Fatalf("the status with an address is %+v, want https://%s, an owner, https available and no error", status, name)
	}

	phone := device(t, controlURL, trusted)
	pair(t, local, phone, status)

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

	// The call came from the phone, as the owner, and says so.
	err = conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"2","method":"test.who","params":{}}`))
	if err != nil {
		t.Fatal(err)
	}

	_, answer, err = conn.Read(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	var called struct {
		Result caller `json:"result"`
	}

	err = json.Unmarshal(answer, &called)
	if err != nil || called.Result.Name != "phone" || called.Result.Login != status.LoginName {
		t.Errorf("test.who through the tailnet answered %s (%v), want the phone signed in as %s", answer, err, status.LoginName)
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

// TestADeviceOnlyGetsInOnceTheOwnerPairsIt has two devices of other users
// on the tailnet. Unpaired, each may only ask to pair. The owner turns the
// first away and pairs the second, which then gets in as the owner until
// the owner removes it.
func TestADeviceOnlyGetsInOnceTheOwnerPairsIt(t *testing.T) {
	controlURL := control(t, false)
	local, _, status, trusted := serve(t, controlURL)
	laptop, phone := device(t, controlURL, trusted), device(t, controlURL, trusted)

	stranger := connect(t, phone, status)

	if _, refused := stranger.call("test.who", `{}`); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("an unpaired device's test.who was answered %v, want denied", refused)
	}

	if _, refused := stranger.call("server.pairing.request", `{"token":"guessed"}`); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("asking to pair without a link was answered %v, want denied", refused)
	}

	route, err := http.NewRequestWithContext(t.Context(), http.MethodGet, status.Address+"/api/test", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	if answer, err := phone.Do(route); err != nil || answer.StatusCode != http.StatusForbidden {
		t.Errorf("an unpaired device's request for a route was answered %v (%v), want 403", answer, err)
	} else {
		_ = answer.Body.Close()
	}

	token := openLink(t, local)

	turnedAway := connect(t, laptop, status)
	turnedAway.send("server.pairing.request", fmt.Sprintf(`{"token":%q,"name":"laptop"}`, token))

	var asked requested
	turnedAway.event(&asked)

	request := pairingAsOwner(t, local, func(p tailscale.Pairing) bool { return p.Window != nil && len(p.Window.Requests) == 1 }).Window.Requests[0]
	if request.Name != "laptop" || request.Code != asked.Code || !strings.HasPrefix(request.Device, "nodekey:") {
		t.Errorf("the owner sees the request %+v, want the laptop by its node key, showing %s", request, asked.Code)
	}

	if err := local.Call(t.Context(), "server.pairing.reject", map[string]any{"device": request.Device}, nil); err != nil {
		t.Fatal(err)
	}

	if turnedAway.event(&asked); asked.State != "rejected" {
		t.Errorf("the laptop was told %+v after the owner turned it away, want rejected", asked)
	}

	turnedAway.ended()

	if _, refused := turnedAway.call("server.pairing.request", fmt.Sprintf(`{"token":%q}`, token)); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("the laptop asking again through the same link was answered %v, want denied", refused)
	}

	pair(t, local, phone, status)

	owner := connect(t, phone, status)

	if answer, refused := owner.call("test.who", `{}`); refused != nil || !strings.Contains(string(answer), `"phone"`) {
		t.Errorf("the paired phone's test.who was answered %s %v, want the phone", answer, refused)
	}

	paired := pairingAsOwner(t, local, func(p tailscale.Pairing) bool { return len(p.Devices) == 1 && p.Devices[0].Connected > 0 })
	if paired.Window != nil || paired.Devices[0].Name != "phone" {
		t.Errorf("after pairing, the owner sees %+v, want the window closed and the phone paired", paired)
	}

	if err := local.Call(t.Context(), "server.pairing.remove", map[string]any{"device": paired.Devices[0].Key}, nil); err != nil {
		t.Fatal(err)
	}

	if _, err := owner.read(); websocket.CloseStatus(err) != websocket.StatusGoingAway {
		t.Errorf("the removed phone's connection ended with %v, want the server to close it as going away", err)
	}

	if _, refused := connect(t, phone, status).call("test.who", `{}`); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("the removed phone's test.who was answered %v, want denied", refused)
	}
}

// TestADeviceOnTheTailnetCantTakeTheServerOffIt has one of the owner's
// devices try to take the server off the tailnet, sign it out, or rename it,
// through the tailnet itself. Each is refused as denied: only the server's
// own machine changes how it is reached. The device's connection still
// works, and the server still shuts down.
func TestADeviceOnTheTailnetCantTakeTheServerOffIt(t *testing.T) {
	for _, call := range []struct{ method, params string }{
		{"server.tailscale.disable", `{}`},
		{"server.tailscale.logout", `{}`},
		{"server.tailscale.enable", `{"hostname":"nyte-renamed"}`},
	} {
		t.Run(call.method, func(t *testing.T) {
			controlURL := control(t, true)
			local, remote, status, trusted := serve(t, controlURL)
			phone := device(t, controlURL, trusted)
			pair(t, local, phone, status)

			conn, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(status.Address, "http")+"/api/control", &websocket.DialOptions{HTTPClient: phone}) //nolint:bodyclose // The connection owns the response of an upgrade.
			if err != nil {
				t.Fatal(err)
			}

			defer func() { _ = conn.CloseNow() }()

			ctx, cancel := context.WithTimeout(t.Context(), within)
			defer cancel()

			ask := func(id, method, params string) (jsontext.Value, *api.Error) {
				t.Helper()

				if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"request","id":"`+id+`","method":"`+method+`","params":`+params+`}`)); err != nil {
					t.Fatal(err)
				}

				_, answer, err := conn.Read(ctx)
				if err != nil {
					t.Fatalf("the device that called %s through the tailnet wasn't answered: %v", method, err)
				}

				var frame struct {
					Result jsontext.Value `json:"result"`
					Error  *api.Error     `json:"error"`
				}

				if err := json.Unmarshal(answer, &frame); err != nil {
					t.Fatal(err)
				}

				return frame.Result, frame.Error
			}

			if _, refused := ask("1", call.method, call.params); refused == nil || refused.Code != api.CodeDenied {
				t.Errorf("%s through the tailnet answered %v, want denied", call.method, refused)
			}

			if _, refused := ask("2", "server.tailscale.status", `{}`); refused != nil {
				t.Errorf("after the refusal, the device's connection answered server.tailscale.status with %v", refused)
			}

			closed := make(chan struct{})

			go func() {
				_ = remote.Close()

				close(closed)
			}()

			select {
			case <-closed:
			case <-time.After(within):
				t.Fatalf("the tailnet node hadn't stopped %v after %s was refused", within, call.method)
			}
		})
	}
}

// gated serves the tailnet's gate on a TCP socket of its own, for a tailnet
// whose owner is user 1 and whose server is nyte.test, with whois saying who
// is calling. What it lets through is answered with the device Admit makes
// of the caller. It answers the address to call.
func gated(t *testing.T, whois func(context.Context, string) (*apitype.WhoIsResponse, error)) string {
	t.Helper()

	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	gate, identify := tailscale.Gate(whois, "nyte.test", []string{phoneKey.String()}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		caller, err := tailscale.Admit(r, 1)
		if err != nil {
			http.Error(w, err.Error(), http.StatusForbidden)

			return
		}

		if owner, ok := caller.(api.Owner); ok && owner.Device != nil {
			_, _ = fmt.Fprintf(w, "%s %s", owner.Device.Name, owner.Device.Login)
		}
	}))

	server := &http.Server{Handler: gate, ConnContext: identify, ReadHeaderTimeout: time.Second}

	go func() { _ = server.Serve(listener) }()

	t.Cleanup(func() { _ = server.Close() })

	return listener.Addr().String()
}

// phoneKey is the node key of the owner's phone, which is paired.
var phoneKey = key.NewNode().Public()

// phone is what the tailnet says of the owner's phone.
var phone = &apitype.WhoIsResponse{
	Node:        &tailcfg.Node{User: 1, Key: phoneKey, Name: "phone.tail-scale.ts.net.", ComputedName: "phone"},
	UserProfile: &tailcfg.UserProfile{LoginName: "ada@example.com"},
}

func ask(t *testing.T, client *http.Client, address string) (int, string, error) {
	t.Helper()

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+address+"/", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	request.Host = "nyte.test"

	answer, err := client.Do(request)
	if err != nil {
		return 0, "", err
	}

	defer func() { _ = answer.Body.Close() }()

	body, err := io.ReadAll(answer.Body)

	return answer.StatusCode, string(body), err
}

// TestASlowLookupHoldsUpNoOtherDevice has the tailnet take its time to say
// who one device is. Another device is let in meanwhile, as its owner's
// phone, and the tailnet is asked about it once for all its requests.
func TestASlowLookupHoldsUpNoOtherDevice(t *testing.T) {
	looking, release := make(chan struct{}), make(chan struct{})

	var (
		first   sync.Once
		lookups atomic.Int32
	)

	address := gated(t, func(_ context.Context, _ string) (*apitype.WhoIsResponse, error) {
		slow := false
		first.Do(func() { slow = true })

		if slow {
			close(looking)
			<-release

			return phone, nil
		}

		lookups.Add(1)

		return phone, nil
	})

	// Before the server closes, which waits for its accept loop.
	t.Cleanup(func() { close(release) })

	go func() {
		client := &http.Client{Transport: &http.Transport{}}
		_, _, _ = ask(t, client, address)
	}()

	<-looking

	client := &http.Client{Transport: &http.Transport{}, Timeout: 5 * time.Second}

	for range 2 {
		status, body, err := ask(t, client, address)
		if err != nil || status != http.StatusOK || body != "phone ada@example.com" {
			t.Fatalf("while another device's lookup was slow, the phone was answered %d %q (%v), want it let in as itself", status, body, err)
		}
	}

	if n := lookups.Load(); n != 1 {
		t.Errorf("the tailnet was asked who the phone is %d times for two requests on one connection, want once", n)
	}
}

// TestALookupThatNeverAnswersRefusesTheDevice has the tailnet never say who
// a device is. The device is refused once the lookup has had its time.
func TestALookupThatNeverAnswersRefusesTheDevice(t *testing.T) {
	giveUp := make(chan struct{})

	address := gated(t, func(ctx context.Context, _ string) (*apitype.WhoIsResponse, error) {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-giveUp:
			return nil, errors.New("the test ended")
		}
	})

	// Before the server closes, which waits for its accept loop.
	t.Cleanup(func() { close(giveUp) })

	client := &http.Client{Transport: &http.Transport{}, Timeout: 10 * time.Second}

	if status, body, err := ask(t, client, address); err != nil || status != http.StatusForbidden {
		t.Errorf("a device the tailnet never named was answered %d %q (%v), want 403", status, body, err)
	}
}

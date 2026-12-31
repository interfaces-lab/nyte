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
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/tailscale"
	"github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet"
	"github.com/interfaces-lab/nyte/server/modules/tailscale/tsnode"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"
)

const (
	within = 60 * time.Second
	name   = "nyte-test.tail-scale.ts.net"
)

type tailnetUsers int

const (
	sameUser tailnetUsers = iota
	separateUsers
)

func control(t *testing.T, users tailnetUsers) string {
	t.Helper()
	netns.SetEnabled(false)
	t.Cleanup(func() { netns.SetEnabled(true) })

	server := &testcontrol.Server{
		DERPMap:          integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"),
		DNSConfig:        &tailcfg.DNSConfig{Proxied: true},
		MagicDNSDomain:   "tail-scale.ts.net",
		AllNodesSameUser: users == sameUser,
		Logf:             logger.Discard,
	}
	server.HTTPTestServer = httptest.NewUnstartedServer(server)
	server.HTTPTestServer.Start()
	t.Cleanup(server.HTTPTestServer.Close)
	return server.HTTPTestServer.URL
}

func certificate(t *testing.T, dir string) *x509.CertPool {
	t.Helper()
	t.Setenv("TS_DEBUG_ACME_DIRECTORY_URL", "https://acme.invalid/directory")

	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), DNSNames: []string{name}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(1, 0, 0)}
	signed, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := x509.MarshalPKCS8PrivateKey(priv)
	if err != nil {
		t.Fatal(err)
	}

	certs := filepath.Join(dir, "node", "certs")
	if err = os.MkdirAll(certs, 0o700); err != nil {
		t.Fatal(err)
	}
	for file, block := range map[string]*pem.Block{name + ".crt": {Type: "CERTIFICATE", Bytes: signed}, name + ".key": {Type: "PRIVATE KEY", Bytes: encoded}} {
		if err = os.WriteFile(filepath.Join(certs, file), pem.EncodeToMemory(block), 0o600); err != nil {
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

func serve(t *testing.T, controlURL string) (*nytetest.Client, *tailscale.Node, tailscale.Status, *x509.CertPool) {
	t.Helper()

	dir := t.TempDir()
	trusted := certificate(t, dir)
	log := slog.New(slog.DiscardHandler)
	remote := tailscale.New(tailscale.Options{Dir: dir, Join: tsnode.Join, ControlURL: controlURL, ServerID: "server_test", Hostname: "nyte-test", Name: func() string { return "Studio" }, Log: log})
	registry := api.NewRegistry(append(remote.Methods(), api.Define("test.who", "Say which device called.", who))...)

	serving, stop := context.WithCancel(context.Background())
	routes := map[string]http.Handler{"GET /api/test": http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "the owner's") })}
	handler := connections.NewHandler(serving, registry, log, tailscale.Admit, routes)
	if err := remote.Serve(serving, handler); err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		stop()
		_ = remote.Close()
		handler.Wait()
	})
	local := nytetest.NewRegistry(t, registry).Owner()
	local.Call("server.tailscale.enable", nytetest.Params{}).AssertOK()
	return local, remote, watchUntil(t, local, "server.tailscale.watch", func(s tailscale.Status) bool { return s.Address != "" }), trusted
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

func watchUntil[T any](t *testing.T, local *nytetest.Client, method string, wanted func(T) bool) T {
	t.Helper()
	watch := local.Watch(method, nytetest.Params{})
	defer watch.Cancel()
	return watch.Until(func(j *nytetest.JSON) bool { return wanted(j.Decode[T]("")) }).Decode[T]("")
}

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
		t.Fatalf("connect %s: %v", status.Address, err)
	}
	t.Cleanup(func() { _ = conn.Close(websocket.StatusNormalClosure, "") })
	return &apiSession{t: t, conn: conn}
}

func (s *apiSession) send(method, params string) {
	s.t.Helper()
	s.ids++
	if err := s.conn.Write(s.t.Context(), websocket.MessageText, fmt.Appendf(nil, `{"type":"request","id":"%d","method":%q,"params":%s}`, s.ids, method, params)); err != nil {
		s.t.Fatal(err)
	}
}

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

// WARNING: a server that hangs up waits 5 s for the answer, which only a client that is reading gives.
func (s *apiSession) listen() { s.conn.CloseRead(s.t.Context()) }

func (s *apiSession) call(method, params string) (jsontext.Value, *api.Error) {
	s.t.Helper()
	s.send(method, params)
	got, err := s.read()
	if err != nil {
		s.t.Fatalf("%s through the tailnet wasn't answered: %v", method, err)
	}
	return got.Result, got.Error
}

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

func openLink(t *testing.T, local *nytetest.Client) string {
	t.Helper()
	link := local.Call("server.pairing.open", nytetest.Params{}).Decode[struct {
		Link string   `json:"link"`
		QR   []string `json:"qr"`
	}]("")
	parsed, err := url.Parse(link.Link)
	if err != nil || parsed.Scheme != "nyte" || parsed.Host != "pair" || parsed.Query().Get("server") != "server_test" || parsed.Query().Get("name") != "Studio" || !strings.HasPrefix(parsed.Query().Get("address"), "https://") {
		t.Fatalf("server.pairing.open gave %q (%v)", link.Link, err)
	}
	if size := len(link.QR); size < 21 || size%4 != 1 || len(link.QR[0]) != size || strings.Trim(strings.Join(link.QR, ""), "01") != "" {
		t.Fatalf("server.pairing.open gave malformed QR of %d rows", len(link.QR))
	}
	return parsed.Query().Get("token")
}

func pair(t *testing.T, local *nytetest.Client, through *http.Client, status tailscale.Status) {
	t.Helper()
	token := openLink(t, local)
	dev := connect(t, through, status)
	dev.send("server.pairing.request", fmt.Sprintf(`{"token":%q,"name":"phone"}`, token))

	var waiting requested
	dev.event(&waiting)

	request := watchUntil(t, local, "server.pairing.watch", func(p tailscale.Pairing) bool { return p.Window != nil && len(p.Window.Requests) == 1 }).Window.Requests[0]
	if request.Code != waiting.Code {
		t.Fatalf("owner sees code %s, device shows %s", request.Code, waiting.Code)
	}
	local.Call("server.pairing.confirm", map[string]any{"device": request.Device}).AssertOK()

	var paired requested
	if dev.event(&paired); paired.State != "paired" {
		t.Fatalf("after confirm got %+v, want paired", paired)
	}
	dev.ended()
	dev.listen()
}

func TestTheOwnersDevicesReachTheServerThroughTheTailnet(t *testing.T) { //nolint:paralleltest // serve sets TS_DEBUG_ACME_DIRECTORY_URL with t.Setenv.
	controlURL := control(t, sameUser)
	local, _, status, trusted := serve(t, controlURL)
	if status.Address != "https://"+name || status.LoginName == "" || status.HTTPS != "available" || status.Error != "" {
		t.Fatalf("status is %+v, want https://%s, owner, https available, no error", status, name)
	}

	phone := device(t, controlURL, trusted)
	pair(t, local, phone, status)

	plain, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+name+"/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	if answer, refused := phone.Do(plain); refused == nil {
		_ = answer.Body.Close()
		t.Errorf("plain HTTP answered %d, want connection refused", answer.StatusCode)
	}

	session := connect(t, phone, status)

	session.send("server.tailscale.watch", `{}`)
	var gotStatus tailscale.Status
	if session.event(&gotStatus); gotStatus.Address != status.Address {
		t.Errorf("server.tailscale.watch through the tailnet began with %+v, want %s", gotStatus, status.Address)
	}
	if err := session.conn.Write(t.Context(), websocket.MessageText, fmt.Appendf(nil, `{"type":"cancel","id":"%d"}`, session.ids)); err != nil {
		t.Fatal(err)
	}
	for got, err := session.read(); got.Type != "response"; got, err = session.read() {
		if err != nil {
			t.Fatalf("server.tailscale.watch through the tailnet never ended once canceled: %v", err)
		}
	}

	raw, apiErr := session.call("test.who", `{}`)
	var called caller
	if apiErr != nil || json.Unmarshal(raw, &called) != nil || called.Name != "phone" || called.Login != status.LoginName {
		t.Errorf("test.who answered %s (%v), want phone signed in as %s", raw, apiErr, status.LoginName)
	}

	openLink(t, local)

	ended := make(chan error, 1)
	go func() {
		_, err := session.read()
		ended <- err
	}()

	local.Call("server.tailscale.disable", map[string]any{}).AssertOK()
	if websocket.CloseStatus(<-ended) != websocket.StatusGoingAway {
		t.Error("tailnet connection was not closed as going away on disable")
	}
	watchUntil(t, local, "server.pairing.watch", func(p tailscale.Pairing) bool { return p.Window == nil })
}

func TestADeviceOnlyGetsInOnceTheOwnerPairsIt(t *testing.T) { //nolint:paralleltest // serve sets TS_DEBUG_ACME_DIRECTORY_URL with t.Setenv.
	controlURL := control(t, separateUsers)
	local, _, status, trusted := serve(t, controlURL)
	laptop, phone := device(t, controlURL, trusted), device(t, controlURL, trusted)

	stranger := connect(t, phone, status)
	if _, refused := stranger.call("test.who", `{}`); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("unpaired test.who answered %v, want denied", refused)
	}
	if _, refused := stranger.call("server.pairing.request", `{"token":"guessed"}`); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("bad token answered %v, want denied", refused)
	}

	route, err := http.NewRequestWithContext(t.Context(), http.MethodGet, status.Address+"/api/test", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	if answer, err := phone.Do(route); err != nil || answer.StatusCode != http.StatusForbidden {
		t.Errorf("unpaired HTTP route answered %v (%v), want 403", answer, err)
	} else {
		_ = answer.Body.Close()
	}

	token := openLink(t, local)
	turnedAway := connect(t, laptop, status)
	turnedAway.send("server.pairing.request", fmt.Sprintf(`{"token":%q,"name":"laptop"}`, token))

	var asked requested
	turnedAway.event(&asked)

	request := watchUntil(t, local, "server.pairing.watch", func(p tailscale.Pairing) bool { return p.Window != nil && len(p.Window.Requests) == 1 }).Window.Requests[0]
	if request.Name != "laptop" || request.Code != asked.Code || !strings.HasPrefix(request.Device, "nodekey:") {
		t.Errorf("owner sees request %+v, want laptop showing %s", request, asked.Code)
	}
	local.Call("server.pairing.reject", map[string]any{"device": request.Device}).AssertOK()
	if turnedAway.event(&asked); asked.State != "rejected" {
		t.Errorf("rejected laptop got %+v, want rejected", asked)
	}
	turnedAway.ended()

	if _, refused := turnedAway.call("server.pairing.request", fmt.Sprintf(`{"token":%q}`, token)); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("rejected laptop retrying answered %v, want denied", refused)
	}

	pair(t, local, phone, status)
	owner := connect(t, phone, status)
	if answer, refused := owner.call("test.who", `{}`); refused != nil || !strings.Contains(string(answer), `"phone"`) {
		t.Errorf("paired phone test.who answered %s %v", answer, refused)
	}

	paired := watchUntil(t, local, "server.pairing.watch", func(p tailscale.Pairing) bool { return len(p.Devices) == 1 && p.Devices[0].Connected > 0 })
	if paired.Window != nil || paired.Devices[0].Name != "phone" {
		t.Errorf("after pairing owner sees %+v, want window closed and phone paired", paired)
	}
	local.Call("server.pairing.remove", map[string]any{"device": paired.Devices[0].Key}).AssertOK()
	if _, err := owner.read(); websocket.CloseStatus(err) != websocket.StatusGoingAway {
		t.Errorf("removed phone closed with %v, want going away", err)
	}
	if _, refused := connect(t, phone, status).call("test.who", `{}`); refused == nil || refused.Code != api.CodeDenied {
		t.Errorf("removed phone reconnecting answered %v, want denied", refused)
	}
}

func gatedHost(t *testing.T, host string, whois func(context.Context, string) (*tailnet.Device, error)) string {
	t.Helper()
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	gate := tailscale.Gate(whois, host, []string{phone.Key}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		caller, err := tailscale.Admit(r, 1)
		if err != nil {
			http.Error(w, err.Error(), http.StatusForbidden)
			return
		}
		if owner, ok := caller.(api.Owner); ok && owner.Device != nil {
			_, _ = fmt.Fprintf(w, "%s %s", owner.Device.Name, owner.Device.Login)
		}
	}))
	server := tailscale.Server(gate)
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() { _ = server.Close() })
	return listener.Addr().String()
}

var phone = &tailnet.Device{Key: "nodekey:phone", Name: "phone", Login: "ada@example.com"}

func ask(t *testing.T, httpClient *http.Client, address, origin string) (int, string, error) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+address+"/", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "nyte.test"
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	answer, err := httpClient.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer func() { _ = answer.Body.Close() }()
	body, err := io.ReadAll(answer.Body)
	return answer.StatusCode, string(body), err
}

func TestASlowLookupHoldsUpNoOtherDevice(t *testing.T) {
	t.Parallel()

	looking, release := make(chan struct{}), make(chan struct{})
	var first sync.Once
	address := gatedHost(t, "nyte.test", func(context.Context, string) (*tailnet.Device, error) {
		slow := false
		first.Do(func() { slow = true })
		if slow {
			close(looking)
			<-release
		}
		return phone, nil
	})
	t.Cleanup(func() { close(release) })

	go func() {
		_, _, _ = ask(t, &http.Client{Transport: &http.Transport{}}, address, "")
	}()
	<-looking

	httpClient := &http.Client{Transport: &http.Transport{}, Timeout: 5 * time.Second}
	if status, body, err := ask(t, httpClient, address, ""); err != nil || status != http.StatusOK || body != "phone ada@example.com" {
		t.Fatalf("got %d %q (%v), want 200 phone ada@example.com", status, body, err)
	}
}

func TestALookupThatNeverAnswersRefusesTheDevice(t *testing.T) {
	t.Parallel()

	giveUp := make(chan struct{})
	address := gatedHost(t, "nyte.test", func(ctx context.Context, _ string) (*tailnet.Device, error) {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-giveUp:
			return nil, errors.New("test ended")
		}
	})
	t.Cleanup(func() { close(giveUp) })

	httpClient := &http.Client{Transport: &http.Transport{}, Timeout: 10 * time.Second}
	if status, body, err := ask(t, httpClient, address, ""); err != nil || status != http.StatusForbidden {
		t.Errorf("hanging WhoIs answered %d %q (%v), want 403", status, body, err)
	}
}

func TestADeviceIsLookedUpOnceAConnectionAndAgainAfterALookupThatFailed(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	address := gatedHost(t, "nyte.test", func(context.Context, string) (*tailnet.Device, error) {
		if lookups.Add(1) == 1 {
			return nil, errors.New("not yet")
		}
		return phone, nil
	})

	oneConnection := &http.Client{Transport: &http.Transport{MaxConnsPerHost: 1}, Timeout: 10 * time.Second}
	for i, want := range []int{http.StatusForbidden, http.StatusOK, http.StatusOK} {
		if status, body, err := ask(t, oneConnection, address, ""); err != nil || status != want {
			t.Fatalf("request %d on the connection answered %d %q (%v), want %d", i+1, status, body, err, want)
		}
	}
	if got := lookups.Load(); got != 2 {
		t.Errorf("three requests on one connection looked the device up %d times, want 2: one that failed and one that is kept", got)
	}
}

func TestCrossOriginAndUnreadyHostAreRefused(t *testing.T) {
	t.Parallel()

	okWho := func(context.Context, string) (*tailnet.Device, error) { return phone, nil }
	address := gatedHost(t, "nyte.test", okWho)
	httpClient := &http.Client{Transport: &http.Transport{}, Timeout: 5 * time.Second}

	for _, tc := range []struct {
		name, origin string
		want         int
	}{
		{"no origin", "", http.StatusOK},
		{"same origin", "https://nyte.test", http.StatusOK},
		{"same origin default port", "https://nyte.test:443", http.StatusOK},
		{"cross origin", "https://evil.test", http.StatusForbidden},
		{"http downgrade", "http://nyte.test", http.StatusForbidden},
		{"wrong port", "https://nyte.test:8443", http.StatusForbidden},
		{"null origin", "null", http.StatusForbidden},
	} {
		if status, _, err := ask(t, httpClient, address, tc.origin); err != nil || status != tc.want {
			t.Errorf("%s (Origin=%q): got %d (%v), want %d", tc.name, tc.origin, status, err, tc.want)
		}
	}

	unready := gatedHost(t, "", okWho)
	if status, _, err := ask(t, httpClient, unready, ""); err != nil || status != http.StatusForbidden {
		t.Errorf("unready host: got %d (%v), want 403", status, err)
	}
}

func TestRenamingTheServerRenamesItsDeviceAndKeepsTheDevicesConnected(t *testing.T) { //nolint:paralleltest // serve sets TS_DEBUG_ACME_DIRECTORY_URL with t.Setenv.
	controlURL := control(t, sameUser)
	local, node, status, trusted := serve(t, controlURL)

	phone := device(t, controlURL, trusted)
	pair(t, local, phone, status)
	session := connect(t, phone, status)

	if err := node.Rename(t.Context(), "Studio"); err != nil {
		t.Fatal(err)
	}
	renamed := watchUntil(t, local, "server.tailscale.watch", func(s tailscale.Status) bool { return s.Hostname != "nyte-test" })
	if renamed.State != tailscale.StateRunning || renamed.Hostname != "studio-nyte" {
		t.Fatalf("renamed Studio, the device is %+v, want it still running, asking for studio-nyte", renamed)
	}
	if _, err := session.call("test.who", `{}`); err != nil {
		t.Errorf("the connection open before the rename answered %v, want it kept", err)
	}

	session.listen()
	off := local.Call("server.tailscale.disable", nytetest.Params{}).Decode[tailscale.Status]("")
	if off.Hostname != "studio-nyte" {
		t.Errorf("off the tailnet the server asks for %q, want the name it was given kept", off.Hostname)
	}

	if err := node.Rename(t.Context(), ""); err != nil {
		t.Fatal(err)
	}
	if back := local.Call("server.tailscale.enable", nytetest.Params{}).Decode[tailscale.Status](""); back.Hostname != "nyte-test" {
		t.Errorf("with the server's name put back, the device asks for %q, want nyte-test, the hostname it started with", back.Hostname)
	}
}

func TestEnableRestartsAStoppedNode(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	blocker := filepath.Join(dir, "node")
	if err := os.WriteFile(blocker, []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.DiscardHandler)
	remote := tailscale.New(tailscale.Options{Dir: dir, Join: tsnode.Join, ServerID: "server_test", Log: log})
	registry := api.NewRegistry(remote.Methods()...)

	serving, stop := context.WithCancel(context.Background())
	if err := remote.Serve(serving, http.NotFoundHandler()); err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		stop()
		_ = remote.Close()
	})
	local := nytetest.NewRegistry(t, registry).Owner()
	local.Call("server.tailscale.enable", map[string]any{}).AssertOK()
	stopped := watchUntil(t, local, "server.tailscale.watch", func(s tailscale.Status) bool { return s.State == tailscale.StateStopped })
	if stopped.Error == "" {
		t.Fatalf("stopped status has empty error: %+v", stopped)
	}

	restarted := local.Call("server.tailscale.enable", nytetest.Params{}).Decode[tailscale.Status]("")
	if restarted.State != tailscale.StateStarting {
		t.Fatalf("re-enable after stop = %+v, want state %q", restarted, tailscale.StateStarting)
	}
}

func TestAStoppedNodeStartsAgainOnItsOwn(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "node"), []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}
	remote := tailscale.New(tailscale.Options{Dir: dir, Join: tsnode.Join, ServerID: "server_test", Log: slog.New(slog.DiscardHandler)})
	serving, stop := context.WithCancel(context.Background())
	if err := remote.Serve(serving, http.NotFoundHandler()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		stop()
		_ = remote.Close()
	})
	local := nytetest.NewRegistry(t, api.NewRegistry(remote.Methods()...)).Owner()
	local.Call("server.tailscale.enable", nytetest.Params{}).AssertOK()

	watch := local.Watch("server.tailscale.watch", nytetest.Params{})
	defer watch.Cancel()
	for _, want := range []tailscale.State{tailscale.StateStopped, tailscale.StateStarting, tailscale.StateStopped} {
		watch.Until(func(j *nytetest.JSON) bool { return j.Decode[tailscale.Status]("").State == want })
	}
}

type fakeNode struct {
	tailnet.Node

	lasts time.Duration
}

func (n fakeNode) Next(ctx context.Context) (tailnet.Status, error) {
	select {
	case <-time.After(n.lasts):
		return tailnet.Status{}, errors.New("the node failed")
	case <-ctx.Done():
		return tailnet.Status{}, ctx.Err()
	}
}

func (fakeNode) Rename(context.Context, string) error { return nil }

func (fakeNode) Close() error { return nil }

type interruptedNode struct {
	fakeNode
	running   bool
	listening chan struct{}
	closed    chan struct{}
}

func (n *interruptedNode) Next(context.Context) (tailnet.Status, error) {
	if !n.running {
		n.running = true
		return tailnet.Status{State: tailnet.Running, DNSName: name}, nil
	}
	<-n.listening
	return tailnet.Status{}, errors.New("the node failed during HTTPS startup")
}

func (n *interruptedNode) ListenHTTPS(ctx context.Context) (net.Listener, string, error) {
	close(n.listening)
	<-ctx.Done()
	return nil, "", ctx.Err()
}

func (n *interruptedNode) Close() error {
	close(n.closed)
	return nil
}

func TestANodeThatFailsDuringHTTPSStartupCanRejoin(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "setting.json"), []byte(`{"enabled":true}`), 0o600); err != nil {
		t.Fatal(err)
	}

	synctest.Test(t, func(t *testing.T) {
		first := &interruptedNode{listening: make(chan struct{}), closed: make(chan struct{})}
		joins := 0
		node := tailscale.New(tailscale.Options{Dir: dir, Join: func(context.Context, tailnet.Config) (tailnet.Node, error) {
			joins++
			if joins == 1 {
				return first, nil
			}
			return fakeNode{lasts: time.Hour}, nil
		}})
		if err := node.Serve(t.Context(), http.NotFoundHandler()); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		select {
		case <-first.closed:
		default:
			t.Error("the failed node is still waiting for HTTPS to start")
		}
		time.Sleep(time.Second)
		synctest.Wait()
		if joins != 2 {
			t.Errorf("joined %d times, want the first attempt and a retry", joins)
		}
		if err := node.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

func TestANodeThatFailsJoinsAgainUnderItsNewNameAndSoonAfterRunningWell(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "setting.json"), []byte(`{"enabled":true,"hostname":"old-nyte"}`), 0o600); err != nil {
		t.Fatal(err)
	}

	synctest.Test(t, func(t *testing.T) {
		type joining struct {
			hostname string
			after    time.Duration
		}
		var joins []joining
		var failed time.Time
		lasts := []time.Duration{time.Second, time.Second, time.Second, 24 * time.Hour, time.Hour}
		node := tailscale.New(tailscale.Options{Dir: dir, Join: func(_ context.Context, config tailnet.Config) (tailnet.Node, error) {
			n := len(joins)
			after := time.Duration(0)
			if n > 0 {
				after = time.Since(failed)
			}
			joins = append(joins, joining{config.Hostname, after})
			failed = time.Now().Add(lasts[n])
			return fakeNode{lasts: lasts[n]}, nil
		}})
		if err := node.Serve(t.Context(), http.NotFoundHandler()); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		if err := node.Rename(t.Context(), "Studio"); err != nil {
			t.Fatal(err)
		}
		time.Sleep(25 * time.Hour)
		synctest.Wait()
		if err := node.Close(); err != nil {
			t.Fatal(err)
		}

		want := []joining{{"old-nyte", 0}, {"studio-nyte", time.Second}, {"studio-nyte", 2 * time.Second}, {"studio-nyte", 4 * time.Second}, {"studio-nyte", time.Second}}
		if !slices.Equal(joins, want) {
			t.Errorf("the node joined as %v, each so long after it failed; want %v", joins, want)
		}
	})
}

func TestOnlyAControlSessionCountsAsAConnectedDevice(t *testing.T) {
	t.Parallel()

	inside, release := make(chan string), make(chan struct{})
	gate := tailscale.Gate(func(context.Context, string) (*tailnet.Device, error) { return phone, nil }, "nyte.test", []string{phone.Key},
		http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			inside <- r.URL.Path
			<-release
		}))
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := tailscale.Server(gate)
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() { _ = server.Close() })

	for _, c := range []struct {
		path string
		want int
	}{{"/api/files/a.png", 0}, {"/api/control", 1}} {
		before, woken := tailscale.Pairings(gate)
		done := make(chan struct{})
		go func() {
			defer close(done)
			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+listener.Addr().String()+c.path, http.NoBody)
			if err != nil {
				t.Error(err)
				return
			}
			req.Host = "nyte.test"
			if answer, err := (&http.Client{Transport: &http.Transport{}}).Do(req); err == nil {
				_ = answer.Body.Close()
			}
		}()
		<-inside

		during, _ := tailscale.Pairings(gate)
		if got := during.Devices[0].Connected; got != c.want {
			t.Errorf("during %s the phone showed %d connections, want %d", c.path, got, c.want)
		}
		select {
		case <-woken:
			if c.want == 0 {
				t.Errorf("%s woke the pairing watch; it should change nothing", c.path)
			}
		default:
			if c.want != 0 {
				t.Errorf("%s didn't wake the pairing watch", c.path)
			}
		}
		release <- struct{}{}
		<-done
		if before.Devices[0].Connected != 0 {
			t.Fatalf("the phone started with %d connections, want 0", before.Devices[0].Connected)
		}
	}
}

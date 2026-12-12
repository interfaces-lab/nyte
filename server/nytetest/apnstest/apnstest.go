// Package apnstest plays Apple's push service for a [nytetest.App]: a
// production host and a sandbox host, each a TLS server speaking HTTP/2 as
// APNs does, that check every request's provider token against the .p8 key
// they made and keep what was pushed for the test to read:
//
//	apple := apnstest.New(t)
//	app := nytetest.New(t, apple.Option())
//	apple.Configure(app)
//	...
//	apple.Next().JSON.Equals("aps.category", "needs-you")
//
// Nothing here reaches Apple.
package apnstest

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"encoding/pem"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/push"
)

const (
	KeyID  = "ABC123DEFG"
	TeamID = "TEAM456XYZ"
)

// Push is one request the server sent.
type Push struct {
	Environment string
	Token       string
	Topic       string
	Type        string
	Priority    string
	HTTP2       bool
	// Signed says the provider token was ES256, signed with the key, and
	// named KeyID and TeamID.
	Signed bool
	JSON   *nytetest.JSON
}

// APNs is the fake service.
type APNs struct {
	t          testing.TB
	key        *ecdsa.PrivateKey
	production *httptest.Server
	sandbox    *httptest.Server
	pushes     chan Push

	mu      sync.Mutex
	refusal map[string]refusal
}

type refusal struct {
	status int
	reason string
}

// New starts both hosts; they stop when the test ends.
func New(tb testing.TB) *APNs {
	tb.Helper()

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		tb.Fatal(err)
	}
	a := &APNs{t: tb, key: key, pushes: make(chan Push, 256), refusal: map[string]refusal{}}
	a.production = a.host("production")
	a.sandbox = a.host("sandbox")
	return a
}

func (a *APNs) host(environment string) *httptest.Server {
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a.serve(environment, w, r)
	}))
	server.EnableHTTP2 = true
	server.StartTLS()
	a.t.Cleanup(server.Close)
	return server
}

// Option sends the app's pushes to these hosts.
func (a *APNs) Option() nytetest.Option {
	trusted := x509.NewCertPool()
	trusted.AddCert(a.production.Certificate())
	trusted.AddCert(a.sandbox.Certificate())
	transport := &http.Transport{ForceAttemptHTTP2: true}
	transport.TLSClientConfig = a.production.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	transport.TLSClientConfig.RootCAs = trusted
	client := &http.Client{Transport: transport, Timeout: nytetest.Patience}
	return func(opts *app.Options) {
		opts.APNs = push.APNs{Production: a.production.URL, Sandbox: a.sandbox.URL, Client: client}
	}
}

// Key is the .p8 key the hosts check provider tokens against, as Apple gives
// it.
func (a *APNs) Key() string {
	encoded, err := x509.MarshalPKCS8PrivateKey(a.key)
	if err != nil {
		a.t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: encoded}))
}

// Configure sets the app's push settings to this key, as the owner would.
func (a *APNs) Configure(app *nytetest.App) {
	a.t.Helper()
	for id, value := range map[string]string{push.SettingKey: a.Key(), push.SettingKeyID: KeyID, push.SettingTeamID: TeamID} {
		app.Owner().Call("settings.set", nytetest.Params{"id": id, "value": value}).AssertOK()
	}
}

// Refuse answers every later push to token with status and reason, as APNs
// does a token that no longer reaches the app.
func (a *APNs) Refuse(token string, status int, reason string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.refusal[token] = refusal{status: status, reason: reason}
}

// Next waits for the next push.
func (a *APNs) Next() Push {
	a.t.Helper()
	select {
	case got := <-a.pushes:
		return got
	case <-time.After(nytetest.Patience):
		a.t.Fatalf("no push came within %s", nytetest.Patience)
		return Push{}
	}
}

// Until waits for a push want takes, passing over the others.
func (a *APNs) Until(want func(Push) bool) Push {
	a.t.Helper()
	deadline := time.After(nytetest.Patience)
	for {
		select {
		case got := <-a.pushes:
			if want(got) {
				return got
			}
		case <-deadline:
			a.t.Fatalf("no push the test wanted came within %s", nytetest.Patience)
			return Push{}
		}
	}
}

func (a *APNs) serve(environment string, w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	got := Push{
		Environment: environment,
		Token:       strings.TrimPrefix(r.URL.Path, "/3/device/"),
		Topic:       r.Header.Get("Apns-Topic"),
		Type:        r.Header.Get("Apns-Push-Type"),
		Priority:    r.Header.Get("Apns-Priority"),
		HTTP2:       r.ProtoMajor == 2,
		Signed:      a.signed(r.Header.Get("Authorization")),
		JSON:        nytetest.NewJSON(a.t, "push", jsontext.Value(body)),
	}
	a.pushes <- got

	a.mu.Lock()
	refused, ok := a.refusal[got.Token]
	a.mu.Unlock()
	switch {
	case !got.Signed:
		refused, ok = refusal{status: http.StatusForbidden, reason: "InvalidProviderToken"}, true
	case r.Method != http.MethodPost || !strings.HasPrefix(r.URL.Path, "/3/device/"):
		refused, ok = refusal{status: http.StatusNotFound, reason: "BadPath"}, true
	}
	if !ok {
		w.WriteHeader(http.StatusOK)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(refused.status)
	_ = json.MarshalWrite(w, map[string]string{"reason": refused.reason})
}

func (a *APNs) signed(authorization string) bool {
	token, ok := strings.CutPrefix(authorization, "bearer ")
	parts := strings.Split(token, ".")
	if !ok || len(parts) != 3 {
		return false
	}
	var header struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	var claims struct {
		Iss string `json:"iss"`
		Iat int64  `json:"iat"`
	}
	for i, into := range []any{&header, &claims} {
		raw, err := base64.RawURLEncoding.DecodeString(parts[i])
		if err != nil || json.Unmarshal(raw, into) != nil {
			return false
		}
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(signature) != 64 {
		return false
	}
	issued := time.Unix(claims.Iat, 0)
	if header.Alg != "ES256" || header.Kid != KeyID || claims.Iss != TeamID || time.Since(issued) > time.Hour || time.Until(issued) > time.Minute {
		return false
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	return ecdsa.Verify(&a.key.PublicKey, digest[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:]))
}

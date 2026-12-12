package push

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json/v2"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"
)

const (
	appleProduction = "https://api.push.apple.com"
	appleSandbox    = "https://api.sandbox.push.apple.com"

	// Apple takes a provider token for an hour and refuses one renewed more
	// often than every 20 minutes.
	tokenFor = 50 * time.Minute

	sendWithin = 30 * time.Second
)

// APNs is where pushes go: Apple's two hosts unless a test gives its own.
type APNs struct {
	Production string
	Sandbox    string
	Client     *http.Client
}

// credentials are what signs a provider token, from the server's settings.
type credentials struct {
	key    string
	keyID  string
	teamID string
}

func (c credentials) complete() bool {
	return c.key != "" && c.keyID != "" && c.teamID != ""
}

// apns sends to Apple over HTTP/2, signing each request with a provider
// token it makes from the .p8 key and renews before Apple stops taking it.
type apns struct {
	hosts APNs

	mu     sync.Mutex
	signed credentials
	token  string
	made   time.Time
}

func newAPNs(hosts APNs) *apns {
	if hosts.Production == "" {
		hosts.Production = appleProduction
	}
	if hosts.Sandbox == "" {
		hosts.Sandbox = appleSandbox
	}
	if hosts.Client == nil {
		hosts.Client = &http.Client{Timeout: sendWithin}
	}
	return &apns{hosts: hosts}
}

// notification is one push to one token.
type notification struct {
	token       string
	topic       string
	environment Environment
	pushType    string
	priority    int
	payload     any
}

// answer is what APNs said: the status, and the reason it gave for one that
// isn't 200.
type answer struct {
	status int
	reason string
}

func (a answer) ok() bool { return a.status == http.StatusOK }

// gone says the token no longer reaches the app: it was uninstalled, or the
// token belongs to another app or environment.
func (a answer) gone() bool {
	switch a.status {
	case http.StatusGone:
		return true
	case http.StatusBadRequest:
		return a.reason == "BadDeviceToken" || a.reason == "DeviceTokenNotForTopic"
	}
	return false
}

func (a *apns) send(ctx context.Context, signer credentials, n notification) (answer, error) {
	body, err := json.Marshal(n.payload)
	if err != nil {
		return answer{}, err
	}
	token, err := a.providerToken(signer, time.Now())
	if err != nil {
		return answer{}, err
	}

	host := a.hosts.Production
	if n.environment == EnvironmentSandbox {
		host = a.hosts.Sandbox
	}
	ctx, cancel := context.WithTimeout(ctx, sendWithin)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, host+"/3/device/"+n.token, bytes.NewReader(body))
	if err != nil {
		return answer{}, err
	}
	req.Header.Set("Authorization", "bearer "+token)
	req.Header.Set("Apns-Topic", n.topic)
	req.Header.Set("Apns-Push-Type", n.pushType)
	req.Header.Set("Apns-Priority", strconv.Itoa(n.priority))
	req.Header.Set("Apns-Expiration", "0")
	req.Header.Set("Content-Type", "application/json")

	resp, err := a.hosts.Client.Do(req)
	if failed, ok := errors.AsType[*url.Error](err); ok {
		// The URL holds the device's token; say only which host failed.
		return answer{}, fmt.Errorf("%s %s: %w", failed.Op, host, failed.Err)
	}
	if err != nil {
		return answer{}, err
	}
	defer resp.Body.Close()
	got := answer{status: resp.StatusCode}
	if got.ok() {
		_, _ = io.Copy(io.Discard, resp.Body)
		return got, nil
	}
	var refused struct {
		Reason string `json:"reason"`
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
	_ = json.Unmarshal(raw, &refused)
	got.reason = refused.Reason
	if got.reason == "ExpiredProviderToken" || got.reason == "InvalidProviderToken" {
		a.mu.Lock()
		a.token = ""
		a.mu.Unlock()
	}
	return got, nil
}

// providerToken answers with the JWT APNs takes in authorization: ES256,
// signed with the .p8 key, naming the key and the team. It makes another
// when the credentials change or the last is near Apple's hour.
func (a *apns) providerToken(signer credentials, now time.Time) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.token != "" && a.signed == signer && now.Sub(a.made) < tokenFor {
		return a.token, nil
	}

	key, err := parseKey(signer.key)
	if err != nil {
		return "", err
	}
	header, err := json.Marshal(map[string]string{"alg": "ES256", "kid": signer.keyID})
	if err != nil {
		return "", err
	}
	claims, err := json.Marshal(map[string]any{"iss": signer.teamID, "iat": now.Unix()})
	if err != nil {
		return "", err
	}
	unsigned := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(claims)
	digest := sha256.Sum256([]byte(unsigned))
	r, s, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		return "", err
	}
	signature := make([]byte, 64)
	r.FillBytes(signature[:32])
	s.FillBytes(signature[32:])

	a.signed, a.made = signer, now
	a.token = unsigned + "." + base64.RawURLEncoding.EncodeToString(signature)
	return a.token, nil
}

// errKey never carries the key itself, so it is safe to log and to answer.
var errKey = errors.New("push.apns_key isn't the contents of an APNs .p8 key: a PEM PRIVATE KEY block holding a P-256 key")

func parseKey(text string) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(text))
	if block == nil {
		return nil, errKey
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, errKey
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || key.Curve != elliptic.P256() {
		return nil, errKey
	}
	return key, nil
}

func (a answer) String() string {
	if a.reason == "" {
		return fmt.Sprintf("APNs answered %d", a.status)
	}
	return fmt.Sprintf("APNs answered %d %s", a.status, a.reason)
}

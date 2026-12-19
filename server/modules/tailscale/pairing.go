package tailscale

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"fmt"
	"maps"
	"math/big"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/interfaces-lab/nyte/server/api"
	"rsc.io/qr"
)

const (
	openFor       = 5 * time.Minute
	errUnpaired   = api.ListenerClosedError("the device was unpaired from the server")
	notWaitingMsg = "No device with that key is waiting to pair: it may have given up, or the window closed."
)

// Answer says where a device's request to pair stands.
type Answer string

const (
	// AnswerWaiting is a request the owner hasn't answered.
	AnswerWaiting Answer = "waiting"
	// AnswerPaired is a request the owner confirmed.
	AnswerPaired Answer = "paired"
	// AnswerRejected is a request the owner turned away.
	AnswerRejected Answer = "rejected"
	// AnswerClosed is a request whose pairing window closed before the owner
	// answered.
	AnswerClosed Answer = "closed"
)

// JSONSchema returns the JSON Schema the API checks an Answer against.
func (Answer) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{AnswerWaiting, AnswerPaired, AnswerRejected, AnswerClosed}}
}

// PairedDevice is a device the owner paired, which reaches the server over
// the tailnet as the owner. The node keeps the list in devices.json.
type PairedDevice struct {
	api.Object
	Key       string    `json:"key" jsonschema:"the device's Tailscale node key"`
	Name      string    `json:"name" jsonschema:"the name the device gave when it asked to pair"`
	Login     string    `json:"login,omitzero" jsonschema:"the Tailscale login of the device's user, absent for a tagged device"`
	PairedAt  time.Time `json:"paired_at" jsonschema:"when the owner confirmed it"`
	Connected int       `json:"connected" jsonschema:"how many control connections the device has open now"`
}

// Request is a device waiting for the owner to answer its request to pair.
type Request struct {
	api.Object
	Device string `json:"device" jsonschema:"the device's Tailscale node key, which server.pairing.confirm and server.pairing.reject take"`
	Name   string `json:"name" jsonschema:"the name the device gave"`
	Login  string `json:"login,omitzero" jsonschema:"the Tailscale login of the device's user, absent for a tagged device"`
	Code   string `json:"code" jsonschema:"six digits the device shows. Confirm only when they match"`
}

// Window is the open pairing window and the devices waiting on it.
type Window struct {
	api.Object
	Until    time.Time `json:"until" jsonschema:"when the window closes"`
	Requests []Request `json:"requests" jsonschema:"the devices waiting, sorted by node key"`
}

// Pairing is what server.pairing.watch sends: the open window, if any, and
// the devices paired.
type Pairing struct {
	api.Object
	Window  *Window        `json:"window,omitzero" jsonschema:"the open window, absent when none is open"`
	Devices []PairedDevice `json:"devices" jsonschema:"the devices paired, oldest first"`
}

type opened struct {
	api.Object
	Link  string    `json:"link" jsonschema:"the pairing link, which holds a one-time token"`
	QR    []string  `json:"qr" jsonschema:"the link as a QR code, a row of 0s and 1s per line, 1 for dark"`
	Until time.Time `json:"until" jsonschema:"when the window closes"`
}

type deviceParams struct {
	api.Object
	Device string `json:"device"`
}

type requestParams struct {
	api.Object
	Token string `json:"token"`
	Name  string `json:"name,omitzero"`
}

type requested struct {
	api.Object
	State Answer `json:"state"`
	Code  string `json:"code,omitzero" jsonschema:"the six digits to show while state is waiting"`
}

// pairs keeps the paired devices, the pairing window and the connections
// paired devices have open, all by node key.
type pairs struct {
	path string

	mu      sync.Mutex
	devices map[string]PairedDevice
	window  *window
	// open holds a cancel for each request a paired device has open, so
	// unpairing it ends them.
	open map[string]map[uint64]context.CancelCauseFunc
	// live counts each device's control connections.
	live   map[string]int
	nextID uint64
	woken  chan struct{}
}

// window is an open pairing window: the link's token, the devices asking
// through it and those the owner turned away.
type window struct {
	token    string
	until    time.Time
	expire   *time.Timer
	asking   map[string]*asking
	rejected map[string]bool
}

// asking is a device waiting on the window. answer takes how its request
// ended.
type asking struct {
	request Request
	answer  chan Answer
}

func newPairs(dir string) *pairs {
	return &pairs{
		path:    filepath.Join(dir, "devices.json"),
		devices: map[string]PairedDevice{},
		open:    map[string]map[uint64]context.CancelCauseFunc{},
		live:    map[string]int{},
		woken:   make(chan struct{}),
	}
}

// admit reports whether key is a paired device. When it is, admit keeps
// cancel so removePairing can end the request, until the returned func
// runs. Checking and keeping happen under one lock, so an unpairing can't
// miss a request that is starting.
func (p *pairs) admit(key string, cancel context.CancelCauseFunc) (func(), bool) {
	p.mu.Lock()
	defer p.mu.Unlock()

	if _, ok := p.devices[key]; !ok {
		return nil, false
	}
	p.nextID++
	id := p.nextID
	if p.open[key] == nil {
		p.open[key] = map[uint64]context.CancelCauseFunc{}
	}
	p.open[key][id] = cancel

	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		delete(p.open[key], id)
		if len(p.open[key]) == 0 {
			delete(p.open, key)
		}
	}, true
}

// present counts a control session of key as one of its connections until the
// returned func runs. Other requests, such as file transfers, don't count.
func (p *pairs) present(key string) func() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.live[key]++
	p.wake()

	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.live[key]--; p.live[key] == 0 {
			delete(p.live, key)
		}
		p.wake()
	}
}

func (p *pairs) wake() {
	close(p.woken)
	p.woken = make(chan struct{})
}

// view is what server.pairing.watch sends now. The caller holds p.mu.
func (p *pairs) view() Pairing {
	seen := Pairing{Devices: make([]PairedDevice, 0, len(p.devices))}
	for _, device := range p.devices {
		device.Connected = p.live[device.Key]
		seen.Devices = append(seen.Devices, device)
	}
	slices.SortFunc(seen.Devices, func(a, b PairedDevice) int { return a.PairedAt.Compare(b.PairedAt) })

	if p.window != nil {
		seen.Window = &Window{Until: p.window.until, Requests: make([]Request, 0, len(p.window.asking))}
		for _, waiting := range p.window.asking {
			seen.Window.Requests = append(seen.Window.Requests, waiting.request)
		}
		slices.SortFunc(seen.Window.Requests, func(a, b Request) int { return strings.Compare(a.Device, b.Device) })
	}
	return seen
}

func (p *pairs) closeWindow() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.shut(AnswerClosed)
}

// shut closes the window, if one is open, and answers every device waiting
// on it with why. The caller holds p.mu.
func (p *pairs) shut(why Answer) {
	if p.window == nil {
		return
	}
	p.window.expire.Stop()
	for _, waiting := range p.window.asking {
		waiting.answer <- why
	}
	p.window = nil
	p.wake()
}

func (p *pairs) save(devices map[string]PairedDevice) error {
	listed := slices.Collect(maps.Values(devices))
	if listed == nil {
		listed = []PairedDevice{}
	}
	return writeJSONFile(p.path, listed)
}

func (t *Node) openPairing(context.Context, api.Owner, api.None) (opened, error) {
	t.mu.Lock()
	address := t.status.Address
	t.mu.Unlock()
	if address == "" {
		return opened{}, &api.Error{Code: api.CodeConflict, Message: "The server isn't reachable on the tailnet yet, so a device has nowhere to pair: enable Tailscale and wait for its HTTPS address."}
	}

	token := rand.Text()

	link := (&url.URL{Scheme: "nyte", Host: "pair", RawQuery: url.Values{
		"address": {address},
		"server":  {t.opts.ServerID},
		"name":    {t.opts.Name()},
		"token":   {token},
	}.Encode()}).String()

	code, err := qr.Encode(link, qr.M)
	if err != nil {
		return opened{}, fmt.Errorf("encoding pairing QR: %w", err)
	}
	rows, row := make([]string, code.Size), make([]byte, code.Size)
	for y := range rows {
		for x := range row {
			row[x] = '0'
			if code.Black(x, y) {
				row[x] = '1'
			}
		}
		rows[y] = string(row)
	}

	p := t.pairs
	p.mu.Lock()
	defer p.mu.Unlock()

	p.shut(AnswerClosed)
	until := time.Now().Add(openFor)
	opening := &window{token: token, until: until, asking: map[string]*asking{}, rejected: map[string]bool{}}
	opening.expire = time.AfterFunc(openFor, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.window == opening {
			p.shut(AnswerClosed)
		}
	})
	p.window = opening
	p.wake()

	return opened{Link: link, QR: rows, Until: until}, nil
}

func (t *Node) watchPairing(ctx context.Context, _ api.Owner, _ api.None, emit func(Pairing) error) (api.None, error) {
	return watchLoop(ctx, emit, func() (Pairing, <-chan struct{}) {
		t.pairs.mu.Lock()
		defer t.pairs.mu.Unlock()
		return t.pairs.view(), t.pairs.woken
	})
}

func (t *Node) confirmPairing(_ context.Context, _ api.Owner, params deviceParams) (api.None, error) {
	p := t.pairs
	p.mu.Lock()

	waiting := p.waiting(params.Device)
	if waiting == nil {
		p.mu.Unlock()
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: notWaitingMsg}
	}

	devices := maps.Clone(p.devices)
	devices[params.Device] = PairedDevice{Key: params.Device, Name: waiting.request.Name, Login: waiting.request.Login, PairedAt: time.Now().UTC()}
	if err := p.save(devices); err != nil {
		p.mu.Unlock()
		return api.None{}, &api.Error{Code: api.CodeConflict, Message: "The list of paired devices couldn't be saved, so the device is still waiting: " + err.Error()}
	}

	p.devices = devices
	waiting.answer <- AnswerPaired
	delete(p.window.asking, params.Device)
	p.shut(AnswerClosed)
	p.mu.Unlock()

	return api.None{}, nil
}

func (t *Node) rejectPairing(_ context.Context, _ api.Owner, params deviceParams) (api.None, error) {
	p := t.pairs
	p.mu.Lock()
	defer p.mu.Unlock()

	waiting := p.waiting(params.Device)
	if waiting == nil {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: notWaitingMsg}
	}

	waiting.answer <- AnswerRejected
	delete(p.window.asking, params.Device)
	p.window.rejected[params.Device] = true
	p.wake()
	return api.None{}, nil
}

func (t *Node) closePairing(context.Context, api.Owner, api.None) (api.None, error) {
	t.pairs.closeWindow()
	return api.None{}, nil
}

func (t *Node) removePairing(_ context.Context, _ api.Owner, params deviceParams) (api.None, error) {
	p := t.pairs
	p.mu.Lock()

	if _, ok := p.devices[params.Device]; !ok {
		p.mu.Unlock()
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: "No device with that key is paired."}
	}

	devices := maps.Clone(p.devices)
	delete(devices, params.Device)
	if err := p.save(devices); err != nil {
		p.mu.Unlock()
		return api.None{}, &api.Error{Code: api.CodeConflict, Message: "The list of paired devices couldn't be saved, so the device is still paired: " + err.Error()}
	}

	p.devices = devices
	for _, cancel := range p.open[params.Device] {
		cancel(errUnpaired)
	}
	p.wake()
	p.mu.Unlock()

	return api.None{}, nil
}

func (t *Node) requestPairing(ctx context.Context, stranger api.Stranger, params requestParams, emit func(requested) error) (api.None, error) {
	device := stranger.Device
	p := t.pairs

	p.mu.Lock()
	open := p.window
	if open == nil || subtle.ConstantTimeCompare([]byte(open.token), []byte(params.Token)) != 1 {
		p.mu.Unlock()
		return api.None{}, &api.Error{Code: api.CodeDenied, Message: "This pairing link isn't the server's open one: it expired, was used, or a newer one was made. Ask for a new link."}
	}
	if open.rejected[device.Key] {
		p.mu.Unlock()
		return api.None{}, &api.Error{Code: api.CodeDenied, Message: "The owner turned this device away. Ask for a new link."}
	}

	name := cmp.Or(cleanName(params.Name), cleanName(device.Name))
	if before := open.asking[device.Key]; before != nil {
		before.answer <- AnswerClosed
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		panic(err)
	}
	waiting := &asking{request: Request{Device: device.Key, Name: name, Login: device.Login, Code: fmt.Sprintf("%06d", n.Int64())}, answer: make(chan Answer, 1)}
	open.asking[device.Key] = waiting
	p.wake()
	p.mu.Unlock()

	giveUp := func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.window == open && open.asking[device.Key] == waiting {
			delete(open.asking, device.Key)
			p.wake()
		}
	}

	if err := emit(requested{State: AnswerWaiting, Code: waiting.request.Code}); err != nil {
		giveUp()
		return api.None{}, err
	}

	select {
	case answer := <-waiting.answer:
		return api.None{}, emit(requested{State: answer})
	case <-ctx.Done():
		giveUp()
		return api.None{}, ctx.Err()
	}
}

func (p *pairs) waiting(key string) *asking {
	if p.window == nil {
		return nil
	}
	return p.window.asking[key]
}

// cleanName drops control characters and the spaces at either end of name,
// and cuts it to 64 bytes without splitting a character.
func cleanName(name string) string {
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, name))
	for len(name) > 64 {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	return name
}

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

// Answer reports the state of a pairing request.
type Answer string

const (
	AnswerWaiting  Answer = "waiting"
	AnswerPaired   Answer = "paired"
	AnswerRejected Answer = "rejected"
	AnswerClosed   Answer = "closed"
)

func (Answer) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{AnswerWaiting, AnswerPaired, AnswerRejected, AnswerClosed}}
}

// PairedDevice describes a remote device allowed to connect over the tailnet.
type PairedDevice struct {
	api.Object
	Key       string    `json:"key"`
	Name      string    `json:"name"`
	Login     string    `json:"login,omitzero"`
	PairedAt  time.Time `json:"paired_at"`
	Connected int       `json:"connected"`
}

// Request describes a pending pairing request awaiting owner confirmation.
type Request struct {
	api.Object
	Device string `json:"device"`
	Name   string `json:"name"`
	Login  string `json:"login,omitzero"`
	Code   string `json:"code"`
}

// Window describes an open pairing window and its pending requests.
type Window struct {
	api.Object
	Until    time.Time `json:"until"`
	Requests []Request `json:"requests"`
}

// Pairing is the snapshot emitted by server.pairing.watch.
type Pairing struct {
	api.Object
	Window  *Window        `json:"window,omitzero"`
	Devices []PairedDevice `json:"devices"`
}

type opened struct {
	api.Object
	Link  string    `json:"link"`
	QR    []string  `json:"qr"`
	Until time.Time `json:"until"`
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
	Code  string `json:"code,omitzero"`
}

type pairs struct {
	path     string
	paired   func(devices []string)
	notifyMu sync.Mutex

	mu      sync.Mutex
	devices map[string]PairedDevice
	window  *window
	open    map[string]map[uint64]context.CancelCauseFunc
	live    map[string]int
	nextID  uint64
	woken   chan struct{}
}

type window struct {
	token    string
	until    time.Time
	expire   *time.Timer
	asking   map[string]*asking
	rejected map[string]bool
}

type asking struct {
	request Request
	answer  chan Answer
}

func newPairs(dir string, paired func(devices []string)) *pairs {
	return &pairs{
		path:    filepath.Join(dir, "devices.json"),
		paired:  paired,
		devices: map[string]PairedDevice{},
		open:    map[string]map[uint64]context.CancelCauseFunc{},
		live:    map[string]int{},
		woken:   make(chan struct{}),
	}
}

func (p *pairs) load() error {
	var devices []PairedDevice
	if err := readJSONFile(p.path, &devices); err != nil {
		return err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, device := range devices {
		device.Connected = 0
		p.devices[device.Key] = device
	}
	return nil
}

// admit atomically checks pairing and tracks the connection so removePairing
// cannot miss an active owner session.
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

// notifyPaired invokes the Paired callback outside p.mu, serialized by notifyMu
// so concurrent confirm/remove calls deliver snapshots in order without holding p.mu.
func (p *pairs) notifyPaired() {
	if p.paired == nil {
		return
	}
	p.notifyMu.Lock()
	defer p.notifyMu.Unlock()

	p.mu.Lock()
	keys := slices.Sorted(maps.Keys(p.devices))
	p.mu.Unlock()

	p.paired(keys)
}

func (p *pairs) wake() {
	close(p.woken)
	p.woken = make(chan struct{})
}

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

func (t *Node) pairingMethods() []api.Method {
	return []api.Method{
		api.Define("server.pairing.open", "Let new devices ask to pair, and get the link to show them. Show qr, the link as a QR code: a row of 0s and 1s per line, 1 dark, drawn with a margin of four light modules; or copy link to the device. it holds a one-time token, so don't log it or save it. It also holds the server's tailnet address, its ID and its name as server.version reports it, which is what the device saves the server under until it connects and follows server.watch. A device can use the link to ask to pair until, five minutes after the call; confirming one closes it. Every call makes a new link, and the devices waiting on the last one are told it closed. The server has to be on the tailnet with its HTTPS address ready, or the call fails with conflict.", t.openPairing, api.Local),
		api.Stream("server.pairing.watch", "Follow pairing: the open window, with until and each device waiting on it, by its node key, the name it gave, its Tailscale login and the code it shows; and the devices paired, with when and how many connections each has open now. Each event is whole. Confirm a request only when its code is the one the device in the person's hand shows: anyone who saw the link can ask.", t.watchPairing, api.Local, api.Repeatable),
		api.Define("server.pairing.confirm", "Pair the device that asked, by its node key. It can reach the server from then on, as the owner. The window closes, and any other device waiting is told so. If no device with that key is waiting, the call fails with not_found; if the list of devices can't be saved, with conflict, and the device keeps waiting.", t.confirmPairing, api.Local),
		api.Define("server.pairing.reject", "Turn away the device that asked, by its node key. It is told so and can't ask again through this window, which stays open for another device. If no device with that key is waiting, the call fails with not_found.", t.rejectPairing, api.Local),
		api.Define("server.pairing.close", "Close the window: the link stops working and the devices waiting are told it closed. Paired devices stay paired. Calling it with no window open changes nothing.", t.closePairing, api.Local),
		api.Define("server.pairing.remove", "Unpair a device, by its node key. Its connections end, and it can't reach the server again unless it pairs again. If no device with that key is paired, the call fails with not_found.", t.removePairing, api.Local),
		api.Stream("server.pairing.request", "Ask to pair, from a device on the tailnet that isn't paired, with the token from a pairing link and the name the owner should see. The first event says waiting, with the code to show: the owner confirms only when theirs matches. The last says how it ended: paired, then connect again, rejected, or closed when the window closed or another device was paired. A token that isn't the open link's, or a device rejected through it, is denied. Cancel the request to give up.", t.requestPairing),
	}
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

	p.notifyPaired()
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

	p.notifyPaired()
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

package ports

import (
	"cmp"
	"context"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
)

// Forwarded is one forward a client holds, as ports.forwards lists it.
type Forwarded struct {
	Port        int    `json:"port" jsonschema:"the TCP port the server connects to"`
	Host        string `json:"host" jsonschema:"the host the server connects to: localhost is the server's own machine"`
	Device      string `json:"device,omitzero" jsonschema:"the name of the paired device that asked for it, left out for a client on the server's own machine"`
	Connections int    `json:"connections" jsonschema:"how many connections it carries now"`
}

// Forwards is every forward clients hold now.
type Forwards struct {
	api.Object

	Forwards []Forwarded `json:"forwards"`
}

// holder names one forward: the connection that asked for it, and where it goes.
// The forward lasts as long as connection does.
type holder struct {
	connection context.Context
	host       string
	port       int
}

type forwards struct {
	mu      sync.Mutex
	held    map[holder]*Forwarded
	changed chan struct{}
}

func (p *Ports) watchForwards(ctx context.Context, _ api.Owner, _ api.None, emit func(Forwards) error) (api.None, error) {
	f := p.forwards
	for {
		f.mu.Lock()
		now, changed := make([]Forwarded, 0, len(f.held)), f.changed
		for _, forward := range f.held {
			now = append(now, *forward)
		}
		f.mu.Unlock()

		slices.SortFunc(now, func(a, b Forwarded) int {
			return cmp.Or(cmp.Compare(a.Port, b.Port), cmp.Compare(a.Host, b.Host), cmp.Compare(a.Device, b.Device), cmp.Compare(a.Connections, b.Connections))
		})
		if err := emit(Forwards{Forwards: now}); err != nil {
			return api.None{}, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// hold lists the forward until the connection that asked for it ends. A
// ticket asked for as its connection closes lists nothing: no stream can
// redeem it.
func (f *forwards) hold(key holder, device *api.Device) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if _, held := f.held[key]; held || key.connection.Err() != nil {
		return
	}
	forward := &Forwarded{Port: key.port, Host: key.host}
	if device != nil {
		forward.Device = device.Name
	}
	f.held[key] = forward
	f.touch()

	context.AfterFunc(key.connection, func() {
		f.mu.Lock()
		defer f.mu.Unlock()

		delete(f.held, key)
		f.touch()
	})
}

// carry adds to the connections the forward carries. A forward whose
// connection has ended is gone, and its streams are being reset.
func (f *forwards) carry(key holder, connections int) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if forward, held := f.held[key]; held {
		forward.Connections += connections
		f.touch()
	}
}

func (f *forwards) touch() {
	close(f.changed)
	f.changed = make(chan struct{})
}

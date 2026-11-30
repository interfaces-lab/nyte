package registry

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

type snapshot struct {
	creators  map[string]blocks.Creator
	schemas   []proto.CreatorSchema
	methods   map[string]map[string]struct{}
	protocols map[string][]string
}

type Registry struct {
	mu       sync.Mutex
	creators map[string]blocks.Creator
	snap     atomic.Pointer[snapshot]
}

func New() *Registry {
	r := &Registry{creators: map[string]blocks.Creator{}}
	r.publishLocked()
	return r
}

func (r *Registry) Register(c blocks.Creator) error {
	name := c.Schema().Creator
	if name == "" {
		return errors.New("creator schema has no name")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.creators[name]; ok {
		return fmt.Errorf("creator %q is already registered", name)
	}
	r.creators[name] = c
	r.publishLocked()
	return nil
}

func (r *Registry) Unregister(name string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.creators[name]; !ok {
		return
	}
	delete(r.creators, name)
	r.publishLocked()
}

func (r *Registry) Lookup(name string) (blocks.Creator, bool) {
	c, ok := r.snap.Load().creators[name]
	return c, ok
}

func (r *Registry) HasMethod(creator, method string) (creatorOK, methodOK bool) {
	methods, ok := r.snap.Load().methods[creator]
	if !ok {
		return false, false
	}
	_, methodOK = methods[method]
	return true, methodOK
}

func (r *Registry) DataProtocols(creator string) []string {
	return r.snap.Load().protocols[creator]
}

func (r *Registry) Schemas() []proto.CreatorSchema {
	return slices.Clone(r.snap.Load().schemas)
}

func (r *Registry) publishLocked() {
	creators := maps.Clone(r.creators)
	schemas := make([]proto.CreatorSchema, 0, len(creators))
	methods := make(map[string]map[string]struct{}, len(creators))
	protocols := make(map[string][]string, len(creators))
	for name, c := range creators {
		sc := c.Schema()
		schemas = append(schemas, sc)
		mset := make(map[string]struct{}, len(sc.Methods))
		for _, m := range sc.Methods {
			mset[m.Name] = struct{}{}
		}
		methods[name] = mset
		protocols[name] = sc.DataProtocols
	}
	slices.SortFunc(schemas, func(a, b proto.CreatorSchema) int { return strings.Compare(a.Creator, b.Creator) })
	r.snap.Store(&snapshot{
		creators:  creators,
		schemas:   schemas,
		methods:   methods,
		protocols: protocols,
	})
}

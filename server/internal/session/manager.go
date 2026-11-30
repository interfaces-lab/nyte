package session

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/internal/registry"
	"github.com/interfaces-lab/nyte/server/internal/store"
	"github.com/interfaces-lab/nyte/server/proto"
)

type Store interface {
	SaveSession(ctx context.Context, rec store.SessionRecord) error
	LoadSessions(ctx context.Context) ([]store.SessionRecord, error)
}

type Subscriber interface {
	Deliver(event proto.SessionEvent)
}

type Manager struct {
	registry *registry.Registry
	store    Store
	log      *slog.Logger

	saveMu sync.Mutex

	mu       sync.RWMutex
	sessions map[proto.SessionID]*session
	order    []proto.SessionID
}

type session struct {
	id          proto.SessionID
	name        string
	position    int
	revision    uint64
	layout      layout
	blocks      map[proto.BlockID]*entry
	order       []proto.BlockID
	subscribers []Subscriber
}

type entry struct {
	info    proto.BlockInfo
	options json.RawMessage
	state   []byte
	block   blocks.Block
}

func New(reg *registry.Registry, st Store, log *slog.Logger) *Manager {
	return &Manager{registry: reg, store: st, log: log, sessions: map[proto.SessionID]*session{}}
}

func (m *Manager) Restore(ctx context.Context) error {
	records, err := m.store.LoadSessions(ctx)
	if err != nil {
		return err
	}
	for _, rec := range records {
		s := &session{
			id: rec.ID, name: rec.Name, position: rec.Position, revision: rec.Revision,
			blocks: map[proto.BlockID]*entry{},
		}
		if err := json.Unmarshal(rec.Layout, &s.layout); err != nil {
			return fmt.Errorf("restore session %s layout: %w", rec.ID, err)
		}
		m.mu.Lock()
		m.sessions[s.id] = s
		m.order = append(m.order, s.id)
		m.mu.Unlock()
		for _, b := range rec.Blocks {
			e := &entry{
				info:    proto.BlockInfo{ID: b.ID, Creator: b.Creator, Flavor: b.Flavor, Owner: b.Owner, Status: proto.BlockRunning},
				options: b.Options, state: b.State,
			}
			block, err := m.startBlock(ctx, s.id, e)
			m.mu.Lock()
			if err != nil {
				e.info.Status = proto.BlockFailed
				e.info.Error = err.Error()
				m.log.Warn("restore block", "session", s.id, "block", b.ID, "err", err)
			}
			e.block = block
			s.blocks[b.ID] = e
			s.order = append(s.order, b.ID)
			m.mu.Unlock()
		}
	}
	return nil
}

func (m *Manager) CreateSession(ctx context.Context, name string) proto.View {
	m.mu.Lock()
	if name == "" {
		name = fmt.Sprintf("Session %d", len(m.order)+1)
	}
	s := &session{
		id: proto.SessionID("s_" + rand.Text()), name: name, position: len(m.order), revision: 1,
		layout: newLayout(), blocks: map[proto.BlockID]*entry{},
	}
	m.sessions[s.id] = s
	m.order = append(m.order, s.id)
	view := s.view()
	m.mu.Unlock()
	m.persist(ctx, s.id)
	return view
}

func (m *Manager) ListSessions() []proto.SessionSummary {
	m.mu.Lock()
	defer m.mu.Unlock()
	summaries := make([]proto.SessionSummary, 0, len(m.order))
	for _, id := range m.order {
		s := m.sessions[id]
		summaries = append(summaries, proto.SessionSummary{Session: s.id, Name: s.name, Revision: s.revision})
	}
	return summaries
}

func (m *Manager) View(id proto.SessionID) (proto.View, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, err := m.find(id)
	if err != nil {
		return proto.View{}, err
	}
	return s.view(), nil
}

func (m *Manager) Join(sub Subscriber, ids []proto.SessionID) ([]proto.View, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(ids) == 0 {
		ids = slices.Clone(m.order)
	}
	joined := make([]*session, 0, len(ids))
	for _, id := range ids {
		s, err := m.find(id)
		if err != nil {
			return nil, err
		}
		joined = append(joined, s)
	}
	views := make([]proto.View, 0, len(joined))
	for _, s := range joined {
		if !slices.Contains(s.subscribers, sub) {
			s.subscribers = append(s.subscribers, sub)
		}
		views = append(views, s.view())
	}
	return views, nil
}

func (m *Manager) Leave(sub Subscriber) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range m.sessions {
		if i := slices.Index(s.subscribers, sub); i >= 0 {
			last := len(s.subscribers) - 1
			s.subscribers[i] = s.subscribers[last]
			s.subscribers[last] = nil
			s.subscribers = s.subscribers[:last]
		}
	}
}

func (m *Manager) Attached(sub Subscriber, id proto.SessionID) bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	s := m.sessions[id]
	if s == nil {
		return false
	}
	return slices.Contains(s.subscribers, sub)
}

func (m *Manager) CreateBlock(ctx context.Context, owner string, params proto.BlockCreateParams) (proto.BlockCreated, error) {
	direction := params.Direction
	if direction == "" {
		direction = proto.Horizontal
	}
	if direction != proto.Horizontal && direction != proto.Vertical {
		return proto.BlockCreated{}, proto.NewError(proto.ErrBadRequest, "direction must be horizontal or vertical")
	}
	m.mu.Lock()
	_, err := m.find(params.Session)
	m.mu.Unlock()
	if err != nil {
		return proto.BlockCreated{}, err
	}

	e := &entry{
		info: proto.BlockInfo{
			ID: proto.BlockID("b_" + rand.Text()), Creator: params.Creator, Flavor: params.Flavor,
			Owner: owner, Status: proto.BlockRunning,
		},
		options: params.Options,
	}
	block, err := m.startBlock(ctx, params.Session, e)
	if err != nil {
		return proto.BlockCreated{}, err
	}

	m.mu.Lock()
	s, err := m.find(params.Session)
	if err != nil {
		m.mu.Unlock()
		_ = block.Close()
		return proto.BlockCreated{}, err
	}
	e.block = block
	s.blocks[e.info.ID] = e
	s.order = append(s.order, e.info.ID)
	beside := params.Beside
	if s.blocks[beside] == nil {
		beside = ""
	}
	s.layout = s.layout.insert(beside, e.info.ID, direction)
	revision := m.changed(s)
	created := proto.BlockCreated{Block: e.info, Revision: revision}
	m.mu.Unlock()
	m.persist(ctx, params.Session)
	return created, nil
}

func (m *Manager) startBlock(ctx context.Context, sessionID proto.SessionID, e *entry) (blocks.Block, error) {
	creator, ok := m.registry.Lookup(e.info.Creator)
	if !ok {
		return nil, proto.NewError(proto.ErrNotFound, "no block creator "+e.info.Creator)
	}
	return creator.Create(ctx, blocks.CreateParams{
		ID: e.info.ID, Session: sessionID, Flavor: e.info.Flavor, Options: e.options, State: e.state,
		Host: &host{manager: m, session: sessionID, entry: e},
	})
}

func (m *Manager) CloseBlock(ctx context.Context, ref proto.BlockRef) error {
	m.mu.Lock()
	s, e, err := m.findBlock(ref)
	if err != nil {
		m.mu.Unlock()
		return err
	}
	delete(s.blocks, ref.Block)
	s.order = slices.DeleteFunc(s.order, func(id proto.BlockID) bool { return id == ref.Block })
	s.layout = s.layout.remove(ref.Block, s.order)
	m.changed(s)
	m.mu.Unlock()
	m.persist(ctx, ref.Session)
	if e.block == nil {
		return nil
	}
	return e.block.Close()
}

func (m *Manager) BlockEvent(ctx context.Context, params proto.BlockEventParams) error {
	block, _, err := m.runningBlock(proto.BlockRef{Session: params.Session, Block: params.Block})
	if err != nil {
		return err
	}
	return blockError(block.Event(ctx, params.Event))
}

func (m *Manager) BlockMethod(ctx context.Context, params proto.BlockMethodParams) (json.RawMessage, error) {
	block, creator, err := m.runningBlock(proto.BlockRef{Session: params.Session, Block: params.Block})
	if err != nil {
		return nil, err
	}
	if _, ok := m.registry.HasMethod(creator, params.Method); !ok {
		return nil, proto.NewError(proto.ErrUnknownMethod, creator+" has no method "+params.Method)
	}
	result, err := block.Method(ctx, params.Method, params.Params)
	return result, blockError(err)
}

func (m *Manager) OpenStream(ctx context.Context, ref proto.BlockRef, subprotocol string) (blocks.Stream, error) {
	block, _, err := m.runningBlock(ref)
	if err != nil {
		return nil, err
	}
	streamer, ok := block.(blocks.Streamer)
	if !ok {
		return nil, blocks.ErrNoStream
	}
	return streamer.OpenStream(ctx, subprotocol)
}

func (m *Manager) runningBlock(ref proto.BlockRef) (blocks.Block, string, error) {
	m.mu.RLock()
	_, e, err := m.findBlock(ref)
	var block blocks.Block
	var creator string
	if err == nil {
		block, creator = e.block, e.info.Creator
	}
	m.mu.RUnlock()
	if err != nil {
		return nil, "", err
	}
	if block == nil {
		return nil, "", proto.NewError(proto.ErrUnsupported, "block "+string(ref.Block)+" isn't running")
	}
	if _, ok := m.registry.Lookup(creator); !ok {
		return nil, "", proto.NewError(proto.ErrNotFound, "no block creator "+creator)
	}
	return block, creator, nil
}

type Stats struct {
	Sessions int
	Blocks   int
}

func (m *Manager) Stats() Stats {
	m.mu.RLock()
	defer m.mu.RUnlock()
	stats := Stats{Sessions: len(m.sessions)}
	for _, s := range m.sessions {
		stats.Blocks += len(s.blocks)
	}
	return stats
}

func (m *Manager) Close(ctx context.Context) {
	m.mu.Lock()
	entries := []*entry{}
	for _, s := range m.sessions {
		for _, e := range s.blocks {
			entries = append(entries, e)
		}
	}
	ids := slices.Clone(m.order)
	m.mu.Unlock()

	for _, e := range entries {
		checkpointer, ok := e.block.(blocks.Checkpointer)
		if !ok {
			continue
		}
		state, err := checkpointer.Checkpoint(ctx)
		if err != nil {
			m.log.Warn("checkpoint block", "block", e.info.ID, "err", err)
			continue
		}
		m.mu.Lock()
		e.state = state
		m.mu.Unlock()
	}
	for _, id := range ids {
		m.persist(ctx, id)
	}
	for _, e := range entries {
		if e.block != nil {
			_ = e.block.Close()
		}
	}
}

func (m *Manager) persist(ctx context.Context, id proto.SessionID) {
	m.saveMu.Lock()
	defer m.saveMu.Unlock()
	m.mu.RLock()
	s := m.sessions[id]
	if s == nil {
		m.mu.RUnlock()
		return
	}
	rec, lay := s.record()
	m.mu.RUnlock()
	encoded, err := json.Marshal(lay)
	if err != nil {
		m.log.Error("encode session layout", "session", id, "err", err)
		return
	}
	rec.Layout = encoded
	if err := m.store.SaveSession(context.WithoutCancel(ctx), rec); err != nil {
		m.log.Error("save session", "session", id, "err", err)
	}
}

func (m *Manager) changed(s *session) uint64 {
	s.revision++
	s.publish(proto.SessionEventBody{Kind: proto.EventViewChanged, Revision: s.revision})
	return s.revision
}

func (m *Manager) find(id proto.SessionID) (*session, error) {
	s := m.sessions[id]
	if s == nil {
		return nil, proto.NewError(proto.ErrNotFound, "no session "+string(id))
	}
	return s, nil
}

func (m *Manager) findBlock(ref proto.BlockRef) (*session, *entry, error) {
	s, err := m.find(ref.Session)
	if err != nil {
		return nil, nil, err
	}
	e := s.blocks[ref.Block]
	if e == nil {
		return nil, nil, proto.NewError(proto.ErrNotFound, "no block "+string(ref.Block)+" in session "+string(ref.Session))
	}
	return s, e, nil
}

func (s *session) publish(body proto.SessionEventBody) {
	event := proto.SessionEvent{Session: s.id, Event: body}
	for _, sub := range s.subscribers {
		sub.Deliver(event)
	}
}

func (s *session) view() proto.View {
	infos := make([]proto.BlockInfo, 0, len(s.order))
	for _, id := range s.order {
		infos = append(infos, s.blocks[id].info)
	}
	return proto.View{
		Session: s.id, Name: s.name, Revision: s.revision,
		Windows: s.layout.Windows, Blocks: infos, Focus: s.layout.Focus,
	}
}

func (s *session) record() (store.SessionRecord, layout) {
	records := make([]store.BlockRecord, 0, len(s.order))
	for _, id := range s.order {
		e := s.blocks[id]
		records = append(records, store.BlockRecord{
			ID: id, Creator: e.info.Creator, Flavor: e.info.Flavor, Owner: e.info.Owner,
			Options: e.options, State: e.state,
		})
	}
	return store.SessionRecord{
		ID: s.id, Name: s.name, Revision: s.revision, Position: s.position, Blocks: records,
	}, s.layout
}

type host struct {
	manager *Manager
	session proto.SessionID
	entry   *entry
}

func (h *host) Emit(name string, data any) {
	encoded, err := json.Marshal(data)
	if err != nil {
		h.manager.log.Warn("encode block event", "block", h.entry.info.ID, "event", name, "err", err)
		return
	}
	h.manager.mu.Lock()
	defer h.manager.mu.Unlock()
	s := h.manager.sessions[h.session]
	if s == nil {
		return
	}
	s.publish(proto.SessionEventBody{
		Kind: proto.EventBlock, Block: h.entry.info.ID, Creator: h.entry.info.Creator, Name: name, Data: encoded,
	})
}

func (h *host) SetStatus(status proto.BlockStatus, err error) {
	h.manager.mu.Lock()
	defer h.manager.mu.Unlock()
	h.entry.info.Status = status
	h.entry.info.Error = ""
	if err != nil {
		h.entry.info.Error = err.Error()
	}
	s := h.manager.sessions[h.session]
	if s != nil && s.blocks[h.entry.info.ID] == h.entry {
		h.manager.changed(s)
	}
}

func blockError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, blocks.ErrUnknownInput), errors.Is(err, blocks.ErrUnknownMethod):
		return proto.NewError(proto.ErrBadRequest, err.Error())
	}
	return err
}

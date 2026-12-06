package tailscale

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tsnet"

	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	defaultHostname   = "nyte"
	firstListenRetry  = 10 * time.Second
	lastListenRetry   = 5 * time.Minute
	loginWaitLimit    = 5 * time.Second
	logoutTimeout     = 15 * time.Second
	certFetchTimeout  = 2 * time.Minute
	shutdownTimeout   = 5 * time.Second
	readHeaderTimeout = 10 * time.Second
	idleTimeout       = 2 * time.Minute
)

type nodeState string

const (
	stateDisabled             nodeState = "disabled"
	stateStarting             nodeState = "starting"
	stateNeedsLogin           nodeState = "needs_login"
	stateNeedsMachineApproval nodeState = "needs_machine_approval"
	stateRunning              nodeState = "running"
	stateStopped              nodeState = "stopped"
)

type httpsState string

const (
	httpsOff         httpsState = "off"
	httpsPending     httpsState = "pending"
	httpsAvailable   httpsState = "available"
	httpsUnavailable httpsState = "unavailable"
)

func ClearCredentialEnv() {
	for _, name := range []string{
		"TS_AUTHKEY",
		"TS_AUTH_KEY",
		"TS_CLIENT_SECRET",
		"TS_CLIENT_ID",
		"TS_ID_TOKEN",
		"TS_AUDIENCE",
	} {
		_ = os.Unsetenv(name)
	}
}

type Config struct {
	Enabled             bool     `json:"enabled"`
	Hostname            string   `json:"hostname,omitempty"`
	AllowTailnetMembers bool     `json:"allow_tailnet_members,omitempty"`
	Tags                []string `json:"tags,omitempty"`
	ControlURL          string   `json:"control_url,omitempty"`
}

type Controller struct {
	parentCtx context.Context
	stateDir  string
	handler   http.Handler
	log       *slog.Logger

	mu       sync.Mutex
	cfg      Config
	status   proto.TailscaleStatus
	onChange func(proto.TailscaleStatus)
	active   *runningNode
	authCh   chan struct{}
}

type runningNode struct {
	node   *tsnet.Server
	client *local.Client
	gate   *gate
	cancel context.CancelFunc
	done   chan struct{}
}

func NewController(ctx context.Context, stateDir string, handler http.Handler, log *slog.Logger) *Controller {
	c := &Controller{
		parentCtx: ctx,
		stateDir:  stateDir,
		handler:   handler,
		log:       log,
		authCh:    make(chan struct{}),
		status: proto.TailscaleStatus{
			State: string(stateDisabled),
			HTTPS: string(httpsOff),
			Tags:  []string{},
		},
	}

	if saved, err := c.loadConfig(); err == nil {
		c.cfg = saved
		c.status.Hostname = saved.Hostname
		c.status.AllowTailnetMembers = saved.AllowTailnetMembers
		c.status.Tags = cloneTags(saved.Tags)
		c.status.ControlURL = saved.ControlURL
	}

	return c
}

func (c *Controller) SetSink(fn func(proto.TailscaleStatus)) {
	c.mu.Lock()
	c.onChange = fn
	c.mu.Unlock()
}

func (c *Controller) Restore() error {
	c.mu.Lock()
	cfg := c.cfg
	c.mu.Unlock()

	if !cfg.Enabled {
		return nil
	}

	_, err := c.Enable(proto.TailscaleEnableParams{
		Hostname:            cfg.Hostname,
		AllowTailnetMembers: cfg.AllowTailnetMembers,
		Tags:                cfg.Tags,
		ControlURL:          cfg.ControlURL,
	}, "")

	return err
}

func (c *Controller) Status() proto.TailscaleStatus {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.statusCopyLocked()
}

func (c *Controller) Enable(params proto.TailscaleEnableParams, authKey string) (proto.TailscaleStatus, error) {
	for _, tag := range params.Tags {
		if !strings.HasPrefix(tag, "tag:") {
			return proto.TailscaleStatus{}, proto.NewError(proto.ErrBadRequest, fmt.Sprintf("%q isn't a tag; tags look like tag:name", tag))
		}
	}

	if len(params.Tags) > 0 && !params.AllowTailnetMembers {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrBadRequest, "a tagged node has no owner, so tags require allow_tailnet_members")
	}

	c.mu.Lock()

	hostname := strings.TrimSpace(params.Hostname)
	if hostname == "" {
		hostname = c.cfg.Hostname
	}

	if hostname == "" {
		hostname = defaultHostname
	}

	controlURL := strings.TrimSpace(params.ControlURL)
	if controlURL == "" {
		controlURL = c.cfg.ControlURL
	}

	tags := cloneTags(params.Tags)
	if len(tags) == 0 && len(c.cfg.Tags) > 0 && params.AllowTailnetMembers {
		tags = cloneTags(c.cfg.Tags)
	}

	nextCfg := Config{
		Enabled:             true,
		Hostname:            hostname,
		AllowTailnetMembers: params.AllowTailnetMembers,
		Tags:                tags,
		ControlURL:          controlURL,
	}

	if c.active != nil &&
		c.cfg.Hostname == nextCfg.Hostname &&
		c.cfg.ControlURL == nextCfg.ControlURL &&
		slices.Equal(c.cfg.Tags, nextCfg.Tags) &&
		authKey == "" {
		c.cfg = nextCfg
		c.active.gate.setAllowMembers(nextCfg.AllowTailnetMembers)
		_ = c.saveConfigLocked()
		c.updateLocked(func(s *proto.TailscaleStatus) {
			s.AllowTailnetMembers = nextCfg.AllowTailnetMembers
		})
		st := c.statusCopyLocked()
		c.mu.Unlock()

		return st, nil
	}

	prev := c.active
	c.active = nil
	c.cfg = nextCfg
	_ = c.saveConfigLocked()
	c.updateLocked(func(s *proto.TailscaleStatus) {
		*s = proto.TailscaleStatus{
			Enabled:             true,
			State:               string(stateStarting),
			Hostname:            nextCfg.Hostname,
			HTTPS:               string(httpsPending),
			AllowTailnetMembers: nextCfg.AllowTailnetMembers,
			Tags:                slices.Clone(nextCfg.Tags),
			ControlURL:          nextCfg.ControlURL,
		}
	})
	st := c.statusCopyLocked()
	c.mu.Unlock()

	if prev != nil {
		prev.stop()
	}

	if err := c.startNode(nextCfg, authKey); err != nil {
		c.mu.Lock()
		c.updateLocked(func(s *proto.TailscaleStatus) {
			s.State = string(stateStopped)
			s.HTTPS = string(httpsUnavailable)
			s.Error = err.Error()
		})
		c.mu.Unlock()

		return proto.TailscaleStatus{}, proto.NewError(proto.ErrInternal, err.Error())
	}

	return st, nil
}

func (c *Controller) Disable() proto.TailscaleStatus {
	c.mu.Lock()
	prev := c.active
	c.active = nil
	c.cfg.Enabled = false
	_ = c.saveConfigLocked()
	c.updateLocked(func(s *proto.TailscaleStatus) {
		s.Enabled = false
		s.State = string(stateDisabled)
		s.HTTPS = string(httpsOff)
		s.AuthURL = ""
		s.Address = ""
		s.Error = ""
	})
	st := c.statusCopyLocked()
	c.mu.Unlock()

	if prev != nil {
		prev.stop()
	}

	return st
}

func (c *Controller) Login(ctx context.Context) (proto.TailscaleStatus, error) {
	c.mu.Lock()
	active := c.active
	c.mu.Unlock()

	if active == nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrBadRequest, "enable Tailscale before logging in")
	}

	if err := active.client.StartLoginInteractive(ctx); err != nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrInternal, fmt.Sprintf("start Tailscale login: %v", err))
	}

	deadline := time.NewTimer(loginWaitLimit)
	defer deadline.Stop()

	for {
		c.mu.Lock()
		st := c.statusCopyLocked()
		ch := c.authCh
		c.mu.Unlock()

		if st.AuthURL != "" || st.State == string(stateRunning) {
			return st, nil
		}

		select {
		case <-ch:
		case <-deadline.C:
			return c.Status(), nil
		case <-ctx.Done():
			return c.Status(), ctx.Err()
		}
	}
}

func (c *Controller) Logout(ctx context.Context) (proto.TailscaleStatus, error) {
	c.mu.Lock()
	active := c.active
	cfg := c.cfg
	c.mu.Unlock()

	if active != nil {
		logoutCtx, cancel := context.WithTimeout(ctx, logoutTimeout)
		err := active.client.Logout(logoutCtx)
		cancel()
		if err != nil {
			return proto.TailscaleStatus{}, proto.NewError(proto.ErrInternal, fmt.Sprintf("logout Tailscale: %v", err))
		}

		return c.Disable(), nil
	}

	dir := filepath.Join(c.stateDir, "tailscale")
	if _, err := os.Stat(dir); errors.Is(err, os.ErrNotExist) {
		return c.Disable(), nil
	}

	hostname := cfg.Hostname
	if hostname == "" {
		hostname = defaultHostname
	}

	node := &tsnet.Server{
		Dir:        dir,
		Hostname:   hostname,
		ControlURL: cfg.ControlURL,
		Logf:       func(string, ...any) {},
	}
	defer func() { _ = node.Close() }()

	if err := node.Start(); err != nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrInternal, fmt.Sprintf("start node for logout: %v", err))
	}

	client, err := node.LocalClient()
	if err != nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrInternal, err.Error())
	}

	logoutCtx, cancel := context.WithTimeout(ctx, logoutTimeout)
	defer cancel()

	if err := client.Logout(logoutCtx); err != nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrInternal, fmt.Sprintf("logout Tailscale: %v", err))
	}

	return c.Disable(), nil
}

func (c *Controller) Close() {
	c.mu.Lock()
	prev := c.active
	c.active = nil
	c.mu.Unlock()

	if prev != nil {
		prev.stop()
	}
}

func (c *Controller) startNode(cfg Config, authKey string) error {
	dir := filepath.Join(c.stateDir, "tailscale")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create tailscale state dir: %w", err)
	}

	node := &tsnet.Server{
		Dir:           dir,
		Hostname:      cfg.Hostname,
		AdvertiseTags: slices.Clone(cfg.Tags),
		AuthKey:       authKey,
		ControlURL:    cfg.ControlURL,
		Logf:          func(string, ...any) {},
		UserLogf:      func(format string, args ...any) { c.log.Info(fmt.Sprintf(format, args...)) },
	}
	if err := node.Start(); err != nil {
		_ = node.Close()

		return fmt.Errorf("start tsnet: %w", err)
	}

	client, err := node.LocalClient()
	if err != nil {
		_ = node.Close()

		return fmt.Errorf("tsnet local client: %w", err)
	}

	nodeCtx, cancel := context.WithCancel(c.parentCtx)
	rn := &runningNode{
		node:   node,
		client: client,
		gate:   newGate(client, cfg.AllowTailnetMembers, c.handler),
		cancel: cancel,
		done:   make(chan struct{}),
	}

	c.mu.Lock()
	c.active = rn
	c.mu.Unlock()

	go c.watchNode(nodeCtx, rn)

	return nil
}

func (c *Controller) watchNode(ctx context.Context, rn *runningNode) {
	defer close(rn.done)
	defer func() { _ = rn.node.Close() }()

	watcher, err := rn.client.WatchIPNBus(ctx, ipn.NotifyInitialState)
	if err != nil {
		if ctx.Err() == nil {
			c.log.Error("watch tailscale bus", "err", err)
			c.mu.Lock()
			if c.active == rn {
				c.updateLocked(func(s *proto.TailscaleStatus) {
					s.State = string(stateStopped)
					s.HTTPS = string(httpsUnavailable)
					s.Error = err.Error()
				})
			}
			c.mu.Unlock()
		}

		return
	}
	defer func() { _ = watcher.Close() }()

	server := &http.Server{
		Handler:           rn.gate,
		ConnContext:       rn.gate.connContext,
		ReadHeaderTimeout: readHeaderTimeout,
		IdleTimeout:       idleTimeout,
	}

	var serveOnce sync.Once
	var serveWG sync.WaitGroup

	for {
		if _, err := watcher.Next(); err != nil {
			if ctx.Err() != nil {
				break
			}

			c.log.Error("tailscale bus next", "err", err)

			break
		}

		st, err := rn.client.StatusWithoutPeers(ctx)
		if err != nil {
			if ctx.Err() != nil {
				break
			}

			c.log.Error("tailscale status", "err", err)

			break
		}

		rn.gate.observe(st)
		c.observeStatus(rn, st)

		if st.BackendState == ipn.Running.String() {
			serveOnce.Do(func() {
				serveWG.Go(func() {
					c.serveHTTPS(ctx, rn, server)
				})
			})
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()

	_ = server.Shutdown(shutdownCtx)
	serveWG.Wait()
}

func (c *Controller) serveHTTPS(ctx context.Context, rn *runningNode, server *http.Server) {
	for wait := firstListenRetry; ; wait = min(wait*2, lastListenRetry) {
		listener, err := listenTLS(ctx, rn.node, rn.client)
		if err == nil {
			c.mu.Lock()
			if c.active == rn {
				c.updateLocked(func(s *proto.TailscaleStatus) {
					s.HTTPS = string(httpsAvailable)
					s.Error = ""
					if s.DNSName != "" {
						s.Address = "https://" + s.DNSName
					}
				})
			}
			c.mu.Unlock()
			c.log.Info("tailscale HTTPS listening", "address", c.Status().Address)
			err = server.Serve(listener)
		}

		if errors.Is(err, http.ErrServerClosed) || ctx.Err() != nil {
			return
		}

		c.log.Warn("tailscale HTTPS unavailable; retrying", "err", err, "retry_in", wait)
		c.mu.Lock()
		if c.active == rn {
			c.updateLocked(func(s *proto.TailscaleStatus) {
				s.HTTPS = string(httpsUnavailable)
				s.Address = ""
				s.Error = err.Error()
			})
		}
		c.mu.Unlock()

		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

func (c *Controller) observeStatus(rn *runningNode, st *ipnstate.Status) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.active != rn {
		return
	}

	c.updateLocked(func(s *proto.TailscaleStatus) {
		state := mapBackendState(st.BackendState)
		s.State = string(state)
		s.AuthURL = ""
		if state == stateNeedsLogin {
			s.AuthURL = st.AuthURL
		}

		s.DNSName = dnsName(st)
		s.LoginName = loginName(st)
		if s.HTTPS == string(httpsAvailable) && s.DNSName != "" {
			s.Address = "https://" + s.DNSName
		}

		if st.BackendState == ipn.Running.String() && st.Self != nil {
			s.Tags = []string{}
			if st.Self.Tags != nil {
				s.Tags = st.Self.Tags.AsSlice()
			}
		}
	})
}

func (c *Controller) statusCopyLocked() proto.TailscaleStatus {
	st := c.status
	st.Tags = slices.Clone(st.Tags)

	return st
}

func (c *Controller) updateLocked(fn func(*proto.TailscaleStatus)) {
	prev := c.statusCopyLocked()
	fn(&c.status)

	if c.status.Tags == nil {
		c.status.Tags = []string{}
	}

	if tailscaleStatusEqual(prev, c.status) {
		return
	}

	close(c.authCh)
	c.authCh = make(chan struct{})

	if c.onChange != nil {
		c.onChange(c.statusCopyLocked())
	}
}

func mapBackendState(state string) nodeState {
	switch state {
	case ipn.NeedsLogin.String():
		return stateNeedsLogin
	case ipn.NeedsMachineAuth.String():
		return stateNeedsMachineApproval
	case ipn.Running.String():
		return stateRunning
	case ipn.Stopped.String():
		return stateStopped
	default:
		return stateStarting
	}
}

func tailscaleStatusEqual(a, b proto.TailscaleStatus) bool {
	return a.Enabled == b.Enabled &&
		a.State == b.State &&
		a.Hostname == b.Hostname &&
		a.DNSName == b.DNSName &&
		a.Address == b.Address &&
		a.LoginName == b.LoginName &&
		a.AuthURL == b.AuthURL &&
		a.HTTPS == b.HTTPS &&
		a.AllowTailnetMembers == b.AllowTailnetMembers &&
		a.Error == b.Error &&
		slices.Equal(a.Tags, b.Tags)
}

func (rn *runningNode) stop() {
	rn.cancel()
	<-rn.done
}

func (c *Controller) configPath() string {
	return filepath.Join(c.stateDir, "tailscale.json")
}

func (c *Controller) loadConfig() (Config, error) {
	raw, err := os.ReadFile(c.configPath())
	if err != nil {
		return Config{}, err
	}

	var cfg Config

	if err := json.Unmarshal(raw, &cfg); err != nil {
		return Config{}, err
	}

	return cfg, nil
}

func (c *Controller) saveConfigLocked() error {
	raw, err := json.MarshalIndent(c.cfg, "", "  ")
	if err != nil {
		return err
	}

	return os.WriteFile(c.configPath(), raw, 0o600)
}

func listenTLS(ctx context.Context, node *tsnet.Server, client *local.Client) (net.Listener, error) {
	st, err := client.StatusWithoutPeers(ctx)
	if err != nil {
		return nil, err
	}

	if st.CurrentTailnet == nil || !st.CurrentTailnet.MagicDNSEnabled {
		return nil, errors.New("MagicDNS is off for this tailnet")
	}

	if len(st.CertDomains) == 0 {
		return nil, errors.New("HTTPS certificates are off for this tailnet")
	}

	fetchCtx, cancel := context.WithTimeout(ctx, certFetchTimeout)
	defer cancel()

	if _, _, err := client.CertPair(fetchCtx, st.CertDomains[0]); err != nil {
		return nil, fmt.Errorf("certificate for %s: %w", st.CertDomains[0], err)
	}

	return node.ListenTLS("tcp", ":443")
}

func dnsName(st *ipnstate.Status) string {
	if st.Self == nil {
		return ""
	}

	return strings.TrimSuffix(st.Self.DNSName, ".")
}

func loginName(st *ipnstate.Status) string {
	if st.BackendState != ipn.Running.String() || st.Self == nil || st.Self.IsTagged() {
		return ""
	}

	return st.User[st.Self.UserID].LoginName
}

func cloneTags(tags []string) []string {
	if tags == nil {
		return []string{}
	}

	return slices.Clone(tags)
}

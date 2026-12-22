// Package tsnode runs the server's tailnet node with Tailscale's tsnet.
//
// It compiles to 25 MB and links 260 packages, so it imports nothing of the
// server's that changes, and only cli imports it.
package tsnode

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync"

	"tailscale.com/client/local"
	"tailscale.com/envknob"
	"tailscale.com/ipn"
	"tailscale.com/tsnet"

	"github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet"
)

type node struct {
	server  *tsnet.Server
	client  *local.Client
	notices *local.IPNBusWatcher
}

var disableLogsOnce sync.Once

// Join starts a node that keeps its identity in config.Dir.
func Join(ctx context.Context, config tailnet.Config) (tailnet.Node, error) {
	disableLogsOnce.Do(envknob.SetNoLogsNoSupport)
	server := &tsnet.Server{
		Dir:        config.Dir,
		Hostname:   config.Hostname,
		ControlURL: config.ControlURL,
		Logf:       func(string, ...any) {},
		UserLogf:   func(format string, args ...any) { config.Log.Info(fmt.Sprintf(format, args...)) },
	}
	n, err := start(ctx, server)
	if err != nil {
		_ = server.Close()
		return nil, err
	}
	return n, nil
}

func start(ctx context.Context, server *tsnet.Server) (*node, error) {
	if err := server.Start(); err != nil {
		return nil, err
	}
	client, err := server.LocalClient()
	if err != nil {
		return nil, err
	}
	notices, err := client.WatchIPNBus(ctx, ipn.NotifyInitialState)
	if err != nil {
		return nil, err
	}
	return &node{server: server, client: client, notices: notices}, nil
}

func (n *node) Next(ctx context.Context) (tailnet.Status, error) {
	for {
		if _, err := n.notices.Next(); err != nil {
			return tailnet.Status{}, err
		}
		now, err := n.client.StatusWithoutPeers(ctx)
		if err != nil {
			return tailnet.Status{}, err
		}

		switch now.BackendState {
		case ipn.NeedsLogin.String():
			return tailnet.Status{State: tailnet.NeedsLogin, AuthURL: now.AuthURL}, nil
		case ipn.Running.String():
			if now.Self == nil {
				continue
			}
			return tailnet.Status{
				State:        tailnet.Running,
				DNSName:      strings.TrimSuffix(now.Self.DNSName, "."),
				LoginName:    now.User[now.Self.UserID].LoginName,
				MagicDNS:     now.CurrentTailnet != nil && now.CurrentTailnet.MagicDNSEnabled,
				Certificates: len(now.CertDomains) > 0,
			}, nil
		}
		return tailnet.Status{State: tailnet.Starting}, nil
	}
}

func (n *node) Rename(ctx context.Context, hostname string) error {
	_, err := n.client.EditPrefs(ctx, &ipn.MaskedPrefs{Hostname: hostname, HostnameSet: true})
	return err
}

func (n *node) WhoIs(ctx context.Context, address string) (*tailnet.Device, error) {
	who, err := n.client.WhoIs(ctx, address)
	if err != nil {
		return nil, err
	}
	device := &tailnet.Device{
		Key:  who.Node.Key.String(),
		Name: cmp.Or(who.Node.ComputedName, strings.TrimSuffix(who.Node.Name, ".")),
	}
	if !who.Node.IsTagged() {
		device.Login = who.UserProfile.LoginName
	}
	return device, nil
}

func (n *node) Certify(ctx context.Context, domain string) error {
	_, _, err := n.client.CertPair(ctx, domain)
	return err
}

func (n *node) ListenHTTPS(ctx context.Context) (net.Listener, string, error) {
	domains := n.server.CertDomains()
	if len(domains) == 0 {
		return nil, "", errors.New("tailnet provides no certificate domain")
	}
	if err := n.Certify(ctx, domains[0]); err != nil {
		return nil, "", err
	}
	listener, err := n.server.ListenTLS("tcp", ":443")
	return listener, domains[0], err
}

func (n *node) Close() error {
	return errors.Join(n.notices.Close(), n.server.Close())
}

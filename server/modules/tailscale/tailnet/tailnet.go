// Package tailnet says what the server asks of its node on a tailnet.
package tailnet

import (
	"context"
	"log/slog"
	"net"
)

// Join starts a node. Its Next fails once ctx ends.
type Join func(ctx context.Context, config Config) (Node, error)

// Config configures a node. ControlURL is Tailscale's own when empty.
type Config struct {
	Dir        string
	Hostname   string
	ControlURL string
	Log        *slog.Logger
}

// Node is a running node.
type Node interface {
	// Next waits for the node to change, and returns what it is then.
	Next(ctx context.Context) (Status, error)
	Rename(ctx context.Context, hostname string) error
	WhoIs(ctx context.Context, address string) (*Device, error)
	// Certify gets a certificate for domain.
	Certify(ctx context.Context, domain string) error
	// ListenHTTPS listens on port 443 and returns the domain it is for.
	ListenHTTPS(ctx context.Context) (net.Listener, string, error)
	Close() error
}

// State says how far a node is onto the tailnet.
type State int

// The states of a node.
const (
	Starting State = iota
	NeedsLogin
	Running
)

// Status is a node as the tailnet sees it.
type Status struct {
	State        State
	AuthURL      string
	DNSName      string
	LoginName    string
	MagicDNS     bool
	Certificates bool
}

// Device is a device on the tailnet. Login is empty for a tagged one.
type Device struct {
	Key   string
	Name  string
	Login string
}

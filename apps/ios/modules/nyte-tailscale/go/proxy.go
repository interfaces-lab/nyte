package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net"
	"sync"
	"time"

	"tailscale.com/net/socks5"
	"tailscale.com/types/logger"
)

// proxyUser is the SOCKS5 username; the password is the secret.
const proxyUser = "nyte"

// probeWithin is how long a loopback connect may take before the listener
// counts as gone.
const probeWithin = 250 * time.Millisecond

// endpoint is where the app's URLSession reaches the tailnet: a SOCKS5
// proxy on loopback, behind a password only this process knows.
type endpoint struct {
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// proxy is the loopback SOCKS5 server the app's sockets dial through.
//
// Any process on the phone can connect to a loopback port, so every
// connection must present the password. iOS takes listening sockets away
// from a suspended app, so each request for the endpoint first checks that
// the listener still answers, and opens a new one when it doesn't.
type proxy struct {
	dial func(ctx context.Context, network, address string) (net.Conn, error)
	logf logger.Logf

	mu       sync.Mutex
	listener net.Listener
	password string
}

func (p *proxy) endpoint() (endpoint, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	if p.password == "" {
		var secret [32]byte
		if _, err := rand.Read(secret[:]); err != nil {
			return endpoint{}, err
		}

		p.password = hex.EncodeToString(secret[:])
	}

	if p.listener == nil || !answers(p.listener.Addr()) {
		if err := p.listen(); err != nil {
			return endpoint{}, err
		}
	}

	addr, ok := p.listener.Addr().(*net.TCPAddr)
	if !ok {
		return endpoint{}, net.UnknownNetworkError(p.listener.Addr().Network())
	}

	return endpoint{Host: addr.IP.String(), Port: addr.Port, Username: proxyUser, Password: p.password}, nil
}

// listen replaces the listener. The caller holds mu.
func (p *proxy) listen() error {
	if p.listener != nil {
		_ = p.listener.Close()
		p.listener = nil
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}

	p.listener = listener
	server := &socks5.Server{Logf: p.logf, Dialer: p.dial, Username: proxyUser, Password: p.password}

	go func() {
		p.logf("the tailnet proxy stopped: %v", server.Serve(listener))
	}()

	return nil
}

func answers(addr net.Addr) bool {
	conn, err := net.DialTimeout("tcp", addr.String(), probeWithin)
	if err != nil {
		return false
	}

	_ = conn.Close()

	return true
}

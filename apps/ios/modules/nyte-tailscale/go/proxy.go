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
// from a suspended app, so wake marks the listener suspect and only then
// does endpoint probe it before reusing it; steady-state calls return the
// live endpoint without opening a throwaway probe connection.
type proxy struct {
	dial func(ctx context.Context, network, address string) (net.Conn, error)
	logf logger.Logf

	mu       sync.Mutex
	listener net.Listener
	ep       endpoint
	suspect  bool
}

func (p *proxy) endpoint() (endpoint, error) {
	p.mu.Lock()

	if p.ep.Password == "" {
		var secret [32]byte
		if _, err := rand.Read(secret[:]); err != nil {
			p.mu.Unlock()
			return endpoint{}, err
		}

		p.ep.Username = proxyUser
		p.ep.Password = hex.EncodeToString(secret[:])
	}

	listener := p.listener
	ep := p.ep
	suspect := p.suspect

	if listener != nil && !suspect {
		p.mu.Unlock()
		return ep, nil
	}

	p.mu.Unlock()

	if listener != nil && suspect && answers(listener.Addr()) {
		p.mu.Lock()
		if p.listener == listener {
			p.suspect = false
			p.mu.Unlock()
			return ep, nil
		}
		p.mu.Unlock()
	}

	p.mu.Lock()
	defer p.mu.Unlock()

	if p.listener == nil || p.listener == listener {
		if err := p.listen(); err != nil {
			return endpoint{}, err
		}
	}

	return p.ep, nil
}

// markSuspect tells endpoint to verify the listener on the next dial, after
// iOS may have reclaimed listening sockets while the app was suspended.
func (p *proxy) markSuspect() {
	p.mu.Lock()
	p.suspect = true
	p.mu.Unlock()
}

// listen replaces the listener. The caller holds mu.
func (p *proxy) listen() error {
	if p.listener != nil {
		_ = p.listener.Close()
		p.listener = nil
	}

	raw, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}

	addr, ok := raw.Addr().(*net.TCPAddr)
	if !ok {
		_ = raw.Close()
		return net.UnknownNetworkError(raw.Addr().Network())
	}

	listener := &tunedListener{Listener: raw}
	p.listener = listener
	p.ep.Host = addr.IP.String()
	p.ep.Port = addr.Port
	p.suspect = false
	server := &socks5.Server{Logf: p.logf, Dialer: p.dial, Username: proxyUser, Password: p.ep.Password}

	go func() {
		err := server.Serve(listener)
		p.logf("the tailnet proxy stopped: %v", err)
		p.mu.Lock()
		if p.listener == listener {
			p.listener = nil
		}
		p.mu.Unlock()
	}()

	return nil
}

type tunedListener struct {
	net.Listener
}

func (l *tunedListener) Accept() (net.Conn, error) {
	conn, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}

	if tcp, ok := conn.(*net.TCPConn); ok {
		_ = tcp.SetNoDelay(true)
		_ = tcp.SetReadBuffer(256 << 10)
		_ = tcp.SetWriteBuffer(256 << 10)
	}

	return conn, nil
}

func answers(addr net.Addr) bool {
	conn, err := net.DialTimeout("tcp", addr.String(), 250*time.Millisecond)
	if err != nil {
		return false
	}

	_ = conn.Close()

	return true
}

package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"net"
	"sync"
	"time"

	"tailscale.com/net/socks5"
	"tailscale.com/types/logger"
)

const proxyUser = "nyte"

const probeWithin = 500 * time.Millisecond

var (
	greeting = []byte{5, 1, 2}
	chosen   = [2]byte{5, 2}
)

type endpoint struct {
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// iOS takes listening sockets away from a suspended app.
type proxy struct {
	dial  func(ctx context.Context, network, address string) (net.Conn, error)
	ready func() error
	logf  logger.Logf

	mu        sync.Mutex
	listener  net.Listener
	ep        endpoint
	suspected uint64
	checked   uint64
}

func (p *proxy) endpoint() (endpoint, error) {
	if p.ready != nil {
		if err := p.ready(); err != nil {
			return endpoint{}, err
		}
	}

	return p.live()
}

func (p *proxy) refresh() error {
	_, err := p.live()

	return err
}

func (p *proxy) markSuspect() {
	p.mu.Lock()
	p.suspected++
	p.mu.Unlock()
}

func (p *proxy) live() (endpoint, error) {
	p.mu.Lock()

	if err := p.secret(); err != nil {
		p.mu.Unlock()
		return endpoint{}, err
	}

	listener, ep, mark := p.listener, p.ep, p.suspected

	if listener != nil && p.checked == mark {
		p.mu.Unlock()
		return ep, nil
	}

	p.mu.Unlock()

	if listener != nil && answers(listener.Addr()) {
		p.mu.Lock()
		if p.listener == listener {
			p.checked = max(p.checked, mark)
			ep = p.ep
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

func (p *proxy) secret() error {
	if p.ep.Password != "" {
		return nil
	}

	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		return err
	}

	p.ep.Username = proxyUser
	p.ep.Password = hex.EncodeToString(secret[:])

	return nil
}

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
	p.checked = p.suspected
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
	deadline := time.Now().Add(probeWithin)

	conn, err := (&net.Dialer{Deadline: deadline}).Dial("tcp", addr.String())
	if err != nil {
		return false
	}

	defer conn.Close()

	if err := conn.SetDeadline(deadline); err != nil {
		return false
	}

	if _, err := conn.Write(greeting); err != nil {
		return false
	}

	var reply [2]byte
	if _, err := io.ReadFull(conn, reply[:]); err != nil {
		return false
	}

	return reply == chosen
}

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

// proxyUser is the SOCKS5 username; the password is the secret.
const proxyUser = "nyte"

// probeWithin bounds the whole greeting that checks a suspect listener.
const probeWithin = 500 * time.Millisecond

// greeting is a SOCKS5 client offering only username and password, and
// chosen is the server's answer that it takes them.
var (
	greeting = []byte{5, 1, 2}
	chosen   = [2]byte{5, 2}
)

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
// from a suspended app, so wake marks the listener suspect, and the next
// endpoint or refresh greets it before reusing it. Steady-state calls return
// the live endpoint without opening a probe connection.
type proxy struct {
	dial func(ctx context.Context, network, address string) (net.Conn, error)
	// ready, when set, says why the proxy can't carry a dial now. endpoint
	// refuses then, so a socket fails before it opens instead of reaching a
	// proxy that would refuse it.
	ready func() error
	logf  logger.Logf

	mu       sync.Mutex
	listener net.Listener
	ep       endpoint
	// suspected counts markSuspect calls, and checked is the count the
	// listener was last vouched for at, by a probe or by being new. The
	// listener is suspect while they differ, so a markSuspect that lands
	// while a probe runs isn't lost when the probe passes.
	suspected uint64
	checked   uint64
}

// endpoint is the proxy to dial through, or why there's none to use now.
func (p *proxy) endpoint() (endpoint, error) {
	if p.ready != nil {
		if err := p.ready(); err != nil {
			return endpoint{}, err
		}
	}

	return p.live()
}

// refresh checks a suspect listener now, replacing it when it doesn't
// answer, whether or not the node can carry a dial yet.
func (p *proxy) refresh() error {
	_, err := p.live()

	return err
}

// markSuspect has the next endpoint or refresh greet the listener first,
// since iOS may have taken it while the app was suspended.
func (p *proxy) markSuspect() {
	p.mu.Lock()
	p.suspected++
	p.mu.Unlock()
}

// live returns the listener's endpoint, greeting a suspect listener first
// and replacing it when it doesn't answer, or listening when there's none.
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

// secret makes the password once per process. The caller holds mu.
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

// answers reports whether a SOCKS5 server that takes a username and password
// answers at addr. A port that accepts but doesn't speak SOCKS5 fails, as a
// socket iOS left half-alive after a suspension can.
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

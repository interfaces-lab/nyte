package main

import (
	"context"
	"net"
	"sync"
	"time"
)

type shape struct {
	roundTrip time.Duration
	kbps      int
}

// link is a port whose connections reach their target as slowly as the shape says, until they are cut.
type link struct {
	net.Listener

	mu    sync.Mutex
	pipes []*pipe
}

type pipe struct {
	near net.Conn
	// dead is closed once nothing gets through anymore.
	dead chan struct{}
}

func listenLink(ctx context.Context, target string, by shape) (*link, error) {
	host, err := localAddress()
	if err != nil {
		return nil, err
	}
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", net.JoinHostPort(host, "0"))
	if err != nil {
		return nil, err
	}
	l := &link{Listener: listener}
	go func() {
		for {
			near, err := listener.Accept()
			if err != nil {
				return
			}
			p := &pipe{near: near, dead: make(chan struct{})}
			l.mu.Lock()
			l.pipes = append(l.pipes, p)
			l.mu.Unlock()
			go func() {
				// A connection's handshake takes a round trip of its own.
				time.Sleep(by.roundTrip)
				far, err := (&net.Dialer{}).DialContext(ctx, "tcp", target)
				if err != nil {
					_ = near.Close()
					return
				}
				go carry(far, near, by, p.dead)
				carry(near, far, by, p.dead)
			}()
		}
	}()
	return l, nil
}

// Tailscale takes a relay connection over loopback for one from a network that is gone.
func localAddress() (string, error) {
	addresses, err := net.InterfaceAddrs()
	if err != nil {
		return "", err
	}
	for _, address := range addresses {
		if ip, ok := address.(*net.IPNet); ok && ip.IP.IsPrivate() && ip.IP.To4() != nil {
			return ip.IP.String(), nil
		}
	}
	return "127.0.0.1", nil
}

func (l *link) count() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.pipes)
}

// cut ends every connection opened after the first ones, for good. Without a reset neither side is told.
func (l *link) cut(first int, reset bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, p := range l.pipes[first:] {
		close(p.dead)
		if tcp, ok := p.near.(*net.TCPConn); ok && reset {
			_ = tcp.SetLinger(0)
			_ = tcp.Close()
		}
	}
}

type packet struct {
	bytes []byte
	due   time.Time
}

func carry(to, from net.Conn, by shape, dead <-chan struct{}) {
	packets := make(chan packet, 1024)
	go func() {
		defer close(packets)
		var sent time.Time
		for {
			buffer := make([]byte, 16<<10)
			n, err := from.Read(buffer)
			if n > 0 {
				if now := time.Now(); sent.Before(now) {
					sent = now
				}
				if by.kbps > 0 {
					sent = sent.Add(time.Duration(n) * 8 * time.Millisecond / time.Duration(by.kbps))
				}
				packets <- packet{buffer[:n], sent.Add(by.roundTrip / 2)}
			}
			if err != nil {
				return
			}
		}
	}()
	for p := range packets {
		time.Sleep(time.Until(p.due))
		select {
		case <-dead:
			continue
		default:
		}
		if _, err := to.Write(p.bytes); err != nil {
			_ = from.Close()
		}
	}
	select {
	case <-dead:
	default:
		_ = to.Close()
	}
}

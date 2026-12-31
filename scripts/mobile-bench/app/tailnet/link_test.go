package main

import (
	"io"
	"net"
	"testing"
	"time"
)

func TestALinkDelaysAReplyByItsRoundTrip(t *testing.T) {
	t.Parallel()

	echo, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer echo.Close()
	go func() {
		conn, err := echo.Accept()
		if err != nil {
			return
		}
		_, _ = io.Copy(conn, conn)
		_ = conn.Close()
	}()

	by := shape{roundTrip: 100 * time.Millisecond, kbps: 800}
	link, err := listenLink(t.Context(), echo.Addr().String(), by)
	if err != nil {
		t.Fatal(err)
	}
	defer link.Close()
	conn, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", link.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	sent := make([]byte, 2000)
	began := time.Now()
	if _, err := conn.Write(sent); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(conn, sent); err != nil {
		t.Fatal(err)
	}
	// The handshake and the echo are a round trip each, and 2000 bytes at 800 kbit/s take 20 ms each way.
	if took := time.Since(began); took < 235*time.Millisecond {
		t.Errorf("a reply took %v, want at least 235ms", took)
	}
}

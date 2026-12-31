// Command tailnet runs a private tailnet on this machine: a coordination server, a relay and one node that
// passes connections on to a server's socket. It needs no account or key and reaches nothing outside.
package main

import (
	"context"
	"encoding/json/v2"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	var o options
	flag.StringVar(&o.dir, "dir", "", "a fresh directory for the node")
	flag.StringVar(&o.socket, "socket", "", "the server socket that connections are passed on to")
	flag.DurationVar(&o.shape.roundTrip, "round-trip", 0, "the time a packet takes to the relay's other side and back")
	flag.IntVar(&o.shape.kbps, "kbps", 0, "how fast the link carries data each way, 0 for no limit")
	flag.Parse()

	if err := run(o); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

type options struct {
	dir    string
	socket string
	shape  shape
}

type ready struct {
	Control string `json:"control"`
	Address string `json:"address"`
}

func run(o options) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	t, err := startTailnet(ctx, o.dir, o.shape)
	if err != nil {
		return err
	}
	defer t.close()
	go passOn(ctx, t.mac, o.socket)

	raw, err := json.Marshal(ready{Control: t.control, Address: "http://" + t.address})
	if err != nil {
		return err
	}
	if _, err := fmt.Printf("%s\n", raw); err != nil {
		return err
	}
	<-ctx.Done()
	return nil
}

func passOn(ctx context.Context, listener net.Listener, socket string) {
	for {
		phone, err := listener.Accept()
		if err != nil {
			return
		}
		go func() {
			server, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
			if err != nil {
				_ = phone.Close()
				return
			}
			join(phone, server)
		}()
	}
}

func join(a, b net.Conn) {
	copyThenClose := func(to, from net.Conn) {
		_, _ = io.Copy(to, from)
		_ = to.Close()
		_ = from.Close()
	}
	go copyThenClose(a, b)
	copyThenClose(b, a)
}

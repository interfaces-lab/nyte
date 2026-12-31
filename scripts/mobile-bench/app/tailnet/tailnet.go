package main

import (
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"time"

	"tailscale.com/derp/derpserver"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tailcfg/nodecap"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

// tailnet is a coordination server, a relay and one node, the Mac, all in this process.
type tailnet struct {
	control string
	address string
	mac     net.Listener
	// relay carries what both nodes send to the relay, and nothing else leads from one to the other.
	relay  *link
	closes []func()
}

func (t *tailnet) close() {
	for i := len(t.closes) - 1; i >= 0; i-- {
		t.closes[i]()
	}
}

func startTailnet(ctx context.Context, dir string, by shape) (_ *tailnet, err error) {
	t := &tailnet{}
	defer func() {
		if err != nil {
			t.close()
		}
	}()
	netns.SetEnabled(false)

	derp := derpserver.New(key.NewNode(), logger.Discard)
	t.closes = append(t.closes, func() { _ = derp.Close() })
	relay := httptest.NewUnstartedServer(derpserver.Handler(derp))
	relay.Config.ErrorLog = log.New(io.Discard, "", 0)
	relay.Config.TLSNextProto = map[string]func(*http.Server, *tls.Conn, http.Handler){}
	relay.StartTLS()
	t.closes = append(t.closes, relay.Close)

	near := shape{roundTrip: by.roundTrip / 2, kbps: by.kbps}
	t.relay, err = listenLink(ctx, relay.Listener.Addr().String(), near)
	if err != nil {
		return nil, err
	}
	t.closes = append(t.closes, func() { _ = t.relay.Close() })

	control := &testcontrol.Server{
		Logf:             logger.Discard,
		DERPMap:          relayMap(t.relay.Addr()),
		DNSConfig:        &tailcfg.DNSConfig{Proxied: true},
		MagicDNSDomain:   "bench.ts.net",
		AllNodesSameUser: true,
		AllOnline:        true,
		DefaultNodeCapabilities: &tailcfg.NodeCapMap{
			nodecap.OnlyTCP443: {},
		},
	}
	control.HTTPTestServer = httptest.NewUnstartedServer(control)
	control.HTTPTestServer.Start()
	t.closes = append(t.closes, control.HTTPTestServer.Close)

	controlLink, err := listenLink(ctx, control.HTTPTestServer.Listener.Addr().String(), by)
	if err != nil {
		return nil, err
	}
	t.closes = append(t.closes, func() { _ = controlLink.Close() })

	node := &tsnet.Server{
		Dir:        filepath.Join(dir, "node"),
		Hostname:   "bench-mac",
		ControlURL: control.HTTPTestServer.URL,
		Logf:       logger.Discard,
		UserLogf:   logger.Discard,
	}
	t.closes = append(t.closes, func() { _ = node.Close() })
	joining, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	status, err := node.Up(joining)
	if err != nil {
		return nil, fmt.Errorf("the bench node didn't join: %w", err)
	}

	t.mac, err = node.Listen("tcp", ":80")
	if err != nil {
		return nil, err
	}
	t.control = "http://" + controlLink.Addr().String()
	t.address = status.TailscaleIPs[0].String()

	return t, nil
}

func relayMap(at net.Addr) *tailcfg.DERPMap {
	host, port, _ := net.SplitHostPort(at.String())
	number, _ := net.LookupPort("tcp", port)

	return &tailcfg.DERPMap{Regions: map[tailcfg.DERPRegionID]*tailcfg.DERPRegion{
		1: {RegionID: 1, RegionCode: "bench", Nodes: []*tailcfg.DERPNode{{
			Name: "1a", RegionID: 1, HostName: host, IPv4: host, IPv6: "none",
			STUNPort: -1, DERPPort: number, InsecureForTests: true,
		}}},
	}}
}

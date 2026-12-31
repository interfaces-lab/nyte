package main

import (
	"crypto/tls"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/derp/derpserver"
	"tailscale.com/ipn/store/mem"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tailcfg/nodecap"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

func TestAWakeAfterALongAbsenceDoesNotWaitForAHandshakeSentBefore(t *testing.T) {
	control, mac := privateTailnet(t)
	var handshakes atomic.Int32
	phone := newNode()
	if err := phone.start(options{
		Dir:        t.TempDir(),
		State:      &savedState{},
		Hostname:   "phone",
		ControlURL: control,
		Logf: func(format string, args ...any) {
			if strings.Contains(format, "Sending handshake initiation") {
				handshakes.Add(1)
			}
		},
	}); err != nil {
		t.Fatal(err)
	}
	defer phone.halt()
	if err := phone.await(30*time.Second, func(now Status) bool { return now.State == stateRunning }); err != nil {
		t.Fatal(err)
	}
	reach(t, phone, mac)
	before := handshakes.Load()
	generation, _ := phone.watch(0, 0)
	seen := make(chan []string, 1)
	go func() {
		var states []string
		for {
			var now Status
			generation, now = phone.watch(generation, 30*time.Second)
			states = append(states, now.State)
			if now.State == stateRunning {
				seen <- states
				return
			}
		}
	}()

	if err := phone.wake(t.Context(), sessionOverAfter); err != nil {
		t.Fatal(err)
	}
	if err := phone.ready(); err != nil {
		t.Fatalf("the node after the wake: %v", err)
	}
	reach(t, phone, mac)

	if handshakes.Load() == before {
		t.Error("the node kept the session it had before the wake")
	}
	if states := <-seen; slices.Contains(states, stateNeedsLogin) || slices.Contains(states, stateError) {
		t.Errorf("the wake went through %v, which the app shows at once", states)
	}
}

func TestAWakeDropsTheRelayBeforeItRebinds(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		away time.Duration
		want []string
	}{
		{0, []string{"rebind", "restun"}},
		{relaysStaleAfter, []string{"break-derp-conns", "rebind", "restun"}},
	} {
		if got := repairs(c.away); !slices.Equal(got, c.want) {
			t.Errorf("after %v away: %v, want %v", c.away, got, c.want)
		}
	}
}

type savedState struct{ mem.Store }

func reach(t *testing.T, phone *node, address string) {
	t.Helper()

	conn, err := phone.dial(t.Context(), "tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := io.WriteString(conn, "hi"); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(conn, make([]byte, 2)); err != nil {
		t.Fatal(err)
	}
}

// privateTailnet runs a coordination server, a relay and one node that echoes, all on this machine.
func privateTailnet(t *testing.T) (controlURL, address string) {
	t.Helper()
	netns.SetEnabled(false)
	t.Cleanup(func() { netns.SetEnabled(true) })

	derp := derpserver.New(key.NewNode(), logger.Discard)
	t.Cleanup(func() { _ = derp.Close() })
	relay := httptest.NewUnstartedServer(derpserver.Handler(derp))
	relay.Config.ErrorLog = log.New(io.Discard, "", 0)
	relay.Config.TLSNextProto = map[string]func(*http.Server, *tls.Conn, http.Handler){}
	relay.StartTLS()
	t.Cleanup(relay.Close)

	port := relay.Listener.Addr().(*net.TCPAddr).Port
	control := &testcontrol.Server{
		Logf: logger.Discard,
		DERPMap: &tailcfg.DERPMap{Regions: map[tailcfg.DERPRegionID]*tailcfg.DERPRegion{
			1: {RegionID: 1, RegionCode: "test", Nodes: []*tailcfg.DERPNode{{
				Name: "1a", RegionID: 1, HostName: "127.0.0.1", IPv4: "127.0.0.1", IPv6: "none",
				STUNPort: -1, DERPPort: port, InsecureForTests: true,
			}}},
		}},
		AllNodesSameUser:        true,
		AllOnline:               true,
		DefaultNodeCapabilities: &tailcfg.NodeCapMap{nodecap.OnlyTCP443: {}},
	}
	control.HTTPTestServer = httptest.NewUnstartedServer(control)
	control.HTTPTestServer.Start()
	t.Cleanup(control.HTTPTestServer.Close)

	mac := &tsnet.Server{
		Dir:        t.TempDir(),
		Hostname:   "mac",
		ControlURL: control.HTTPTestServer.URL,
		Logf:       logger.Discard,
		UserLogf:   logger.Discard,
	}
	t.Cleanup(func() { _ = mac.Close() })
	status, err := mac.Up(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	listener, err := mac.Listen("tcp", ":80")
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				_, _ = io.Copy(conn, conn)
				_ = conn.Close()
			}()
		}
	}()

	return control.HTTPTestServer.URL, net.JoinHostPort(status.TailscaleIPs[0].String(), "80")
}

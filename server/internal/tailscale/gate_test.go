package tailscale

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/coder/websocket"
	"tailscale.com/client/tailscale/apitype"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"

	"github.com/interfaces-lab/nyte/server/proto"
)

type fakeWhoIs struct {
	who *apitype.WhoIsResponse
	err error
}

func (f fakeWhoIs) WhoIs(context.Context, string) (*apitype.WhoIsResponse, error) {
	return f.who, f.err
}

type fakeConn struct{ net.Conn }

func (fakeConn) RemoteAddr() net.Addr { return &net.TCPAddr{IP: net.IPv4(100, 64, 0, 2), Port: 4321} }

func TestGateAdmission(t *testing.T) {
	ownerStatus := &ipnstate.Status{
		Self: &ipnstate.PeerStatus{UserID: 42},
	}
	ownerCaller := &apitype.WhoIsResponse{
		Node:        &tailcfg.Node{User: 42, StableID: "n_owner"},
		UserProfile: &tailcfg.UserProfile{ID: 42, LoginName: "alice@example.com"},
	}
	otherCaller := &apitype.WhoIsResponse{
		Node:        &tailcfg.Node{User: 99, StableID: "n_other"},
		UserProfile: &tailcfg.UserProfile{ID: 99, LoginName: "bob@example.com"},
	}
	taggedCaller := &apitype.WhoIsResponse{
		Node:        &tailcfg.Node{User: 42, StableID: "n_tag", Tags: []string{"tag:ci"}},
		UserProfile: &tailcfg.UserProfile{ID: 42, LoginName: "tagged-devices"},
	}

	cases := []struct {
		name         string
		allowMembers bool
		observe      *ipnstate.Status
		who          *apitype.WhoIsResponse
		whoErr       error
		wantStatus   int
		wantOwner    bool
		wantLogin    string
		wantRefusal  websocket.CloseError
	}{
		{name: "whois error fails closed", observe: ownerStatus, whoErr: errors.New("boom"), wantStatus: http.StatusForbidden, wantRefusal: refuseUnknownCaller},
		{name: "missing whois fails closed", observe: ownerStatus, wantStatus: http.StatusForbidden, wantRefusal: refuseUnknownCaller},
		{name: "owner not yet observed fails closed in owner-only mode", who: ownerCaller, wantStatus: http.StatusForbidden, wantRefusal: refuseOwnerOnly},
		{name: "owner admitted in owner-only mode", observe: ownerStatus, who: ownerCaller, wantStatus: http.StatusOK, wantOwner: true, wantLogin: "alice@example.com"},
		{name: "non-owner denied in owner-only mode", observe: ownerStatus, who: otherCaller, wantStatus: http.StatusForbidden, wantRefusal: refuseOwnerOnly},
		{name: "tagged peer denied in owner-only mode", observe: ownerStatus, who: taggedCaller, wantStatus: http.StatusForbidden, wantRefusal: refuseOwnerOnly},
		{name: "non-owner admitted when allowMembers is true", allowMembers: true, observe: ownerStatus, who: otherCaller, wantStatus: http.StatusOK, wantOwner: false, wantLogin: "bob@example.com"},
		{name: "tagged peer admitted when allowMembers is true", allowMembers: true, observe: ownerStatus, who: taggedCaller, wantStatus: http.StatusOK, wantOwner: false, wantLogin: "tagged-devices"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var gotPrincipal proto.Principal
			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				gotPrincipal = proto.PrincipalFromContext(r.Context())
				w.WriteHeader(http.StatusOK)
			})
			g := newGate(fakeWhoIs{who: tc.who, err: tc.whoErr}, tc.allowMembers, next)
			if tc.observe != nil {
				g.observe(tc.observe)
			}

			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/control", nil)
			req = req.WithContext(g.connContext(req.Context(), fakeConn{}))
			rec := httptest.NewRecorder()
			g.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body: %s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if tc.wantStatus == http.StatusOK {
				if gotPrincipal.Transport != "tailscale" || gotPrincipal.Owner != tc.wantOwner || gotPrincipal.LoginName != tc.wantLogin {
					t.Fatalf("principal = %+v, want transport=tailscale owner=%v login=%q", gotPrincipal, tc.wantOwner, tc.wantLogin)
				}
				return
			}
			var body proto.Error
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Code != proto.ErrDenied || body.Message != tc.wantRefusal.Reason {
				t.Fatalf("body = %s, want denied %q", rec.Body.String(), tc.wantRefusal.Reason)
			}
			assertUpgradeRefused(t, g, tc.wantRefusal)
		})
	}
}

func assertUpgradeRefused(t *testing.T, g *Gate, want websocket.CloseError) {
	t.Helper()
	server := httptest.NewUnstartedServer(g)
	server.Config.ConnContext = g.connContext
	server.Start()
	defer server.Close()

	url := "ws" + strings.TrimPrefix(server.URL, "http") + proto.ControlPath
	ws, resp, err := websocket.Dial(t.Context(), url, &websocket.DialOptions{Subprotocols: []string{proto.ControlSubprotocol}})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		t.Fatalf("dial refused gate: %v", err)
	}
	defer func() { _ = ws.CloseNow() }()
	if ws.Subprotocol() != proto.ControlSubprotocol {
		t.Fatalf("subprotocol = %q, want %q", ws.Subprotocol(), proto.ControlSubprotocol)
	}
	_, _, err = ws.Read(t.Context())
	var closed websocket.CloseError
	if !errors.As(err, &closed) || closed != want {
		t.Fatalf("read = %v, want %v", err, want)
	}
}

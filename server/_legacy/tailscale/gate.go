package tailscale

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/coder/websocket"
	"tailscale.com/client/local"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"

	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	ownerTagged int64 = -1

	reasonUnknownCaller = "The host can't tell which tailnet device is calling, so it refused the connection."
	reasonOwnerOnly     = "This device isn't allowed by the host's tailnet policy: only its owner's Tailscale account may connect."
)

type connIdentity struct {
	principal  proto.Principal
	nodeUser   tailcfg.UserID
	nodeTagged bool
}

type callerKey struct{}

type gate struct {
	client       *local.Client
	next         http.Handler
	owner        atomic.Int64
	allowMembers atomic.Bool
}

func newGate(client *local.Client, allowMembers bool, next http.Handler) *gate {
	g := &gate{client: client, next: next}
	g.allowMembers.Store(allowMembers)

	return g
}

func (g *gate) setAllowMembers(allow bool) {
	g.allowMembers.Store(allow)
}

func (g *gate) observe(st *ipnstate.Status) {
	if st.Self == nil {
		return
	}

	if st.Self.IsTagged() {
		g.owner.Store(ownerTagged)

		return
	}

	g.owner.Store(int64(st.Self.UserID))
}

func (g *gate) connContext(ctx context.Context, conn net.Conn) context.Context {
	who, err := g.client.WhoIs(ctx, conn.RemoteAddr().String())
	if err != nil || who == nil || who.Node == nil || who.UserProfile == nil {
		return ctx
	}

	nodeTagged := who.Node.IsTagged()
	owns := g.owns(who.Node.User, nodeTagged)
	principal := proto.Principal{
		Transport: "tailscale",
		Owner:     owns,
		UserID:    strconv.FormatInt(int64(who.UserProfile.ID), 10),
		LoginName: who.UserProfile.LoginName,
		Node:      string(who.Node.StableID),
		Tags:      who.Node.Tags,
	}
	id := &connIdentity{
		nodeUser:   who.Node.User,
		nodeTagged: nodeTagged,
		principal:  principal,
	}
	ctx = proto.WithPrincipal(ctx, principal)

	return context.WithValue(ctx, callerKey{}, id)
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	id, ok := r.Context().Value(callerKey{}).(*connIdentity)
	if !ok {
		refuse(w, r, reasonUnknownCaller)

		return
	}

	owns := g.owns(id.nodeUser, id.nodeTagged)
	if !g.allowMembers.Load() && !owns {
		refuse(w, r, reasonOwnerOnly)

		return
	}

	if owns == id.principal.Owner {
		g.next.ServeHTTP(w, r)

		return
	}

	p := id.principal
	p.Owner = owns
	g.next.ServeHTTP(w, r.WithContext(proto.WithPrincipal(r.Context(), p)))
}

func (g *gate) owns(nodeUser tailcfg.UserID, nodeTagged bool) bool {
	if nodeTagged {
		return false
	}

	owner := g.owner.Load()

	return owner > 0 && int64(nodeUser) == owner
}

func refuse(w http.ResponseWriter, r *http.Request, reason string) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_ = json.NewEncoder(w).Encode(proto.NewError(proto.ErrDenied, reason))

		return
	}

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols: slices.Concat([]string{proto.ControlSubprotocol}, proto.DataSubprotocols()),
	})
	if err != nil {
		return
	}

	_ = ws.Close(proto.CloseDenied, reason)
}

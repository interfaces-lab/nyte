package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/proto"
)

type testServer struct {
	t      *testing.T
	socket string
	cancel context.CancelFunc
	done   chan error
}

func startTestServer(t *testing.T, stateDir string) *testServer {
	t.Helper()
	socket := filepath.Join(stateDir, "s.sock")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- runServerContext(ctx, []string{"--state", stateDir, "--socket", socket}, io.Discard)
	}()

	ts := &testServer{t: t, socket: socket, cancel: cancel, done: done}
	t.Cleanup(ts.stop)

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case err := <-done:
			ts.cancel = nil
			t.Fatalf("server exited before listening: %v", err)
		default:
		}
		var d net.Dialer
		conn, err := d.DialContext(context.Background(), "unix", socket)
		if err == nil {
			_ = conn.Close()
			return ts
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("server did not listen on %s in time", socket)
	return nil
}

func (ts *testServer) stop() {
	if ts.cancel == nil {
		return
	}
	ts.cancel()
	ts.cancel = nil
	select {
	case err := <-ts.done:
		if err != nil {
			ts.t.Errorf("server shutdown error: %v", err)
		}
	case <-time.After(5 * time.Second):
		ts.t.Errorf("server did not stop in time")
	}
}

func (ts *testServer) dial(ctx context.Context, path, subprotocol string) *websocket.Conn {
	ts.t.Helper()
	client := &http.Client{
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var d net.Dialer
				return d.DialContext(ctx, "unix", ts.socket)
			},
		},
	}
	ws, resp, err := websocket.Dial(ctx, "http://nyte"+path, &websocket.DialOptions{
		HTTPClient:   client,
		Subprotocols: []string{subprotocol},
	})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		ts.t.Fatalf("dial %s (%s): %v", path, subprotocol, err)
	}
	ws.SetReadLimit(64 << 20)
	ts.t.Cleanup(func() { _ = ws.CloseNow() })
	return ws
}

type controlClient struct {
	t      *testing.T
	ws     *websocket.Conn
	n      int
	events []proto.Event
}

func (ts *testServer) openControl(ctx context.Context, token string) (*controlClient, proto.Welcome) {
	ts.t.Helper()
	ws := ts.dial(ctx, proto.ControlPath, proto.ControlSubprotocol)
	writeJSON(ts.t, ctx, ws, proto.Hello{
		Type:           proto.TypeHello,
		MinRevision:    1,
		MaxRevision:    5,
		ReconnectToken: token,
	})
	_, b, err := ws.Read(ctx)
	if err != nil {
		ts.t.Fatalf("read welcome: %v", err)
	}
	var w proto.Welcome
	if err := json.Unmarshal(b, &w); err != nil {
		ts.t.Fatalf("unmarshal welcome: %v", err)
	}
	return &controlClient{t: ts.t, ws: ws}, w
}

func (c *controlClient) call(ctx context.Context, method string, payload any) (json.RawMessage, *proto.Error, uint64) {
	c.t.Helper()
	c.n++
	id := strconv.Itoa(c.n)
	var raw json.RawMessage
	if payload != nil {
		var err error
		raw, err = json.Marshal(payload)
		if err != nil {
			c.t.Fatalf("marshal %s payload: %v", method, err)
		}
	}
	writeJSON(c.t, ctx, c.ws, proto.Request{
		Type:    proto.TypeRequest,
		ID:      id,
		Method:  method,
		Payload: raw,
	})
	for {
		_, b, err := c.ws.Read(ctx)
		if err != nil {
			c.t.Fatalf("read response for %s: %v", method, err)
		}
		var head struct{ Type, ID string }
		if err := json.Unmarshal(b, &head); err != nil {
			c.t.Fatalf("unmarshal frame head: %v", err)
		}
		if head.Type == proto.TypeEvent {
			var e proto.Event
			if err := json.Unmarshal(b, &e); err != nil {
				c.t.Fatalf("unmarshal event: %v", err)
			}
			c.events = append(c.events, e)
			continue
		}
		if head.ID == id {
			var r proto.Response
			if err := json.Unmarshal(b, &r); err != nil {
				c.t.Fatalf("unmarshal response: %v", err)
			}
			return r.Payload, r.Error, r.Seq
		}
	}
}

func (c *controlClient) sendInput(ctx context.Context, session proto.SessionID, block proto.BlockID, text string) {
	c.t.Helper()
	data, err := json.Marshal(text)
	if err != nil {
		c.t.Fatalf("marshal input: %v", err)
	}
	_, perr, _ := c.call(ctx, proto.MethodBlockEvent, proto.BlockEventParams{
		Session: session,
		Block:   block,
		Event:   proto.BlockInput{Name: "input", Data: data},
	})
	if perr != nil {
		c.t.Fatalf("block.event input %q: %v", strings.TrimSpace(text), perr)
	}
}

func (ts *testServer) dataHandshake(ctx context.Context, frame []byte, subprotocol string) (*websocket.Conn, []byte) {
	ts.t.Helper()
	ws := ts.dial(ctx, proto.DataPath, subprotocol)
	if err := ws.Write(ctx, websocket.MessageBinary, frame); err != nil {
		ts.t.Fatalf("write data handshake: %v", err)
	}
	_, b, err := ws.Read(ctx)
	if err != nil {
		ts.t.Fatalf("read data handshake response: %v", err)
	}
	return ws, b
}

func writeJSON(t *testing.T, ctx context.Context, ws *websocket.Conn, v any) {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal json: %v", err)
	}
	if err := ws.Write(ctx, websocket.MessageText, b); err != nil {
		t.Fatalf("write json: %v", err)
	}
}

func readUntil(t *testing.T, ctx context.Context, ws *websocket.Conn, got *bytes.Buffer, want string) {
	t.Helper()
	readCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	for !strings.Contains(got.String(), want) {
		_, b, err := ws.Read(readCtx)
		if err != nil {
			t.Fatalf("readUntil %q failed (got %q): %v", want, got.String(), err)
		}
		got.Write(b)
	}
}

func TestServerControlAndData(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	ts := startTestServer(t, t.TempDir())

	c, w := ts.openControl(ctx, "")
	if w.Type != proto.TypeWelcome || w.Revision != 1 || w.ClientID == "" || w.Resumed {
		t.Fatalf("unexpected welcome: %+v", w)
	}

	raw, perr, _ := c.call(ctx, proto.MethodHelpAll, nil)
	if perr != nil {
		t.Fatalf("help.all: %v", perr)
	}
	var help proto.HelpAll
	if err := json.Unmarshal(raw, &help); err != nil {
		t.Fatalf("unmarshal help.all: %v", err)
	}
	creators := make([]string, 0, len(help.Creators))
	for _, s := range help.Creators {
		creators = append(creators, s.Creator)
	}
	if len(help.Methods) != 19 || strings.Join(creators, ",") != "agent,terminal" {
		t.Fatalf("unexpected help.all: %d methods, creators=%v", len(help.Methods), creators)
	}

	raw, perr, _ = c.call(ctx, proto.MethodServerWhoAmI, nil)
	if perr != nil {
		t.Fatalf("server.whoami: %v", perr)
	}
	var whoami proto.Principal
	if err := json.Unmarshal(raw, &whoami); err != nil {
		t.Fatalf("unmarshal whoami: %v", err)
	}
	if whoami.Transport != "local" || !whoami.Owner {
		t.Fatalf("unexpected whoami: %+v", whoami)
	}

	raw, perr, _ = c.call(ctx, proto.MethodTailscaleStatus, nil)
	if perr != nil {
		t.Fatalf("server.tailscale.status: %v", perr)
	}
	var tsStatus proto.TailscaleStatus
	if err := json.Unmarshal(raw, &tsStatus); err != nil {
		t.Fatalf("unmarshal tailscale status: %v", err)
	}
	if tsStatus.Enabled || tsStatus.State != "disabled" || tsStatus.HTTPS != "off" {
		t.Fatalf("unexpected tailscale status: %+v", tsStatus)
	}

	_, perr, _ = c.call(ctx, "nope.nope", nil)
	if perr == nil || perr.Code != proto.ErrUnknownMethod {
		t.Fatalf("unknown method: got %v, want %s", perr, proto.ErrUnknownMethod)
	}

	raw, perr, _ = c.call(ctx, proto.MethodSessionCreate, proto.SessionCreateParams{Name: "smoke"})
	if perr != nil {
		t.Fatalf("session.create: %v", perr)
	}
	var view proto.View
	if err := json.Unmarshal(raw, &view); err != nil {
		t.Fatalf("unmarshal view: %v", err)
	}
	if view.Session == "" || view.Revision != 1 {
		t.Fatalf("unexpected view: %+v", view)
	}

	_, perr, _ = c.call(ctx, proto.MethodBlockCreate, proto.BlockCreateParams{Session: view.Session, Creator: "agent"})
	if perr == nil || perr.Code != proto.ErrUnsupported {
		t.Fatalf("agent block: got %v, want %s", perr, proto.ErrUnsupported)
	}

	opts, marshalErr := json.Marshal(map[string]any{"command": []string{"/bin/sh"}, "env": map[string]string{"PS1": "$ "}})
	if marshalErr != nil {
		t.Fatalf("marshal terminal options: %v", marshalErr)
	}
	raw, perr, seq := c.call(ctx, proto.MethodBlockCreate, proto.BlockCreateParams{
		Session: view.Session,
		Creator: "terminal",
		Options: opts,
	})
	if perr != nil {
		t.Fatalf("block.create terminal: %v", perr)
	}
	var created proto.BlockCreated
	if unmarshalErr := json.Unmarshal(raw, &created); unmarshalErr != nil {
		t.Fatalf("unmarshal block.create: %v", unmarshalErr)
	}
	if created.Revision != 2 || created.Block.Status != proto.BlockRunning {
		t.Fatalf("unexpected created block: %+v", created)
	}

	_, _, _ = c.call(ctx, proto.MethodServerStatus, nil)
	sawView := false
	for _, e := range c.events {
		if e.Payload != nil && e.Payload.Event.Kind == proto.EventViewChanged && e.Payload.Event.Revision == 2 && e.Seq > seq {
			sawView = true
			break
		}
	}
	if !sawView {
		t.Fatalf("expected session_view_changed rev 2 with seq > %d; events=%d", seq, len(c.events))
	}

	raw, perr, _ = c.call(ctx, proto.MethodDataConnect, proto.DataConnectParams{
		Session: view.Session, Block: created.Block.ID, Subprotocol: proto.DataTerminalV1,
	})
	if perr != nil {
		t.Fatalf("data.connect: %v", perr)
	}
	var ticket proto.Ticket
	if unmarshalErr := json.Unmarshal(raw, &ticket); unmarshalErr != nil {
		t.Fatalf("unmarshal ticket: %v", unmarshalErr)
	}
	key, keyErr := proto.ParseKey(ticket.Ticket)
	if keyErr != nil {
		t.Fatalf("parse ticket key: %v", keyErr)
	}
	_, b := ts.dataHandshake(ctx, proto.Handshake{Frame: proto.FrameHello, Key: key}.Encode(), proto.DataBytesV1)
	if reason, decodeErr := proto.DecodeReject(b); decodeErr != nil || reason != proto.RejectSubprotocol {
		t.Fatalf("wrong subprotocol: got reason=%v err=%v, want %v", reason, decodeErr, proto.RejectSubprotocol)
	}

	raw, perr, _ = c.call(ctx, proto.MethodDataConnect, proto.DataConnectParams{
		Session: view.Session, Block: created.Block.ID, Subprotocol: proto.DataTerminalV1,
	})
	if perr != nil {
		t.Fatalf("data.connect: %v", perr)
	}
	if unmarshalErr := json.Unmarshal(raw, &ticket); unmarshalErr != nil {
		t.Fatalf("unmarshal ticket: %v", unmarshalErr)
	}
	key, keyErr = proto.ParseKey(ticket.Ticket)
	if keyErr != nil {
		t.Fatalf("parse ticket key: %v", keyErr)
	}
	ws, b := ts.dataHandshake(ctx, proto.Handshake{Frame: proto.FrameHello, Key: key}.Encode(), proto.DataTerminalV1)
	welcome, welcomeErr := proto.DecodeDataWelcome(b)
	if welcomeErr != nil || welcome.Nonce == 0 || welcome.Grace != proto.DataGrace {
		t.Fatalf("unexpected data welcome: %+v err=%v", welcome, welcomeErr)
	}

	var got bytes.Buffer
	apc := "\x1b_nyte1;" + strconv.FormatUint(welcome.Nonce, 10) + ";"
	wantMeta := apc + `{"kind":"resize","rows":24,"cols":80`
	readUntil(t, ctx, ws, &got, wantMeta)
	if !strings.HasPrefix(got.String(), apc+`{"kind":"snapshot","length":`) {
		t.Fatalf("stream doesn't open with a snapshot: got %q", got.String())
	}
	if _, snapshot, _ := strings.Cut(got.String(), "\x1b\\"); !strings.HasPrefix(snapshot, "GHOSTSNP") {
		t.Fatalf("snapshot bytes don't start with GHOSTSNP: got %q", got.String())
	}

	_, b2 := ts.dataHandshake(ctx, proto.Handshake{Frame: proto.FrameHello, Key: key}.Encode(), proto.DataTerminalV1)
	if reason, decodeErr := proto.DecodeReject(b2); decodeErr != nil || reason != proto.RejectTicket {
		t.Fatalf("reused ticket: got reason=%v err=%v, want %v", reason, decodeErr, proto.RejectTicket)
	}

	c.sendInput(ctx, view.Session, created.Block.ID, "echo one-$((40+2))\n")
	readUntil(t, ctx, ws, &got, "one-42")

	position := uint64(got.Len())
	_ = ws.CloseNow()
	c.sendInput(ctx, view.Session, created.Block.ID, "echo two-$((50+5))\n")

	ws, b = ts.dataHandshake(ctx, proto.Handshake{
		Frame: proto.FrameResume, Key: welcome.Token, Position: position,
	}.Encode(), proto.DataTerminalV1)
	resumed, err := proto.DecodeDataWelcome(b)
	if err != nil || resumed.Nonce != welcome.Nonce || resumed.Token == welcome.Token {
		t.Fatalf("unexpected resume welcome: %+v err=%v", resumed, err)
	}
	var replay bytes.Buffer
	readUntil(t, ctx, ws, &replay, "two-55")
	if strings.Contains(replay.String(), "one-42") {
		t.Fatalf("replay included bytes before resume cursor: %q", replay.String())
	}

	_, b = ts.dataHandshake(ctx, proto.Handshake{
		Frame: proto.FrameResume, Key: welcome.Token, Position: position,
	}.Encode(), proto.DataTerminalV1)
	if reason, err := proto.DecodeReject(b); err != nil || reason != proto.RejectToken {
		t.Fatalf("rotated token: got reason=%v err=%v, want %v", reason, err, proto.RejectToken)
	}

	_, b = ts.dataHandshake(ctx, proto.Handshake{
		Frame: proto.FrameResume, Key: resumed.Token, Position: 1 << 40,
	}.Encode(), proto.DataTerminalV1)
	if reason, err := proto.DecodeReject(b); err != nil || reason != proto.RejectMalformed {
		t.Fatalf("ahead-of-stream resume: got reason=%v err=%v, want %v", reason, err, proto.RejectMalformed)
	}

	resize, _ := json.Marshal(map[string]int{"rows": 40, "cols": 120})
	_, perr, _ = c.call(ctx, proto.MethodBlockMethod, proto.BlockMethodParams{
		Session: view.Session, Block: created.Block.ID, Method: "resize", Params: resize,
	})
	if perr != nil {
		t.Fatalf("block.method resize: %v", perr)
	}
	_, perr, _ = c.call(ctx, proto.MethodBlockMethod, proto.BlockMethodParams{
		Session: view.Session, Block: created.Block.ID, Method: "explode",
	})
	if perr == nil || perr.Code != proto.ErrUnknownMethod {
		t.Fatalf("unknown block.method: got %v, want %s", perr, proto.ErrUnknownMethod)
	}

	_ = c.ws.CloseNow()
	c2, w2 := ts.openControl(ctx, w.ReconnectToken)
	if !w2.Resumed || w2.ClientID != w.ClientID || w2.ReconnectToken == w.ReconnectToken {
		t.Fatalf("unexpected resumed control welcome: %+v", w2)
	}
	raw, perr, _ = c2.call(ctx, proto.MethodSessionView, proto.SessionRef{Session: view.Session})
	if perr != nil {
		t.Fatalf("session.view after control resume: %v", perr)
	}
	if err := json.Unmarshal(raw, &view); err != nil {
		t.Fatalf("unmarshal view: %v", err)
	}
	if view.Revision < 2 {
		t.Fatalf("expected revision >= 2, got %d", view.Revision)
	}

	c3, w3 := ts.openControl(ctx, "")
	_, perr, _ = c3.call(ctx, proto.MethodSessionView, proto.SessionRef{Session: view.Session})
	if perr == nil || perr.Code != proto.ErrNotAttached || w3.ClientID == w.ClientID {
		t.Fatalf("unattached session.view: got err=%v client=%s", perr, w3.ClientID)
	}

	_ = c3.ws.Close(websocket.StatusNormalClosure, "")
	_ = c2.ws.Close(websocket.StatusNormalClosure, "")
	_ = ws.Close(websocket.StatusNormalClosure, "")
}

func TestServerSQLiteRestore(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	stateDir := t.TempDir()

	ts1 := startTestServer(t, stateDir)
	c1, _ := ts1.openControl(ctx, "")
	raw, perr, _ := c1.call(ctx, proto.MethodSessionCreate, proto.SessionCreateParams{Name: "smoke"})
	if perr != nil {
		t.Fatalf("session.create: %v", perr)
	}
	var view proto.View
	if err := json.Unmarshal(raw, &view); err != nil {
		t.Fatalf("unmarshal view: %v", err)
	}
	opts, _ := json.Marshal(map[string]any{"command": []string{"/bin/sh"}})
	_, perr, _ = c1.call(ctx, proto.MethodBlockCreate, proto.BlockCreateParams{
		Session: view.Session, Creator: "terminal", Options: opts,
	})
	if perr != nil {
		t.Fatalf("block.create: %v", perr)
	}
	_ = c1.ws.Close(websocket.StatusNormalClosure, "")
	ts1.stop()

	ts2 := startTestServer(t, stateDir)
	c2, _ := ts2.openControl(ctx, "")
	raw, perr, _ = c2.call(ctx, proto.MethodSessionBootstrap, proto.BootstrapParams{Tickets: true})
	if perr != nil {
		t.Fatalf("session.bootstrap: %v", perr)
	}
	var boot proto.Bootstrap
	if err := json.Unmarshal(raw, &boot); err != nil {
		t.Fatalf("unmarshal bootstrap: %v", err)
	}
	if len(boot.Views) != 1 || boot.Views[0].Name != "smoke" {
		t.Fatalf("unexpected restored views: %+v", boot.Views)
	}
	if len(boot.Views[0].Blocks) != 1 || boot.Views[0].Blocks[0].Status != proto.BlockRunning {
		t.Fatalf("unexpected restored blocks: %+v", boot.Views[0].Blocks)
	}
	if len(boot.Tickets) != 1 || boot.Tickets[0].Subprotocol != proto.DataTerminalV1 {
		t.Fatalf("unexpected bootstrap tickets: %+v", boot.Tickets)
	}
	key, err := proto.ParseKey(boot.Tickets[0].Ticket)
	if err != nil {
		t.Fatalf("parse bootstrap ticket: %v", err)
	}
	ws, b := ts2.dataHandshake(ctx, proto.Handshake{Frame: proto.FrameHello, Key: key}.Encode(), proto.DataTerminalV1)
	if _, err := proto.DecodeDataWelcome(b); err != nil {
		t.Fatalf("redeem bootstrap ticket: %v", err)
	}
	_ = ws.Close(websocket.StatusNormalClosure, "")
	_ = c2.ws.Close(websocket.StatusNormalClosure, "")
}

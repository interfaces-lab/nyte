package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/proto"
)

func TestClassify(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want messageKind
	}{
		{"request", `{"id":1,"method":"server.info","params":{}}`, kindRequest},
		{"request without params", `{"id":7,"method":"describe"}`, kindRequest},
		{"reply with result", `{"id":1,"result":{"ok":true}}`, kindReply},
		{"reply with null result", `{"id":1,"result":null}`, kindReply},
		{"reply with error", `{"id":1,"error":{"code":"internal","message":"no"}}`, kindReply},
		{"bare reply", `{"id":3}`, kindReply},
		{"notification", `{"method":"client.event","params":{"client":"c"}}`, kindNotification},
		{"notification with zero id", `{"id":0,"method":"stream.end"}`, kindNotification},
		{"empty", `{}`, kindInvalid},
		{"params only", `{"params":{}}`, kindInvalid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var m Message
			if err := json.Unmarshal([]byte(tt.raw), &m); err != nil {
				t.Fatal(err)
			}
			if got := classify(m); got != tt.want {
				t.Errorf("classify(%s) = %d, want %d", tt.raw, got, tt.want)
			}
		})
	}
}

type handlerFuncs struct {
	notify  func(Message)
	request func(context.Context, Message) (any, error)
}

func (h handlerFuncs) Notify(m Message) {
	if h.notify != nil {
		h.notify(m)
	}
}

func (h handlerFuncs) Request(ctx context.Context, m Message) (any, error) {
	return h.request(ctx, m)
}

func pair(t *testing.T, a, b Handler) (*Conn, *Conn) {
	t.Helper()
	aR, bW := io.Pipe()
	bR, aW := io.Pipe()
	connA, connB := NewConn(aW), NewConn(bW)
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); _ = connA.Serve(aR, a) }()
	go func() { defer wg.Done(); _ = connB.Serve(bR, b) }()
	t.Cleanup(func() {
		_ = aW.Close()
		_ = bW.Close()
		wg.Wait()
	})
	return connA, connB
}

type echoParams struct {
	Side string `json:"side"`
	N    int    `json:"n"`
}

func echo(side string) Handler {
	return handlerFuncs{request: func(_ context.Context, m Message) (any, error) {
		var p echoParams
		if err := json.Unmarshal(m.Params, &p); err != nil {
			return nil, err
		}
		return echoParams{Side: side, N: p.N}, nil
	}}
}

func TestConnConcurrentRequestsBothWays(t *testing.T) {
	server, kernel := pair(t, echo("server"), echo("kernel"))
	const workers, calls = 32, 200
	var wg sync.WaitGroup
	errs := make(chan error, 2*workers*calls)
	call := func(c *Conn, want string, worker int) {
		defer wg.Done()
		for i := range calls {
			n := worker*calls + i
			var got echoParams
			if err := c.Call(t.Context(), "echo", echoParams{N: n}, &got); err != nil {
				errs <- err
				return
			}
			if got != (echoParams{Side: want, N: n}) {
				errs <- fmt.Errorf("call %d got %+v, want %s's answer", n, got, want)
			}
		}
	}
	for worker := range workers {
		wg.Add(2)
		go call(server, "kernel", worker)
		go call(kernel, "server", worker)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
}

func TestConnNestedCall(t *testing.T) {
	var server *Conn
	outer := handlerFuncs{request: func(ctx context.Context, m Message) (any, error) {
		var inner echoParams
		if err := server.Call(ctx, "echo", echoParams{N: 2}, &inner); err != nil {
			return nil, err
		}
		return echoParams{Side: "nested-" + inner.Side, N: inner.N}, nil
	}}
	server, kernel := pair(t, outer, echo("kernel"))
	var got echoParams
	if err := kernel.Call(t.Context(), "outer", nil, &got); err != nil {
		t.Fatal(err)
	}
	if got != (echoParams{Side: "nested-kernel", N: 2}) {
		t.Fatalf("got %+v", got)
	}
}

func TestConnRequestFailures(t *testing.T) {
	failing := handlerFuncs{request: func(_ context.Context, m Message) (any, error) {
		switch m.Method {
		case "panic":
			panic("boom")
		case "proto":
			return nil, proto.NewError(proto.ErrNotFound, "no such block")
		case "plain":
			return nil, errors.New("disk on fire")
		case "unencodable":
			return make(chan int), nil
		}
		return json.RawMessage(`{"ok":true}`), nil
	}}
	_, kernel := pair(t, failing, NotifyOnly(func(Message) {}))
	tests := []struct {
		method string
		want   *proto.Error
	}{
		{"panic", &proto.Error{Code: proto.ErrInternal, Message: "the server failed to answer panic"}},
		{"proto", &proto.Error{Code: proto.ErrNotFound, Message: "no such block"}},
		{"plain", &proto.Error{Code: proto.ErrInternal, Message: "disk on fire"}},
		{"unencodable", &proto.Error{Code: proto.ErrInternal}},
		{"ok", nil},
	}
	for _, tt := range tests {
		t.Run(tt.method, func(t *testing.T) {
			var raw json.RawMessage
			err := kernel.Call(t.Context(), tt.method, nil, &raw)
			if tt.want == nil {
				if err != nil || string(raw) != `{"ok":true}` {
					t.Fatalf("got %s, %v", raw, err)
				}
				return
			}
			got, ok := errors.AsType[*proto.Error](err)
			if !ok {
				t.Fatalf("got %v, want a *proto.Error", err)
			}
			if got.Code != tt.want.Code || (tt.want.Message != "" && got.Message != tt.want.Message) {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestNotifyOnlyRefusesRequests(t *testing.T) {
	_, kernel := pair(t, NotifyOnly(func(Message) {}), NotifyOnly(func(Message) {}))
	err := kernel.Call(t.Context(), "server.info", nil, nil)
	if got, ok := errors.AsType[*proto.Error](err); !ok || got.Code != proto.ErrUnknownMethod {
		t.Fatalf("got %v, want unknown_method", err)
	}
}

func TestConnPeerRequestBound(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	blocking := handlerFuncs{request: func(context.Context, Message) (any, error) {
		entered <- struct{}{}
		<-release
		return nil, nil
	}}
	_, kernel := pair(t, blocking, NotifyOnly(func(Message) {}))
	results := make(chan error, MaxPeerRequests)
	for range MaxPeerRequests {
		go func() { results <- kernel.Call(t.Context(), "wait", nil, nil) }()
	}
	for range MaxPeerRequests {
		<-entered
	}
	err := kernel.Call(t.Context(), "wait", nil, nil)
	if got, ok := errors.AsType[*proto.Error](err); !ok || got.Code != errBusy.Code || got.Message != errBusy.Message {
		t.Fatalf("got %v, want %v", err, errBusy)
	}
	close(release)
	for range MaxPeerRequests {
		if err := <-results; err != nil {
			t.Error(err)
		}
	}
}

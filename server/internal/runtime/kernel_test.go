package runtime

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks/plugin"
	"github.com/interfaces-lab/nyte/server/proto"
)

func kernelConn(t *testing.T, r *Runtime) *plugin.Conn {
	t.Helper()
	serverR, kernelW := io.Pipe()
	kernelR, serverW := io.Pipe()
	server, kernel := plugin.NewConn(serverW), plugin.NewConn(kernelW)
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); _ = server.Serve(serverR, kernelPeer{r}) }()
	go func() { defer wg.Done(); _ = kernel.Serve(kernelR, plugin.NotifyOnly(func(plugin.Message) {})) }()
	t.Cleanup(func() {
		_ = serverW.Close()
		_ = kernelW.Close()
		wg.Wait()
	})
	return kernel
}

func TestKernelRequests(t *testing.T) {
	r := &Runtime{
		log:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		info:    ServerInfo{Version: "1.2.3"},
		streams: map[string]*stream{},
	}
	kernel := kernelConn(t, r)
	tests := []struct {
		name    string
		method  string
		params  any
		want    string
		wantErr proto.ErrorCode
	}{
		{name: "server.info", method: ipcServerInfo, params: json.RawMessage(`{}`), want: `{"version":"1.2.3"}`},
		{name: "server.info without params", method: ipcServerInfo, want: `{"version":"1.2.3"}`},
		{name: "server.info with unknown params", method: ipcServerInfo, params: json.RawMessage(`{"x":1}`), wantErr: proto.ErrBadRequest},
		{name: "unknown method", method: "block.nope", wantErr: proto.ErrUnknownMethod},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got json.RawMessage
			err := kernel.Call(t.Context(), tt.method, tt.params, &got)
			if tt.wantErr != "" {
				if failure, ok := errors.AsType[*proto.Error](err); !ok || failure.Code != tt.wantErr {
					t.Fatalf("got %v, want %s", err, tt.wantErr)
				}
				return
			}
			if err != nil || string(got) != tt.want {
				t.Fatalf("got %s, %v; want %s", got, err, tt.want)
			}
		})
	}
}

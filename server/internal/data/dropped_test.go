package data_test

import (
	"context"
	"testing"

	"github.com/coder/websocket"
	"go.uber.org/goleak"

	"github.com/interfaces-lab/nyte/server/internal/data"
)

//nolint:paralleltest // It counts the goroutines, which other tests would start.
func TestAStreamWhoseClientDroppedLeavesNothingRunningOnceServed(t *testing.T) {
	for _, protocol := range []string{data.Bytes, data.Terminal} {
		t.Run(protocol, func(t *testing.T) {
			server, client, _ := serve(t, data.TicketTTL)
			before := goleak.IgnoreCurrent()

			ended := make(chan struct{})
			var ticket data.Ticket
			if protocol == data.Bytes {
				ticket, _ = server.Issue(t.Context(), func(_ context.Context, s *data.Stream) {
					defer close(ended)
					_, _ = s.Read(make([]byte, 1))
				})
			} else {
				ticket, _ = server.IssueMessages(t.Context(), protocol, func(_ context.Context, _ []byte, s *data.Messages) {
					defer close(ended)
					_, _ = s.Read()
				})
			}
			ws, _, err := websocket.Dial(t.Context(), address, &websocket.DialOptions{HTTPClient: client, Subprotocols: []string{protocol}}) //nolint:bodyclose // The connection owns the response of an upgrade.
			if err != nil {
				t.Fatal(err)
			}
			if err := ws.Write(t.Context(), websocket.MessageBinary, append([]byte{1}, ticket[:]...)); err != nil {
				t.Fatal(err)
			}
			if _, _, err := ws.Read(t.Context()); err != nil {
				t.Fatal(err)
			}

			// The client goes away without a close frame, as a killed
			// process or a phone that lost its network does.
			_ = ws.CloseNow()
			<-ended
			server.Close()
			client.CloseIdleConnections()

			if err := goleak.Find(before); err != nil {
				t.Errorf("a %s stream whose client dropped left goroutines running once its handler returned and the server closed; keepalive.Accept's Session has to be closed on every path in data/server.go: %v", protocol, err)
			}
		})
	}
}

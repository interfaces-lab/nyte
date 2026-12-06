package data

import (
	"context"
	"errors"
	"net/http"

	"github.com/coder/websocket"
)

var errNoWelcome = errors.New("the server answered the data handshake with neither WELCOME nor REJECT")

// Dial opens the stream a ticket names, at address, the /api/data URL of a
// server, through client. A refused ticket comes back as a Reject. The
// stream lives until it is closed or reset, whatever becomes of ctx.
func Dial(ctx context.Context, client *http.Client, address, ticket string) (*Stream, error) {
	parsed, err := ParseTicket(ticket)
	if err != nil {
		return nil, err
	}

	ws, _, err := websocket.Dial(ctx, address, &websocket.DialOptions{HTTPClient: client, Subprotocols: []string{Bytes}, CompressionMode: websocket.CompressionDisabled}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		return nil, err
	}

	if err = ws.Write(ctx, websocket.MessageBinary, encodeHello(parsed)); err != nil {
		_ = ws.CloseNow()

		return nil, err
	}

	kind, answer, err := ws.Read(ctx)

	switch {
	case err != nil:
		_ = ws.CloseNow()

		return nil, err
	case kind == websocket.MessageBinary && len(answer) == 1 && answer[0] == frameWelcome:
		return newStream(context.WithoutCancel(ctx), ws), nil
	case kind == websocket.MessageBinary && len(answer) == 2 && answer[0] == frameReject:
		_ = ws.CloseNow()

		return nil, Reject(answer[1])
	default:
		_ = ws.CloseNow()

		return nil, errNoWelcome
	}
}

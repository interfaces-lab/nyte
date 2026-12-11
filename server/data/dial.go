package data

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"

	"github.com/coder/websocket"
)

var errNoWelcome = errors.New("the server answered the data handshake with neither WELCOME nor REJECT")

// Dial upgrades address to a /api/data WebSocket and redeems ticket.
func Dial(ctx context.Context, client *http.Client, address, ticket string) (*Stream, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(ticket)
	if err != nil || len(decoded) != len(Ticket{}) {
		return nil, fmt.Errorf("%q isn't a data ticket: it is 22 characters of URL-safe base64", ticket)
	}

	ws, _, err := websocket.Dial(ctx, address, &websocket.DialOptions{ //nolint:bodyclose // The connection owns the response of an upgrade.
		HTTPClient:      client,
		Subprotocols:    []string{Bytes},
		CompressionMode: websocket.CompressionDisabled,
	})
	if err != nil {
		return nil, err
	}

	var hello [helloLength]byte
	hello[0] = frameHello
	copy(hello[1:], decoded)
	if err = ws.Write(ctx, websocket.MessageBinary, hello[:]); err != nil {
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
		return nil, RejectError(answer[1])
	default:
		_ = ws.CloseNow()
		return nil, errNoWelcome
	}
}

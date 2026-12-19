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

// Dial opens a Bytes stream: it upgrades address, the URL of Path, to a
// WebSocket through client and redeems ticket. A rejected stream fails with a
// RejectError.
func Dial(ctx context.Context, client *http.Client, address, ticket string) (*Stream, error) {
	ws, err := dial(ctx, client, address, Bytes, ticket, nil)
	if err != nil {
		return nil, err
	}
	return newStream(context.WithoutCancel(ctx), ws), nil
}

// DialMessages opens a stream of subprotocol, redeeming ticket with a HELLO
// that carries hello after it. A message from the server can be as long as
// limit.
func DialMessages(ctx context.Context, client *http.Client, address, subprotocol, ticket string, hello []byte, limit int64) (*Messages, error) {
	ws, err := dial(ctx, client, address, subprotocol, ticket, hello)
	if err != nil {
		return nil, err
	}
	return newMessages(context.WithoutCancel(ctx), ws, limit), nil
}

func dial(ctx context.Context, client *http.Client, address, subprotocol, ticket string, rest []byte) (*websocket.Conn, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(ticket)
	if err != nil || len(decoded) != len(Ticket{}) {
		return nil, fmt.Errorf("%q isn't a data ticket: it is 22 characters of URL-safe base64", ticket)
	}

	ws, _, err := websocket.Dial(ctx, address, &websocket.DialOptions{ //nolint:bodyclose // The connection owns the response of an upgrade.
		HTTPClient:      client,
		Subprotocols:    []string{subprotocol},
		CompressionMode: websocket.CompressionDisabled,
	})
	if err != nil {
		return nil, err
	}

	hello := append(append([]byte{frameHello}, decoded...), rest...)
	if err = ws.Write(ctx, websocket.MessageBinary, hello); err != nil {
		_ = ws.CloseNow()
		return nil, err
	}

	kind, answer, err := ws.Read(ctx)
	switch {
	case err != nil:
		_ = ws.CloseNow()
		return nil, err
	case kind == websocket.MessageBinary && len(answer) == 1 && answer[0] == frameWelcome:
		return ws, nil
	case kind == websocket.MessageBinary && len(answer) == 2 && answer[0] == frameReject:
		_ = ws.CloseNow()
		return nil, RejectError(answer[1])
	default:
		_ = ws.CloseNow()
		return nil, errNoWelcome
	}
}

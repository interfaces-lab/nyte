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

// Dial opens a [Bytes] stream. It connects through client to address, the
// WebSocket URL of [Path] on the server, and redeems ticket, the text a
// [Ticket] gives from String. ctx bounds the handshake only: the stream lives
// on after ctx ends. When the server refuses the ticket, Dial returns a
// [RejectError]. The caller closes the stream.
func Dial(ctx context.Context, client *http.Client, address, ticket string) (*Stream, error) {
	ws, err := dial(ctx, client, address, Bytes, ticket, nil)
	if err != nil {
		return nil, err
	}
	return newStream(context.WithoutCancel(ctx), ws), nil
}

// DialMessages opens a [Messages] stream of subprotocol, such as [Terminal],
// as [Dial] does. Its HELLO carries hello after the ticket, for the server's
// [MessageHandler] to read. Read fails on a message from the server longer
// than limit bytes. The caller closes the stream.
func DialMessages(ctx context.Context, client *http.Client, address, subprotocol, ticket string, hello []byte, limit int64) (*Messages, error) {
	ws, err := dial(ctx, client, address, subprotocol, ticket, hello)
	if err != nil {
		return nil, err
	}
	return newMessages(context.WithoutCancel(ctx), ws, limit), nil
}

// dial opens the WebSocket and runs the handshake: it sends HELLO with the
// ticket and rest, and waits for WELCOME or REJECT.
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

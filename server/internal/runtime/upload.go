package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	uploadWriteTimeout = 10 * time.Second
	uploadReadChunk    = 32 << 10
)

type uploadResponse struct {
	OK    json.RawMessage `json:"ok,omitempty"`
	Error *proto.Error    `json:"error,omitempty"`
}

func (r *Runtime) ServeUpload(ctx context.Context, ws *websocket.Conn, client, op string, input json.RawMessage) {
	ws.SetReadLimit(proto.MaxUploadBytes + 1)

	var body []byte
	buf := make([]byte, uploadReadChunk)
	for {
		kind, reader, err := ws.Reader(ctx)
		if err != nil {
			_ = ws.CloseNow()
			return
		}
		if kind != websocket.MessageBinary {
			writeUploadResponse(ctx, ws, uploadResponse{
				Error: proto.NewError(proto.ErrBadRequest, "upload expects binary frames"),
			}, websocket.StatusPolicyViolation, "bad upload frame")
			return
		}
		frameBytes := 0
		for {
			n, readErr := reader.Read(buf)
			if n > 0 {
				if len(body)+n > proto.MaxUploadBytes {
					writeUploadResponse(ctx, ws, uploadResponse{
						Error: proto.NewError(proto.ErrBadRequest, "the upload is larger than 8 MiB"),
					}, websocket.StatusMessageTooBig, "upload too large")
					return
				}
				body = append(body, buf[:n]...)
				frameBytes += n
			}
			if errors.Is(readErr, io.EOF) {
				break
			}
			if readErr != nil {
				_ = ws.CloseNow()
				return
			}
		}
		if frameBytes == 0 {
			break
		}
	}

	output, err := r.Upload(ctx, client, op, input, body)
	if err != nil {
		writeUploadResponse(ctx, ws, uploadResponse{
			Error: asRuntimeError(err),
		}, websocket.StatusNormalClosure, "error")
		return
	}
	writeUploadResponse(ctx, ws, uploadResponse{OK: output}, websocket.StatusNormalClosure, "done")
}

func writeUploadResponse(ctx context.Context, ws *websocket.Conn, resp uploadResponse, code websocket.StatusCode, reason string) {
	payload, err := json.Marshal(resp)
	if err != nil {
		_ = ws.CloseNow()
		return
	}
	writeCtx, cancel := context.WithTimeout(ctx, uploadWriteTimeout)
	defer cancel()
	_ = ws.Write(writeCtx, websocket.MessageText, payload)
	_ = ws.Close(code, reason)
}

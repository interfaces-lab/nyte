package runtime

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/internal/files"
	"github.com/interfaces-lab/nyte/server/proto"
)

const ipcResolve = "files.resolve"

var nativeFiles = map[string]string{"files.bytes": "bytes", "files.scan": "scan", "files.stat": "stat"}

const scanQueue = 16

type resolution struct {
	Kind      string  `json:"kind"`
	Path      string  `json:"path"`
	Size      int64   `json:"size"`
	Mime      string  `json:"mime"`
	Root      string  `json:"root"`
	Directory string  `json:"directory"`
	Ignored   string  `json:"ignored"`
	Prefix    *string `json:"prefix"`
}

const resolvedByKernel = "kernel"

func (r *Runtime) resolve(ctx context.Context, client, op string, input json.RawMessage) (resolution, error) {
	var resolved resolution
	params := callParams{Client: client, Op: op, Input: orEmpty(input)}
	if err := r.child.Conn.Call(ctx, ipcResolve, params, &resolved); err != nil {
		return resolution{}, err
	}
	valid := resolved.Kind == resolvedByKernel
	switch {
	case resolved.Kind != nativeFiles[op]:
	case resolved.Kind == "bytes", resolved.Kind == "stat":
		valid = filepath.IsAbs(resolved.Path)
	case resolved.Kind == "scan":
		valid = filepath.IsAbs(resolved.Root) && (resolved.Ignored == "include" || resolved.Ignored == "exclude") &&
			(resolved.Prefix == nil || filepath.IsAbs(*resolved.Prefix))
	}
	if !valid {
		r.log.Error("runtime resolved a files operation oddly", "op", op, "kind", resolved.Kind)
		return resolution{}, hostFailed()
	}
	return resolved, nil
}

func (r *Runtime) callNative(ctx context.Context, client, op string, input json.RawMessage) (json.RawMessage, bool, error) {
	resolved, err := r.resolve(ctx, client, op, input)
	if err != nil || resolved.Kind == resolvedByKernel {
		return nil, err == nil, err
	}
	output, err := files.Stat(resolved.Path)
	if err != nil {
		return nil, true, r.failed(op, err)
	}
	return output, true, nil
}

func (r *Runtime) openNative(ctx context.Context, client string, op Operation, input json.RawMessage) (json.RawMessage, blocks.Stream, bool, error) {
	resolved, err := r.resolve(ctx, client, op.Name, input)
	if err != nil {
		return nil, nil, true, err
	}
	switch resolved.Kind {
	case resolvedByKernel:
		return nil, nil, false, nil
	case "bytes":
		file, err := files.OpenBytes(resolved.Path, resolved.Size, resolved.Mime)
		if err != nil {
			return nil, nil, true, r.failed(op.Name, err)
		}
		return file.Meta(), &byteStream{file: file, log: r.log, op: op.Name}, true, nil
	default:
		request := files.ScanRequest{
			Root: resolved.Root, Directory: resolved.Directory, Include: resolved.Ignored == "include",
		}
		if resolved.Prefix != nil {
			request.Prefix = *resolved.Prefix
		}
		return json.RawMessage("null"), startScan(request), true, nil
	}
}

func (r *Runtime) failed(op string, err error) error {
	r.log.Warn("native files operation failed", "op", op, "err", err)
	return hostFailed()
}

func hostFailed() *proto.Error {
	var id [16]byte
	_, _ = rand.Read(id[:])
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	text := hex.EncodeToString(id[:])
	correlation := text[:8] + "-" + text[8:12] + "-" + text[12:16] + "-" + text[16:20] + "-" + text[20:]
	const message = "The host failed to answer."
	detail := `{"code":"internal","message":"` + message + `","hostId":null,"issues":[],"correlation":"` + correlation + `"}`
	return &proto.Error{Code: proto.ErrInternal, Message: message, Detail: json.RawMessage(detail)}
}

type byteStream struct {
	file *files.Bytes
	log  *slog.Logger
	op   string
}

func (s *byteStream) Next(context.Context) (blocks.Chunk, error) {
	piece, err := s.file.Next()
	switch {
	case err == nil:
		return blocks.Chunk{Bytes: piece}, nil
	case errors.Is(err, io.EOF), errors.Is(err, os.ErrClosed):
		_ = s.file.Close()
		return blocks.Chunk{}, blocks.ErrClosed
	}
	s.log.Warn("native files stream failed", "op", s.op, "err", err)
	_ = s.file.Close()
	return blocks.Chunk{}, &blocks.StreamFailure{Message: hostFailed().Message}
}

func (s *byteStream) Close() error { return s.file.Close() }

type scanStream struct {
	frames chan []byte
	cancel context.CancelFunc
	done   chan struct{}
}

func startScan(request files.ScanRequest) *scanStream {
	ctx, cancel := context.WithCancel(context.Background())
	s := &scanStream{frames: make(chan []byte, scanQueue), cancel: cancel, done: make(chan struct{})}
	go func() {
		defer close(s.done)
		files.Scan(ctx, request, func(frame []byte) bool {
			select {
			case s.frames <- frameRecord("frame", frame):
				return true
			case <-ctx.Done():
				return false
			}
		})
	}()
	return s
}

func (s *scanStream) Next(ctx context.Context) (blocks.Chunk, error) {
	select {
	case frame := <-s.frames:
		return blocks.Chunk{Bytes: frame}, nil
	case <-ctx.Done():
		return blocks.Chunk{}, ctx.Err()
	case <-s.done:
	}
	select {
	case frame := <-s.frames:
		return blocks.Chunk{Bytes: frame}, nil
	default:
		return blocks.Chunk{}, blocks.ErrClosed
	}
}

func (s *scanStream) Close() error {
	s.cancel()
	return nil
}

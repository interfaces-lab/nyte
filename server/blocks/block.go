package blocks

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/interfaces-lab/nyte/server/proto"
)

type Creator interface {
	Schema() proto.CreatorSchema
	Create(ctx context.Context, params CreateParams) (Block, error)
}

type CreateParams struct {
	ID      proto.BlockID
	Session proto.SessionID
	Flavor  string
	Options json.RawMessage
	State   []byte
	Host    Host
}

type Host interface {
	Emit(name string, data any)
	SetStatus(status proto.BlockStatus, err error)
}

type Block interface {
	Event(ctx context.Context, input proto.BlockInput) error
	Method(ctx context.Context, name string, params json.RawMessage) (json.RawMessage, error)
	Close() error
}

type Streamer interface {
	OpenStream(ctx context.Context, subprotocol string) (Stream, error)
}

type Checkpointer interface {
	Checkpoint(ctx context.Context) ([]byte, error)
}

type Stream interface {
	Next(ctx context.Context) (Chunk, error)
	Close() error
}

type Chunk struct {
	Bytes []byte
	Meta  json.RawMessage
}

type StreamFailure struct{ Message string }

func (f *StreamFailure) Error() string { return f.Message }

var (
	ErrUnknownInput  = errors.New("unknown block input")
	ErrUnknownMethod = errors.New("unknown block method")
	ErrNoStream      = errors.New("block has no stream for this subprotocol")
	ErrStreamOverrun = errors.New("stream reader fell behind")
	ErrClosed        = errors.New("block closed")
)

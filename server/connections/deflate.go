package connections

import (
	"bytes"
	"sync"

	"github.com/klauspost/compress/flate"
)

const (
	// patchFrom is the shortest event worth patching.
	patchFrom = 256
	// deflateFrom is the shortest binary frame that goes through the
	// connection's DEFLATE stream.
	deflateFrom = 64
	// maxStreamBuf is the largest deflated output buffer kept across frames.
	maxStreamBuf = 256 << 10
)

// stream is a connection's DEFLATE stream, as TagDeflated describes it.
type stream struct {
	mu  sync.Mutex
	w   *flate.Writer
	out bytes.Buffer
}

func newStream() *stream {
	s := &stream{}
	// Level 7 keeps the connection-long 32 KiB sliding window intact across
	// small sync-flushed writes; klauspost fast levels 1-6 reset history below
	// 128 bytes. NewWriter fails only for a level out of range.
	s.w, _ = flate.NewWriter(&s.out, 7)
	return s
}

// deflate writes frame into the stream and flushes it, and returns
// TagDeflated and the bytes that made. The caller holds s.mu until it has
// sent them, so frames leave in the order they entered the stream.
func (s *stream) deflate(frame []byte) []byte {
	s.out.Reset()
	s.out.WriteByte(TagDeflated)
	// Writes to a bytes.Buffer don't fail.
	_, _ = s.w.Write(frame)
	_ = s.w.Flush()
	return s.out.Bytes()
}

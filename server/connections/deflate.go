package connections

import (
	"bytes"
	"sync"

	"github.com/klauspost/compress/flate"
)

const (
	patchFrom    = 256
	deflateFrom  = 64
	maxStreamBuf = 256 << 10
)

type stream struct {
	mu  sync.Mutex
	w   *flate.Writer
	out bytes.Buffer
}

func newStream() *stream {
	s := &stream{}
	// Level 7 keeps the last 32 KiB of output as history across the small
	// flushed writes of a connection. The faster levels, 1 to 6, drop that
	// history for writes under 128 bytes.
	s.w, _ = flate.NewWriter(&s.out, 7)
	return s
}

func (s *stream) deflate(frame []byte) []byte {
	s.out.Reset()
	s.out.WriteByte(TagDeflated)
	_, _ = s.w.Write(frame)
	_ = s.w.Flush()
	return s.out.Bytes()
}

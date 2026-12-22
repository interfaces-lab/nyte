package terminals

import (
	"bytes"
	"io"
	"slices"
	"sync"

	"github.com/klauspost/compress/flate"
)

var packers = sync.Pool{New: func() any {
	w, _ := flate.NewWriter(io.Discard, flate.BestSpeed)

	return w
}}

func pack(raw []byte) ([]byte, error) {
	w := packers.Get().(*flate.Writer)
	defer packers.Put(w)

	var packed bytes.Buffer

	w.Reset(&packed)

	if _, err := w.Write(raw); err != nil {
		return nil, err
	}

	if err := w.Close(); err != nil {
		return nil, err
	}

	return bytes.Clone(packed.Bytes()), nil
}

func appendUnpacked(dst, packed []byte, size int) ([]byte, error) {
	base := len(dst)
	grown := slices.Grow(dst, size)[:base+size]

	r := flate.NewReader(bytes.NewReader(packed))
	if _, err := io.ReadFull(r, grown[base:]); err != nil {
		return dst, err
	}

	return grown, r.Close()
}

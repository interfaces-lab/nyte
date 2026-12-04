//go:build !darwin

package fsevents

// Stream is a running watch. Only macOS starts one.
type Stream struct{}

// Watch returns ErrUnsupported.
func Watch(Options, func([]Event)) (*Stream, error) {
	return nil, ErrUnsupported
}

// Flush does nothing.
func (*Stream) Flush() {}

// Close does nothing.
func (*Stream) Close() {}

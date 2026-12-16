//go:build !darwin

package fsevents

// Stream watches folders on macOS.
type Stream struct{}

// Watch fails with ErrUnsupported.
func Watch(Options, func([]Event)) (*Stream, error) { return nil, ErrUnsupported }

// Flush does nothing.
func (*Stream) Flush() {}

// Close does nothing.
func (*Stream) Close() {}

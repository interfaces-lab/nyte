//go:build !darwin

package fsevents

type Stream struct{}

func Watch(Options, func([]Event)) (*Stream, error) { return nil, ErrUnsupported }
func (*Stream) Flush()                              {}
func (*Stream) Close()                              {}

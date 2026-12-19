//go:build !darwin

package power

// Awake does nothing off macOS, where the server doesn't manage sleep.
type Awake struct{}

// Set does nothing and returns nil.
func (*Awake) Set(hold bool) error { return nil }

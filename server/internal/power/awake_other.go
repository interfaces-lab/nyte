//go:build !darwin

package power

// Awake does nothing where the server doesn't manage sleep.
type Awake struct{}

// Set is a no-op on platforms where the server does not hold sleep assertions.
func (*Awake) Set(hold bool) error { return nil }

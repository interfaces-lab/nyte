//go:build !darwin

package power

type Awake struct{}

func (*Awake) Set(hold bool) error { return nil }

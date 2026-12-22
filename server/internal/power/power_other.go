//go:build !darwin

package power

import "context"

func Watch(ctx context.Context, sleep, wake func()) error {
	<-ctx.Done()

	return nil
}

func Online(context.Context) {}

func PluggedIn() bool { return false }

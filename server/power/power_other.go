//go:build !darwin

package power

import "context"

// Watch waits for ctx to end where the server doesn't follow sleep.
func Watch(ctx context.Context, sleep, wake func()) error {
	<-ctx.Done()

	return nil
}

// Online returns at once where the server doesn't follow the network.
func Online(context.Context) {}

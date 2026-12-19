//go:build !darwin

package power

import "context"

// Watch waits for ctx to end and returns nil. Off macOS the server doesn't
// follow sleep, so it never calls sleep or wake.
func Watch(ctx context.Context, sleep, wake func()) error {
	<-ctx.Done()

	return nil
}

// Online returns at once. Off macOS the server doesn't follow the network.
func Online(context.Context) {}

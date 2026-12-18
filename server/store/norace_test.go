//go:build !race

package store_test

// slowdown is how many times slower the race detector makes the store's
// work, for the tests that time it.
const slowdown = 1

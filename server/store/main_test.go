package store_test

import (
	"testing"

	"go.uber.org/goleak"
)

// Every test closes what it opened, so the store's write loop and the
// watches it serves end with it.
func TestMain(m *testing.M) {
	goleak.VerifyTestMain(m)
}

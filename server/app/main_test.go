package app_test

import (
	"testing"

	"go.uber.org/goleak"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

func TestMain(m *testing.M) {
	// An adapter that never answers leaves its program launching until it is ended.
	debug.Adapters = append(debug.Adapters, debug.Adapter{
		Name: "silent", Files: []string{"*.silent"}, Command: []string{"sleep", "600"}, Reach: debug.Stdio,
		Launch: map[string]debug.Launch{"program": {Takes: debug.File, Arguments: api.JSONObject(`{}`)}},
	})
	goleak.VerifyTestMain(m)
}

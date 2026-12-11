package secrets_test

import (
	"errors"
	"os"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

func TestTemporarySecretsExpireAcrossRestarts(t *testing.T) {
	t.Parallel()
	a := nytetest.New(t)
	a.Engine().Call("secrets.put", nytetest.Params{"name": "TOKEN", "value": "bad", "days": -1}).AssertCode(api.CodeBadRequest)
	old := a.Engine().Call("secrets.put", nytetest.Params{"name": "TOKEN", "value": "old"}).String("path")
	path := a.Engine().Call("secrets.put", nytetest.Params{"name": "TOKEN", "value": "new", "days": 1}).String("path")
	if _, err := os.Stat(old); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("replaced secret still present: %v", err)
	}
	a.Owner().Call("secrets.list", nytetest.Params{}).JSON().Count("secrets", 1).Has("secrets.0.expires_at")
	then := time.Now().Add(-25 * time.Hour)
	if err := os.Chtimes(path, then, then); err != nil {
		t.Fatal(err)
	}
	// Recreate the old file as if the server exited between rename and cleanup.
	if err := os.WriteFile(old, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	earlier := then.Add(-time.Hour)
	if err := os.Chtimes(old, earlier, earlier); err != nil {
		t.Fatal(err)
	}
	a.Restart()
	if _, err := os.Stat(old); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("an expired replacement exposed the old value: %v", err)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expired secret still present after restart: %v", err)
	}
	a.Owner().Call("secrets.list", nytetest.Params{}).JSON().Count("secrets", 0)
}

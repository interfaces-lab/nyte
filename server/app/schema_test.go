package app_test

import (
	"encoding/json/v2"
	"os"
	"reflect"
	"testing"

	"github.com/interfaces-lab/nyte/server/app"
)

// The SDK's types are generated from server/schema.json, so that making them
// needs no Go. This is what keeps the file true: it fails when a change to the
// API hasn't been printed into it. The SDK's own test then fails until its
// types are generated from the file again.
func TestSchemaFileIsCurrent(t *testing.T) {
	t.Parallel()

	printed, err := json.Marshal(app.Manifest())
	if err != nil {
		t.Fatal(err)
	}

	saved, err := os.ReadFile("../schema.json")
	if err != nil {
		t.Fatal(err)
	}

	var got, want any

	if err := json.Unmarshal(saved, &got); err != nil {
		t.Fatal(err)
	}

	if err := json.Unmarshal(printed, &want); err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(got, want) {
		t.Error("server/schema.json isn't the manifest this server prints: run `pnpm --dir packages/sdk generate` and commit what it changes")
	}
}

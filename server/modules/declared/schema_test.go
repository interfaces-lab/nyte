package declared

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"flag"
	"os"
	"reflect"
	"testing"
)

var update = flag.Bool("update", false, "rewrite code.schema.json")

// The schema is kept beside the package for editors, which a file names as
// its $schema. It is formatted as the repository formats JSON, so what is
// compared is what the two say.
func TestTheSchemaFileIsTheOneTheTypesMake(t *testing.T) {
	t.Parallel()
	schema, err := Schema()
	if err != nil {
		t.Fatal(err)
	}
	made, err := json.Marshal(schema, json.Deterministic(true), jsontext.WithIndent("  "))
	if err != nil {
		t.Fatal(err)
	}
	made = append(made, '\n')
	if *update {
		if err := os.WriteFile("code.schema.json", made, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	saved, err := os.ReadFile("code.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var got, want any
	if err := json.Unmarshal(saved, &got); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(made, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Error("code.schema.json isn't the schema the types make: run go test ./modules/declared -run Schema -update, then pnpm exec oxfmt server/modules/declared/code.schema.json, and commit what they change")
	}
}

// The repository's own file is one this server reads.
func TestTheRepositorysOwnFileIsRead(t *testing.T) {
	t.Parallel()
	text, err := os.ReadFile("../../../.nyte/code.json")
	if err != nil {
		t.Fatal(err)
	}
	file, why := read(text)
	if why != "" {
		t.Fatalf("the repository's .nyte/code.json is not used: %s", why)
	}
	if len(file.Checkers) == 0 || len(file.Runners) == 0 || len(file.Providers) == 0 {
		t.Errorf("the repository's file declares %d checkers, %d runners and %d providers, want some of each", len(file.Checkers), len(file.Runners), len(file.Providers))
	}
}

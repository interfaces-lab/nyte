package abs

import (
	"path/filepath"

	"github.com/google/jsonschema-go/jsonschema"
)

type Path string

func (Path) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^/"}
}

func (p *Path) UnmarshalText(text []byte) error {
	*p = Path(filepath.Clean(string(text)))
	return nil
}

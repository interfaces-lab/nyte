// Package abs holds the type of an absolute path a client sends the server.
package abs

import (
	"path/filepath"

	"github.com/google/jsonschema-go/jsonschema"
)

// Path is an absolute path on the server's machine. The API refuses one that
// doesn't start with a slash, and decoding cleans it as filepath.Clean does.
type Path string

func (Path) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^/"}
}

func (p *Path) UnmarshalText(text []byte) error {
	*p = Path(filepath.Clean(string(text)))
	return nil
}

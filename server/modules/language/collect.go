package language

import (
	"encoding/json/jsontext"
	"slices"
	"strings"
)

// Operations lists the operations that change code that the server's row
// says how to carry out: the one named and those named after it and a dot,
// such as extract.function for extract, or all of them for no name.
func (s *Server) Operations(name string) []string {
	var found []string
	for each := range s.in.server.operations {
		if name == "" || each == name || strings.HasPrefix(each, name+".") {
			found = append(found, each)
		}
	}
	slices.Sort(found)
	return found
}

// Operation is how the server's row says it carries out an operation that
// changes code.
func (s *Server) Operation(name string) Operation { return s.in.server.operations[name] }

// Withholds is why the server's row has it not asked for a kind of code
// action it declares. It is empty for a kind it is asked for.
func (s *Server) Withholds(kind string) string { return s.in.server.withholds[kind] }

// Formatting is the options the server's row has textDocument/formatting
// asked with. It is nil when the row has none.
func (s *Server) Formatting() jsontext.Value { return s.in.server.formatting }

// Package declared reads what a repository declares about itself, in the file
// .nyte/code.json of a folder: its own checkers, rows for its test runners,
// the packages that have no tests, and how the built-in language servers and
// debug adapters are started there. Each of those is the row type of the
// module that uses it, so a declared row is the same data a built-in row is.
//
// The file only declares. Whether anything it declares is started is the
// owner's decision about the folder, the one workspace.trust records, and
// nothing in the file can make it. For is the one place that reads both, and
// every module that would start something a folder declares asks it.
package declared

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/trust"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/modules/tests"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// Path is where a folder keeps the file, relative to the folder.
	Path = ".nyte/code.json"
	// Version is the version of the file this server reads.
	Version = 1
	// sizeLimit is the longest file that is read.
	sizeLimit = 1 << 20

	untrusted = "the folder is not trusted"
)

// File is the file. A field it does not have is an error that names the
// field, so that a misspelt one never passes for one that was left out.
type File struct {
	Schema    string                       `json:"$schema,omitzero" jsonschema:"where an editor finds this schema"`
	Version   int                          `json:"version" jsonschema:"the version of the file's format, which is 1"`
	Checkers  []code.CheckerRow            `json:"checkers,omitzero" jsonschema:"the folder's own checkers, which code.check asks beside the language servers"`
	Runners   []tests.Runner               `json:"runners,omitzero" jsonschema:"rows for test runners, tried in this order before the built-in rows for the same marker"`
	Untested  []string                     `json:"untested,omitzero" jsonschema:"the folders of packages that have no tests, relative to the folder, with slashes and . for the folder itself: nothing is run in one, and no answer counts it as left out"`
	Providers map[string]language.Override `json:"providers,omitzero" jsonschema:"how a built-in language server is started in the folder, by its name: gopls, typescript, rust-analyzer, clangd, sourcekit-lsp or pyright"`
	Adapters  map[string]Adapter           `json:"adapters,omitzero" jsonschema:"how a built-in debug adapter is started in the folder, by its name"`
}

// Adapter is how a folder has a debug adapter started there, as Override is
// for a language server. The debugger reads it from For.
type Adapter struct {
	Wrap   []string          `json:"wrap,omitzero" jsonschema:"words put before the adapter's command, such as sh and a script that sets up the build's environment and then runs what follows it; {folder} stands for the folder that holds the file"`
	Env    map[string]string `json:"env,omitzero" jsonschema:"variables added to the adapter's environment, and so to the program it builds and runs; {folder} in a value stands for the folder that holds the file"`
	Launch api.JSONObject    `json:"launch,omitzero" jsonschema:"merged, object by object, over the arguments the adapter's row launches a program with: for dlv its launch arguments, such as buildFlags"`
}

// Declarations is what a folder declares, and whether it is used.
type Declarations struct {
	// File is the folder's file. It is empty when the folder has none, or
	// has one that can't be read.
	File File
	// Unread is why the file can't be read, as a clause that goes after
	// "not used:". Nothing it declares is known then.
	Unread string
	// Untrusted says the owner has not trusted the folder, so nothing File
	// declares is started.
	Untrusted bool
	// Trusts says whether the owner trusts a folder below, which they can
	// deny by itself.
	Trusts func(dir string) bool
	// Whole says whether everything below a folder is trusted too.
	Whole func(dir string) bool
}

// unused is why what a module would use is not used, where it has something
// to use or can't know.
func (d Declarations) unused(has bool) string {
	switch {
	case d.Unread != "":
		return d.Unread
	case d.Untrusted && has:
		return untrusted
	}
	return ""
}

type Declared struct {
	store *store.Store
	home  string
}

// New makes the reader. home is the owner's home folder, which is never
// trusted, as workspace.trust has it.
func New(s *store.Store, home string) *Declared {
	if home != "" {
		home = filepath.Clean(home)
	}
	return &Declared{store: s, home: home}
}

// For answers with what the folder declares in its own file, read as it is
// now, and whether its owner lets it start that. Only the folder's own file
// is read: not one in a folder above it, nor one in a folder below.
func (d *Declared) For(ctx context.Context, folder string) (Declarations, error) {
	folder = filepath.Clean(folder)
	text, err := os.ReadFile(filepath.Join(folder, filepath.FromSlash(Path))) //nolint:gosec // G304: the file of a folder the caller asked about.
	if errors.Is(err, os.ErrNotExist) {
		return Declarations{}, nil
	}
	if err != nil {
		return Declarations{Unread: "it can't be read"}, nil
	}
	file, why := read(text)
	if why != "" {
		return Declarations{Unread: why}, nil
	}

	var decisions map[string]bool
	err = d.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		decisions, err = store.GetTrust(ctx, from)
		return err
	})
	if err != nil {
		return Declarations{}, err
	}
	trusted, err := trust.Of(ctx, decisions, folder, d.home)
	return Declarations{File: file, Untrusted: !trusted, Trusts: func(dir string) bool {
		yes, err := trust.Of(ctx, decisions, dir, d.home)
		return yes && err == nil
	}, Whole: func(dir string) bool {
		denied, err := trust.Below(ctx, decisions, dir)
		return denied == "" && err == nil
	}}, err
}

// read reads the file's text, and says why it can't be used.
func read(text []byte) (File, string) {
	var file File
	if len(text) > sizeLimit {
		return File{}, fmt.Sprintf("it is over %d KiB", sizeLimit>>10)
	}
	err := json.Unmarshal(text, &file, json.RejectUnknownMembers(true))
	if wrong, ok := errors.AsType[*json.SemanticError](err); ok {
		if errors.Is(wrong.Err, json.ErrUnknownName) {
			return File{}, "unknown field " + string(wrong.JSONPointer)
		}
		return File{}, "wrong type of value at " + cmp.Or(string(wrong.JSONPointer), "its top")
	}
	if err != nil {
		return File{}, "it is not JSON: " + strings.TrimPrefix(err.Error(), "jsontext: ")
	}
	if why := file.wrong(); why != "" {
		return File{}, why
	}
	return file, ""
}

// wrong says what in a file that was read is not valid, by its place.
func (f *File) wrong() string {
	if f.Version != Version {
		return fmt.Sprintf("version is %d, and this server reads version %d", f.Version, Version)
	}
	object := func(where string, value api.JSONObject) string {
		if len(value) > 0 && jsontext.Value(value).Kind() != '{' {
			return where + " is not an object"
		}
		return ""
	}
	var names []string
	for i := range f.Checkers {
		row := &f.Checkers[i]
		where := fmt.Sprintf("/checkers/%d: ", i)
		if err := row.Valid(); err != nil {
			return where + err.Error()
		}
		if slices.Contains(names, row.Name) {
			return where + "name is " + row.Name + ", as an earlier checker's is"
		}
		names = append(names, row.Name)
		if row.Server != nil {
			if why := cmp.Or(object(where+"server.options", row.Server.Options), object(where+"server.settings", row.Server.Settings)); why != "" {
				return why
			}
		}
	}
	for i := range f.Runners {
		if err := f.Runners[i].Valid(); err != nil {
			return fmt.Sprintf("/runners/%d: %s", i, err)
		}
	}
	for i, folder := range f.Untested {
		if !filepath.IsLocal(filepath.FromSlash(folder)) || path.Clean(folder) != folder {
			return fmt.Sprintf("/untested/%d is %q; give a folder inside the folder, as a clean path with slashes", i, folder)
		}
	}
	for _, name := range slices.Sorted(maps.Keys(f.Providers)) {
		where := "/providers/" + name
		if !language.Row(name) {
			return where + " names no built-in language server"
		}
		if why := cmp.Or(object(where+"/options", f.Providers[name].Options), object(where+"/settings", f.Providers[name].Settings)); why != "" {
			return why
		}
	}
	for _, name := range slices.Sorted(maps.Keys(f.Adapters)) {
		if why := object("/adapters/"+name+"/launch", f.Adapters[name].Launch); why != "" {
			return why
		}
	}
	return ""
}

// Language is what the folder declares for the language servers.
func (d *Declared) Language(ctx context.Context, folder string) (language.Declared, error) {
	found, err := d.For(ctx, folder)
	return language.Declared{Providers: found.File.Providers, Unused: found.unused(len(found.File.Providers) > 0)}, err
}

// Code is what the folder declares for the code engine.
func (d *Declared) Code(ctx context.Context, folder string) (code.Declared, error) {
	found, err := d.For(ctx, folder)
	return code.Declared{
		Checkers:  found.File.Checkers,
		Providers: slices.Sorted(maps.Keys(found.File.Providers)),
		Unused:    found.unused(len(found.File.Checkers)+len(found.File.Providers) > 0),
		Trusts:    found.Trusts,
		Whole:     found.Whole,
	}, err
}

// Tests is what the folder declares for its tests.
func (d *Declared) Tests(ctx context.Context, folder string) (tests.Declared, error) {
	found, err := d.For(ctx, folder)
	return tests.Declared{Runners: found.File.Runners, Untested: found.File.Untested, Unused: found.unused(len(found.File.Runners)+len(found.File.Untested) > 0), Trusts: found.Trusts}, err
}

// Adapters is what the folder declares for the debug adapters, by the name
// of each, and why none of it is used: empty when it is.
func (d *Declared) Adapters(ctx context.Context, folder string) (declared map[string]Adapter, unused string, err error) {
	found, err := d.For(ctx, folder)
	return found.File.Adapters, found.unused(len(found.File.Adapters) > 0), err
}

// Schema is the file's JSON Schema, made from the Go types that read it.
func Schema() (*jsonschema.Schema, error) {
	object := &jsonschema.Schema{Type: "object"}
	schema, err := jsonschema.For[File](&jsonschema.ForOptions{TypeSchemas: map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[api.JSONObject](): object,
		reflect.TypeFor[code.Severity]():  code.Severity("").JSONSchema(),
	}})
	if err != nil {
		return nil, err
	}
	schema.Schema = "https://json-schema.org/draft/2020-12/schema"
	schema.Title = "What a repository declares to Nyte's code engine, in " + Path
	schema.Properties["version"].Const = new(any(Version))
	return schema, nil
}

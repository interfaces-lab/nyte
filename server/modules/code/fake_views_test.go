package code_test

import (
	"encoding/json/v2"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// views lists the fake server's views of the code as gopls.views does: the
// one of its root, and one more while it is shown a file of the other build.
func (f *fake) views() []map[string]any {
	root, _ := os.Getwd()
	views := []map[string]any{{"ID": "1", "Type": "GoMod", "Root": root, "EnvOverlay": nil}}
	for file := range f.open {
		if unloaded(file) {
			return append(views, map[string]any{"ID": "2", "Type": "GoMod", "Root": root, "EnvOverlay": []string{"GOOS=foreign"}})
		}
	}
	return views
}

// built is the file a view has for a path: in the other build, the file of
// the same name with _foreign before its extension, where there is one.
func (f *fake) built(file string) string {
	ext := filepath.Ext(file)
	if twin := strings.TrimSuffix(file, ext) + "_foreign" + ext; f.other && !strings.Contains(filepath.Base(file), "foreign") {
		if _, err := os.Stat(twin); err == nil {
			return twin
		}
	}
	return file
}

// known answers workspace/symbol with the symbols of the file
// NYTE_TEST_KNOWS names whose name, as a use writes it, has the query in it.
func (f *fake) known(body []byte) []map[string]any {
	var m struct {
		Params struct {
			Query string `json:"query"`
		} `json:"params"`
	}
	_ = json.Unmarshal(body, &m)
	file := os.Getenv("NYTE_TEST_KNOWS")
	found := []map[string]any{}
	for _, w := range f.words(file) {
		name := w.name
		if w.class != "" {
			name = w.class + "." + w.name
		}
		if (w.verb == "def" || w.verb == "class") && strings.Contains(name, m.Params.Query) {
			at := located(file, w)
			found = append(found, map[string]any{"name": name, "kind": 12, "location": map[string]any{"uri": (&url.URL{Scheme: "file", Path: file}).String(), "range": at.Range}})
		}
	}
	return found
}

package lsptest

import (
	"encoding/json/v2"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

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

func (f *fake) built(file string) string {
	ext := filepath.Ext(file)
	if twin := strings.TrimSuffix(file, ext) + "_foreign" + ext; f.other && !strings.Contains(filepath.Base(file), "foreign") {
		if _, err := os.Stat(twin); err == nil {
			return twin
		}
	}
	return file
}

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

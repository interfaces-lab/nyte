package chats_test

import (
	"bytes"
	"encoding/json/jsontext"
	"compress/flate"
	"encoding/base64"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// corpus is text shaped like what a chat carries: source files for tool
// output and edits, and prose for thinking and replies.
type corpus struct {
	code  []string
	prose []string
	rng   *rand.Rand
}

func loadCorpus(t *testing.T) *corpus {
	t.Helper()

	c := &corpus{rng: rand.New(rand.NewPCG(7, 11))}

	root := filepath.Join("..", "..")

	for _, dir := range []string{"server/chats", "server/store", "server/connections", "server/api", "apps/tui/src/model", "packages/agent/src"} {
		_ = filepath.WalkDir(filepath.Join(root, dir), func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || strings.HasSuffix(path, "payload_test.go") {
				return nil
			}

			if strings.HasSuffix(path, ".go") || strings.HasSuffix(path, ".ts") {
				if body, err := os.ReadFile(path); err == nil {
					c.code = append(c.code, string(body))
				}
			}

			return nil
		})
	}

	for _, name := range []string{"MANIFESTO.md", "WHY.md", "README.md", "CONTRIBUTING.md", "RELEASING.md", "CHANGELOG.md", "server/AGENTS.md", "apps/ios/README.md"} {
		if body, err := os.ReadFile(filepath.Join(root, name)); err == nil {
			c.prose = append(c.prose, string(body))
		}
	}

	if len(c.code) == 0 || len(c.prose) == 0 {
		t.Fatal("no corpus")
	}

	return c
}

func (c *corpus) slice(from []string, size int) string {
	body := from[c.rng.IntN(len(from))]
	for len(body) < size {
		body += from[c.rng.IntN(len(from))]
	}

	at := c.rng.IntN(len(body) - size + 1)

	return strings.ToValidUTF8(body[at:at+size], "")
}

func (c *corpus) between(lo, hi int) int { return lo + c.rng.IntN(hi-lo+1) }

func (c *corpus) code_(lo, hi int) string  { return c.slice(c.code, c.between(lo, hi)) }
func (c *corpus) prose_(lo, hi int) string { return c.slice(c.prose, c.between(lo, hi)) }

// signature is opaque provider state, as incompressible as the real thing.
func (c *corpus) signature(lo, hi int) string {
	raw := make([]byte, c.between(lo, hi)*3/4)
	for i := range raw {
		raw[i] = byte(c.rng.UintN(256))
	}

	return base64.StdEncoding.EncodeToString(raw)
}

func deflated(b []byte) int {
	var out bytes.Buffer

	w, _ := flate.NewWriter(&out, flate.DefaultCompression)
	_, _ = w.Write(b)
	_ = w.Close()

	return out.Len()
}

var tools = []string{"read", "bash", "grep", "edit", "write", "find"}

// heavyTurn plays one run the way a coding agent does: steps of thinking,
// some text and tool calls, each call answered, then a final reply.
func heavyTurn(s *server, c *corpus, chat string, steps int, folder string) {
	s.send(chat, c.prose_(120, 900), "")

	held := s.claim()

	for step := range steps {
		parts := []params{{"type": "thinking", "text": c.prose_(300, 2500), "signature": c.signature(400, 4000)}}

		if c.rng.IntN(3) == 0 {
			parts = append(parts, params{"type": "text", "text": c.prose_(80, 400)})
		}

		calls := c.between(1, 3)
		names := make([]string, calls)

		for i := range calls {
			name := tools[c.rng.IntN(len(tools))]
			names[i] = name
			input := params{"path": filepath.Join(folder, fmt.Sprintf("pkg/file%d.go", c.rng.IntN(40)))}

			switch name {
			case "bash":
				input = params{"command": "cd " + folder + " && go test ./... -run " + c.code_(10, 40)}
			case "grep":
				input = params{"pattern": c.code_(6, 30), "path": folder}
			case "edit":
				input["old_string"] = c.code_(80, 1500)
				input["new_string"] = c.code_(80, 1800)
			case "write":
				input["content"] = c.code_(1500, 9000)
			}

			parts = append(parts, params{"type": "tool_call", "id": fmt.Sprintf("call_%d_%d_%s", step, i, newID("x")[2:14]), "name": name, "input": input})
		}

		appended := ask[struct {
			Entry entry `json:"entry"`
		}](s, engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": parts}).Entry

		for i, p := range parts[len(parts)-calls:] {
			var output string

			result := params{"run": held.Run.ID, "call": p["id"]}

			switch names[i] {
			case "read":
				output = c.code_(1500, 16000)
			case "bash":
				output = c.code_(300, 6000)
			case "grep", "find":
				output = c.code_(200, 3000)
			case "edit", "write":
				output = "Edited the file."
				path := p["input"].(params)["path"].(string)
				old := c.code_(400, 4000)
				updated := old + c.code_(20, 400)
				result["edits"] = []params{{"path": path, "old_text": old, "new_text": updated}}
			}

			result["text"] = output
			ask[struct{}](s, engine, "runs.result", result)
		}

		_ = appended
	}

	s.reply(held, c.prose_(600, 3500))
	s.finish(held, "")
}

func TestPayload(t *testing.T) {
	if os.Getenv("NYTE_PAYLOAD") == "" {
		t.Skip("set NYTE_PAYLOAD=1 to measure payloads")
	}

	c := loadCorpus(t)
	s := start(t)
	folder := "/Users/someone/Developer/project"

	// The chat list: chats of every size, a third of them short.
	for i := range 300 {
		chat := newID("chat")
		ask[written](s, owner, "chats.create", params{"id": chat, "folder": folder, "model": params{"provider": "openai-codex", "id": "gpt-6.2-astra"}, "thinking": "high"})
		heavyTurn(s, c, chat, c.between(0, 2), folder)

		if i%50 == 0 {
			t.Logf("seeded %d chats", i)
		}
	}

	heavy := newID("chat")
	ask[written](s, owner, "chats.create", params{"id": heavy, "folder": folder})

	for range 40 {
		heavyTurn(s, c, heavy, c.between(6, 14), folder)
	}

	report := func(name string, method string, input params) {
		result, refused := raw(s, owner, method, input)
		if refused != nil {
			t.Fatalf("%s: %v", method, refused)
		}

		t.Logf("%-28s raw %8.1f KB   deflated %8.1f KB", name, float64(len(result))/1024, float64(deflated(result))/1024)
	}

	listed := open[jsontext.Value, struct{}](s, owner, "chats.watch_list", params{}).next(t)
	t.Logf("%-28s raw %8.1f KB   deflated %8.1f KB", "chats.watch_list snapshot", float64(len(listed))/1024, float64(deflated(listed))/1024)
	report("chats.read (heavy chat)", "chats.read", params{"chat": heavy})
}

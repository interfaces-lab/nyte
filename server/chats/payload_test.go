package chats_test

import (
	"bytes"
	"compress/flate"
	"encoding/base64"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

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

func (c *corpus) someCode(lo, hi int) string  { return c.slice(c.code, c.between(lo, hi)) }
func (c *corpus) someProse(lo, hi int) string { return c.slice(c.prose, c.between(lo, hi)) }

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

// heavyTurn plays a turn of a coding agent at work, and answers with how
// many bytes of text its entries hold.
func heavyTurn(s *scene, c *corpus, chat string, steps int, folder string) int {
	s.t.Helper()

	s.send(chat, c.someProse(120, 900), "")
	s.claims()

	written := 0
	text := func(said string) string {
		written += len(said)

		return said
	}

	for step := range steps {
		parts := []params{{"type": "thinking", "text": text(c.someProse(300, 2500)), "signature": text(c.signature(400, 4000))}}

		if c.rng.IntN(3) == 0 {
			parts = append(parts, enginetest.Text(text(c.someProse(80, 400))))
		}

		calls := c.between(1, 3)
		names := make([]string, calls)

		for i := range calls {
			name := tools[c.rng.IntN(len(tools))]
			names[i] = name
			input := params{"path": filepath.Join(folder, fmt.Sprintf("pkg/file%d.go", c.rng.IntN(40)))}

			switch name {
			case "bash":
				input = params{"command": "cd " + folder + " && go test ./... -run " + c.someCode(10, 40)}
			case "grep":
				input = params{"pattern": c.someCode(6, 30), "path": folder}
			case "edit":
				input["old_string"] = text(c.someCode(80, 1500))
				input["new_string"] = text(c.someCode(80, 1800))
			case "write":
				input["content"] = text(c.someCode(1500, 9000))
			}

			parts = append(parts, enginetest.ToolCall(fmt.Sprintf("call_%d_%d_%s", step, i, newID("x")[2:14]), name, input))
		}

		s.held.Append(parts...).AssertOK()

		results := make([]*nytetest.Stream, calls)

		for i, p := range parts[len(parts)-calls:] {
			var output string

			result := params{"call": p["id"]}

			switch names[i] {
			case "read":
				output = c.someCode(1500, 16000)
			case "bash":
				output = c.someCode(300, 6000)
			case "grep", "find":
				output = c.someCode(200, 3000)
			case "edit", "write":
				output = "Edited the file."
				path := p["input"].(params)["path"].(string)
				old := c.someCode(400, 4000)
				updated := old + c.someCode(20, 400)
				result["edits"] = []params{{"path": path, "old_text": text(old), "new_text": text(updated)}}
			}

			result["text"] = text(output)
			results[i] = s.held.Watch("runs.result", result)
		}

		for _, landed := range results {
			landed.End().AssertOK()
		}
	}

	s.held.Reply(text(c.someProse(600, 3500)))
	s.held.Finish()

	return written
}

func TestOpeningTheAppAndAChatStaysSmall(t *testing.T) {
	t.Parallel()

	c := loadCorpus(t)
	s := start(t)
	folder := "/Users/someone/Developer/project"

	owners := []*nytetest.Client{s.Owner(), s.Owner().Dial(), s.Owner().Dial(), s.Owner().Dial()}
	created := make([]*nytetest.Stream, 120)

	for i := range created {
		created[i] = owners[i%len(owners)].Watch("chats.create", params{"id": newID("chat"), "title": c.someProse(20, 80), "folder": folder, "model": params{"provider": "openai-codex", "id": "gpt-6.2-astra"}, "thinking": "high"})
	}

	for _, made := range created {
		made.End().AssertOK()
	}

	heavy := newID("chat")
	s.Owner().Call("chats.create", params{"id": heavy, "folder": folder}).AssertOK()

	whole := 0

	for range 40 {
		whole += heavyTurn(s, c, heavy, c.between(6, 14), folder)
	}

	listed := s.Owner().Watch("chats.watch", params{}).Next().Raw("")
	read := s.Owner().Call("chats.read", params{"chat": heavy}).JSON().Raw("")

	t.Logf("chats.watch %6.1f KB (deflated %5.1f KB)", float64(len(listed))/1024, float64(deflated(listed))/1024)
	t.Logf("chats.read       %6.1f KB (deflated %5.1f KB)", float64(len(read))/1024, float64(deflated(read))/1024)
	t.Logf("text written     %6.1f KB", float64(whole)/1024)

	if total := len(listed) + len(read); total > 300_000 {
		t.Errorf("opening the app and the chat takes %d bytes, want at most 300,000", total)
	}

	if len(read)*5 > whole {
		t.Errorf("the chat's view is %d bytes of the %d bytes of text its entries hold, want at most a fifth", len(read), whole)
	}
}

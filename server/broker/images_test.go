package broker_test

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/extensiontest"
)

type imagePart struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Path string `json:"path"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

type imageResult struct {
	Outcome string      `json:"outcome"`
	Parts   []imagePart `json:"parts"`
}

func (r imageResult) text() string {
	var said []string
	for _, part := range r.Parts {
		if part.Type == "text" {
			said = append(said, part.Text)
		}
	}
	return strings.Join(said, "\n\n")
}

func (r imageResult) images() []imagePart {
	var kept []imagePart
	for _, part := range r.Parts {
		if part.Type == "file" {
			kept = append(kept, part)
		}
	}
	return kept
}

func pngOf(t *testing.T, width, height int) []byte {
	t.Helper()
	drawn := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			drawn.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: uint8(x ^ y), A: 255})
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, drawn); err != nil {
		t.Fatal(err)
	}
	return encoded.Bytes()
}

func served(t *testing.T, app *nytetest.App, chat, path string) (int, string, []byte) {
	t.Helper()
	query := url.Values{"chat": {chat}, "path": {path}}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/attachments?"+query.Encode(), nil)
	if err != nil {
		t.Fatal(err)
	}
	client := connections.Client(app.Owner().Socket())
	defer client.CloseIdleConnections()
	answer, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer answer.Body.Close()
	body, err := io.ReadAll(answer.Body)
	if err != nil {
		t.Fatal(err)
	}
	return answer.StatusCode, answer.Header.Get("Content-Type"), body
}

func shots(app *nytetest.App, answer func(*extensiontest.Call) any) *extensiontest.Extension {
	input := params{"type": "object", "properties": params{}}
	return extensiontest.Register(app, params{"name": "shots", "tools": []params{
		{"name": "shot", "title": "Screenshot", "description": "Take a screenshot.", "input": input},
		{"name": "script", "title": "Script", "kind": "script", "description": "Run a script.", "input": input},
	}}).Respond("shot", answer)
}

func TestAnImageAToolReturnsReachesTheModelAndTheOwner(t *testing.T) {
	t.Parallel()
	s := connect(t)
	shot, detail := pngOf(t, 40, 30), pngOf(t, 4, 4)
	shots(s.app, func(*extensiontest.Call) any {
		return params{"output": "Took a screenshot.", "images": []params{
			{"data": base64.StdEncoding.EncodeToString(shot), "name": "page.png"},
			{"data": base64.StdEncoding.EncodeToString(detail), "name": "detail.png"},
		}}
	})

	made := s.start("look at the page", params{})
	made.makes(enginetest.ToolCall("c1", "shot", params{}))
	saved := made.call().End().Decode[imageResult]("entry.message")
	kept := saved.images()
	if saved.Outcome != "ok" || saved.text() != "Took a screenshot." || len(kept) != 2 || kept[1].Name != "detail.png" {
		t.Fatalf("the call answered %s with %+v, want ok, its text and both images in order", saved.Outcome, saved.Parts)
	}
	image := kept[0]
	if image.Name != "page.png" || image.Mime != "image/png" || image.Size != int64(len(shot)) || image.Text != "" || !strings.HasPrefix(image.Path, filepath.Join(s.app.Home(), "attachments", made.Chat)+string(filepath.Separator)) {
		t.Errorf("the image is kept as %+v, want page.png, image/png, %d bytes, unscaled, under the chat's attachments", image, len(shot))
	}

	status, kind, body := served(t, s.app, made.Chat, image.Path)
	if status != http.StatusOK || kind != "image/png" || !bytes.Equal(body, shot) {
		t.Errorf("the attachments path answered %d %s with %d bytes, want 200 image/png with the %d bytes the tool returned", status, kind, len(body), len(shot))
	}

	turn := made.read().Turns[0].ID
	s.owner.Call("work.list", params{"chat": made.Chat, "turn": turn}).JSON().
		Count("steps", 1).
		Count("steps.0.images", 2).
		Equals("steps.0.images.0", params{"path": image.Path, "name": "page.png", "mime": "image/png", "size": len(shot)})
	s.owner.Call("work.list", params{"chat": made.Chat, "turn": turn, "brief": true}).JSON().
		Count("steps", 1).
		Equals("steps.0.outcome", "ok").
		Missing("steps.0.images")

	made.Reply("It shows the page.")
	made.Finish()
	s.owner.Call("chats.send", params{"chat": made.Chat, "id": nytetest.NewID("entry"), "text": "and now?"}).AssertOK()
	next := s.next()
	results := 0
	next.Each("history", func(entry *nytetest.JSON) {
		if entry.String("message.role") == "tool" {
			results++
			entry.Count("message.parts", 3).
				Equals("message.parts.1", params{"type": "file", "path": image.Path, "name": "page.png", "mime": "image/png", "size": len(shot)}).
				Equals("message.parts.2.path", kept[1].Path)
		}
	})
	if results != 1 {
		t.Errorf("the next run's history holds %d tool results, want the one with the images", results)
	}
	read := next.Call("runs.attachment", params{"path": image.Path}).JSON().Equals("mime", "image/png").String("base64")
	if read != base64.StdEncoding.EncodeToString(shot) {
		t.Errorf("runs.attachment read %d base64 bytes of the image, want the %d bytes the tool returned", len(read), len(shot))
	}
	next.Finish()

	then := time.Now().Add(-8 * 24 * time.Hour)
	for _, old := range kept {
		if err := os.Chtimes(old.Path, then, then); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.app.Server().Maintain(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, old := range kept {
		if _, err := os.Stat(old.Path); err != nil {
			t.Errorf("maintenance removed %s, an image a chat's tool result carries: %v", old.Name, err)
		}
	}
}

func TestAToolResultSaysWhichImagesItLeftOut(t *testing.T) {
	t.Parallel()
	small := base64.StdEncoding.EncodeToString(pngOf(t, 4, 4))
	cases := []struct {
		name   string
		images []params
		kept   int
		says   string
	}{
		{name: "an image that isn't base64", images: []params{{"data": "not base64!"}}, says: "[An image the tool returned was left out: illegal base64 data at input byte 3.]"},
		{name: "bytes that aren't an image", images: []params{{"data": base64.StdEncoding.EncodeToString([]byte("just text"))}}, says: "[An image the tool returned was left out: it isn't a PNG, JPEG, GIF or WebP image.]"},
		{name: "a PNG that can't be read", images: []params{{"data": base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"))}}, says: "[An image the tool returned was left out: it can't be read as image/png: unexpected EOF.]"},
		{name: "images past eight", images: func() []params {
			many := make([]params, 9)
			for i := range many {
				many[i] = params{"data": small}
			}
			return many
		}(), kept: 8, says: "[An image the tool returned was left out: a result carries at most 8 images.]"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			s := connect(t)
			shots(s.app, func(*extensiontest.Call) any { return params{"output": "Done.", "images": c.images} })
			made := s.start("go", params{})
			made.makes(enginetest.ToolCall("c1", "shot", params{}))
			saved := made.call().End().Decode[imageResult]("entry.message")
			if want := "Done.\n\n" + c.says; saved.Outcome != "ok" || saved.text() != want || len(saved.images()) != c.kept {
				t.Errorf("the call answered %s with %q and %d images, want ok with %q and %d", saved.Outcome, saved.text(), len(saved.images()), want, c.kept)
			}
		})
	}
}

func TestAnImageACallInsideAnotherReturnsGoesWithItsParentsResult(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	shot := pngOf(t, 8, 8)
	ext := shots(app, func(*extensiontest.Call) any {
		return params{"output": "", "images": []params{{"data": base64.StdEncoding.EncodeToString(shot)}}}
	})
	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", params{"id": chat}).AssertOK()
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	run := enginetest.New(app).Claim()
	run.Append(enginetest.ToolCall("c1", "script", params{})).AssertOK()
	called := run.Watch("tools.call", params{"call": "c1"})
	script := ext.Await("script")

	ext.Client().Call("tools.nest", params{"run": run.ID, "parent": "c1", "name": "shot", "input": params{}}).JSON().
		Equals("outcome", "ok").
		Equals("output", "[The image goes to the model with the result of the call this one ran inside.]")
	script.Answer(params{"output": "Took it."})

	saved := called.End().Decode[imageResult]("entry.message")
	if kept := saved.images(); saved.text() != "Took it." || len(kept) != 1 || kept[0].Name != "image.png" || kept[0].Size != int64(len(shot)) {
		t.Errorf("the script's result is %+v, want its text and the image its call returned, image.png of %d bytes", saved.Parts, len(shot))
	}
}

func TestReadShowsAnImage(t *testing.T) {
	t.Parallel()
	folder := realTempDir(t)
	small, wide := pngOf(t, 20, 10), pngOf(t, 3000, 1000)
	write(t, folder, map[string]string{"shot.png": string(small), "wide.png": string(wide), "broken.png": "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", "data.bin": "\x00\x01\x02"})

	cases := []struct {
		name    string
		path    string
		outcome string
		says    string
		image   imagePart
	}{
		{name: "an image comes back as itself", path: "shot.png", outcome: "ok", says: fmt.Sprintf("shot.png is an image, image/png, %d bytes.", len(small)), image: imagePart{Type: "file", Name: "shot.png", Mime: "image/png", Size: int64(len(small))}},
		{name: "a wide image is scaled to fit and says how", path: "wide.png", outcome: "ok", says: fmt.Sprintf("wide.png is an image, image/png, %d bytes.", len(wide)), image: imagePart{Type: "file", Name: "wide.png", Mime: "image/png", Text: "Scaled from 3000x1000 to 2000x667; multiply its coordinates by 1.50 to map them to the original."}},
		{name: "an image that can't be read is an error", path: "broken.png", outcome: "error", says: "broken.png is an image, image/png, that can't be shown: it can't be read as image/png: unexpected EOF."},
		{name: "another binary file is refused", path: "data.bin", outcome: "error", says: "data.bin is not text: it is 3 bytes of binary data, and read shows only text."},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			saved := calling(t, folder, "read", params{"path": c.path}).call().End().Decode[imageResult]("entry.message")
			if saved.Outcome != c.outcome || saved.text() != c.says {
				t.Errorf("read %s answered %s with %q, want %s with %q", c.path, saved.Outcome, saved.text(), c.outcome, c.says)
			}
			kept := saved.images()
			if c.image.Type == "" {
				if len(kept) != 0 {
					t.Errorf("read %s kept the images %+v, want none", c.path, kept)
				}
				return
			}
			if len(kept) != 1 {
				t.Fatalf("read %s kept %+v, want one image", c.path, kept)
			}
			got := kept[0]
			if c.image.Size == 0 {
				c.image.Size = got.Size
			}
			c.image.Path = got.Path
			if got != c.image {
				t.Errorf("read %s kept %+v, want %+v", c.path, got, c.image)
			}
			data, err := os.ReadFile(got.Path)
			if err != nil {
				t.Fatal(err)
			}
			shape, _, err := image.DecodeConfig(bytes.NewReader(data))
			if err != nil || shape.Width > 2000 || shape.Height > 2000 {
				t.Errorf("read %s kept an image of %dx%d (%v), want one that fits 2000 a side", c.path, shape.Width, shape.Height, err)
			}
		})
	}
}

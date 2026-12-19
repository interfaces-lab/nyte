package connections_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"os"
	"slices"
	"testing"

	"github.com/coder/websocket"
	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
)

// transcript is one conversation in testdata/frames.json: every text frame
// each side sends, in order. The SDK's client test plays the same
// conversations from the server's side.
type transcript struct {
	Name   string   `json:"name"`
	Serve  []string `json:"serve"`
	Only   string   `json:"only"`
	Frames []struct {
		Client jsontext.Value `json:"client"`
		Server jsontext.Value `json:"server"`
	} `json:"frames"`
}

func transcripts(t *testing.T) []transcript {
	t.Helper()
	raw, err := os.ReadFile("testdata/frames.json")
	if err != nil {
		t.Fatal(err)
	}
	var all []transcript
	if err := json.Unmarshal(raw, &all); err != nil {
		t.Fatal(err)
	}
	return all
}

func compact(t *testing.T, frame jsontext.Value) string {
	t.Helper()
	frame = frame.Clone()
	if err := frame.Compact(); err != nil {
		t.Fatal(err)
	}
	return string(frame)
}

func transcriptRegistry() []api.Method {
	service, say := echoService()
	ask := func(ctx context.Context, _ api.Owner, p text) (text, error) {
		return say.Call(ctx, p, func(text) error { return nil })
	}
	return []api.Method{
		api.Define("test.echo", "Say it back.", echo),
		api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait),
		api.Define("test.ask", "Ask the connection serving echo to say it.", ask),
		api.Define("test.none", "Take nothing and answer with nothing.", func(context.Context, api.Owner, api.None) (api.None, error) { return api.None{}, nil }),
		service.Method(),
	}
}

func TestTheServerSpeaksEveryTranscript(t *testing.T) {
	t.Parallel()

	for _, c := range transcripts(t) {
		if c.Only == "client" {
			continue
		}
		t.Run(c.Name, func(t *testing.T) {
			t.Parallel()
			// Each has its own server: the latest connection serving a
			// service is the one called.
			socket, _ := serve(t, transcriptRegistry()...)
			conn := dial(t, socket, c.Serve...)
			for _, step := range c.Frames {
				if step.Client != nil {
					send(t, conn, websocket.MessageText, compact(t, step.Client))
					continue
				}
				ctx, cancel := context.WithTimeout(t.Context(), within)
				kind, got, err := conn.Read(ctx)
				cancel()
				if err != nil {
					t.Fatalf("waiting for %s, the connection ended: %s", step.Server, closeReason(err))
				}
				if want := compact(t, step.Server); kind != websocket.MessageText || string(got) != want {
					t.Fatalf("the server sent\n%s\nwant\n%s", got, want)
				}
			}

			// A last call's response must come next: any frame the
			// transcript doesn't name would arrive before it.
			send(t, conn, websocket.MessageText, `{"type":"request","id":"last","method":"test.echo","params":{"text":"last"}}`)
			if got, want := next(t, conn), `response last {"text":"last"}`; got != want {
				t.Fatalf("after the transcript, the server sent %s, want only %s", got, want)
			}
		})
	}
}

func TestEveryTranscriptFrameFitsTheManifest(t *testing.T) {
	t.Parallel()

	manifest := api.NewRegistry(transcriptRegistry()...).Manifest()
	frames, err := (&jsonschema.Schema{Defs: manifest.Defs, OneOf: manifest.Frames}).Resolve(nil)
	if err != nil {
		t.Fatal(err)
	}
	known := []api.FrameType{api.FrameRequest, api.FrameCancel, api.FrameEvent, api.FrameResponse}

	for _, c := range transcripts(t) {
		for _, step := range c.Frames {
			frame := step.Client
			if frame == nil {
				frame = step.Server
			}
			var instance map[string]any
			if err := json.Unmarshal(frame, &instance); err != nil {
				t.Fatalf("%s: %v", c.Name, err)
			}
			if kind, _ := instance["type"].(string); !slices.Contains(known, api.FrameType(kind)) {
				continue
			}
			if err := frames.Validate(instance); err != nil {
				t.Errorf("%s: %s doesn't fit the manifest's frames: %v", c.Name, compact(t, frame), err)
			}
		}
	}
}

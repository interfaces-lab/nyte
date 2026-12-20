package canvas_test

import (
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/modules/canvas"
)

type params = nytetest.Params

// drawing is a server with a run going in a chat, where the engine draws
// canvases for that run.
type drawing struct {
	app     *nytetest.App
	claimed *enginetest.Run
	chat    id.Chat
	run     id.Run
}

func newDrawing(t *testing.T) drawing {
	t.Helper()

	app := nytetest.New(t)
	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", params{"id": chat}).AssertOK()
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "chart it"}).AssertOK()
	run := enginetest.New(app).Claim()

	var d drawing
	if err := errors.Join(d.chat.UnmarshalText([]byte(run.Chat)), d.run.UnmarshalText([]byte(run.ID))); err != nil {
		t.Fatal(err)
	}
	d.app, d.claimed = app, run
	return d
}

// client serves canvas, answering every draw with answer, and hands over what
// it was asked to draw.
func (d drawing) client(answer canvas.ClientRenderResult) <-chan canvas.ClientRenderParams {
	asked := make(chan canvas.ClientRenderParams, 4)
	client := d.app.Owner().Serve(func(_ context.Context, method string, raw jsontext.Value, _ func(any) error) (any, error) {
		var got canvas.ClientRenderParams
		if err := json.Unmarshal(raw, &got); err != nil || method != "canvas.render" {
			return nil, errors.Join(err, errors.New("unexpected callback "+method))
		}
		asked <- got
		return answer, nil
	}, "canvas")
	client.Call("server.version", nil).AssertOK()
	return asked
}

func (d drawing) render(call, source string, files map[string]string, replace string) canvas.RenderResult {
	return d.app.Engine().Call("canvas.render", canvas.RenderParams{Chat: d.chat, Run: d.run, Call: call, Title: "Revenue", Source: source, Files: files, Height: 320, Canvas: replace}).Decode[canvas.RenderResult]("")
}

func (d drawing) kept() []canvas.View {
	watch := d.app.Owner().Watch("canvas.watch", params{"chat": d.chat})
	defer watch.Cancel()
	return watch.Next().Decode[[]canvas.View]("canvases")
}

func (d drawing) read(canvasID string) canvas.Drawn {
	return d.app.Owner().Call("canvas.read", params{"chat": d.chat, "canvas": canvasID}).Decode[canvas.Drawn]("")
}

const view = `export default function View() { return <div>ok</div>; }`

func TestTSXIsCompiledOnTheServerDrawnByTheClientAndKeptAtItsCall(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	asked := d.client(canvas.ClientRenderResult{Height: 212})

	answer := d.render("call_1", `
import { useState } from "react";
import { Card, Stat } from "nyte/canvas";

interface Metric { label: string; count: number }

export default function Dashboard() {
  const [metric] = useState<Metric>({ label: "Requests", count: 42 });
  return <Card title="Overview"><Stat label={metric.label} value={metric.count} /></Card>;
}
`, nil, "")
	if !strings.HasPrefix(answer.Canvas, "cv_") || len(answer.Errors) != 0 {
		t.Fatalf("canvas.render = %+v, want a new canvas without errors", answer)
	}
	got := <-asked
	if got.Chat != d.chat || got.Run != d.run || got.Call != "call_1" || got.Title != "Revenue" || got.Height != 320 || got.Canvas != answer.Canvas || got.Runtime != 1 {
		t.Errorf("the client was asked to draw %+v", got)
	}
	for _, want := range []string{"globalThis.__nyteCanvas.react", "globalThis.__nyteCanvas.jsxRuntime", "globalThis.__nyteCanvas.kit", "export"} {
		if !strings.Contains(got.Code, want) {
			t.Errorf("compiled code is missing %s:\n%s", want, got.Code)
		}
	}
	if strings.Contains(got.Code, "interface Metric") || strings.Contains(got.Code, "useState<Metric>") {
		t.Errorf("compiled code still holds TypeScript:\n%s", got.Code)
	}

	want := canvas.View{Canvas: answer.Canvas, Call: "call_1", Title: "Revenue", Runtime: 1, Height: 212, Version: 1, Latest: 1}
	if kept := d.kept(); !slices.Equal(kept, []canvas.View{want}) {
		t.Errorf("canvas.watch = %+v, want %+v, at the height the client drew it", kept, want)
	}
	if read := d.read(answer.Canvas); read.View != want || read.Code != got.Code {
		t.Errorf("canvas.read = %+v, want the code the client drew", read.View)
	}
}

func TestDrawingAgainByIDReplacesTheCanvasWhereItWasFirstDrawn(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	d.client(canvas.ClientRenderResult{})

	watch := d.app.Owner().Watch("canvas.watch", params{"chat": d.chat})
	defer watch.Cancel()
	watch.Next().Count("canvases", 0)

	first := d.render("call_1", view, nil, "")
	watch.Next().Equals("canvases.0.revision", 1)

	again := d.render("call_2", `export default function View() { return <div>replaced</div>; }`, nil, first.Canvas)
	if again.Canvas != first.Canvas || len(again.Errors) != 0 {
		t.Fatalf("replacing answered %+v, want canvas %s without errors", again, first.Canvas)
	}
	watch.Next().Count("canvases", 1).Equals("canvases.0.canvas", first.Canvas).Equals("canvases.0.call", "call_1").Equals("canvases.0.revision", 2)
	if read := d.read(first.Canvas); !strings.Contains(read.Code, "replaced") {
		t.Errorf("canvas.read after replacing = %s, want the new code", read.Code)
	}

	missing := d.render("call_3", view, nil, "cv_gone")
	if len(missing.Errors) != 1 || !strings.Contains(missing.Errors[0], "no canvas cv_gone") {
		t.Errorf("replacing a canvas the chat doesn't have answered %+v, want an error naming it", missing)
	}
	if kept := d.kept(); len(kept) != 1 {
		t.Errorf("canvas.watch = %+v, want only the first canvas", kept)
	}
}

func TestWhatFailsToRenderGoesBackToTheModelAndTheCanvasStaysToBeFixed(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	d.client(canvas.ClientRenderResult{Errors: []string{"ReferenceError: rows is not defined (main.tsx:3)"}})

	answer := d.render("call_1", view, nil, "")
	if answer.Canvas == "" || !slices.Equal(answer.Errors, []string{"ReferenceError: rows is not defined (main.tsx:3)"}) {
		t.Fatalf("canvas.render = %+v, want the client's error with the canvas's ID", answer)
	}
	if kept := d.kept(); len(kept) != 1 || kept[0].Canvas != answer.Canvas || kept[0].Height != 320 {
		t.Errorf("canvas.watch = %+v, want the canvas kept at the height asked for", kept)
	}
}

func TestACanvasIsKeptUncheckedWhenNoClientServesCanvas(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)

	answer := d.render("call_1", view, nil, "")
	if answer.Canvas == "" || len(answer.Errors) != 0 {
		t.Fatalf("canvas.render = %+v, want it kept without errors", answer)
	}
	if read := d.read(answer.Canvas); read.Call != "call_1" || read.Code == "" {
		t.Errorf("canvas.read = %+v, want the compiled canvas at call_1", read.View)
	}
}

func TestACanvasForAChatThatDoesNotExistIsRefused(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)

	missing := nytetest.NewID("chat")
	d.app.Engine().Call("canvas.render", params{"chat": missing, "run": d.run, "call": "call_1", "title": "Revenue", "source": view}).AssertCode(api.CodeNotFound)
	d.app.Owner().Call("canvas.read", params{"chat": missing, "canvas": "cv_missing"}).AssertCode(api.CodeNotFound)
}

func TestModulesImportEachOtherAndLibrariesLoadOnRuntime2(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	asked := d.client(canvas.ClientRenderResult{})

	answer := d.render("call_1", `
import Widget from "./sub/widget";
import { points } from "./data.js";
export default function Scene() { return <Widget values={points} />; }
`, map[string]string{
		"data.ts":   `export const points: number[] = [10, 25, 50, 100];`,
		"shared.ts": `export const scaleFactor = 2;`,
		"sub/nested/index.tsx": `
import { Vector3 } from "three";
export function makeOrigin() { return new Vector3(0, 0, 0); }
`,
		"sub/widget.tsx": `
import { Vector3 } from "three";
import { scaleFactor } from "../shared";
import { makeOrigin } from "./nested";
export default function Widget({ values }: { values: number[] }) {
  return <div>{new Vector3(values[0], 2, 3).add(makeOrigin()).multiplyScalar(scaleFactor).x}</div>;
}
`,
	}, "")
	if len(answer.Errors) != 0 {
		t.Fatalf("canvas.render = %+v, want it drawn", answer)
	}
	drawn := <-asked
	code := drawn.Code
	if drawn.Runtime != 2 || !strings.Contains(code, `globalThis.__nyteCanvas.library("three")`) || !strings.Contains(code, "10, 25, 50, 100") {
		t.Errorf("runtime %d, code:\n%s\nwant runtime 2 loading three, with data.ts bundled", drawn.Runtime, code)
	}
	if strings.Contains(code, "TorusKnotGeometry") {
		t.Error("the bundle kept three's unused exports")
	}

	_, mapped, _ := strings.Cut(code, "//# sourceMappingURL=data:application/json;base64,")
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(mapped))
	if err != nil {
		t.Fatal(err)
	}
	var sourceMap struct {
		Sources        []string `json:"sources"`
		SourcesContent []string `json:"sourcesContent"`
	}
	if err := json.Unmarshal(raw, &sourceMap); err != nil {
		t.Fatal(err)
	}
	if sourceMap.SourcesContent != nil || !slices.ContainsFunc(sourceMap.Sources, func(s string) bool { return strings.HasSuffix(s, "sub/widget.tsx") }) {
		t.Errorf("inline source map = %s, want sources naming the modules and no sourcesContent", raw)
	}
}

func TestWhatFailsToCompileGoesBackToTheModelWithoutAClientAndKeepsNothing(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	asked := d.client(canvas.ClientRenderResult{})
	kept := d.render("call_0", view, nil, "")
	<-asked

	for _, tc := range []struct {
		source  string
		files   map[string]string
		replace string
		want    string
	}{
		{source: `import fs from "fs"; export default function Bad() { return <div>{String(fs)}</div>; }`, want: `main.tsx:1:15: import "fs" is not allowed`},
		{source: `import Bad from "./broken"; export default function App() { return <Bad />; }`, files: map[string]string{"broken.tsx": `export default function Bad() { return <div>unclosed; }`}, want: "broken.tsx:1:"},
		{source: `export function NamedOnly() { return <div>hi</div>; }`, want: "must export a default"},
		{source: `import x from "../outside"; export default function Bad() { return <div>{x}</div>; }`, want: "cannot resolve"},
		{source: `export function NamedOnly() { return <div>hi</div>; }`, replace: kept.Canvas, want: "must export a default"},
	} {
		answer := d.render("call_1", tc.source, tc.files, tc.replace)
		if answer.Canvas != tc.replace || len(answer.Errors) == 0 || !strings.Contains(answer.Errors[0], tc.want) {
			t.Errorf("canvas.render of %q = %+v, want errors with %q", tc.source, answer, tc.want)
		}
	}
	select {
	case drawn := <-asked:
		t.Errorf("the client was asked to draw %s after compile errors", drawn.Canvas)
	default:
	}
	if views := d.kept(); len(views) != 1 || views[0].Version != 1 {
		t.Errorf("canvas.watch = %+v, want only the canvas drawn first, unchanged", views)
	}
}

func TestADeletedChatTakesItsCanvasesAndAForkedChatKeepsThem(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	answer := d.render("call_1", view, nil, "")
	d.claimed.Finish()

	forked := nytetest.NewID("chat")
	d.app.Owner().Call("chats.fork", params{"chat": d.chat, "id": forked}).AssertOK()
	d.app.Owner().Call("canvas.read", params{"chat": forked, "canvas": answer.Canvas}).JSON().Equals("call", "call_1")

	d.app.Owner().Call("chats.delete", params{"chat": d.chat}).AssertOK()
	d.app.Owner().Call("canvas.read", params{"chat": d.chat, "canvas": answer.Canvas}).AssertCode(api.CodeNotFound)
	d.app.Owner().Call("canvas.read", params{"chat": forked, "canvas": answer.Canvas}).AssertOK()
}

func TestAPreviewIsDrawnByTheClientAndHandedBackWithoutKeepingTheCanvas(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)
	drawn := canvas.Preview{
		Image:    base64.StdEncoding.EncodeToString([]byte("\x89PNG")),
		Heights:  canvas.PreviewHeights{Chat: 212, Phone: 380},
		Errors:   []canvas.PreviewError{{Phase: "render", Message: "TypeError: x is undefined"}},
		Console:  []canvas.PreviewLog{{Level: "warn", Text: "no icon named spark"}},
		Findings: []canvas.LayoutFinding{{Rule: "overflow", Component: "Table", At: "main.tsx:4:10", Measured: 812, Floor: 808, Message: "Table is 4 px wider than the canvas", Fix: "let it scroll", Widths: []int{358}}},
	}
	asked := make(chan canvas.ClientPreviewParams, 1)
	client := d.app.Owner().Serve(func(_ context.Context, method string, raw jsontext.Value, _ func(any) error) (any, error) {
		var got canvas.ClientPreviewParams
		if err := json.Unmarshal(raw, &got); err != nil || method != "canvas.preview" {
			return nil, errors.Join(err, errors.New("unexpected callback "+method))
		}
		asked <- got
		return canvas.ClientPreviewResult{Preview: drawn}, nil
	}, "canvas")
	client.Call("server.version", nil).AssertOK()

	answer := d.app.Engine().Call("canvas.preview", canvas.PreviewParams{Chat: d.chat, Run: d.run, Source: view, Theme: "dark"}).Decode[canvas.PreviewResult]("")
	got := <-asked
	if got.Chat != d.chat || got.Run != d.run || got.Theme != "dark" || got.Runtime != 1 || !strings.Contains(got.Code, "globalThis.__nyteCanvas.jsxRuntime") {
		t.Errorf("the client was asked to preview %+v", got)
	}
	if answer.Preview == nil || len(answer.Errors) != 0 || answer.Unavailable != "" {
		t.Fatalf("canvas.preview = %+v, want what the client drew", answer)
	}
	want, _ := json.Marshal(drawn)
	if have, _ := json.Marshal(answer.Preview); string(have) != string(want) {
		t.Errorf("canvas.preview handed back %s, want %s", have, want)
	}
	if kept := d.kept(); len(kept) != 0 {
		t.Errorf("canvas.watch = %+v after a preview, want no canvas kept", kept)
	}
}

func TestAPreviewSaysWhyWhenItCantBeDrawn(t *testing.T) {
	t.Parallel()
	d := newDrawing(t)

	broken := d.app.Engine().Call("canvas.preview", canvas.PreviewParams{Chat: d.chat, Run: d.run, Source: "export default function View( { return <div/>; }"}).Decode[canvas.PreviewResult]("")
	if len(broken.Errors) == 0 || broken.Preview != nil || broken.Unavailable != "" {
		t.Errorf("canvas.preview of TSX that doesn't compile = %+v, want its errors", broken)
	}

	alone := d.app.Engine().Call("canvas.preview", canvas.PreviewParams{Chat: d.chat, Run: d.run, Source: view}).Decode[canvas.PreviewResult]("")
	if alone.Unavailable == "" || alone.Preview != nil {
		t.Errorf("canvas.preview with no client serving canvas = %+v, want why it can't be drawn", alone)
	}

	client := d.app.Owner().Serve(func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
		return nil, errors.New("this window can't capture canvases")
	}, "canvas")
	client.Call("server.version", nil).AssertOK()
	refused := d.app.Engine().Call("canvas.preview", canvas.PreviewParams{Chat: d.chat, Run: d.run, Source: view}).Decode[canvas.PreviewResult]("")
	if !strings.Contains(refused.Unavailable, "can't capture canvases") || refused.Preview != nil {
		t.Errorf("canvas.preview from a client that can't capture = %+v, want its reason", refused)
	}

	d.app.Engine().Call("canvas.preview", canvas.PreviewParams{Chat: d.chat, Run: d.run, Source: view, Theme: "sepia"}).AssertCode(api.CodeBadRequest)
}

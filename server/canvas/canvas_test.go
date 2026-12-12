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
	"github.com/interfaces-lab/nyte/server/canvas"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

// draw has the engine render p with a client serving canvas, and answers with
// what the client was asked to draw, if anything, and the engine's answer.
func draw(t *testing.T, p canvas.RenderParams) (drawn []canvas.ClientRenderParams, answer canvas.RenderResult) {
	t.Helper()

	app := nytetest.New(t)
	asked := make(chan canvas.ClientRenderParams, 1)
	client := app.Owner().Serve(func(_ context.Context, method string, raw jsontext.Value, _ func(any) error) (any, error) {
		var got canvas.ClientRenderParams
		if err := json.Unmarshal(raw, &got); err != nil || method != "canvas.render" {
			return nil, errors.Join(err, errors.New("unexpected callback "+method))
		}
		asked <- got
		return canvas.RenderResult{Canvas: "cv_1"}, nil
	}, "canvas")
	client.Call("server.version", nil).AssertOK()

	answer = app.Engine().Call("canvas.render", p).Decode[canvas.RenderResult]("")
	select {
	case got := <-asked:
		drawn = append(drawn, got)
	default:
	}
	return drawn, answer
}

func render(source string, files map[string]string) canvas.RenderParams {
	return canvas.RenderParams{Chat: id.NewChat(), Run: id.NewRun(), Call: "call_1", Title: "Revenue", Source: source, Files: files, Height: 320, Canvas: "cv_prev"}
}

func TestTSXIsCompiledOnTheServerAndDrawnByTheClient(t *testing.T) {
	t.Parallel()

	p := render(`
import { useState } from "react";
import { Card, Stat } from "nyte/canvas";

interface Metric { label: string; count: number }

export default function Dashboard() {
  const [metric] = useState<Metric>({ label: "Requests", count: 42 });
  return <Card title="Overview"><Stat label={metric.label} value={metric.count} /></Card>;
}
`, nil)
	drawn, answer := draw(t, p)
	if answer.Canvas != "cv_1" || len(answer.Errors) != 0 || len(drawn) != 1 {
		t.Fatalf("canvas.render = %+v after %d draws, want cv_1 drawn once", answer, len(drawn))
	}
	got := drawn[0]
	if got.Chat != p.Chat || got.Run != p.Run || got.Call != "call_1" || got.Title != "Revenue" || got.Height != 320 || got.Canvas != "cv_prev" || got.Runtime != 1 {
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
}

func TestModulesImportEachOtherAndLibrariesLoadOnRuntime2(t *testing.T) {
	t.Parallel()

	drawn, answer := draw(t, render(`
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
	}))
	if len(answer.Errors) != 0 || len(drawn) != 1 {
		t.Fatalf("canvas.render = %+v after %d draws, want it drawn", answer, len(drawn))
	}
	code := drawn[0].Code
	if drawn[0].Runtime != 2 || !strings.Contains(code, `globalThis.__nyteCanvas.library("three")`) || !strings.Contains(code, "10, 25, 50, 100") {
		t.Errorf("runtime %d, code:\n%s\nwant runtime 2 loading three, with data.ts bundled", drawn[0].Runtime, code)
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

func TestWhatFailsToCompileGoesBackToTheModelWithoutAClient(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		source string
		files  map[string]string
		want   string
	}{
		{source: `import fs from "fs"; export default function Bad() { return <div>{String(fs)}</div>; }`, want: `main.tsx:1:15: import "fs" is not allowed`},
		{source: `import Bad from "./broken"; export default function App() { return <Bad />; }`, files: map[string]string{"broken.tsx": `export default function Bad() { return <div>unclosed; }`}, want: "broken.tsx:1:"},
		{source: `export function NamedOnly() { return <div>hi</div>; }`, want: "must export a default"},
		{source: `import x from "../outside"; export default function Bad() { return <div>{x}</div>; }`, want: "cannot resolve"},
	} {
		drawn, answer := draw(t, render(tc.source, tc.files))
		if answer.Canvas != "cv_prev" || len(answer.Errors) == 0 || !strings.Contains(answer.Errors[0], tc.want) || len(drawn) != 0 {
			t.Errorf("canvas.render of %q = %+v after %d draws, want errors with %q and no draw", tc.source, answer, len(drawn), tc.want)
		}
	}
}

func TestDrawingWithNoClientServingCanvasIsAConflict(t *testing.T) {
	t.Parallel()

	nytetest.New(t).Engine().Call("canvas.render", render(`export default function View() { return <div>ok</div>; }`, nil)).AssertCode(api.CodeConflict)
}

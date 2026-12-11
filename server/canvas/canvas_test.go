package canvas_test

import (
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/canvas"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/id"
)

const dialWithin = 10 * time.Second

func startServer(t *testing.T, compiler *canvas.Compiler) (ownerSock, engineSock string) {
	t.Helper()

	dir, err := os.MkdirTemp("/tmp", "nyte-canvas-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })

	ownerSock = filepath.Join(dir, "owner.sock")
	engineSock = filepath.Join(dir, "engine.sock")

	ctx, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(
			ctx,
			api.NewRegistry(compiler.Methods()...),
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: ownerSock, Admit: connections.Owner},
			connections.Socket{Path: engineSock, Admit: connections.Engine},
		)
	}()

	t.Cleanup(func() {
		stop()
		if serveErr := <-served; serveErr != nil {
			t.Errorf("server stopped with %v", serveErr)
		}
	})

	return ownerSock, engineSock
}

func dialClient(t *testing.T, socket string) *client.Client {
	t.Helper()

	return dialServing(t, socket, nil)
}

func dialServing(t *testing.T, socket string, answer client.Answer, services ...string) *client.Client {
	t.Helper()

	for deadline := time.Now().Add(dialWithin); ; time.Sleep(time.Millisecond) {
		c, err := client.DialServing(t.Context(), socket, answer, services...)
		if err == nil {
			t.Cleanup(func() { _ = c.Close() })

			return c
		}

		if time.Now().After(deadline) {
			t.Fatalf("server never accepted connection on %s: %v", socket, err)
		}
	}
}

// syncServing ensures the server has entered the session read loop (and thus
// completed offer.Serve for this connection) before returning.
func syncServing(t *testing.T, c *client.Client) {
	t.Helper()

	var res canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: ""}, &res); err != nil {
		t.Fatalf("sync serving connection: %v", err)
	}
}

func TestCompileSingleFileTSX(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	source := `
import { useState } from "react";
import { Card, Stat, Text } from "nyte/canvas";

interface Metric {
  label: string;
  count: number;
}

export default function Dashboard() {
  const [metric] = useState<Metric>({ label: "Requests", count: 42 });
  return (
    <Card title="Overview">
      <Stat label={metric.label} value={metric.count} />
      <Text>Healthy</Text>
    </Card>
  );
}
`

	var res canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: source}, &res); err != nil {
		t.Fatalf("canvas.compile failed: %v", err)
	}

	if len(res.Errors) != 0 {
		t.Fatalf("unexpected compile errors: %+v", res.Errors)
	}
	if res.Runtime != 1 {
		t.Errorf("runtime = %d, want 1", res.Runtime)
	}
	if len(res.Hash) != 64 {
		t.Errorf("hash = %q (len %d), want 64-char SHA-256 hex", res.Hash, len(res.Hash))
	}
	if !strings.Contains(res.Code, "globalThis.__nyteCanvas.react") {
		t.Errorf("compiled code missing globalThis.__nyteCanvas.react:\n%s", res.Code)
	}
	if !strings.Contains(res.Code, "globalThis.__nyteCanvas.jsxRuntime") {
		t.Errorf("compiled code missing globalThis.__nyteCanvas.jsxRuntime:\n%s", res.Code)
	}
	if !strings.Contains(res.Code, "globalThis.__nyteCanvas.kit") {
		t.Errorf("compiled code missing globalThis.__nyteCanvas.kit:\n%s", res.Code)
	}
	if !strings.Contains(res.Code, "export") {
		t.Errorf("compiled code is not an ES module:\n%s", res.Code)
	}
	if strings.Contains(res.Code, "interface Metric") || strings.Contains(res.Code, "useState<Metric>") {
		t.Errorf("compiled code still contains TypeScript syntax:\n%s", res.Code)
	}

	fresh, err := canvas.New().Compile(t.Context(), source, nil)
	if err != nil {
		t.Fatalf("fresh compile failed: %v", err)
	}
	if fresh.Hash != res.Hash {
		t.Errorf("hash mismatch across compiler instances: %q vs %q", fresh.Hash, res.Hash)
	}
}

func TestCompileMultiFileTSXWithRuntime2Library(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	params := canvas.CompileParams{
		Source: `
import Chart from "./chart.tsx";
import { points } from "./data.js";

export default function App() {
  return <Chart values={points} />;
}
`,
		Files: map[string]string{
			"chart.tsx": `
import { scaleLinear } from "d3-scale";
import { Card, Text } from "nyte/canvas";

interface ChartProps {
  values: number[];
}

export default function Chart({ values }: ChartProps) {
  const scale = scaleLinear().domain([0, 100]).range([0, 200]);
  return (
    <Card title="Scaled">
      <Text>{String(scale(values[0] ?? 0))}</Text>
    </Card>
  );
}
`,
			"data.ts": `
export const points: number[] = [10, 25, 50, 100];
`,
		},
	}

	var res canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", params, &res); err != nil {
		t.Fatalf("canvas.compile failed: %v", err)
	}

	if len(res.Errors) != 0 {
		t.Fatalf("unexpected compile errors: %+v", res.Errors)
	}
	if res.Runtime != 2 {
		t.Errorf("runtime = %d, want 2 for d3-scale import", res.Runtime)
	}
	if !strings.Contains(res.Code, `globalThis.__nyteCanvas.library("d3-scale")`) {
		t.Errorf("compiled code missing async d3-scale loader:\n%s", res.Code)
	}
	if !strings.Contains(res.Code, "scaleLinear") {
		t.Errorf("compiled code missing scaleLinear reference:\n%s", res.Code)
	}
	if !strings.Contains(res.Code, "10, 25, 50, 100") {
		t.Errorf("compiled code missing bundled data.ts values:\n%s", res.Code)
	}

	var threeRes canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
		Source: `
import Widget from "./sub/widget";
export default function SceneView() {
  return <Widget />;
}
`,
		Files: map[string]string{
			"shared.ts": `export const scaleFactor = 2;`,
			"sub/nested/index.tsx": `
import * as THREE from "three";
export function makeOrigin() {
  return new THREE.Vector3(0, 0, 0);
}
`,
			"sub/widget.tsx": `
import { Vector3 } from "three";
import { scaleFactor } from "../shared";
import { makeOrigin } from "./nested";

export default function Widget() {
  const v = new Vector3(1, 2, 3).add(makeOrigin()).multiplyScalar(scaleFactor);
  return <div>{v.x}</div>;
}
`,
		},
	}, &threeRes); err != nil {
		t.Fatalf("three/nested compile failed: %v", err)
	}
	if len(threeRes.Errors) != 0 {
		t.Fatalf("unexpected three/nested compile errors: %+v", threeRes.Errors)
	}
	if threeRes.Runtime != 2 {
		t.Errorf("three runtime = %d, want 2", threeRes.Runtime)
	}
	if !strings.Contains(threeRes.Code, `globalThis.__nyteCanvas.library("three")`) {
		t.Errorf("three compiled code missing async library loader")
	}

	var treeShaken canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
		Source: `import { Vector3 } from "three"; export default function Point() { return <div>{new Vector3(1, 2, 3).x}</div>; }`,
	}, &treeShaken); err != nil {
		t.Fatalf("three tree-shake compile failed: %v", err)
	}
	if len(treeShaken.Errors) != 0 {
		t.Fatalf("unexpected three tree-shake errors: %+v", treeShaken.Errors)
	}
	if treeShaken.Runtime != 2 || !strings.Contains(treeShaken.Code, `globalThis.__nyteCanvas.library("three")`) {
		t.Errorf("tree-shaken three bundle missing runtime 2 loader: runtime=%d", treeShaken.Runtime)
	}
	if strings.Contains(treeShaken.Code, "TorusKnotGeometry") {
		t.Errorf("tree-shaken three bundle retained unused export TorusKnotGeometry (len=%d)", len(treeShaken.Code))
	}
}

func TestCompileCacheAvoidsRecompilation(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	single := canvas.CompileParams{
		Source: `export default function Single() { return <div>cached-single</div>; }`,
	}
	var s1, s2 canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", single, &s1); err != nil {
		t.Fatalf("first single compile failed: %v", err)
	}
	if err := c.Call(t.Context(), "canvas.compile", single, &s2); err != nil {
		t.Fatalf("second single compile failed: %v", err)
	}
	if len(s1.Errors) != 0 || len(s2.Errors) != 0 {
		t.Fatalf("unexpected single compile errors: first=%+v second=%+v", s1.Errors, s2.Errors)
	}
	if s1.Code != s2.Code || s1.Hash != s2.Hash || s1.Runtime != s2.Runtime {
		t.Errorf("cached single result differed from first compile")
	}
	if got := compiler.Compiles(); got != 1 {
		t.Errorf("compiler.Compiles() = %d, want 1 after single-file cache hit", got)
	}

	params := canvas.CompileParams{
		Source: `
import { label } from "./helper";
export default function View() {
  return <div>{label}</div>;
}
`,
		Files: map[string]string{
			"helper.ts": `export const label: string = "cached";`,
		},
	}

	var first, second canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", params, &first); err != nil {
		t.Fatalf("first multi-file compile failed: %v", err)
	}
	if err := c.Call(t.Context(), "canvas.compile", params, &second); err != nil {
		t.Fatalf("second multi-file compile failed: %v", err)
	}

	if len(first.Errors) != 0 || len(second.Errors) != 0 {
		t.Fatalf("unexpected compile errors: first=%+v second=%+v", first.Errors, second.Errors)
	}
	if first.Code != second.Code || first.Hash != second.Hash || first.Runtime != second.Runtime {
		t.Errorf("cached multi-file result differed from first compile")
	}
	if got := compiler.Compiles(); got != 2 {
		t.Errorf("compiler.Compiles() = %d, want 2 after multi-file cache hit", got)
	}

	large := canvas.CompileParams{
		Source: `import { payload } from "./big"; export default function Big() { return <div>{payload.length}</div>; }`,
		Files: map[string]string{
			"big.ts": fmt.Sprintf(`export const payload = %q;`, strings.Repeat("x", 4096)),
		},
	}
	var l1, l2 canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", large, &l1); err != nil {
		t.Fatalf("first large multi-file compile failed: %v", err)
	}
	if err := c.Call(t.Context(), "canvas.compile", large, &l2); err != nil {
		t.Fatalf("second large multi-file compile failed: %v", err)
	}
	if len(l1.Errors) != 0 || l1.Hash != l2.Hash || l1.Code != l2.Code {
		t.Fatalf("large multi-file cached compile mismatch: l1=%+v l2=%+v", l1.Errors, l2.Errors)
	}
	if got := compiler.Compiles(); got != 3 {
		t.Errorf("compiler.Compiles() = %d, want 3 after large multi-file cache hit", got)
	}
}

type sourceMapV3 struct {
	Version  int      `json:"version"`
	Sources  []string `json:"sources"`
	Mappings string   `json:"mappings"`
}

func decodeInlineSourceMap(t *testing.T, code string) sourceMapV3 {
	t.Helper()

	const prefix = "//# sourceMappingURL=data:application/json;base64,"
	_, rest, ok := strings.Cut(code, prefix)
	if !ok {
		t.Fatalf("compiled code missing inline source map comment (%q)", prefix)
	}

	encoded, _, _ := strings.Cut(strings.TrimSpace(rest), "\n")
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatalf("decode base64 source map: %v", err)
	}

	var fields map[string]jsontext.Value
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("unmarshal source map object: %v", err)
	}
	if _, hasSourcesContent := fields["sourcesContent"]; hasSourcesContent {
		t.Errorf("inline source map must omit sourcesContent, got %s", string(fields["sourcesContent"]))
	}

	var sm sourceMapV3
	if err := json.Unmarshal(raw, &sm); err != nil {
		t.Fatalf("unmarshal source map v3: %v", err)
	}
	if sm.Version != 3 {
		t.Errorf("source map version = %d, want 3", sm.Version)
	}
	if sm.Mappings == "" {
		t.Error("source map mappings must not be empty")
	}

	return sm
}

func TestCompileInlineSourceMap(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	t.Run("single-file", func(t *testing.T) {
		t.Parallel()

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: `import { Text } from "nyte/canvas"; export default function View() { return <Text>mapped</Text>; }`,
		}, &res); err != nil {
			t.Fatalf("canvas.compile failed: %v", err)
		}
		if len(res.Errors) != 0 {
			t.Fatalf("unexpected compile errors: %+v", res.Errors)
		}

		sm := decodeInlineSourceMap(t, res.Code)
		if !slices.ContainsFunc(sm.Sources, func(s string) bool { return s == "main.tsx" || strings.HasSuffix(s, ":main.tsx") }) {
			t.Errorf("source map sources = %v, want entry for main.tsx", sm.Sources)
		}
	})

	t.Run("multi-file", func(t *testing.T) {
		t.Parallel()

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: `import Chart from "./chart"; export default function App() { return <Chart />; }`,
			Files: map[string]string{
				"chart.tsx":    `import { double } from "./lib/scale"; export default function Chart() { return <div>{double(21)}</div>; }`,
				"lib/scale.ts": `export function double(n: number): number { return n * 2; }`,
			},
		}, &res); err != nil {
			t.Fatalf("canvas.compile failed: %v", err)
		}
		if len(res.Errors) != 0 {
			t.Fatalf("unexpected compile errors: %+v", res.Errors)
		}

		sm := decodeInlineSourceMap(t, res.Code)
		for _, want := range []string{"main.tsx", "chart.tsx", "lib/scale.ts"} {
			if !slices.ContainsFunc(sm.Sources, func(s string) bool { return s == want || strings.HasSuffix(s, ":"+want) }) {
				t.Errorf("source map sources = %v, missing %q", sm.Sources, want)
			}
		}
	})
}

func TestCompileChartLibraries(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	cases := []struct {
		name   string
		lib    string
		source string
	}{
		{
			name: "recharts",
			lib:  "recharts",
			source: `
import { BarChart, Bar, XAxis, ResponsiveContainer } from "recharts";
const data = [{ name: "Jan", v: 10 }, { name: "Feb", v: 25 }];
export default function Chart() {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data}>
        <XAxis dataKey="name" />
        <Bar dataKey="v" />
      </BarChart>
    </ResponsiveContainer>
  );
}
`,
		},
		{
			name: "nivo-bar",
			lib:  "@nivo/bar",
			source: `
import { ResponsiveBar } from "@nivo/bar";
export default function BarView() {
  return <ResponsiveBar data={[{ id: "a", v: 3 }]} keys={["v"]} indexBy="id" />;
}
`,
		},
		{
			name: "nivo-line",
			lib:  "@nivo/line",
			source: `
import { ResponsiveLine } from "@nivo/line";
export default function LineView() {
  return <ResponsiveLine data={[{ id: "s", data: [{ x: 0, y: 1 }] }]} />;
}
`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			var res canvas.CompileResult
			if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: tc.source}, &res); err != nil {
				t.Fatalf("canvas.compile(%s) failed: %v", tc.lib, err)
			}
			if len(res.Errors) != 0 {
				t.Fatalf("unexpected compile errors for %s: %+v", tc.lib, res.Errors)
			}
			if res.Runtime != 2 {
				t.Errorf("%s runtime = %d, want 2", tc.lib, res.Runtime)
			}
			wantLoader := fmt.Sprintf(`globalThis.__nyteCanvas.library(%q)`, tc.lib)
			if !strings.Contains(res.Code, wantLoader) {
				t.Errorf("%s compiled code missing %s", tc.lib, wantLoader)
			}
		})
	}
}

func TestCompileCacheLRUEviction(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	entry0 := canvas.CompileParams{
		Source: `export default function E0() { return <div>0</div>; }`,
	}
	entry1 := canvas.CompileParams{
		Source: `import { v } from "./v"; export default function E1() { return <div>{v}</div>; }`,
		Files:  map[string]string{"v.ts": `export const v = 1;`},
	}

	var res canvas.CompileResult
	if err := c.Call(t.Context(), "canvas.compile", entry0, &res); err != nil || len(res.Errors) != 0 {
		t.Fatalf("compile entry0: err=%v errors=%+v", err, res.Errors)
	}
	if err := c.Call(t.Context(), "canvas.compile", entry1, &res); err != nil || len(res.Errors) != 0 {
		t.Fatalf("compile entry1: err=%v errors=%+v", err, res.Errors)
	}

	for i := 2; i < canvas.MaxCacheEntries; i++ {
		src := fmt.Sprintf(`export default function E%d() { return <div>%d</div>; }`, i, i)
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: src}, &res); err != nil || len(res.Errors) != 0 {
			t.Fatalf("compile entry %d: err=%v errors=%+v", i, err, res.Errors)
		}
	}
	if got := compiler.Compiles(); got != canvas.MaxCacheEntries {
		t.Fatalf("compiles after filling cache = %d, want %d", got, canvas.MaxCacheEntries)
	}

	if err := c.Call(t.Context(), "canvas.compile", entry0, &res); err != nil || len(res.Errors) != 0 {
		t.Fatalf("touch entry0: err=%v errors=%+v", err, res.Errors)
	}
	if got := compiler.Compiles(); got != canvas.MaxCacheEntries {
		t.Fatalf("touching entry0 recompiled: compiles = %d, want %d", got, canvas.MaxCacheEntries)
	}

	overflow := canvas.CompileParams{Source: `export default function Overflow() { return <div>overflow</div>; }`}
	if err := c.Call(t.Context(), "canvas.compile", overflow, &res); err != nil || len(res.Errors) != 0 {
		t.Fatalf("compile overflow: err=%v errors=%+v", err, res.Errors)
	}
	if got := compiler.Compiles(); got != canvas.MaxCacheEntries+1 {
		t.Fatalf("compiles after overflow = %d, want %d", got, canvas.MaxCacheEntries+1)
	}

	if err := c.Call(t.Context(), "canvas.compile", entry0, &res); err != nil || len(res.Errors) != 0 {
		t.Fatalf("recheck entry0: err=%v errors=%+v", err, res.Errors)
	}
	if got := compiler.Compiles(); got != canvas.MaxCacheEntries+1 {
		t.Fatalf("entry0 was unexpectedly evicted: compiles = %d, want %d", got, canvas.MaxCacheEntries+1)
	}

	if err := c.Call(t.Context(), "canvas.compile", entry1, &res); err != nil || len(res.Errors) != 0 {
		t.Fatalf("recheck entry1: err=%v errors=%+v", err, res.Errors)
	}
	if got := compiler.Compiles(); got != canvas.MaxCacheEntries+2 {
		t.Fatalf("entry1 was not evicted: compiles = %d, want %d", got, canvas.MaxCacheEntries+2)
	}
}

func TestCompileConcurrency(t *testing.T) {
	t.Parallel()

	compiler := canvas.New()
	ownerSock, _ := startServer(t, compiler)
	c := dialClient(t, ownerSock)

	workers := canvas.MaxConcurrent * 3
	var wg sync.WaitGroup
	errs := make(chan error, workers)

	for i := range workers {
		wg.Go(func() {
			var params canvas.CompileParams
			switch i % 3 {
			case 0:
				params = canvas.CompileParams{
					Source: fmt.Sprintf(`export default function W%d() { return <div>%d</div>; }`, i, i),
				}
			case 1:
				params = canvas.CompileParams{
					Source: `export default function Shared() { return <div>shared</div>; }`,
				}
			default:
				params = canvas.CompileParams{
					Source: `import { n } from "./m"; export default function Multi() { return <div>{n}</div>; }`,
					Files:  map[string]string{"m.ts": fmt.Sprintf(`export const n = %d;`, i%2)},
				}
			}

			var res canvas.CompileResult
			if err := c.Call(t.Context(), "canvas.compile", params, &res); err != nil {
				errs <- fmt.Errorf("worker %d rpc: %w", i, err)
				return
			}
			if len(res.Errors) != 0 || len(res.Hash) != 64 || res.Code == "" {
				errs <- fmt.Errorf("worker %d invalid result: hash=%q errors=%+v", i, res.Hash, res.Errors)
			}
		})
	}

	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
}

func TestCompileBoundsAndErrors(t *testing.T) {
	t.Parallel()

	t.Run("empty source", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: "   "}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || res.Errors[0].File != "main.tsx" {
			t.Fatalf("got errors %+v, want error on main.tsx", res.Errors)
		}
		if compiler.Compiles() != 0 {
			t.Errorf("compiles = %d, want 0", compiler.Compiles())
		}
	})

	t.Run("oversized input", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		huge := "export default function Big() { return <div>" + strings.Repeat("a", canvas.MaxSourceBytes+1) + "</div>; }"
		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: huge}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || !strings.Contains(res.Errors[0].Text, "65536") {
			t.Fatalf("got errors %+v, want error stating 65536 byte limit", res.Errors)
		}
		if compiler.Compiles() != 0 {
			t.Errorf("compiles = %d, want 0", compiler.Compiles())
		}
	})

	t.Run("oversized multi-file input", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: `import { big } from "./big"; export default function View() { return <div>{big.length}</div>; }`,
			Files: map[string]string{
				"big.ts": fmt.Sprintf(`export const big = %q;`, strings.Repeat("b", canvas.MaxSourceBytes)),
			},
		}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || !strings.Contains(res.Errors[0].Text, "65536") {
			t.Fatalf("got errors %+v, want error stating 65536 byte limit", res.Errors)
		}
		if compiler.Compiles() != 0 {
			t.Errorf("compiles = %d, want 0", compiler.Compiles())
		}
	})

	t.Run("too many files", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		files := make(map[string]string, canvas.MaxFiles+1)
		for i := range canvas.MaxFiles + 1 {
			files[fmt.Sprintf("f%d.ts", i)] = "export const x = 1;"
		}

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: "export default function A() { return <div />; }",
			Files:  files,
		}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 {
			t.Fatal("expected file count error, got none")
		}
		if compiler.Compiles() != 0 {
			t.Errorf("compiles = %d, want 0", compiler.Compiles())
		}
	})

	t.Run("disallowed import", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		source := `
import fs from "fs";
export default function Bad() {
  return <div>{String(fs)}</div>;
}
`
		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: source}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || !strings.Contains(res.Errors[0].Text, `"fs"`) {
			t.Fatalf("got errors %+v, want disallowed import error for fs", res.Errors)
		}
		if res.Errors[0].File != "main.tsx" {
			t.Errorf("error file = %q, want main.tsx without namespace prefix", res.Errors[0].File)
		}
	})

	t.Run("syntax error strips internal namespace prefix", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: `import Bad from "./broken"; export default function App() { return <Bad />; }`,
			Files: map[string]string{
				"broken.tsx": `export default function Bad() { return <div>unclosed; }`,
			},
		}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 {
			t.Fatal("expected syntax error, got none")
		}
		if res.Errors[0].File != "broken.tsx" {
			t.Errorf("error file = %q, want broken.tsx without namespace prefix", res.Errors[0].File)
		}
		if res.Errors[0].Line == 0 {
			t.Errorf("error line = 0, want non-zero line number")
		}
	})

	t.Run("missing default export", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		source := `export function NamedOnly() { return <div>hi</div>; }`
		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{Source: source}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || !strings.Contains(res.Errors[0].Text, "default") {
			t.Fatalf("got errors %+v, want missing default export error", res.Errors)
		}
	})

	t.Run("invalid filenames", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		for _, badName := range []string{"../escape.tsx", "/abs.tsx", "main.tsx", "script.js", "a/../b.ts"} {
			var res canvas.CompileResult
			if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
				Source: "export default function A() { return <div />; }",
				Files:  map[string]string{badName: "export const x = 1;"},
			}, &res); err != nil {
				t.Fatalf("rpc error for %q: %v", badName, err)
			}
			if len(res.Errors) == 0 {
				t.Errorf("filename %q accepted, want compile error", badName)
			}
		}
		if compiler.Compiles() != 0 {
			t.Errorf("compiles = %d, want 0", compiler.Compiles())
		}
	})

	t.Run("escaping relative import", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: `import x from "../outside"; export default function Bad() { return <div>{x}</div>; }`,
		}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || !strings.Contains(res.Errors[0].Text, "cannot resolve") {
			t.Fatalf("got errors %+v, want cannot resolve error", res.Errors)
		}
	})

	t.Run("compile timeout enforced deterministically", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New(canvas.WithTimeout(time.Nanosecond))
		ownerSock, _ := startServer(t, compiler)
		c := dialClient(t, ownerSock)

		var res canvas.CompileResult
		if err := c.Call(t.Context(), "canvas.compile", canvas.CompileParams{
			Source: `export default function Slow() { return <div>hello</div>; }`,
		}, &res); err != nil {
			t.Fatalf("rpc error: %v", err)
		}
		if len(res.Errors) == 0 || !strings.Contains(res.Errors[0].Text, "timed out") {
			t.Fatalf("got errors %+v, want timeout error", res.Errors)
		}
	})
}

func TestRenderEndToEnd(t *testing.T) {
	t.Parallel()

	t.Run("valid TSX compiles on server and forwards precompiled JS to owner client", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, engineSock := startServer(t, compiler)

		var received canvas.ClientRenderParams
		var callbackCalls atomic.Int32

		owner := dialServing(t, ownerSock, func(_ context.Context, method string, raw jsontext.Value, _ func(any) error) (any, error) {
			if method != "canvas.render" {
				return nil, fmt.Errorf("unexpected callback method %q", method)
			}
			if err := json.Unmarshal(raw, &received); err != nil {
				return nil, err
			}
			callbackCalls.Add(1)

			return canvas.RenderResult{Canvas: "cv_1"}, nil
		}, "canvas")
		syncServing(t, owner)

		engine := dialClient(t, engineSock)
		chatID := id.NewChat()
		runID := id.NewRun()

		var res canvas.RenderResult
		if err := engine.Call(t.Context(), "canvas.render", canvas.RenderParams{
			Chat:   chatID,
			Run:    runID,
			Call:   "call_1",
			Title:  "Revenue",
			Source: `import { Stat } from "nyte/canvas"; export default function View() { return <Stat label="ARR" value="$1M" />; }`,
			Height: 320,
		}, &res); err != nil {
			t.Fatalf("engine canvas.render failed: %v", err)
		}

		if res.Canvas != "cv_1" || len(res.Errors) != 0 {
			t.Fatalf("engine got %+v, want canvas=cv_1 with no errors", res)
		}
		if callbackCalls.Load() != 1 {
			t.Fatalf("owner callback calls = %d, want 1", callbackCalls.Load())
		}
		if received.Chat != chatID || received.Run != runID || received.Call != "call_1" || received.Title != "Revenue" || received.Height != 320 {
			t.Errorf("owner received mismatched metadata: %+v", received)
		}
		if received.Runtime != 1 || len(received.Hash) != 64 || !strings.Contains(received.Code, "globalThis.__nyteCanvas.kit") {
			t.Errorf("owner did not receive valid precompiled bundle: runtime=%d hash=%q code=%q", received.Runtime, received.Hash, received.Code)
		}
	})

	t.Run("invalid TSX returns compile errors immediately without calling owner client", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		ownerSock, engineSock := startServer(t, compiler)

		var callbackCalls atomic.Int32
		owner := dialServing(t, ownerSock, func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
			callbackCalls.Add(1)

			return canvas.RenderResult{Canvas: "should_not_run"}, nil
		}, "canvas")
		syncServing(t, owner)

		engine := dialClient(t, engineSock)

		var res canvas.RenderResult
		if err := engine.Call(t.Context(), "canvas.render", canvas.RenderParams{
			Chat:   id.NewChat(),
			Run:    id.NewRun(),
			Call:   "call_bad",
			Title:  "Broken",
			Source: `import "node:fs"; export default function Broken() { return <div />; }`,
			Canvas: "cv_prev",
		}, &res); err != nil {
			t.Fatalf("engine canvas.render returned RPC error %v, want structured RenderResult.Errors", err)
		}

		if res.Canvas != "cv_prev" {
			t.Errorf("canvas = %q, want cv_prev", res.Canvas)
		}
		if len(res.Errors) == 0 {
			t.Fatal("expected compile errors in RenderResult.Errors, got none")
		}
		if strings.Contains(res.Errors[0], "canvas-file:") {
			t.Errorf("formatted error leaked internal namespace prefix: %q", res.Errors[0])
		}
		if callbackCalls.Load() != 0 {
			t.Errorf("owner callback invoked %d times on invalid TSX, want 0", callbackCalls.Load())
		}
	})

	t.Run("no client connected returns conflict error", func(t *testing.T) {
		t.Parallel()

		compiler := canvas.New()
		_, engineSock := startServer(t, compiler)
		engine := dialClient(t, engineSock)

		var res canvas.RenderResult
		err := engine.Call(t.Context(), "canvas.render", canvas.RenderParams{
			Chat:   id.NewChat(),
			Run:    id.NewRun(),
			Call:   "call_noconn",
			Title:  "Unserved",
			Source: `export default function View() { return <div>ok</div>; }`,
		}, &res)

		refused, ok := errors.AsType[*api.Error](err)
		if !ok || refused.Code != api.CodeConflict {
			t.Fatalf("got err %v, want api.Error with code %q", err, api.CodeConflict)
		}
	})
}

func BenchmarkCompileCold(b *testing.B) {
	b.ReportAllocs()

	compiler := canvas.New()
	ctx := b.Context()

	for i := range b.N {
		src := fmt.Sprintf(`import { Card, Stat } from "nyte/canvas"; export default function View() { return <Card title="Bench"><Stat label="Iter" value={%d} /></Card>; }`, i)
		res, err := compiler.Compile(ctx, src, nil)
		if err != nil || len(res.Errors) > 0 {
			b.Fatalf("compile failed: err=%v errors=%+v", err, res.Errors)
		}
	}
}

func BenchmarkCompileCached(b *testing.B) {
	b.ReportAllocs()

	compiler := canvas.New()
	ctx := b.Context()
	src := `import { Card, Stat } from "nyte/canvas"; export default function View() { return <Card title="Bench"><Stat label="Iter" value={1} /></Card>; }`

	if res, err := compiler.Compile(ctx, src, nil); err != nil || len(res.Errors) > 0 {
		b.Fatalf("warmup compile failed: err=%v errors=%+v", err, res.Errors)
	}

	b.ResetTimer()
	for range b.N {
		res, err := compiler.Compile(ctx, src, nil)
		if err != nil || len(res.Errors) > 0 {
			b.Fatalf("cached compile failed: err=%v errors=%+v", err, res.Errors)
		}
	}
}

func BenchmarkCompileCachedMultiFile(b *testing.B) {
	b.ReportAllocs()

	compiler := canvas.New()
	ctx := b.Context()
	src := `import Chart from "./chart"; import { points } from "./data"; export default function App() { return <Chart values={points} />; }`
	files := map[string]string{
		"chart.tsx": `import { Card, Text } from "nyte/canvas"; export default function Chart({ values }: { values: number[] }) { return <Card title="Bench"><Text>{values.length}</Text></Card>; }`,
		"data.ts":   `export const points: number[] = [10, 25, 50, 100];`,
	}

	if res, err := compiler.Compile(ctx, src, files); err != nil || len(res.Errors) > 0 {
		b.Fatalf("warmup multi-file compile failed: err=%v errors=%+v", err, res.Errors)
	}

	b.ResetTimer()
	for range b.N {
		res, err := compiler.Compile(ctx, src, files)
		if err != nil || len(res.Errors) > 0 {
			b.Fatalf("cached multi-file compile failed: err=%v errors=%+v", err, res.Errors)
		}
	}
}

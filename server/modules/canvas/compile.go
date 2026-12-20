package canvas

import (
	"encoding/json/v2"
	"fmt"
	"maps"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	esbuild "github.com/evanw/esbuild/pkg/api"
)

const (
	entryFile  = "main.tsx"
	maxOutput  = 192 << 10
	nsFile     = "canvas-file"
	nsExternal = "canvas-external"
)

// compile bundles source, the entry module, with the modules in files into
// one ES module that takes its libraries from globalThis.__nyteCanvas. It
// answers with the code and the canvas shell runtime it needs, or with what
// failed, for the model to fix.
func compile(source string, files map[string]string) (code string, runtime int, errs []string) {
	modules := maps.Clone(files)
	if modules == nil {
		modules = map[string]string{}
	}
	modules[entryFile] = source

	var needs2 atomic.Bool
	fail := func(format string, args ...any) (esbuild.OnResolveResult, error) {
		return esbuild.OnResolveResult{Errors: []esbuild.Message{{Text: fmt.Sprintf(format, args...)}}}, nil
	}
	plugin := esbuild.Plugin{
		Name: "nyte-canvas",
		Setup: func(build esbuild.PluginBuild) {
			build.OnResolve(esbuild.OnResolveOptions{Filter: ".*"}, func(args esbuild.OnResolveArgs) (esbuild.OnResolveResult, error) {
				if args.Kind == esbuild.ResolveEntryPoint {
					return esbuild.OnResolveResult{Path: entryFile, Namespace: nsFile}, nil
				}
				if strings.HasPrefix(args.Path, "./") || strings.HasPrefix(args.Path, "../") {
					base := path.Join(path.Dir(args.Importer), args.Path)
					bare := strings.TrimSuffix(strings.TrimSuffix(base, ".jsx"), ".js")
					for _, candidate := range []string{base, bare + ".tsx", bare + ".ts", base + "/index.tsx", base + "/index.ts"} {
						if _, ok := modules[candidate]; ok {
							return esbuild.OnResolveResult{Path: candidate, Namespace: nsFile}, nil
						}
					}
					return fail("cannot resolve %q from %q", args.Path, args.Importer)
				}
				external, ok := externalModules()[args.Path]
				if !ok {
					return fail("import %q is not allowed; allowed packages are %s", args.Path, allowedPackagesList)
				}
				if external.runtime2 {
					needs2.Store(true)
				}
				return esbuild.OnResolveResult{Path: args.Path, Namespace: nsExternal, SideEffects: esbuild.SideEffectsFalse}, nil
			})
			build.OnLoad(esbuild.OnLoadOptions{Filter: ".*", Namespace: nsFile}, func(args esbuild.OnLoadArgs) (esbuild.OnLoadResult, error) {
				contents, loader := modules[args.Path], esbuild.LoaderTS
				if strings.HasSuffix(args.Path, ".tsx") {
					loader = esbuild.LoaderTSX
				}
				return esbuild.OnLoadResult{Contents: &contents, Loader: loader}, nil
			})
			build.OnLoad(esbuild.OnLoadOptions{Filter: ".*", Namespace: nsExternal}, func(args esbuild.OnLoadArgs) (esbuild.OnLoadResult, error) {
				contents := externalModules()[args.Path].code
				return esbuild.OnLoadResult{Contents: &contents, Loader: esbuild.LoaderJS}, nil
			})
		},
	}

	built := esbuild.Build(esbuild.BuildOptions{
		EntryPoints:     []string{entryFile},
		Bundle:          true,
		Metafile:        true,
		Sourcemap:       esbuild.SourceMapInline,
		SourcesContent:  esbuild.SourcesContentExclude,
		Format:          esbuild.FormatESModule,
		Platform:        esbuild.PlatformBrowser,
		Target:          esbuild.ES2022,
		JSX:             esbuild.JSXAutomatic,
		JSXImportSource: "react",
		LogLevel:        esbuild.LogLevelSilent,
		Plugins:         []esbuild.Plugin{plugin},
	})
	for _, msg := range built.Errors {
		if at := msg.Location; at != nil {
			errs = append(errs, fmt.Sprintf("%s:%d:%d: %s", strings.TrimPrefix(at.File, nsFile+":"), at.Line, at.Column, msg.Text))
		} else {
			errs = append(errs, msg.Text)
		}
	}
	if len(errs) > 0 {
		return "", 0, errs
	}

	var meta struct {
		Outputs map[string]struct {
			EntryPoint string   `json:"entryPoint"`
			Exports    []string `json:"exports"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal([]byte(built.Metafile), &meta); err != nil {
		return "", 0, []string{err.Error()}
	}
	for _, out := range meta.Outputs {
		if out.EntryPoint != "" && !slices.Contains(out.Exports, "default") {
			return "", 0, []string{entryFile + ": main.tsx must export a default React component"}
		}
	}

	if out := built.OutputFiles[0].Contents; len(out) > maxOutput {
		return "", 0, []string{fmt.Sprintf("compiled output (%d bytes) exceeds limit of %d bytes", len(out), maxOutput)}
	}
	code = string(built.OutputFiles[0].Contents)
	runtime = 1
	if needs2.Load() {
		runtime = 2
	}
	// The kit gained useCanvasState in runtime 3. Each kit export the bundle
	// keeps reads it by name, and tree shaking drops the rest, so the name
	// is in the code only when the canvas uses it.
	if strings.Contains(code, strconv.Quote(stateHook)) {
		runtime = 3
	}
	return code, runtime, nil
}

// stateHook is the kit export a shell of runtime 3 or later has.
const stateHook = "useCanvasState"

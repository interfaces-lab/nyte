package canvas

import (
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json/v2"
	"fmt"
	"io"
	"maps"
	"path"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	esbuild "github.com/evanw/esbuild/pkg/api"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	MaxSourceBytes  = 64 << 10
	MaxFiles        = 32
	MaxOutputBytes  = 192 << 10
	DefaultTimeout  = 5 * time.Second
	MaxConcurrent   = 4
	MaxCacheEntries = 128

	entryFile  = "main.tsx"
	nsFile     = "canvas-file"
	nsExternal = "canvas-external"
)

var validFileName = regexp.MustCompile(`^(?:[\w-][\w.-]*/)*[\w-][\w.-]*\.tsx?$`)

type CompileError struct {
	File   string `json:"file,omitzero"`
	Line   int    `json:"line,omitzero"`
	Column int    `json:"column,omitzero"`
	Text   string `json:"text"`
}

func (e CompileError) format() string {
	switch {
	case e.File != "" && e.Line > 0:
		return fmt.Sprintf("%s:%d:%d: %s", e.File, e.Line, e.Column, e.Text)
	case e.File != "":
		return e.File + ": " + e.Text
	default:
		return e.Text
	}
}

type CompileParams struct {
	api.Object

	Source string            `json:"source" jsonschema:"the entry module, TSX whose default export is a React component"`
	Files  map[string]string `json:"files,omitzero" jsonschema:"other modules by path, imported as ./path"`
}

type CompileResult struct {
	api.Object

	Code    string         `json:"code,omitzero" jsonschema:"compiled ES module JavaScript ready for the canvas shell"`
	Runtime int            `json:"runtime,omitzero" jsonschema:"minimum canvas shell runtime version required"`
	Hash    string         `json:"hash,omitzero" jsonschema:"SHA-256 hash of the normalized inputs"`
	Errors  []CompileError `json:"errors,omitzero" jsonschema:"compilation errors to fix"`
}

type Option func(*Compiler)

func WithTimeout(d time.Duration) Option {
	return func(c *Compiler) {
		c.timeout = d
	}
}

type cacheEntry struct {
	key    [sha256.Size]byte
	result CompileResult
}

type Compiler struct {
	timeout  time.Duration
	sem      chan struct{}
	compiles atomic.Int64

	cacheMu  sync.Mutex
	cache    map[[sha256.Size]byte]*list.Element
	cacheLRU *list.List
}

func New(opts ...Option) *Compiler {
	c := &Compiler{
		timeout:  DefaultTimeout,
		sem:      make(chan struct{}, MaxConcurrent),
		cache:    make(map[[sha256.Size]byte]*list.Element, MaxCacheEntries),
		cacheLRU: list.New(),
	}
	for _, opt := range opts {
		opt(c)
	}

	return c
}

func (c *Compiler) Compiles() int64 {
	return c.compiles.Load()
}

func (c *Compiler) Compile(ctx context.Context, source string, files map[string]string) (CompileResult, error) {
	sortedNames, errs := validateInputs(source, files)
	if len(errs) > 0 {
		return CompileResult{Errors: errs}, nil
	}

	key := hashInputs(source, files, sortedNames)
	if cached, ok := c.cached(key); ok {
		return cached, nil
	}

	if err := ctx.Err(); err != nil {
		return CompileResult{}, err
	}

	if c.timeout <= 0 {
		return CompileResult{Errors: []CompileError{{Text: "canvas compilation timed out"}}}, nil
	}

	buildCtx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	if err := buildCtx.Err(); err != nil {
		return c.contextFailure(ctx)
	}

	select {
	case <-buildCtx.Done():
		return c.contextFailure(ctx)
	case c.sem <- struct{}{}:
	}

	if err := buildCtx.Err(); err != nil {
		<-c.sem

		return c.contextFailure(ctx)
	}

	fileSet := make(map[string]string, len(files)+1)
	fileSet[entryFile] = source
	maps.Copy(fileSet, files)

	hashHex := hex.EncodeToString(key[:])

	done := make(chan CompileResult, 1)
	go func() {
		defer func() { <-c.sem }()

		done <- c.runEsbuild(buildCtx, fileSet, hashHex)
	}()

	select {
	case res := <-done:
		if buildCtx.Err() != nil {
			return c.contextFailure(ctx)
		}

		c.keep(key, res)

		return res, nil
	case <-buildCtx.Done():
		return c.contextFailure(ctx)
	}
}

func (c *Compiler) contextFailure(parent context.Context) (CompileResult, error) {
	if err := parent.Err(); err != nil {
		return CompileResult{}, err
	}

	return CompileResult{
		Errors: []CompileError{{Text: fmt.Sprintf("canvas compilation timed out after %s", c.timeout)}},
	}, nil
}

func cloneCompileResult(res CompileResult) CompileResult {
	if len(res.Errors) > 0 {
		res.Errors = slices.Clone(res.Errors)
	}

	return res
}

func (c *Compiler) cached(key [sha256.Size]byte) (CompileResult, bool) {
	c.cacheMu.Lock()
	defer c.cacheMu.Unlock()

	elem, ok := c.cache[key]
	if !ok {
		return CompileResult{}, false
	}
	c.cacheLRU.MoveToFront(elem)

	return cloneCompileResult(elem.Value.(*cacheEntry).result), true
}

func (c *Compiler) keep(key [sha256.Size]byte, res CompileResult) {
	c.cacheMu.Lock()
	defer c.cacheMu.Unlock()

	res = cloneCompileResult(res)
	if elem, ok := c.cache[key]; ok {
		elem.Value.(*cacheEntry).result = res
		c.cacheLRU.MoveToFront(elem)

		return
	}

	if c.cacheLRU.Len() >= MaxCacheEntries {
		oldest := c.cacheLRU.Back()
		c.cacheLRU.Remove(oldest)
		delete(c.cache, oldest.Value.(*cacheEntry).key)
	}
	c.cache[key] = c.cacheLRU.PushFront(&cacheEntry{key: key, result: res})
}

func validateInputs(source string, files map[string]string) ([]string, []CompileError) {
	var errs []CompileError

	if strings.TrimSpace(source) == "" {
		errs = append(errs, CompileError{File: entryFile, Text: "source must not be empty"})
	}

	if len(files) > MaxFiles {
		errs = append(errs, CompileError{Text: fmt.Sprintf("too many files (%d); maximum is %d", len(files), MaxFiles)})
	}

	var sortedNames []string
	totalBytes := len(source)

	if len(files) > 0 {
		sortedNames = slices.Sorted(maps.Keys(files))
		for _, name := range sortedNames {
			totalBytes += len(files[name])
			switch {
			case name == entryFile:
				errs = append(errs, CompileError{File: name, Text: "files cannot include main.tsx; that is source"})
			case !validFileName.MatchString(name):
				errs = append(errs, CompileError{File: name, Text: "invalid canvas filename; use a relative .ts or .tsx path such as chart.tsx or lib/scale.ts"})
			}
		}
	}

	if totalBytes > MaxSourceBytes {
		errs = append(errs, CompileError{Text: fmt.Sprintf("total source size (%d bytes) exceeds limit of %d bytes", totalBytes, MaxSourceBytes)})
	}

	return sortedNames, errs
}

func hashInputs(source string, files map[string]string, sortedNames []string) [sha256.Size]byte {
	h := sha256.New()
	var lenBuf [binary.MaxVarintLen64]byte

	writePart := func(s string) {
		n := binary.PutUvarint(lenBuf[:], uint64(len(s)))
		_, _ = h.Write(lenBuf[:n])
		_, _ = io.WriteString(h, s)
	}

	writePart(entryFile)
	writePart(source)
	for _, name := range sortedNames {
		writePart(name)
		writePart(files[name])
	}

	var sum [sha256.Size]byte
	h.Sum(sum[:0])

	return sum
}

func resolveRelative(importer, specifier string, fileSet map[string]string) (string, bool) {
	dir := path.Dir(importer)
	var segments []string
	if dir != "." && dir != "" {
		segments = strings.Split(dir, "/")
	}

	for part := range strings.SplitSeq(specifier, "/") {
		switch part {
		case "", ".":
			continue
		case "..":
			if len(segments) == 0 {
				return "", false
			}
			segments = segments[:len(segments)-1]
		default:
			segments = append(segments, part)
		}
	}

	if len(segments) == 0 {
		return "", false
	}

	base := strings.Join(segments, "/")
	bare := base
	if trimmed, ok := strings.CutSuffix(base, ".jsx"); ok {
		bare = trimmed
	} else if trimmed, ok := strings.CutSuffix(base, ".js"); ok {
		bare = trimmed
	}

	candidates := [5]string{
		base,
		bare + ".tsx",
		bare + ".ts",
		base + "/index.tsx",
		base + "/index.ts",
	}
	for _, candidate := range candidates {
		if _, ok := fileSet[candidate]; ok {
			return candidate, true
		}
	}

	return "", false
}

type metafile struct {
	Outputs map[string]metafileOutput `json:"outputs"`
}

type metafileOutput struct {
	EntryPoint string   `json:"entryPoint"`
	Exports    []string `json:"exports"`
}

func hasDefaultExport(rawMetafile string) bool {
	var meta metafile
	if err := json.Unmarshal([]byte(rawMetafile), &meta); err != nil {
		return false
	}

	for _, out := range meta.Outputs {
		if out.EntryPoint != "" {
			return slices.Contains(out.Exports, "default")
		}
	}

	return false
}

func (c *Compiler) runEsbuild(ctx context.Context, fileSet map[string]string, hash string) CompileResult {
	c.compiles.Add(1)

	var usesRuntime2 atomic.Bool

	plugin := esbuild.Plugin{
		Name: "nyte-canvas",
		Setup: func(build esbuild.PluginBuild) {
			build.OnResolve(esbuild.OnResolveOptions{Filter: ".*"}, func(args esbuild.OnResolveArgs) (esbuild.OnResolveResult, error) {
				if err := ctx.Err(); err != nil {
					return esbuild.OnResolveResult{}, err
				}

				if args.Kind == esbuild.ResolveEntryPoint {
					return esbuild.OnResolveResult{Path: entryFile, Namespace: nsFile}, nil
				}

				if strings.HasPrefix(args.Path, "./") || strings.HasPrefix(args.Path, "../") {
					resolved, ok := resolveRelative(args.Importer, args.Path, fileSet)
					if !ok {
						return esbuild.OnResolveResult{
							Errors: []esbuild.Message{{Text: fmt.Sprintf("cannot resolve %q from %q", args.Path, args.Importer)}},
						}, nil
					}

					return esbuild.OnResolveResult{Path: resolved, Namespace: nsFile}, nil
				}

				ext, ok := externalModules[args.Path]
				if !ok {
					return esbuild.OnResolveResult{
						Errors: []esbuild.Message{{Text: fmt.Sprintf("import %q is not allowed; allowed packages are %s", args.Path, allowedPackagesList)}},
					}, nil
				}

				if ext.runtime2 {
					usesRuntime2.Store(true)
				}

				return esbuild.OnResolveResult{
					Path:        args.Path,
					Namespace:   nsExternal,
					SideEffects: esbuild.SideEffectsFalse,
				}, nil
			})

			build.OnLoad(esbuild.OnLoadOptions{Filter: ".*", Namespace: nsFile}, func(args esbuild.OnLoadArgs) (esbuild.OnLoadResult, error) {
				if err := ctx.Err(); err != nil {
					return esbuild.OnLoadResult{}, err
				}

				src, ok := fileSet[args.Path]
				if !ok {
					return esbuild.OnLoadResult{
						Errors: []esbuild.Message{{Text: fmt.Sprintf("file %q not found", args.Path)}},
					}, nil
				}

				loader := esbuild.LoaderTS
				if strings.HasSuffix(args.Path, ".tsx") {
					loader = esbuild.LoaderTSX
				}

				return esbuild.OnLoadResult{Contents: &src, Loader: loader}, nil
			})

			build.OnLoad(esbuild.OnLoadOptions{Filter: ".*", Namespace: nsExternal}, func(args esbuild.OnLoadArgs) (esbuild.OnLoadResult, error) {
				if err := ctx.Err(); err != nil {
					return esbuild.OnLoadResult{}, err
				}

				ext, ok := externalModules[args.Path]
				if !ok {
					return esbuild.OnLoadResult{
						Errors: []esbuild.Message{{Text: fmt.Sprintf("external %q not found", args.Path)}},
					}, nil
				}

				code := ext.code

				return esbuild.OnLoadResult{Contents: &code, Loader: esbuild.LoaderJS}, nil
			})
		},
	}

	result := esbuild.Build(esbuild.BuildOptions{
		EntryPoints:     []string{entryFile},
		Bundle:          true,
		Write:           false,
		Metafile:        true,
		Sourcemap:       esbuild.SourceMapInline,
		SourcesContent:  esbuild.SourcesContentExclude,
		Format:          esbuild.FormatESModule,
		Platform:        esbuild.PlatformBrowser,
		Target:          esbuild.ES2022,
		JSX:             esbuild.JSXAutomatic,
		JSXImportSource: "react",
		JSXDev:          false,
		LogLevel:        esbuild.LogLevelSilent,
		Plugins:         []esbuild.Plugin{plugin},
	})

	if len(result.Errors) > 0 {
		errs := make([]CompileError, len(result.Errors))
		for i, msg := range result.Errors {
			ce := CompileError{Text: msg.Text}
			if msg.Location != nil {
				ce.File = strings.TrimPrefix(msg.Location.File, nsFile+":")
				ce.Line = msg.Location.Line
				ce.Column = msg.Location.Column
			}
			errs[i] = ce
		}

		return CompileResult{Errors: errs}
	}

	if len(result.OutputFiles) == 0 {
		return CompileResult{Errors: []CompileError{{File: entryFile, Text: "compilation produced no output"}}}
	}

	if !hasDefaultExport(result.Metafile) {
		return CompileResult{Errors: []CompileError{{File: entryFile, Text: "main.tsx must export a default React component"}}}
	}

	code := result.OutputFiles[0].Contents
	if len(code) > MaxOutputBytes {
		return CompileResult{Errors: []CompileError{{Text: fmt.Sprintf("compiled output (%d bytes) exceeds limit of %d bytes", len(code), MaxOutputBytes)}}}
	}

	runtime := 1
	if usesRuntime2.Load() {
		runtime = 2
	}

	return CompileResult{
		Code:    string(code),
		Runtime: runtime,
		Hash:    hash,
	}
}

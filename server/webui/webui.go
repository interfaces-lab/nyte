package webui

import (
	"bytes"
	"embed"
	"encoding/json/v2"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

//go:embed all:dist
var dist embed.FS

const (
	cacheNoCache   = "no-cache"
	cacheImmutable = "public, max-age=31536000, immutable"

	fallbackHTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nyte</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,-apple-system,sans-serif;padding:24px}
main{max-width:440px}
h1{font-size:18px;margin:0 0 8px}
p{margin:0;opacity:.75}
</style>
</head>
<body>
<main>
<h1>Nyte web UI is not embedded in this build</h1>
<p>Build the web UI bundle into server/webui/dist and rebuild the server binary to serve it here.</p>
</main>
</body>
</html>
`
)

// Handler serves the embedded web UI bundle from dist, falling back to a
// self-contained notice page when index.html is absent.
func Handler() http.Handler {
	sub, _ := fs.Sub(dist, "dist")
	return NewHandler(sub)
}

// NewHandler serves a web UI bundle from fsys, falling back to a self-contained
// notice page when fsys is nil or contains no index.html.
func NewHandler(fsys fs.FS) http.Handler {
	return &handler{fsys: fsys}
}

type handler struct {
	fsys fs.FS
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")

	if origin := r.Header.Get("Origin"); origin != "" && !sameOrigin(origin, r) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: "cross-origin requests are refused"})
		return
	}

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}

	for segment := range strings.SplitSeq(r.URL.Path, "/") {
		if segment == ".." {
			http.NotFound(w, r)
			return
		}
	}

	clean := path.Clean("/" + r.URL.Path)
	if clean == "/api" || strings.HasPrefix(clean, "/api/") {
		http.NotFound(w, r)
		return
	}

	name := strings.TrimPrefix(clean, "/")
	for segment := range strings.SplitSeq(name, "/") {
		if strings.HasPrefix(segment, ".") {
			http.NotFound(w, r)
			return
		}
	}

	if name == "" || name == "index.html" {
		h.serveIndex(w, r)
		return
	}

	if f, info, ok := openFile(h.fsys, name); ok {
		defer f.Close()
		if hashedAsset(name) {
			w.Header().Set("Cache-Control", cacheImmutable)
		} else {
			w.Header().Set("Cache-Control", cacheNoCache)
		}
		serveFile(w, r, path.Base(name), info.ModTime(), f)
		return
	}

	if name == "assets" || strings.HasPrefix(name, "assets/") || path.Ext(name) != "" {
		http.NotFound(w, r)
		return
	}

	h.serveIndex(w, r)
}

func (h *handler) serveIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", cacheNoCache)

	if f, info, ok := openFile(h.fsys, "index.html"); ok {
		defer f.Close()
		serveFile(w, r, "index.html", info.ModTime(), f)
		return
	}

	http.ServeContent(w, r, "index.html", time.Time{}, strings.NewReader(fallbackHTML))
}

func openFile(fsys fs.FS, name string) (fs.File, fs.FileInfo, bool) {
	if fsys == nil || !fs.ValidPath(name) {
		return nil, nil, false
	}

	f, err := fsys.Open(name)
	if err != nil {
		return nil, nil, false
	}

	info, err := f.Stat()
	if err != nil || info.IsDir() {
		_ = f.Close()
		return nil, nil, false
	}

	return f, info, true
}

func serveFile(w http.ResponseWriter, r *http.Request, name string, modTime time.Time, f fs.File) {
	if rs, ok := f.(io.ReadSeeker); ok {
		http.ServeContent(w, r, name, modTime, rs)
		return
	}

	data, err := io.ReadAll(f)
	if err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}

	http.ServeContent(w, r, name, modTime, bytes.NewReader(data))
}

func sameOrigin(origin string, r *http.Request) bool {
	u, err := url.Parse(origin)
	if err != nil || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return false
	}

	var defaultPort string
	switch u.Scheme {
	case "http":
		if r.TLS != nil {
			return false
		}
		defaultPort = "80"
	case "https":
		defaultPort = "443"
	default:
		return false
	}

	originHost, originPort, ok := splitHostPort(u.Host, defaultPort)
	if !ok {
		return false
	}

	reqHost, reqPort, ok := splitHostPort(r.Host, defaultPort)
	if !ok {
		return false
	}

	return strings.EqualFold(originHost, reqHost) && originPort == reqPort
}

func splitHostPort(hostPort, defaultPort string) (string, string, bool) {
	if hostPort == "" {
		return "", "", false
	}

	host, port, err := net.SplitHostPort(hostPort)
	if err == nil {
		if host == "" || port == "" {
			return "", "", false
		}
		return host, port, true
	}

	host, port, err = net.SplitHostPort(hostPort + ":" + defaultPort)
	if err != nil || host == "" {
		return "", "", false
	}

	return host, port, true
}

func hashedAsset(name string) bool {
	if strings.HasPrefix(name, "assets/") {
		return true
	}

	base := path.Base(name)
	ext := path.Ext(base)
	if ext == "" {
		return false
	}

	stem := strings.TrimSuffix(base, ext)
	sep := strings.LastIndexAny(stem, "-.")
	if sep < 0 {
		return false
	}

	hash := stem[sep+1:]
	if len(hash) < 8 {
		return false
	}

	var hasDigit, hasLower, hasUpper bool
	allHex := true

	for i := range len(hash) {
		c := hash[i]
		switch {
		case c >= '0' && c <= '9':
			hasDigit = true
		case c >= 'a' && c <= 'f':
			hasLower = true
		case c >= 'A' && c <= 'F':
			hasUpper = true
		case c >= 'g' && c <= 'z':
			hasLower = true
			allHex = false
		case c >= 'G' && c <= 'Z':
			hasUpper = true
			allHex = false
		case c == '_':
			allHex = false
		default:
			return false
		}
	}

	return hasDigit || allHex || (hasLower && hasUpper)
}

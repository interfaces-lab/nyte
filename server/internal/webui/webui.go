// Package webui serves the web app built into the server, the page a browser
// gets from the server's address.
package webui

import (
	"embed"
	"encoding/json/v2"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

//go:embed all:dist
var dist embed.FS

const fallbackHTML = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Nyte</title>
<p>The Nyte web UI is not embedded in this build. Build it into server/internal/webui/dist and rebuild the server.</p>
</html>
`

// Handler serves the web app built into the server, as [NewHandler] does. A
// server built without the web app serves a page that says so.
func Handler() http.Handler {
	sub, _ := fs.Sub(dist, "dist")
	return NewHandler(sub)
}

// NewHandler serves a web app's built files from fsys: a file it holds, or
// index.html for any other path, so the app's own routes load. A missing
// file under assets/ or with an extension, a path under /api and a hidden
// file get 404. A request from another origin is refused with a JSON
// [api.Error].
func NewHandler(fsys fs.FS) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")

		// The tailnet gate checks Origin strictly. This check keeps a
		// handler served without the gate from answering another site's
		// page.
		if origin := r.Header.Get("Origin"); origin != "" {
			if u, err := url.Parse(origin); err != nil || !strings.EqualFold(u.Host, r.Host) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: "cross-origin requests are refused"})
				return
			}
		}

		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "api" || strings.HasPrefix(name, "api/") || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
			http.NotFound(w, r)
			return
		}
		if name != "" && name != "index.html" {
			if serve(w, r, fsys, name) {
				return
			}
			if strings.HasPrefix(name, "assets/") || path.Ext(name) != "" {
				http.NotFound(w, r)
				return
			}
		}

		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if !serve(w, r, fsys, "index.html") {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeContent(w, r, "index.html", time.Time{}, strings.NewReader(fallbackHTML))
		}
	})
}

// serve writes the file name from fsys and reports whether there was one.
// Files under assets/ carry a hash in their names and never change, so
// browsers cache them for good. Anything else is checked again each time.
func serve(w http.ResponseWriter, r *http.Request, fsys fs.FS, name string) bool {
	f, err := fsys.Open(name)
	if err != nil {
		return false
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		return false
	}
	if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeContent(w, r, path.Base(name), info.ModTime(), f.(io.ReadSeeker)) //nolint:forcetypeassert // Embedded files seek.
	return true
}

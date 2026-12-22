package webui

import (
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

const fallbackHTML = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Nyte</title>
<p>This server has no web UI. Nyte ships it as the ui folder beside the nyte binary.</p>
</html>
`

func Handler(fsys fs.FS) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")

		if origin := r.Header.Get("Origin"); origin != "" {
			if u, err := url.Parse(origin); err != nil || !strings.EqualFold(u.Host, r.Host) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: "cross-origin requests are refused"})
				return
			}
		}

		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "api" || strings.HasPrefix(name, "api/") {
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

func serve(w http.ResponseWriter, r *http.Request, fsys fs.FS, name string) bool {
	f, err := fsys.Open(name)
	if err != nil {
		return false
	}
	defer f.Close()
	if info, err := f.Stat(); err != nil || info.IsDir() {
		return false
	}
	if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	// WARNING: an older build's files can carry newer dates, so a browser that revalidated by date would keep the wrong page.
	http.ServeContent(w, r, path.Base(name), time.Time{}, f.(io.ReadSeeker)) //nolint:forcetypeassert // Files on disk seek.
	return true
}

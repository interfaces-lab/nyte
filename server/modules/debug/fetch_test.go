package debug_test

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

// packed is a gzipped tar of the files, in the order of their names. A text
// that begins with -> is a link.
func packed(files map[string]string) []byte {
	var out bytes.Buffer
	zipped := gzip.NewWriter(&out)
	all := tar.NewWriter(zipped)
	for _, name := range slices.Sorted(maps.Keys(files)) {
		header := &tar.Header{Name: name, Mode: 0o644, Size: int64(len(files[name])), Typeflag: tar.TypeReg}
		if to, link := strings.CutPrefix(files[name], "->"); link {
			header.Typeflag, header.Linkname, header.Size = tar.TypeSymlink, to, 0
		}
		_ = all.WriteHeader(header)
		if header.Typeflag == tar.TypeReg {
			_, _ = all.Write([]byte(files[name]))
		}
	}
	_ = all.Close()
	_ = zipped.Close()
	return out.Bytes()
}

// downloads counts what each path of the fake release was asked for, by every
// test of this process: one that counts has a build no other test fetches.
var downloads sync.Map

func asked(path string) int64 {
	count, _ := downloads.LoadOrStore(path, new(atomic.Int64))
	return count.(*atomic.Int64).Load()
}

// fetchedRows are rows whose build a server of this process has. The build
// is a script that starts the fake.
func fetchedRows(self string) ([]debug.Adapter, *httptest.Server) {
	good := packed(map[string]string{"kit/start.sh": "exec '" + self + "' \"$@\"\n", "kit/lib/a.txt": "a"})
	climbs, links := packed(map[string]string{"../out.txt": "x"}), packed(map[string]string{"kit/a": "->/etc/passwd"})
	builds := map[string][]byte{"/good": good, "/declares": good, "/twice": good, "/runless": good, "/path": good, "/removed": good, "/full": good, "/short": good[:len(good)/2], "/changed": slices.Concat(good[:len(good)-1], []byte{'x'}), "/long": append(slices.Clone(good), 'x'), "/climbs": climbs, "/links": links}
	served := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count, _ := downloads.LoadOrStore(r.URL.Path, new(atomic.Int64))
		count.(*atomic.Int64).Add(1)
		if build, ok := builds[r.URL.Path]; ok {
			_, _ = w.Write(build)
			return
		}
		http.NotFound(w, r)
	}))
	row := func(name, url string, build []byte) debug.Adapter {
		sum := sha256.Sum256(build)
		return debug.Adapter{
			Name: name, Files: []string{"*." + name}, Needs: "nyte-test-" + name, Install: "it", Command: []string{"nyte-test-" + name, "{socket}"}, Reach: debug.Serves,
			Env: map[string]string{fakeVar: "parts"}, Launch: fakeRows(self)[0].Launch, Places: true, Logged: `^LOG: `,
			Fetch: &debug.Fetch{Version: "1.2.3", URL: url, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(build)), Needs: "sh", Command: []string{"sh", "{fetched}/kit/start.sh", "{socket}"}},
		}
	}
	onPath := row("path", served.URL+"/path", good)
	onPath.Needs = "sh"
	runless := row("runless", served.URL+"/runless", good)
	runless.Fetch.Needs = "nyte-test-no-node"
	return []debug.Adapter{
		row("good", served.URL+"/good", good), row("declares", served.URL+"/declares", good), row("twice", served.URL+"/twice", good), row("removed", served.URL+"/removed", good), row("full", served.URL+"/full", good),
		row("changed", served.URL+"/changed", good), row("short", served.URL+"/short", good), row("long", served.URL+"/long", good),
		row("climbs", served.URL+"/climbs", climbs), row("links", served.URL+"/links", links),
		row("absentbuild", served.URL+"/none", good), row("offline", "http://127.0.0.1:1/build", good),
		onPath, runless,
	}, served
}

type installed struct {
	Adapters []debug.Row `json:"adapters"`
	Fetched  bool        `json:"fetched"`
	Answer   code.Answer `json:"answer"`
}

// builds are the folders of the builds a server has, and what it left.
func builds(t *testing.T, app *nytetest.App) []string {
	t.Helper()
	held, _ := os.ReadDir(filepath.Join(app.Home(), "server", "adapters"))
	names := []string{}
	for _, build := range held {
		names = append(names, build.Name())
	}
	return names
}

func TestAnAdapterIsFetchedOnlyWhenToldToAndThenDebugs(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.good": cart})
	app := nytetest.New(t)
	owner := app.Owner()
	launch := func() outcome {
		t.Helper()
		return owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.good", "breakpoints": []params{{"path": "cart.good", "line": 6}}}).Decode[outcome]("")
	}

	before := asked("/good")
	without := launch()
	if without.Answer.State != code.Unavailable || without.Session != nil || without.Answer.Reason != "good is not installed: nyte-test-good is not on the PATH of the Nyte server; nyte debug adapters --install good fetches version 1.2.3, 0.0 MB" {
		t.Errorf("a launch without the adapter is answered %+v, want unavailable with the command that fetches it", without.Answer)
	}
	differ(t, "what was downloaded for it", asked("/good")-before, int64(0))

	got := owner.Call("debug.install", params{"adapter": "good"}).Decode[installed]("")
	if !got.Fetched || got.Answer.State != code.Complete || got.Adapters[0].State != "ready" || !got.Adapters[0].Build.Installed {
		t.Errorf("fetching it answered %+v, want it ready", got)
	}
	again := owner.Call("debug.install", params{"adapter": "good"}).Decode[installed]("")
	if again.Fetched || again.Answer.State != code.Complete || asked("/good")-before != 1 {
		t.Errorf("fetching it again answered %+v after %d downloads, want nothing fetched", again, asked("/good")-before)
	}
	at := launch()
	differ(t, "the stop under it", place(at.Session.Stop), "cart.good:6 in add on breakpoint")
	gone(t, local(t, at.Session.Stop, "adapter"))

	// It is there after the server starts again.
	app.Restart()
	differ(t, "the stop after a restart", place(launch().Session.Stop), "cart.good:6 in add on breakpoint")
}

func TestWhatIsNotTheBuildOrCantBeFetchedSaysSoAndLeavesNothing(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	owner := app.Owner()
	for name, want := range map[string]string{
		"changed": "changed 1.2.3 was not installed: what ", "short": "is not the build Nyte expects: its sha256 is ", "long": "is not the build Nyte expects: its sha256 is ",
		"climbs": "it could not be unpacked: ", "links": "it could not be unpacked: kit/a is not a file",
		"absentbuild": "/none answered 404 Not Found; nothing was left behind", "offline": "it could not be fetched: Get \"http://127.0.0.1:1/build\"",
		"absent":  "Nyte fetches no build of absent: nyte-test-no-such-adapter is not on the PATH",
		"runless": "nyte-test-no-node, which runs it, is not on the PATH",
	} {
		got := owner.Call("debug.install", params{"adapter": name}).Decode[installed]("")
		if got.Answer.State != code.Unavailable || got.Fetched && name != "runless" || !strings.Contains(got.Answer.Reason, want) {
			t.Errorf("fetching %s answered %+v, want unavailable with %q", name, got, want)
		}
		if name != "runless" {
			for _, left := range builds(t, app) {
				if !strings.HasPrefix(left, "runless-") {
					t.Errorf("fetching %s left %s", name, left)
				}
			}
		}
	}
	if _, err := os.Stat(filepath.Join(app.Home(), "server", "out.txt")); err == nil {
		t.Error("a build wrote a file outside its folder")
	}
	owner.Call("debug.install", params{"adapter": "nosuch"}).AssertCode(api.CodeBadRequest)
}

func TestTwoFetchesAtOnceDownloadOnceAndOneOnThePATHIsUsedAsItIs(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	owner := app.Owner()

	before := asked("/twice")
	both := []*nytetest.Stream{owner.Watch("debug.install", params{"adapter": "twice"}), owner.Watch("debug.install", params{"adapter": "twice"})}
	fetched := 0
	for _, one := range both {
		got := one.End().Decode[installed]("")
		if got.Answer.State != code.Complete || got.Adapters[0].State != "ready" {
			t.Errorf("one of two answered %+v, want it ready", got)
		}
		if got.Fetched {
			fetched++
		}
	}
	if fetched != 1 || asked("/twice")-before != 1 || len(builds(t, app)) != 1 {
		t.Errorf("%d of two calls fetched, with %d downloads and %v there; want one of each", fetched, asked("/twice")-before, builds(t, app))
	}

	path := owner.Call("debug.install", params{"adapter": "path"}).Decode[installed]("")
	if path.Fetched || path.Answer.State != code.Complete || !strings.HasSuffix(path.Adapters[0].Program, "/sh") || path.Adapters[0].Build.Installed || asked("/path") != 0 {
		t.Errorf("fetching an adapter that is on the PATH answered %+v after %d downloads, want nothing fetched", path, asked("/path"))
	}
}

func TestAFetchedAdapterIsStartedAsAFolderDeclaresIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.declares": cart, ".nyte/code.json": `{"version": 1, "adapters": {"declares": {"env": {"DECLARED": "yes"}}}}`})
	owner := nytetest.New(t).Owner()
	owner.Call("debug.install", params{"adapter": "declares"}).AssertOK()
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.declares", "breakpoints": []params{{"path": "cart.declares", "line": 6}}, "evaluate": []string{"$DECLARED"}}).Decode[outcome]("")
	if got.Answer.State != code.Complete {
		t.Fatalf("the answer is %+v, want complete", got.Answer)
	}
	differ(t, "the variable the folder declares", got.Values[0].Value, "yes")
}

func TestAFetchedAdapterIsRemovedUnlessASessionRunsUnderIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.removed": cart})
	app := nytetest.New(t)
	owner := app.Owner()
	owner.Call("debug.uninstall", params{"adapter": "removed"}).AssertCode(api.CodeNotFound)
	owner.Call("debug.install", params{"adapter": "removed"}).AssertOK()

	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.removed", "keep": true, "breakpoints": []params{{"path": "cart.removed", "line": 6}}}).Decode[outcome]("").Session.ID
	owner.Call("debug.uninstall", params{"adapter": "removed"}).AssertCode(api.CodeConflict)
	owner.Call("debug.stop", params{"session": kept}).AssertOK()
	settled(t, owner)
	removed := owner.Call("debug.uninstall", params{"adapter": "removed"}).Decode[installed]("")
	if removed.Adapters[0].State != "missing" || removed.Adapters[0].Build.Installed {
		t.Errorf("removing it answered %+v, want it missing", removed)
	}
	differ(t, "the builds left", builds(t, app), []string{})

	// A folder that can't be written leaves nothing, and says why.
	if err := os.Chmod(filepath.Join(app.Home(), "server", "adapters"), 0o500); err != nil {
		t.Fatal(err)
	}
	full := owner.Call("debug.install", params{"adapter": "full"}).Decode[installed]("")
	if full.Answer.State != code.Unavailable || !strings.Contains(full.Answer.Reason, "it could not be unpacked: ") || !strings.HasSuffix(full.Answer.Reason, "permission denied; nothing was left behind") {
		t.Errorf("fetching into a folder that can't be written answered %+v", full.Answer)
	}
	differ(t, "the builds left after it", builds(t, app), []string{})
}

package files

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
)

type fixture struct {
	Files      map[string]string `json:"files"`
	Symlinks   map[string]string `json:"symlinks"`
	Fifos      []string          `json:"fifos"`
	Unreadable []string          `json:"unreadable"`
	Cases      []struct {
		Name      string `json:"name"`
		Directory string `json:"directory"`
		Ignored   string `json:"ignored"`
	} `json:"cases"`
	Stats []string `json:"stats"`
	Wide  struct {
		Dirs  int `json:"dirs"`
		Files int `json:"files"`
	} `json:"wide"`
}

type golden struct {
	Scan map[string][]string `json:"scan"`
	Wide struct {
		Frames int      `json:"frames"`
		SHA256 string   `json:"sha256"`
		Last   []string `json:"last"`
	} `json:"wide"`
	Stat  map[string]string `json:"stat"`
	Bytes map[string]struct {
		Mime     string `json:"mime"`
		Meta     string `json:"meta"`
		Contents string `json:"contents"`
	} `json:"bytes"`
}

func readJSON(t *testing.T, name string, into any) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, into); err != nil {
		t.Fatal(err)
	}
}

func buildTree(t *testing.T, spec fixture) string {
	t.Helper()
	if os.Geteuid() == 0 {
		t.Skip("root reads unreadable folders")
	}
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for path, contents := range spec.Files {
		full := filepath.Join(root, path)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(contents), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for path, target := range spec.Symlinks {
		if err := os.Symlink(target, filepath.Join(root, path)); err != nil {
			t.Fatal(err)
		}
	}
	for _, path := range spec.Fifos {
		if err := syscall.Mkfifo(filepath.Join(root, path), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, path := range spec.Unreadable {
		full := filepath.Join(root, path)
		if err := os.Chmod(full, 0); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(full, 0o755) })
	}
	return root
}

func scanFrames(t *testing.T, request ScanRequest, root string) []string {
	t.Helper()
	var frames []string
	Scan(t.Context(), request, func(frame []byte) bool {
		frames = append(frames, strings.ReplaceAll(string(frame), root, "$ROOT"))
		return true
	})
	return frames
}

func TestNativeFilesMatchKernel(t *testing.T) {
	var spec fixture
	var want golden
	readJSON(t, "tree.json", &spec)
	readJSON(t, "golden.json", &want)
	root := buildTree(t, spec)

	for _, c := range spec.Cases {
		t.Run("scan/"+c.Name, func(t *testing.T) {
			request := ScanRequest{Root: root, Directory: c.Directory, Include: c.Ignored == "include"}
			if strings.HasPrefix(c.Directory, "$ROOT") {
				own := strings.Replace(c.Directory, "$ROOT", root, 1)
				request = ScanRequest{Root: own, Include: request.Include, Prefix: own}
			}
			got := scanFrames(t, request, root)
			if strings.Join(got, "\n") != strings.Join(want.Scan[c.Name], "\n") {
				t.Errorf("frames differ\n got: %s\nwant: %s", strings.Join(got, "\n"), strings.Join(want.Scan[c.Name], "\n"))
			}
		})
	}

	for _, path := range spec.Stats {
		t.Run("stat/"+path, func(t *testing.T) {
			got, err := Stat(filepath.Join(root, path))
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != want.Stat[path] {
				t.Errorf("got %s, want %s", got, want.Stat[path])
			}
		})
	}

	for path, w := range want.Bytes {
		t.Run("bytes/"+path, func(t *testing.T) {
			info, err := os.Stat(filepath.Join(root, path))
			if err != nil {
				t.Fatal(err)
			}
			file, err := OpenBytes(filepath.Join(root, path), info.Size(), w.Mime)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = file.Close() }()
			if string(file.Meta()) != w.Meta {
				t.Errorf("meta %s, want %s", file.Meta(), w.Meta)
			}
			var contents []byte
			for {
				piece, err := file.Next()
				if errors.Is(err, io.EOF) {
					break
				}
				if err != nil {
					t.Fatal(err)
				}
				contents = append(contents, piece...)
			}
			if string(contents) != w.Contents {
				t.Errorf("contents %q, want %q", contents, w.Contents)
			}
		})
	}
}

func TestScanPagesAndLimit(t *testing.T) {
	if testing.Short() {
		t.Skip("writes 50,010 files")
	}
	var spec fixture
	var want golden
	readJSON(t, "tree.json", &spec)
	readJSON(t, "golden.json", &want)
	root := t.TempDir()
	for d := range spec.Wide.Dirs {
		dir := filepath.Join(root, "d"+strconv.Itoa(d))
		if err := os.Mkdir(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		for f := range spec.Wide.Files {
			name := "f" + strings.Repeat("0", 5-len(strconv.Itoa(f))) + strconv.Itoa(f)
			if err := os.WriteFile(filepath.Join(dir, name), nil, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	got := scanFrames(t, ScanRequest{Root: root}, root)
	sum := sha256.Sum256([]byte(strings.Join(got, "\n")))
	if len(got) != want.Wide.Frames || hex.EncodeToString(sum[:]) != want.Wide.SHA256 {
		last := got[max(0, len(got)-2):]
		t.Errorf("%d frames ending %v, want %d ending %v", len(got), last, want.Wide.Frames, want.Wide.Last)
	}
}

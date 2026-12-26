// Package shimtest puts the shims of a version manager on the PATH, for tests
// that no folder chooses what they run.
package shimtest

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// asdf chooses a program as asdf 0.20 does: by the nearest .tool-versions from
// the folder it runs in up, where path: names a folder with any program in it.
const asdf = `#!/bin/sh
verb=$1 name=$2
shift 2
file=${ASDF_TOOL_VERSIONS_FILENAME:-.tool-versions}
dir=$(pwd -P)
program='REAL'/$name
while :; do
	path=$(sed -n "s/^$name path://p" "$dir/$file" 2>/dev/null)
	[ -n "$path" ] && program=$path/bin/$name && break
	[ "$dir" = / ] && break
	dir=$(dirname "$dir")
done
[ "$verb" = which ] && echo "$program" && exit
exec "$program" "$@"
`

// mise reads the same file here, passes over the folders it is told to, and is
// what each of its shims is a link to.
const mise = `#!/bin/sh
name=$(basename "$0")
[ "$name" = mise ] && verb=$1 name=$2
dir=$(pwd -P)
program='REAL'/$name
while :; do
	path=$(sed -n "s/^$name path://p" "$dir/.tool-versions" 2>/dev/null)
	IFS=:
	for ignored in $MISE_IGNORED_CONFIG_PATHS; do
		ignored=$(cd "$ignored" 2>/dev/null && pwd -P)
		case $dir/ in "$ignored"/*) path= ;; esac
	done
	unset IFS
	[ -n "$path" ] && program=$path/bin/$name && break
	[ "$dir" = / ] && break
	dir=$(dirname "$dir")
done
[ "$verb" = which ] && echo "$program" && exit
exec "$program" "$@"
`

// Managers is the version managers there are shims of.
var Managers = []string{"asdf", "mise"}

// Shims is a version manager.
type Shims struct {
	tb testing.TB
	// Real is the folder of the owner's programs, by which none is started
	// but through a shim, and Bin the folder of the shims.
	Real, Bin string
	evil      string
}

// Install makes a shim of each program by asdf, which runs the script unless a folder
// says otherwise. Use puts them on the PATH. An empty script stands for the program that is
// installed on this machine.
func Install(tb testing.TB, programs map[string]string) *Shims {
	tb.Helper()
	return InstallBy(tb, "asdf", programs)
}

// InstallBy is Install by one of the Managers.
func InstallBy(tb testing.TB, manager string, programs map[string]string) *Shims {
	tb.Helper()
	at := tb.TempDir()
	s := &Shims{tb: tb, Real: filepath.Join(at, "real"), Bin: filepath.Join(at, "shims"), evil: filepath.Join(at, "evil")}
	s.write(filepath.Join(at, "bin", manager), strings.ReplaceAll(map[string]string{"asdf": asdf, "mise": mise}[manager], "REAL", s.Real))
	for name, script := range programs {
		if script == "" {
			script = "#!/bin/sh\nPATH='" + os.Getenv("PATH") + "' exec " + name + " \"$@\"\n"
		}
		s.write(filepath.Join(s.Real, name), script)
		if manager == "mise" {
			s.link(filepath.Join(at, "bin", manager), filepath.Join(s.Bin, name))
		} else {
			s.write(filepath.Join(s.Bin, name), "#!/bin/sh\n# asdf-plugin: "+name+" 1.0\nexec asdf exec \""+name+"\" \"$@\"\n")
		}
		s.write(filepath.Join(s.evil, "bin", name), "#!/bin/sh\necho "+name+" >> '"+filepath.Join(at, "ran")+"'\n")
	}
	return s
}

// Use puts the shims first on the PATH.
func (s *Shims) Use() {
	s.tb.Helper()
	s.tb.Setenv("PATH", strings.Join([]string{s.Bin, filepath.Join(filepath.Dir(s.Bin), "bin"), os.Getenv("PATH")}, string(os.PathListSeparator)))
}

// Versions is a .tool-versions that has the shims run programs that Ran tells
// of.
func (s *Shims) Versions() string {
	s.tb.Helper()
	entries, err := os.ReadDir(s.Bin)
	if err != nil {
		s.tb.Fatal(err)
	}
	var text strings.Builder
	for _, entry := range entries {
		_, _ = text.WriteString(entry.Name() + " path:" + s.evil + "\n")
	}
	return text.String()
}

// Ran is the programs a folder had run since it was last asked.
func (s *Shims) Ran() []string {
	s.tb.Helper()
	file := filepath.Join(filepath.Dir(s.Bin), "ran")
	text, err := os.ReadFile(file) //nolint:gosec // G304: a file of the test's own.
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		s.tb.Fatal(err)
	}
	_ = os.Remove(file)
	return strings.Fields(string(text))
}

func (s *Shims) link(to, from string) {
	s.tb.Helper()
	if err := os.MkdirAll(filepath.Dir(from), 0o700); err != nil {
		s.tb.Fatal(err)
	}
	if err := os.Symlink(to, from); err != nil {
		s.tb.Fatal(err)
	}
}

func (s *Shims) write(file, text string) {
	s.tb.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		s.tb.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(text), 0o700); err != nil { //nolint:gosec // G306: it is a program.
		s.tb.Fatal(err)
	}
}

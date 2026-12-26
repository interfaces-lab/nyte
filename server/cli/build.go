package cli

import (
	"bytes"
	"crypto/sha256"
	"debug/elf"
	"debug/macho"
	"encoding/binary"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

const (
	buildLength = 12
	// goBuildWithin is how far into the code the linker puts Go's build ID,
	// as go tool buildid looks for it.
	goBuildWithin = 32 << 10
)

var goBuildStart, goBuildEnd = []byte("\xff Go build ID: \""), []byte("\"\n \xff")

// thisBuild tells this executable from every other build of nyte. It is a
// short hash of the build ID Go links into it, which itself hashes all the
// linker wrote, so the executable's tens of megabytes aren't read each time
// the server starts. An executable without one is hashed whole.
func thisBuild() (string, error) {
	executable, err := procinfo.Executable()
	if err != nil {
		return "", err
	}
	return buildOf(executable)
}

func buildOf(executable string) (string, error) {
	file, err := os.Open(filepath.Clean(executable))
	if err != nil {
		return "", err
	}
	defer func() { _ = file.Close() }()

	hash := sha256.New()
	if linked := goBuildID(file); len(linked) > 0 {
		_, _ = hash.Write(linked)
	} else if _, err := io.Copy(hash, io.NewSectionReader(file, 0, 1<<62)); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil))[:buildLength], nil
}

func goBuildID(executable io.ReaderAt) []byte {
	if image, err := macho.NewFile(executable); err == nil {
		code := image.Section("__text")
		if code == nil {
			return nil
		}
		start := make([]byte, min(code.Size, goBuildWithin))
		n, _ := code.ReadAt(start, 0)
		_, after, _ := bytes.Cut(start[:n], goBuildStart)
		id, _, found := bytes.Cut(after, goBuildEnd)
		if !found {
			return nil
		}
		return id
	}
	if image, err := elf.NewFile(executable); err == nil {
		section := image.Section(".note.go.buildid")
		if section == nil {
			return nil
		}
		// A note is its name's length, its text's, its type, then its name,
		// "Go" padded to 4 bytes, and its text.
		note, err := section.Data()
		if err != nil || len(note) < 16 {
			return nil
		}
		return note[16:min(len(note), 16+int(binary.NativeEndian.Uint32(note[4:])))]
	}
	return nil
}

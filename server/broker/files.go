package broker

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	readLines    = 2000
	readBytes    = 32 << 10
	lineBytes    = 2000
	binaryWithin = 8000
	countWithin  = 64 << 20
	listEntries  = 500
	ignoredNamed = 20
)

type readInput struct {
	Path   string `json:"path" jsonschema:"the file, as an absolute path, relative to the chat's folder, or starting with ~ for the owner's home"`
	Offset int    `json:"offset,omitzero" jsonschema:"the first line to read, counting from 1; 1 when left out"`
	Limit  int    `json:"limit,omitzero" jsonschema:"how many lines to read; 2000 when left out"`
}

func (b *Broker) readFile(_ context.Context, call *chats.ToolCall, input readInput) (string, chats.Outcome) {
	if input.Offset < 0 || input.Limit < 0 {
		return "offset and limit count lines from 1.", chats.OutcomeError
	}
	path, refused := b.resolve(call, input.Path)
	if refused != "" {
		return refused, chats.OutcomeError
	}
	failed := func(err error) (string, chats.Outcome) {
		return fmt.Sprintf("Couldn't read %s: %v", input.Path, err), chats.OutcomeError
	}

	info, err := os.Stat(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return input.Path + " is not there.", chats.OutcomeError
	case err != nil:
		return failed(err)
	case info.IsDir():
		return input.Path + " is a folder; list shows what is in it.", chats.OutcomeError
	case !info.Mode().IsRegular():
		return input.Path + " is not a regular file.", chats.OutcomeError
	case info.Size() == 0:
		return input.Path + " is empty.", chats.OutcomeOK
	}
	file, err := os.Open(path) //nolint:gosec // Reading any file the server can read is what read is for.
	if err != nil {
		return failed(err)
	}
	defer file.Close()

	lines := bufio.NewReaderSize(file, 64<<10)
	head, _ := lines.Peek(binaryWithin)
	if mime := chats.ImageType(head); mime != "" {
		return readImage(call, input.Path, filepath.Base(path), lines, mime, info.Size())
	}
	if bytes.IndexByte(head, 0) >= 0 {
		return fmt.Sprintf("%s is not text: it is %d bytes of binary data, and read shows only text.", input.Path, info.Size()), chats.OutcomeError
	}

	first := cmp.Or(input.Offset, 1)
	limit := min(cmp.Or(input.Limit, readLines), math.MaxInt-first)
	number := 0
	for ; number < first-1; number++ {
		if _, _, err := nextLine(lines, 0); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return failed(err)
		}
	}

	var shown strings.Builder
	rest := 0
	for number < first-1+limit {
		line, cut, err := nextLine(lines, lineBytes)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return failed(err)
		}
		numbered := fmt.Sprintf("%6d\t%s", number+1, cutLine(line, cut))
		if shown.Len() > 0 && shown.Len()+1+len(numbered) > readBytes {
			rest = 1
			break
		}
		if shown.Len() > 0 {
			shown.WriteByte('\n')
		}
		shown.WriteString(numbered)
		number++
	}
	if number < first {
		return fmt.Sprintf("%s has %d %s; offset %d is past the end.", input.Path, number, noun(number, "line", "lines"), first), chats.OutcomeError
	}

	if rest == 0 {
		_, _, err := nextLine(lines, 0)
		if errors.Is(err, io.EOF) {
			return shown.String(), chats.OutcomeOK
		}
		if err != nil {
			return failed(err)
		}
		rest = 1
	}
	if info.Size() > countWithin {
		return fmt.Sprintf("%s\n… the file goes on past line %d, %d bytes in all; continue with offset %d.", shown.String(), number, info.Size(), number+1), chats.OutcomeOK
	}
	for {
		_, _, err := nextLine(lines, 0)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return failed(err)
		}
		rest++
	}
	return fmt.Sprintf("%s\n… %d more %s; continue with offset %d.", shown.String(), rest, noun(rest, "line", "lines"), number+1), chats.OutcomeOK
}

// readImage answers with the image a file holds, for the model to see.
func readImage(call *chats.ToolCall, shown, name string, file io.Reader, mime string, size int64) (string, chats.Outcome) {
	if size > chats.ImageBytes {
		return fmt.Sprintf("%s is an image, %s, of %.1f MB, and read shows images of up to %d MB.", shown, mime, float64(size)/(1<<20), chats.ImageBytes>>20), chats.OutcomeError
	}
	data, err := io.ReadAll(io.LimitReader(file, chats.ImageBytes+1))
	if err != nil {
		return fmt.Sprintf("Couldn't read %s: %v", shown, err), chats.OutcomeError
	}
	said, err := call.Image(data, name)
	if err != nil {
		return fmt.Sprintf("%s is an image, %s, that can't be shown: %v.", shown, mime, err), chats.OutcomeError
	}
	return strings.TrimSpace(fmt.Sprintf("%s is an image, %s, %d bytes. %s", shown, mime, len(data), said)), chats.OutcomeOK
}

// nextLine reads the next line without its line ending, keeping at most keep
// bytes of it and counting the bytes it cut. It answers io.EOF only when no
// line is left.
func nextLine(r *bufio.Reader, keep int) ([]byte, int, error) {
	var line []byte
	cut, read := 0, 0
	for {
		chunk, err := r.ReadSlice('\n')
		read += len(chunk)
		chunk = bytes.TrimSuffix(chunk, []byte("\n"))
		take := min(len(chunk), max(0, keep-len(line)))
		line = append(line, chunk[:take]...)
		cut += len(chunk) - take
		switch {
		case errors.Is(err, bufio.ErrBufferFull):
			continue
		case errors.Is(err, io.EOF) && read > 0:
			err = nil
		}
		if cut == 0 {
			line = bytes.TrimSuffix(line, []byte("\r"))
		}
		return line, cut, err
	}
}

// cutLine is line as text, ending on a whole character with a note of the
// bytes cut when it was cut.
func cutLine(line []byte, cut int) string {
	if cut == 0 {
		return strings.ToValidUTF8(string(line), "\uFFFD")
	}
	kept := len(line)
	for back := 1; back <= utf8.UTFMax && back <= kept; back++ {
		if utf8.RuneStart(line[kept-back]) {
			if !utf8.FullRune(line[kept-back:]) {
				kept -= back
			}
			break
		}
	}
	return fmt.Sprintf("%s… [%d more bytes on this line]", strings.ToValidUTF8(string(line[:kept]), "\uFFFD"), cut+len(line)-kept)
}

type listInput struct {
	Path  string `json:"path,omitzero" jsonschema:"the folder to list, as an absolute path, relative to the chat's folder, or starting with ~ for the owner's home; the chat's folder when left out"`
	Limit int    `json:"limit,omitzero" jsonschema:"how many entries to show; 500 when left out"`
}

func (b *Broker) listFolder(ctx context.Context, call *chats.ToolCall, input listInput) (string, chats.Outcome) {
	if input.Limit < 0 {
		return "limit counts entries from 1.", chats.OutcomeError
	}
	shownPath := cmp.Or(input.Path, ".")
	dir, refused := b.resolve(call, input.Path)
	if refused != "" {
		return refused, chats.OutcomeError
	}

	switch info, statErr := os.Stat(dir); {
	case errors.Is(statErr, fs.ErrNotExist):
		return shownPath + " is not there.", chats.OutcomeError
	case statErr != nil:
		return fmt.Sprintf("Couldn't list %s: %v", shownPath, statErr), chats.OutcomeError
	case !info.IsDir():
		return shownPath + " is a file; read shows what is in it.", chats.OutcomeError
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Sprintf("Couldn't list %s: %v", shownPath, err), chats.OutcomeError
	}

	ignored, ignoredHere, err := workspace.IgnoredIn(ctx, dir)
	if err != nil {
		return "Couldn't ask git what it ignores: " + err.Error(), chats.OutcomeError
	}

	var names, left []string
	for _, entry := range entries {
		name := entry.Name()
		switch {
		case name == ".git":
			continue
		case entry.IsDir():
			name += "/"
		case !entry.Type().IsRegular() && entry.Type()&fs.ModeSymlink == 0:
			continue
		}
		if !ignoredHere && ignored[name] {
			left = append(left, name)
		} else {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	slices.Sort(left)

	shown := names[:min(len(names), cmp.Or(input.Limit, listEntries))]
	lines := slices.Clone(shown)
	if more := len(names) - len(shown); more > 0 {
		lines = append(lines, fmt.Sprintf("… %d more %s; pass a larger limit to see them.", more, noun(more, "entry", "entries")))
	}
	if len(left) > 0 {
		named := strings.Join(left[:min(len(left), ignoredNamed)], ", ")
		if len(left) > ignoredNamed {
			named += fmt.Sprintf(" and %d more", len(left)-ignoredNamed)
		}
		lines = append(lines, "Left out because git ignores them: "+named+".")
	}
	if ignoredHere {
		lines = append(lines, "git ignores this folder and everything in it.")
	}
	if len(lines) == 0 {
		return shownPath + " is empty.", chats.OutcomeOK
	}
	return strings.Join(lines, "\n"), chats.OutcomeOK
}

func noun(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

// resolve answers path as an absolute path, or says why it can't. ~ is the
// owner's home, and a relative path starts from the chat's folder, or from the
// home in a chat with none, as shell's commands do.
func (b *Broker) resolve(call *chats.ToolCall, path string) (string, string) {
	path = cmp.Or(path, ".")
	if rest, ok := strings.CutPrefix(path, "~"); ok && (rest == "" || rest[0] == '/') {
		if b.home == "" {
			return "", "The owner's home is unknown, so " + path + " leads nowhere; give an absolute path."
		}
		return filepath.Join(b.home, rest), ""
	}
	if filepath.IsAbs(path) {
		return filepath.Clean(path), ""
	}
	base := cmp.Or(call.Folder, b.home)
	if base == "" {
		return "", "This chat has no folder and the owner's home is unknown, so " + path + " leads nowhere; give an absolute path."
	}
	return filepath.Join(base, path), ""
}

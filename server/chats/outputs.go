package chats

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"unicode/utf8"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

const resultLimit = 64 << 10

// clipResult keeps a result's text within resultLimit. A longer one is saved
// whole in a file under Outputs, and the text cut short names it, so a model
// reads the rest from disk and a client through the attachments path. The
// message carries the file as its second part, which maintenance keeps while
// the chat does.
func (c *Chats) clipResult(ctx context.Context, run id.Run, text string) (string, *Part, error) {
	if len(text) <= resultLimit {
		return text, nil, nil
	}
	if c.Outputs == "" {
		return "", nil, apiErrf(api.CodeInternal, "runs.result takes up to %d bytes of text on a server with no folder to keep longer output in", resultLimit)
	}
	ran, err := requireRun(ctx, c.store, run)
	if err != nil {
		return "", nil, err
	}

	folder := filepath.Join(c.Outputs, ran.Chat.String(), uuid.NewV7().String())
	if made := os.MkdirAll(folder, 0o700); made != nil {
		return "", nil, made
	}
	path := filepath.Join(folder, "output.txt")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // G304: path is a new file under Outputs named by a parsed chat ID and a new UUID.
	if err != nil {
		return "", nil, err
	}
	_, err = file.WriteString(text)
	if err == nil {
		err = file.Sync()
	}
	if closed := errors.Join(err, file.Close()); closed != nil {
		return "", nil, closed
	}

	note := fmt.Sprintf("\n\n[The output is %d bytes and was cut here. All of it is in %s.]", len(text), path)
	cut := resultLimit - len(note)
	for !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + note, &Part{Type: PartFile, Path: path, Name: "output.txt", Mime: "text/plain; charset=utf-8", Size: int64(len(text))}, nil
}

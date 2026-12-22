package chats

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"unicode/utf8"
	"uuid"

	"github.com/interfaces-lab/nyte/server/internal/id"
)

const resultLimit = 64 << 10

func (c *Chats) clipResult(chat id.Chat, text string) (string, *Part, error) {
	if len(text) <= resultLimit {
		return text, nil, nil
	}
	folder := filepath.Join(c.outputs, chat.String(), uuid.NewV7().String())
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

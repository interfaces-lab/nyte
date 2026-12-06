package chats

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// attachmentLimit is the most runs.attachment reads of one file. It is base64
// on the control socket, and more than a model takes as one image.
const attachmentLimit = 20 << 20

// Attachment is a file sent with a message, named by its path on the
// server's host: absolute, or relative to the chat's folder.
type Attachment struct {
	Path string `json:"path"`
}

type attachmentParams struct {
	api.Object

	Run  id.Run `json:"run"`
	Path string `json:"path"`
}

type attachmentResult struct {
	api.Object

	Base64 string `json:"base64"`
	Mime   string `json:"mime"`
}

// userMessage is one of the owner's messages: its text, then a part for each
// of its files.
func userMessage(text string, files []store.File) Message {
	message := textMessage(RoleUser, text)

	for _, file := range files {
		message.Parts = append(message.Parts, Part{Type: PartFile, Path: file.Path, Name: file.Name, Mime: file.Mime, Size: file.Size})
	}

	return message
}

// resolve turns the files a message names into absolute paths, finding a
// relative one in the chat's folder.
func resolve(folder string, files []Attachment) ([]string, error) {
	paths := make([]string, len(files))

	for i, file := range files {
		switch {
		case file.Path == "":
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("files[%d] has no path", i)}
		case filepath.IsAbs(file.Path):
			paths[i] = filepath.Clean(file.Path)
		case folder == "":
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the file %q is a relative path, and the chat has no folder to find it in; give an absolute path", file.Path)}
		default:
			paths[i] = filepath.Join(folder, file.Path)
		}
	}

	return paths, nil
}

// describe reads what each file part will say of its file, and refuses the
// message when any can't be read.
func describe(paths []string) ([]store.File, error) {
	files := make([]store.File, len(paths))

	for i, path := range paths {
		var err error

		if files[i], err = Describe(path); err != nil {
			return nil, err
		}
	}

	return files, nil
}

// Describe reads what a file part says of the file at path: its leaf name,
// its media type and its size. It refuses a path that isn't a regular file it
// can read.
func Describe(path string) (store.File, error) {
	// Stat comes first because opening a named pipe would wait for a writer.
	info, err := os.Stat(path)
	if err != nil {
		return store.File{}, unreadable(path, err)
	}

	if !info.Mode().IsRegular() {
		return store.File{}, &api.Error{Code: api.CodeBadRequest, Message: path + " isn't a regular file, so it can't be sent"}
	}

	file, err := os.Open(path) //nolint:gosec // G304: the owner chooses the files to send, and nothing else reaches here.
	if err != nil {
		return store.File{}, unreadable(path, err)
	}

	defer file.Close()

	head := make([]byte, 512)

	read, err := io.ReadFull(file, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return store.File{}, unreadable(path, err)
	}

	return store.File{Path: path, Name: filepath.Base(path), Mime: mediaType(path, head[:read]), Size: info.Size()}, nil
}

func unreadable(path string, err error) error {
	code := api.CodeBadRequest
	if errors.Is(err, fs.ErrNotExist) {
		code = api.CodeNotFound
	}

	if failed, ok := errors.AsType[*fs.PathError](err); ok {
		err = failed.Err
	}

	return &api.Error{Code: code, Message: fmt.Sprintf("%s can't be read: %v", path, err)}
}

// mediaType says what a file holds. Its content decides, because a model is
// given an image as the type it says; the name refines content that is only
// known to be text or bytes, unless the name claims an image, a video or a
// sound that the content isn't.
func mediaType(path string, head []byte) string {
	sniffed, _, _ := mime.ParseMediaType(http.DetectContentType(head))
	named, _, _ := mime.ParseMediaType(mime.TypeByExtension(filepath.Ext(path)))

	if named == "" || sniffed != "text/plain" && sniffed != "application/octet-stream" {
		return sniffed
	}

	for _, claim := range []string{"image/", "video/", "audio/"} {
		if strings.HasPrefix(named, claim) {
			return sniffed
		}
	}

	return named
}

// Attached returns the file at path that was sent to the chat: a file part of
// one of its entries, on any branch, or a file of a message waiting in its
// inbox. Any other path is refused, so a caller reads only what was sent.
func (c *Chats) Attached(ctx context.Context, chat id.Chat, path string) (store.File, error) {
	var sent *store.File

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		if _, err := requireChat(ctx, from, chat); err != nil {
			return err
		}

		entries, err := store.EntriesAfter[Message](ctx, from, chat, 0)
		if err != nil {
			return err
		}

		for _, entry := range entries {
			for _, part := range entry.Body.Parts {
				if part.Type == PartFile && part.Path == path {
					sent = &store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size}
				}
			}
		}

		waiting, err := store.Inbox(ctx, from, chat)
		if err != nil {
			return err
		}

		for _, message := range waiting {
			for _, file := range message.Files {
				if file.Path == path {
					sent = &file
				}
			}
		}

		return nil
	})
	if err != nil {
		return store.File{}, err
	}

	if sent == nil {
		return store.File{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%q isn't a file sent to chat %s", path, chat)}
	}

	return *sent, nil
}

// readAttachment gives the engine the bytes of a file sent to its run's chat,
// which it can't read itself.
func (c *Chats) readAttachment(ctx context.Context, engine api.Engine, p attachmentParams) (attachmentResult, error) {
	run, err := requireRun(ctx, c.store, p.Run)
	if err != nil {
		return attachmentResult{}, err
	}

	if _, claimErr := c.requireClaim(run, engine); claimErr != nil {
		return attachmentResult{}, claimErr
	}

	if _, sentErr := c.Attached(ctx, run.Chat, p.Path); sentErr != nil {
		return attachmentResult{}, sentErr
	}

	now, err := Describe(p.Path)
	if err != nil {
		return attachmentResult{}, err
	}

	if now.Size <= attachmentLimit {
		file, err := os.Open(p.Path)
		if err != nil {
			return attachmentResult{}, unreadable(p.Path, err)
		}

		defer file.Close()

		// The file can grow after it was described, so the limit holds on what
		// is read.
		content, err := io.ReadAll(io.LimitReader(file, attachmentLimit+1))
		if err != nil {
			return attachmentResult{}, unreadable(p.Path, err)
		}

		if len(content) <= attachmentLimit {
			return attachmentResult{Base64: base64.StdEncoding.EncodeToString(content), Mime: now.Mime}, nil
		}

		now.Size = int64(len(content))
	}

	return attachmentResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s is %.1f MB, and runs.attachment reads files of up to %d MB", p.Path, float64(now.Size)/(1<<20), attachmentLimit>>20)}
}

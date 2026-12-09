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

const attachmentLimit = 20 << 20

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

func userMessage(text string, files []store.File) Message {
	message := textMessage(RoleUser, text)

	for _, file := range files {
		message.Parts = append(message.Parts, Part{Type: PartFile, Path: file.Path, Name: file.Name, Mime: file.Mime, Size: file.Size})
	}

	return message
}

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

func Describe(path string) (store.File, error) {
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

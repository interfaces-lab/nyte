package chats

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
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
	msg := textMessage(RoleUser, text)
	for _, f := range files {
		msg.Parts = append(msg.Parts, Part{Type: PartFile, Path: f.Path, Name: f.Name, Mime: f.Mime, Size: f.Size})
	}
	return msg
}

func resolvePaths(folder string, files []Attachment) ([]string, error) {
	var paths []string
	for i, f := range files {
		switch {
		case f.Path == "":
			return nil, apiErrf(api.CodeBadRequest, "files[%d] has no path", i)
		case filepath.IsAbs(f.Path):
			paths = append(paths, filepath.Clean(f.Path))
		case folder == "":
			return nil, apiErrf(api.CodeBadRequest, "the file %q is a relative path, and the chat has no folder to find it in; give an absolute path", f.Path)
		default:
			paths = append(paths, filepath.Join(folder, f.Path))
		}
	}
	return paths, nil
}

func describeFiles(paths []string) ([]store.File, error) {
	var files []store.File
	for _, path := range paths {
		file, err := Describe(path)
		if err != nil {
			return nil, err
		}
		files = append(files, file)
	}
	return files, nil
}

func Describe(path string) (store.File, error) {
	info, err := os.Stat(path)
	if err != nil {
		return store.File{}, unreadable(path, err)
	}
	if !info.Mode().IsRegular() {
		return store.File{}, apiErr(api.CodeBadRequest, path+" isn't a regular file, so it can't be sent")
	}
	file, err := os.Open(path) //nolint:gosec // G304: the owner chooses the files to send.
	if err != nil {
		return store.File{}, unreadable(path, err)
	}
	defer file.Close()

	var head [512]byte
	read, err := io.ReadFull(file, head[:])
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return store.File{}, unreadable(path, err)
	}
	return store.File{Path: path, Name: filepath.Base(path), Mime: detectMime(path, head[:read]), Size: info.Size()}, nil
}

func detectMime(path string, head []byte) string {
	sniffed, _, _ := mime.ParseMediaType(http.DetectContentType(head))
	named, _, _ := mime.ParseMediaType(mime.TypeByExtension(filepath.Ext(path)))
	if named != "" && (sniffed == "text/plain" || sniffed == "application/octet-stream") &&
		!strings.HasPrefix(named, "image/") && !strings.HasPrefix(named, "video/") && !strings.HasPrefix(named, "audio/") {
		return named
	}
	return sniffed
}

func unreadable(path string, err error) error {
	code := api.CodeBadRequest
	if errors.Is(err, fs.ErrNotExist) {
		code = api.CodeNotFound
	}
	if failed, ok := errors.AsType[*fs.PathError](err); ok {
		err = failed.Err
	}
	return apiErrf(code, "%s can't be read: %v", path, err)
}

func (c *Chats) Attached(ctx context.Context, chat id.Chat, path string) (store.File, error) {
	var sent *store.File
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		if _, err := requireChat(ctx, from, chat); err != nil {
			return err
		}
		waiting, err := store.Inbox(ctx, from, chat)
		if err != nil {
			return err
		}
		for _, msg := range slices.Backward(waiting) {
			for _, f := range slices.Backward(msg.Files) {
				if f.Path == path {
					sent = &f
					return nil
				}
			}
		}
		entries, err := store.EntriesAfter[Message](ctx, from, chat, 0)
		if err != nil {
			return err
		}
		for _, entry := range slices.Backward(entries) {
			for _, part := range slices.Backward(entry.Body.Parts) {
				if part.Type == PartFile && part.Path == path {
					sent = &store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size}
					return nil
				}
			}
		}
		return nil
	}); err != nil {
		return store.File{}, err
	}
	if sent == nil {
		return store.File{}, apiErrf(api.CodeNotFound, "%q isn't a file sent to chat %s", path, chat)
	}
	return *sent, nil
}

func (c *Chats) readAttachment(ctx context.Context, engine api.Engine, p attachmentParams) (attachmentResult, error) {
	run, _, err := c.requireClaimed(ctx, c.store, p.Run, engine)
	if err != nil {
		return attachmentResult{}, err
	}
	if _, attachErr := c.Attached(ctx, run.Chat, p.Path); attachErr != nil {
		return attachmentResult{}, attachErr
	}
	info, err := os.Stat(p.Path)
	if err != nil {
		return attachmentResult{}, unreadable(p.Path, err)
	}
	if !info.Mode().IsRegular() {
		return attachmentResult{}, apiErr(api.CodeBadRequest, p.Path+" isn't a regular file, so it can't be sent")
	}
	size := info.Size()
	if size <= attachmentLimit {
		file, openErr := os.Open(p.Path)
		if openErr != nil {
			return attachmentResult{}, unreadable(p.Path, openErr)
		}
		defer file.Close()

		content, readErr := io.ReadAll(io.LimitReader(file, attachmentLimit+1))
		if readErr != nil {
			return attachmentResult{}, unreadable(p.Path, readErr)
		}
		if len(content) <= attachmentLimit {
			return attachmentResult{Base64: base64.StdEncoding.EncodeToString(content), Mime: detectMime(p.Path, content[:min(len(content), 512)])}, nil
		}
		size = int64(len(content))
	}
	return attachmentResult{}, apiErrf(api.CodeBadRequest, "%s is %.1f MB, and runs.attachment reads files of up to %d MB", p.Path, float64(size)/(1<<20), attachmentLimit>>20)
}

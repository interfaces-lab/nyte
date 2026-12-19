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
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const attachmentLimit = 20 << 20

// Attachment names a file to send with a message by its path on the server's
// host, absolute or relative to the chat's folder.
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

// Describe returns the file part a message carries for the file at path: its
// path, name, media type and size. It returns an API error when path isn't a
// regular file the server can read.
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

// Uploaded is the path inside the attachments folder dir of a file part's
// path, chat/upload/name, when path names a file the server saved in a folder
// of dir's name. A part keeps the absolute path it was saved with, so a home
// moved since finds its uploads by this tail.
func Uploaded(dir, path string) (string, bool) {
	names := strings.Split(path, string(filepath.Separator))
	if len(names) < 4 {
		return "", false
	}
	folder, chat, upload, name := names[len(names)-4], names[len(names)-3], names[len(names)-2], names[len(names)-1]
	var named id.Chat
	parsed, err := uuid.Parse(upload)
	if folder != filepath.Base(dir) || named.UnmarshalText([]byte(chat)) != nil || err != nil || parsed.String() != upload || name == "" {
		return "", false
	}
	return filepath.Join(chat, upload, name), true
}

// located is where the file at path is now: under Outputs when path names an
// upload found there, and otherwise path as it was sent.
func (c *Chats) located(path string) string {
	if inside, ok := Uploaded(c.Outputs, path); ok {
		if now := filepath.Join(c.Outputs, inside); now != path {
			if _, err := os.Lstat(now); err == nil {
				return now
			}
		}
	}
	return path
}

// Attached returns the file at path that a message sent to chat, waiting or
// landed, with its path set to where the file is found now. It returns a
// not-found API error when chat doesn't exist or no message sent that file.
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
		file, found, err := store.AttachedFile(ctx, from, chat, path)
		if err != nil {
			return err
		}
		if found {
			sent = &file
		}
		return nil
	}); err != nil {
		return store.File{}, err
	}
	if sent == nil {
		return store.File{}, apiErrf(api.CodeNotFound, "%q isn't a file sent to chat %s", path, chat)
	}
	sent.Path = c.located(sent.Path)
	return *sent, nil
}

func (c *Chats) readAttachment(ctx context.Context, engine api.Engine, p attachmentParams) (attachmentResult, error) {
	run, _, err := c.requireClaimed(ctx, c.store, p.Run, engine)
	if err != nil {
		return attachmentResult{}, err
	}
	attached, err := c.Attached(ctx, run.Chat, p.Path)
	if err != nil {
		return attachmentResult{}, err
	}
	path := attached.Path
	info, err := os.Stat(path)
	if err != nil {
		return attachmentResult{}, unreadable(path, err)
	}
	if !info.Mode().IsRegular() {
		return attachmentResult{}, apiErr(api.CodeBadRequest, path+" isn't a regular file, so it can't be sent")
	}
	size := info.Size()
	if size <= attachmentLimit {
		file, err := os.Open(path) //nolint:gosec // G304: path is a file sent to the run's chat, where it is now.
		if err != nil {
			return attachmentResult{}, unreadable(path, err)
		}
		defer file.Close()

		content, readErr := io.ReadAll(io.LimitReader(file, attachmentLimit+1))
		if readErr != nil {
			return attachmentResult{}, unreadable(path, readErr)
		}
		if len(content) <= attachmentLimit {
			return attachmentResult{Base64: base64.StdEncoding.EncodeToString(content), Mime: detectMime(path, content[:min(len(content), 512)])}, nil
		}
		size = int64(len(content))
	}
	return attachmentResult{}, apiErrf(api.CodeBadRequest, "%s is %.1f MB, and runs.attachment reads files of up to %d MB", path, float64(size)/(1<<20), attachmentLimit>>20)
}

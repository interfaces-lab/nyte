package chats

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

type readParams struct {
	api.Object

	Run   id.Run `json:"run"`
	Path  string `json:"path"`
	Line  int    `json:"line,omitzero"`
	Limit int    `json:"limit,omitzero"`
}

type readResult struct {
	api.Object

	Text string `json:"text"`
}

func (c *Chats) readFile(ctx context.Context, engine api.Engine, p readParams) (readResult, error) {
	if p.Path == "" {
		return readResult{}, &api.Error{Code: api.CodeBadRequest, Message: "runs.read: path is empty"}
	}

	if p.Line < 0 || p.Limit < 0 {
		return readResult{}, &api.Error{Code: api.CodeBadRequest, Message: "runs.read: line and limit must be non-negative"}
	}

	run, err := requireRun(ctx, c.store, p.Run)
	if err != nil {
		return readResult{}, err
	}

	work, err := c.requireClaim(run, engine)
	if err != nil {
		return readResult{}, err
	}

	if work.folder == "" {
		return readResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("runs.read: chat %s has no folder", run.Chat)}
	}

	if c.folders == nil {
		return readResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("runs.read: %s isn't available", p.Path)}
	}

	rel, err := relativeInFolder(work.folder, p.Path)
	if err != nil {
		return readResult{}, err
	}

	text, err := c.folders.ReadText(work.folder, rel)
	if err != nil {
		return readResult{}, err
	}

	return readResult{Text: sliceLines(text, p.Line, p.Limit)}, nil
}

func relativeInFolder(folder, path string) (string, error) {
	target := path
	if !filepath.IsAbs(target) {
		target = filepath.Join(folder, target)
	}

	if rel, err := filepath.Rel(folder, target); err == nil && filepath.IsLocal(rel) && rel != "." {
		return rel, nil
	}

	if realFolder, err := filepath.EvalSymlinks(folder); err == nil {
		if rel, err := filepath.Rel(realFolder, target); err == nil && filepath.IsLocal(rel) && rel != "." {
			return rel, nil
		}
	}

	return "", &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("runs.read: %q is outside %s", path, folder)}
}

func sliceLines(text string, line, limit int) string {
	if line <= 1 && limit == 0 {
		return text
	}

	lines := strings.Split(text, "\n")
	start := 0

	if line > 1 {
		start = line - 1
	}

	if start >= len(lines) {
		return ""
	}

	end := len(lines)
	if limit > 0 {
		end = min(start+limit, end)
	}

	return strings.Join(lines[start:end], "\n")
}

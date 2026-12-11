package chats

import (
	"context"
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
		return readResult{}, apiErr(api.CodeBadRequest, "runs.read: path is empty")
	}
	if p.Line < 0 || p.Limit < 0 {
		return readResult{}, apiErr(api.CodeBadRequest, "runs.read: line and limit must be non-negative")
	}
	run, work, err := c.requireClaimed(ctx, c.store, p.Run, engine)
	if err != nil {
		return readResult{}, err
	}
	if work.folder == "" {
		return readResult{}, apiErrf(api.CodeBadRequest, "runs.read: chat %s has no folder", run.Chat)
	}
	if c.folders == nil {
		return readResult{}, apiErrf(api.CodeNotFound, "runs.read: %s isn't available", p.Path)
	}

	target := p.Path
	if !filepath.IsAbs(target) {
		target = filepath.Join(work.folder, target)
	}
	rel, err := filepath.Rel(work.folder, target)
	if err != nil || !filepath.IsLocal(rel) || rel == "." {
		if realFolder, evalErr := filepath.EvalSymlinks(work.folder); evalErr == nil {
			rel, err = filepath.Rel(realFolder, target)
		}
	}
	if err != nil || !filepath.IsLocal(rel) || rel == "." {
		return readResult{}, apiErrf(api.CodeBadRequest, "runs.read: %q is outside %s", p.Path, work.folder)
	}

	text, err := c.folders.ReadText(work.folder, rel)
	if err != nil {
		return readResult{}, err
	}
	for skip := p.Line - 1; skip > 0; skip-- {
		i := strings.IndexByte(text, '\n')
		if i < 0 {
			return readResult{}, nil
		}
		text = text[i+1:]
	}
	if p.Limit > 0 {
		for rest, take := text, p.Limit; take > 0; {
			i := strings.IndexByte(rest, '\n')
			if i < 0 {
				break
			}
			if take--; take == 0 {
				text = text[:len(text)-len(rest)+i]
				break
			}
			rest = rest[i+1:]
		}
	}
	return readResult{Text: text}, nil
}

package workspace

import (
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
)

type FilesChange struct {
	api.Object
	Cursor     Cursor   `json:"cursor"`
	From       Cursor   `json:"from,omitzero" jsonschema:"the cursor of the event before, whose listing this event changes; absent when the event lists the whole folder"`
	Root       string   `json:"root"`
	Files      []string `json:"files,omitzero" jsonschema:"the paths listed now that weren't, or every path listed when from is absent"`
	Ignored    []string `json:"ignored,omitzero" jsonschema:"the paths ignored now that weren't, or every path ignored when from is absent"`
	Removed    []string `json:"removed,omitzero" jsonschema:"the paths neither listed nor ignored any more"`
	Unreadable []string `json:"unreadable,omitzero" jsonschema:"every folder in files that couldn't be read, so what it holds isn't listed"`
	Truncated  bool     `json:"truncated,omitzero"`
	Partial    bool     `json:"partial,omitzero" jsonschema:"the folder is still being listed: the paths so far are the ones nearest the top, and the events after this one add the rest until one comes without partial"`
}

func (w *Workspace) watchFiles(ctx context.Context, _ api.Owner, p folderParams, emit func(FilesChange) error) (api.None, error) {
	t, release, err := w.tree(string(p.Folder))
	if err != nil {
		return api.None{}, err
	}
	defer release()
	t.stream.Flush()
	sent, from := &listing{}, Cursor(0)
	for {
		now, cursor, wake, err := w.latest(ctx, t)
		if err != nil {
			return api.None{}, err
		}
		if now != sent {
			leftFiles, files := difference(sent.files, now.files)
			leftIgnored, ignored := difference(sent.ignored, now.ignored)
			gone, _ := difference(leftFiles, ignored)
			goneIgnored, _ := difference(leftIgnored, files)
			event := FilesChange{Cursor: cursor, From: from, Root: t.root, Files: files, Ignored: ignored, Removed: slices.Concat(gone, goneIgnored), Unreadable: now.unreadable, Truncated: now.truncated, Partial: now.partial}
			slices.Sort(event.Removed)
			if from == 0 || len(files)+len(ignored)+len(event.Removed) > 0 || !slices.Equal(now.unreadable, sent.unreadable) || now.partial != sent.partial {
				if err := emit(event); err != nil {
					return api.None{}, err
				}
				from = cursor
			}
		}
		sent = now
		if now.partial {
			continue
		}
		if err := waitSettled(ctx, wake); err != nil {
			return api.None{}, err
		}
	}
}

func difference(a, b []string) (onlyA, onlyB []string) {
	for len(a)+len(b) > 0 {
		switch {
		case len(b) == 0 || len(a) > 0 && a[0] < b[0]:
			onlyA, a = append(onlyA, a[0]), a[1:]
		case len(a) == 0 || b[0] < a[0]:
			onlyB, b = append(onlyB, b[0]), b[1:]
		default:
			a, b = a[1:], b[1:]
		}
	}
	return onlyA, onlyB
}

// Listed lists the files and folders in a folder as the first event of
// files.watch does: sorted, a folder with a slash at its end, and without what
// git ignores. truncated says the folder holds more than were listed.
func (w *Workspace) Listed(ctx context.Context, folder string) (files []string, truncated bool, err error) {
	t, release, err := w.tree(folder)
	if err != nil {
		return nil, false, err
	}
	defer release()
	t.stream.Flush()
	now, _, _, err := w.latest(ctx, t)
	for err == nil && now.partial {
		now, _, _, err = w.latest(ctx, t)
	}
	if err != nil {
		return nil, false, err
	}
	return now.files, now.truncated, nil
}

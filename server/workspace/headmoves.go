package workspace

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// headLogLimit is how much of the end of HEAD's log is read.
const headLogLimit = 256 << 10

// movers are the git commands that write files as they move HEAD, as its log
// names them. A commit isn't one: it takes the files as they are.
var movers = []string{"am", "checkout", "cherry-pick", "merge", "pull", "rebase", "reset", "revert"}

// HeadMoves says which commit HEAD is at, and how git itself changed the file
// at path since HEAD was at since: the text before and after, for what git did
// between two commits of somebody's. While it can't tell, as during a rebase or
// when what the file holds isn't what HEAD has, it answers since again.
func (w *Workspace) HeadMoves(ctx context.Context, path, since string, holds func() string) (head string, moves [][2]string) {
	r, release, err := w.repository(ctx, filepath.Dir(path))
	if err != nil {
		return since, nil
	}
	defer release()
	inside, ok := relPath(r.root, path)
	if !ok {
		return since, nil
	}
	log, err := headLog(r.gitDir)
	if err != nil || len(log) == 0 {
		return since, nil
	}
	head = log[len(log)-1].to
	if head == since {
		return head, nil
	}
	at := len(log)
	for i, entry := range slices.Backward(log) {
		if entry.to == since {
			at = i + 1
			break
		}
		if entry.from == since {
			at = i
			break
		}
	}
	var ran []headMove
	for i, entry := range log[at:] {
		switch {
		case !slices.Contains(movers, entry.by):
		case len(ran) > 0 && i > 0 && slices.Contains(movers, log[at+i-1].by):
			ran[len(ran)-1].to = entry.to
		default:
			ran = append(ran, entry)
		}
	}
	if len(ran) == 0 {
		return head, nil
	}
	for _, dir := range []string{"rebase-merge", "rebase-apply"} {
		if _, err := os.Lstat(filepath.Join(r.gitDir, dir)); err == nil {
			return since, nil
		}
	}
	blob := func(commit string) (string, bool) {
		data, err := r.askAtMost(ctx, r.env, nil, patchLimit+1, "cat-file", "blob", commit+":"+inside)
		return string(data), err == nil && len(data) <= patchLimit
	}
	if now, ok := blob(head); !ok || now != holds() {
		return since, nil
	}
	for _, move := range ran {
		before, had := blob(move.from)
		after, has := blob(move.to)
		if had && has && before != after {
			moves = append(moves, [2]string{before, after})
		}
	}
	return head, moves
}

// headMove is an entry of HEAD's log: the command that made it, and the commits
// it moved between.
type headMove struct{ from, to, by string }

func headLog(gitDir string) ([]headMove, error) {
	file, err := os.Open(filepath.Join(gitDir, "logs", "HEAD")) //nolint:gosec // G304: git names the folder its log is in.
	if err != nil {
		return nil, err
	}
	defer file.Close()
	if _, err := file.Seek(-headLogLimit, io.SeekEnd); err != nil {
		if _, err := file.Seek(0, io.SeekStart); err != nil {
			return nil, err
		}
	}
	data, err := io.ReadAll(file)
	if err != nil {
		return nil, err
	}
	var log []headMove
	for line := range bytes.Lines(data) {
		who, did, _ := strings.Cut(strings.TrimSuffix(string(line), "\n"), "\t")
		if ids := strings.Fields(who); len(ids) > 2 && len(ids[0]) == len(ids[1]) {
			by, _, _ := strings.Cut(did, ":")
			by, _, _ = strings.Cut(by, " ")
			log = append(log, headMove{ids[0], ids[1], by})
		}
	}
	return log, nil
}

// GitWakes is for waiting until something changes in the repository of folder.
// Without one, wait never ends.
func (w *Workspace) GitWakes(ctx context.Context, folder string) (wait func() <-chan struct{}, release func()) {
	r, release, err := w.repository(ctx, folder)
	if err != nil {
		return func() <-chan struct{} { return nil }, func() {}
	}
	return r.wait, release
}

package workspace

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// movers are the git commands that write files as they move HEAD, as its log
// names them. A commit isn't one: it takes the files as they are.
var movers = []string{"am", "checkout", "cherry-pick", "merge", "pull", "rebase", "reset", "revert"}

// HeadMoves says which commit HEAD is at, and how git itself changed the file
// at path since HEAD was at since: the text before and after, for what git did
// between two commits of somebody's. While it can't tell, as during a rebase or
// when the file, which holds text, isn't as HEAD has it, it answers since again.
func (w *Workspace) HeadMoves(ctx context.Context, path, since, text string) (head string, moves [][2]string) {
	r, release, err := w.repository(ctx, filepath.Dir(path))
	if err != nil {
		return since, nil
	}
	defer release()
	log, err := os.ReadFile(filepath.Join(r.gitDir, "logs", "HEAD"))
	if err != nil {
		return since, nil
	}
	var ran [][2]string
	seen, moving := false, false
	for line := range strings.Lines(string(log)) {
		ids, did, _ := strings.Cut(line, "\t")
		from, rest, _ := strings.Cut(ids, " ")
		head, _, _ = strings.Cut(rest, " ")
		if from == since {
			ran, seen, moving = nil, true, false
		}
		by, _, _ := strings.Cut(did, " ")
		mover := slices.Contains(movers, strings.TrimSuffix(by, ":"))
		switch {
		case !seen || !mover:
		case moving:
			ran[len(ran)-1][1] = head
		default:
			ran = append(ran, [2]string{from, head})
		}
		moving = seen && mover
		if head == since {
			ran, seen, moving = nil, true, false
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
	inside, _ := relPath(r.root, path)
	blob := func(commit string) (string, error) {
		data, err := r.git(ctx, "cat-file", "blob", commit+":"+inside)
		return string(data), err
	}
	if now, err := blob(head); err != nil || now != text {
		return since, nil
	}
	for _, move := range ran {
		before, missing := blob(move[0])
		after, gone := blob(move[1])
		if missing == nil && gone == nil {
			moves = append(moves, [2]string{before, after})
		}
	}
	return head, moves
}

// GitWoken is closed when something next changes in the repository of folder,
// and never without one.
func (w *Workspace) GitWoken(ctx context.Context, folder string) <-chan struct{} {
	r, release, err := w.repository(ctx, folder)
	if err != nil {
		return nil
	}
	defer release()
	return r.wait()
}

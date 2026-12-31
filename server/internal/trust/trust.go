// Package trust says which folders the owner trusts.
package trust

import (
	"context"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"

	"github.com/interfaces-lab/nyte/server/workspace"
)

type place struct {
	device, file uint64
	rest         string
}

func placeOf(path string) place {
	rest := ""
	for at := path; ; at = filepath.Dir(at) {
		if info, err := os.Stat(at); err == nil {
			if stat, ok := info.Sys().(*syscall.Stat_t); ok {
				return place{device: uint64(stat.Dev), file: stat.Ino, rest: strings.ToLower(rest)} //nolint:gosec // G115: a device's number differs in type by system, and only has to stay the same.
			}
		}
		if at == filepath.Dir(at) {
			return place{rest: strings.ToLower(path)}
		}
		rest = filepath.Join(filepath.Base(at), rest)
	}
}

// Same says whether two paths lead to one folder.
func Same(a, b string) bool { return placeOf(a) == placeOf(b) }

const hopsLimit = 4

type decided struct {
	folders map[place]bool
	denied  bool
	home    string
	said    bool
}

func read(decisions map[string]bool, home string) decided {
	d := decided{folders: make(map[place]bool, len(decisions)), home: home}
	for name, trusted := range decisions {
		at := placeOf(name)
		if trusted && at.rest != "" {
			continue
		}
		if before, ok := d.folders[at]; ok {
			trusted = trusted && before
		}
		d.folders[at] = trusted
	}
	d.denied = slices.Contains(slices.Collect(maps.Values(d.folders)), false)
	return d
}

func (d decided) nearest(folder string) (at int, trusted bool) {
	var home place
	if d.home != "" {
		home = placeOf(d.home)
	}
	for at := folder; ; at = filepath.Dir(at) {
		here := placeOf(at)
		if here == home {
			return 0, false
		}
		if trusted, ok := d.folders[here]; ok {
			return len(at), trusted
		}
		if at == filepath.Dir(at) {
			return 0, false
		}
	}
}

// Of says whether the owner trusts a folder: as they decided for it or the nearest folder above it.
//
// WARNING: this is asked about folders nobody trusts, so it must start nothing
// that the folder can choose.
func Of(ctx context.Context, decisions map[string]bool, folder, home string) (bool, error) {
	if folder == "" || !slices.Contains(slices.Collect(maps.Values(decisions)), true) {
		return false, nil
	}
	answer, err := Ask(ctx, decisions, folder, home)
	return answer.Trusted, err
}

func (d decided) of(ctx context.Context, folder string, hops int) (at int, trusted bool, err error) {
	from, trusted := d.nearest(folder)
	if from == len(folder) || from > 0 && (!trusted || !d.denied) {
		return from, trusted, nil
	}
	if hops == 0 {
		if d.said {
			return from, trusted, nil
		}
		return len(folder), false, nil
	}
	at = from
	for inner := folder; ; {
		checkout, err := workspace.CheckoutOf(ctx, inner)
		if err != nil || checkout.Top == "" {
			return at, trusted, err
		}
		top := checkout.Top
		said, yes := 0, false
		if checkout.Unsure {
			if !d.said {
				said = len(top)
			}
		} else if checkout.Main != "" {
			if said, yes, err = d.of(ctx, filepath.Join(checkout.Main, strings.TrimPrefix(folder, top)), hops-1); err != nil {
				return 0, false, err
			}
			if said > 0 {
				said = len(top) + max(0, said-len(checkout.Main))
			}
		}
		switch {
		case !yes && said > from:
			return said, false, nil
		case yes && !trusted && workspace.Above(d.home, top) == "":
			at, trusted = said, true
		}
		if top == filepath.Dir(top) {
			return at, trusted, nil
		}
		inner = filepath.Dir(top)
	}
}

// Answer is what the owner decided that counts for a folder.
type Answer struct {
	Trusted bool
	// Denied is the folder they denied, itself or above it, or empty.
	Denied string
	// Own says the folder is the home or holds it.
	Own bool
}

// Ask is Of, with what else was decided around the folder.
func Ask(ctx context.Context, decisions map[string]bool, folder, home string) (Answer, error) {
	folder, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return Answer{}, nil //nolint:nilerr // A folder that can't be found is not trusted.
	}
	answer := Answer{Own: home != "" && workspace.Above(home, folder) != ""}
	if len(decisions) == 0 {
		return answer, nil
	}
	at, trusted, err := read(decisions, home).of(ctx, folder, hopsLimit)
	switch {
	case err != nil:
		return Answer{}, err
	case trusted:
		answer.Trusted = true
	case at > 0:
		answer.Denied = folder[:at]
	}
	return answer, nil
}

// Below is the first folder that was denied below a folder, or nothing.
func Below(ctx context.Context, decisions map[string]bool, folder string) (string, error) {
	if !slices.Contains(slices.Collect(maps.Values(decisions)), false) {
		return "", nil
	}
	folders := []string{folder}
	checkout, err := workspace.CheckoutOf(ctx, folder)
	if err != nil {
		return "", err
	}
	if checkout.Main != "" {
		folders = append(folders, checkout.Main)
	}
	for _, name := range slices.Sorted(maps.Keys(decisions)) {
		if !decisions[name] && slices.ContainsFunc(folders, func(f string) bool { return workspace.Above(name, f) != "" }) {
			return name, nil
		}
	}
	return "", nil
}

// Repository says whether the owner trusts a folder, the repository it is in and everything below both.
func Repository(ctx context.Context, decisions map[string]bool, folder, home string) (bool, error) {
	if yes, err := Of(ctx, decisions, folder, home); err != nil || !yes {
		return false, err
	}
	resolved, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return false, nil //nolint:nilerr // A folder that can't be found is not trusted.
	}
	checkout, err := workspace.CheckoutOf(ctx, resolved)
	if err != nil || checkout.Unsure {
		return false, err
	}
	at, really := holder(folder), holder(resolved)
	folders := []string{folder, at, keeper(at), really, keeper(really), checkout.Top, checkout.Main}
	slices.Sort(folders)
	for _, at := range slices.Compact(folders) {
		if at == "" {
			continue
		}
		if yes, err := Of(ctx, decisions, at, home); err != nil || !yes {
			return false, err
		}
		if denied, err := Below(ctx, decisions, at); err != nil || denied != "" {
			return false, err
		}
	}
	return true, nil
}

func holder(path string) string {
	for at := path; ; at = filepath.Dir(at) {
		git := filepath.Join(at, ".git")
		if info, err := os.Stat(git); err == nil {
			if _, err := os.Stat(filepath.Join(git, "HEAD")); err == nil || !info.IsDir() {
				return at
			}
		}
		if at == filepath.Dir(at) {
			return ""
		}
	}
}

func keeper(top string) string {
	link := filepath.Join(top, ".git")
	if info, err := os.Lstat(link); top == "" || err != nil || !info.Mode().IsRegular() {
		return ""
	}
	written, err := os.ReadFile(link) //nolint:gosec // G304: the .git of a folder the owner opened, and only a path is taken from it.
	if err != nil {
		return ""
	}
	git, found := strings.CutPrefix(strings.TrimSpace(string(written)), "gitdir:")
	if git = strings.TrimSpace(git); !found {
		return ""
	}
	if !filepath.IsAbs(git) {
		git = filepath.Join(top, git)
	}
	if really, err := filepath.EvalSymlinks(git); err != nil || filepath.Base(filepath.Dir(really)) != "worktrees" {
		return ""
	}
	main := filepath.Dir(filepath.Dir(filepath.Dir(git)))
	if _, err := os.Stat(filepath.Join(main, ".git")); err != nil { //nolint:gosec // G703: it is only looked for.
		return ""
	}
	return main
}

// Distrust lists the folders that an agent with a trust of its own has to take for untrusted.
func Distrust(ctx context.Context, decisions map[string]bool, folder, home string) ([]string, error) {
	d := read(decisions, home)
	if d.said = true; !d.denied || folder == "" {
		return nil, nil
	}
	denies := func(folder string) (bool, error) {
		at, trusted, err := d.of(ctx, resolve(folder), hopsLimit)
		return at > 0 && !trusted, err
	}
	whole, err := denies(folder)
	if err != nil {
		return nil, err
	}
	var folders []string
	for _, given := range []string{folder, resolve(folder)} {
		top := holder(given)
		main := keeper(top)
		for at := given; ; at = filepath.Dir(at) {
			denied := whole
			if !denied {
				if denied, err = denies(at); err != nil {
					return nil, err
				}
			}
			twin := ""
			if main != "" && workspace.Above(at, top) != "" {
				twin = filepath.Join(main, strings.TrimPrefix(at, top))
				if !denied {
					if denied, err = denies(twin); err != nil {
						return nil, err
					}
				}
			}
			if denied {
				folders = append(folders, at, resolve(at))
			}
			if denied && at == top && twin != "" {
				folders = append(folders, twin, resolve(twin))
			}
			if at == filepath.Dir(at) {
				break
			}
		}
	}
	slices.Sort(folders)
	return slices.Compact(folders), nil
}

// Names is what keeps a decision on a folder: the names to forget and those to keep it under.
func Names(decisions map[string]bool, folder string, trusted bool) (forget, names []string) {
	at := placeOf(folder)
	for name := range decisions {
		if placeOf(name) == at {
			forget = append(forget, name)
		}
	}
	names = []string{resolve(folder)}
	if !trusted {
		names = append(names, folder)
	}
	return forget, names
}

// Folders lists the folders that were trusted by themselves, each once.
func Folders(decisions map[string]bool) []string {
	kept := map[place]string{}
	for name, trusted := range decisions {
		at := placeOf(name)
		if before, ok := kept[at]; !trusted || ok && before == "" {
			kept[at] = ""
		} else {
			kept[at] = max(before, resolve(name))
		}
	}
	folders := []string{}
	for _, name := range kept {
		if name != "" {
			folders = append(folders, name)
		}
	}
	slices.Sort(folders)
	return folders
}

func resolve(folder string) string {
	if resolved, err := filepath.EvalSymlinks(folder); err == nil {
		return resolved
	}
	return folder
}

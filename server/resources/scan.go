package resources

import (
	"cmp"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	subSkillDepth  = 5
	racyWindow     = 10 * time.Millisecond
	maxCachedRoots = 64
)

type trustMode uint8

const (
	untrusted trustMode = iota
	trusted
)

type scanMode uint8

const (
	scanCatalog scanMode = iota
	scanInstructions
)

type stampKind uint8

const (
	stampMissing stampKind = iota
	stampDir
	stampFile
	stampLink
)

var (
	contextNames     = []string{"AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"}
	skillFolders     = []string{".nyte/skills", ".agents/skills", ".gemini/skills"}
	frontmatterBlock = regexp.MustCompile(`(?s)^---\r?\n(.*?)\r?\n---(?:\r?\n|$)`)
	frontmatterField = regexp.MustCompile(`^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$`)
)

type (
	loaded struct {
		file    ContextFile
		content string
		real    string
		entry   string
	}
	scanned struct {
		trusted          bool
		contexts         []loaded
		skills           []Skill
		preloaded        []Skill
		system, appended string
	}
	pathStamp struct {
		path  string
		mtime int64
		size  int64
		kind  stampKind
	}
	cachedSkills struct {
		stamps    []pathStamp
		skills    []Skill
		cacheable bool
		now       time.Time
	}
)

func (c *cachedSkills) valid() bool {
	for _, s := range c.stamps {
		var (
			info fs.FileInfo
			err  error
		)
		if s.kind == stampLink {
			info, err = os.Lstat(s.path)
		} else {
			info, err = os.Stat(s.path)
		}
		switch s.kind {
		case stampMissing:
			if err == nil {
				return false
			}
		case stampDir:
			if err != nil || !info.IsDir() || info.ModTime().UnixNano() != s.mtime {
				return false
			}
		case stampFile, stampLink:
			if err != nil || info.ModTime().UnixNano() != s.mtime || info.Size() != s.size {
				return false
			}
		}
	}
	return true
}

func (c *cachedSkills) record(path string, kind stampKind) bool {
	var (
		info fs.FileInfo
		err  error
	)
	if kind == stampLink {
		info, err = os.Lstat(path)
	} else {
		info, err = os.Stat(path)
	}
	if err != nil || (kind == stampDir && !info.IsDir()) {
		c.stamps = append(c.stamps, pathStamp{path: path, kind: stampMissing})
		return false
	}
	if c.now.Sub(info.ModTime()) <= racyWindow {
		c.cacheable = false
	}
	c.stamps = append(c.stamps, pathStamp{path: path, mtime: info.ModTime().UnixNano(), size: info.Size(), kind: kind})
	return true
}

// readSkill reads the front matter of the SKILL.md at path. It stamps the
// file before reading it, so an edit during the read invalidates the entry,
// and keeps a file it can't read out of the cache: fixing its mode changes
// neither its time nor its size.
func (c *cachedSkills) readSkill(path string) (map[string]string, bool) {
	if !c.record(path, stampFile) {
		return nil, false
	}
	content, ok := readText(path)
	if !ok {
		c.cacheable = false
		return nil, false
	}
	return frontmatter(content), true
}

func (r *Resources) scan(folder string, trust trustMode, mode scanMode, extended []Skill) scanned {
	trustedFolder := ""
	if trust == trusted {
		trustedFolder = folder
	}
	found := scanned{
		trusted:  trust == trusted,
		contexts: contextFiles(trustedFolder, r.home, mode),
	}

	var skills []Skill
	if folder != "" && folder != r.home && (mode == scanCatalog || trust == trusted) {
		skills = append(skills, r.skillsFor(folder, ScopeProject)...)
	}
	if r.home != "" {
		skills = append(skills, r.skillsFor(r.home, ScopeUser)...)
	}
	skills = byName(append(skills, extended...))

	if mode == scanCatalog {
		found.skills = skills
		return found
	}

	found.preloaded = skills
	promptFile := func(name string) string {
		if trustedFolder != "" {
			if text, ok := readText(filepath.Join(trustedFolder, ".nyte", name)); ok {
				return text
			}
		}
		if r.home == "" {
			return ""
		}
		text, _ := readText(filepath.Join(r.home, ".nyte", name))
		return text
	}
	found.system, found.appended = promptFile("SYSTEM.md"), promptFile("APPEND_SYSTEM.md")
	return found
}

func (r *Resources) skillsFor(root string, scope Scope) []Skill {
	key := string(scope) + "\x00" + root
	r.cacheMu.Lock()
	entry := r.cached[key]
	r.cacheMu.Unlock()
	if entry != nil && entry.valid() {
		return entry.skills
	}

	fresh := scanSkillsRoot(root, scope)
	if fresh.cacheable {
		r.cacheMu.Lock()
		if len(r.cached) >= maxCachedRoots {
			clear(r.cached)
		}
		r.cached[key] = fresh
		r.cacheMu.Unlock()
	}
	return fresh.skills
}

func scanSkillsRoot(root string, scope Scope) *cachedSkills {
	type linkEntry struct{ name, dir string }
	var (
		links []linkEntry
		seen  = map[string]struct{}{}
		out   = &cachedSkills{cacheable: true, now: time.Now()}
	)

	visit := func(name, dir, target string) {
		if _, dup := seen[target]; dup {
			return
		}
		seen[target] = struct{}{}
		if !out.record(dir, stampDir) {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if e.Name() == "SKILL.md" {
				path := filepath.Join(dir, "SKILL.md")
				if fields, ok := out.readSkill(path); ok {
					out.skills = append(out.skills, Skill{Name: cmp.Or(fields["name"], name), Description: fields["description"], Scope: scope, Path: path})
				}
				break
			}
		}
		out.skills = appendSubSkills(out.skills, dir, name, scope, entries, subSkillDepth-1, out)
	}

	realRoot := realPath(root)
	// Visit real directories first so duplicate symlinks yield to real folders.
	for _, folder := range skillFolders {
		base := filepath.Join(root, folder)
		if !out.record(base, stampDir) {
			continue
		}
		entries, err := os.ReadDir(base)
		if err != nil || len(entries) == 0 {
			continue
		}
		realBase := realPath(base)
		parent, sub, _ := strings.Cut(folder, "/")
		if pInfo, err := os.Lstat(filepath.Join(root, parent)); err == nil && pInfo.Mode()&fs.ModeSymlink == 0 {
			if bInfo, err := os.Lstat(base); err == nil && bInfo.Mode()&fs.ModeSymlink == 0 {
				realBase = filepath.Join(realRoot, parent, sub)
			}
		}
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), ".") {
				continue
			}
			dir := filepath.Join(base, entry.Name())
			if entry.Type()&fs.ModeSymlink != 0 {
				out.record(dir, stampLink)
				links = append(links, linkEntry{name: entry.Name(), dir: dir})
			} else if entry.IsDir() {
				visit(entry.Name(), dir, filepath.Join(realBase, entry.Name()))
			}
		}
	}
	for _, l := range links {
		target, err := filepath.EvalSymlinks(l.dir)
		if err != nil {
			out.cacheable = false
			continue
		}
		if info, err := os.Stat(target); err != nil || !info.IsDir() {
			out.cacheable = false
			continue
		}
		visit(l.name, l.dir, target)
	}
	return out
}

// SkillsAt loads an extension skill directory and any nested sub-skills beneath it.
func SkillsAt(dir string) []Skill {
	unkept := &cachedSkills{now: time.Now()}
	path := filepath.Join(dir, "SKILL.md")
	fields, _ := unkept.readSkill(path)
	name := cmp.Or(fields["name"], filepath.Base(dir))
	skills := []Skill{{Name: name, Description: fields["description"], Scope: ScopeExtension, Path: path}}
	if entries, err := os.ReadDir(dir); err == nil {
		skills = appendSubSkills(skills, dir, name, ScopeExtension, entries, subSkillDepth-1, unkept)
	}
	return skills
}

func appendSubSkills(skills []Skill, dir, prefix string, scope Scope, entries []fs.DirEntry, depth int, rec *cachedSkills) []Skill {
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") || entry.Name() == "node_modules" {
			continue
		}
		at, named := filepath.Join(dir, entry.Name()), prefix+"/"+entry.Name()
		if !rec.record(at, stampDir) {
			continue
		}
		if depth == 0 {
			path := filepath.Join(at, "SKILL.md")
			if fields, ok := rec.readSkill(path); ok {
				skills = append(skills, Skill{Name: named, Description: fields["description"], Scope: scope, Path: path})
			}
			continue
		}
		sub, err := os.ReadDir(at)
		if err != nil {
			continue
		}
		for _, e := range sub {
			if e.Name() == "SKILL.md" {
				path := filepath.Join(at, "SKILL.md")
				if fields, ok := rec.readSkill(path); ok {
					skills = append(skills, Skill{Name: named, Description: fields["description"], Scope: scope, Path: path})
				}
				break
			}
		}
		skills = appendSubSkills(skills, at, named, scope, sub, depth-1, rec)
	}
	return skills
}

func byName(skills []Skill) []Skill {
	if len(skills) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(skills))
	kept := skills[:0]
	for _, s := range skills {
		if _, dup := seen[s.Name]; !dup {
			seen[s.Name] = struct{}{}
			kept = append(kept, s)
		}
	}
	slices.SortFunc(kept, func(a, b Skill) int { return strings.Compare(a.Name, b.Name) })
	return kept
}

func contextFiles(folder, home string, mode scanMode) []loaded {
	var candidates []loaded
	if home != "" {
		if own, ok := contextIn(filepath.Join(home, ".nyte"), ScopeUser, mode); ok {
			candidates = append(candidates, own)
		}
	}
	if folder != "" {
		shadowed := shadowedContext(folder)
		var above []string
		for at := folder; at != filepath.Dir(at); {
			at = filepath.Dir(at)
			above = append(above, at)
		}
		slices.Reverse(above)
		for _, at := range above {
			if ancestor, ok := contextIn(at, ScopeAncestor, mode); ok && ancestor.entry != shadowed {
				candidates = append(candidates, ancestor)
			}
		}
		if own, ok := contextIn(folder, ScopeProject, mode); ok {
			candidates = append(candidates, own)
		}
	}

	seen := make(map[string]struct{}, len(candidates))
	files := candidates[:0]
	for _, c := range candidates {
		if _, dup := seen[c.real]; !dup {
			seen[c.real] = struct{}{}
			files = append(files, c)
		}
	}
	return files
}

func contextIn(dir string, scope Scope, mode scanMode) (loaded, bool) {
	for _, name := range contextNames {
		path := filepath.Join(dir, name)
		linfo, err := os.Lstat(path)
		if err != nil {
			continue
		}
		isLink := linfo.Mode()&fs.ModeSymlink != 0
		var content string
		switch {
		case mode == scanInstructions:
			var ok bool
			if content, ok = readText(path); !ok {
				continue
			}
		case isLink:
			if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
				continue
			}
		case !linfo.Mode().IsRegular():
			continue
		}
		key := name
		if scope == ScopeAncestor {
			key = path
		}
		entry := filepath.Join(realPath(dir), name)
		resolved := entry
		if isLink {
			resolved = realPath(path)
		}
		return loaded{
			file:    ContextFile{ID: "context:" + string(scope) + ":" + key, Name: name, Scope: scope, Path: path},
			content: content,
			real:    resolved,
			entry:   entry,
		}, true
	}
	return loaded{}, false
}

func shadowedContext(folder string) string {
	worktree, common := gitPaths(folder)
	if common == "" {
		return ""
	}
	common, worktree = realPath(common), realPath(worktree)
	main := filepath.Dir(common)
	if !strings.HasPrefix(worktree, strings.TrimSuffix(main, "/")+"/") || realPath(filepath.Join(main, ".git")) != common {
		return ""
	}
	own, ok := contextIn(worktree, ScopeAncestor, scanCatalog)
	if !ok {
		return ""
	}
	return filepath.Join(main, own.file.Name)
}

func gitPaths(folder string) (worktree, common string) {
	for at := folder; ; at = filepath.Dir(at) {
		dotGit := filepath.Join(at, ".git")
		if info, err := os.Stat(dotGit); err == nil {
			if info.IsDir() {
				if _, err := os.Stat(filepath.Join(dotGit, "HEAD")); err != nil {
					return "", ""
				}
				return at, dotGit
			}
			if link, ok := readText(dotGit); ok {
				if raw, ok := strings.CutPrefix(strings.TrimSpace(link), "gitdir: "); ok {
					gitDir := absolute(at, raw)
					if _, err := os.Stat(filepath.Join(gitDir, "HEAD")); err != nil {
						return "", ""
					}
					if shared, ok := readText(filepath.Join(gitDir, "commondir")); ok {
						return at, absolute(gitDir, strings.TrimSpace(shared))
					}
					return at, gitDir
				}
			}
		}
		if at == filepath.Dir(at) {
			return "", ""
		}
	}
}

func frontmatter(content string) map[string]string {
	block := frontmatterBlock.FindStringSubmatch(content)
	if block == nil {
		return nil
	}
	fields := map[string]string{}
	lines := strings.Split(strings.ReplaceAll(block[1], "\r\n", "\n"), "\n")
	for i := 0; i < len(lines); i++ {
		pair := frontmatterField.FindStringSubmatch(lines[i])
		if pair == nil {
			continue
		}
		var more []string
		for i+1 < len(lines) && (strings.TrimSpace(lines[i+1]) == "" || strings.HasPrefix(lines[i+1], " ") || strings.HasPrefix(lines[i+1], "\t")) {
			i++
			more = append(more, strings.TrimSpace(lines[i]))
		}
		value := strings.TrimSpace(pair[2])
		if value == "" {
			if len(more) == 0 {
				continue
			}
			// A plain scalar that starts on the next line folds like >.
			value = ">"
		}
		if text := scalar(value, more); text != "" {
			fields[pair[1]] = text
		}
	}
	return fields
}

func scalar(first string, more []string) string {
	text := fold(first, more)
	switch {
	case first[0] == '|':
		return strings.TrimSpace(strings.Join(more, "\n"))
	case first[0] == '>':
		return strings.TrimSpace(fold("", more))
	case len(text) >= 2 && text[0] == '"' && text[len(text)-1] == '"':
		if unquoted, err := strconv.Unquote(text); err == nil {
			return strings.TrimSpace(unquoted)
		}
		return strings.TrimSpace(text[1 : len(text)-1])
	case len(text) >= 2 && text[0] == '\'' && text[len(text)-1] == '\'':
		return strings.TrimSpace(strings.ReplaceAll(text[1:len(text)-1], "''", "'"))
	default:
		return strings.TrimSpace(text)
	}
}

func fold(first string, lines []string) string {
	var text strings.Builder
	text.WriteString(first)
	for _, line := range lines {
		switch {
		case line == "":
			text.WriteString("\n")
		case text.Len() == 0 || strings.HasSuffix(text.String(), "\n"):
			text.WriteString(line)
		default:
			text.WriteString(" " + line)
		}
	}
	return text.String()
}

func readText(path string) (string, bool) {
	content, err := os.ReadFile(path)
	if err != nil || !utf8.Valid(content) {
		return "", false
	}
	return string(content), true
}

func realPath(path string) string {
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return path
}

func absolute(base, path string) string {
	if filepath.IsAbs(path) {
		return filepath.Clean(path)
	}
	return filepath.Join(base, path)
}

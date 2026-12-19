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
	// subSkillDepth is how many folders below a skill the scan looks for
	// sub-skills.
	subSkillDepth = 5
	// racyWindow is how recent a change must be for its time stamp to be
	// untrustworthy: a file changed that recently may change again within
	// the same stamp, so a scan that saw it isn't cached.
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
	// loaded is a context file found in a scan. content is its text, read
	// only for a run. real is the file's path with links resolved, which
	// tells a file found twice. entry is its path with only its folder's
	// links resolved, which a worktree's main checkout is matched against.
	loaded struct {
		file    ContextFile
		content string
		real    string
		entry   string
	}
	// scanned is what a scan found for a folder. skills is set for a
	// catalog, and preloaded, system and appended for a run.
	scanned struct {
		trusted          bool
		contexts         []loaded
		skills           []Skill
		preloaded        []Skill
		system, appended string
	}
	// pathStamp is what a scan saw at a path, to tell later whether the
	// path has changed.
	pathStamp struct {
		path  string
		mtime int64
		size  int64
		kind  stampKind
	}
	// cachedSkills is the skills one scan found under a root, with a stamp
	// of every path it read. It holds while every stamp does. cacheable is
	// false when the scan saw something it can't trust a stamp for, and now
	// is when the scan started.
	cachedSkills struct {
		stamps    []pathStamp
		skills    []Skill
		cacheable bool
		now       time.Time
	}
)

// valid reports whether every path c stamped is as the stamp says.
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

// record stamps path as kind and reports whether path is there as that
// kind. A stampLink is read without following the link. A path changed
// later than racyWindow before the scan started keeps c out of the cache.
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

// scan finds what folder brings, for a catalog or for a run as mode says,
// with the skills extensions add in extended. An untrusted folder adds no
// context files, and adds its skills to a catalog only.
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
	// The first skill of a name wins: the folder's, then the owner's, then
	// an extension's.
	seen := map[string]bool{}
	skills = slices.DeleteFunc(append(skills, extended...), func(s Skill) bool {
		dup := seen[s.Name]
		seen[s.Name] = true
		return dup
	})
	slices.SortFunc(skills, func(a, b Skill) int { return strings.Compare(a.Name, b.Name) })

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

// skillsFor returns the skills in the skills folders of root, from the cache
// while nothing it read has changed.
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

// scanSkillsRoot finds the skills in each of the skillFolders of root, and
// stamps every path it reads. A skill reached twice, through a link or
// through two skills folders, counts once.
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

// SkillsAt reads the skill an extension keeps in dir, and the sub-skills in
// the folders below it. The skill is named by its SKILL.md's front matter,
// or else by dir's base name, and a sub-skill by its path from dir after
// that name. Every skill has [ScopeExtension]. The result always holds the
// skill at dir, even when its SKILL.md can't be read.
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

// appendSubSkills appends to skills each folder among entries, the contents
// of dir, that holds a SKILL.md, named by prefix and its path from dir. It
// looks depth more folders down, and leaves out hidden folders and
// node_modules.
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

// contextFiles finds the context files of home's .nyte folder, of each
// folder above folder from the root down, and of folder, in that order. A
// file found twice counts once, and an ancestor's file that is a worktree's
// own file in its main checkout is left out.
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

// contextIn finds the first of contextNames in dir that is a regular file or
// a link to one. For a run it reads the file too, and skips one that isn't
// UTF-8.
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

// shadowedContext returns, for folder in a linked worktree that sits inside
// its main checkout, the path of the main checkout's copy of the worktree's
// own context file. That copy is an ancestor of folder, but the worktree's
// file takes its place. It returns "" otherwise.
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

// gitPaths finds the git working tree folder is in, and the common git
// folder that tree shares with the repository's other worktrees. Both are
// empty when folder is in no repository.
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

// frontmatter reads the YAML front matter at the top of content as flat
// string fields. It reads plain, quoted and block scalars, and skips nested
// values. It returns nil when content has no front matter.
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
			// A scalar can start on the next line.
			for len(more) > 0 && more[0] == "" {
				more = more[1:]
			}
			if len(more) == 0 {
				continue
			}
			value, more = more[0], more[1:]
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

// readText reads the file at path, and reports false when it can't be read
// or isn't UTF-8.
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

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
	"unicode/utf8"
)

// contextNames are the files a folder gives its instructions in, the first
// one found winning.
var contextNames = []string{"AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"}

// skillFolders hold one folder per skill, in a project or in the home.
var skillFolders = []string{".nyte/skills", ".agents/skills", ".gemini/skills"}

var (
	frontmatterBlock = regexp.MustCompile(`(?s)^---\r?\n(.*?)\r?\n---(?:\r?\n|$)`)
	frontmatterField = regexp.MustCompile(`^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$`)
)

// loaded is a context file with what it says.
type loaded struct {
	file    ContextFile
	content string

	// real is the file's path with every link resolved, which tells two
	// names for one file apart. entry is its folder's real path with the
	// name it was found by, which is how a worktree's copy is matched.
	real  string
	entry string
}

// scanned is what one look at a folder and the owner's home finds.
type scanned struct {
	trusted  bool
	contexts []loaded
	skills   []Skill

	// system and appended are the texts of SYSTEM.md and APPEND_SYSTEM.md,
	// the folder's when it is trusted and has one, else the home's.
	preloaded []Skill

	system, appended string
}

// scan reads what folder and home hold. An untrusted folder's context files
// and prompt files are left out, and so are its skills from the ones a run is
// given; skills holds them either way. Either may be "" for none. What can't
// be read is left out.
func scan(folder, home string, trusted bool) scanned {
	found := scanned{trusted: trusted, contexts: contextFiles(folder, home, trusted)}

	var own, all []Skill

	if home != "" {
		own = skillsIn(home, ScopeUser)
	}

	if folder != "" && folder != home {
		all = skillsIn(folder, ScopeProject)
	}

	found.skills = byName(append(all, own...))
	found.preloaded = found.skills

	if !trusted {
		found.preloaded = byName(own)
	}

	promptFile := func(name string) string {
		if trusted {
			if text, ok := readText(filepath.Join(folder, ".nyte", name)); ok {
				return text
			}
		}

		if home == "" {
			return ""
		}

		text, _ := readText(filepath.Join(home, ".nyte", name))

		return text
	}

	found.system, found.appended = promptFile("SYSTEM.md"), promptFile("APPEND_SYSTEM.md")

	return found
}

// contextFiles finds the home's context file in its .nyte folder, then each
// folder's above folder from the root down, then folder's own. A file seen
// once, under any name, is not loaded again.
func byName(skills []Skill) []Skill {
	seen := map[string]bool{}

	var kept []Skill

	for _, skill := range skills {
		if !seen[skill.Name] {
			seen[skill.Name] = true
			kept = append(kept, skill)
		}
	}

	slices.SortFunc(kept, func(a, b Skill) int { return strings.Compare(a.Name, b.Name) })

	return kept
}

func contextFiles(folder, home string, trusted bool) []loaded {
	var candidates []loaded

	if home != "" {
		if own, ok := contextIn(filepath.Join(home, ".nyte"), ScopeUser); ok {
			candidates = append(candidates, own)
		}
	}

	if trusted && folder != "" {
		shadowed := shadowedContext(folder)

		var above []string

		for at := folder; at != filepath.Dir(at); {
			at = filepath.Dir(at)
			above = append(above, at)
		}

		slices.Reverse(above)

		for _, at := range above {
			if ancestor, ok := contextIn(at, ScopeAncestor); ok && ancestor.entry != shadowed {
				candidates = append(candidates, ancestor)
			}
		}

		if own, ok := contextIn(folder, ScopeProject); ok {
			candidates = append(candidates, own)
		}
	}

	seen := map[string]bool{}
	files := candidates[:0]

	for _, candidate := range candidates {
		if !seen[candidate.real] {
			seen[candidate.real] = true
			files = append(files, candidate)
		}
	}

	return files
}

// contextIn reads the first context file in dir. An ancestor's ID holds its
// path, a user's or a project's only its name, so a project's is the same in
// every worktree of it.
func contextIn(dir string, scope Scope) (loaded, bool) {
	for _, name := range contextNames {
		path := filepath.Join(dir, name)

		content, ok := readText(path)
		if !ok {
			continue
		}

		key := name
		if scope == ScopeAncestor {
			key = path
		}

		return loaded{
			file:    ContextFile{ID: "context:" + string(scope) + ":" + key, Name: name, Scope: scope, Path: path},
			content: content,
			real:    realPath(path),
			entry:   filepath.Join(realPath(dir), name),
		}, true
	}

	return loaded{}, false
}

// shadowedContext names the main checkout's context file when folder is in
// a git worktree inside that checkout. The worktree has its own copy, so the
// main one, seen as an ancestor's, would be the same file twice, one of them
// out of date.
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

	own, ok := contextIn(worktree, ScopeAncestor)
	if !ok {
		return ""
	}

	return filepath.Join(main, own.file.Name)
}

// gitPaths finds the repository folder is in: the folder at its top, and its
// common git folder, which a worktree shares with its main checkout. Both
// are "" outside a repository.
func gitPaths(folder string) (worktree, common string) {
	for at := folder; ; at = filepath.Dir(at) {
		dotGit := filepath.Join(at, ".git")

		if info, err := os.Stat(dotGit); err == nil && info.IsDir() {
			if _, headErr := os.Stat(filepath.Join(dotGit, "HEAD")); headErr != nil {
				return "", ""
			}

			return at, dotGit
		}

		if link, ok := readText(dotGit); ok && strings.HasPrefix(strings.TrimSpace(link), "gitdir: ") {
			gitDir := absolute(at, strings.TrimPrefix(strings.TrimSpace(link), "gitdir: "))

			if _, headErr := os.Stat(filepath.Join(gitDir, "HEAD")); headErr != nil {
				return "", ""
			}

			if shared, sharedOK := readText(filepath.Join(gitDir, "commondir")); sharedOK {
				return at, absolute(gitDir, strings.TrimSpace(shared))
			}

			return at, gitDir
		}

		if at == filepath.Dir(at) {
			return "", ""
		}
	}
}

// skillsIn finds the skills in root's skill folders: each folder in one of
// them, or link to a folder, that holds a SKILL.md, and the sub-skills inside
// it. Folders come before links, so a link to a skill already found is
// skipped.
const subSkillDepth = 5

func skillsIn(root string, scope Scope) []Skill {
	type candidate struct {
		name, dir string
		link      bool
	}

	var candidates []candidate

	for _, folder := range skillFolders {
		entries, _ := os.ReadDir(filepath.Join(root, folder))

		for _, entry := range entries {
			link := entry.Type()&fs.ModeSymlink != 0

			if entry.IsDir() || link {
				candidates = append(candidates, candidate{name: entry.Name(), dir: filepath.Join(root, folder, entry.Name()), link: link})
			}
		}
	}

	slices.SortStableFunc(candidates, func(a, b candidate) int {
		switch {
		case a.link == b.link:
			return 0
		case a.link:
			return 1
		default:
			return -1
		}
	})

	var skills []Skill

	seen := map[string]bool{}

	for _, found := range candidates {
		target, err := filepath.EvalSymlinks(found.dir)
		if err != nil || seen[target] {
			continue
		}

		if info, statErr := os.Stat(target); statErr != nil || !info.IsDir() {
			continue
		}

		seen[target] = true
		path := filepath.Join(found.dir, "SKILL.md")

		if content, ok := readText(path); ok {
			fields := frontmatter(content)
			skills = append(skills, Skill{Name: cmp.Or(fields["name"], found.name), Description: fields["description"], Scope: scope, Path: path})
		}

		skills = append(skills, subSkills(found.dir, found.name, scope, subSkillDepth)...)
	}

	return skills
}

func subSkills(dir, name string, scope Scope, depth int) []Skill {
	if depth == 0 {
		return nil
	}

	entries, _ := os.ReadDir(dir)

	var skills []Skill

	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") || entry.Name() == "node_modules" {
			continue
		}

		at, named := filepath.Join(dir, entry.Name()), name+"/"+entry.Name()
		path := filepath.Join(at, "SKILL.md")

		if content, ok := readText(path); ok {
			skills = append(skills, Skill{Name: named, Description: frontmatter(content)["description"], Scope: scope, Path: path})
		}

		skills = append(skills, subSkills(at, named, scope, depth-1)...)
	}

	return skills
}

// frontmatter reads the top-level fields of the YAML block a file starts
// with that hold text: plain, quoted, or a block scalar (| or >). A field
// that holds a map or a list is left out, and so is an empty one.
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
			continue
		}

		if text := scalar(value, more); text != "" {
			fields[pair[1]] = text
		}
	}

	return fields
}

// scalar reads one field's value from its first line and the indented lines
// after it, trimmed.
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

// fold joins lines as YAML folds them: with a space, and an empty line
// becomes a line break.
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

// readText reads a file that holds UTF-8 text.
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

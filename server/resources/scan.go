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

var contextNames = []string{"AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"}

var skillFolders = []string{".nyte/skills", ".agents/skills", ".gemini/skills"}

var (
	frontmatterBlock = regexp.MustCompile(`(?s)^---\r?\n(.*?)\r?\n---(?:\r?\n|$)`)
	frontmatterField = regexp.MustCompile(`^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$`)
)

type loaded struct {
	file    ContextFile
	content string

	real  string
	entry string
}

type scanned struct {
	trusted  bool
	contexts []loaded
	skills   []Skill

	preloaded []Skill

	system, appended string
}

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
